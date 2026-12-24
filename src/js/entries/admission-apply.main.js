/**
 * @file admission-apply.main.js
 * @description Entry Point สำหรับหน้าสมัครและตรวจสอบสถานะ 5 ขั้นตอน (/public/admission/index.html)
 * ปราศจาก Inline Event Handlers และป้องกัน DOM-based XSS 100%
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { AdmissionService } from '../services/admission.service.js';
import { escapeHTML, createSafeElement, clearElement, safeSetText, stripThaiPrefix } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  setBtnLoading,
  resetBtnLoading,
  formatDateTimeTH,
  parseJwtPayload,
  initWebViewGuard,
  generateCode128BSvg
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';
import {
  buildAdmissionEnvelopeHtml,
  bindAdmissionEnvelopeReveal,
  openThermalReceiptModal
} from '../ui/ceremony-fx.ui.js';

const SVG_ICONS_HTML = Object.freeze({
  check: '<i class="fa-solid fa-circle-check text-green-500 mr-2 mt-1"></i>',
  warning: '<i class="fa-solid fa-triangle-exclamation text-yellow-500 mr-2 mt-1"></i>'
});

let onlineStudentDB = {};
let appliedDB = {};
let systemSettings = {};
let availableParties = [];

let isDataLoaded = false;
let currentUserFullEmail = '';
let currentLineAccessToken = '';
let memberCounter = 1;
let officialIdPhotoUrl = '';
let usingOfficialPhoto = false;
let lockedPartyName = '';
let lockedPartyLeader = '';

/**
 * เริ่มต้นระบบ OneSignal Web Push SDK v16
 */
function initOneSignalSDK() {
  window.OneSignalDeferred = window.OneSignalDeferred || [];
  window.OneSignalDeferred.push(async (OneSignal) => {
    try {
      await OneSignal.init({
        appId: ENV_CONFIG.ONESIGNAL_APP_ID
      });
    } catch {
      // ข้ามกรณีเบราว์เซอร์บล็อก Push Notification
    }
  });
}

function showView(viewId) {
  ['view-initial-load', 'view-closed', 'view-login', 'view-application', 'view-status'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (id === viewId) {
      el.classList.remove('hidden');
      el.style.display = 'block';
    } else {
      el.classList.add('hidden');
      el.style.display = 'none';
    }
  });
}

function showLogoutButton(visible) {
  const btn = document.getElementById('navLogoutBtn');
  if (!btn) return;
  if (visible) {
    btn.classList.remove('hidden');
    btn.style.display = 'flex';
  } else {
    btn.classList.add('hidden');
    btn.style.display = 'none';
  }
}

function showError(msg) {
  showView('view-login');
  const errEl = document.getElementById('loginError');
  if (errEl) {
    errEl.innerHTML = `${SVG_ICONS_HTML.warning} <span>${escapeHTML(msg)}</span>`;
    errEl.classList.remove('hidden');
    errEl.style.display = 'flex';
  }
  const gSignin = document.querySelector('.g_id_signin');
  if (gSignin) gSignin.style.display = 'none';
}

function findStudentRobust(searchId, dbObject) {
  if (!searchId || !dbObject) return null;
  const target = String(searchId).trim();
  const target5 = target.length >= 7 ? target.slice(-5) : target;

  for (const key of Object.keys(dbObject)) {
    const dbKey = String(key).trim();
    const dbKey5 = dbKey.length >= 7 ? dbKey.slice(-5) : dbKey;
    if (dbKey5 === target5) {
      return { key, data: dbObject[key] };
    }
  }
  return null;
}

function checkSystemOpenState(settings) {
  const now = settings.server_time ? new Date(Number(settings.server_time)) : new Date();
  let isOpen = true;
  let cMsg = '';

  if (settings.SystemStatus === 'closed') {
    isOpen = false;
    cMsg = 'ขณะนี้ระบบปิดรับสมัครชั่วคราว';
  } else if (settings.AppStartTime && now < new Date(settings.AppStartTime)) {
    isOpen = false;
    cMsg = `ระบบจะเปิดรับสมัครในวันที่<br><b class="text-mst-purple">${escapeHTML(formatDateTimeTH(settings.AppStartTime))} น.</b>`;
  } else if (settings.AppEndTime && now > new Date(settings.AppEndTime)) {
    isOpen = false;
    cMsg = 'หมดเขตรับสมัคร<br>คณะกรรมการสภานักเรียนแล้ว';
  }
  return { isOpen, cMsg };
}

async function handleSessionExpiredBounce() {
  sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN);
  sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL);
  sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_ID_TOKEN);
  sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN);
  await window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: 'กรุณาเข้าสู่ระบบใหม่อีกครั้งเพื่อดำเนินการต่อ',
    confirmButtonColor: '#6A1B9A'
  });
  window.location.reload();
}

async function apiCall(payload) {
  const data = await AdmissionService.callStudentApi(payload, currentLineAccessToken);
  if (data?.isSessionExpired) {
    await handleSessionExpiredBounce();
  }
  return data;
}

async function connectApiCall(payload) {
  if (window.liff && window.liff.isLoggedIn()) {
    const token = window.liff.getAccessToken();
    if (token) {
      currentLineAccessToken = token;
      sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN, token);
    }
  }
  return AdmissionService.callConnectApi(payload, currentLineAccessToken);
}

async function fetchInitialData() {
  localStorage.removeItem('mstsc_cached_data');

  const savedStdId = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN);
  const savedEmail = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL);
  if (savedEmail) currentUserFullEmail = savedEmail;

  if (savedStdId && typeof window.OneSignalDeferred !== 'undefined') {
    window.OneSignalDeferred.push(async (OneSignal) => {
      try {
        await OneSignal.login(String(savedStdId).trim().slice(-5));
      } catch {
        // Ignore OneSignal login error
      }
    });
  }

  try {
    const result = await apiCall({ action: 'getStudentInit' });
    isDataLoaded = true;
    if (result?.status === 'success') {
      onlineStudentDB = result.students || {};
      appliedDB = result.applied || {};
      systemSettings = result.settings || {};
      availableParties = result.parties || [];

      safeSetText(document.getElementById('displayYear'), systemSettings.CurrentAcademicYear || '2569');
      await handleViewRouting(systemSettings, appliedDB);
    }
  } catch {
    showError('ไม่สามารถเชื่อมต่อฐานข้อมูลได้ กรุณาลองใหม่อีกครั้ง');
  }
}

async function handleViewRouting(settings, dbApplied) {
  const savedStdId = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN);
  const sys = checkSystemOpenState(settings);

  const googleToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_ID_TOKEN);
  const lineToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN);
  let validSavedStdId = null;

  if (googleToken) {
    const jwtPayload = parseJwtPayload(googleToken);
    if (jwtPayload) {
      const isExpired = jwtPayload.exp && jwtPayload.exp * 1000 < Date.now();
      const emailStr = String(jwtPayload.email || '');
      const tokenStdId = emailStr.split('@')[0].slice(-5);
      if (!isExpired && emailStr.endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`) && tokenStdId === savedStdId) {
        validSavedStdId = tokenStdId;
      }
    }
  } else if (lineToken && savedStdId) {
    try {
      if (window.liff) {
        await window.liff.init({ liffId: ENV_CONFIG.ADMISSION_LIFF_ID });
        if (window.liff.isLoggedIn()) {
          const freshToken = window.liff.getAccessToken();
          if (freshToken) {
            currentLineAccessToken = freshToken;
            sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN, freshToken);
          }
        }
      }
      const statusRes = await connectApiCall({ action: 'getLineIdentityStatus' });
      if (
        statusRes?.status === 'success' &&
        statusRes.lineProfile &&
        statusRes.linkedUser &&
        String(statusRes.linkedUser.std_id).trim() === savedStdId
      ) {
        validSavedStdId = savedStdId;
      }
    } catch {
      validSavedStdId = null;
    }
  }

  if (!validSavedStdId) {
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_ID_TOKEN);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN);
  }

  const appliedMatch = validSavedStdId ? findStudentRobust(validSavedStdId, dbApplied) : null;

  if (validSavedStdId && appliedMatch) {
    document.getElementById('view-application')?.remove();
    document.getElementById('view-login')?.remove();
    showLogoutButton(true);
    checkAndShowStatus(appliedMatch.key, appliedMatch.data);
  } else if (!sys.isOpen) {
    document.getElementById('view-application')?.remove();
    const closedMsgEl = document.getElementById('closedMessageText');
    if (closedMsgEl) closedMsgEl.innerHTML = sys.cMsg;
    showView('view-closed');
    if (validSavedStdId) showLogoutButton(true);
  } else if (validSavedStdId) {
    processStudentLogin({ id: validSavedStdId });
  } else {
    showView('view-login');
  }
}

async function refreshDataSilently(btn) {
  const targetBtn = btn || document.getElementById('btnRefresh');
  const originalHtml = targetBtn ? targetBtn.innerHTML : '';
  if (targetBtn) {
    targetBtn.innerHTML = '<i class="fa-solid fa-rotate-right fa-spin"></i> <span class="hidden md:inline">กำลังอัปเดต...</span>';
    targetBtn.disabled = true;
  }
  try {
    await fetchInitialData();
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: 'อัปเดตข้อมูลล่าสุดแล้ว',
      showConfirmButton: false,
      timer: 1500
    });
  } catch {
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'error',
      title: 'อัปเดตข้อมูลไม่สำเร็จ',
      showConfirmButton: false,
      timer: 1500
    });
  } finally {
    if (targetBtn) {
      targetBtn.innerHTML = originalHtml;
      targetBtn.disabled = false;
    }
  }
}

// ==========================================================================
// Google Login & LINE Login (MSTSC Connect)
// ==========================================================================
window.handleStudentLogin = async (response) => {
  try {
    const payload = parseJwtPayload(response?.credential);
    const errEl = document.getElementById('loginError');

    if (!payload || !String(payload.email || '').endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`)) {
      if (errEl) {
        errEl.innerHTML = `${SVG_ICONS_HTML.warning} <span>กรุณาใช้อีเมลโรงเรียน (@mst.ac.th) เท่านั้น</span>`;
        errEl.style.display = 'flex';
      }
      return;
    }

    const emailPrefix = String(payload.email).split('@')[0];
    if (!/^\d+$/.test(emailPrefix) || emailPrefix.length < 5) {
      if (errEl) {
        errEl.innerHTML = `${SVG_ICONS_HTML.warning} <span>รูปแบบอีเมลไม่ถูกต้อง (ต้องเป็นรหัสนักเรียนเท่านั้น)</span>`;
        errEl.style.display = 'flex';
      }
      return;
    }

    const stdId = emailPrefix.slice(-5);
    const studentPayload = {
      id: stdId,
      email: payload.email,
      fname: payload.given_name || '',
      lname: payload.family_name || '',
      prefix: '',
      level: 'ม.4',
      room: '-'
    };

    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_ID_TOKEN, response.credential);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN, stdId);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL, payload.email);
    currentUserFullEmail = payload.email;

    if (typeof window.OneSignalDeferred !== 'undefined') {
      window.OneSignalDeferred.push((OneSignal) => {
        try {
          OneSignal.login(String(stdId));
        } catch {
          // Ignore
        }
      });
    }

    showView('view-initial-load');
    if (errEl) errEl.style.display = 'none';

    await fetchInitialData();
    if (isDataLoaded) {
      processStudentLogin(studentPayload);
    }
  } catch {
    window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเข้าสู่ระบบได้ กรุณาลองใหม่อีกครั้ง', 'error');
  }
};

