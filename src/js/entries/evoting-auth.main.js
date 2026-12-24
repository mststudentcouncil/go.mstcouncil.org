/**
 * @file evoting-auth.main.js
 * @description Entry Point สำหรับหน้าเข้าสู่ระบบผู้ลงคะแนน (/e-voting/index.html)
 * ตรวจสอบสิทธิ์ผู้ลงคะแนนผ่าน Cloud Run (/api/evoting) โดยไม่ใช้ Anonymous Auth และไม่ยิง Firestore โดยตรง
 */

import {
  auth,
  EVOTING_CONSTANTS,
  translateFirebaseError
} from '../services/evoting-firebase.service.js';
import {
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js';
import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText, stripThaiPrefix } from '../utils/sanitizer.js';
import { resolveDefaultAvatar } from '../utils/default-avatar.js';
import { printSecurityConsoleWarning } from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const CONNECT_API_URL = ENV_CONFIG.ENDPOINTS.CONNECT;
const EVOTING_API_URL = ENV_CONFIG.ENDPOINTS.EVOTING || '/api/gateway?service=evoting';
const EVOTING_LIFF_ID = EVOTING_CONSTANTS.EVOTING_LIFF_ID;
const UNIFIED_CACHE_KEYS = ENV_CONFIG.STORAGE_KEYS.UNIFIED_CACHE_KEYS;
const VOTER_SESSION_KEY = EVOTING_CONSTANTS.VOTER_SESSION_KEY;
const EVOTING_STUDENT_URL =
  window.location.hostname === 'vote.mstcouncil.org' ? '/student' : '/e-voting/student.html';
const EVOTING_ADMIN_URL =
  window.location.hostname.endsWith('mstcouncil.org')
    ? 'https://admin.mstcouncil.org/vote'
    : '/e-voting/admin.html';

let currentLinePic = '';
let currentLineAccessToken = '';
let pendingStaffReg = null;
let otpInterval = null;

function sanitizeImgUrl(url, fallback = '/logo.webp') {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) return s;
  return fallback;
}

