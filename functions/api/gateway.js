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
  try {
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

    // 4. ยึด UPSTREAM_WORKER_BASE ก่อน (ตัด / และ /api/portal ที่อาจเผลอใส่เกินออกให้อัตโนมัติ)
    const rawBase = String(env.UPSTREAM_WORKER_BASE || env.UPSTREAM_BACKEND_BASE || "")
      .trim()
      .replace(/\/api\/portal\/?$/i, "")
      .replace(/\/+$/, "");
    const targetUrlStr = rawBase
      ? `${rawBase}/api/portal`
      : String(env.UPSTREAM_PORTAL_URL || "").trim();
    const secretKey = String(env.UPSTREAM_SECRET_KEY || "").trim();

    if (!targetUrlStr || !secretKey) {
      return jsonRes(
        {
          status: "error",
          code: !targetUrlStr ? "MISSING_UPSTREAM_URL" : "MISSING_SECRET_KEY",
          message: "ระบบย่อลิงก์ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล"
        },
        503
      );
    }

    const clientIp = request.headers.get("CF-Connecting-IP") || "";
    const upstreamRes = await fetch(targetUrlStr, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": hostOrigin,
        "X-Internal-Secret": secretKey,
        ...(clientIp ? { "X-Client-Real-IP": clientIp } : {})
      },
      body: JSON.stringify({ action: "resolveLink", id })
    });

    if (upstreamRes.status === 403) {
      return jsonRes(
        {
          status: "error",
          code: "UPSTREAM_AUTH_403",
          message: "คีย์ลับ UPSTREAM_SECRET_KEY ไม่ตรงกับฝั่ง Worker"
        },
        503
      );
    }

    const data = await upstreamRes.json().catch(() => null);

    if (upstreamRes.ok && data?.status === "success" && data?.targetUrl) {
      return jsonRes(
        {
          status: "success",
          targetUrl: String(data.targetUrl).trim()
        },
        200
      );
    }

    if (upstreamRes.ok && data?.status === "not_found") {
      return jsonRes({ status: "error", code: "LINK_NOT_FOUND", message: "Link not found" }, 404);
    }

    return jsonRes(
      {
        status: "error",
        code: `UPSTREAM_${upstreamRes.status}`,
        message: data?.message || "เซิร์ฟเวอร์ปลายทางตอบสนองไม่สมบูรณ์"
      },
      502
    );
  } catch (err) {
    return jsonRes(
      {
        status: "error",
        code: "GATEWAY_EXCEPTION",
        message: err?.message || "ไม่สามารถเชื่อมต่อระบบฐานข้อมูลได้ชั่วคราว"
      },
      502
    );
  }
}