function applyLinkedLineStudent(linkedUser) {
  if (!linkedUser || !linkedUser.std_id) return false;
  const stdId = String(linkedUser.std_id).trim();

  if (!/^\d{5}$/.test(stdId)) {
    window.Swal?.fire(
      'ไม่สามารถเข้าใช้งานได้',
      'ระบบรับสมัครคณะกรรมการสภานักเรียนเปิดสำหรับบัญชีนักเรียนเท่านั้น',
      'warning'
    );
    return false;
  }

  const raw = JSON.stringify(linkedUser);
  ENV_CONFIG.STORAGE_KEYS.UNIFIED_CACHE_KEYS.forEach((k) => {
    try {
      localStorage.setItem(k, raw);
    } catch {
      // Ignore storage quota error
    }
  });

  sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN, stdId);
  const savedMail = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL) || '';
  if (savedMail && savedMail.includes(stdId)) {
    currentUserFullEmail = savedMail;
  } else {
    currentUserFullEmail = '';
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL);
  }

  if (typeof window.OneSignalDeferred !== 'undefined') {
    window.OneSignalDeferred.push((OneSignal) => {
      try {
        OneSignal.login(stdId);
      } catch {
        // Ignore
      }
    });
  }

  showView('view-initial-load');
  fetchInitialData();
  return true;
}

async function promptBindLineWithSchoolEmail() {
  const { value: emailPrefix } = await window.Swal.fire({
    title: '<span class="text-lg font-black text-mst-purple">เชื่อมบัญชี LINE ครั้งแรก</span>',
    html: `
      <p class="text-xs text-gray-600 mb-3 leading-relaxed">
        บัญชี LINE ของคุณยังไม่ได้ผูกกับรหัสนักเรียน<br>
        กรุณากรอกรหัสอีเมลโรงเรียน 7 หลัก เพื่อรับรหัส OTP 6 หลัก
      </p>
      <div class="flex items-center border-2 border-purple-200 rounded-xl overflow-hidden bg-white">
        <input id="swal-email-prefix" type="tel" maxlength="7" placeholder="เช่น 6812345"
          class="w-full p-3 text-center font-black text-base tracking-widest text-mst-purple outline-none">
        <span class="bg-purple-50 text-mst-purple font-bold text-xs px-3 py-3.5 border-l border-purple-100">@mst.ac.th</span>
      </div>
    `,
    didOpen: (popup) => {
      const inputEl = popup.querySelector('#swal-email-prefix');
      inputEl?.addEventListener('input', () => {
        inputEl.value = inputEl.value.replace(/[^0-9]/g, '').slice(0, 7);
      });
    },
    showCancelButton: true,
    confirmButtonText: 'ขอรับรหัส OTP',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#6A1B9A',
    preConfirm: () => {
      const val = document.getElementById('swal-email-prefix')?.value.trim() || '';
      if (!/^\d{7}$/.test(val)) {
        window.Swal.showValidationMessage('กรุณากรอกตัวเลขให้ครบ 7 หลัก (เช่น 6812345)');
        return false;
      }
      return val;
    }
  });

  if (!emailPrefix) return;

  window.Swal.fire({
    title: 'กำลังส่งรหัส OTP ไปยังอีเมล...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });
  const otpReq = await connectApiCall({ action: 'requestConnectOtp', emailPrefix });

  if (otpReq?.status !== 'success') {
    window.Swal.fire('ไม่สามารถส่ง OTP ได้', otpReq?.message || 'ไม่พบข้อมูลรหัสนักเรียนในระบบ', 'error');
    return;
  }

  currentUserFullEmail = `${emailPrefix}@mst.ac.th`;
  sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL, currentUserFullEmail);

  const previewName = escapeHTML(otpReq.studentPreview?.fullName || '');

  const { value: otpCode } = await window.Swal.fire({
    title: '<span class="text-lg font-black text-mst-purple">กรอกรหัส OTP 6 หลัก</span>',
    html: `
      <p class="text-xs text-gray-600 mb-3">
        ส่งรหัส 6 หลักไปที่ <b>${escapeHTML(emailPrefix)}@mst.ac.th</b> แล้ว<br>
        <span class="text-mst-purple font-bold">(${previewName})</span>
      </p>
      <input id="swal-otp-code" type="tel" maxlength="6" placeholder="------"
        class="w-full p-3.5 text-center font-mono font-black text-2xl tracking-[0.4em] border-2 border-purple-200 rounded-xl outline-none">
    `,
    didOpen: (popup) => {
      const otpInputEl = popup.querySelector('#swal-otp-code');
      otpInputEl?.addEventListener('input', () => {
        otpInputEl.value = otpInputEl.value.replace(/[^0-9]/g, '').slice(0, 6);
      });
    },
    showCancelButton: true,
    confirmButtonText: 'ยืนยันรหัส OTP',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#06C755',
    preConfirm: () => {
      const code = document.getElementById('swal-otp-code')?.value.trim() || '';
      if (!/^\d{6}$/.test(code)) {
        window.Swal.showValidationMessage('กรุณากรอกรหัส OTP ให้ครบ 6 หลัก');
        return false;
      }
      return code;
    }
  });

  if (!otpCode) return;

  window.Swal.fire({
    title: 'กำลังตรวจสอบรหัส OTP...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });
  const verifyRes = await connectApiCall({ action: 'verifyConnectOtp', otpCode });

  if (verifyRes?.status === 'success' && verifyRes.linkedUser) {
    window.Swal.close();
    applyLinkedLineStudent(verifyRes.linkedUser);
  } else {
    window.Swal.fire('รหัส OTP ไม่ถูกต้อง', verifyRes?.message || 'กรุณาตรวจสอบรหัสในอีเมลอีกครั้ง', 'error');
  }
}

async function handleLineAdmissionLogin() {
  const btn = document.getElementById('lineLoginBtn');
  setBtnLoading(btn, 'กำลังเชื่อมต่อ LINE...');

  try {
    await window.liff.init({ liffId: ENV_CONFIG.ADMISSION_LIFF_ID });

    if (!window.liff.isLoggedIn()) {
      sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_PENDING, '1');
      window.liff.login({ redirectUri: window.location.href });
      return;
    }

    currentLineAccessToken = window.liff.getAccessToken();
    if (currentLineAccessToken) {
      sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN, currentLineAccessToken);
    }

    const statusRes = await connectApiCall({ action: 'getLineIdentityStatus' });
    resetBtnLoading(btn);

    if (!statusRes?.lineProfile) {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN);
      try {
        window.liff.logout();
      } catch {
        // Ignore
      }
      sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_PENDING, '1');
      window.liff.login({ redirectUri: window.location.href });
      return;
    }

    if (statusRes.status === 'success' && statusRes.linkedUser) {
      applyLinkedLineStudent(statusRes.linkedUser);
    } else {
      await promptBindLineWithSchoolEmail();
    }
  } catch {
    resetBtnLoading(btn);
    window.Swal?.fire(
      'ไม่สามารถเชื่อมต่อ LINE ได้',
      'กรุณาลองใหม่อีกครั้ง หรือเข้าสู่ระบบด้วยปุ่ม Google (@mst.ac.th)',
      'error'
    );
  }
}

function logoutStudent() {
  window.Swal?.fire({
    title: 'ออกจากระบบ?',
    text: 'คุณต้องการออกจากระบบใช่หรือไม่',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#6b7280',
    confirmButtonText: 'ใช่, ออกจากระบบ',
    cancelButtonText: 'ยกเลิก',
    customClass: { confirmButton: 'rounded-xl', cancelButton: 'rounded-xl' }
  }).then((result) => {
    if (result.isConfirmed) {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_ID_TOKEN);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_PENDING);
      try {
        if (window.liff && window.liff.isLoggedIn()) window.liff.logout();
      } catch {
        // Ignore
      }
      window.location.href = window.location.pathname;
    }
  });
}

function processStudentLogin(payload) {
  const stdId = payload.id;
  const appliedMatch = findStudentRobust(stdId, appliedDB);

  if (appliedMatch) {
    document.getElementById('view-application')?.remove();
    showLogoutButton(true);
    checkAndShowStatus(appliedMatch.key, appliedMatch.data);
    return;
  }

  const sys = checkSystemOpenState(systemSettings);
  if (!sys.isOpen) {
    document.getElementById('view-application')?.remove();
    const closedMsgEl = document.getElementById('closedMessageText');
    if (closedMsgEl) closedMsgEl.innerHTML = sys.cMsg;
    showView('view-closed');
    showLogoutButton(true);
    return;
  }

  const studentMatch = findStudentRobust(stdId, onlineStudentDB);
  if (!studentMatch) {
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL);
    window.Swal?.fire(
      'ไม่มีสิทธิ์สมัคร',
      `รหัสนักเรียน ${escapeHTML(stdId)} <br>ไม่อยู่ในฐานข้อมูลระดับชั้น ม.4<br>หากข้อมูลผิดพลาดกรุณาติดต่อผู้ดูแลระบบ`,
      'warning'
    ).then(() => window.location.reload());
    return;
  }

  showLogoutButton(true);

  const fullName = studentMatch.data.name || '';
  const fullRoom = studentMatch.data.room || '';
  const stdIdInput = document.getElementById('studentId');
  const stdNameInput = document.getElementById('studentName');
  const stdRoomInput = document.getElementById('studentRoom');
  const leaderNameInput = document.getElementById('showLeaderName');
  const leaderRoomInput = document.getElementById('showLeaderRoom');

  const displayFullName = stripThaiPrefix(fullName);
  if (stdIdInput) stdIdInput.value = stdId;
  if (stdNameInput) stdNameInput.value = fullName; // คงคำนำหน้าเต็มไว้ใน hidden input เพื่อส่งสร้าง PDF
  if (stdRoomInput) stdRoomInput.value = fullRoom;
  safeSetText(document.getElementById('disp_studentId'), stdId || '-');
  safeSetText(document.getElementById('disp_studentName'), displayFullName || '-');
  safeSetText(document.getElementById('disp_studentRoom'), fullRoom || '-');
  if (leaderNameInput) leaderNameInput.value = displayFullName;
  if (leaderRoomInput) leaderRoomInput.value = fullRoom;

  const photoInput = document.getElementById('applicantPhoto');
  if (studentMatch.data.officialPhotoUrl) {
    officialIdPhotoUrl = studentMatch.data.officialPhotoUrl;
    applyOfficialPhotoPreview();
  } else {
    officialIdPhotoUrl = '';
    usingOfficialPhoto = false;
    photoInput?.setAttribute('required', 'required');
  }

  const pSelect = document.getElementById('partyNameSelect');
  if (pSelect) {
    clearElement(pSelect);
    if (availableParties.length > 0) {
      pSelect.appendChild(
        createSafeElement('option', {
          text: '-- เลือกพรรคที่ต้องการสังกัด --',
          attributes: { value: '', selected: 'selected', disabled: 'disabled' }
        })
      );
      availableParties.forEach((partyName) => {
        pSelect.appendChild(
          createSafeElement('option', {
            text: partyName,
            attributes: { value: partyName }
          })
        );
      });
    } else {
      pSelect.appendChild(
        createSafeElement('option', {
          text: 'ยังไม่มีพรรคในระบบ (ต้องสมัครแบบอิสระ)',
          attributes: { value: '', selected: 'selected', disabled: 'disabled' }
        })
      );
    }
  }

  // กรณีหัวหน้าพรรคใส่ชื่อสมาชิกนี้ไว้ในพรรคแล้ว -> ล็อกตำแหน่งและสังกัดพรรคอัตโนมัติ
  lockedPartyName = String(studentMatch.data.assignedParty || '').trim();
  lockedPartyLeader = String(studentMatch.data.assignedPartyLeader || '').trim();

  const roleSelectEl = document.getElementById('roleSelect');
  const roleSelectCard = document.getElementById('roleSelectCard');
  const roleLockedBanner = document.getElementById('roleLockedBanner');
  const isIndepEl = document.getElementById('isIndependent');

  if (lockedPartyName) {
    if (pSelect) {
      const hasOption = Array.from(pSelect.options).some((opt) => opt.value === lockedPartyName);
      if (!hasOption) {
        pSelect.appendChild(
          createSafeElement('option', {
            text: lockedPartyName,
            attributes: { value: lockedPartyName }
          })
        );
      }
      pSelect.value = lockedPartyName;
    }
    if (isIndepEl) isIndepEl.checked = false;
    if (roleSelectEl) roleSelectEl.value = 'คณะกรรมการสภานักเรียน';

    roleSelectCard?.classList.add('hidden');
    roleLockedBanner?.classList.remove('hidden');
    safeSetText(document.getElementById('disp_roleLockedParty'), lockedPartyName);
    safeSetText(document.getElementById('disp_roleLockedLeader'), stripThaiPrefix(lockedPartyLeader) || '-');
    safeSetText(document.getElementById('disp_lockedPartyName'), lockedPartyName);
    safeSetText(document.getElementById('disp_lockedPartyLeader'), stripThaiPrefix(lockedPartyLeader) || '-');

    toggleFormMode();
  } else {
    roleSelectCard?.classList.remove('hidden');
    roleLockedBanner?.classList.add('hidden');
  }

  showView('view-application');
}

