/**
 * @file admission.service.js
 * @description บริการเชื่อมต่อ API สำหรับระบบรับสมัคร, ระบบกรรมการสัมภาษณ์ และระบบรายงานตัว
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from './api.client.js';

export const AdmissionService = Object.freeze({
  async callJudgeApi(payload) {
    const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_TOKEN) || '';
    const { httpStatus, data } = await ApiClient.postGateway(
      ENV_CONFIG.ENDPOINTS.ADMISSION,
      payload,
      { idToken }
    );
    if (httpStatus === 401 || data?.isSessionExpired) {
      return { status: 'error', isSessionExpired: true, message: data?.message || 'เซสชันหมดอายุ' };
    }
    if (httpStatus === 403) {
      return { status: 'error', isSessionExpired: false, message: data?.message || 'ไม่มีสิทธิ์เข้าถึงระบบกรรมการ' };
    }
    return data;
  },

  async callAdminApi(payload) {
    const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN) || '';
    const { httpStatus, data } = await ApiClient.postGateway(
      ENV_CONFIG.ENDPOINTS.ADMISSION,
      payload,
      { idToken }
    );
    if (
      httpStatus === 401 ||
      data?.isSessionExpired ||
      (data?.message && String(data.message).includes('เซสชันหมดอายุ'))
    ) {
      return { ...data, status: 'error', isSessionExpired: true };
    }
    if (httpStatus === 403) {
      return { ...data, status: 'error', isSessionExpired: false };
    }
    return data;
  },

  async syncPassedToRegis(parsedData) {
    const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN) || '';
    const { httpStatus, data } = await ApiClient.postGateway(
      ENV_CONFIG.ENDPOINTS.REGIS,
      { action: 'importData', data: parsedData },
      { idToken }
    );
    if (httpStatus === 401 || data?.isSessionExpired) {
      return { ...data, status: 'error', isSessionExpired: true };
    }
    if (httpStatus === 403) {
      return { ...data, status: 'error', isSessionExpired: false };
    }
    return data;
  },

  async callStudentApi(payload, overrideLineToken = '') {
    const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_ID_TOKEN) || '';
    const lineAccessToken =
      overrideLineToken || sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN) || '';

    const { httpStatus, data } = await ApiClient.postGateway(
      ENV_CONFIG.ENDPOINTS.ADMISSION,
      payload,
      { idToken, lineAccessToken }
    );

    if (
      payload.action !== 'getStudentInit' &&
      (httpStatus === 401 ||
        data?.isSessionExpired ||
        (data?.message && String(data.message).includes('เซสชันหมดอายุ')))
    ) {
      return { ...data, isSessionExpired: true };
    }
    return data;
  },

  async callConnectApi(payload, overrideLineToken = '') {
    const lineAccessToken =
      overrideLineToken || sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN) || '';

    const { httpStatus, data } = await ApiClient.postGateway(
      ENV_CONFIG.ENDPOINTS.CONNECT,
      payload,
      { lineAccessToken }
    );
    if (httpStatus === 401 || data?.isSessionExpired) {
      return { ...data, status: 'error', isSessionExpired: true };
    }
    return data;
  }
});