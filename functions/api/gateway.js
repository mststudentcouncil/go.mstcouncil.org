// ไฟล์: functions/api/gateway.js (ล็อกเฉพาะบริการย่อลิงก์ go.mstcouncil.org)
function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Server": "MSTSC-Link-Gateway"
    }
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  // 1. รับเฉพาะ POST จากโดเมนตัวเองเท่านั้น
  if (request.method !== "POST") {
    return jsonRes({ status: "error", message: "Method Not Allowed" }, 405);
  }

  const origin = request.headers.get("Origin") || "";
  const referer = request.headers.get("Referer") || "";
  const hostOrigin = url.origin;
  if (!origin.startsWith(hostOrigin) && !referer.startsWith(hostOrigin)) {
    return jsonRes({ status: "error", message: "Forbidden" }, 403);
  }

  // 2. อนุญาตเฉพาะ service=portal
  const rawService = url.searchParams.get("service") || "portal";
  const service = rawService.split("?")[0].trim();
  if (service !== "portal") {
    return jsonRes({ status: "error", message: "Forbidden service" }, 403);
  }

  // 3. อนุญาตเฉพาะ action=resolveLink และตรวจสอบรูปแบบรหัสลิงก์
  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonRes({ status: "error", message: "Invalid JSON" }, 400);
  }

  const action = String(payload?.action || "").trim();
  const id = String(payload?.id || "").trim().toLowerCase();
  if (action !== "resolveLink" || !/^[a-z0-9._-]{1,80}$/i.test(id)) {
    return jsonRes({ status: "error", message: "Invalid link id" }, 400);
  }

  const baseBackend = String(env.UPSTREAM_WORKER_BASE || env.UPSTREAM_BACKEND_BASE || "").replace(/\/+$/, "");
  const targetUrlStr = env.UPSTREAM_PORTAL_URL || (baseBackend ? `${baseBackend}/api/portal` : "");
  if (!targetUrlStr) {
    return jsonRes({ status: "error", message: "Service not configured" }, 503);
  }

  try {
    const clientIp = request.headers.get("CF-Connecting-IP") || "";
    const upstreamRes = await fetch(targetUrlStr, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": hostOrigin,
        "X-Internal-Secret": env.UPSTREAM_SECRET_KEY || "",
        ...(clientIp ? { "x-client-real-ip": clientIp } : {})
      },
      body: JSON.stringify({ action: "resolveLink", id })
    });

    const data = await upstreamRes.json().catch(() => null);
    if (!upstreamRes.ok || !data || data.status !== "success" || !data.targetUrl) {
      return jsonRes({ status: "error", message: "Link not found" }, 404);
    }

    return jsonRes({
      status: "success",
      targetUrl: String(data.targetUrl).trim()
    }, 200);
  } catch {
    return jsonRes({ status: "error", message: "ไม่สามารถเชื่อมต่อระบบฐานข้อมูลได้ชั่วคราว" }, 502);
  }
}