function syncStudentDeviceAndEmail(stdId, appData) {
  const cleanId5 = String(stdId || '').trim().slice(-5);
  const savedEmail = currentUserFullEmail || sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL) || '';

  if (typeof window.OneSignalDeferred !== 'undefined') {
    window.OneSignalDeferred.push(async (OneSignal) => {
      try {
        await OneSignal.login(cleanId5);
        const subId = OneSignal.User.PushSubscription.id || '';
        if (savedEmail || subId) {
          apiCall({
            action: 'syncStudentContact',
            studentId: cleanId5,
            email: savedEmail,
            subscriptionId: subId,
            sheet: appData ? appData.sheet : '',
            rowIndex: appData ? appData.rowIndex : ''
          }).catch(() => {});
        }
      } catch {
        // Ignore
      }
    });
  } else if (savedEmail && appData) {
    apiCall({
      action: 'syncStudentContact',
      studentId: cleanId5,
      email: savedEmail,
      sheet: appData.sheet,
      rowIndex: appData.rowIndex
    }).catch(() => {});
  }
}

function checkAndShowStatus(stdId, appData) {
  const confirmEndStr = systemSettings.ConfirmEndTime;
  const appEndStr = systemSettings.AppEndTime;
  const now = systemSettings.server_time ? new Date(Number(systemSettings.server_time)) : new Date();

  if (confirmEndStr && appData.status === 'ส่งใบสมัครเรียบร้อย') {
    if (now > new Date(confirmEndStr)) {
      appData.status = 'สละสิทธิ์ (ไม่กดยืนยันตามเวลา)';
      studentUpdateStatusAPI(appData.sheet, appData.rowIndex, 'สละสิทธิ์ (ไม่กดยืนยันตามเวลา)', null);
    }
  } else if (
    appEndStr &&
    (String(appData.status).includes('รอตรวจสอบ') ||
      String(appData.status).includes('พิมพ์ใบสมัครแล้ว') ||
      String(appData.status).includes('เอกสารไม่เรียบร้อย'))
  ) {
    if (now > new Date(appEndStr)) {
      appData.status = 'ถูกตัดสิทธิ์ (ไม่ส่งเอกสารตามเวลา)';
      studentUpdateStatusAPI(appData.sheet, appData.rowIndex, 'ถูกตัดสิทธิ์ (ไม่ส่งเอกสารตามเวลา)', null);
    }
  }

  syncStudentDeviceAndEmail(stdId, appData);

  const lastSeenKey = `mstsc_last_status_${String(stdId).trim().slice(-5)}`;
  const prevStatus = localStorage.getItem(lastSeenKey);
  const currStatus = String(appData.status || '').trim();
  const isFinalResultStatus = [
    'ผ่านการคัดเลือก',
    'ไม่ผ่านการคัดเลือก',
    'ประธานนักเรียน',
    'ได้รับตำแหน่งแล้ว'
  ].includes(currStatus);

  if (prevStatus && prevStatus !== currStatus && !isFinalResultStatus) {
    window.Swal?.fire({
      icon: currStatus.includes('ไม่เรียบร้อย') ? 'warning' : 'info',
      title: 'สถานะใบสมัครอัปเดตแล้ว!',
      html: `สถานะปัจจุบันของคุณคือ:<br><b class="text-lg text-mst-purple mt-1 inline-block">${escapeHTML(currStatus)}</b>`,
      confirmButtonColor: '#18181B',
      confirmButtonText: 'รับทราบ',
      customClass: { confirmButton: 'rounded-full font-bold' }
    });
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('อัปเดตสถานะใบสมัคร MSTSC', {
          body: `สถานะล่าสุด: ${currStatus}`,
          icon: '/logo.webp'
        });
      } catch {
        // Ignore
      }
    }
  }
  if (!isFinalResultStatus) {
    localStorage.setItem(lastSeenKey, currStatus);
  }

  renderStatusView(stdId, appData, systemSettings);
}

