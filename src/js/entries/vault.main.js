/**
 * @file vault.main.js
 * @description Entry Point สำหรับคลังจัดเก็บเกียรติบัตรสภานักเรียน (/vault/index.html) ดีไซน์ LINE LIFF
 * รองรับ Single Sign-On ร่วมกับ MSTSC Connect และป้องกัน IDOR / DOM XSS 100%
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { resolveDefaultAvatar } from '../utils/default-avatar.js';
import {
  printSecurityConsoleWarning,
  parseJwtPayload,
  isJwtExpired,
  initWebViewGuard
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const VAULT_API_URL = ENV_CONFIG.ENDPOINTS.VAULT;
const VAULT_SESSION_KEY = ENV_CONFIG.STORAGE_KEYS.VAULT_AUTH_SESSION;
const UNIFIED_CACHE_KEYS = ENV_CONFIG.STORAGE_KEYS.UNIFIED_CACHE_KEYS;

let currentViewer = null;
let userId = '';
let userName = '';
let idToken = '';
let fileData = {};
let allCerts = [];

function getSavedUnifiedViewer() {
  for (const key of UNIFIED_CACHE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.std_id) return parsed;
    } catch {
      // Ignore parse error
    }
  }
  return null;
}

function saveUnifiedViewer(userObj) {
  if (!userObj || !userObj.std_id) return;
  const existing = getSavedUnifiedViewer() || {};
  const merged = {
    ...existing,
    ...userObj,
    fullName: userObj.fullName || existing.fullName || userName,
    officialPhotoUrl: ''
  };
  const raw = JSON.stringify(merged);
  UNIFIED_CACHE_KEYS.forEach((k) => {
    try {
      localStorage.setItem(k, raw);
    } catch {
      // Ignore storage error
    }
  });
}

function setLoader(text) {
  safeSetText(document.getElementById('loaderText'), text || 'กำลังตรวจสอบข้อมูล...');
  document.getElementById('globalLoader')?.classList.remove('hidden');
}

function hideLoader() {
  const el = document.getElementById('globalLoader');
  if (!el) return;
  if (window.MstscLoader?.bloomHide) window.MstscLoader.bloomHide(el);
  else el.classList.add('hidden');
}

function sanitizeSafeImgUrl(url, fallback = '/logo.webp') {
  const s = String(url ?? '').trim();
  if (/^https:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) {
    return s;
  }
  return fallback;
}

async function callVaultApi(payload) {
  if (!idToken || isJwtExpired(idToken)) {
    sessionStorage.removeItem(VAULT_SESSION_KEY);
    localStorage.removeItem(VAULT_SESSION_KEY);
    window.Swal?.fire({
      icon: 'info',
      title: 'เซสชันหมดอายุ',
      text: 'กรุณาเข้าสู่ระบบด้วยบัญชี Google (@mst.ac.th) ใหม่อีกครั้ง',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    }).then(() => window.location.reload());
    return { status: 'error', isSessionExpired: true };
  }

  const { httpStatus, data } = await ApiClient.postGateway(
    VAULT_API_URL,
    { ...payload, std_id: userId },
    { idToken }
  );

  if (httpStatus === 401 || data?.isSessionExpired) {
    sessionStorage.removeItem(VAULT_SESSION_KEY);
    localStorage.removeItem(VAULT_SESSION_KEY);
    window.Swal?.fire({
      icon: 'info',
      title: 'เซสชันหมดอายุ',
      text: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    }).then(() => window.location.reload());
    return { status: 'error', isSessionExpired: true };
  }
  return data;
}

// =========================================================================
// ระบบแสดงป๊อปอัปโปรไฟล์มุมขวาบน (มาตรฐานเดียวกับ LINE LIFF ทุกระบบ)
// =========================================================================
function initHeaderProfileAvatar() {
  const profBtn = document.getElementById('headerProfileBtn');
  const profImg = document.getElementById('headerProfileImg');
  const refreshBtn = document.getElementById('btnRefreshVault');

  if (profBtn) {
    profBtn.classList.remove('hidden');
    profBtn.classList.add('flex');
  }
  if (refreshBtn) {
    refreshBtn.classList.remove('hidden');
    refreshBtn.classList.add('flex');
  }
  if (profImg) {
    const saved = getSavedUnifiedViewer();
    const fallbackAvatar = resolveDefaultAvatar(saved || { fullName: userName });
    profImg.onerror = () => {
      profImg.onerror = null;
      profImg.src = fallbackAvatar;
    };
    profImg.src = sanitizeSafeImgUrl(currentViewer?.officialPhotoUrl, fallbackAvatar);
  }
}

function closeAccountPopover() {
  const el = document.getElementById('mstscProfilePopover');
  if (el) {
    el.classList.add('opacity-0', 'scale-95', '-translate-y-1');
    setTimeout(() => el.remove(), 150);
  }
}

function formatShortPlan(rawPlan) {
  if (!rawPlan || rawPlan === '-') return '';
  const s = String(rawPlan).trim();
  if (s.includes('(S.M.T.)')) return 'วิทย์-คณิต-เทคฯ (S.M.T.)';
  if (s.includes('(S.M.E.)')) return 'วิทย์-คณิต-อังกฤษ (S.M.E.)';
  if (s.includes('(S.M.)')) return 'วิทย์-คณิต (S.M.)';
  return s
    .replace(/^ห้องเรียนพิเศษ\s*:?\s*/, '')
    .replace(/^แผนการเรียน\s*:?\s*/, '')
    .replace(/^กลุ่มสาระการเรียนรู้/, 'กลุ่มสาระ')
    .replace(/วิทยาศาสตร์\s*-\s*คณิตศาสตร์/, 'วิทย์ - คณิต')
    .replace(/คณิตศาสตร์\s*-\s*ภาษาอังกฤษ/, 'คณิต - อังกฤษ')
    .replace(/ภาษาไทย\s*-\s*สังคมศึกษา/, 'ไทย - สังคม')
    .trim();
}

