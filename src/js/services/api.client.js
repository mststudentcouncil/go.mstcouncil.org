/**
 * @file api.client.js
 * @description Centralized API Client สำหรับติดต่อกับ /api/gateway ทั้ง 3 บริการ (admission, regis, radio)
 */

import { ENV_CONFIG } from '../config/env.config.js';

export class ApiClient {
  /**
   * ส่ง POST Request ไปยัง API Gateway พร้อมแนบ Token ยืนยันตัวตน
   * @param {string} endpointUrl เช่น ENV_CONFIG.ENDPOINTS.ADMISSION
   * @param {Object} payload ข้อมูลที่ต้องการส่ง
   * @param {Object} [authOptions]
   * @param {string} [authOptions.idToken] Google ID Token
   * @param {string} [authOptions.lineAccessToken] LINE Access Token
   * @param {Object} [authOptions.savedViewer] ข้อมูลผู้ใช้จาก MSTSC Connect
   * @returns {Promise<{httpStatus: number, data: Object}>}
   */
  static async postGateway(endpointUrl, payload, { idToken = '', lineAccessToken = '' } = {}) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), ENV_CONFIG.REQUEST_TIMEOUT_MS);

    try {
      const headers = {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache'
      };

      // ส่ง Google ID Token เฉพาะปลายทางภายใน (/api/gateway หรือโดเมน mstcouncil.org) ป้องกัน Token รั่วสู่ภายนอก
      const resolvedUrl = new URL(endpointUrl, window.location.origin);
      const isTrustedTarget =
        resolvedUrl.origin === window.location.origin ||
        resolvedUrl.hostname === 'mstcouncil.org' ||
        resolvedUrl.hostname.endsWith('.mstcouncil.org');

      if (idToken && isTrustedTarget) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const bodyData = {
        ...payload,
        ...(lineAccessToken ? { lineAccessToken } : {})
      };

      const separator = endpointUrl.includes('?') ? '&' : '?';
      const response = await fetch(`${endpointUrl}${separator}t=${Date.now()}`, {
        method: 'POST',
        cache: 'no-store',
        headers,
        body: JSON.stringify(bodyData),
        signal: controller.signal
      });

      const rawText = await response.text();
      let data;
      try {
        data = JSON.parse(rawText);
      } catch {
        data = { status: 'error', message: 'เซิร์ฟเวอร์ตอบกลับผิดรูปแบบ หรืออยู่ระหว่างปิดปรับปรุง' };
      }
      return { httpStatus: response.status, data };
    } finally {
      clearTimeout(timeoutId);
    }
  }
}