// ==========================================================================
// ฟังก์ชัน Render หน้าสถานะแบบ Vertical Stepper Timeline 5 ขั้นตอน
// ==========================================================================
function renderStatusView(stdId, appData, settings) {
  const btnCommittee = document.getElementById('btn-committee');
  const btnAdmin = document.getElementById('btn-admin');
  if (btnCommittee) btnCommittee.style.display = 'none';
  if (btnAdmin) btnAdmin.style.display = 'none';

  showView('view-status');

  const stu = onlineStudentDB[stdId] || {
    name: appData.name || 'ผู้สมัคร',
    room: appData.room || '-'
  };
  const contentDiv = document.getElementById('statusContent');
  if (!contentDiv) return;

  const now = settings.server_time ? new Date(Number(settings.server_time)) : new Date();
  const calculatedQueue = appData?.queueNumber || null;
  const currentStatus = String(appData.status || 'รอตรวจสอบ').trim();
  const safeAppNum = escapeHTML(appData.appNumber || '-');

  let isResultAnnounced = false;
  if (settings.ResultAnnounceTime && !Number.isNaN(Date.parse(settings.ResultAnnounceTime))) {
    if (now >= new Date(settings.ResultAnnounceTime)) isResultAnnounced = true;
  }

  const steps = [
    {
      num: 1,
      title: 'ยื่นใบสมัครออนไลน์',
      state: 'approved',
      statusLabel: 'ส่งข้อมูลสำเร็จ',
      desc: `บันทึกข้อมูลใบสมัครเลขที่ <b>${safeAppNum}</b> เข้าสู่ระบบเรียบร้อยแล้ว`,
      extraHtml: ''
    },
    {
      num: 2,
      title: 'มารับใบสมัคร และนำส่งเอกสารฉบับจริง',
      state: 'upcoming',
      statusLabel: 'รอดำเนินการ',
      desc: 'รอคณะกรรมการสภานักเรียนพิมพ์ใบสมัครให้ จากนั้นมารับที่ห้องสภานักเรียนเพื่อนำไปดำเนินการและส่งคืน',
      extraHtml: ''
    },
    {
      num: 3,
      title: 'ยืนยันสิทธิ์เข้าสัมภาษณ์',
      state: 'upcoming',
      statusLabel: 'ยังไม่ดำเนินการ',
      desc: 'กดยืนยันสิทธิ์สมัครต่อในระบบตามวันและเวลาที่กำหนด',
      extraHtml: ''
    },
    {
      num: 4,
      title: 'เข้ารับการสัมภาษณ์',
      state: 'upcoming',
      statusLabel: 'ยังไม่ดำเนินการ',
      desc: 'ตรวจสอบคิวสัมภาษณ์และเข้ารับการสัมภาษณ์ตามกำหนดการ',
      extraHtml: ''
    },
    {
      num: 5,
      title: 'ประกาศผลการคัดเลือกและรายงานตัว',
      state: 'upcoming',
      statusLabel: 'ยังไม่ดำเนินการ',
      desc: 'ประกาศรายชื่อผู้ผ่านการคัดเลือกและรายงานตัวเข้าปฏิบัติหน้าที่',
      extraHtml: ''
    }
  ];

  let currentStepSummary = 'กำลังดำเนินการเรื่องเอกสารใบสมัคร';

  if (currentStatus === 'รอตรวจสอบ') {
    steps[1].state = 'pending';
    steps[1].statusLabel = 'รอสภานักเรียน พิมพ์ใบสมัคร';
    steps[1].desc =
      'คณะกรรมการสภานักเรียนกำลังตรวจสอบข้อมูลเบื้องต้นและจัดพิมพ์ใบสมัครให้คุณ กรุณารออัปเดตสถานะเป็น <b>"พิมพ์ใบสมัครแล้ว"</b> ก่อนมารับเอกสารที่ห้องสภานักเรียน';
    currentStepSummary = 'ขั้นตอนที่ 2/5 : รอสภานักเรียน พิมพ์ใบสมัคร';
  } else if (currentStatus === 'พิมพ์ใบสมัครแล้ว') {
    steps[1].state = 'pending';
    steps[1].statusLabel = 'พิมพ์ใบสมัครแล้ว';
    steps[1].desc =
      '<span class="text-blue-700 font-bold"><i class="fa-solid fa-print mr-1"></i> คณะกรรมการสภานักเรียนพิมพ์ใบสมัครให้เรียบร้อยแล้ว!</span><br>กรุณาติดต่อรับใบสมัครได้ที่ <b>ห้องสภานักเรียน</b> เพื่อนำไปขอความคิดเห็นชอบ (ผู้ปกครอง / ครูที่ปรึกษา / หัวหน้าระดับ) และแนบผลการเรียน แล้วนำกลับมาส่งที่ห้องสภานักเรียน';
    currentStepSummary = 'ขั้นตอนที่ 2/5 : มารับใบสมัครที่ห้องสภานักเรียน';
  } else if (currentStatus.includes('เอกสารไม่เรียบร้อย')) {
    steps[1].state = 'returned';
    steps[1].statusLabel = 'ตีกลับ / แก้ไขเอกสาร';
    steps[1].desc = `<span class="text-amber-800 font-bold"><i class="fa-solid fa-triangle-exclamation mr-1"></i> ${escapeHTML(currentStatus)}</span><br>กรุณาติดต่อรับเอกสารคืนที่ <b>ห้องสภานักเรียน</b> เพื่อแก้ไขและนำส่งใหม่อีกครั้งภายในระยะเวลาที่กำหนด`;
    currentStepSummary = 'ขั้นตอนที่ 2/5 : เอกสารไม่เรียบร้อย (รอแก้ไข)';
  } else if (
    [
      'สละสิทธิ์ (ไม่ส่งเอกสารตามกำหนด)',
      'ถูกตัดสิทธิ์ (ไม่ส่งเอกสารตามเวลา)',
      'ยกเลิกการสมัคร (ไม่ส่งเอกสารตามกำหนด)'
    ].includes(currentStatus)
  ) {
    steps[1].state = 'rejected';
    steps[1].statusLabel = 'ไม่ส่งเอกสารตามกำหนด';
    steps[1].desc =
      'คุณไม่ได้นำส่งเอกสารใบสมัครฉบับจริงที่ห้องสภานักเรียนภายในระยะเวลาที่กำหนด ระบบจึงตัดสิทธิ์การสมัครอัตโนมัติ';
    currentStepSummary = 'สิ้นสุดกระบวนการ : ไม่ส่งเอกสารตามกำหนด';
  } else if (currentStatus === 'ส่งใบสมัครเรียบร้อย') {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[1].desc = 'คณะกรรมการสภานักเรียนตรวจสอบเอกสารและรับใบสมัครฉบับจริงเรียบร้อยแล้ว';

    steps[2].state = 'pending';
    currentStepSummary = 'ขั้นตอนที่ 3/5 : รอยืนยันสิทธิ์เข้าสัมภาษณ์';

    let canConfirm = false;
    let timeMsg = '';
    if (settings.ConfirmStartTime && settings.ConfirmEndTime) {
      const sDate = new Date(settings.ConfirmStartTime);
      const eDate = new Date(settings.ConfirmEndTime);
      if (now < sDate) {
        steps[2].statusLabel = 'รอเปิดระบบยืนยันสิทธิ์';
        steps[2].desc = `เปิดให้กดยืนยันสิทธิ์ในวันที่ <b>${escapeHTML(formatDateTimeTH(settings.ConfirmStartTime))} น.</b>`;
      } else if (now >= sDate && now <= eDate) {
        canConfirm = true;
        steps[2].statusLabel = 'เปิดให้ยืนยันสิทธิ์แล้ว';
        steps[2].desc = 'กรุณาเลือก "ยืนยันสมัครต่อ" หรือ "สละสิทธิ์การสมัคร" ภายในเวลาที่กำหนด';
        timeMsg = `<div class="text-red-600 text-xs font-bold mt-3 bg-red-50 px-3 py-2 rounded-xl inline-flex items-center gap-1.5 border border-red-100"><i class="fa-solid fa-stopwatch"></i> ปิดระบบยืนยันสิทธิ์: ${escapeHTML(formatDateTimeTH(settings.ConfirmEndTime))} น.</div>`;
      } else {
        steps[2].state = 'rejected';
        steps[2].statusLabel = 'หมดเวลายืนยันสิทธิ์';
        steps[2].desc = 'สิ้นสุดระยะเวลาการกดยืนยันสิทธิ์แล้ว';
      }
    } else {
      steps[2].statusLabel = 'รอกำหนดการยืนยันสิทธิ์';
    }

    if (canConfirm) {
      const safeSheet = escapeHTML(appData.sheet || '');
      const safeRow = Number(appData.rowIndex) || 0;
      steps[2].extraHtml = `
        <div class="mt-3 bg-zinc-50 p-4 rounded-2xl border border-zinc-200">
          <p class="text-xs font-bold text-zinc-800 mb-3"><i class="fa-solid fa-hand-pointer text-[#4C1D95] mr-1"></i> กรุณาเลือกดำเนินการในขั้นตอนนี้:</p>
          <div class="flex flex-col sm:flex-row gap-2">
            <button type="button" data-action="confirm-status" data-sheet="${safeSheet}" data-row="${safeRow}" data-status="ยืนยันสมัครต่อ"
              class="bg-zinc-950 hover:bg-emerald-600 text-white px-5 py-2.5 rounded-full font-bold transition-all text-xs flex-1 flex items-center justify-center gap-1.5">
              <i class="fa-solid fa-circle-check"></i> ยืนยันสมัครต่อ
            </button>
            <button type="button" data-action="confirm-status" data-sheet="${safeSheet}" data-row="${safeRow}" data-status="สละสิทธิ์การสมัคร"
              class="bg-white border border-red-200 text-red-600 hover:bg-red-50 px-4 py-2.5 rounded-full font-bold transition-all text-xs flex items-center justify-center gap-1.5">
              <i class="fa-solid fa-user-slash"></i> สละสิทธิ์การสมัคร
            </button>
          </div>
          ${timeMsg}
        </div>
      `;
    }
  } else if (
    [
      'สละสิทธิ์',
      'สละสิทธิ์การสมัคร',
      'สละสิทธิ์ (ไม่ยืนยันตามกำหนด)',
      'สละสิทธิ์ (ไม่กดยืนยันตามเวลา)',
      'ยกเลิกการสมัคร (ไม่ยืนยันสิทธิ์ตามกำหนด)',
      'ไม่ได้รับเลือกตั้ง'
    ].includes(currentStatus)
  ) {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[2].state = 'rejected';
    steps[2].statusLabel = escapeHTML(currentStatus);
    steps[2].desc =
      currentStatus === 'ไม่ได้รับเลือกตั้ง'
        ? 'ไม่ผ่านการเลือกตั้งในรอบประธานนักเรียน และไม่ได้กดยืนยันสิทธิ์เข้าสัมภาษณ์ต่อ'
        : 'คุณได้ทำการสละสิทธิ์ หรือไม่ได้กดยืนยันสิทธิ์ภายในระยะเวลาที่กำหนด';
    currentStepSummary = `สิ้นสุดกระบวนการ : ${escapeHTML(currentStatus)}`;
  } else if (currentStatus === 'ยืนยันสมัครต่อ') {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[2].state = 'approved';
    steps[2].statusLabel = 'ยืนยันสมัครต่อสำเร็จ';
    steps[2].desc = 'คุณได้ยืนยันสิทธิ์เข้าร่วมการสัมภาษณ์เรียบร้อยแล้ว';

    steps[3].state = 'pending';
    currentStepSummary = 'ขั้นตอนที่ 4/5 : เข้ารับการสัมภาษณ์';

    if (settings.InterviewAnnounceTime && now >= new Date(settings.InterviewAnnounceTime)) {
      const qFormatted = calculatedQueue ? `Q-${('00' + calculatedQueue).slice(-3)}` : '';
      steps[3].statusLabel = calculatedQueue ? `คิวสัมภาษณ์ ${escapeHTML(qFormatted)}` : 'กำลังจัดลำดับคิว...';
      steps[3].desc = 'ประกาศลำดับคิวสัมภาษณ์แล้ว กรุณาเตรียมตัวตามวัน เวลา และสถานที่ด้านล่าง';

      if (calculatedQueue) {
        const slot = appData.interviewSlot || null;
        let interviewDetails = '';
        if (slot && !slot.isOverflow) {
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-2 gap-2"><span class="text-gray-500 shrink-0 min-w-[80px]"><i class="fa-regular fa-calendar text-purple-700 mr-1"></i> วันที่:</span> <b class="text-gray-800">${escapeHTML(slot.dateThai)}</b></div>`;
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-2 gap-2"><span class="text-gray-500 shrink-0 min-w-[80px]"><i class="fa-regular fa-clock text-purple-700 mr-1"></i> ช่วงเวลา:</span> <b class="text-blue-700 font-mono">${escapeHTML(slot.timeRange)}</b></div>`;
        } else if (slot?.isOverflow) {
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-2 gap-2"><span class="text-gray-500 shrink-0 min-w-[80px]"><i class="fa-regular fa-clock text-mstPurple mr-1"></i> รอบเวลา:</span> <b class="text-amber-700">อยู่ระหว่างจัดรอบสัมภาษณ์เพิ่มเติม</b></div>`;
        } else if (settings.InterviewStartTime) {
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-2 gap-2"><span class="text-gray-500 shrink-0 min-w-[80px]"><i class="fa-regular fa-clock text-purple-700 mr-1"></i> วัน-เวลา:</span> <b class="text-gray-800">${escapeHTML(formatDateTimeTH(settings.InterviewStartTime))} น.</b></div>`;
        }
        const finalLoc = slot?.location || settings.InterviewLocation || '';
        if (finalLoc) {
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-2 gap-2"><span class="text-gray-500 shrink-0 min-w-[80px]"><i class="fa-solid fa-location-dot text-purple-700 mr-1"></i> สถานที่:</span> <b class="text-gray-800">${escapeHTML(finalLoc)}</b></div>`;
        }
        if (settings.InterviewNote) {
          interviewDetails += `<div class="mt-2.5 bg-purple-50/70 p-2.5 rounded-xl text-xs text-purple-900 border border-purple-100"><i class="fa-solid fa-circle-info text-mst-purple mr-1"></i> ${escapeHTML(settings.InterviewNote).replace(/\n/g, '<br>')}</div>`;
        }
        steps[3].extraHtml = `
          <div class="mt-3 bg-white p-4 sm:p-5 rounded-2xl border border-zinc-200 relative overflow-hidden">
            <div class="border-b border-dashed border-zinc-200 pb-3 mb-3 text-center">
              <span class="font-bold text-[#4C1D95] text-[10px] uppercase tracking-widest bg-purple-50 border border-purple-100 px-3 py-1 rounded-full">บัตรคิวสัมภาษณ์ของคุณ</span>
              <div class="text-3xl sm:text-4xl font-extrabold font-mono text-zinc-950 tracking-wider mt-2">${escapeHTML(qFormatted)}</div>
            </div>
            <div class="text-left mb-3">${interviewDetails}</div>
            <div class="pt-3 border-t border-dashed border-zinc-200 text-center">
              <div class="inline-block bg-white rounded-xl border border-zinc-200 px-3 py-2">
                ${generateCode128BSvg(appData.appNumber || stdId, { height: 52, className: 'w-full max-w-[240px] h-12 sm:h-14 mx-auto block' })}
              </div>
              <p class="text-[11px] text-zinc-700 font-bold mt-1.5 font-mono uppercase tracking-widest">${safeAppNum}</p>
              <p class="text-[10px] text-zinc-400 mt-0.5">แสดงบาร์โค้ดนี้ให้เจ้าหน้าที่สแกนเช็กชื่อหน้าห้องสัมภาษณ์</p>
            </div>
          </div>
        `;
      }
    } else {
      const intAnnStr = settings.InterviewAnnounceTime
        ? `${escapeHTML(formatDateTimeTH(settings.InterviewAnnounceTime))} น.`
        : 'รอกำหนดการ';
      steps[3].statusLabel = 'รอประกาศคิวสัมภาษณ์';
      steps[3].desc = `ระบบจะประกาศลำดับคิวและรายละเอียดการสัมภาษณ์ในวันที่ <b class="text-mst-purple">${intAnnStr}</b>`;
    }
  } else if (currentStatus === 'ขาดสอบ') {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[2].state = 'approved';
    steps[2].statusLabel = 'ยืนยันสมัครต่อสำเร็จ';
    steps[3].state = 'rejected';
    steps[3].statusLabel = 'ขาดสอบสัมภาษณ์';
    steps[3].desc = 'คุณไม่ได้เข้ารับการสัมภาษณ์ตามวันและเวลาที่กำหนด';
    currentStepSummary = 'สิ้นสุดกระบวนการ : ขาดสอบสัมภาษณ์';
  } else if (
    ['ผ่านการคัดเลือก', 'ไม่ผ่านการคัดเลือก', 'ประธานนักเรียน', 'ได้รับตำแหน่งแล้ว'].includes(currentStatus)
  ) {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[2].state = 'approved';
    steps[2].statusLabel = 'ยืนยันสิทธิ์เรียบร้อย';
    steps[3].state = 'approved';
    steps[3].statusLabel = 'สัมภาษณ์/คัดเลือกเสร็จสิ้น';
    steps[3].desc = 'ดำเนินการประเมินผลและคัดเลือกเสร็จสมบูรณ์';

    const isPresident = currentStatus === 'ประธานนักเรียน' || currentStatus === 'ได้รับตำแหน่งแล้ว';

    if ((currentStatus === 'ผ่านการคัดเลือก' || currentStatus === 'ไม่ผ่านการคัดเลือก') && !isResultAnnounced) {
      const annDateStr = settings.ResultAnnounceTime
        ? `${escapeHTML(formatDateTimeTH(settings.ResultAnnounceTime))} น.`
        : 'เร็วๆ นี้';
      steps[4].state = 'pending';
      steps[4].statusLabel = 'รอประกาศผลอย่างเป็นทางการ';
      steps[4].desc = `ระบบจะประกาศผลการคัดเลือกพร้อมกันในวันที่ <b class="text-blue-600">${annDateStr}</b>`;
      currentStepSummary = 'ขั้นตอนที่ 5/5 : รอประกาศผลการคัดเลือก';
    } else if (isPresident || currentStatus === 'ผ่านการคัดเลือก' || currentStatus === 'ไม่ผ่านการคัดเลือก') {
      const isPassed = isPresident || currentStatus === 'ผ่านการคัดเลือก';
      const finalLabel = isPresident
        ? 'ได้รับตำแหน่งประธานนักเรียน'
        : isPassed
          ? 'ผ่านการคัดเลือก'
          : 'ไม่ผ่านการคัดเลือก';
      const revealStorageKey = `mstsc_adm_opened_${String(appData.appNumber || stdId).trim()}`;
      const alreadyOpened = localStorage.getItem(revealStorageKey) === '1';

      steps[4].state = alreadyOpened ? (isPassed ? 'approved' : 'rejected') : 'pending';
      steps[4].statusLabel = alreadyOpened ? finalLabel : 'ประกาศผลแล้ว · แตะเปิดซอง';
      steps[4].desc = alreadyOpened
        ? (isPassed
            ? 'เปิดดูผลการคัดเลือกเรียบร้อยแล้ว สามารถดำเนินการตามขั้นตอนด้านล่างได้เลย'
            : 'ขอบคุณที่ให้ความสนใจและเข้าร่วมการคัดเลือกคณะกรรมการสภานักเรียน โรงเรียนเมืองสุราษฎร์ธานี')
        : 'ประกาศผลการคัดเลือกอย่างเป็นทางการแล้ว กรุณาแตะที่ซองจดหมายด้านล่างเพื่อเปิดดูผลของคุณ';
      currentStepSummary = alreadyOpened
        ? `${isPassed ? 'สำเร็จครบทุกขั้นตอน' : 'ประกาศผลแล้ว'} : ${finalLabel}`
        : 'ขั้นตอนที่ 5/5 : แตะเปิดซองประกาศผล';

      steps[4].extraHtml = buildAdmissionEnvelopeHtml({
        uid: 'admWebResultEnvelope',
        applicantName: stripThaiPrefix(stu.name || appData.name) || 'ผู้สมัคร',
        appNumber: appData.appNumber || '-',
        isPassed,
        isPresident,
        statusLabel: finalLabel,
        alreadyOpened,
        compact: false
      });

      steps[4]._envelopeMeta = {
        uid: 'admWebResultEnvelope',
        storageKey: revealStorageKey,
        isPassed
      };
    }
  }

  const getStepVisual = (state) => {
    if (state === 'approved') {
      return {
        nodeClass: 'node-approved',
        iconHtml: '<i class="fa-solid fa-check"></i>',
        badgeClass: 'bg-green-100 text-green-700 border-green-200',
        titleColor: 'text-gray-900'
      };
    }
    if (state === 'pending') {
      return {
        nodeClass: 'node-pending pulse-active',
        iconHtml: '<i class="fa-regular fa-clock"></i>',
        badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
        titleColor: 'text-blue-700'
      };
    }
    if (state === 'returned') {
      return {
        nodeClass: 'node-returned pulse-active',
        iconHtml: '<i class="fa-solid fa-exclamation"></i>',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
        titleColor: 'text-amber-700'
      };
    }
    if (state === 'rejected') {
      return {
        nodeClass: 'node-rejected',
        iconHtml: '<i class="fa-solid fa-xmark"></i>',
        badgeClass: 'bg-red-50 text-red-600 border-red-200',
        titleColor: 'text-red-600'
      };
    }
    return {
      nodeClass: 'node-upcoming',
      iconHtml: '<i class="fa-solid fa-ellipsis"></i>',
      badgeClass: 'bg-gray-100 text-gray-500 border-gray-200',
      titleColor: 'text-gray-400'
    };
  };

  const timelineItemsHtml = steps
    .map((step, idx) => {
      const v = getStepVisual(step.state);
      const nextStep = steps[idx + 1];
      const connectorColor =
        step.state === 'approved' && nextStep && nextStep.state !== 'upcoming'
          ? 'bg-green-500'
          : 'bg-gray-200';

      return `
        <div class="timeline-item">
          <div class="timeline-connector ${connectorColor}"></div>
          <div class="timeline-node ${v.nodeClass}">${v.iconHtml}</div>
          <div class="flex-1 pt-0.5">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-1">
              <h5 class="font-extrabold text-sm sm:text-base ${v.titleColor}">
                ขั้นตอนที่ ${step.num} : ${escapeHTML(step.title)}
              </h5>
              <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${v.badgeClass}">
                ${step.statusLabel}
              </span>
            </div>
            <p class="text-xs sm:text-sm ${step.state === 'upcoming' ? 'text-gray-400' : 'text-gray-600'} leading-relaxed">
              ${step.desc}
            </p>
            ${step.extraHtml}
          </div>
        </div>
      `;
    })
    .join('');

  contentDiv.innerHTML = `
    <div class="bg-zinc-50/80 border border-zinc-200 rounded-3xl p-5 sm:p-6 mb-5">
      <div class="flex flex-col sm:flex-row items-center justify-between gap-4">
        <div class="text-center sm:text-left">
          <span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#4C1D95] bg-white border border-zinc-200 px-3 py-1 rounded-full mb-2">
            <i class="fa-solid fa-user-check"></i> ข้อมูลผู้สมัครสภานักเรียน
          </span>
          <h4 class="text-xl sm:text-2xl font-extrabold text-zinc-950 tracking-tight">${escapeHTML(stripThaiPrefix(stu.name || appData.name || ''))}</h4>
          <p class="text-zinc-500 text-xs sm:text-sm font-medium mt-0.5">
            รหัสนักเรียน: <b class="text-zinc-900">${escapeHTML(stdId || '')}</b> <span class="mx-1.5">·</span> ห้อง: <b class="text-zinc-900">${escapeHTML(stu.room || '-')}</b>
          </p>
          <div class="flex flex-wrap justify-center sm:justify-start gap-2 mt-3">
            <span class="bg-zinc-950 text-white text-xs font-bold px-3 py-1 rounded-full">${escapeHTML(appData.role || '')}</span>
            <span class="bg-white text-zinc-800 border border-zinc-200 text-xs font-semibold px-3 py-1 rounded-full">พรรค/สังกัด: ${escapeHTML(appData.party || '')}</span>
          </div>
        </div>
        <div class="app-number-box text-center shrink-0 w-full sm:w-auto min-w-[210px]">
          <div class="text-[10px] text-zinc-400 font-bold mb-1 uppercase tracking-[0.14em]">เลขที่ใบสมัคร</div>
          <div class="app-number-text">${safeAppNum}</div>
        </div>
      </div>
    </div>

    <div class="bg-white rounded-3xl border border-zinc-200 overflow-hidden">
      <div class="bg-white border-b border-zinc-100 px-5 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-2xl bg-zinc-950 text-white flex items-center justify-center text-sm shrink-0">
            <i class="fa-solid fa-list-check"></i>
          </div>
          <div>
            <h4 class="font-extrabold text-sm sm:text-base text-zinc-950 leading-tight">สถานะการดำเนินการตามขั้นตอน</h4>
            <p class="text-[11px] text-zinc-500">ติดตามความคืบหน้าการสมัครของคุณ</p>
          </div>
        </div>
        <span class="bg-purple-50 text-[#4C1D95] border border-purple-200 text-xs font-bold px-3.5 py-1.5 rounded-full self-start sm:self-auto">
          ${currentStepSummary}
        </span>
      </div>

      <div class="p-5 sm:p-7">${timelineItemsHtml}</div>

      <div class="bg-zinc-50/80 border-t border-zinc-100 px-5 sm:px-7 py-4">
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-[11px] font-semibold text-zinc-600">
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full bg-emerald-600 inline-block shrink-0"></span>
            <span>อนุมัติ / สำเร็จ</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full border-2 border-blue-600 bg-blue-50 inline-block shrink-0"></span>
            <span>รอดำเนินการ</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full border-2 border-amber-500 bg-amber-50 inline-block shrink-0"></span>
            <span>ตีกลับ / แก้ไข</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full border-2 border-red-500 bg-red-50 inline-block shrink-0"></span>
            <span>ปฏิเสธ / สละสิทธิ์</span>
          </div>
          <div class="flex items-center gap-2 col-span-2 sm:col-span-1">
            <span class="w-3 h-3 rounded-full border-2 border-zinc-300 bg-zinc-50 inline-block shrink-0"></span>
            <span>ยังไม่ดำเนินการ</span>
          </div>
        </div>
      </div>
    </div>

    ${
      settings.OpenChatEnabled && settings.OpenChatUrl
        ? `
    <div class="mt-4 bg-white border border-zinc-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
      <div class="flex items-center gap-3 text-left">
        <div class="w-10 h-10 rounded-2xl bg-[#06C755] text-white flex items-center justify-center text-lg shrink-0">
          <i class="fa-brands fa-line"></i>
        </div>
        <div class="min-w-0">
          <p class="text-[10px] font-extrabold text-emerald-700 uppercase tracking-wider">LINE OPENCHAT</p>
          <p class="text-xs sm:text-sm font-extrabold text-zinc-950 leading-snug">${escapeHTML(settings.OpenChatName || 'กลุ่มประสานงานผู้สมัครสภานักเรียน')}</p>
          <p class="text-[11px] text-zinc-500">กดเข้าร่วมกลุ่มเพื่อรับข่าวสารและนัดหมายจากสภานักเรียน</p>
        </div>
      </div>
      <a href="${escapeHTML(settings.OpenChatUrl)}" target="_blank" rel="noopener noreferrer"
        class="w-full sm:w-auto shrink-0 bg-[#06C755] hover:bg-[#05b34c] text-white font-bold text-xs px-5 py-2.5 rounded-full transition inline-flex items-center justify-center gap-1.5">
        <i class="fa-solid fa-arrow-up-right-from-square"></i> เข้าร่วมกลุ่ม
      </a>
    </div>`
        : ''
    }

    <div class="mt-5 fade-in bg-zinc-50/80 border border-zinc-200 rounded-2xl px-5 py-4 flex flex-col sm:flex-row items-center justify-center gap-3 text-center sm:text-left select-none">
      <div class="w-9 h-9 rounded-xl bg-white border border-zinc-200 text-[#4C1D95] flex items-center justify-center shrink-0">
        <i class="fa-solid fa-envelope-open-text text-sm"></i>
      </div>
      <div class="flex flex-col items-center sm:items-start gap-1">
        <p class="text-xs font-medium text-zinc-500 leading-relaxed">
          สถานะใบสมัครจะอัปเดตผ่านอีเมล
        </p>
        <span class="inline-block font-bold text-xs text-zinc-950 bg-white px-3 py-0.5 rounded-full border border-zinc-200 tracking-wide select-all">
          ${escapeHTML(
            appData.email ||
            currentUserFullEmail ||
            sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_EMAIL) ||
            `${String((Number(settings.CurrentAcademicYear || 2569) + 2)).slice(-2)}${String(stdId).trim().slice(-5)}@mst.ac.th`
          )}
        </span>
      </div>
    </div>
  `;

  if (steps[4]._envelopeMeta) {
    bindAdmissionEnvelopeReveal({
      containerEl: contentDiv,
      ...steps[4]._envelopeMeta,
      onRevealed: () => {
        // อัปเดตป้ายสถานะใน Timeline หลังเปิดซองเสร็จ
        renderStatusView(stdId, appData, settings);
      }
    });
  }
}