function openAccountModal(evt) {
  if (evt) evt.stopPropagation();
  if (!userId) return;

  const existing = document.getElementById('mstscProfilePopover');
  if (existing) {
    closeAccountPopover();
    return;
  }

  const saved = getSavedUnifiedViewer() || {};
  const levelStr = saved.level || 'คณะกรรมการสภาฯ';
  const roomStr = saved.room && saved.room !== '-' ? `/${saved.room}` : '';
  const statusText = /^SC\d+/i.test(levelStr) ? levelStr : `${levelStr}${roomStr}`;
  const shortPlan = formatShortPlan(saved.plan || '');
  const fallbackAvatar = resolveDefaultAvatar(saved || { fullName: userName });
  const avatarSrc = sanitizeSafeImgUrl(currentViewer?.officialPhotoUrl || saved.officialPhotoUrl, fallbackAvatar);

  const triggerEl = document.getElementById('headerProfileBtn');
  const rect = triggerEl
    ? triggerEl.getBoundingClientRect()
    : { bottom: 64, right: window.innerWidth - 16 };
  const topPos = Math.round(rect.bottom + 10);
  const rightPos = Math.max(12, Math.round(window.innerWidth - rect.right));

  const pop = document.createElement('div');
  pop.id = 'mstscProfilePopover';
  pop.style.top = `${topPos}px`;
  pop.style.right = `${rightPos}px`;
  pop.className =
    'fixed z-[9999] w-72 bg-white/95 backdrop-blur-xl rounded-[1.75rem] p-4 shadow-[0_20px_50px_rgba(30,27,75,0.18)] border border-purple-200/80 font-sans text-left transition-all duration-150 ease-out opacity-0 scale-95 -translate-y-1 origin-top-right';

  pop.innerHTML = `
    <div class="flex items-center gap-3.5 px-1">
      <img src="${escapeHTML(avatarSrc)}" referrerpolicy="no-referrer" alt="Avatar" class="w-12 h-12 rounded-full object-cover border-2 border-mstYellow shadow-xs bg-white shrink-0">
      <div class="min-w-0 flex-1">
        <h3 class="text-sm font-black text-gray-900 truncate leading-snug">${escapeHTML(userName || '-')}</h3>
        <p class="text-xs font-bold text-gray-400 font-mono mt-0.5">ID : ${escapeHTML(userId)}</p>
      </div>
    </div>

    <div class="mt-3.5 bg-gradient-to-r from-mstPurple to-purple-800 text-white rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-sm">
      <div class="flex items-center gap-2 shrink-0">
        <span class="w-5 h-5 rounded-full bg-white/20 text-mstYellow flex items-center justify-center text-[10px] shrink-0">
          <i class="fa-solid fa-star"></i>
        </span>
        <span class="text-xs font-black tracking-wide">${escapeHTML(statusText)}</span>
      </div>
      ${
        shortPlan
          ? `<span class="text-[11px] font-bold text-purple-100 bg-white/15 px-2.5 py-0.5 rounded-lg border border-white/15 truncate min-w-0">${escapeHTML(shortPlan)}</span>`
          : ''
      }
    </div>

    <div class="border-t border-gray-100 my-2.5"></div>

    <div class="space-y-1">
      <a href="https://liff.line.me/2008923798-xBa4D5Dv?view=connect" class="w-full px-3 py-2.5 rounded-xl hover:bg-purple-50 text-gray-700 hover:text-mstPurple font-bold text-xs flex items-center justify-between transition group">
        <div class="flex items-center gap-3">
          <i class="fa-regular fa-id-card text-sm w-4 text-center text-mstPurple"></i>
          <span>ข้อมูลของฉัน</span>
        </div>
        <i class="fa-solid fa-chevron-right text-[10px] text-gray-300 group-hover:text-mstPurple transition"></i>
      </a>
      <a href="https://connect.mstcouncil.org/" class="w-full px-3 py-2.5 rounded-xl hover:bg-purple-50 text-gray-700 hover:text-mstPurple font-bold text-xs flex items-center justify-between transition group">
        <div class="flex items-center gap-3">
          <i class="fa-solid fa-grip text-sm w-4 text-center text-mstPurple"></i>
          <span>เมนูหลักบริการนักเรียน</span>
        </div>
        <i class="fa-solid fa-chevron-right text-[10px] text-gray-300 group-hover:text-mstPurple transition"></i>
      </a>
      <button type="button" data-action="logout-vault" class="w-full px-3 py-2.5 rounded-xl hover:bg-rose-50 text-rose-600 font-bold text-xs flex items-center gap-3 transition text-left">
        <i class="fa-solid fa-arrow-right-from-bracket text-sm w-4 text-center"></i>
        <span>ออกจากระบบคลังเกียรติบัตร</span>
      </button>
    </div>
  `;

  pop.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('button[data-action="logout-vault"]')) {
      closeAccountPopover();
      confirmLogout();
    }
  });
  const popImg = pop.querySelector('img[alt="Avatar"]');
  if (popImg) {
    popImg.onerror = () => {
      popImg.onerror = null;
      popImg.src = fallbackAvatar;
    };
  }
  document.body.appendChild(pop);

  requestAnimationFrame(() => {
    pop.classList.remove('opacity-0', 'scale-95', '-translate-y-1');
  });
}

