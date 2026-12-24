// ไฟล์: functions/_middleware.js

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  // =========================================================================
  // 1. บังคับให้ระบบ LIFF ย่อยทั้งหมดเข้าใช้งานผ่าน MSTSC CONNECT (richmenuline) เท่านั้น
  // =========================================================================
  const p = url.pathname.replace(/\/+$/, "").toLowerCase();
  const SUPER_APP_LIFF = "https://liff.line.me/2008923798-xBa4D5Dv";

  const legacyLiffRedirects = {
    "/line_liff/system/student/connect": "connect",
    "/line_liff/system/student/connect/index.html": "connect",
    "/line_liff/system/student/radio": "radio",
    "/line_liff/system/student/radio/index.html": "radio",
    "/line_liff/system/student/portfolio": "portfolio",
    "/line_liff/system/student/portfolio/index.html": "portfolio",
    "/line_liff/system/all/timetable": "timetable",
    "/line_liff/system/all/timetable.html": "timetable",
    "/line_liff/system/all/feedback": "feedback",
    "/line_liff/system/all/feedback/index.html": "feedback"
  };

  if (legacyLiffRedirects[p]) {
    const targetView = legacyLiffRedirects[p];
    let modeParam = url.searchParams.get("mode");
    if (!modeParam) {
      const liffState = url.searchParams.get("liff.state") || "";
      const qIdx = liffState.indexOf("?");
      if (qIdx !== -1) {
        modeParam = new URLSearchParams(liffState.slice(qIdx + 1)).get("mode");
      }
    }
    const qs = new URLSearchParams({ view: targetView });
    if (modeParam) qs.set("mode", modeParam);
    return Response.redirect(`${SUPER_APP_LIFF}?${qs.toString()}`, 302);
  }

  // บล็อกการเข้าถึงไฟล์ระบบที่ซ่อนอยู่ (รวมกรณี URL-Encoded เช่น /%2eenv)
  let decodedPath = url.pathname;
  try {
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    return new Response("400 Bad Request", { status: 400 });
  }
  if (decodedPath.split("/").some((part) => part.startsWith("."))) {
    return new Response("403 Forbidden", { status: 403 });
  }

  // ============================================================================
  // 2. สวิตช์ปิดปรับปรุงทุกระบบชั่วคราว (Maintenance Mode)
  // เปลี่ยน FORCE_MAINTENANCE เป็น true เพื่อปิดทุกระบบทันที (หรือตั้ง Variable MAINTENANCE_MODE = true)
  // ============================================================================
  const FORCE_MAINTENANCE = false;
  const isMaintenance =
    FORCE_MAINTENANCE ||
    String(env.MAINTENANCE_MODE || "").trim().toLowerCase() === "true";

  if (isMaintenance) {
    const allowedMaintenanceAssets = [
      "/logo.webp",
      "/logo-bw.webp",
      "/logo-horizontal.webp",
      "/logo_mst.jpg",
      "/favicon.ico",
      "/robots.txt",
      "/tailwind-config.js",
      "/error-pages.js",
      "/mstsc-loader.css",
      "/mstsc-loader.js"
    ];

    if (
      allowedMaintenanceAssets.includes(url.pathname) ||
      url.pathname.startsWith("/assets/") ||
      url.pathname.startsWith("/fonts/") ||
      url.pathname.startsWith("/mascot/") ||
      url.pathname.startsWith("/avatars/")
    ) {
      return next();
    }

    if (url.pathname.startsWith("/api/")) {
      return new Response(
        JSON.stringify({
          status: "error",
          message: "ขณะนี้ระบบสารสนเทศสภานักเรียนปิดปรับปรุงชั่วคราว"
        }),
        {
          status: 503,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        }
      );
    }

    if (env.ASSETS) {
      const maintRes = await env.ASSETS.fetch(new Request(new URL("/maintenance.html", url.origin)));
      if (maintRes.ok) {
        return new Response(maintRes.body, {
          status: 503,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "X-Content-Type-Options": "nosniff"
          }
        });
      }
    }

    return renderMaintenancePage();
  }

  // ============================================================================
  // 3. ระบบแยก Subdomain (Internal Rewrite) และส่งต่อลิงก์เก่าไปลิงก์ใหม่ (301)
  // ============================================================================
  const hostname = url.hostname.toLowerCase();
  const normPath = url.pathname.replace(/\/+$/, "").toLowerCase() || "/";
  const isPageNav = request.method === "GET" || request.method === "HEAD";
  const isBypassRouting =
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/functions/api/") ||
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname.startsWith("/member/") ||
    url.pathname.startsWith("/files/");

  // ตารางแปลงลิงก์เก่า -> ลิงก์ใหม่
  const LEGACY_PAGE_REDIRECTS = {
    "/line_liff/system/all/web/board": "https://mstcouncil.org/#board",
    "/line_liff/system/all/web/services": "https://mstcouncil.org/#services",
    "/line_liff/system/all/web/news": "https://mstcouncil.org/#news",
    "/admin": "https://admin.mstcouncil.org/portal",
    "/admin.html": "https://admin.mstcouncil.org/portal",
    "/system": "https://admin.mstcouncil.org/",
    "/system/index.html": "https://admin.mstcouncil.org/",
    "/system/core/admin_students": "https://admin.mstcouncil.org/students",
    "/system/core/admin_students.html": "https://admin.mstcouncil.org/students",
    "/system/for/club/pr/admin_radio": "https://admin.mstcouncil.org/radio",
    "/system/for/club/pr/admin_radio.html": "https://admin.mstcouncil.org/radio",
    "/system/for/club/guidance/admin_portfolio": "https://admin.mstcouncil.org/portfolio",
    "/system/for/club/guidance/admin_portfolio.html": "https://admin.mstcouncil.org/portfolio",
    "/admission": "https://admission.mstcouncil.org/",
    "/admission/index.html": "https://admission.mstcouncil.org/",
    "/admission/admin_admission": "https://admin.mstcouncil.org/admission",
    "/admission/admin_admission.html": "https://admin.mstcouncil.org/admission",
    "/admission/scoring": "https://admin.mstcouncil.org/scoring",
    "/admission/scoring.html": "https://admin.mstcouncil.org/scoring",
    "/regis": "https://regis.mstcouncil.org/",
    "/regis/index.html": "https://regis.mstcouncil.org/",
    "/regis/admin": "https://admin.mstcouncil.org/regis",
    "/regis/admin.html": "https://admin.mstcouncil.org/regis",
    "/e-voting": "https://vote.mstcouncil.org/",
    "/e-voting/index.html": "https://vote.mstcouncil.org/",
    "/e-voting/student": "https://vote.mstcouncil.org/student",
    "/e-voting/student.html": "https://vote.mstcouncil.org/student",
    "/e-voting/public-results": "https://vote.mstcouncil.org/results",
    "/e-voting/public-results.html": "https://vote.mstcouncil.org/results",
    "/e-voting/admin": "https://admin.mstcouncil.org/vote",
    "/e-voting/admin.html": "https://admin.mstcouncil.org/vote",
    "/vault": "https://vault.mstcouncil.org/",
    "/vault/index.html": "https://vault.mstcouncil.org/",
    "/link-manager": "https://admin.mstcouncil.org/links",
    "/link-manager/index.html": "https://admin.mstcouncil.org/links",
    "/line_oa/connect/admin": "https://admin.mstcouncil.org/line",
    "/line_oa/connect/admin/index.html": "https://admin.mstcouncil.org/line",
    "/line_liff/system/all/richmenuline": "https://connect.mstcouncil.org/",
    "/line_liff/system/all/richmenuline/index.html": "https://connect.mstcouncil.org/",
    "/shop": "https://shop.mstcouncil.org/",
    "/shop/index.html": "https://shop.mstcouncil.org/",
    "/shop/admin": "https://admin.mstcouncil.org/shop",
    "/shop/admin.html": "https://admin.mstcouncil.org/shop",
    "/activity": "https://activity.mstcouncil.org/",
    "/activity/index.html": "https://activity.mstcouncil.org/",
    "/activity/admin": "https://admin.mstcouncil.org/activity",
    "/activity/admin.html": "https://admin.mstcouncil.org/activity",
    "/map": "https://map.mstcouncil.org/",
    "/map/index.html": "https://map.mstcouncil.org/",
    "/map/admin": "https://admin.mstcouncil.org/map",
    "/map/admin.html": "https://admin.mstcouncil.org/map"
  };

  // ลิงก์แอดมินที่อาจถูกเรียกจากโดเมนฝั่งนักเรียน -> ส่งไปรวมที่ admin.mstcouncil.org
  const SUBDOMAIN_LOCAL_REDIRECTS = {
    "vote.mstcouncil.org": {
      "/admin": "https://admin.mstcouncil.org/vote",
      "/admin.html": "https://admin.mstcouncil.org/vote"
    },
    "regis.mstcouncil.org": {
      "/admin": "https://admin.mstcouncil.org/regis",
      "/admin.html": "https://admin.mstcouncil.org/regis"
    },
    "admission.mstcouncil.org": {
      "/admin_admission": "https://admin.mstcouncil.org/admission",
      "/admin_admission.html": "https://admin.mstcouncil.org/admission",
      "/scoring": "https://admin.mstcouncil.org/scoring",
      "/scoring.html": "https://admin.mstcouncil.org/scoring"
    },
    "shop.mstcouncil.org": {
      "/admin": "https://admin.mstcouncil.org/shop",
      "/admin.html": "https://admin.mstcouncil.org/shop"
      },
    "activity.mstcouncil.org": {
      "/admin": "https://admin.mstcouncil.org/activity",
      "/admin.html": "https://admin.mstcouncil.org/activity"
      },
    "map.mstcouncil.org": {
      "/admin": "https://admin.mstcouncil.org/map",
      "/admin.html": "https://admin.mstcouncil.org/map"
    }
  };

  // ตารางจับคู่ Subdomain -> ไฟล์จริงในโปรเจกต์
  const SUBDOMAIN_REWRITES = {
    "connect.mstcouncil.org": {
      "/": "/line_liff/system/all/richmenuline/",
      "/index.html": "/line_liff/system/all/richmenuline/"
    },
    "admission.mstcouncil.org": {
      "/": "/admission/",
      "/index.html": "/admission/",
      "/manifest.json": "/admission/manifest.json",
      "/onesignalsdkworker.js": "/admission/OneSignalSDKWorker.js",
      "/admission.jpg": "/admission/ADMISSION.jpg"
    },
    "vote.mstcouncil.org": {
      "/": "/e-voting/",
      "/index.html": "/e-voting/",
      "/student": "/e-voting/student",
      "/student.html": "/e-voting/student",
      "/results": "/e-voting/public-results",
      "/public-results": "/e-voting/public-results",
      "/public-results.html": "/e-voting/public-results",
      "/manifest.json": "/e-voting/manifest.json"
    },
    "regis.mstcouncil.org": {
      "/": "/regis/",
      "/index.html": "/regis/"
    },
    "vault.mstcouncil.org": {
      "/": "/vault/",
      "/index.html": "/vault/"
    },
    "shop.mstcouncil.org": {
      "/": "/shop/",
      "/index.html": "/shop/"
    },
    "activity.mstcouncil.org": {
      "/": "/activity/",
      "/index.html": "/activity/"
    },
    "map.mstcouncil.org": {
      "/": "/map/",
      "/index.html": "/map/"
    },
    "admin.mstcouncil.org": {
      "/": "/system/",
      "/index.html": "/system/",
      "/portal": "/admin",
      "/portal.html": "/admin",
      "/students": "/system/core/admin_students",
      "/admission": "/admission/admin_admission",
      "/scoring": "/admission/scoring",
      "/regis": "/regis/admin",
      "/vote": "/e-voting/admin",
      "/line": "/line_oa/connect/admin/",
      "/radio": "/system/for/club/pr/admin_radio",
      "/portfolio": "/system/for/club/guidance/admin_portfolio",
      "/links": "/link-manager/",
      "/guide": "/guide/",
      "/shop": "/shop/admin",
      "/activity": "/activity/admin",
      "/map": "/map/admin"
    }
  };

  const isProdDomain = hostname === "mstcouncil.org" || hostname.endsWith(".mstcouncil.org");
  const isLegacyHost = hostname === "mstsc.pages.dev" || hostname === "www.mstcouncil.org";
  const isStaticAssetExt = /\.(js|css|webp|png|jpe?g|gif|svg|ico|woff2?|ttf|mp4|json|xml|txt|map|pdf)$/i.test(url.pathname);

  const rewrittenAssetPath =
    !isBypassRouting && SUBDOMAIN_REWRITES[hostname]
      ? SUBDOMAIN_REWRITES[hostname][normPath] || null
      : null;

  if (isPageNav && !isBypassRouting && (isProdDomain || isLegacyHost)) {
    // ข้ามถ้า Path นั้นเป็นหน้าจริงของ Subdomain นี้ (เช่น admin.mstcouncil.org/admission)
    const legacyTarget = !rewrittenAssetPath ? LEGACY_PAGE_REDIRECTS[normPath] : null;
    if (legacyTarget) {
      const dest = new URL(legacyTarget);
      if (url.search) dest.search = url.search;
      if (dest.origin.toLowerCase() !== url.origin.toLowerCase() || dest.pathname !== url.pathname) {
        return Response.redirect(dest.toString(), 301);
      }
    }

    const localMap = SUBDOMAIN_LOCAL_REDIRECTS[hostname];
    if (localMap && localMap[normPath]) {
      return Response.redirect(`${localMap[normPath]}${url.search}`, 301);
    }

    if (hostname !== "mstcouncil.org" && (normPath === "/legal" || normPath === "/legal/index.html")) {
      return Response.redirect(`https://mstcouncil.org/legal/${url.search}`, 301);
    }

    if (isLegacyHost && !isStaticAssetExt) {
      return Response.redirect(`https://mstcouncil.org${url.pathname}${url.search}`, 301);
    }
  }

  // ============================================================================
  // 4. เสิร์ฟหน้าเว็บตาม Subdomain + ฉีดภาพพรีวิว OG อัตโนมัติทุกหน้า
  // ============================================================================
  let finalResponse;
  if (rewrittenAssetPath && env.ASSETS) {
    const shouldNoStore = !/\.(json|js|jpg|jpeg|png|webp|ico)$/i.test(rewrittenAssetPath);
    finalResponse = await fetchRewrittenAsset(env, request, rewrittenAssetPath, shouldNoStore);
  } else {
    finalResponse = await next();
  }

  if (request.method === "GET") {
    return injectDefaultOgMeta(finalResponse, url, env);
  }
  return finalResponse;
}