function confirmStudentAction(sheetName, rowIndex, actionStr, btn) {
  const msg =
    actionStr === 'ยืนยันสมัครต่อ'
      ? 'เมื่อกดยืนยันแล้ว คุณจะต้องเข้ารับการสัมภาษณ์ตามวันและเวลาที่กำหนด'
      : 'หากกดสละสิทธิ์แล้ว จะไม่สามารถกลับมาแก้ไขหรือขอรับสิทธิ์คืนได้อีก';
  window.Swal?.fire({
    title: `ยืนยันการ "${actionStr}" ?`,
    text: msg,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: actionStr === 'ยืนยันสมัครต่อ' ? '#16a34a' : '#dc2626',
    confirmButtonText: actionStr,
    cancelButtonText: 'ยกเลิก',
    customClass: { confirmButton: 'rounded-xl', cancelButton: 'rounded-xl' }
  }).then((result) => {
    if (result.isConfirmed) studentUpdateStatusAPI(sheetName, rowIndex, actionStr, btn);
  });
}

async function studentUpdateStatusAPI(sheetName, rowIndex, newStatus, btn) {
  if (btn) setBtnLoading(btn, 'กำลังดำเนินการ...');
  try {
    const res = await apiCall({
      action: 'updateStatus',
      sheet: sheetName,
      rowIndex: Number(rowIndex),
      status: newStatus
    });
    localStorage.removeItem('mstsc_cached_data');
    if (btn) resetBtnLoading(btn);
    if (res && res.status === 'success') {
      if (btn) {
        window.Swal?.fire({
          icon: 'success',
          title: 'ดำเนินการสำเร็จ',
          confirmButtonColor: '#6A1B9A'
        }).then(() => window.location.reload());
      }
    } else if (btn) {
      window.Swal?.fire(
        'ปฏิเสธการดำเนินการ',
        res?.message || 'ไม่สามารถอัปเดตสถานะได้ กรุณาเข้าสู่ระบบใหม่',
        'error'
      );
    }
  } catch {
    if (btn) {
      resetBtnLoading(btn);
      window.Swal?.fire('ผิดพลาด', 'ไม่สามารถอัปเดตสถานะได้', 'error');
    }
  }
}

