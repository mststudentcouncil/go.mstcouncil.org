// ไฟล์: functions/api/media.js
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const ALLOWED_PRIVATE_TYPES = [...ALLOWED_IMAGE_TYPES, "application/pdf"];

function getCleanMediaType(res, allowPdf = false) {
  if (!res || !res.ok) return "";
  const ct = (res.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  return (allowPdf ? ALLOWED_PRIVATE_TYPES : ALLOWED_IMAGE_TYPES).includes(ct) ? ct : "";
}

function isAllowedReferer(request, currentOrigin) {
  const referer = request.headers.get("Referer") || "";
  if (!referer) return true;
  try {
    const parsed = new URL(referer);
    const refOrigin = parsed.origin.toLowerCase();
    const refHost = parsed.hostname.toLowerCase();
    if (parsed.protocol === "https:" && (refHost === "mstcouncil.org" || refHost.endsWith(".mstcouncil.org"))) {
      return true;
    }
    const allowed = [
      currentOrigin.toLowerCase(),
      "https://mstsc.pages.dev",
      "https://sc.mst.ac.th",
      "https://link-mstsc.pages.dev",
      "https://liff.line.me"
    ];
    return allowed.includes(refOrigin);
  } catch {
    return false;
  }
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (!isAllowedReferer(request, url.origin)) {
    return new Response("Forbidden", { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const secureToken = (url.searchParams.get("t") || "").trim();
  const legacyId = (url.searchParams.get("id") || "").trim();

  try {
    // 1. โหมด Private 100% (?t=...) -> ดึงผ่าน Cloud Run Service Account (ซ่อน Google Drive สมบูรณ์)
    if (secureToken) {
      if (!/^[a-zA-Z0-9_-]{35,200}$/.test(secureToken)) {
        return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
      }
      const backendBase = String(env.UPSTREAM_WORKER_BASE || env.UPSTREAM_BACKEND_BASE || "").replace(/\/+$/, "");
      if (!backendBase) {
        return new Response("Service Misconfigured", { status: 503, headers: { "Cache-Control": "no-store" } });
      }

      const clientIp = request.headers.get("CF-Connecting-IP") || "";
      const upstreamRes = await fetch(
        `${backendBase}/api/internal/media?t=${encodeURIComponent(secureToken)}`,
        {
          headers: {
            "Origin": "https://mstcouncil.org",
            ...(clientIp ? { "x-client-real-ip": clientIp } : {}),
            ...(env.UPSTREAM_SECRET_KEY ? { "x-internal-secret": env.UPSTREAM_SECRET_KEY } : {})
          }
        }
      );

      const imgType = getCleanMediaType(upstreamRes, true);
      if (!imgType) {
        return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
      }

      const upstreamCache = upstreamRes.headers.get("Cache-Control") || "private, no-store, no-cache, must-revalidate";
      const mediaCsp = imgType === "application/pdf"
        ? "default-src 'none'; frame-ancestors 'self' https://mstcouncil.org https://*.mstcouncil.org"
        : "default-src 'none'; sandbox";
      return new Response(upstreamRes.body, {
        status: 200,
        headers: {
          "Content-Type": imgType,
          "Cache-Control": upstreamCache,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": mediaCsp,
          "Cross-Origin-Resource-Policy": "same-site",
          "Server": "MSTSC-Media-Vault"
        }
      });
    }

    // 2. โหมดสาธารณะเดิม (?id=...) สำหรับรูปข่าว/โลโก้ในเว็บไซต์หลัก
    if (!legacyId || !/^[a-zA-Z0-9_-]{15,50}$/.test(legacyId)) {
      return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
    }

    const candidateUrls = [
      `https://lh3.googleusercontent.com/d/${legacyId}=s1000`,
      `https://drive.google.com/thumbnail?id=${legacyId}&sz=w1000`
    ];
    for (const targetUrl of candidateUrls) {
      const res = await fetch(targetUrl, { redirect: "follow" });
      const imgType = getCleanMediaType(res, false);
      if (imgType) {
        return new Response(res.body, {
          status: 200,
          headers: {
            "Content-Type": imgType,
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Cross-Origin-Resource-Policy": "same-site",
            "Server": "MSTSC-Media-Vault"
          }
        });
      }
    }

    return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
  } catch (_) {
    return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
}