// ฉีดแท็ก og:image กลาง + สวิตช์ริบบิ้นแสดงความอาลัยให้ทุกหน้า HTML โดยอัตโนมัติ
function injectDefaultOgMeta(response, url, env = {}) {
  if (!response || !response.ok) return response;
  const contentType = response.headers.get("Content-Type") || "";
  if (!contentType.includes("text/html")) return response;

  const DEFAULT_OG_IMAGE = "https://mstcouncil.org/og-cover.jpg";
  // true = บังคับใช้ภาพเดียวกันทุกหน้า 100% | false = ใช้เฉพาะหน้าที่ยังไม่ได้กำหนด og:image เอง
  const FORCE_UNIFIED_IMAGE = true;

  // =========================================================================
  // สวิตช์เปิด–ปิดริบบิ้นแสดงความอาลัยจากศูนย์กลาง
  // เปลี่ยน FORCE_MOURNING_RIBBON เป็น true/false หรือตั้ง Env Variable: MOURNING_RIBBON = true
  // =========================================================================
  const FORCE_MOURNING_RIBBON = true;
  const RIBBON_POSITION = String(env.MOURNING_RIBBON_POS || "top-left").trim().toLowerCase(); // "top-left" หรือ "bottom-left"
  const envRibbon = String(env.MOURNING_RIBBON || "").trim().toLowerCase();
  const isRibbonEnabled = envRibbon ? envRibbon === "true" : FORCE_MOURNING_RIBBON;

  const host = url.hostname.toLowerCase();
  const pathLower = url.pathname.toLowerCase();
  const isExcludedRibbonPage =
    host === "admin.mstcouncil.org" ||
    host === "connect.mstcouncil.org" ||
    /^\/(admin|system|line_oa|link-manager|line_liff|api)(\/|\.html|$)/i.test(pathLower) ||
    /\/(admin|admin_admission|scoring)(\.html)?$/i.test(pathLower);

  const shouldInjectRibbon = isRibbonEnabled && !isExcludedRibbonPage;
  const ribbonSrc =
    RIBBON_POSITION === "bottom-left"
      ? "/black_ribbon_bottom_left.png"
      : "/black_ribbon_top_left.png";
  const ribbonPosCss =
    RIBBON_POSITION === "bottom-left"
      ? "bottom:0;left:0;"
      : "top:0;left:0;";

  const safeCanonicalUrl = `${url.origin}${url.pathname}`
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  let hasOgImage = false;
  let hasTwitterImage = false;
  let hasTwitterCard = false;
  let hasOgUrl = false;
  let hasOgType = false;

  return new HTMLRewriter()
    .on('meta[property="og:image"], meta[property="og:image:width"], meta[property="og:image:height"]', {
      element(el) {
        if (FORCE_UNIFIED_IMAGE) el.remove();
        else if (el.getAttribute("property") === "og:image") hasOgImage = true;
      }
    })
    .on('meta[name="twitter:image"]', {
      element(el) {
        if (FORCE_UNIFIED_IMAGE) el.remove();
        else hasTwitterImage = true;
      }
    })
    .on('meta[name="twitter:card"]', {
      element() {
        hasTwitterCard = true;
      }
    })
    .on('meta[property="og:url"]', {
      element() {
        hasOgUrl = true;
      }
    })
    .on('meta[property="og:type"]', {
      element() {
        hasOgType = true;
      }
    })
    .on("head", {
      element(el) {
        el.onEndTag((endTag) => {
          let tags = "";
          if (!hasOgType) tags += '<meta property="og:type" content="website">';
          if (!hasOgUrl) tags += `<meta property="og:url" content="${safeCanonicalUrl}">`;
          if (!hasOgImage) {
            tags += `<meta property="og:image" content="${DEFAULT_OG_IMAGE}">`;
            tags += '<meta property="og:image:width" content="1200">';
            tags += '<meta property="og:image:height" content="630">';
          }
          if (!hasTwitterCard) tags += '<meta name="twitter:card" content="summary_large_image">';
          if (!hasTwitterImage) tags += `<meta name="twitter:image" content="${DEFAULT_OG_IMAGE}">`;
          if (shouldInjectRibbon) {
            tags += `<style id="mstsc-ribbon-style">#mstsc-mourning-ribbon{position:fixed;${ribbonPosCss}width:76px;height:auto;opacity:.9;z-index:51;pointer-events:none;user-select:none;-webkit-user-select:none;}@media(max-width:640px){#mstsc-mourning-ribbon{width:52px;}}@media print{#mstsc-mourning-ribbon{display:none!important;}}</style>`;
          }
          tags += '<link rel="stylesheet" href="/mstsc-loader.css?v=3">';
          tags += '<script src="/mstsc-loader.js?v=3" defer></script>';
          if (tags) endTag.before(tags, { html: true });
        });
      }
    })
    .on("body", {
      element(el) {
        if (!shouldInjectRibbon) return;
        el.onEndTag((endTag) => {
          endTag.before(
            `<img id="mstsc-mourning-ribbon" src="${ribbonSrc}" alt="แสดงความอาลัย" aria-hidden="true" class="no-print">`,
            { html: true }
          );
        });
      }
    })
    .transform(response);
}