// ==========================================================================
// ลอจิกฟอร์มใบสมัคร 3 ขั้นตอน (Application Form Logic)
// ==========================================================================
function toggleFormMode() {
  const role = document.getElementById('roleSelect')?.value;
  const stepperNav = document.getElementById('stepperNav');
  const fullFormSection = document.getElementById('fullFormSection');
  if (stepperNav) {
    stepperNav.classList.remove('hidden');
    stepperNav.style.display = 'block';
  }
  if (fullFormSection) {
    fullFormSection.classList.remove('hidden');
    fullFormSection.style.display = 'block';
  }

  const partyInputText = document.getElementById('partyNameText');
  const partySelectContainer = document.getElementById('committeePartyContainer');
  const partyHelpText = document.getElementById('partyHelpText');
  const presOnlyInfo = document.getElementById('presidentOnlyInfo');
  const membersSection = document.getElementById('partyMembersSection');
  const qualSection = document.getElementById('qualificationSection');
  const qualList = document.getElementById('qualList');

  if (role === 'ประธานนักเรียน') {
    if (partyInputText) partyInputText.style.display = 'block';
    if (partySelectContainer) partySelectContainer.style.display = 'none';
    if (partyHelpText) partyHelpText.style.display = 'none';
    if (presOnlyInfo) {
      presOnlyInfo.classList.remove('hidden');
      presOnlyInfo.style.display = 'block';
    }
    if (membersSection) {
      membersSection.classList.remove('hidden');
      membersSection.style.display = 'block';
    }
    if (memberCounter === 1) addMemberRow();

    if (qualList) {
      qualList.innerHTML = `
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(1) กำลังศึกษาอยู่ในระดับชั้นมัธยมศึกษาปีที่ 4</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(2) มีผลการเรียนเฉลี่ยสะสม (GPAX) ม.4 เทอม 1 <b class="text-gray-800">ไม่ต่ำกว่า 3.00</b></span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(3) มีความประพฤติเรียบร้อย ไม่เคยทำผิดระเบียบวินัยร้ายแรง</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(4) <b class="text-red-500">ไม่มีผลการเรียน 0, ร, มส หรือ มผ</b> ในภาคเรียนที่ผ่านมา</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(5) มีความเป็นผู้นำ มีจิตอาสา และเสียสละเพื่อส่วนรวม</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(6) ได้รับความเห็นชอบจากผู้ปกครองและครูที่ปรึกษา</span></li>
      `;
    }
  } else {
    const lockedPartyCard = document.getElementById('lockedPartyCard');
    if (partyInputText) partyInputText.style.display = 'none';
    if (lockedPartyName) {
      if (partySelectContainer) {
        partySelectContainer.classList.add('hidden');
        partySelectContainer.style.display = 'none';
      }
      if (partyHelpText) {
        partyHelpText.classList.add('hidden');
        partyHelpText.style.display = 'none';
      }
      lockedPartyCard?.classList.remove('hidden');
    } else {
      if (partySelectContainer) {
        partySelectContainer.classList.remove('hidden');
        partySelectContainer.style.display = 'flex';
      }
      if (partyHelpText) {
        partyHelpText.classList.remove('hidden');
        partyHelpText.style.display = 'block';
      }
      lockedPartyCard?.classList.add('hidden');
    }
    if (presOnlyInfo) presOnlyInfo.style.display = 'none';
    if (membersSection) membersSection.style.display = 'none';

    if (qualList) {
      qualList.innerHTML = `
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(1) กำลังศึกษาอยู่ในระดับชั้นมัธยมศึกษาปีที่ 4</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(2) มีผลการเรียนเฉลี่ยสะสม (GPAX) ม.4 เทอม 1 <b class="text-gray-800">ไม่ต่ำกว่า 2.50</b></span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(3) มีความประพฤติเรียบร้อย (ทั้งผู้สมัครสังกัดพรรคและผู้สมัครอิสระ)</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(4) <b class="text-red-500">ไม่มีผลการเรียน 0, ร, มส หรือ มผ</b> ในภาคเรียนที่ผ่านมา</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(5) มีจิตอาสาและพร้อมปฏิบัติงานเพื่อโรงเรียนอย่างเต็มความสามารถ</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(6) ได้รับความเห็นชอบจากผู้ปกครองและครูที่ปรึกษา</span></li>
      `;
    }
  }

  if (qualSection) {
    qualSection.classList.remove('hidden');
    qualSection.style.display = 'block';
  }
}

function toggleIndependent() {
  const isIndep = document.getElementById('isIndependent')?.checked;
  const partySelect = document.getElementById('partyNameSelect');
  if (!partySelect) return;
  if (isIndep) {
    partySelect.disabled = true;
    partySelect.classList.add('opacity-50');
  } else {
    partySelect.disabled = false;
    partySelect.classList.remove('opacity-50');
  }
}

function updateProgress(step) {
  for (let i = 1; i <= 3; i++) {
    const circle = document.getElementById(`stepCircle${i}`);
    const label = document.getElementById(`stepLabel${i}`);
    if (!circle || !label) continue;

    if (i < step) {
      circle.className =
        'step-indicator w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-xs ring-4 ring-emerald-50 transition-all duration-300';
      circle.innerHTML = '<i class="fa-solid fa-check"></i>';
      label.className = 'text-[11px] sm:text-xs font-extrabold text-emerald-700 mt-2';
    } else if (i === step) {
      circle.className =
        'step-indicator w-9 h-9 rounded-full bg-zinc-950 text-white flex items-center justify-center font-bold text-xs ring-4 ring-zinc-100 transition-all duration-300';
      safeSetText(circle, String(i));
      label.className = 'text-[11px] sm:text-xs font-extrabold text-zinc-950 mt-2';
    } else {
      circle.className =
        'step-indicator w-9 h-9 rounded-full bg-zinc-100 text-zinc-400 border border-zinc-200 flex items-center justify-center font-bold text-xs ring-4 ring-white transition-all duration-300';
      safeSetText(circle, String(i));
      label.className = 'text-[11px] sm:text-xs font-semibold text-zinc-400 mt-2';
    }
  }
  const progressBar = document.getElementById('progressBar');
  if (progressBar) {
    progressBar.style.width = step === 1 ? '0%' : step === 2 ? '50%' : '100%';
  }
}

function nextStep(step) {
  const role = document.getElementById('roleSelect')?.value;

  if (step === 1) {
    if (!role) {
      window.Swal?.fire('แจ้งเตือน', 'กรุณาเลือกตำแหน่งที่ต้องการสมัคร', 'warning');
      return;
    }
    const photoFile = document.getElementById('applicantPhoto')?.files?.[0];
    if (!photoFile && !usingOfficialPhoto) {
      window.Swal?.fire('แจ้งเตือน', 'กรุณาอัปโหลดรูปถ่ายผู้สมัคร', 'warning');
      return;
    }
    if (photoFile) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photoFile.type)) {
        window.Swal?.fire('ชนิดไฟล์ไม่รองรับ', 'รองรับเฉพาะไฟล์รูปภาพ JPG, PNG หรือ WEBP เท่านั้น', 'warning');
        return;
      }
      if (photoFile.size > 10 * 1024 * 1024) {
        window.Swal?.fire('แจ้งเตือน', 'ขนาดไฟล์รูปภาพต้องไม่เกิน 10 MB', 'warning');
        return;
      }
    }
  }

  if (step === 2) {
    if (role === 'ประธานนักเรียน') {
      if (!document.getElementById('partyNameText')?.value.trim()) {
        window.Swal?.fire('แจ้งเตือน', 'กรุณาระบุชื่อพรรค', 'warning');
        return;
      }
      if (!document.getElementById('partySlogan')?.value.trim()) {
        window.Swal?.fire('แจ้งเตือน', 'กรุณาระบุสโลแกนพรรค', 'warning');
        return;
      }
      if (!document.getElementById('partyPolicies')?.value.trim()) {
        window.Swal?.fire('แจ้งเตือน', 'กรุณาระบุนโยบายพรรค', 'warning');
        return;
      }
    } else if (!lockedPartyName) {
      const isIndep = document.getElementById('isIndependent')?.checked;
      if (!isIndep && !document.getElementById('partyNameSelect')?.value) {
        window.Swal?.fire('แจ้งเตือน', 'กรุณาเลือกพรรคที่สังกัด หรือเลือกผู้สมัครอิสระ', 'warning');
        return;
      }
    }
  }

  const currEl = document.getElementById(`step${step}`);
  const nextEl = document.getElementById(`step${step + 1}`);
  if (currEl) currEl.style.display = 'none';
  if (nextEl) nextEl.style.display = 'block';
  updateProgress(step + 1);
  const viewApp = document.getElementById('view-application');
  if (viewApp) {
    window.scrollTo({ top: viewApp.offsetTop - 50, behavior: 'smooth' });
  }
}

function prevStep(step) {
  const currEl = document.getElementById(`step${step}`);
  const prevEl = document.getElementById(`step${step - 1}`);
  if (currEl) currEl.style.display = 'none';
  if (prevEl) prevEl.style.display = 'block';
  updateProgress(step - 1);
  const viewApp = document.getElementById('view-application');
  if (viewApp) {
    window.scrollTo({ top: viewApp.offsetTop - 50, behavior: 'smooth' });
  }
}

function applyOfficialPhotoPreview() {
  if (!officialIdPhotoUrl) return;
  const previewWrapper = document.getElementById('photoPreviewWrapper');
  const previewImg = document.getElementById('photoPreviewImg');
  const uploadIcon = document.getElementById('uploadIconBox');
  const fileNameDisplay = document.getElementById('fileNameDisplay');
  const photoInput = document.getElementById('applicantPhoto');

  usingOfficialPhoto = true;
  if (photoInput) {
    photoInput.value = '';
    photoInput.removeAttribute('required');
  }
  if (previewImg) previewImg.src = officialIdPhotoUrl;
  previewWrapper?.classList.remove('hidden');
  uploadIcon?.classList.add('hidden');
  if (fileNameDisplay) {
    fileNameDisplay.innerHTML =
      '<i class="fa-solid fa-id-card mr-1"></i> ดึงรูปจากบัตรประจำตัวดิจิทัลแล้ว (กดเลือกไฟล์ด้านบนได้หากต้องการเปลี่ยนรูป)';
    fileNameDisplay.classList.remove('hidden');
  }
}

