// ไฟล์: functions/api/gateway.js
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  // 1. บล็อกการเรียกใช้งานจากนอกโดเมนของสภานักเรียน
  const origin = request.headers.get("Origin") || "";
  const referer = request.headers.get("Referer") || "";
  const hostOrigin = url.origin;

  if (request.method !== "GET" && !origin.startsWith(hostOrigin) && !referer.startsWith(hostOrigin)) {
    return new Response(JSON.stringify({ status: "error", message: "Forbidden" }), {
      status: 403,
      headers: { "Content-Type": "application/json" }
    });
  }

// 2. จับคู่ชื่อบริการกับ Secret ที่ตั้งไว้ใน Cloudflare (รองรับกรณีมี ?t= ติดมาด้วย)
const rawService = url.searchParams.get("service") || "portal";
const service = rawService.split("?")[0].trim();
  const baseBackend = (env.UPSTREAM_BACKEND_BASE || "").replace(/\/+$/, "");

  const SERVICE_MAP = {
    "portal": env.UPSTREAM_PORTAL_URL || `${baseBackend}/api/portal`,
    "admission": `${baseBackend}/api/admission`,
    "regis": `${baseBackend}/api/regis`,
    "radio": `${baseBackend}/api/radio`,
    "portfolio": `${baseBackend}/api/portfolio`,
    "feedback": `${baseBackend}/api/feedback`,
    "core-students": `${baseBackend}/api/core-students`,
    "evoting-otp": env.UPSTREAM_EVOTING_OTP_URL
  };

  const targetUrlStr = SERVICE_MAP[service];
  if (!targetUrlStr) {
    return new Response(JSON.stringify({ status: "error", message: "Service not configured" }), {
      status: 503,
      headers: { "Content-Type": "application/json" }
    });
  }

  try {
    const headers = new Headers();
    const contentType = request.headers.get("Content-Type");
    if (contentType) headers.set("Content-Type", contentType);

    // ส่งต่อ Google ID Token (ถ้าแอดมินล็อกอินเข้ามา)
    const authHeader = request.headers.get("Authorization");
    if (authHeader) headers.set("Authorization", authHeader);

    // ส่ง Origin ของเว็บสภา และแนบรหัสลับ UPSTREAM_SECRET_KEY ไปให้ Cloud Run ตรวจสอบ
    headers.set("Origin", hostOrigin);
    headers.set("X-Internal-Secret", env.UPSTREAM_SECRET_KEY || "");

    const fetchOptions = {
      method: request.method,
      headers
    };

    if (request.method !== "GET" && request.method !== "HEAD") {
      fetchOptions.body = await request.arrayBuffer();
    }

    const upstreamRes = await fetch(targetUrlStr, fetchOptions);

    // กรณีเป็นระบบส่ง OTP ของ e-Voting (Google Apps Script)
    if (service === "evoting-otp") {
      return new Response(JSON.stringify({ status: "success" }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Server": "MSTSC-Security-Gateway"
        }
      });
    }

    const bodyText = await upstreamRes.text();

    // 3. ส่งผลลัพธ์กลับไปหาหน้าเว็บ โดยตัด Header ที่ระบุชื่อ Google Cloud Run ทิ้งทั้งหมด
    return new Response(bodyText, {
      status: upstreamRes.status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Server": "MSTSC-Security-Gateway"
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ status: "error", message: "ไม่สามารถเชื่อมต่อระบบฐานข้อมูลได้ชั่วคราว" }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }
}