async function callEvotingApi(payload, bearerToken = '') {
  const sep = EVOTING_API_URL.includes('?') ? '&' : '?';
  const headers = { 'Content-Type': 'application/json' };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }
  const res = await fetch(`${EVOTING_API_URL}${sep}t=${Date.now()}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  return res.json();
}

function getSavedUnifiedViewer() {
  for (const key of UNIFIED_CACHE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.std_id) return parsed;
    } catch {
      // Ignore invalid cache
    }
  }
  return null;
}

function saveUnifiedViewer(userObj) {
  if (!userObj || !userObj.std_id) return;
  const existing = getSavedUnifiedViewer();
  let merged = { ...userObj };
  if (existing && String(existing.std_id) === String(userObj.std_id)) {
    merged = {
      ...existing,
      ...userObj,
      fullName:
        existing.fullName && existing.fullName.length >= (userObj.fullName || '').length
          ? existing.fullName
          : userObj.fullName,
      level:
        existing.level && /^SC\d+/i.test(existing.level)
          ? existing.level
          : userObj.level || existing.level,
      plan: userObj.plan || existing.plan || '-',
      linePic: userObj.linePic || existing.linePic || ''
    };
  }
  const cacheSafe = { ...merged, officialPhotoUrl: '' };
  const raw = JSON.stringify(cacheSafe);
  UNIFIED_CACHE_KEYS.forEach((k) => {
    try {
      localStorage.setItem(k, raw);
    } catch {
      // Ignore quota error
    }
  });
}

function showFullScreenLoading(text) {
  const overlay = document.getElementById('auth-overlay');
  const overlayContent = document.getElementById('auth-overlay-content');
  if (overlay && overlayContent) {
    overlay.style.removeProperty('display');
    overlay.classList.remove('hidden', 'is-blooming', 'is-bloom-fade', 'opacity-0');
    overlay.classList.add('mst-loader-screen', 'flex');
    overlayContent.innerHTML = window.MstscLoader?.svgMarkup
      ? `${window.MstscLoader.svgMarkup}<p class="mst-loader-text">${escapeHTML(text)}</p>`
      : `
      <i class="fas fa-circle-notch fa-spin text-4xl text-[#4C1D95] mb-3"></i>
      <h2 class="text-sm font-bold text-zinc-800 tracking-tight">${escapeHTML(text)}</h2>
    `;
  }
}

function hideFullScreenLoading() {
  const overlay = document.getElementById('auth-overlay');
  if (!overlay) return;
  if (window.MstscLoader?.bloomHide && overlay.classList.contains('mst-loader-screen')) {
    window.MstscLoader.bloomHide(overlay);
  } else {
    overlay.classList.add('hidden');
    overlay.classList.remove('flex');
  }
}

function showFullScreenError(title, desc) {
  const overlay = document.getElementById('auth-overlay');
  const overlayContent = document.getElementById('auth-overlay-content');
  if (overlay && overlayContent) {
    overlay.style.removeProperty('display');
    overlay.classList.remove('hidden', 'mst-loader-screen', 'is-blooming', 'is-bloom-fade', 'opacity-0');
    overlay.classList.add('flex');
    overlayContent.innerHTML = `
      <div class="bg-white rounded-3xl p-7 text-center w-full shadow-xl border border-zinc-200 space-y-4">
        <div class="w-14 h-14 bg-red-50 text-red-600 rounded-2xl flex items-center justify-center mx-auto border border-red-100">
          <i class="fa-solid fa-circle-exclamation text-2xl"></i>
        </div>
        <div>
          <h2 class="text-lg font-extrabold text-zinc-950">${escapeHTML(title)}</h2>
          <p class="text-xs text-zinc-500 font-medium mt-1 leading-relaxed">${escapeHTML(desc)}</p>
        </div>
        <button type="button" id="btnErrorReload" class="btn-main w-full py-3 text-xs">
          <i class="fa-solid fa-arrow-left"></i> กลับไปหน้าแรก
        </button>
      </div>
    `;
    overlayContent
      .querySelector('#btnErrorReload')
      ?.addEventListener('click', () => hideFullScreenLoading());
  }
}

function confirmContactSupport() {
  window.Swal?.fire({
    title: 'พบปัญหาในการใช้งาน?',
    text: 'ระบบจะนำคุณไปยังแอปพลิเคชัน LINE เพื่อพูดคุยปัญหากับผู้ดูแลระบบ ต้องการดำเนินการต่อหรือไม่?',
    icon: 'info',
    showCancelButton: true,
    confirmButtonColor: '#4C1D95',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ใช่, ไปที่ LINE',
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'swal-glass' }
  }).then((result) => {
    if (result.isConfirmed) {
      window.open('https://lin.ee/Os28nIs', '_blank', 'noopener,noreferrer');
    }
  });
}

function initQuickConnectBanner() {
  const savedViewer = getSavedUnifiedViewer();
  const quickBox = document.getElementById('quickConnectBox');
  if (!savedViewer || !savedViewer.std_id || !quickBox) return;

  const avatarEl = document.getElementById('quickConnectAvatar');
  const nameEl = document.getElementById('quickConnectName');
  const metaEl = document.getElementById('quickConnectMeta');
  const btnEl = document.getElementById('quickConnectBtn');

  if (avatarEl) {
    avatarEl.src = resolveDefaultAvatar(savedViewer);
  }
  safeSetText(nameEl, stripThaiPrefix(savedViewer.fullName) || `รหัส ${savedViewer.std_id}`);
  if (metaEl) {
    const isStaff =
      savedViewer.role === 'TEACHER' ||
      savedViewer.role === 'STAFF' ||
      savedViewer.level === 'ครู/บุคลากร';
    safeSetText(
      metaEl,
      isStaff
        ? `บุคลากร • ${savedViewer.department || savedViewer.plan || '-'}`
        : `รหัส ${savedViewer.std_id} • ชั้น ${savedViewer.level || '-'}${
            savedViewer.room && savedViewer.room !== '-' ? '/' + savedViewer.room : ''
          }`
    );
  }

  quickBox.classList.remove('hidden');
  btnEl?.addEventListener('click', () => {
    if (window.liff && window.liff.isLoggedIn()) {
      document.getElementById('lineLoginBtn')?.click();
    } else {
      handleGoogleVoterLogin();
    }
  });
}

async function handleGoogleVoterLogin() {
  showFullScreenLoading('กำลังเข้าสู่ระบบด้วย Google...');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    hd: EVOTING_CONSTANTS.ALLOWED_DOMAIN,
    prompt: 'select_account'
  });

  try {
    const result = await signInWithPopup(auth, provider);
    const user = result.user;
    const email = String(user.email || '').trim().toLowerCase();

    const adminList = EVOTING_CONSTANTS.ADMIN_EMAILS || [EVOTING_CONSTANTS.ADMIN_EMAIL];
    if (adminList.includes(email)) {
      window.location.href = EVOTING_ADMIN_URL;
      return;
    }

    if (!email.endsWith(`@${EVOTING_CONSTANTS.ALLOWED_DOMAIN}`)) {
      await auth.signOut();
      showFullScreenError(
        'ไม่มีสิทธิ์ใช้งานระบบ',
        'กรุณาใช้อีเมล @mst.ac.th ของโรงเรียนเมืองสุราษฎร์ธานีเท่านั้น'
      );
      return;
    }

    showFullScreenLoading('กำลังตรวจสอบสิทธิ์กับระบบกลาง...');
    const firebaseIdToken = await user.getIdToken();
    const res = await callEvotingApi({ action: 'verifyVoterLogin' }, firebaseIdToken);

    if (res?.status === 'is_admin') {
      window.location.href = EVOTING_ADMIN_URL;
      return;
    }

    if (res?.status === 'suspended') {
      await auth.signOut();
      showFullScreenError('ถูกระงับการใช้งาน', res.message || 'บัญชีนี้ถูกระงับสิทธิ์การลงคะแนน');
      return;
    }

    if (res?.status === 'need_staff_reg') {
      pendingStaffReg = { id: res.staffId, email };
      hideFullScreenLoading();
      const staffModal = document.getElementById('staffRegModal');
      staffModal?.classList.remove('hidden');
      staffModal?.classList.add('flex');
      return;
    }

    if (res?.status === 'success' && res.voter) {
      const v = res.voter;
      const officialAvatar = sanitizeImgUrl(v.officialPhotoUrl, '');
      const profile = {
        id: v.id,
        email,
        name: v.name,
        level: v.level,
        room: v.room,
        role: v.role,
        loginMethod: 'google',
        officialPhotoUrl: officialAvatar
      };
      saveUnifiedViewer({
        std_id: v.id,
        fullName: v.name,
        level: v.level,
        department: v.isStaff ? v.room : undefined,
        room: v.room,
        role: v.isStaff ? 'TEACHER' : 'STUDENT',
        officialPhotoUrl: officialAvatar
      });
      sessionStorage.setItem(VOTER_SESSION_KEY, JSON.stringify(profile));
      window.location.href = EVOTING_STUDENT_URL;
      return;
    }

    await auth.signOut();
    showFullScreenError(
      'ไม่มีสิทธิ์ใช้งานระบบ',
      res?.message || 'ไม่พบรายชื่อของคุณในฐานข้อมูลผู้มีสิทธิ์ลงคะแนน'
    );
  } catch (error) {
    if (error?.code !== 'auth/popup-closed-by-user') {
      await auth.signOut().catch(() => {});
      showFullScreenError('เกิดข้อผิดพลาด', translateFirebaseError(error));
    } else {
      hideFullScreenLoading();
    }
  }
}

async function cancelStaffReg() {
  const staffModal = document.getElementById('staffRegModal');
  staffModal?.classList.add('hidden');
  staffModal?.classList.remove('flex');
  pendingStaffReg = null;
  await auth.signOut().catch(() => {});
}

async function handleStaffRegSubmit(e) {
  e.preventDefault();
  if (!pendingStaffReg || !auth.currentUser) return;

  const name = (document.getElementById('regStaffName')?.value || '').trim();
  let dept = document.getElementById('regStaffDept')?.value || '';
  if (dept === 'อื่นๆ') {
    dept = (document.getElementById('regStaffOther')?.value || '').trim();
  }
  if (!name || !dept) return;

  const staffModal = document.getElementById('staffRegModal');
  staffModal?.classList.add('hidden');
  staffModal?.classList.remove('flex');
  showFullScreenLoading('กำลังสร้างบัญชีใช้งาน...');

  try {
    const firebaseIdToken = await auth.currentUser.getIdToken();
    const res = await callEvotingApi(
      { action: 'registerStaffVoter', name, dept },
      firebaseIdToken
    );

    if (res?.status !== 'success' || !res.voter) {
      throw new Error(res?.message || 'ไม่สามารถสร้างบัญชีบุคลากรได้');
    }

    const v = res.voter;
    const officialAvatar = sanitizeImgUrl(v.officialPhotoUrl, '');
    const profile = {
      id: v.id,
      email: pendingStaffReg.email,
      name: v.name,
      level: 'ครู/บุคลากร',
      room: v.room,
      role: 'staff',
      loginMethod: 'google',
      officialPhotoUrl: officialAvatar
    };
    saveUnifiedViewer({
      std_id: v.id,
      fullName: v.name,
      level: 'ครู/บุคลากร',
      department: v.room,
      room: v.room,
      role: 'TEACHER',
      officialPhotoUrl: officialAvatar
    });
    sessionStorage.setItem(VOTER_SESSION_KEY, JSON.stringify(profile));
    window.location.href = EVOTING_STUDENT_URL;
  } catch (error) {
    showFullScreenError('ลงทะเบียนล้มเหลว', error?.message || 'ไม่สามารถลงทะเบียนได้');
  }
}

async function checkLineAndConnectAccount(lineAccessToken = '') {
  showFullScreenLoading('กำลังซิงค์ข้อมูลกับ MSTSC Connect...');
  currentLineAccessToken = lineAccessToken || '';

  if (!currentLineAccessToken) {
    showFullScreenError('เซสชัน LINE ไม่สมบูรณ์', 'กรุณากดเข้าสู่ระบบด้วย LINE ใหม่อีกครั้ง');
    return;
  }

  try {
    const res = await callEvotingApi({
      action: 'verifyVoterLogin',
      lineAccessToken: currentLineAccessToken
    });

    if (res?.status === 'success' && res.voter) {
      const v = res.voter;
      const officialAvatar = sanitizeImgUrl(v.officialPhotoUrl || res.linkedUser?.officialPhotoUrl, '');
      const profile = {
        id: v.id,
        name: v.name,
        level: v.level,
        room: v.room,
        role: v.role,
        loginMethod: 'line',
        lineAccessToken: currentLineAccessToken,
        officialPhotoUrl: officialAvatar
      };
      saveUnifiedViewer({
        ...(res.linkedUser || {}),
        std_id: v.id,
        fullName: res.linkedUser?.fullName || v.name,
        level: res.linkedUser?.level || v.level,
        room: res.linkedUser?.room || v.room,
        role: v.isStaff ? 'TEACHER' : res.linkedUser?.role || 'STUDENT',
        officialPhotoUrl: officialAvatar
      });
      sessionStorage.setItem(VOTER_SESSION_KEY, JSON.stringify(profile));
      window.location.href = EVOTING_STUDENT_URL;
      return;
    }

    if (res?.status === 'not_linked') {
      hideFullScreenLoading();
      document.getElementById('line-link-modal')?.classList.remove('hidden');
      return;
    }

    if (res?.status === 'suspended') {
      showFullScreenError('ถูกระงับการใช้งาน', res.message || 'บัญชีนี้ถูกระงับสิทธิ์การลงคะแนน');
      return;
    }

    showFullScreenError(
      'ไม่มีสิทธิ์ลงคะแนน',
      res?.message || 'ไม่พบรายชื่อของคุณในฐานข้อมูลผู้มีสิทธิ์ลงคะแนน'
    );
  } catch {
    showFullScreenError(
      'เกิดข้อผิดพลาด',
      'ไม่สามารถตรวจสอบฐานข้อมูลได้ กรุณาลองใหม่อีกครั้ง'
    );
  }
}

function cancelOtpProcess() {
  if (otpInterval) clearInterval(otpInterval);
  document.getElementById('line-link-modal')?.classList.add('hidden');
  setTimeout(() => {
    document.getElementById('step2_otp')?.classList.add('hidden');
    document.getElementById('step1_email')?.classList.remove('hidden');
    const otpInput = document.getElementById('linkOtpInput');
    if (otpInput) otpInput.value = '';
    safeSetText(
      document.getElementById('modalSubtitle'),
      'ยืนยันตัวตนด้วยอีเมล @mst.ac.th เพียงครั้งเดียวเพื่อใช้งานทุกระบบ'
    );
  }, 250);
}

function startOtpTimer() {
  if (otpInterval) clearInterval(otpInterval);
  let timeLeft = 300;

  const timerText = document.getElementById('otpTimerText');
  const progressBar = document.getElementById('otpProgressBar');
  if (!timerText || !progressBar) return;

  safeSetText(timerText, '05:00');
  timerText.className =
    'mt-1 font-black text-2xl tracking-wider transition-colors duration-500 text-emerald-600';
  progressBar.style.width = '100%';
  progressBar.className =
    'h-full rounded-full transition-all duration-1000 ease-linear bg-gradient-to-r from-green-500 to-emerald-500';

  otpInterval = setInterval(() => {
    timeLeft--;
    const m = Math.floor(timeLeft / 60);
    const s = timeLeft % 60;
    safeSetText(
      timerText,
      `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    );
    progressBar.style.width = `${(timeLeft / 300) * 100}%`;

    if (timeLeft === 120) {
      timerText.classList.replace('text-emerald-600', 'text-orange-500');
      progressBar.classList.replace('from-green-500', 'from-orange-400');
      progressBar.classList.replace('to-emerald-500', 'to-orange-500');
    } else if (timeLeft === 60) {
      timerText.classList.replace('text-orange-500', 'text-red-600');
      progressBar.classList.replace('from-orange-400', 'from-red-500');
      progressBar.classList.replace('to-orange-500', 'to-red-600');
    }

    if (timeLeft <= 0) {
      clearInterval(otpInterval);
      document.getElementById('line-link-modal')?.classList.add('hidden');
      window.Swal?.fire({
        icon: 'error',
        title: 'หมดเวลา',
        text: 'รหัส OTP หมดอายุแล้ว กรุณาขอรับรหัสใหม่อีกครั้ง',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      }).then(() => {
        document.getElementById('step2_otp')?.classList.add('hidden');
        document.getElementById('step1_email')?.classList.remove('hidden');
        const otpInput = document.getElementById('linkOtpInput');
        if (otpInput) otpInput.value = '';
        document.getElementById('line-link-modal')?.classList.remove('hidden');
      });
    }
  }, 1000);
}