function previewApplicantPhoto(input) {
  const file = input?.files?.[0];
  const previewWrapper = document.getElementById('photoPreviewWrapper');
  const previewImg = document.getElementById('photoPreviewImg');
  const uploadIcon = document.getElementById('uploadIconBox');
  const fileNameDisplay = document.getElementById('fileNameDisplay');

  const restoreOrClear = () => {
    if (officialIdPhotoUrl) {
      applyOfficialPhotoPreview();
      return;
    }
    usingOfficialPhoto = false;
    previewWrapper?.classList.add('hidden');
    uploadIcon?.classList.remove('hidden');
    fileNameDisplay?.classList.add('hidden');
  };

  if (!file) {
    restoreOrClear();
    return;
  }

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    window.Swal?.fire('ชนิดไฟล์ไม่รองรับ', 'รองรับเฉพาะไฟล์รูปภาพ JPG, PNG หรือ WEBP เท่านั้น', 'warning');
    input.value = '';
    restoreOrClear();
    return;
  }

  if (file.size > 10 * 1024 * 1024) {
    window.Swal?.fire('ขนาดไฟล์เกินกำหนด', 'กรุณาอัปโหลดรูปภาพขนาดไม่เกิน 10 MB', 'warning');
    input.value = '';
    restoreOrClear();
    return;
  }

  usingOfficialPhoto = false;
  const reader = new FileReader();
  reader.onload = (e) => {
    if (previewImg) previewImg.src = String(e.target?.result || '');
    previewWrapper?.classList.remove('hidden');
    uploadIcon?.classList.add('hidden');
    if (fileNameDisplay) {
      fileNameDisplay.innerHTML = `<i class="fa-solid fa-check-circle mr-1"></i> แนบไฟล์สำเร็จ: ${escapeHTML(file.name)}`;
      fileNameDisplay.classList.remove('hidden');
    }
  };
  reader.readAsDataURL(file);
}

function addMemberRow() {
  if (memberCounter >= 30) return;
  memberCounter++;
  const container = document.getElementById('membersContainer');
  if (!container) return;

  const row = createSafeElement('div', {
    classes: ['grid', 'grid-cols-12', 'gap-2', 'items-center', 'bg-gray-50', 'p-2', 'rounded-xl', 'border', 'border-gray-200', 'shadow-sm', 'member-row', 'transition-all']
  });

  const numCol = createSafeElement('div', {
    classes: ['col-span-2', 'md:col-span-1', 'text-center', 'font-bold', 'text-gray-500', 'text-sm', 'mt-1', 'member-index'],
    text: `${memberCounter}.`
  });

  const idCol = createSafeElement('div', { classes: ['col-span-10', 'md:col-span-3'] });
  const idInput = createSafeElement('input', {
    classes: ['input-clean', 'text-center', 'text-sm', 'py-1.5', 'px-2', 'bg-white', 'input-member-id'],
    attributes: { type: 'text', maxlength: '5', placeholder: 'รหัสนักเรียน 5 หลัก' }
  });
  idCol.appendChild(idInput);

  const nameCol = createSafeElement('div', { classes: ['col-span-7', 'md:col-span-5'] });
  const nameInput = createSafeElement('input', {
    classes: ['input-clean', 'bg-gray-100', 'text-sm', 'py-1.5', 'px-2', 'memberName', 'text-gray-600'],
    attributes: { type: 'text', placeholder: 'ชื่อ-นามสกุล (ขึ้นอัตโนมัติ)', readonly: 'readonly' }
  });
  nameCol.appendChild(nameInput);

  const roomCol = createSafeElement('div', { classes: ['col-span-3', 'md:col-span-2'] });
  const roomInput = createSafeElement('input', {
    classes: ['input-clean', 'bg-gray-100', 'text-center', 'text-sm', 'py-1.5', 'px-2', 'memberRoom', 'text-gray-600'],
    attributes: { type: 'text', placeholder: 'ห้อง', readonly: 'readonly' }
  });
  roomCol.appendChild(roomInput);

  const delCol = createSafeElement('div', { classes: ['col-span-2', 'md:col-span-1', 'text-center'] });
  const delBtn = createSafeElement('button', {
    classes: ['btn-remove-member', 'text-red-500', 'hover:text-red-700', 'bg-red-50', 'hover:bg-red-100', 'w-8', 'h-8', 'rounded-lg', 'flex', 'items-center', 'justify-center', 'mx-auto', 'transition-colors'],
    attributes: { type: 'button' }
  });
  delBtn.appendChild(createSafeElement('i', { classes: ['fa-solid', 'fa-trash-can'] }));
  delCol.appendChild(delBtn);

  row.append(numCol, idCol, nameCol, roomCol, delCol);
  container.appendChild(row);

  if (memberCounter >= 30) {
    const addBtn = document.getElementById('addMemberBtn');
    if (addBtn) addBtn.style.display = 'none';
  }
}

function reindexMemberRows() {
  const rows = document.querySelectorAll('#membersContainer .member-row');
  memberCounter = 1 + rows.length;
  rows.forEach((row, idx) => {
    const idxEl = row.querySelector('.member-index');
    if (idxEl) safeSetText(idxEl, `${idx + 2}.`);
  });
  const addBtn = document.getElementById('addMemberBtn');
  if (addBtn && memberCounter < 30) {
    addBtn.style.display = 'flex';
  }
}

async function fetchStudentInfo(input) {
  const id = input.value.replace(/\D/g, '').trim();
  const row = input.closest('.member-row');
  if (!row) return;

  const nameInput = row.querySelector('.memberName');
  const roomInput = row.querySelector('.memberRoom');
  const leaderId = document.getElementById('studentId')?.value.trim() || '';
  const allMemberInputs = Array.from(document.querySelectorAll('.member-row .input-member-id'));
  const isDuplicate =
    allMemberInputs.some((el) => el !== input && el.value.trim() === id) || id === leaderId;

  if (id.length !== 5 || isDuplicate) {
    if (nameInput) nameInput.value = isDuplicate && id.length === 5 ? 'รหัสนักเรียนซ้ำในรายชื่อพรรค' : '';
    if (roomInput) roomInput.value = '';
    input.classList.remove('border-green-500', 'border-success', 'bg-green-50');
    return;
  }

  if (onlineStudentDB[id]) {
    if (nameInput) {
      nameInput.dataset.fullName = onlineStudentDB[id].name || '';
      nameInput.value = stripThaiPrefix(onlineStudentDB[id].name || '');
    }
    if (roomInput) roomInput.value = onlineStudentDB[id].room || '';
    input.classList.add('border-green-500', 'border-success', 'bg-green-50');
    return;
  }

  if (nameInput) {
    nameInput.dataset.fullName = '';
    nameInput.value = 'กำลังตรวจสอบ...';
  }
  try {
    const res = await apiCall({
      action: 'lookupM4Member',
      callerStdId: leaderId,
      memberStdId: id
    });
    if (res && res.status === 'success' && res.student) {
      onlineStudentDB[id] = res.student;
      if (nameInput) {
        nameInput.dataset.fullName = res.student.name || '';
        nameInput.value = stripThaiPrefix(res.student.name || '');
      }
      if (roomInput) roomInput.value = res.student.room || '';
      input.classList.add('border-green-500', 'border-success', 'bg-green-50');
    } else {
      if (nameInput) nameInput.value = res?.message || 'ไม่พบรหัสนี้ในระดับชั้น ม.4';
      if (roomInput) roomInput.value = '';
      input.classList.remove('border-green-500', 'border-success', 'bg-green-50');
    }
  } catch {
    if (nameInput) nameInput.value = '';
    if (roomInput) roomInput.value = '';
    input.classList.remove('border-green-500', 'border-success', 'bg-green-50');
  }
}

function getBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const rawDataUrl = String(event.target?.result || '');
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1200;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => reject(new Error('ไฟล์ที่เลือกไม่ใช่รูปภาพที่ถูกต้อง'));
      img.src = rawDataUrl;
    };
    reader.onerror = (error) => reject(error);
  });
}

function showSuccessReceiptModal(stdNameVal, role, finalPartyName, appNumber) {
  const now = new Date();
  const shortDate = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
  const timeStr = `${now.toLocaleDateString('th-TH')} ${now.toLocaleTimeString('th-TH')} น.`;

  openThermalReceiptModal({
    lockBackdrop: true,
    brandTitle: 'MSTSC ADMISSION',
    brandSubtitle: 'APPLICATION RECEIPT',
    clientLabel: 'ผู้สมัคร',
    clientValue: stripThaiPrefix(stdNameVal) || '-',
    clientRight: 'ONLINE',
    heroValue: appNumber || '-',
    heroMeta: `${timeStr} · SUBMITTED`,
    metaRows: [
      { label: 'ตำแหน่งที่สมัคร', value: role || '-' },
      { label: 'พรรค / สังกัด', value: finalPartyName || '-' },
      { label: 'ขั้นตอนถัดไป', value: 'ติดต่อรับใบสมัครฉบับจริงที่ห้องสภาฯ' }
    ],
    footerNote: 'PLEASE KEEP THIS RECEIPT',
    refCode: appNumber || '-',
    stampText: 'RECEIVED',
    stampSub: shortDate,
    stampTone: 'purple',
    statusTitlePrinting: 'กำลังพิมพ์ใบรับรองการสมัคร...',
    statusSubPrinting: 'บันทึกข้อมูลเข้าสู่ระบบรับสมัครเรียบร้อยแล้ว',
    statusTitleDone: 'ยื่นใบสมัครสำเร็จ!',
    statusSubDone: 'กรุณาบันทึกหน้าจอนี้ไว้เป็นหลักฐาน',
    primaryAction: {
      label: 'ไปยังหน้าติดตามขั้นตอนการสมัคร',
      icon: 'fa-solid fa-arrow-right',
      onClick: () => window.location.reload()
    },
    onClose: () => window.location.reload()
  });
}

async function verifyIfApplicationSaved(stdIdVal) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (attempt > 1) {
        await new Promise((r) => setTimeout(r, 2500));
      }
      const checkRes = await apiCall({ action: 'getStudentInit' });
      const appliedMatch = checkRes?.applied ? findStudentRobust(stdIdVal, checkRes.applied) : null;
      if (appliedMatch && appliedMatch.data) {
        return appliedMatch.data;
      }
    } catch {
      // Ignore retry error
    }
  }
  return null;
}

