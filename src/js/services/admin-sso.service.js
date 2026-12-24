/**
 * @file admin-sso.service.js
 * @description ระบบ Single Sign-On (SSO) กลางสำหรับทุกหน้าแอดมินภายใต้ admin.mstcouncil.org
 * ล็อกอิน Google (@mst.ac.th) ครั้งเดียว แชร์ Google ID Token ใช้ได้ทุกฝ่ายงาน
 */

import { ENV_CONFIG } from '../config/env.config.js';

const SSO_KEY = ENV_CONFIG.STORAGE_KEYS.ADMIN_SSO_SESSION || 'mstsc_admin_sso_session_v1';
const LEGACY_ADMIN_KEYS = [
  ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_EMAIL,
  ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN,
  ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_INFO,
  ENV_CONFIG.STORAGE_KEYS.LINK_PROFILE_KEY,
  ENV_CONFIG.STORAGE_KEYS.LEGACY_LINK_EMAIL_KEY,
  ENV_CONFIG.STORAGE_KEYS.PORTFOLIO_ADMIN_AUTH,
  ENV_CONFIG.STORAGE_KEYS.LINE_OA_ADMIN_SESSION,
  ENV_CONFIG.STORAGE_KEYS.JUDGE_LOGIN,
  ENV_CONFIG.STORAGE_KEYS.JUDGE_TOKEN,
  ENV_CONFIG.STORAGE_KEYS.ADMIN_LOGIN,
  ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN,
  ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_EMAIL,
  ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN,
  ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_CACHE
].filter(Boolean);

function decodeJwtPayload(jwtToken) {
  try {
    const parts = String(jwtToken || '').split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4));
    const binary = atob(base64 + pad);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const jsonStr = new TextDecoder('utf-8').decode(bytes);
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

function isTokenExpired(expSec, bufferSec = 60) {
  const exp = Number(expSec) || 0;
  if (!exp) return true;
  return Date.now() >= (exp - bufferSec) * 1000;
}

export const AdminSSO = {
  /**
   * บันทึก Google ID Token ลง SSO กลาง (ตรวจอีเมล @mst.ac.th และวันหมดอายุก่อนเก็บ)
   */
  saveToken(idToken) {
    const payload = decodeJwtPayload(idToken);
    if (!payload || !payload.email) {
      throw new Error('ไม่สามารถอ่านข้อมูลบัญชีจาก Google Token ได้');
    }

    const email = String(payload.email).trim().toLowerCase();
    const allowedDomain = String(ENV_CONFIG.ALLOWED_EMAIL_DOMAIN || 'mst.ac.th').toLowerCase();
    const hostedDomain = String(payload.hd || '').trim().toLowerCase();
    if (!email.endsWith(`@${allowedDomain}`) || hostedDomain !== allowedDomain || payload.email_verified !== true) {
      throw new Error(`กรุณาเข้าสู่ระบบด้วยอีเมลองค์กร (@${allowedDomain}) ที่ยืนยันแล้วเท่านั้น`);
    }

    if (isTokenExpired(payload.exp, 30)) {
      throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
    }

    const session = {
      idToken: String(idToken).trim(),
      email,
      name: String(payload.name || email).trim(),
      picture: '/logo.webp',
      officialPhotoUrl: '',
      exp: Number(payload.exp) || 0,
      savedAt: Date.now()
    };

    try {
      localStorage.removeItem(SSO_KEY);
      sessionStorage.setItem(SSO_KEY, JSON.stringify(session));
    } catch {
      // ignore storage errors
    }

    return session;
  },

  /**
   * ดึงเซสชัน SSO ปัจจุบัน (หากหมดอายุจะล้างออกและคืนค่า null อัตโนมัติ)
   */
  getSession(bufferSec = 60) {
    let raw = null;
    try {
      localStorage.removeItem(SSO_KEY);
      raw = sessionStorage.getItem(SSO_KEY);
    } catch {
      return null;
    }
    if (!raw) return null;

    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.idToken || !parsed.email || isTokenExpired(parsed.exp, bufferSec)) {
        this.clearSession();
        return null;
      }
      return parsed;
    } catch {
      this.clearSession();
      return null;
    }
  },

  /**
   * ดึง Google ID Token สำหรับส่งแนบ Authorization Header ไปยัง API Gateway
   */
  getToken() {
    const session = this.getSession();
    return session ? session.idToken : '';
  },

  /**
   * ออกจากระบบครั้งเดียว ล้างทั้ง SSO กลางและคีย์แอดมินเก่าทุกหน้า
   */
  clearSession() {
    try {
      localStorage.removeItem(SSO_KEY);
      sessionStorage.removeItem(SSO_KEY);
      LEGACY_ADMIN_KEYS.forEach((k) => {
        localStorage.removeItem(k);
        sessionStorage.removeItem(k);
      });
    } catch {
      // ignore storage errors
    }

    if (window.google?.accounts?.id) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch {
        // ignore GIS errors
      }
    }
  },

  /**
   * เรนเดอร์ปุ่มเข้าสู่ระบบ Google (ใช้ Client ID ตัวหลักตัวเดียวทั้งระบบ)
   */
  renderGoogleButton(containerEl, { onSuccess, onError, width = 280 } = {}) {
    if (!containerEl) return false;
    const gis = window.google?.accounts?.id;
    if (!gis) return false;

    gis.initialize({
      client_id: ENV_CONFIG.GOOGLE_CLIENT_ID,
      hosted_domain: ENV_CONFIG.ALLOWED_EMAIL_DOMAIN,
      auto_select: false,
      callback: (response) => {
        try {
          if (!response?.credential) {
            throw new Error('ไม่ได้รับข้อมูลยืนยันตัวตนจาก Google');
          }
          const session = this.saveToken(response.credential);
          if (typeof onSuccess === 'function') onSuccess(session);
        } catch (err) {
          if (typeof onError === 'function') onError(err);
        }
      }
    });

    containerEl.innerHTML = '';
    gis.renderButton(containerEl, {
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      text: 'signin_with',
      logo_alignment: 'left',
      width
    });
    return true;
  }
};