// ฟังก์ชันดึงไฟล์ภายในสำหรับ Subdomain (กันปัญหา 308 Redirect วนลูป)
async function fetchRewrittenAsset(env, request, targetPath, noStore = false) {
  const baseUrl = new URL(request.url);
  let currentPath = targetPath;
  let res = null;

  for (let hop = 0; hop < 3; hop++) {
    const assetUrl = new URL(baseUrl.toString());
    assetUrl.pathname = currentPath;
    res = await env.ASSETS.fetch(
      new Request(assetUrl.toString(), {
        method: request.method,
        headers: request.headers
      })
    );

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("Location");
      if (loc) {
        const nextUrl = new URL(loc, assetUrl);
        if (nextUrl.origin === assetUrl.origin && nextUrl.pathname !== currentPath) {
          currentPath = nextUrl.pathname;
          continue;
        }
      }
    }
    break;
  }

  if (noStore && res) {
    const clonedHeaders = new Headers(res.headers);
    clonedHeaders.set("Cache-Control", "no-store, no-cache, must-revalidate");
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: clonedHeaders
    });
  }
  return res;
}

// ==============================================================================
// หน้าแจ้งปิดปรับปรุงระบบชั่วคราว (503 Maintenance Mode)
// ==============================================================================

function renderMaintenancePage() {
  const html = `<!DOCTYPE html>
<html lang="th">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
    <title>ปิดปรับปรุงระบบชั่วคราว · สภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี (MSTSC)</title>
    <link rel="icon" type="image/webp" href="/logo.webp">
    <link rel="apple-touch-icon" href="/logo.webp">
    <meta name="theme-color" content="#090514">
    <link rel="preload" href="/fonts/anuphan-var-thai.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="/fonts/fonts.css">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
    <style>
        :root {
            --brand-purple: #4C1D95;
            --brand-purple-deep: #2E1065;
            --brand-gold: #D97706;
            --brand-yellow: #FBBF24;
            --bg-body: #FAF8F5;
            --bg-surface: rgba(255, 255, 255, 0.92);
            --text-main: #18181B;
            --text-muted: #64748B;
            --glass-border: rgba(212, 175, 55, 0.35);
            --terminal-bg: #090514;
            --terminal-text: #34D399;
        }
        body.dark-mode {
            --bg-body: #090514;
            --bg-surface: rgba(23, 11, 59, 0.85);
            --text-main: #F8FAFC;
            --text-muted: #94A3B8;
            --glass-border: rgba(251, 191, 36, 0.22);
            --terminal-bg: #05020A;
            --terminal-text: #34D399;
        }
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
            font-family: 'Anuphan', sans-serif;
            background-color: var(--bg-body);
            background-image: 
                radial-gradient(at 0% 0%, rgba(76, 29, 149, 0.08) 0px, transparent 50%),
                radial-gradient(at 100% 100%, rgba(251, 191, 36, 0.12) 0px, transparent 50%);
            color: var(--text-main);
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
            transition: background-color 0.4s ease;
        }
        .glass-card {
            width: 100%;
            max-width: 520px;
            background: var(--bg-surface);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
            border: 1px solid var(--glass-border);
            border-radius: 24px;
            padding: 36px 24px;
            box-shadow: 0 20px 45px -10px rgba(76, 29, 149, 0.12);
            text-align: center;
        }
        .logo-wrapper {
            position: relative;
            display: inline-flex;
            margin-bottom: 10px;
        }
        .logo-wrapper img {
            width: 68px;
            height: 68px;
            object-fit: contain;
            filter: drop-shadow(0 4px 12px rgba(76, 29, 149, 0.2));
        }
        .status-badge {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            background: rgba(245, 158, 11, 0.12);
            border: 1px solid rgba(245, 158, 11, 0.35);
            color: #D97706;
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            padding: 5px 12px;
            border-radius: 999px;
            margin-bottom: 10px;
        }
        .pulse-dot {
            width: 7px;
            height: 7px;
            background-color: #F59E0B;
            border-radius: 50%;
            animation: pulse 1.5s infinite;
        }
        @keyframes pulse {
            0%, 100% { opacity: 1; transform: scale(1); }
            50% { opacity: 0.4; transform: scale(1.25); }
        }
        .glitch-wrapper {
            position: relative;
            display: inline-block;
            margin-bottom: 8px;
        }
        .error-code {
            font-size: clamp(78px, 17vw, 108px);
            font-weight: 800;
            line-height: 1;
            background: linear-gradient(135deg, var(--brand-purple-deep), var(--brand-purple), var(--brand-gold));
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            letter-spacing: -4px;
            position: relative;
        }
        body.dark-mode .error-code {
            background: linear-gradient(135deg, #FFFFFF 0%, #FDE68A 50%, #FBBF24 100%);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }
        .error-code::before, .error-code::after {
            content: attr(data-text);
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: var(--bg-body);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            opacity: 0.55;
            z-index: -1;
        }
        .error-code::before {
            left: 4px;
            text-shadow: -2px 0 #F59E0B;
            animation: glitch-anim-1 2.5s infinite linear alternate-reverse;
        }
        .error-code::after {
            left: -4px;
            text-shadow: -2px 0 #9333EA;
            animation: glitch-anim-2 3s infinite linear alternate-reverse;
        }
        @keyframes glitch-anim-1 {
            0% { clip-path: inset(20% 0 80% 0); transform: translate(-2px, 2px); }
            20% { clip-path: inset(60% 0 10% 0); transform: translate(2px, -2px); }
            40% { clip-path: inset(40% 0 50% 0); transform: translate(2px, 2px); }
            60% { clip-path: inset(80% 0 5% 0); transform: translate(-2px, -2px); }
            80% { clip-path: inset(10% 0 70% 0); transform: translate(2px, -2px); }
            100% { clip-path: inset(30% 0 50% 0); transform: translate(-2px, 2px); }
        }
        @keyframes glitch-anim-2 {
            0% { clip-path: inset(10% 0 60% 0); transform: translate(2px, -2px); }
            20% { clip-path: inset(80% 0 5% 0); transform: translate(-2px, 2px); }
            40% { clip-path: inset(30% 0 20% 0); transform: translate(2px, 2px); }
            60% { clip-path: inset(70% 0 10% 0); transform: translate(-2px, -2px); }
            80% { clip-path: inset(20% 0 50% 0); transform: translate(2px, -2px); }
            100% { clip-path: inset(50% 0 30% 0); transform: translate(-2px, 2px); }
        }
        .error-title {
            font-size: clamp(18px, 5vw, 22px);
            font-weight: 700;
            color: var(--text-main);
            margin-bottom: 6px;
            word-break: break-word;
            line-height: 1.3;
        }
        .error-subtitle {
            font-size: 13px;
            font-weight: 500;
            color: var(--text-muted);
            margin-bottom: 22px;
        }
        .terminal-box {
            background: var(--terminal-bg);
            border-radius: 14px;
            padding: 16px;
            text-align: left;
            font-family: 'Fira Code', 'Anuphan', monospace;
            font-size: 13px;
            color: var(--terminal-text);
            margin-bottom: 24px;
            box-shadow: inset 0 4px 12px rgba(0, 0, 0, 0.35);
            border: 1px solid rgba(251, 191, 36, 0.22);
            line-height: 1.65;
        }
        .terminal-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 12px;
            padding-bottom: 10px;
            border-bottom: 1px dashed rgba(255, 255, 255, 0.18);
        }
        .terminal-dots { display: flex; gap: 6px; }
        .terminal-label { font-size: 11px; color: #94A3B8; letter-spacing: 0.05em; }
        .dot { width: 10px; height: 10px; border-radius: 50%; }
        .dot.r { background: #EF4444; }
        .dot.y { background: #F59E0B; }
        .dot.g { background: #10B981; }
        .redirect-wrapper { font-size: 13.5px; color: var(--text-muted); }
        .progress-bar-bg {
            width: 100%;
            height: 6px;
            background: rgba(76, 29, 149, 0.12);
            border-radius: 10px;
            margin-top: 12px;
            margin-bottom: 20px;
            overflow: hidden;
            position: relative;
        }
        .progress-bar-indeterminate {
            height: 100%;
            width: 45%;
            background: linear-gradient(90deg, var(--brand-purple), var(--brand-yellow), var(--brand-purple));
            border-radius: 10px;
            animation: loading-slide 2s infinite ease-in-out;
        }
        @keyframes loading-slide {
            0% { transform: translateX(-100%); }
            100% { transform: translateX(250%); }
        }
        .action-group {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            justify-content: center;
        }
        .btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            padding: 10px 18px;
            border-radius: 999px;
            font-size: 13px;
            font-weight: 600;
            text-decoration: none;
            transition: transform 0.2s ease;
            cursor: pointer;
            border: none;
            font-family: inherit;
        }
        .btn-line {
            background: #06C755;
            color: #FFFFFF;
            box-shadow: 0 4px 14px rgba(6, 199, 85, 0.25);
        }
        .btn-reload {
            background: rgba(76, 29, 149, 0.08);
            color: var(--brand-purple);
            border: 1px solid rgba(76, 29, 149, 0.2);
        }
        body.dark-mode .btn-reload {
            background: rgba(255, 255, 255, 0.1);
            color: #FDE68A;
            border-color: rgba(253, 230, 138, 0.25);
        }
        .btn:hover { transform: translateY(-2px); }
        .cursor {
            display: inline-block;
            width: 8px;
            height: 15px;
            background: #FBBF24;
            animation: blink 1s infinite;
            vertical-align: middle;
            margin-left: 4px;
        }
        @keyframes blink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }
        @media (max-width: 400px) {
            .glass-card { padding: 28px 16px; }
            .terminal-box { font-size: 12px; padding: 12px; }
        }
    </style>
</head>
<body>
    <div class="glass-card">
        <div class="logo-wrapper">
            <img src="/logo.webp" alt="MSTSC Logo" onerror="this.style.display='none'">
        </div>
        <div>
            <span class="status-badge">
                <span class="pulse-dot"></span>
                <span>System Upgrade in Progress</span>
            </span>
        </div>
        <div>
            <div class="glitch-wrapper">
                <div class="error-code" data-text="503">503</div>
            </div>
        </div>
        <h1 class="error-title">SYSTEM_MAINTENANCE</h1>
        <p class="error-subtitle">สภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี (MSTSC)</p>
        <div class="terminal-box">
            <div class="terminal-header">
                <div class="terminal-dots">
                    <div class="dot r"></div><div class="dot y"></div><div class="dot g"></div>
                </div>
                <span class="terminal-label">mstsc-core ~ maintenance</span>
            </div>
            <div>[MSTSC] &gt; Locking public services &amp; databases...</div>
            <div style="margin-bottom: 8px;">[MSTSC] &gt; Deploying system updates...</div>
            <div id="typewriter-text" style="color: #FBBF24; display: inline;"></div><span class="cursor"></span>
        </div>
        <div class="redirect-wrapper">
            ทีมพัฒนา (MSTSC Tech Team) กำลังเร่งดำเนินการและจะเปิดให้บริการตามปกติโดยเร็วที่สุด
            <div class="progress-bar-bg">
                <div class="progress-bar-indeterminate"></div>
            </div>
            <div class="action-group">
                <a href="https://lin.ee/XqGRR9C" target="_blank" rel="noreferrer" class="btn btn-line">
                    <i class="fa-brands fa-line"></i>
                    <span>ติดต่อสภานักเรียน (LINE OA)</span>
                </a>
                <button onclick="window.location.reload()" class="btn btn-reload">
                    <i class="fa-solid fa-rotate-right"></i>
                    <span>ลองรีเฟรชอีกครั้ง</span>
                </button>
            </div>
        </div>
    </div>
    <script>
        document.addEventListener('DOMContentLoaded', () => {
            if (localStorage.getItem('theme') === 'dark') {
                document.body.classList.add('dark-mode');
            }
        });
        const terminalText = "[MAINTENANCE] ขออภัยในความไม่สะดวก ขณะนี้ระบบสารสนเทศของสภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี ปิดปรับปรุงและอัปเกรดระบบทั้งหมดเป็นการชั่วคราว เพื่อเพิ่มประสิทธิภาพและความปลอดภัยในการให้บริการ";
        let i = 0;
        function typeWriter() {
            if (i < terminalText.length) {
                document.getElementById("typewriter-text").innerHTML += terminalText.charAt(i);
                i++;
                setTimeout(typeWriter, 25);
            }
        }
        setTimeout(typeWriter, 400);
    </script>
</body>
</html>`;

  return new Response(html, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer"
    }
  });
}