async function handleApplicationSubmit(e) {
  e.preventDefault();
  const photoFile = document.getElementById('applicantPhoto')?.files?.[0];
  const role = document.getElementById('roleSelect')?.value || '';

  if (
    role === 'ประธานนักเรียน' &&
    document.querySelectorAll('.member-row .input-member-id:not(.border-success)').length > 0
  ) {
    window.Swal?.fire(
      'ข้อมูลไม่ถูกต้อง',
      'กรุณาตรวจสอบรหัสนักเรียนของสมาชิกพรรคให้ถูกต้องครบทุกช่อง (หรือลบแถวที่ว่างออก)',
      'error'
    );
    return;
  }

  const submitBtn = document.getElementById('submitAppBtn');
  setBtnLoading(submitBtn, 'กำลังส่ง...');

  let photoBase64Data = '';
  if (photoFile) {
    try {
      photoBase64Data = await getBase64(photoFile);
    } catch (err) {
      resetBtnLoading(submitBtn);
      window.Swal?.fire('ไฟล์รูปภาพไม่ถูกต้อง', err?.message || 'กรุณาเลือกรูปถ่าย JPG หรือ PNG ใหม่อีกครั้ง', 'error');
      return;
    }
  }

  const membersList = [];
  let finalPartyName = '';

  if (lockedPartyName) {
    finalPartyName = lockedPartyName;
  } else if (role === 'ประธานนักเรียน') {
    finalPartyName = document.getElementById('partyNameText')?.value.trim() || '';
    document.querySelectorAll('.member-row').forEach((row) => {
      const nameEl = row.querySelector('.memberName');
      const name = nameEl?.dataset.fullName || nameEl?.value || '';
      const room = row.querySelector('.memberRoom')?.value || '';
      if (name) membersList.push({ name, room });
    });
  } else if (document.getElementById('isIndependent')?.checked) {
    finalPartyName = 'ผู้สมัครอิสระ';
  } else {
    finalPartyName = document.getElementById('partyNameSelect')?.value || '';
  }

  const stdIdVal = document.getElementById('studentId')?.value || '';
  const stdNameVal = document.getElementById('studentName')?.value || '';
  const payload = {
    action: 'apply',
    email: currentUserFullEmail,
    studentId: stdIdVal,
    name: stdNameVal,
    room: String(document.getElementById('studentRoom')?.value || '').replace('ห้อง ', ''),
    position: role,
    party: finalPartyName,
    slogan: document.getElementById('partySlogan')?.value || '',
    policies: document.getElementById('partyPolicies')?.value || '',
    photoBase64: photoBase64Data,
    useOfficialPhoto: Boolean(!photoFile && usingOfficialPhoto && officialIdPhotoUrl),
    members: membersList
  };

  try {
    const resData = await apiCall(payload);
    if (resData?.status === 'success') {
      localStorage.removeItem('mstsc_cached_data');
      showSuccessReceiptModal(stdNameVal, role, finalPartyName, resData.appNumber);
      return;
    }

    // กรณี Gateway คืนค่า Error แต่ข้อมูลอาจบันทึกเสร็จแล้ว ให้เช็กฐานข้อมูลซ้ำก่อนแจ้งเตือน
    const savedApp = await verifyIfApplicationSaved(stdIdVal);
    if (savedApp) {
      localStorage.removeItem('mstsc_cached_data');
      showSuccessReceiptModal(stdNameVal, role, finalPartyName, savedApp.appNumber);
      return;
    }

    window.Swal?.fire('เกิดข้อผิดพลาด', resData?.message || 'ไม่สามารถส่งใบสมัครได้', 'error');
    resetBtnLoading(submitBtn);
  } catch {
    // กรณีรอนานหรือเน็ตสะดุด ให้เช็กฐานข้อมูลซ้ำสูงสุด 2 รอบก่อนแจ้ง Error
    const savedApp = await verifyIfApplicationSaved(stdIdVal);
    if (savedApp) {
      localStorage.removeItem('mstsc_cached_data');
      showSuccessReceiptModal(stdNameVal, role, finalPartyName, savedApp.appNumber);
      return;
    }

    window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถส่งข้อมูลได้ กรุณาลองใหม่อีกครั้ง', 'error');
    resetBtnLoading(submitBtn);
  }
}

function showPreparationInfo() {
  window.Swal?.fire({
    title: '<strong class="text-mst-purple text-xl">สิ่งที่ต้องเตรียมก่อนสมัคร</strong>',
    html: `
      <div class="text-left text-sm text-gray-700 space-y-3 mt-3">
        <div class="bg-gray-50 p-3 rounded-lg border border-gray-200">
          <p class="font-bold text-gray-800"><i class="fa-brands fa-google text-red-500 w-5"></i> 1. บัญชี Google ของโรงเรียน หรือ LINE</p>
          <p class="text-xs mt-1 ml-6">ใช้อีเมลรหัสนักเรียน @mst.ac.th หรือเข้าสู่ระบบด้วย LINE ที่ผูกกับรหัสนักเรียน</p>
        </div>
        <div class="bg-gray-50 p-3 rounded-lg border border-gray-200">
          <p class="font-bold text-gray-800"><i class="fa-solid fa-image text-blue-500 w-5"></i> 2. ไฟล์รูปถ่ายชุดนักเรียนหน้าตรง</p>
          <p class="text-xs mt-1 ml-6">ไฟล์ .JPG หรือ .PNG ขนาดไม่เกิน 10MB</p>
        </div>
        <div class="bg-purple-50 p-3 rounded-lg border border-purple-200">
          <p class="font-bold text-purple-800"><i class="fa-solid fa-users text-purple-500 w-5"></i> 3. ข้อมูลพรรคและรหัสนักเรียนสมาชิก (กรณีประธานนักเรียน)</p>
          <p class="text-xs mt-1 ml-6 text-purple-700">เตรียมชื่อพรรค สโลแกน นโยบาย และ <b>รหัสนักเรียน 5 หลัก</b> ของสมาชิกในพรรค (สูงสุด 30 คน)</p>
        </div>
        <div class="bg-gray-50 p-3 rounded-lg border border-gray-200">
          <p class="font-bold text-gray-800"><i class="fa-solid fa-file-contract text-green-500 w-5"></i> 4. คุณสมบัติผลการเรียน</p>
          <p class="text-xs mt-1 ml-6">ม.4 เทอม 1 (ประธานฯ เกรดเฉลี่ยไม่ต่ำกว่า 3.00 / กรรมการฯ ไม่ต่ำกว่า 2.50 และไม่มี 0, ร, มส, มผ)</p>
        </div>
      </div>
    `,
    confirmButtonColor: '#6A1B9A',
    confirmButtonText: 'รับทราบ',
    customClass: { confirmButton: 'rounded-xl font-bold' }
  });
}

function showStudentGuide() {
  window.Swal?.fire({
    title: '<strong class="text-blue-700 text-xl">คู่มือและขั้นตอนการสมัคร 5 ขั้นตอน</strong>',
    html: `
      <div class="text-left text-sm text-gray-700 space-y-3 mt-3">
        <p><b>ขั้นตอนที่ 1 ยื่นใบสมัครออนไลน์:</b> เข้าสู่ระบบด้วยอีเมลโรงเรียนหรือ LINE กรอกข้อมูลและอัปโหลดรูปถ่ายให้ครบถ้วน</p>
        <p><b>ขั้นตอนที่ 2 รับใบสมัครและส่งเอกสารฉบับจริง:</b> รอสภานักเรียน พิมพ์ใบสมัครให้ แล้วมารับที่<b>ห้องสภานักเรียน</b> นำไปขอความคิดเห็นชอบ (ผู้ปกครอง/ครูที่ปรึกษา/หัวหน้าระดับ) พร้อมแนบผลการเรียนนำส่งคืนที่ห้องสภานักเรียน</p>
        <p><b>ขั้นตอนที่ 3 ยืนยันสิทธิ์สมัครต่อ:</b> เมื่อเอกสารผ่านการตรวจสอบแล้ว ให้เข้ามากดปุ่ม <b>"ยืนยันสมัครต่อ"</b> หรือ <b>"สละสิทธิ์การสมัคร"</b> ตามเวลาที่กำหนด</p>
        <p><b>ขั้นตอนที่ 4 เข้ารับการสัมภาษณ์:</b> ตรวจสอบหมายเลขคิวสัมภาษณ์ (Q-XXX) และเข้าสัมภาษณ์ตามวัน เวลา สถานที่ที่ระบุ</p>
        <p class="text-mst-purple font-bold">ขั้นตอนที่ 5 ประกาศผลและรายงานตัว: ตรวจสอบผลการคัดเลือกและกดลิงก์รายงานตัวเข้าปฏิบัติหน้าที่</p>
      </div>
    `,
    confirmButtonColor: '#1d4ed8',
    confirmButtonText: 'เข้าใจแล้ว',
    customClass: { confirmButton: 'rounded-xl font-bold' }
  });
}

// ==========================================================================
// DOM Ready & Event Binding
// ==========================================================================
document.addEventListener('DOMContentLoaded', async () => {
  printSecurityConsoleWarning();
  initOneSignalSDK();
  initWebViewGuard();
  initCustomDropdownEngine();

  // ผูกปุ่ม Header & Login
  document.getElementById('btnRefresh')?.addEventListener('click', function () {
    refreshDataSilently(this);
  });
  document.getElementById('navLogoutBtn')?.addEventListener('click', logoutStudent);
  document.getElementById('lineLoginBtn')?.addEventListener('click', handleLineAdmissionLogin);
  document.getElementById('btnShowPrepInfo')?.addEventListener('click', showPreparationInfo);
  document.getElementById('btnShowStudentGuide')?.addEventListener('click', showStudentGuide);

  // ผูกปุ่มและ Input ในฟอร์มใบสมัคร
  document.getElementById('roleSelect')?.addEventListener('change', toggleFormMode);
  document.getElementById('applicantPhoto')?.addEventListener('change', function () {
    previewApplicantPhoto(this);
  });
  document.getElementById('isIndependent')?.addEventListener('change', toggleIndependent);

  document.getElementById('btnStep1Next')?.addEventListener('click', () => nextStep(1));
  document.getElementById('btnStep2Prev')?.addEventListener('click', () => prevStep(2));
  document.getElementById('btnStep2Next')?.addEventListener('click', () => nextStep(2));
  document.getElementById('btnStep3Prev')?.addEventListener('click', () => prevStep(3));

  document.getElementById('addMemberBtn')?.addEventListener('click', addMemberRow);
  document.getElementById('admissionForm')?.addEventListener('submit', handleApplicationSubmit);

  // Event Delegation สำหรับตารางสมาชิกพรรค (ค้นหารหัสนักเรียน ม.4 และลบแถว)
  const membersContainer = document.getElementById('membersContainer');
  membersContainer?.addEventListener('keyup', (e) => {
    const targetInput = e.target.closest('.input-member-id');
    if (targetInput) {
      fetchStudentInfo(targetInput);
    }
  });
  membersContainer?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('.btn-remove-member');
    if (removeBtn) {
      removeBtn.closest('.member-row')?.remove();
      reindexMemberRows();
    }
  });

  // Event Delegation สำหรับปุ่มในหน้าตรวจสอบสถานะ (ยืนยันสิทธิ์ / สละสิทธิ์ / เปิด Push Notification)
  const statusContent = document.getElementById('statusContent');
  statusContent?.addEventListener('click', (e) => {
    const confirmBtn = e.target.closest('button[data-action="confirm-status"]');
    if (confirmBtn) {
      const { sheet, row, status } = confirmBtn.dataset;
      confirmStudentAction(sheet, Number(row), status, confirmBtn);
      return;
    }

    const pushBtn = e.target.closest('#btnEnablePush');
    if (pushBtn && window.OneSignalDeferred) {
      const stdId5 = pushBtn.dataset.stdId || '';
      window.OneSignalDeferred.push(async (OS) => {
        try {
          if (stdId5) await OS.login(stdId5);
          await OS.Notifications.requestPermission();
        } catch {
          OS.Slidedown?.promptPush();
        }
      });
    }
  });

  // รองรับ Pull-to-Refresh บนมือถือ/PWA
  let touchStartY = 0;
  let isPulling = false;
  window.addEventListener(
    'touchstart',
    (e) => {
      if (window.scrollY <= 0) {
        touchStartY = e.touches[0].clientY;
        isPulling = true;
      }
    },
    { passive: true }
  );
  window.addEventListener(
    'touchend',
    (e) => {
      if (!isPulling) return;
      isPulling = false;
      const touchEndY = e.changedTouches[0].clientY;
      if (window.scrollY <= 0 && touchEndY - touchStartY > 110) {
        refreshDataSilently(document.getElementById('btnRefresh'));
      }
    },
    { passive: true }
  );

  // โหลดข้อมูลเริ่มต้น
  await fetchInitialData();

  // ตรวจสอบกรณี Redirect กลับมาจากหน้าล็อกอินของ LINE LIFF
  const isReturningFromLine =
    sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_PENDING) === '1' ||
    window.location.search.includes('code=') ||
    window.location.search.includes('liff.state=');

  if (!sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.STD_LOGIN) && isReturningFromLine && window.liff) {
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_PENDING);
    try {
      await window.liff.init({ liffId: ENV_CONFIG.ADMISSION_LIFF_ID });
      if (window.liff.isLoggedIn()) {
        currentLineAccessToken = window.liff.getAccessToken();
        if (currentLineAccessToken) {
          sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.STD_LINE_TOKEN, currentLineAccessToken);
        }
        const statusRes = await connectApiCall({ action: 'getLineIdentityStatus' });
        if (statusRes?.status === 'success' && statusRes.linkedUser) {
          applyLinkedLineStudent(statusRes.linkedUser);
        } else {
          await promptBindLineWithSchoolEmail();
        }
      }
    } catch {
      // Ignore LIFF redirect check error
    }
  }
});