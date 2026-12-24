/**
 * @file regis.service.js
 * @description บริการเชื่อมต่อ API สำหรับระบบรายงานตัวคณะกรรมการสภานักเรียน (/regis/*)
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from './api.client.js';

export const RegisService = Object.freeze({
  async callStudentApi(payload) {
    const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN) || '';
    const { httpStatus, data } = await ApiClient.postGateway(
      ENV_CONFIG.ENDPOINTS.REGIS,
      payload,
      { idToken }
    );

    if (httpStatus === 401 || httpStatus === 403) {
      if (payload.action !== 'getSettings') {
        const isExpired =
          httpStatus === 401 ||
          data?.isSessionExpired ||
          (data?.message && String(data.message).includes('เซสชันหมดอายุ'));
        if (isExpired) {
          return { ...data, status: 'error', isSessionExpired: true };
        }
        sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_STD_ID);
        sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_EMAIL);
        sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN);
      }
      return data;
    }
    return data;
  },

  async callAdminApi(payload) {
    const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN) || '';
    const { httpStatus, data } = await ApiClient.postGateway(
      ENV_CONFIG.ENDPOINTS.REGIS,
      payload,
      { idToken }
    );

    if (httpStatus === 401 || httpStatus === 403) {
      if (payload.action !== 'adminLogin') {
        return { ...data, status: 'error', isSessionExpired: true };
      }
      return data;
    }
    return data;
  }
});