/**
 * ขอรับรหัส OTP ผ่านเซิร์ฟเวอร์ MSTSC Connect โดยตรง
 */
async function handleRequestOtp() {
  const emailInput = (document.getElementById('linkEmailInput')?.value || '')
    .trim()
    .toLowerCase()
    .replace('@mst.ac.th', '')
    .replace(/\s+/g, '');

  const pdpaConsent = Boolean(document.getElementById('pdpaConsent')?.checked);
  if (!pdpaConsent) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรุณากดยอมรับเงื่อนไข',
      text: 'คุณต้องยินยอมนโยบาย PDPA ก่อนทำรายการ',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const match = emailInput.match(/^(\d{2})(\d{5})$/);
  if (!match) {
    window.Swal?.fire({
      icon: 'error',
      title: 'รูปแบบไม่ถูกต้อง',
      text: 'กรุณากรอกเฉพาะตัวเลข 7 หลัก (เช่น 7012345)',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const fullEmailAddress = `${emailInput}@mst.ac.th`;
  showFullScreenLoading('กำลังตรวจสอบฐานข้อมูลและส่งรหัส OTP...');

  try {
    const token =
      currentLineAccessToken ||
      (window.liff && window.liff.isLoggedIn() ? window.liff.getAccessToken() : '');
    const sep = CONNECT_API_URL.includes('?') ? '&' : '?';
    const res = await fetch(`${CONNECT_API_URL}${sep}t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'requestConnectOtp',
        emailPrefix: emailInput,
        lineAccessToken: token
      })
    });
    const data = await res.json();
    hideFullScreenLoading();

    if (!data || data.status !== 'success') {
      document.getElementById('line-link-modal')?.classList.remove('hidden');
      window.Swal?.fire({
        icon: 'error',
        title: 'ไม่สามารถส่งรหัส OTP ได้',
        text: data?.message || 'กรุณาตรวจสอบรหัสอีเมลอีกครั้ง',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }

    document.getElementById('line-link-modal')?.classList.remove('hidden');
    document.getElementById('step1_email')?.classList.add('hidden');
    document.getElementById('step2_otp')?.classList.remove('hidden');
    safeSetText(
      document.getElementById('modalSubtitle'),
      `ส่งรหัสไปยัง ${fullEmailAddress} เรียบร้อยแล้ว`
    );

    startOtpTimer();
  } catch {
    showFullScreenError('เกิดข้อผิดพลาด', 'ไม่สามารถส่งอีเมลได้ โปรดลองอีกครั้ง');
  }
}

/**
 * ตรวจสอบรหัส OTP กับเซิร์ฟเวอร์ MSTSC Connect แล้วเข้าสู่ระบบผ่าน /api/evoting
 */
async function handleVerifyOtp() {
  const inputOtp = (document.getElementById('linkOtpInput')?.value || '')
    .replace(/\D/g, '')
    .trim();

  if (inputOtp.length !== 6) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'รหัสไม่ครบ',
      text: 'กรุณากรอกรหัส OTP 6 หลักให้ครบถ้วน',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  document.getElementById('line-link-modal')?.classList.add('hidden');
  showFullScreenLoading('กำลังตรวจสอบรหัส OTP กับเซิร์ฟเวอร์...');

  try {
    const token =
      currentLineAccessToken ||
      (window.liff && window.liff.isLoggedIn() ? window.liff.getAccessToken() : '');
    const sep = CONNECT_API_URL.includes('?') ? '&' : '?';
    const res = await fetch(`${CONNECT_API_URL}${sep}t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'verifyConnectOtp',
        otpCode: inputOtp,
        lineAccessToken: token
      })
    });
    const data = await res.json();

    if (!data || data.status !== 'success') {
      hideFullScreenLoading();
      document.getElementById('line-link-modal')?.classList.remove('hidden');
      window.Swal?.fire({
        icon: 'error',
        title: 'รหัสไม่ถูกต้อง',
        text: data?.message || 'รหัส OTP ไม่ตรงกัน หรือหมดอายุแล้ว',
        confirmButtonColor: '#EF4444',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }

    clearInterval(otpInterval);
    await checkLineAndConnectAccount(token);
  } catch {
    showFullScreenError('เกิดข้อผิดพลาด', 'ไม่สามารถตรวจสอบรหัสได้ โปรดลองอีกครั้ง');
  }
}

window.addEventListener(
  'error',
  (e) => {
    const el = e.target;
    if (el && el.tagName === 'IMG' && !el.dataset.fallbackApplied) {
      el.dataset.fallbackApplied = 'true';
      el.src = '/logo.webp';
    }
  },
  true
);

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initCustomDropdownEngine();
  initQuickConnectBanner();

  document
    .getElementById('btnContactSupport')
    ?.addEventListener('click', confirmContactSupport);

  const loginBtn = document.getElementById('loginBtn');
  if (loginBtn) {
    const ua = navigator.userAgent;
    const isInAppBrowser =
      /FBAN|FBAV|Instagram|Twitter|Threads|TikTok|Snapchat|Line/i.test(ua);

    if (isInAppBrowser) {
      loginBtn.classList.add('opacity-45', 'pointer-events-none');
      const spanText = loginBtn.querySelector('span:last-of-type');
      if (spanText) safeSetText(spanText, 'ใช้ปุ่ม LINE ด้านล่างแทน (เปิดในแอป)');

      const warningMsg = document.createElement('div');
      warningMsg.className =
        'text-amber-900 text-[11px] font-medium mt-2.5 mb-2 leading-relaxed bg-amber-50/80 p-3.5 rounded-2xl border border-amber-200 text-left';
      warningMsg.innerHTML = `<div class="flex items-start gap-2">
        <i class="fa-solid fa-circle-info text-amber-700 mt-0.5 shrink-0"></i>
        <span>คุณกำลังเปิดผ่านเบราว์เซอร์ในแอป แนะนำให้กดปุ่ม <b>"เข้าสู่ระบบด้วย LINE"</b> ด้านล่าง หรือเปิดใน Safari / Chrome</span>
      </div>`;
      loginBtn.parentNode?.insertBefore(warningMsg, loginBtn.nextSibling);
    }

    loginBtn.addEventListener('click', handleGoogleVoterLogin);
  }

  document.getElementById('regStaffDept')?.addEventListener('change', (e) => {
    const otherDiv = document.getElementById('regStaffOtherDiv');
    const otherInput = document.getElementById('regStaffOther');
    if (!otherDiv || !otherInput) return;
    if (e.target.value === 'อื่นๆ') {
      otherDiv.classList.remove('hidden');
      otherInput.required = true;
    } else {
      otherDiv.classList.add('hidden');
      otherInput.required = false;
    }
  });

  document
    .getElementById('btnCancelStaffReg')
    ?.addEventListener('click', cancelStaffReg);
  document
    .getElementById('staffRegForm')
    ?.addEventListener('submit', handleStaffRegSubmit);

  onAuthStateChanged(auth, (user) => {
    if (
      user &&
      (window.location.pathname === '/' ||
        window.location.pathname.endsWith('index.html') ||
        window.location.pathname.endsWith('/e-voting/') ||
        window.location.pathname.endsWith('/e-voting'))
    ) {
      const adminList = EVOTING_CONSTANTS.ADMIN_EMAILS || [EVOTING_CONSTANTS.ADMIN_EMAIL];
      if (adminList.includes(String(user.email || '').trim().toLowerCase())) {
        window.location.href = EVOTING_ADMIN_URL;
      } else if (sessionStorage.getItem(VOTER_SESSION_KEY)) {
        window.location.href = EVOTING_STUDENT_URL;
      }
    }
  });

  // กรณีมีเซสชัน LINE ค้างอยู่ใน sessionStorage ให้เข้าหน้าคูหาได้ทันที
  try {
    const savedSess = JSON.parse(sessionStorage.getItem(VOTER_SESSION_KEY) || 'null');
    if (savedSess && savedSess.loginMethod === 'line' && savedSess.lineAccessToken) {
      window.location.href = EVOTING_STUDENT_URL;
      return;
    }
  } catch {
    sessionStorage.removeItem(VOTER_SESSION_KEY);
  }

  const lineLoginBtn = document.getElementById('lineLoginBtn');
  if (lineLoginBtn && window.liff) {
    window.liff
      .init({ liffId: EVOTING_LIFF_ID })
      .then(async () => {
        if (
          window.liff.isInClient() &&
          window.liff.isLoggedIn() &&
          !sessionStorage.getItem(VOTER_SESSION_KEY)
        ) {
          try {
            const profile = await window.liff.getProfile();
            currentLinePic = sanitizeImgUrl(profile.pictureUrl, '');
            await checkLineAndConnectAccount(window.liff.getAccessToken() || '');
          } catch {
            // Ignore auto LIFF warning
          }
        }
      })
      .catch(() => {});

    lineLoginBtn.addEventListener('click', () => {
      showFullScreenLoading('กำลังเชื่อมต่อ LINE & MSTSC Connect...');
      window.liff.ready.then(async () => {
        if (!window.liff.isLoggedIn()) {
          window.liff.login({ redirectUri: window.location.href });
        } else {
          try {
            const profile = await window.liff.getProfile();
            currentLinePic = sanitizeImgUrl(profile.pictureUrl, '');
            const accessToken = window.liff.getAccessToken() || '';
            await checkLineAndConnectAccount(accessToken);
          } catch {
            showFullScreenError(
              'เกิดข้อผิดพลาด',
              'ไม่สามารถดึงข้อมูลจาก LINE ได้ กรุณาลองใหม่อีกครั้ง'
            );
          }
        }
      });
    });
  }

  document.getElementById('linkEmailInput')?.addEventListener('input', function () {
    this.value = this.value
      .toLowerCase()
      .replace('@mst.ac.th', '')
      .replace(/[^0-9]/g, '')
      .slice(0, 7);
  });

  document.getElementById('linkOtpInput')?.addEventListener('input', function () {
    this.value = this.value.replace(/[^0-9]/g, '').slice(0, 6);
  });

  document
    .getElementById('requestOtpBtn')
    ?.addEventListener('click', handleRequestOtp);
  document
    .getElementById('verifyOtpBtn')
    ?.addEventListener('click', handleVerifyOtp);
  document
    .getElementById('cancelLinkBtn')
    ?.addEventListener('click', cancelOtpProcess);
});