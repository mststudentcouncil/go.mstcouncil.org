/**
 * @file system-admin-portfolio.main.js
 * @description Entry Point สำหรับระบบบริหารคลังพอร์ตโฟลิโอ สภานักเรียน x งานแนะแนว (/system/for/club/guidance/admin_portfolio.html)
 * ปราศจาก Inline Event Handlers และป้องกัน DOM XSS 100%
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { resolveDefaultAvatar } from '../utils/default-avatar.js';
import {
  printSecurityConsoleWarning,
  parseJwtPayload,
  isJwtExpired,
  initWebViewGuard
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const API_PORTFOLIO_URL = ENV_CONFIG.ENDPOINTS.PORTFOLIO;
const MYTCAS_COURSES_URL = ENV_CONFIG.ENDPOINTS.MYTCAS_COURSES;
const PORT_ADMIN_AUTH_KEY = ENV_CONFIG.STORAGE_KEYS.PORTFOLIO_ADMIN_AUTH;
const PORTAL_TOKEN_KEY = ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN;
const PORTAL_INFO_KEY = ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_INFO;

let adminCredentials = null;
let allAdminPortfolios = [];
let allowedAdminEmails = [];
let editingGuidanceEmails = [];
const staffTcasTree = {};

function sanitizeUrl(url) {
  const s = String(url ?? '').trim();
  return /^https?:\/\//i.test(s) || s.startsWith('/api/media') ? s : '';
}

function setLoader(text) {
  safeSetText(
    document.getElementById('loaderText'),
    text || 'กำลังตรวจสอบข้อมูลกับเซิร์ฟเวอร์...'
  );
  document.getElementById('globalLoader')?.classList.remove('hidden');
}

function hideLoader() {
  const el = document.getElementById('globalLoader');
  if (!el) return;
  if (window.MstscLoader?.bloomHide) window.MstscLoader.bloomHide(el);
  else el.classList.add('hidden');
}

function forceBounceToPortAdminLogin(msg) {
  adminCredentials = null;
  AdminSSO.clearSession();
  hideLoader();
  document.getElementById('inspectModal')?.classList.add('hidden');
  document.getElementById('staffAddModal')?.classList.add('hidden');
  document.getElementById('permissionsModal')?.classList.add('hidden');
  document.getElementById('dashboardMain')?.classList.add('hidden');
  const authBox = document.getElementById('adminAuthBox');
  if (authBox) {
    authBox.classList.add('hidden');
    authBox.classList.remove('flex');
  }
  document.getElementById('loginOverlay')?.classList.remove('hidden');
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: msg || 'กรุณาเข้าสู่ระบบด้วยอีเมล @mst.ac.th ใหม่อีกครั้ง',
    confirmButtonColor: '#4C1D95'
  });
}

async function callAdminPortApi(payload) {
  const idToken =
    adminCredentials && adminCredentials.idToken ? adminCredentials.idToken : '';
  if (isJwtExpired(idToken)) {
    forceBounceToPortAdminLogin();
    return { status: 'error', isSessionExpired: true };
  }

  const { httpStatus, data } = await ApiClient.postGateway(
    API_PORTFOLIO_URL,
    payload,
    { idToken }
  );

  if (
    httpStatus === 401 ||
    data?.isSessionExpired ||
    (data?.message && String(data.message).includes('เซสชันหมดอายุ'))
  ) {
    forceBounceToPortAdminLogin(data?.message);
    return { ...data, isSessionExpired: true };
  }
  return data;
}

window.handleAdminGoogleLogin = async (response) => {
  try {
    const session = AdminSSO.saveToken(response?.credential);
    await verifyAdminWithBackend({
      mode: 'google',
      idToken: session.idToken,
      email: session.email,
      name: session.name,
      picture: session.picture
    });
  } catch (err) {
    window.Swal?.fire('ผิดพลาด', err?.message || 'ไม่สามารถอ่านข้อมูลจาก Google ได้', 'error');
  }
};

async function verifyAdminWithBackend(credObj) {
  if (!credObj || !credObj.idToken || isJwtExpired(credObj.idToken)) {
    forceBounceToPortAdminLogin();
    return;
  }
  setLoader('กำลังตรวจสอบสิทธิ์กับเซิร์ฟเวอร์...');
  adminCredentials = credObj;
  try {
    const res = await callAdminPortApi({
      action: 'verifyPortfolioAdmin',
      email: credObj.email || undefined
    });
    hideLoader();

    if (res && res.isSessionExpired) return;

    if (!res || res.status !== 'success' || !res.viewer || !res.viewer.isAdminOrDj) {
      adminCredentials = null;
      sessionStorage.removeItem(PORT_ADMIN_AUTH_KEY);
      document.getElementById('dashboardMain')?.classList.add('hidden');
      document.getElementById('loginOverlay')?.classList.remove('hidden');
      window.Swal?.fire({
        icon: 'error',
        title: 'ไม่มีสิทธิ์เข้าใช้งาน',
        text:
          res && res.message
            ? res.message
            : 'บัญชีนี้ไม่ได้รับอนุญาตให้เข้าถึงหน้าจัดการ Portfolio',
        confirmButtonColor: '#4C1D95'
      });
      return;
    }

    adminCredentials.verifiedName = res.viewer.fullName;
    adminCredentials.verifiedRole = res.viewer.level || 'Admin';
    sessionStorage.setItem(PORT_ADMIN_AUTH_KEY, JSON.stringify(adminCredentials));
    sessionStorage.setItem(PORTAL_TOKEN_KEY, credObj.idToken);

    allAdminPortfolios = res.portfolios || [];
    allowedAdminEmails = res.portfolioAdminEmails || [];

    document.getElementById('loginOverlay')?.classList.add('hidden');
    document.getElementById('dashboardMain')?.classList.remove('hidden');
    const authBox = document.getElementById('adminAuthBox');
    if (authBox) {
      authBox.classList.remove('hidden');
      authBox.classList.add('flex');
    }

    safeSetText(document.getElementById('adminBadgeName'), adminCredentials.verifiedName);
    safeSetText(
      document.getElementById('adminBadgeRole'),
      `${adminCredentials.verifiedRole} • VERIFIED`
    );
    const photoEl = document.getElementById('adminPhoto');
    const safePic = sanitizeUrl(res.viewer?.officialPhotoUrl || res.officialPhotoUrl);
    if (photoEl) {
      const fallbackAvatar = resolveDefaultAvatar({
        prefix: res.viewer?.prefix,
        fullName: adminCredentials.verifiedName,
        level: adminCredentials.verifiedRole
      });
      photoEl.onerror = () => {
        photoEl.onerror = null;
        photoEl.src = fallbackAvatar;
      };
      photoEl.src = safePic || fallbackAvatar;
    }

    updateDashboardStats();
    renderAdminList();
  } catch {
    hideLoader();
    adminCredentials = null;
    window.Swal?.fire('ข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  }
}

function logoutAdminPort() {
  window.Swal?.fire({
    title: 'ออกจากระบบผู้ดูแล?',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    confirmButtonText: 'ออกจากระบบ',
    cancelButtonText: 'ยกเลิก'
  }).then((r) => {
    if (r.isConfirmed) {
      AdminSSO.clearSession();
      adminCredentials = null;
      window.location.reload();
    }
  });
}

async function fetchAdminPortfolios(showSpin = false) {
  if (showSpin) setLoader('กำลังดึงข้อมูลพอร์ตโฟลิโอล่าสุด...');
  try {
    const res = await callAdminPortApi({ action: 'verifyPortfolioAdmin' });
    if (res && res.status === 'success') {
      allAdminPortfolios = res.portfolios || [];
      if (res.portfolioAdminEmails) allowedAdminEmails = res.portfolioAdminEmails;
      updateDashboardStats();
      renderAdminList();
    }
  } catch {
    // Ignore background fetch error
  }
  if (showSpin) hideLoader();
}

function updateDashboardStats() {
  let pending = 0;
  let verified = 0;
  let rejected = 0;
  let views = 0;
  allAdminPortfolios.forEach((p) => {
    if (p.status === 'VERIFIED') verified++;
    else if (p.status === 'REJECTED') rejected++;
    else pending++;
    views += Number.parseInt(p.viewsCount, 10) || 0;
  });
  safeSetText(document.getElementById('stTotal'), String(allAdminPortfolios.length));
  safeSetText(document.getElementById('stPending'), String(pending));
  safeSetText(document.getElementById('stVerified'), String(verified));
  safeSetText(document.getElementById('stRejected'), String(rejected));
  safeSetText(document.getElementById('stViews'), views.toLocaleString());
}

function setQuickStatus(st) {
  const filterEl = document.getElementById('admStatusFilter');
  if (filterEl) filterEl.value = st;
  renderAdminList();
}

function renderAdminList() {
  const kw = (document.getElementById('admSearch')?.value || '').trim().toLowerCase();
  const st = document.getElementById('admStatusFilter')?.value || 'all';
  const rd = document.getElementById('admRoundFilter')?.value || 'all';
  const tr = document.getElementById('admTrackFilter')?.value || 'all';

  const filtered = allAdminPortfolios.filter((p) => {
    if (st !== 'all' && p.status !== st) return false;
    if (rd !== 'all' && p.tcasRound !== rd) return false;
    if (tr !== 'all' && p.track !== tr) return false;
    if (kw) {
      const hay = `${p.seniorName} ${p.seniorStdId || ''} ${p.university} ${p.faculty} ${p.projectName}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  const grid = document.getElementById('adminPortGrid');
  if (!grid) return;

  if (filtered.length === 0) {
    grid.innerHTML =
      '<div class="col-span-full glass p-12 rounded-[2rem] text-center text-gray-400 font-bold text-sm"><i class="fa-solid fa-folder-open text-3xl mb-2 block opacity-40"></i>ไม่พบรายการ Portfolio ในหมวดนี้</div>';
    return;
  }

  grid.innerHTML = filtered
    .map((p) => {
      const safeId = escapeHTML(p.id);
      let badge = '';
      if (p.status === 'VERIFIED') {
        badge =
          '<span class="bg-emerald-100 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-full text-[10px] font-black"><i class="fa-solid fa-check-circle mr-1"></i>อนุมัติแล้ว</span>';
      } else if (p.status === 'REJECTED') {
        badge =
          '<span class="bg-rose-100 text-rose-700 border border-rose-200 px-2.5 py-1 rounded-full text-[10px] font-black"><i class="fa-solid fa-ban mr-1"></i>ส่งกลับแก้ไข</span>';
      } else {
        badge =
          '<span class="bg-amber-100 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-full text-[10px] font-black animate-pulse"><i class="fa-solid fa-clock mr-1"></i>รอตรวจสอบ</span>';
      }

      return `
        <div class="glass p-5 rounded-[1.75rem] flex flex-col justify-between space-y-3 border border-white hover:border-mstPurple/40 transition">
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[11px] font-black text-mstPurple bg-purple-50 px-3 py-1 rounded-lg border border-purple-100">${escapeHTML(p.tcasRound)} • ${escapeHTML(p.academicYear || '2569')}</span>
              ${badge}
            </div>
            <h3 class="text-base font-black text-gray-900 leading-snug">${escapeHTML(p.university)}</h3>
            <p class="text-xs font-bold text-mstPurple">${escapeHTML(p.faculty)}</p>
            <div class="bg-gray-50 p-3 rounded-xl border border-gray-100 text-xs space-y-1">
              <p><b>ผู้ส่ง:</b> ${escapeHTML(p.seniorName)} ${p.seniorStdId ? `(รหัส ${escapeHTML(p.seniorStdId)})` : ''}</p>
              <p><b>แผนการเรียน:</b> ${escapeHTML(p.track || '-')} | <b>GPAX:</b> ${escapeHTML(p.gpaxRange || '-')}</p>
              <p><b>โครงการ:</b> ${escapeHTML(p.projectName || '-')}</p>
            </div>
          </div>
          <div class="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
            <button type="button" data-action="inspect-port" data-id="${safeId}" class="flex-1 bg-mstPurple hover:bg-purple-800 text-white font-bold py-2.5 px-3 rounded-xl text-xs transition flex items-center justify-center gap-1.5">
              <i class="fa-solid fa-magnifying-glass-plus text-mstYellow"></i> ตรวจไฟล์ PDF / อนุมัติ
            </button>
            ${
              p.status !== 'VERIFIED'
                ? `<button type="button" data-action="quick-verify" data-id="${safeId}" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-3.5 rounded-xl text-xs transition">
                     <i class="fa-solid fa-check"></i> อนุมัติ
                   </button>`
                : ''
            }
            <button type="button" data-action="delete-port" data-id="${safeId}" class="bg-rose-50 hover:bg-rose-500 text-rose-600 hover:text-white border border-rose-200 font-bold py-2.5 px-3 rounded-xl text-xs transition">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

function openInspectModalById(portfolioId) {
  const p = allAdminPortfolios.find((item) => String(item.id) === String(portfolioId));
  if (!p) return;

  safeSetText(document.getElementById('inspTitle'), `${p.university} • ${p.faculty}`);
  safeSetText(
    document.getElementById('inspSubTitle'),
    `ผู้ส่ง: ${p.seniorName} ${p.seniorStdId ? '(รหัส ' + p.seniorStdId + ')' : ''} • ${p.tcasRound}`
  );

  const rawUrl = sanitizeUrl(p.pdfUrl);
  let embedUrl = '';
  const match = rawUrl.match(/(?:\/d\/|id=)([a-zA-Z0-9_-]{20,})/);
  if (match && match[1]) {
    embedUrl = `https://drive.google.com/file/d/${match[1]}/preview`;
  } else if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' && ['drive.google.com', 'docs.google.com'].includes(parsed.hostname.toLowerCase())) {
        embedUrl = rawUrl;
      }
    } catch {
      embedUrl = '';
    }
  }

  const frameEl = document.getElementById('inspPdfFrame');
  const directEl = document.getElementById('inspDirectLink');
  if (frameEl) {
    frameEl.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    frameEl.setAttribute('referrerpolicy', 'no-referrer');
    frameEl.src = embedUrl || 'about:blank';
  }
  if (directEl) directEl.href = rawUrl || embedUrl || '#';

  const detailsBox = document.getElementById('inspDetailsBox');
  if (detailsBox) {
    detailsBox.innerHTML = `
      <p><b>สถานะ:</b> <span class="font-black text-mstPurple">${escapeHTML(p.status)}</span></p>
      <p><b>แผนการเรียน:</b> ${escapeHTML(p.track || '-')}</p>
      <p><b>เกรดเฉลี่ย (GPAX):</b> ${escapeHTML(p.gpaxRange || '-')}</p>
      <p><b>โครงการ:</b> ${escapeHTML(p.projectName || '-')}</p>
      <p><b>ผลงานเด่น:</b><br><span class="text-gray-600 whitespace-pre-line">${escapeHTML(p.highlights || '-')}</span></p>
      <p><b>เทคนิคสัมภาษณ์:</b><br><span class="text-gray-600 whitespace-pre-line">${escapeHTML(p.interviewTips || '-')}</span></p>
      <p><b>ช่องทางติดต่อ:</b> ${escapeHTML(p.contactIg || '-')}</p>
    `;
  }

  const safeId = escapeHTML(p.id);
  const actionsBox = document.getElementById('inspActionButtons');
  if (actionsBox) {
    actionsBox.innerHTML = `
      <button type="button" data-action="modal-verify" data-id="${safeId}" class="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl text-xs shadow-sm transition flex items-center justify-center gap-2">
        <i class="fa-solid fa-circle-check"></i> อนุมัติและเผยแพร่ (Verify Portfolio)
      </button>
      <button type="button" data-action="modal-reject" data-id="${safeId}" class="w-full bg-amber-500 hover:bg-amber-600 text-white font-bold py-3 rounded-xl text-xs shadow-sm transition flex items-center justify-center gap-2">
        <i class="fa-solid fa-reply"></i> ส่งกลับให้แก้ไข (แจ้งเตือน LINE)
      </button>
      <button type="button" data-action="modal-delete" data-id="${safeId}" class="w-full bg-rose-50 hover:bg-rose-500 text-rose-600 hover:text-white border border-rose-200 font-bold py-2.5 rounded-xl text-xs transition">
        <i class="fa-solid fa-trash-can mr-1"></i> ลบผลงานนี้ถาวร
      </button>
    `;
  }

  document.getElementById('inspectModal')?.classList.remove('hidden');
}

function closeInspectModal() {
  const frameEl = document.getElementById('inspPdfFrame');
  if (frameEl) frameEl.src = '';
  document.getElementById('inspectModal')?.classList.add('hidden');
}

async function quickVerify(portfolioId, status, closeInsp = false) {
  if (closeInsp) closeInspectModal();
  setLoader('กำลังบันทึกผลการอนุมัติ...');
  const res = await callAdminPortApi({ action: 'verifyPortfolio', portfolioId, status });
  hideLoader();
  if (!res || res.isSessionExpired) return;
  if (res.status === 'success') {
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: 'อัปเดตสถานะเรียบร้อยแล้ว',
      showConfirmButton: false,
      timer: 1400
    });
    await fetchAdminPortfolios(false);
  } else {
    window.Swal?.fire('ปฏิเสธคำสั่ง', res.message || 'ไม่สามารถอนุมัติได้', 'error');
  }
}

async function promptRejectPort(portfolioId) {
  closeInspectModal();
  const { value: reason } = await window.Swal.fire({
    title: 'ระบุเหตุผลที่ส่งกลับให้แก้ไข',
    input: 'text',
    inputPlaceholder:
      'เช่น กรุณาเบลอเลขบัตรประชาชนในหน้าประวัติส่วนตัว หรือเปิดสิทธิ์ลิงก์ Google Drive',
    showCancelButton: true,
    confirmButtonText: 'ส่งกลับแก้ไข',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#F59E0B'
  });
  if (reason !== undefined) {
    setLoader('กำลังบันทึกและส่งแจ้งเตือน...');
    await callAdminPortApi({
      action: 'verifyPortfolio',
      portfolioId,
      status: 'REJECTED',
      rejectReason: reason
    });
    hideLoader();
    await fetchAdminPortfolios(false);
  }
}

async function adminDeletePort(portfolioId, closeInsp = false) {
  if (closeInsp) closeInspectModal();
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: 'ยืนยันการลบพอร์ตเล่มนี้?',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    confirmButtonText: 'ลบถาวร',
    cancelButtonText: 'ยกเลิก'
  });
  if (cf?.isConfirmed) {
    setLoader('กำลังลบข้อมูล...');
    const res = await callAdminPortApi({ action: 'deletePortfolio', portfolioId });
    hideLoader();
    if (!res || res.isSessionExpired) return;
    if (res.status === 'success') {
      await fetchAdminPortfolios(false);
    } else {
      window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถลบได้', 'error');
    }
  }
}

// ============================================================
// จัดการสิทธิ์อีเมลแอดมินและครูแนะแนว (ห้ามลบตัวเอง + ถามยืนยันก่อนลบคนอื่น)
// ============================================================
function openPermissionsModal() {
  editingGuidanceEmails = [
    ...new Set(
      (allowedAdminEmails || [])
        .map((s) => String(s).trim().toLowerCase())
        .filter(Boolean)
    )
  ];
  renderGuidanceEmailTags();
  document.getElementById('permissionsModal')?.classList.remove('hidden');
}

function renderGuidanceEmailTags() {
  const box = document.getElementById('guidanceEmailTags');
  if (!box) return;
  const myEmail = String(adminCredentials?.email || '').trim().toLowerCase();
  box.innerHTML = editingGuidanceEmails
    .map((em) => {
      const normEm = String(em || '').trim().toLowerCase();
      const isSelf = myEmail && normEm === myEmail;
      const safeEm = escapeHTML(em);
      return `
        <span class="inline-flex items-center gap-1.5 ${
          isSelf
            ? 'bg-purple-100 text-mstPurple border-purple-300'
            : 'bg-purple-50 text-mstPurple border-purple-200'
        } border px-2.5 py-1 rounded-full text-[11px] font-bold">
          <i class="fa-regular fa-envelope text-[10px]"></i> ${safeEm}
          ${
            isSelf
              ? '<span class="text-[9px] bg-mstPurple text-white px-1.5 py-0.2 rounded-full ml-0.5" title="ไม่สามารถลบบัญชีตนเองได้">คุณ</span>'
              : `<button type="button" data-action="remove-guidance-email" data-email="${safeEm}" class="text-gray-400 hover:text-red-500" title="ลบสิทธิ์อีเมลนี้"><i class="fa-solid fa-circle-xmark"></i></button>`
          }
        </span>`;
    })
    .join('');
}

function addGuidanceEmailItem() {
  const inp = document.getElementById('newGuidanceEmailInput');
  if (!inp) return;
  const val = inp.value.trim().toLowerCase();
  if (!val || !val.includes('@')) return;
  if (!editingGuidanceEmails.includes(val)) editingGuidanceEmails.push(val);
  inp.value = '';
  renderGuidanceEmailTags();
}

async function removeGuidanceEmailItem(target) {
  const normTarget = String(target || '').trim().toLowerCase();
  const myEmail = String(adminCredentials?.email || '').trim().toLowerCase();
  if (myEmail && normTarget === myEmail) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ไม่สามารถลบบัญชีตนเองได้',
      text: 'คุณไม่สามารถลบอีเมลของตนเองออกจากสิทธิ์ผู้ดูแลระบบได้',
      confirmButtonColor: '#4C1D95'
    });
    return;
  }
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: 'ยืนยันการลบสิทธิ์ผู้ดูแล?',
    html: `ต้องการลบสิทธิ์ของอีเมล <b>${escapeHTML(target)}</b> ใช่หรือไม่?`,
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ใช่, ลบออก',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;
  editingGuidanceEmails = editingGuidanceEmails.filter(
    (e) => String(e).toLowerCase() !== normTarget
  );
  renderGuidanceEmailTags();
}

async function saveGuidanceEmails() {
  document.getElementById('permissionsModal')?.classList.add('hidden');
  setLoader('กำลังบันทึกรายชื่อผู้มีสิทธิ์...');
  const res = await callAdminPortApi({
    action: 'savePortfolioAdminEmails',
    portfolioAdminEmails: editingGuidanceEmails.join(',')
  });
  hideLoader();
  if (!res || res.isSessionExpired) return;
  if (res.status === 'success') {
    allowedAdminEmails = [...editingGuidanceEmails];
    window.Swal?.fire({
      icon: 'success',
      title: 'บันทึกสิทธิ์เรียบร้อยแล้ว',
      timer: 1400,
      showConfirmButton: false
    });
  } else {
    window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถบันทึกได้', 'error');
  }
}

// ============================================================
// ระบบดึงข้อมูล MyTCAS สำหรับหน้าเพิ่มพอร์ตของแอดมิน
// ============================================================
function loadStaffTcasData() {
  if (Object.keys(staffTcasTree).length > 0) return;
  fetch(MYTCAS_COURSES_URL)
    .then((r) => r.json())
    .then((data) => {
      data.forEach((item) => {
        const u = item.university_name_th;
        const c = item.campus_name_th || 'วิทยาเขตหลัก';
        const f = item.faculty_name_th;
        const m = item.major_name_th || item.program_name_th || 'สาขาวิชาหลัก';
        if (!u || !f) return;
        if (!staffTcasTree[u]) staffTcasTree[u] = {};
        if (!staffTcasTree[u][c]) staffTcasTree[u][c] = {};
        if (!staffTcasTree[u][c][f]) staffTcasTree[u][c][f] = new Set();
        staffTcasTree[u][c][f].add(m);
      });
      const sel = document.getElementById('st_tcas_uni');
      if (!sel) return;
      Object.keys(staffTcasTree)
        .sort((a, b) => a.localeCompare(b, 'th'))
        .forEach((u) => {
          sel.innerHTML += `<option value="${escapeHTML(u)}">${escapeHTML(u)}</option>`;
        });
    })
    .catch(() => {});
}

function toggleStaffTcasMode() {
  const isTcas = document.getElementById('st_sys_type')?.value === 'TCAS';
  document.getElementById('st_tcas_box')?.classList.toggle('hidden', !isTcas);
  document.getElementById('st_manual_box')?.classList.toggle('hidden', isTcas);
}

function populateStaffCampuses() {
  const u = document.getElementById('st_tcas_uni')?.value || '';
  const cSel = document.getElementById('st_tcas_campus');
  const fSel = document.getElementById('st_tcas_fac');
  const mSel = document.getElementById('st_tcas_major');
  if (!cSel || !fSel || !mSel) return;

  cSel.innerHTML = '<option value="">-- เลือกวิทยาเขต --</option>';
  fSel.innerHTML = '<option value="">-- เลือกคณะ / หลักสูตร --</option>';
  mSel.innerHTML = '<option value="">-- เลือกสาขาวิชา --</option>';
  cSel.disabled = true;
  fSel.disabled = true;
  mSel.disabled = true;

  if (u && staffTcasTree[u]) {
    const list = Object.keys(staffTcasTree[u]).sort((a, b) => a.localeCompare(b, 'th'));
    list.forEach((c) => {
      cSel.innerHTML += `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`;
    });
    cSel.disabled = false;
    if (list.length === 1) {
      cSel.value = list[0];
      populateStaffFaculties();
    }
  }
}

function populateStaffFaculties() {
  const u = document.getElementById('st_tcas_uni')?.value || '';
  const c = document.getElementById('st_tcas_campus')?.value || '';
  const fSel = document.getElementById('st_tcas_fac');
  const mSel = document.getElementById('st_tcas_major');
  if (!fSel || !mSel) return;

  fSel.innerHTML = '<option value="">-- เลือกคณะ / หลักสูตร --</option>';
  mSel.innerHTML = '<option value="">-- เลือกสาขาวิชา --</option>';
  fSel.disabled = true;
  mSel.disabled = true;

  if (u && c && staffTcasTree[u] && staffTcasTree[u][c]) {
    const list = Object.keys(staffTcasTree[u][c]).sort((a, b) => a.localeCompare(b, 'th'));
    list.forEach((f) => {
      fSel.innerHTML += `<option value="${escapeHTML(f)}">${escapeHTML(f)}</option>`;
    });
    fSel.disabled = false;
    if (list.length === 1) {
      fSel.value = list[0];
      populateStaffMajors();
    }
  }
}

function populateStaffMajors() {
  const u = document.getElementById('st_tcas_uni')?.value || '';
  const c = document.getElementById('st_tcas_campus')?.value || '';
  const f = document.getElementById('st_tcas_fac')?.value || '';
  const mSel = document.getElementById('st_tcas_major');
  if (!mSel) return;

  mSel.innerHTML = '<option value="">-- เลือกสาขาวิชา --</option>';
  mSel.disabled = true;

  if (u && c && f && staffTcasTree[u] && staffTcasTree[u][c] && staffTcasTree[u][c][f]) {
    let list = Array.from(staffTcasTree[u][c][f])
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'th'));
    if (list.length === 0) list = [f];
    list.forEach((m) => {
      mSel.innerHTML += `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`;
    });
    mSel.disabled = false;
    if (list.length === 1) mSel.value = list[0];
  }
}

function openAddByStaffModal() {
  loadStaffTcasData();
  document.getElementById('staffAddModal')?.classList.remove('hidden');
}

async function submitStaffPortfolio() {
  const seniorName = (document.getElementById('st_senior_name')?.value || '').trim();
  const pdfUrl = (document.getElementById('st_pdf_url')?.value || '').trim();
  const isTcas = document.getElementById('st_sys_type')?.value === 'TCAS';

  let uni = '';
  let fac = '';
  let major = '';
  if (isTcas) {
    const u = document.getElementById('st_tcas_uni')?.value || '';
    const c = document.getElementById('st_tcas_campus')?.value || '';
    const f = document.getElementById('st_tcas_fac')?.value || '';
    const m = document.getElementById('st_tcas_major')?.value || f;
    if (!u || !f) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'กรุณาเลือกมหาวิทยาลัยและคณะ',
        confirmButtonColor: '#4C1D95'
      });
      return;
    }
    uni = c && c !== 'วิทยาเขตหลัก' ? `${u} (${c})` : u;
    fac = m && m !== f && m !== 'สาขาวิชาหลัก' ? `${f} (${m})` : f;
    major = m;
  } else {
    uni = (document.getElementById('st_uni')?.value || '').trim();
    fac = (document.getElementById('st_fac')?.value || '').trim();
  }

  if (!seniorName || !uni || !fac || !pdfUrl) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรุณากรอกข้อมูลที่มีเครื่องหมาย * ให้ครบถ้วน',
      confirmButtonColor: '#4C1D95'
    });
    return;
  }
  if (!/^https:\/\//i.test(pdfUrl)) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ลิงก์ไฟล์ PDF ไม่ถูกต้อง',
      text: 'กรุณากรอกลิงก์ที่ขึ้นต้นด้วย https:// เท่านั้น',
      confirmButtonColor: '#4C1D95'
    });
    return;
  }

  document.getElementById('staffAddModal')?.classList.add('hidden');
  setLoader('กำลังบันทึก Portfolio เข้าระบบ...');
  const res = await callAdminPortApi({
    action: 'submitPortfolio',
    pdpaConfirmed: true,
    seniorStdId: (document.getElementById('st_std_id')?.value || '').trim() || 'ALUMNI',
    seniorName,
    university: uni,
    faculty: fac,
    major,
    tcasRound: document.getElementById('st_round')?.value || 'รอบ 1 Portfolio',
    academicYear: (document.getElementById('st_year')?.value || '').trim() || '2569',
    track: document.getElementById('st_track')?.value || '',
    gpaxRange: (document.getElementById('st_gpax')?.value || '').trim() || '-',
    projectName: (document.getElementById('st_project')?.value || '').trim() || '-',
    highlights: (document.getElementById('st_highlights')?.value || '').trim() || '-',
    interviewTips: (document.getElementById('st_tips')?.value || '').trim() || '-',
    pdfUrl
  });
  hideLoader();
  if (!res || res.isSessionExpired) return;
  if (res.status === 'success') {
    window.Swal?.fire({
      icon: 'success',
      title: 'เพิ่ม Portfolio สำเร็จ',
      timer: 1400,
      showConfirmButton: false
    });
    await fetchAdminPortfolios(false);
  } else {
    window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถบันทึกได้', 'error');
  }
}

function exportPortfoliosCSV() {
  if (allAdminPortfolios.length === 0) {
    window.Swal?.fire({ icon: 'info', title: 'ยังไม่มีข้อมูลสำหรับส่งออก' });
    return;
  }
  const headers = [
    'รหัสพอร์ต',
    'รหัสนักเรียน',
    'ชื่อ-สกุลรุ่นพี่',
    'ปีการศึกษา',
    'รอบ TCAS',
    'มหาวิทยาลัย',
    'คณะ/สาขา',
    'โครงการ',
    'แผนการเรียน',
    'GPAX',
    'สถานะ',
    'ยอดเข้าชม',
    'ลิงก์ไฟล์ PDF'
  ];
  const esc = (v) => {
    let str = String(v ?? '');
    if (/^[\t\r\n=+\-@]/.test(str.trimStart())) {
      str = "'" + str;
    }
    return `"${str.replace(/"/g, '""')}"`;
  };
  const rows = allAdminPortfolios.map((p) =>
    [
      p.id,
      p.seniorStdId || '-',
      p.seniorName,
      p.academicYear,
      p.tcasRound,
      p.university,
      p.faculty,
      p.projectName,
      p.track,
      p.gpaxRange,
      p.status,
      p.viewsCount || 0,
      p.pdfUrl
    ]
      .map(esc)
      .join(',')
  );

  const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `MST_Portfolio_Guidance_Report_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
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
  initWebViewGuard();
  initCustomDropdownEngine();

  document.getElementById('btnOpenPermissionsModal')?.addEventListener('click', openPermissionsModal);
  document.getElementById('btnLogoutAdminPort')?.addEventListener('click', logoutAdminPort);

  document.getElementById('statsCardsBar')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-quick-status]');
    if (card) setQuickStatus(card.dataset.quickStatus);
  });

  document.getElementById('btnOpenAddByStaffModal')?.addEventListener('click', openAddByStaffModal);
  document.getElementById('btnExportPortfoliosCSV')?.addEventListener('click', exportPortfoliosCSV);
  document.getElementById('btnRefreshAdminPortfolios')?.addEventListener('click', () => {
    fetchAdminPortfolios(true);
  });

  document.getElementById('admSearch')?.addEventListener('input', renderAdminList);
  document.getElementById('admStatusFilter')?.addEventListener('change', renderAdminList);
  document.getElementById('admRoundFilter')?.addEventListener('change', renderAdminList);
  document.getElementById('admTrackFilter')?.addEventListener('change', renderAdminList);

  document.getElementById('adminPortGrid')?.addEventListener('click', (e) => {
    const inspBtn = e.target.closest('button[data-action="inspect-port"]');
    if (inspBtn) {
      openInspectModalById(inspBtn.dataset.id);
      return;
    }
    const verBtn = e.target.closest('button[data-action="quick-verify"]');
    if (verBtn) {
      quickVerify(verBtn.dataset.id, 'VERIFIED', false);
      return;
    }
    const delBtn = e.target.closest('button[data-action="delete-port"]');
    if (delBtn) {
      adminDeletePort(delBtn.dataset.id, false);
    }
  });

  document.getElementById('btnCloseInspectModal')?.addEventListener('click', closeInspectModal);
  document.getElementById('inspActionButtons')?.addEventListener('click', (e) => {
    const verBtn = e.target.closest('button[data-action="modal-verify"]');
    if (verBtn) {
      quickVerify(verBtn.dataset.id, 'VERIFIED', true);
      return;
    }
    const rejBtn = e.target.closest('button[data-action="modal-reject"]');
    if (rejBtn) {
      promptRejectPort(rejBtn.dataset.id);
      return;
    }
    const delBtn = e.target.closest('button[data-action="modal-delete"]');
    if (delBtn) {
      adminDeletePort(delBtn.dataset.id, true);
    }
  });

  document.getElementById('btnCloseStaffAddModal')?.addEventListener('click', () => {
    document.getElementById('staffAddModal')?.classList.add('hidden');
  });
  document.getElementById('st_sys_type')?.addEventListener('change', toggleStaffTcasMode);
  document.getElementById('st_tcas_uni')?.addEventListener('change', populateStaffCampuses);
  document.getElementById('st_tcas_campus')?.addEventListener('change', populateStaffFaculties);
  document.getElementById('st_tcas_fac')?.addEventListener('change', populateStaffMajors);
  document.getElementById('btnSubmitStaffPortfolio')?.addEventListener('click', submitStaffPortfolio);

  document.getElementById('btnClosePermissionsModal')?.addEventListener('click', () => {
    document.getElementById('permissionsModal')?.classList.add('hidden');
  });
  const newGuidanceEmailInput = document.getElementById('newGuidanceEmailInput');
  newGuidanceEmailInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addGuidanceEmailItem();
    }
  });
  document.getElementById('btnAddGuidanceEmail')?.addEventListener('click', addGuidanceEmailItem);
  document.getElementById('guidanceEmailTags')?.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('button[data-action="remove-guidance-email"]');
    if (rmBtn) removeGuidanceEmailItem(rmBtn.dataset.email);
  });
  document.getElementById('btnSaveGuidanceEmails')?.addEventListener('click', saveGuidanceEmails);

  // 0. ตรวจสอบเซสชันจาก Admin SSO กลางก่อน
  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    verifyAdminWithBackend({
      mode: 'google',
      idToken: ssoSession.idToken,
      email: ssoSession.email,
      name: ssoSession.name,
      picture: ssoSession.picture
    });
    return;
  }

  // 1. ตรวจสอบเซสชันที่เคยยืนยันตัวตนผ่านเซิร์ฟเวอร์ไว้แล้ว
  const saved = sessionStorage.getItem(PORT_ADMIN_AUTH_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.idToken && !isJwtExpired(parsed.idToken)) {
        verifyAdminWithBackend(parsed);
        return;
      }
    } catch {
      // Ignore parse error
    }
  }

  // 2. หากเคยล็อกอินจากหน้า admin.html หรือ admin_radio.html ค้างไว้ ให้นำ Google Token มาตรวจสอบอัตโนมัติ
  const portalToken = sessionStorage.getItem(PORTAL_TOKEN_KEY);
  let portalInfo = null;
  try {
    portalInfo = JSON.parse(sessionStorage.getItem(PORTAL_INFO_KEY) || 'null');
  } catch {
    portalInfo = null;
  }

  if (portalToken && !isJwtExpired(portalToken)) {
    const payload = parseJwtPayload(portalToken);
    const email = portalInfo?.email || payload?.email || '';
    if (email) {
      verifyAdminWithBackend({
        mode: 'google',
        idToken: portalToken,
        email,
        name: portalInfo?.name || payload?.name || '',
        picture: portalInfo?.picture || payload?.picture || ''
      });
    }
  }
});