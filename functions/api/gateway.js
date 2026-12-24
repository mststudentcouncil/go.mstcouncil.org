// ไฟล์: functions/api/gateway.js

const SECURITY_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Server": "MSTSC-Security-Gateway"
};

function isExactSameOrigin(headerValue, expectedOrigin) {
  if (!headerValue) return false;
  try {
    return new URL(headerValue).origin.toLowerCase() === expectedOrigin.toLowerCase();
  } catch {
    return false;
  }
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: SECURITY_HEADERS });
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const hostOrigin = url.origin;

  // 1. อนุญาตเฉพาะ POST เท่านั้น (ป้องกัน GET pass-through ที่แนบ X-Internal-Secret)
  if (request.method !== "POST") {
    return jsonResponse({ status: "error", message: "Method Not Allowed" }, 405);
  }

  // 2. ตรวจสอบ Origin แบบเข้มงวด (หากมี Origin ต้องตรงเป๊ะ ห้าม Fallback ไป Referer)
  const origin = request.headers.get("Origin") || "";
  const referer = request.headers.get("Referer") || "";
  const isSameOrigin = origin
    ? isExactSameOrigin(origin, hostOrigin)
    : isExactSameOrigin(referer, hostOrigin);
  if (!isSameOrigin) {
    return jsonResponse({ status: "error", message: "Forbidden" }, 403);
  }

  // จำกัดขนาด Request Payload สูงสุด 15 MB ป้องกัน Memory DoS
  const MAX_BODY_BYTES = 15 * 1024 * 1024;
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return jsonResponse({ status: "error", message: "Payload Too Large" }, 413);
  }

  // 3. จับคู่บริการกับ Environment Variables เท่านั้น (ห้าม Hardcode URL ลับของ GAS)
  const rawService = url.searchParams.get("service") || "portal";
  const service = rawService.split("?")[0].trim();
  const baseBackend = (env.UPSTREAM_BACKEND_BASE || "").replace(/\/+$/, "");
  const workerBase = (env.UPSTREAM_WORKER_BASE || "").replace(/\/+$/, "");

  const SERVICE_MAP = {
    "portal": workerBase
      ? `${workerBase}/api/portal`
      : (env.UPSTREAM_PORTAL_URL || (baseBackend ? `${baseBackend}/api/portal` : "")),
    "admission": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/admission` : "",
    "regis": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/regis` : "",
    "radio": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/radio` : "",
    "portfolio": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/portfolio` : "",
    "feedback": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/feedback` : "",
    "core-students": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/core-students` : "",
    "evoting": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/evoting` : "",
    "shop": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/shop` : "",
    "activity": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/activity` : "",
    "map": (workerBase || baseBackend) ? `${workerBase || baseBackend}/api/map` : "",
    "evoting-otp": env.UPSTREAM_EVOTING_OTP_URL || "",
    "vault": env.UPSTREAM_VAULT_URL || ""
  };

  const targetUrlStr = SERVICE_MAP[service];
  if (!targetUrlStr) {
    return jsonResponse({ status: "error", message: "Service not configured" }, 503);
  }

  const allowedClientIds = [
    "1055496557-db8sfrkdppd9llpq5qi38e95rt5q8dde.apps.googleusercontent.com",
    ...(env.GOOGLE_CLIENT_ID ? env.GOOGLE_CLIENT_ID.split(",").map(s => s.trim()).filter(Boolean) : [])
  ];

  // Helper ตรวจ Google ID Token แบบเข้มงวด (ตรวจ aud, email_verified, @mst.ac.th)
  async function verifySchoolGoogleToken(idToken) {
    if (!idToken) return { ok: false, status: 401, message: "กรุณาเข้าสู่ระบบก่อนทำรายการ" };
    const tokenCheck = await fetch("https://oauth2.googleapis.com/tokeninfo", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: idToken })
    });
    if (!tokenCheck.ok) {
      return { ok: false, status: 401, isSessionExpired: true, message: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่" };
    }
    const payload = await tokenCheck.json();
    const email = String(payload.email || "").trim().toLowerCase();
    const emailVerified = String(payload.email_verified) === "true";
    const audValid = allowedClientIds.includes(String(payload.aud || "").trim());

    if (!emailVerified || !audValid) {
      return { ok: false, status: 401, isSessionExpired: true, message: "Token ไม่ถูกต้อง" };
    }
    if (!email.endsWith("@mst.ac.th") || String(payload.hd || "").trim().toLowerCase() !== "mst.ac.th") {
      return { ok: false, status: 403, message: "อนุญาตเฉพาะอีเมลองค์กร @mst.ac.th เท่านั้น" };
    }
    return { ok: true, email, payload };
  }

  try {
    // 4. บริการคลังเกียรติบัตร (Vault GAS): บังคับต้องมี Google ID Token ทุกครั้ง (ยกเว้น action สาธารณะที่ระบุชัด)
    if (service === "vault") {
      let bodyObj = {};
      try {
        bodyObj = JSON.parse((await request.text()) || "{}");
      } catch {
        return jsonResponse({ status: "error", message: "Invalid JSON payload" }, 400);
      }

      const authHeader = request.headers.get("Authorization") || "";
      const idToken = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : String(bodyObj.idToken || "").trim();

      // ลบฟิลด์ระบบที่ฝั่ง Client ห้ามกำหนดเองทิ้งทั้งหมดก่อนเสมอ (ป้องกัน Parameter Injection 100%)
      delete bodyObj.idToken;
      delete bodyObj.secret;
      delete bodyObj.isVerifiedAdmin;
      delete bodyObj.verifiedEmail;

      const vaultSecret = env.GAS_VAULT_SECRET || env.UPSTREAM_SECRET_KEY;
      if (!vaultSecret) {
        return jsonResponse({ status: "error", message: "Service temporarily unavailable" }, 503);
      }

      const publicVaultActions = ["verifyCertificateByCode"];
      const actionName = String(bodyObj.action || "").trim();
      const isPublicAction = publicVaultActions.includes(actionName);

      if (isPublicAction) {
        bodyObj = {
          action: actionName,
          code: String(bodyObj.code || bodyObj.certCode || "").trim().slice(0, 64),
          isVerifiedAdmin: false
        };
      } else {
        const verified = await verifySchoolGoogleToken(idToken);
        if (!verified.ok) {
          return jsonResponse(
            { status: "error", isSessionExpired: Boolean(verified.isSessionExpired), message: verified.message },
            verified.status
          );
        }

        const prefix = verified.email.split("@")[0];
        const allowedVaultAdmins = String(env.ALLOWED_ADMINS || "")
          .split(",").map(e => e.trim().toLowerCase()).filter(Boolean);
        const isVaultAdmin = allowedVaultAdmins.includes(verified.email);

        if (!isVaultAdmin) {
          if (!/^\d{7}$/.test(prefix)) {
            return jsonResponse({ status: "error", message: "บัญชีนี้ไม่มีรหัสนักเรียนสำหรับดึงเกียรติบัตร" }, 403);
          }
          // บังคับเขียนทับทั้ง std_id, verifiedEmail และ isVerifiedAdmin = false เสมอ
          bodyObj.std_id = prefix.substring(2);
          bodyObj.verifiedEmail = verified.email;
          bodyObj.isVerifiedAdmin = false;
        } else {
          bodyObj.verifiedEmail = verified.email;
          bodyObj.isVerifiedAdmin = true;
        }
      }

      bodyObj.secret = vaultSecret;

      const gasRes = await fetch(targetUrlStr, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(bodyObj),
        redirect: "follow"
      });
      const gasText = await gasRes.text();
      try {
        JSON.parse(gasText);
      } catch {
        return jsonResponse({ status: "error", message: "ระบบคลังเกียรติบัตรตอบกลับผิดรูปแบบ" }, 502);
      }
      return new Response(gasText, { status: gasRes.ok ? 200 : 502, headers: SECURITY_HEADERS });
    }

    // 5. บริการส่ง OTP เลือกตั้ง (evoting-otp): บังคับตรวจ Token + Whitelist พารามิเตอร์ + Fail-Closed
    if (service === "evoting-otp") {
      const otpSecret = env.GAS_OTP_SECRET || env.UPSTREAM_SECRET_KEY;
      if (!otpSecret) {
        return jsonResponse({ status: "error", message: "Service temporarily unavailable" }, 503);
      }

      const authHeader = request.headers.get("Authorization") || "";
      const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
      const verified = await verifySchoolGoogleToken(idToken);
      if (!verified.ok) {
        return jsonResponse(
          { status: "error", isSessionExpired: Boolean(verified.isSessionExpired), message: verified.message },
          verified.status
        );
      }

      const contentType = request.headers.get("Content-Type") || "";
      const rawBody = await request.text();
      let incoming = {};
      try {
        incoming = contentType.includes("application/json")
          ? JSON.parse(rawBody || "{}")
          : Object.fromEntries(new URLSearchParams(rawBody));
      } catch {
        return jsonResponse({ status: "error", message: "Invalid payload" }, 400);
      }

      // ส่งเฉพาะฟิลด์ที่อนุญาต (ตรงกับ Google Apps Script OTP) ห้ามส่งต่อฟิลด์อิสระ
      const safeParams = new URLSearchParams();
      safeParams.set("to_email", verified.email);
      safeParams.set("secret", otpSecret);
      if (incoming.student_name) safeParams.set("student_name", String(incoming.student_name).trim().slice(0, 120));
      if (incoming.student_id || incoming.std_id) {
        safeParams.set("student_id", String(incoming.student_id || incoming.std_id).replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 64));
      }
      if (incoming.otp_code || incoming.otp) {
        safeParams.set("otp_code", String(incoming.otp_code || incoming.otp).replace(/\D/g, "").slice(0, 6));
      }

      const otpRes = await fetch(targetUrlStr, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: safeParams.toString(),
        redirect: "follow"
      });
      if (!otpRes.ok) {
        return jsonResponse({ status: "error", message: "ไม่สามารถส่งรหัส OTP ได้ในขณะนี้" }, 502);
      }

      return jsonResponse({ status: "success" }, 200);
    }

    // 6. Proxy ไปยัง Worker Backend (Fail-Closed Secret + ตรวจขนาด Body จริง)
    const workerSecret = env.UPSTREAM_SECRET_KEY;
    if (!workerSecret) {
      return jsonResponse({ status: "error", message: "Service temporarily unavailable" }, 503);
    }

    const rawBuf = await request.arrayBuffer();
    if (rawBuf.byteLength > MAX_BODY_BYTES) {
      return jsonResponse({ status: "error", message: "Payload Too Large" }, 413);
    }

    const headers = new Headers();
    const contentType = request.headers.get("Content-Type");
    if (contentType) headers.set("Content-Type", contentType);

    const authHeader = request.headers.get("Authorization");
    if (authHeader) headers.set("Authorization", authHeader);

    const clientIp = request.headers.get("CF-Connecting-IP") || "";
    if (clientIp) headers.set("X-Client-Real-IP", clientIp);

    headers.set("Origin", hostOrigin);
    headers.set("X-Internal-Secret", workerSecret);

    const upstreamRes = await fetch(targetUrlStr, {
      method: "POST",
      headers,
      body: rawBuf
    });

    const bodyText = await upstreamRes.text();
    return new Response(bodyText, {
      status: upstreamRes.status,
      headers: SECURITY_HEADERS
    });
  } catch {
    return jsonResponse({ status: "error", message: "ไม่สามารถเชื่อมต่อระบบฐานข้อมูลได้ชั่วคราว" }, 502);
  }
}