// =========================================================================
// ระบบเข้าสู่ระบบ (MSTSC Connect SSO + Google @mst.ac.th)
// =========================================================================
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
  safeSetText(nameEl, savedViewer.fullName || `รหัส ${savedViewer.std_id}`);
  safeSetText(
    metaEl,
    `รหัส ${savedViewer.std_id} • ${savedViewer.level || 'สภานักเรียน'}`
  );

  quickBox.classList.remove('hidden');
  btnEl?.addEventListener('click', () => {
    // ห้ามส่ง token ว่างเปล่าเพื่อข้ามการยืนยันตัวตน ให้แจ้งผู้ใช้กดปุ่มเข้าสู่ระบบด้วย Google (@mst.ac.th)
    const gBtn = document.querySelector('.g_id_signin div[role="button"]');
    if (gBtn) {
      gBtn.click();
    } else {
      window.Swal?.fire({
        icon: 'info',
        title: 'ยืนยันตัวตนเพื่อความปลอดภัย',
        text: 'กรุณากดปุ่มเข้าสู่ระบบด้วยบัญชี Google (@mst.ac.th) ด้านล่างเพื่อยืนยันสิทธิ์เข้าคลังเกียรติบัตร',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  });
}

window.handleVaultGoogleLogin = async (response) => {
  const payload = parseJwtPayload(response?.credential);
  if (!payload || !payload.email) return;

  const email = String(payload.email).trim().toLowerCase();
  const hd = String(payload.hd || '').trim().toLowerCase();
  if (!email.endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`) || hd !== ENV_CONFIG.ALLOWED_EMAIL_DOMAIN) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ปฏิเสธการเข้าถึง',
      text: 'กรุณาใช้อีเมลของโรงเรียน (@mst.ac.th) เท่านั้น',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const emailPrefix = email.split('@')[0];
  if (!/^\d{5,7}$/.test(emailPrefix)) {
    window.Swal?.fire({
      icon: 'error',
      title: 'รูปแบบอีเมลไม่ถูกต้อง',
      text: 'กรุณาใช้อีเมลรหัสนักเรียนรูปแบบมาตรฐาน (เช่น 7012345@mst.ac.th)',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const stdId = emailPrefix.slice(-5);
  await verifyVaultAccess({
    stdId,
    fallbackName: payload.name || '',
    token: response.credential
  });
};

async function verifyVaultAccess({ stdId, fallbackName, token }) {
  setLoader('กำลังตรวจสอบสิทธิ์คณะกรรมการสภานักเรียน...');
  userId = stdId;
  idToken = token || '';

  try {
    const data = await callVaultApi({ action: 'verifyLogin', std_id: stdId });
    hideLoader();

    if (!data || data.isSessionExpired) return;

    if (data.status === 'success') {
      userName = data.name || fallbackName || `รหัส ${stdId}`;
      let officialPhotoUrl = getSavedUnifiedViewer()?.officialPhotoUrl || '';
      if (idToken) {
        try {
          const { data: idRes } = await ApiClient.postGateway(
            ENV_CONFIG.ENDPOINTS.CONNECT,
            { action: 'getLineIdentityStatus' },
            { idToken }
          );
          if (idRes?.status === 'success' && idRes.linkedUser?.officialPhotoUrl) {
            officialPhotoUrl = idRes.linkedUser.officialPhotoUrl;
          }
        } catch {
          // ใช้รูปเริ่มต้นถ้ายังไม่ได้ออกบัตรดิจิทัล
        }
      }

      currentViewer = {
        std_id: userId,
        fullName: userName,
        officialPhotoUrl
      };

      sessionStorage.setItem(
        VAULT_SESSION_KEY,
        JSON.stringify({
          std_id: userId,
          name: userName,
          officialPhotoUrl,
          idToken
        })
      );
      localStorage.removeItem(VAULT_SESSION_KEY);
      saveUnifiedViewer(currentViewer);

      openVaultWorkspace();
    } else if (data.status === 'forbidden') {
      sessionStorage.removeItem(VAULT_SESSION_KEY);
      localStorage.removeItem(VAULT_SESSION_KEY);
      window.Swal?.fire({
        title: 'ตรวจสอบไม่พบสิทธิ์',
        text:
          data.message ||
          'ระบบนี้สำหรับคณะกรรมการสภานักเรียนเท่านั้น หากคุณเป็นคณะกรรมการฯ กรุณารายงานตัวในระบบ SC REGIS ก่อนเข้าใช้งาน',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#4C1D95',
        cancelButtonColor: '#94A3B8',
        confirmButtonText: 'ไปหน้ารายงานตัว (SC REGIS)',
        cancelButtonText: 'ปิดหน้าต่าง',
        customClass: { popup: 'swal-glass' }
      }).then((result) => {
        if (result.isConfirmed) {
          window.location.href = 'https://regis.mstcouncil.org/';
        }
      });
    } else {
      window.Swal?.fire({
        icon: 'error',
        title: 'ข้อผิดพลาด',
        text: data.message || 'ไม่สามารถตรวจสอบสิทธิ์ได้',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  } catch {
    hideLoader();
    window.Swal?.fire({
      icon: 'error',
      title: 'ระบบขัดข้อง',
      text: 'ไม่สามารถเชื่อมต่อฐานข้อมูลคลังเกียรติบัตรได้',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  }
}

function openVaultWorkspace() {
  document.getElementById('loginSection')?.classList.add('hidden');
  const mainEl = document.getElementById('mainContent');
  if (mainEl) {
    mainEl.classList.remove('hidden');
    mainEl.classList.add('flex');
  }
  document.getElementById('bottomNavBar')?.classList.remove('hidden');
  initHeaderProfileAvatar();
  loadCerts();
}

function confirmLogout() {
  window.Swal?.fire({
    title: 'ออกจากระบบคลังเกียรติบัตร?',
    text: 'คุณต้องการออกจากระบบใช่หรือไม่',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ออกจากระบบ',
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'swal-glass' }
  }).then((result) => {
    if (result.isConfirmed) {
      sessionStorage.removeItem(VAULT_SESSION_KEY);
      localStorage.removeItem(VAULT_SESSION_KEY);
      localStorage.removeItem('mstsc_userid');
      localStorage.removeItem('mstsc_name');
      UNIFIED_CACHE_KEYS.forEach((k) => {
        try {
          localStorage.removeItem(k);
          sessionStorage.removeItem(k);
        } catch {
          // Ignore storage error
        }
      });
      window.location.reload();
    }
  });
}

// =========================================================================
// ระบบสลับแท็บบนมือถือ (Bottom Navigation)
// =========================================================================
function switchBottomTab(tab) {
  if (tab === 'story') {
    generateIGStory();
    return;
  }

  ['list', 'upload'].forEach((t) => {
    document
      .getElementById('bNav_' + t)
      ?.classList.toggle('nav-item-active', t === tab);
  });

  const uploadPane = document.getElementById('vaultUploadPane');
  const listPane = document.getElementById('vaultListPane');

  if (tab === 'upload') {
    uploadPane?.classList.remove('hidden');
    listPane?.classList.add('hidden', 'lg:block');
  } else {
    uploadPane?.classList.add('hidden');
    listPane?.classList.remove('hidden');
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// =========================================================================
// โหลด แสดงผล ค้นหา และจัดการเกียรติบัตร
// =========================================================================
async function loadCerts(showToast = false) {
  const loader = document.getElementById('certLoader');
  const refIcon = document.getElementById('refreshIcon');
  loader?.classList.remove('hidden');
  loader?.classList.add('flex');
  refIcon?.classList.add('fa-spin');

  try {
    const data = await callVaultApi({ action: 'getMyCerts', std_id: userId });
    loader?.classList.add('hidden');
    loader?.classList.remove('flex');
    refIcon?.classList.remove('fa-spin');

    if (data && data.status === 'success') {
      allCerts = Array.isArray(data.data) ? data.data : [];
      safeSetText(
        document.getElementById('certCountBadge'),
        `${allCerts.length} รายการ`
      );
      safeSetText(
        document.getElementById('certCount'),
        `จัดเก็บแล้ว ${allCerts.length} รายการ (พื้นที่ไม่จำกัด)`
      );
      updateStats();
      renderFilteredCerts();

      if (showToast) {
        window.Swal?.fire({
          toast: true,
          position: 'top-end',
          icon: 'success',
          title: 'อัปเดตคลังเกียรติบัตรล่าสุดแล้ว',
          showConfirmButton: false,
          timer: 1400
        });
      }
    }
  } catch {
    loader?.classList.add('hidden');
    loader?.classList.remove('flex');
    refIcon?.classList.remove('fa-spin');
    window.Swal?.fire({
      icon: 'error',
      title: 'ระบบขัดข้อง',
      text: 'ไม่สามารถดึงข้อมูลคลังเกียรติบัตรได้',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  }
}

function updateStats() {
  const counts = {};
  allCerts.forEach((c) => {
    if (c.award) counts[c.award] = (counts[c.award] || 0) + 1;
  });

  const statsArea = document.getElementById('statsRow');
  if (!statsArea) return;
  statsArea.innerHTML = '';

  const colorMap = {
    'ชนะเลิศ': 'from-amber-400 to-orange-500 text-white',
    'รองชนะเลิศอันดับ 1': 'from-amber-300 to-amber-500 text-mstDark',
    'เหรียญทอง': 'from-yellow-300 to-amber-400 text-mstDark',
    'เหรียญเงิน': 'from-slate-300 to-slate-400 text-slate-900',
    'เหรียญทองแดง': 'from-orange-300 to-amber-600 text-white',
    'เข้าร่วม': 'from-mstPurple to-purple-700 text-white',
    'ผ่านการอบรม': 'from-indigo-600 to-purple-700 text-white'
  };

  const entries = Object.entries(counts).filter(([, count]) => count > 0);
  if (entries.length === 0) return;

  statsArea.innerHTML = entries
    .map(([label, count]) => {
      const theme = colorMap[label] || 'from-mstPurple to-purple-800 text-white';
      return `
        <div class="bg-gradient-to-br ${theme} rounded-2xl p-4 shadow-sm relative overflow-hidden">
          <div class="relative z-10">
            <p class="text-[10px] font-black opacity-90 uppercase tracking-wider truncate">${escapeHTML(label)}</p>
            <p class="text-2xl sm:text-3xl font-black mt-0.5 leading-tight">${Number(count) || 0}</p>
          </div>
          <i class="fa-solid fa-medal absolute -bottom-2 -right-2 text-4xl opacity-20 -rotate-12 pointer-events-none"></i>
        </div>
      `;
    })
    .join('');
}

function renderFilteredCerts() {
  const kw = (document.getElementById('searchCertInput')?.value || '')
    .trim()
    .toLowerCase();
  const awardFlt = document.getElementById('filterAwardSelect')?.value || '';

  const filtered = allCerts.filter((c) => {
    if (awardFlt && c.award !== awardFlt) return false;
    if (kw) {
      const hay = `${c.certName || ''} ${c.location || ''} ${c.description || ''} ${c.award || ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  const grid = document.getElementById('certGrid');
  const emptyEl = document.getElementById('emptyState');
  if (!grid || !emptyEl) return;

  if (filtered.length === 0) {
    grid.innerHTML = '';
    emptyEl.classList.remove('hidden');
    emptyEl.classList.add('flex');
    return;
  }

  emptyEl.classList.add('hidden');
  emptyEl.classList.remove('flex');

  grid.innerHTML = filtered
    .map((c) => {
      const safeFileId = escapeHTML(c.fileId);
      const dateStr =
        c.certDate && c.certDate !== 'undefined'
          ? new Date(c.certDate).toLocaleDateString('th-TH', {
              day: 'numeric',
              month: 'short',
              year: '2-digit'
            })
          : '';
      const awardBadge =
        c.award && c.award !== 'undefined'
          ? `<span class="bg-purple-50 text-mstPurple px-2.5 py-0.5 rounded-lg text-[10px] font-black border border-purple-200">${escapeHTML(c.award)}</span>`
          : '';

      return `
        <div class="glass rounded-2xl p-4 cert-card flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3.5 border border-white">
          <div class="flex items-start gap-3.5 min-w-0 flex-1 cursor-pointer" data-action="preview-cert" data-id="${safeFileId}">
            <div class="w-11 h-11 rounded-2xl bg-purple-100 text-mstPurple flex items-center justify-center shrink-0 text-lg border border-purple-200 shadow-2xs">
              <i class="fa-solid fa-certificate"></i>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5 mb-1">
                ${awardBadge}
                ${
                  dateStr
                    ? `<span class="text-[10px] font-bold text-gray-400"><i class="fa-regular fa-calendar mr-1"></i>${escapeHTML(dateStr)}</span>`
                    : ''
                }
              </div>
              <h3 class="font-black text-gray-900 text-sm leading-snug break-words">${escapeHTML(c.certName)}</h3>
              ${
                c.location && c.location !== 'undefined'
                  ? `<p class="text-[11px] font-semibold text-gray-500 mt-0.5 truncate"><i class="fa-solid fa-location-dot text-mstPurple/60 mr-1"></i>${escapeHTML(c.location)}</p>`
                  : ''
              }
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0 w-full sm:w-auto justify-end pt-2 sm:pt-0 border-t sm:border-t-0 border-purple-100/60">
            <button type="button" data-action="preview-cert" data-id="${safeFileId}" class="flex-1 sm:flex-none px-3 sm:w-9 h-9 rounded-xl bg-purple-50 hover:bg-mstPurple text-mstPurple hover:text-white border border-purple-200 flex items-center justify-center gap-1 text-xs font-bold transition" title="เปิดดูเกียรติบัตร">
              <i class="fa-solid fa-eye"></i> <span class="sm:hidden">ดูไฟล์</span>
            </button>
            <button type="button" data-action="edit-cert" data-id="${safeFileId}" class="px-3 sm:w-9 h-9 rounded-xl bg-amber-50 hover:bg-amber-500 text-amber-700 hover:text-white border border-amber-200 flex items-center justify-center text-xs font-bold transition" title="แก้ไขข้อมูล">
              <i class="fa-solid fa-pen"></i>
            </button>
            <button type="button" data-action="delete-cert" data-id="${safeFileId}" class="px-3 sm:w-9 h-9 rounded-xl bg-rose-50 hover:bg-rose-500 text-rose-600 hover:text-white border border-rose-200 flex items-center justify-center text-xs font-bold transition" title="ลบเกียรติบัตร">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

function openPreviewById(fileId) {
  const c = allCerts.find((item) => String(item.fileId) === String(fileId));
  if (!c) return;

  safeSetText(document.getElementById('previewTitle'), c.certName || '-');
  const dlBtn = document.getElementById('downloadBtn');
  const safeUrl = /^https?:\/\//i.test(String(c.url || '').trim())
    ? String(c.url).trim()
    : '#';
  if (dlBtn) dlBtn.href = safeUrl;

  const formattedDate =
    c.certDate && c.certDate !== 'undefined'
      ? new Date(c.certDate).toLocaleDateString('th-TH', {
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        })
      : '-';
  safeSetText(document.getElementById('pd_date'), formattedDate);
  safeSetText(
    document.getElementById('pd_location'),
    c.location && c.location !== 'undefined' && c.location !== ''
      ? c.location
      : '-'
  );

  const awardEl = document.getElementById('pd_award');
  if (awardEl) {
    if (c.award && c.award !== 'undefined' && c.award !== '') {
      awardEl.innerHTML = `<span class="bg-purple-100 text-mstPurple px-2.5 py-1 rounded-lg text-xs font-black border border-purple-200">${escapeHTML(c.award)}</span>`;
    } else {
      safeSetText(awardEl, '-');
    }
  }

  const descEl = document.getElementById('showFullDesc');
  if (descEl) {
    if (c.description && c.description !== 'undefined' && c.description.trim() !== '') {
      descEl.innerHTML = `<i class="fa-solid fa-quote-left mr-1.5 text-mstPurple opacity-50"></i> ${escapeHTML(c.description)}`;
      descEl.classList.remove('hidden');
    } else {
      descEl.classList.add('hidden');
    }
  }

  const previewBody = document.getElementById('previewBody');
  if (previewBody) {
    const isPDF =
      safeUrl.toLowerCase().endsWith('.pdf') ||
      safeUrl.toLowerCase().includes('pdf');
    if (isPDF) {
      let isTrustedDriveEmbed = false;
      try {
        const u = new URL(safeUrl);
        isTrustedDriveEmbed =
          u.protocol === 'https:' &&
          ['drive.google.com', 'docs.google.com'].includes(u.hostname.toLowerCase());
      } catch {
        isTrustedDriveEmbed = false;
      }
      if (isTrustedDriveEmbed) {
        const embedUrl = safeUrl.replace(/\/view.*$/, '/preview');
        previewBody.innerHTML = `<iframe src="${escapeHTML(embedUrl)}" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer" class="w-full h-[55vh] rounded-2xl border border-gray-200"></iframe>`;
      } else {
        previewBody.innerHTML = `<div class="p-8 text-center text-xs font-bold text-gray-500">ไม่สามารถแสดงตัวอย่างในกรอบได้ กรุณากดปุ่มดาวน์โหลดด้านบนเพื่อเปิดไฟล์</div>`;
      }
    } else {
      const imgUrl = `/api/media?id=${encodeURIComponent(c.fileId)}`;
      previewBody.innerHTML = `<img src="${escapeHTML(imgUrl)}" alt="${escapeHTML(c.certName)}" class="max-w-full max-h-[55vh] rounded-2xl mx-auto object-contain shadow-sm border border-gray-100">`;
    }
  }

  const modal = document.getElementById('previewModal');
  modal?.classList.remove('hidden');
  modal?.classList.add('flex');
}

function openEditModalById(fileId) {
  const cert = allCerts.find((c) => String(c.fileId) === String(fileId));
  if (!cert) return;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };

  setVal('editFileId', cert.fileId);
  setVal('editCertName', cert.certName || '');
  setVal(
    'editCertLocation',
    cert.location && cert.location !== 'undefined' ? cert.location : ''
  );

  if (cert.certDate && cert.certDate !== 'undefined') {
    const d = new Date(cert.certDate);
    if (!Number.isNaN(d.getTime())) {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      setVal('editCertDate', `${year}-${month}-${day}`);
    } else {
      setVal('editCertDate', '');
    }
  } else {
    setVal('editCertDate', '');
  }

  setVal(
    'editCertAward',
    cert.award && cert.award !== 'undefined' ? cert.award : ''
  );
  setVal(
    'editCertDesc',
    cert.description && cert.description !== 'undefined' ? cert.description : ''
  );

  const modal = document.getElementById('editModal');
  modal?.classList.remove('hidden');
  modal?.classList.add('flex');
}

function deleteCertById(fileId) {
  window.Swal?.fire({
    title: 'ยืนยันการลบเกียรติบัตร?',
    text: 'ข้อมูลและไฟล์จะถูกลบออกจากคลังอย่างถาวร',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ยืนยันลบ',
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'swal-glass' }
  }).then(async (result) => {
    if (result.isConfirmed) {
      setLoader('กำลังลบเกียรติบัตร...');
      try {
        const data = await callVaultApi({
          action: 'deleteCert',
          std_id: userId,
          fileId
        });
        hideLoader();
        if (data && data.status === 'success') {
          window.Swal?.fire({
            icon: 'success',
            title: 'ลบผลงานเรียบร้อยแล้ว',
            timer: 1300,
            showConfirmButton: false,
            customClass: { popup: 'swal-glass' }
          });
          await loadCerts();
        } else {
          window.Swal?.fire({
            icon: 'error',
            title: 'ข้อผิดพลาด',
            text: data?.message || 'ไม่สามารถลบข้อมูลได้',
            customClass: { popup: 'swal-glass' }
          });
        }
      } catch {
        hideLoader();
        window.Swal?.fire({
          icon: 'error',
          title: 'ระบบขัดข้อง',
          text: 'ไม่สามารถลบข้อมูลได้',
          customClass: { popup: 'swal-glass' }
        });
      }
    }
  });
}

function generateIGStory() {
  safeSetText(document.getElementById('storyUserName'), userName);
  const counts = {};
  allCerts.forEach((c) => {
    if (c.award) counts[c.award] = (counts[c.award] || 0) + 1;
  });

  const grid = document.getElementById('storyStatsGrid');
  if (!grid) return;
  grid.innerHTML = '';

  const entries = Object.entries(counts).slice(0, 4);
  if (entries.length === 0) {
    grid.innerHTML =
      '<div class="col-span-2 text-center text-[2.6rem] opacity-70 mt-[30px]">ยังไม่มีข้อมูลรางวัล</div>';
  } else {
    grid.innerHTML = entries
      .map(
        ([label, count]) => `
        <div class="bg-white/15 backdrop-blur-md rounded-[32px] p-[38px] border-2 border-white/25 text-center">
          <div style="font-size: 1.75rem; font-weight: 700; opacity: 0.92; margin-bottom: 10px;">${escapeHTML(label)}</div>
          <div style="font-size: 5rem; font-weight: 900; line-height: 1; color: #FBBF24;">${Number(count) || 0}</div>
        </div>
      `
      )
      .join('');
  }

  const modal = document.getElementById('igStoryModal');
  modal?.classList.remove('hidden');
  modal?.classList.add('flex');

  setTimeout(() => {
    const container = document.getElementById('igStoryCardContainer');
    const card = document.getElementById('igStoryCard');
    if (container && card) {
      const scale =
        Math.min(container.clientWidth / 1080, container.clientHeight / 1920) *
        0.95;
      card.style.transform = `scale(${scale})`;
    }
  }, 80);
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

document.addEventListener('click', (e) => {
  const pop = document.getElementById('mstscProfilePopover');
  const triggerEl = document.getElementById('headerProfileBtn');
  if (pop && !pop.contains(e.target) && (!triggerEl || !triggerEl.contains(e.target))) {
    closeAccountPopover();
  }
});

window.addEventListener('scroll', closeAccountPopover, { passive: true });

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();
  initQuickConnectBanner();

  document.getElementById('headerBrandArea')?.addEventListener('click', () => {
    if (userId) switchBottomTab('list');
  });
  document
    .getElementById('btnRefreshVault')
    ?.addEventListener('click', () => loadCerts(true));
  document
    .getElementById('headerProfileBtn')
    ?.addEventListener('click', openAccountModal);

  document
    .getElementById('searchCertInput')
    ?.addEventListener('input', renderFilteredCerts);
  document
    .getElementById('filterAwardSelect')
    ?.addEventListener('change', renderFilteredCerts);

  document
    .getElementById('btnGenerateIGStory')
    ?.addEventListener('click', generateIGStory);
  document
    .getElementById('btnEmptyGoUpload')
    ?.addEventListener('click', () => switchBottomTab('upload'));

  document.getElementById('bottomNavBar')?.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('button[data-bottom-tab]');
    if (tabBtn) switchBottomTab(tabBtn.dataset.bottomTab);
  });

  // จัดการเลือกไฟล์เกียรติบัตร (ตรวจชนิดไฟล์และขนาดไม่เกิน 10 MB)
  document.getElementById('certFile')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    const statusEl = document.getElementById('fileStatus');
    if (!file) {
      safeSetText(statusEl, 'แตะเพื่อเลือกไฟล์เกียรติบัตร');
      fileData = {};
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) {
      window.Swal?.fire({
        icon: 'error',
        title: 'ชนิดไฟล์ไม่รองรับ',
        text: 'รองรับเฉพาะไฟล์รูปภาพ JPG, PNG, WEBP หรือ PDF เท่านั้น',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      e.target.value = '';
      safeSetText(statusEl, 'แตะเพื่อเลือกไฟล์เกียรติบัตร');
      fileData = {};
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      window.Swal?.fire({
        icon: 'error',
        title: 'ไฟล์ใหญ่เกินกำหนด',
        text: 'ขนาดไฟล์เกียรติบัตรต้องไม่เกิน 10 MB',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      e.target.value = '';
      safeSetText(statusEl, 'แตะเพื่อเลือกไฟล์เกียรติบัตร');
      fileData = {};
      return;
    }
    safeSetText(statusEl, `เลือกแล้ว: ${file.name}`);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const raw = String(evt.target?.result || '');
      fileData = {
        base64: raw.split(',')[1] || '',
        mimeType: file.type,
        fileName: file.name
      };
    };
    reader.readAsDataURL(file);
  });

  // บันทึกเกียรติบัตรใหม่
  document
    .getElementById('uploadForm')
    ?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btnUpload');
      if (btn) {
        btn.disabled = true;
        btn.innerHTML =
          '<i class="fa-solid fa-circle-notch fa-spin"></i> กำลังอัปโหลดเข้าคลัง...';
      }

      const payload = {
        action: 'uploadCert',
        std_id: userId,
        certName: (document.getElementById('certName')?.value || '').trim(),
        location: (document.getElementById('certLocation')?.value || '').trim(),
        certDate: document.getElementById('certDate')?.value || '',
        award: document.getElementById('certAward')?.value || '',
        description: (document.getElementById('certDesc')?.value || '').trim(),
        ...fileData
      };

      try {
        const data = await callVaultApi(payload);
        if (data && data.status === 'success') {
          window.Swal?.fire({
            icon: 'success',
            title: 'บันทึกเกียรติบัตรสำเร็จ!',
            timer: 1400,
            showConfirmButton: false,
            customClass: { popup: 'swal-glass' }
          });
          document.getElementById('uploadForm')?.reset();
          safeSetText(
            document.getElementById('fileStatus'),
            'แตะเพื่อเลือกไฟล์เกียรติบัตร'
          );
          fileData = {};
          if (window.innerWidth < 1024) switchBottomTab('list');
          await loadCerts();
        } else {
          window.Swal?.fire({
            icon: 'error',
            title: 'ข้อผิดพลาด',
            text: data?.message || 'ไม่สามารถบันทึกได้',
            customClass: { popup: 'swal-glass' }
          });
        }
      } catch {
        window.Swal?.fire({
          icon: 'error',
          title: 'ข้อผิดพลาด',
          text: 'ไม่สามารถอัปโหลดข้อมูลได้',
          customClass: { popup: 'swal-glass' }
        });
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML =
            '<i class="fa-solid fa-cloud-arrow-up text-mstYellow"></i> บันทึกเกียรติบัตรเข้าคลัง';
        }
      }
    });

  // Event Delegation สำหรับการ์ดเกียรติบัตร
  document.getElementById('certGrid')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('button[data-action="edit-cert"]');
    if (editBtn) {
      openEditModalById(editBtn.dataset.id);
      return;
    }
    const delBtn = e.target.closest('button[data-action="delete-cert"]');
    if (delBtn) {
      deleteCertById(delBtn.dataset.id);
      return;
    }
    const prevEl = e.target.closest('[data-action="preview-cert"]');
    if (prevEl) {
      openPreviewById(prevEl.dataset.id);
    }
  });

  // ปิด Modal ทั้ง 3 ตัว
  document
    .getElementById('btnClosePreviewModal')
    ?.addEventListener('click', () => {
      const m = document.getElementById('previewModal');
      m?.classList.add('hidden');
      m?.classList.remove('flex');
    });

  document
    .getElementById('btnCloseEditModal')
    ?.addEventListener('click', () => {
      const m = document.getElementById('editModal');
      m?.classList.add('hidden');
      m?.classList.remove('flex');
    });

  document
    .getElementById('btnCloseIgStoryModal')
    ?.addEventListener('click', () => {
      const m = document.getElementById('igStoryModal');
      m?.classList.add('hidden');
      m?.classList.remove('flex');
    });

  // บันทึกการแก้ไขเกียรติบัตร
  document.getElementById('editForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnUpdate');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML =
        '<i class="fa-solid fa-circle-notch fa-spin"></i> กำลังบันทึก...';
    }

    const payload = {
      action: 'editCert',
      std_id: userId,
      fileId: document.getElementById('editFileId')?.value || '',
      certName: (document.getElementById('editCertName')?.value || '').trim(),
      location: (
        document.getElementById('editCertLocation')?.value || ''
      ).trim(),
      certDate: document.getElementById('editCertDate')?.value || '',
      award: document.getElementById('editCertAward')?.value || '',
      description: (
        document.getElementById('editCertDesc')?.value || ''
      ).trim()
    };

    try {
      const data = await callVaultApi(payload);
      if (data && data.status === 'success') {
        window.Swal?.fire({
          icon: 'success',
          title: 'อัปเดตข้อมูลแล้ว',
          timer: 1300,
          showConfirmButton: false,
          customClass: { popup: 'swal-glass' }
        });
        const m = document.getElementById('editModal');
        m?.classList.add('hidden');
        m?.classList.remove('flex');
        await loadCerts();
      } else {
        window.Swal?.fire({
          icon: 'error',
          title: 'ข้อผิดพลาด',
          text: data?.message || 'ไม่สามารถอัปเดตได้',
          customClass: { popup: 'swal-glass' }
        });
      }
    } catch {
      window.Swal?.fire({
        icon: 'error',
        title: 'ข้อผิดพลาด',
        text: 'ไม่สามารถอัปเดตข้อมูลได้',
        customClass: { popup: 'swal-glass' }
      });
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML =
          '<i class="fa-solid fa-floppy-disk text-mstYellow"></i> บันทึกการแก้ไข';
      }
    }
  });

  // ดาวน์โหลดรูป IG Story
  document
    .getElementById('downloadStoryBtn')
    ?.addEventListener('click', function () {
      const cardEl = document.getElementById('igStoryCard');
      if (!cardEl || typeof window.html2canvas !== 'function') return;

      const originalHtml = this.innerHTML;
      this.disabled = true;
      this.innerHTML =
        '<i class="fa-solid fa-circle-notch fa-spin"></i> กำลังสร้างรูปภาพ...';

      window
        .html2canvas(cardEl, {
          scale: 1,
          useCORS: true,
          backgroundColor: null,
          windowWidth: 1080,
          windowHeight: 1920
        })
        .then((canvas) => {
          const link = document.createElement('a');
          link.download = `MSTSC-Vault-Story-${Date.now()}.png`;
          link.href = canvas.toDataURL('image/png');
          link.click();
        })
        .finally(() => {
          this.disabled = false;
          this.innerHTML = originalHtml;
        });
    });

  // ล้างคีย์เก่าใน localStorage เพื่อย้ายมาใช้ sessionStorage ทั้งหมด
  localStorage.removeItem(VAULT_SESSION_KEY);

  // ตรวจสอบเซสชันที่ล็อกอินค้างไว้ (ต้องมี idToken ที่ยังไม่หมดอายุเท่านั้น)
  const savedVaultRaw = sessionStorage.getItem(VAULT_SESSION_KEY);
  if (savedVaultRaw) {
    try {
      const parsed = JSON.parse(savedVaultRaw);
      if (parsed && parsed.std_id && parsed.idToken && !isJwtExpired(parsed.idToken)) {
        userId = parsed.std_id;
        userName = parsed.name || `รหัส ${parsed.std_id}`;
        idToken = parsed.idToken;
        currentViewer = {
          std_id: userId,
          fullName: userName,
          officialPhotoUrl: sanitizeSafeImgUrl(parsed.officialPhotoUrl, '')
        };
        openVaultWorkspace();
        return;
      }
    } catch {
      // Ignore invalid cache
    }
    sessionStorage.removeItem(VAULT_SESSION_KEY);
  }
});