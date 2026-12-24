/**
 * @file portal-admin.main.js
 * @description Entry Point สำหรับหน้าบริหารจัดการเว็บไซต์หลักสภานักเรียน (/admin.html)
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

const dbCache = { news: {}, proj: {}, mou: {}, poster: {}, calendar: {} };
let calendarAllRows = [];
let editingNewsId = null;
let editingPosterId = null;
let editingCalendarId = null;
let boardSheet = null;
let quillEditor = null;

const CAL_ADMIN_META = Object.freeze({
  holiday: { label: 'วันหยุด / วันสำคัญ', badge: 'bg-rose-100 text-rose-700' },
  academic: { label: 'วิชาการ / สอบ', badge: 'bg-amber-100 text-amber-800' },
  activity: { label: 'กิจกรรม', badge: 'bg-emerald-100 text-emerald-700' }
});

function formatAdminDateRangeTH(startIso, endIso) {
  const fmt = (iso) => {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(iso || '-');
    const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    return `${Number(m[3])} ${months[Number(m[2]) - 1] || ''} ${Number(m[1]) + 543}`;
  };
  if (!endIso || endIso === startIso) return fmt(startIso);
  return `${fmt(startIso)} – ${fmt(endIso)}`;
}

function renderCalendarAdminTable() {
  const tb = document.getElementById('calendarTableBody');
  if (!tb) return;

  const filterCat = document.getElementById('calFilterCat')?.value || 'all';
  const kw = (document.getElementById('calSearchInput')?.value || '').trim().toLowerCase();

  const filtered = calendarAllRows.filter((c) => {
    if (filterCat !== 'all' && c.category !== filterCat) return false;
    if (kw && !`${c.title} ${c.note || ''} ${c.startDate}`.toLowerCase().includes(kw)) return false;
    return true;
  });

  if (filtered.length === 0) {
    tb.innerHTML = '<tr><td colspan="3" class="p-10 text-center text-gray-400">ยังไม่มีข้อมูลกำหนดการในปฏิทิน</td></tr>';
    return;
  }

  tb.innerHTML = filtered
    .map((c) => {
      const meta = CAL_ADMIN_META[c.category] || CAL_ADMIN_META.activity;
      const safeId = escapeHTML(c.id);
      return `
        <tr class="hover:bg-gray-50 transition">
          <td class="p-4">
            <span class="${meta.badge} px-2.5 py-1 rounded-md text-[10px] font-black">${escapeHTML(meta.label)}</span>
          </td>
          <td class="p-4">
            <p class="font-bold text-gray-900 truncate max-w-xs md:max-w-md">${escapeHTML(c.title)}</p>
            <p class="text-xs text-gray-500 mt-1">
              <i class="fa-regular fa-calendar mr-1"></i> ${escapeHTML(formatAdminDateRangeTH(c.startDate, c.endDate))}
              ${c.note ? `<span class="ml-2 text-gray-400">· ${escapeHTML(c.note)}</span>` : ''}
            </p>
          </td>
          <td class="p-4">
            <div class="flex gap-2 justify-center">
              <button type="button" data-action="edit-calendar" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-blue-50 text-blue-500 hover:bg-blue-500 hover:text-white transition" title="แก้ไขกำหนดการ"><i class="fa-solid fa-pen-to-square"></i></button>
              <button type="button" data-action="delete-item" data-type="calendar" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-500 hover:bg-red-500 hover:text-white transition" title="ลบกำหนดการ"><i class="fa-solid fa-trash"></i></button>
            </div>
          </td>
        </tr>`;
    })
    .join('');
}

function extractDriveFileId(url) {
  if (!url || typeof url !== 'string') return null;
  if (
    !url.includes('drive.google.com') &&
    !url.includes('docs.google.com') &&
    !url.includes('googleusercontent.com')
  ) {
    return null;
  }
  const match = url.match(/(?:\/d\/|id=|open\?id=|uc\?.*id=)([a-zA-Z0-9_-]{25,})/);
  if (match && match[1]) return match[1];
  const fallback = url.match(/([a-zA-Z0-9_-]{28,35})/);
  return fallback ? fallback[1] : null;
}

function resolveDriveImageUrl(url) {
  const s = String(url ?? '').trim();
  const fileId = extractDriveFileId(s);
  if (fileId) {
    return `/api/media?id=${fileId}`;
  }
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) {
    return s;
  }
  return '/logo.webp';
}

function fixAllDriveImages(root = document) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll('img').forEach((img) => {
    const rawSrc = img.getAttribute('src');
    const fileId = extractDriveFileId(rawSrc);
    if (fileId) {
      img.setAttribute('referrerpolicy', 'no-referrer');
      const directUrl = `/api/media?id=${fileId}`;
      if (rawSrc !== directUrl) {
        img.dataset.driveId = fileId;
        img.src = directUrl;
      }
    }
  });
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

function sanitizeRichHtml(dirtyHtml) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(dirtyHtml || ''), 'text/html');
  const allowedTags = new Set([
    'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE',
    'UL', 'OL', 'LI', 'A', 'SPAN', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE'
  ]);
  const allowedAttrs = new Set(['href', 'target', 'rel', 'class']);

  doc.body.querySelectorAll('*').forEach((el) => {
    if (!allowedTags.has(el.tagName)) {
      el.remove();
      return;
    }
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();
      if (!allowedAttrs.has(name)) {
        el.removeAttribute(attr.name);
        return;
      }
      if (name === 'href') {
        const isSafeRel = (val.startsWith('/') && !val.startsWith('//')) || val.startsWith('#');
        if (!/^https?:\/\//i.test(val) && !isSafeRel) {
          el.removeAttribute('href');
        } else {
          el.setAttribute('rel', 'noopener noreferrer');
        }
      }
      if (name === 'target' && val !== '_blank') {
        el.removeAttribute('target');
      }
    });
  });
  return doc.body.innerHTML;
}

function getBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = (err) => reject(err);
  });
}

function forceBounceToCmsLogin(msg) {
  AdminSSO.clearSession();
  document.getElementById('appWorkspace')?.classList.add('hidden');
  document.getElementById('loginOverlay')?.classList.remove('hidden');
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: msg || 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
    confirmButtonColor: '#4C1D95'
  });
}

async function portalApi(payload) {
  const idToken =
    AdminSSO.getToken() ||
    sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN) ||
    '';

  if (isJwtExpired(idToken)) {
    forceBounceToCmsLogin();
    return { status: 'error', isSessionExpired: true };
  }

  const { httpStatus, data } = await ApiClient.postGateway(
    ENV_CONFIG.ENDPOINTS.PORTAL,
    payload,
    { idToken }
  );

  const isExpired =
    httpStatus === 401 ||
    data?.isSessionExpired ||
    (data?.message && String(data.message).includes('เซสชันหมดอายุ'));

  if (isExpired) {
    forceBounceToCmsLogin(data?.message);
    return { ...data, isSessionExpired: true };
  }

  if ((httpStatus === 403 || data?.status === 'error') && payload.action !== 'verifyPortalAdmin') {
    window.Swal?.fire('ไม่สามารถดำเนินการได้', data?.message || 'เกิดข้อผิดพลาด', 'error');
  }
  return data;
}

function toggleSidebar() {
  document.getElementById('sidebar')?.classList.toggle('-translate-x-full');
  document.getElementById('sidebarOverlay')?.classList.toggle('hidden');
}

function switchTab(tabId, btnElement, title) {
  document.querySelectorAll('.tab-content').forEach((tab) => tab.classList.add('hidden'));
  document.getElementById(tabId)?.classList.remove('hidden');

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.remove('nav-active');
    btn.classList.add('text-zinc-600', 'hover:text-zinc-950', 'hover:bg-zinc-100');
  });

  if (btnElement) {
    btnElement.classList.remove('text-zinc-600', 'hover:text-zinc-950', 'hover:bg-zinc-100');
    btnElement.classList.add('nav-active');
    btnElement.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }

  safeSetText(document.getElementById('headerTitle'), title);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ==========================================================================
// Google OAuth Login & Session Management
// ==========================================================================
window.handlePortalAdminLogin = async (response) => {
  try {
    const session = AdminSSO.saveToken(response?.credential);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN, session.idToken);
    sessionStorage.setItem(
      ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_INFO,
      JSON.stringify({
        email: session.email,
        name: session.name,
        picture: session.picture
      })
    );
    await verifyAndLoadAdmin(session.email, session.name, session.picture);
  } catch (err) {
    window.Swal?.fire('ข้อผิดพลาด', err?.message || 'ไม่สามารถเข้าสู่ระบบได้', 'error');
  }
};

async function verifyAndLoadAdmin(email, name, picture) {
  window.Swal?.fire({
    title: 'กำลังตรวจสอบสิทธิ์...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  try {
    const res = await portalApi({ action: 'verifyPortalAdmin', email });
    if (!res || res.isSessionExpired) return;
    window.Swal?.close();

    if (res.status === 'success') {
      sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_EMAIL, email);
      document.getElementById('loginOverlay')?.classList.add('hidden');
      document.getElementById('appWorkspace')?.classList.remove('hidden');

      safeSetText(document.getElementById('adminUserName'), name || String(email).split('@')[0]);
      safeSetText(document.getElementById('adminUserEmail'), email);

      const photoEl = document.getElementById('adminUserPhoto');
      if (photoEl) {
        const fallbackAvatar = resolveDefaultAvatar({
          prefix: res.user?.prefix,
          fullName: name
        });
        const officialPic = String(res.officialPhotoUrl || res.user?.officialPhotoUrl || '').trim();
        photoEl.onerror = () => {
          photoEl.onerror = null;
          photoEl.src = fallbackAvatar;
        };
        photoEl.src = officialPic || fallbackAvatar;
      }

      const dateInput = document.getElementById('nDate');
      if (dateInput && !dateInput.value) {
        dateInput.valueAsDate = new Date();
      }

      renderAdminBundle(res.data);
    } else {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_EMAIL);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_INFO);
      window.Swal?.fire(
        'ปฏิเสธการเข้าถึง',
        res.message || 'เซสชันหมดอายุหรือไม่มีสิทธิ์เข้าใช้งาน กรุณาเข้าสู่ระบบใหม่',
        'error'
      );
    }
  } catch {
    window.Swal?.fire('ผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  }
}

async function refreshPortalAdmin() {
  const email = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_EMAIL);
  if (!email) return;
  const res = await portalApi({ action: 'verifyPortalAdmin', email });
  if (res && res.status === 'success') {
    renderAdminBundle(res.data);
    localStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_PUBLIC_CACHE);
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: 'อัปเดตข้อมูลล่าสุดแล้ว',
      showConfirmButton: false,
      timer: 1200
    });
  }
}

function logoutAdmin() {
  window.Swal?.fire({
    title: 'ออกจากระบบ?',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#ef4444',
    confirmButtonText: 'ออกจากระบบ',
    cancelButtonText: 'ยกเลิก'
  }).then((r) => {
    if (r.isConfirmed) {
      AdminSSO.clearSession();
      window.location.reload();
    }
  });
}

// ==========================================================================
// Render Dashboard & Tables
// ==========================================================================
function renderAdminBundle(bundle) {
  if (!bundle) return;

  // ล้าง Cache หน้าบ้านเพื่อให้เห็นข้อมูลที่เพิ่งอัปเดตทันที
  localStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_PUBLIC_CACHE);

  // 1. News
  const newsList = bundle.news || [];
  safeSetText(document.getElementById('statNews'), String(newsList.length));
  dbCache.news = {};
  const newsTb = document.getElementById('newsTableBody');
  if (newsTb) {
    if (newsList.length === 0) {
      newsTb.innerHTML = '<tr><td colspan="3" class="p-10 text-center text-gray-400">ยังไม่มีข้อมูลข่าวสาร</td></tr>';
    } else {
      newsTb.innerHTML = newsList
        .map((d) => {
          dbCache.news[d.id] = d;
          const bgBadge =
            d.category === 'ประกาศ'
              ? 'bg-red-100 text-red-600'
              : d.category === 'กิจกรรม'
                ? 'bg-emerald-100 text-emerald-600'
                : 'bg-blue-100 text-blue-600';
          const safeId = escapeHTML(d.id);
          return `
            <tr class="hover:bg-gray-50 transition">
              <td class="p-4"><span class="${bgBadge} px-2.5 py-1 rounded-md text-[10px] font-black">${escapeHTML(d.category)}</span></td>
              <td class="p-4">
                <p class="font-bold text-gray-900 truncate max-w-xs md:max-w-md">${escapeHTML(d.title)}</p>
                <p class="text-xs text-gray-500 mt-1"><i class="fa-regular fa-calendar mr-1"></i> ${escapeHTML(d.date)}</p>
              </td>
              <td class="p-4">
                <div class="flex gap-2 justify-center">
                  <button type="button" data-action="edit-news" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-blue-50 text-blue-500 hover:bg-blue-500 hover:text-white transition" title="แก้ไขข่าว"><i class="fa-solid fa-pen-to-square"></i></button>
                  <button type="button" data-action="delete-item" data-type="news" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-500 hover:bg-red-500 hover:text-white transition" title="ลบข่าว"><i class="fa-solid fa-trash"></i></button>
                </div>
              </td>
            </tr>`;
        })
        .join('');
    }
  }

  // 2. Board Spreadsheet
  const boardList = bundle.board || [];
  safeSetText(document.getElementById('statBoard'), String(boardList.length));
  const sheetContainer = document.getElementById('boardSpreadsheet');
  if (sheetContainer && typeof window.jspreadsheet === 'function') {
    sheetContainer.innerHTML = '';
    const sheetData =
      boardList.length > 0
        ? boardList.map((p) => [p.year, p.name, p.role, p.department, p.image])
        : [[2569, '', '', '', '']];
    boardSheet = window.jspreadsheet(sheetContainer, {
      data: sheetData,
      columns: [
        { type: 'numeric', title: 'ปีการศึกษา', width: 100, align: 'center' },
        { type: 'text', title: 'ชื่อ-สกุล', width: 220 },
        { type: 'text', title: 'ตำแหน่ง', width: 180 },
        { type: 'text', title: 'ฝ่าย', width: 160 },
        { type: 'text', title: 'URL รูปภาพ (Image)', width: 300 }
      ],
      search: true,
      pagination: 50,
      tableOverflow: true,
      tableWidth: '100%',
      tableHeight: '500px',
      defaultColAlign: 'left',
      allowInsertRow: true,
      allowInsertColumn: false,
      allowDeleteRow: true
    });
  }

  // 3. Projects (PDCA)
  const projList = bundle.projects || [];
  safeSetText(document.getElementById('statProj'), String(projList.length));
  dbCache.proj = {};
  const projTb = document.getElementById('projTableBody');
  if (projTb) {
    if (projList.length === 0) {
      projTb.innerHTML = '<tr><td colspan="4" class="p-10 text-center text-gray-400">ยังไม่มีข้อมูลโครงการ</td></tr>';
    } else {
      projTb.innerHTML = projList
        .map((d) => {
          dbCache.proj[d.id] = d;
          const stepColor =
            d.step === 'Plan'
              ? 'bg-gray-100 text-gray-600'
              : d.step === 'Do'
                ? 'bg-blue-100 text-blue-600'
                : d.step === 'Check'
                  ? 'bg-yellow-100 text-yellow-600'
                  : 'bg-emerald-100 text-emerald-600';
          const safeId = escapeHTML(d.id);
          return `
            <tr class="hover:bg-gray-50 transition">
              <td class="p-4 font-bold text-gray-900">${escapeHTML(d.title)}</td>
              <td class="p-4 text-center"><span class="${stepColor} text-[10px] font-black px-2.5 py-1 rounded-md">${escapeHTML(d.step)}</span></td>
              <td class="p-4 text-center"><span class="font-black text-emerald-600 text-xs">${Number(d.progress) || 0}%</span></td>
              <td class="p-4">
                <div class="flex gap-2 justify-center">
                  <button type="button" data-action="edit-proj" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-blue-50 text-blue-500 hover:bg-blue-500 hover:text-white transition" title="แก้ไขโครงการ"><i class="fa-solid fa-pen-to-square"></i></button>
                  <button type="button" data-action="delete-item" data-type="proj" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-500 hover:bg-red-500 hover:text-white transition" title="ลบโครงการ"><i class="fa-solid fa-trash"></i></button>
                </div>
              </td>
            </tr>`;
        })
        .join('');
    }
  }

  // 4. MOU
  const mouList = bundle.mou || [];
  safeSetText(document.getElementById('statMou'), String(mouList.length));
  dbCache.mou = {};
  const mouTb = document.getElementById('mouTableBody');
  if (mouTb) {
    if (mouList.length === 0) {
      mouTb.innerHTML = '<tr><td colspan="3" class="p-10 text-center text-gray-400">ยังไม่มีข้อมูลเครือข่าย</td></tr>';
    } else {
      mouTb.innerHTML = mouList
        .map((d) => {
          dbCache.mou[d.id] = d;
          const logoSrc = escapeHTML(resolveDriveImageUrl(d.logo));
          const safeId = escapeHTML(d.id);
          return `
            <tr class="hover:bg-gray-50 transition">
              <td class="p-4 text-center">
                <div class="w-12 h-12 bg-white border border-gray-200 rounded-xl mx-auto flex items-center justify-center overflow-hidden p-1 shadow-xs">
                  <img src="${logoSrc}" referrerpolicy="no-referrer" alt="${escapeHTML(d.name)}" class="w-full h-full object-contain">
                </div>
              </td>
              <td class="p-4 font-bold text-gray-900">${escapeHTML(d.name)}</td>
              <td class="p-4">
                <div class="flex gap-2 justify-center">
                  <button type="button" data-action="edit-mou" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-blue-50 text-blue-500 hover:bg-blue-500 hover:text-white transition" title="แก้ไขเครือข่าย"><i class="fa-solid fa-pen-to-square"></i></button>
                  <button type="button" data-action="delete-item" data-type="mou" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-500 hover:bg-red-500 hover:text-white transition" title="ลบเครือข่าย"><i class="fa-solid fa-trash"></i></button>
                </div>
              </td>
            </tr>`;
        })
        .join('');
    }
  }

  // 4.5 Posters (Splash Poster)
  const posterList = bundle.posters || [];
  dbCache.poster = {};
  const posterTb = document.getElementById('posterTableBody');
  if (posterTb) {
    if (posterList.length === 0) {
      posterTb.innerHTML =
        '<tr><td colspan="4" class="p-10 text-center text-gray-400">ยังไม่มีโปสเตอร์หน้าแรก</td></tr>';
    } else {
      posterTb.innerHTML = posterList
        .map((p) => {
          dbCache.poster[p.id] = p;
          const imgSrc = escapeHTML(resolveDriveImageUrl(p.image));
          const safeId = escapeHTML(p.id);
          const isAct = Boolean(p.active);
          return `
            <tr class="hover:bg-gray-50 transition ${isAct ? '' : 'opacity-65'}">
              <td class="p-4 text-center">
                <div class="w-12 h-16 bg-gray-100 border border-gray-200 rounded-xl mx-auto overflow-hidden shadow-xs">
                  <img src="${imgSrc}" referrerpolicy="no-referrer" alt="${escapeHTML(p.title)}" class="w-full h-full object-cover">
                </div>
              </td>
              <td class="p-4">
                <p class="font-bold text-gray-900 truncate max-w-xs md:max-w-sm">${escapeHTML(p.title)}</p>
                ${
                  p.linkUrl
                    ? `<p class="text-[11px] text-mstPurple truncate max-w-xs mt-1"><i class="fa-solid fa-link mr-1"></i>${escapeHTML(p.linkUrl)}</p>`
                    : '<p class="text-[11px] text-gray-400 mt-1">ไม่มีลิงก์ปลายทาง</p>'
                }
              </td>
              <td class="p-4 text-center">
                <button type="button" data-action="toggle-poster" data-id="${safeId}" data-active="${isAct ? 'true' : 'false'}"
                  class="px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer inline-flex items-center gap-1.5 ${
                    isAct
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                      : 'bg-gray-100 text-gray-500 border-gray-200 hover:bg-gray-200'
                  }">
                  <i class="fa-solid ${isAct ? 'fa-toggle-on text-emerald-600' : 'fa-toggle-off text-gray-400'} text-sm"></i>
                  <span>${isAct ? 'เปิดแสดงผล' : 'ปิดอยู่'}</span>
                </button>
              </td>
              <td class="p-4">
                <div class="flex gap-2 justify-center">
                  <button type="button" data-action="edit-poster" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-blue-50 text-blue-500 hover:bg-blue-500 hover:text-white transition" title="แก้ไขโปสเตอร์"><i class="fa-solid fa-pen-to-square"></i></button>
                  <button type="button" data-action="delete-item" data-type="poster" data-id="${safeId}" class="w-8 h-8 flex items-center justify-center rounded-lg bg-red-50 text-red-500 hover:bg-red-500 hover:text-white transition" title="ลบโปสเตอร์"><i class="fa-solid fa-trash"></i></button>
                </div>
              </td>
            </tr>`;
        })
        .join('');
    }
  }

  // 4.8 Calendar (ปฏิทินการศึกษา)
  const calList = Array.isArray(bundle.calendar) ? bundle.calendar : [];
  safeSetText(document.getElementById('statCalendar'), String(calList.length));
  dbCache.calendar = {};
  calendarAllRows = calList
    .map((c) => {
      dbCache.calendar[c.id] = c;
      return c;
    })
    .sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || '')));
  renderCalendarAdminTable();

  // 5. Settings
  if (bundle.settings) {
    const dirInput = document.getElementById('sDir');
    const advInput = document.getElementById('sAdv');
    if (dirInput) dirInput.value = bundle.settings.directorName || '';
    if (advInput) advInput.value = bundle.settings.advisorName || '';
  }
}

// ==========================================================================
// CRUD Handlers (News, Board, Projects, MOU, Settings)
// ==========================================================================
function cancelEditNews() {
  editingNewsId = null;
  document.getElementById('newsForm')?.reset();
  if (quillEditor) quillEditor.setContents([]);
  const dateInput = document.getElementById('nDate');
  if (dateInput) dateInput.valueAsDate = new Date();
  const submitBtn = document.getElementById('btnSubmitNews');
  if (submitBtn) {
    submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> เผยแพร่โพสต์';
  }
  document.getElementById('btnCancelNews')?.classList.add('hidden');
}

function startEditNews(id) {
  const d = dbCache.news[id];
  if (!d) return;
  editingNewsId = id;

  const catEl = document.getElementById('nCat');
  const titleEl = document.getElementById('nTitle');
  const dateEl = document.getElementById('nDate');
  const imgUrlEl = document.getElementById('nImgUrl');
  const imgFileEl = document.getElementById('nImgFile');

  if (catEl) catEl.value = d.category || 'ข่าวสาร';
  if (titleEl) titleEl.value = d.title || '';
  if (dateEl) dateEl.value = d.date || '';
  if (imgUrlEl) imgUrlEl.value = d.image || '';
  if (imgFileEl) imgFileEl.value = '';
  if (quillEditor) {
    quillEditor.root.innerHTML = sanitizeRichHtml(d.content);
  }

  const submitBtn = document.getElementById('btnSubmitNews');
  if (submitBtn) {
    submitBtn.innerHTML = '<i class="fa-solid fa-save"></i> บันทึกการแก้ไข';
  }
  document.getElementById('btnCancelNews')?.classList.remove('hidden');
}

async function handleNewsFormSubmit(e) {
  e.preventDefault();
  if (!quillEditor || quillEditor.getText().trim().length === 0) {
    window.Swal?.fire('แจ้งเตือน', 'กรุณากรอกรายละเอียดเนื้อหาข่าว', 'warning');
    return;
  }

  window.Swal?.fire({
    title: 'กำลังบันทึกข่าวสาร...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  try {
    const file = document.getElementById('nImgFile')?.files?.[0];
    let fileBase64 = null;
    let mimeType = null;
    if (file) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        window.Swal?.fire('ชนิดไฟล์ไม่รองรับ', 'รองรับเฉพาะไฟล์ภาพ JPG, PNG หรือ WEBP เท่านั้น', 'error');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        window.Swal?.fire('ไฟล์ใหญ่เกินไป', 'ขนาดรูปภาพต้องไม่เกิน 5 MB', 'error');
        return;
      }
      const dataUrl = await getBase64(file);
      fileBase64 = dataUrl.split(',')[1] || null;
      mimeType = file.type;
    }

    const res = await portalApi({
      action: 'saveNews',
      id: editingNewsId,
      category: document.getElementById('nCat')?.value || 'ข่าวสาร',
      title: document.getElementById('nTitle')?.value || '',
      date: document.getElementById('nDate')?.value || '',
      image: document.getElementById('nImgUrl')?.value || '',
      content: sanitizeRichHtml(quillEditor.root.innerHTML),
      fileBase64,
      mimeType
    });

    if (res && res.status === 'success') {
      cancelEditNews();
      renderAdminBundle(res.data);
      window.Swal?.fire({
        icon: 'success',
        title: 'บันทึกข่าวสารสำเร็จ',
        timer: 1400,
        showConfirmButton: false
      });
    }
  } catch (err) {
    window.Swal?.fire('Error', err?.message || 'ไม่สามารถบันทึกข่าวสารได้', 'error');
  }
}

async function saveSpreadsheetData() {
  if (!boardSheet) return;
  window.Swal?.fire({
    title: 'กำลังบันทึกทำเนียบรุ่น...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  try {
    const rows = boardSheet.getData();
    const res = await portalApi({ action: 'saveBoardAll', rows });
    if (res && res.status === 'success') {
      renderAdminBundle(res.data);
      window.Swal?.fire({
        icon: 'success',
        title: 'ซิงค์ทำเนียบรุ่นสำเร็จ!',
        text: `บันทึกทั้งหมด ${res.count} รายชื่อ`,
        confirmButtonColor: '#4C1D95'
      });
    }
  } catch (e) {
    window.Swal?.fire('Error', e?.message || 'บันทึกไม่สำเร็จ', 'error');
  }
}

async function handleProjectFormSubmit(e) {
  e.preventDefault();
  window.Swal?.fire({
    title: 'กำลังบันทึกโครงการ...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  const res = await portalApi({
    action: 'saveProject',
    title: document.getElementById('pTitle')?.value || '',
    step: document.getElementById('pStep')?.value || 'Plan',
    progress: Number.parseInt(document.getElementById('pProg')?.value || '0', 10)
  });

  if (res && res.status === 'success') {
    document.getElementById('projForm')?.reset();
    safeSetText(document.getElementById('progValText'), '0%');
    renderAdminBundle(res.data);
    window.Swal?.fire({
      icon: 'success',
      title: 'เพิ่มโครงการสำเร็จ',
      timer: 1200,
      showConfirmButton: false
    });
  }
}

function startEditProj(id) {
  const d = dbCache.proj[id];
  if (!d) return;

  window.Swal?.fire({
    title: 'แก้ไขโครงการ',
    html: `
      <div class="text-left space-y-3 mt-4">
        <label class="block text-xs font-bold text-gray-500">ชื่อโครงการ</label>
        <input id="sw-pTitle" class="w-full border rounded-xl p-3 text-sm font-bold" value="${escapeHTML(d.title || '')}">
        <label class="block text-xs font-bold text-gray-500">ขั้นตอน (PDCA)</label>
        <select id="sw-pStep" class="w-full border rounded-xl p-3 text-sm font-bold">
          <option value="Plan" ${d.step === 'Plan' ? 'selected' : ''}>P - Plan</option>
          <option value="Do" ${d.step === 'Do' ? 'selected' : ''}>D - Do</option>
          <option value="Check" ${d.step === 'Check' ? 'selected' : ''}>C - Check</option>
          <option value="Act" ${d.step === 'Act' ? 'selected' : ''}>A - Act</option>
        </select>
        <label class="block text-xs font-bold text-gray-500">ความคืบหน้า (%)</label>
        <input id="sw-pProg" type="number" min="0" max="100" class="w-full border rounded-xl p-3 text-sm font-bold" value="${Number(d.progress) || 0}">
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: 'บันทึก',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#10b981',
    preConfirm: () => ({
      id,
      title: document.getElementById('sw-pTitle')?.value || '',
      step: document.getElementById('sw-pStep')?.value || 'Plan',
      progress: Number.parseInt(document.getElementById('sw-pProg')?.value || '0', 10)
    })
  }).then(async (r) => {
    if (r.isConfirmed) {
      const res = await portalApi({ action: 'saveProject', ...r.value });
      if (res && res.status === 'success') renderAdminBundle(res.data);
    }
  });
}

function previewMouLogo(input) {
  const box = document.getElementById('mLogoPreviewBox');
  const img = document.getElementById('mLogoPreviewImg');
  const file = input?.files?.[0];
  if (file && img && box) {
    const reader = new FileReader();
    reader.onload = (e) => {
      img.src = String(e.target?.result || '');
      box.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  } else {
    box?.classList.add('hidden');
  }
}

async function handleMouFormSubmit(e) {
  e.preventDefault();
  const file = document.getElementById('mLogoFile')?.files?.[0];
  const logoUrlInput = document.getElementById('mLogo')?.value.trim() || '';

  if (!file && !logoUrlInput) {
    window.Swal?.fire('แจ้งเตือน', 'กรุณาอัปโหลดไฟล์รูปโลโก้ หรือวาง URL โลโก้อย่างน้อย 1 อย่าง', 'warning');
    return;
  }

  window.Swal?.fire({
    title: 'กำลังบันทึกเครือข่ายโรงเรียน...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  try {
    let fileBase64 = null;
    let mimeType = null;
    if (file) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        window.Swal?.fire('ชนิดไฟล์ไม่รองรับ', 'รองรับเฉพาะไฟล์ภาพ JPG, PNG หรือ WEBP เท่านั้น', 'error');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        window.Swal?.fire('ไฟล์ใหญ่เกินไป', 'ขนาดรูปภาพต้องไม่เกิน 5 MB', 'error');
        return;
      }
      const dataUrl = await getBase64(file);
      fileBase64 = dataUrl.split(',')[1] || null;
      mimeType = file.type;
    }

    const res = await portalApi({
      action: 'saveMOU',
      name: document.getElementById('mName')?.value.trim() || '',
      logo: logoUrlInput,
      fileBase64,
      mimeType
    });

    if (res && res.status === 'success') {
      document.getElementById('mouForm')?.reset();
      document.getElementById('mLogoPreviewBox')?.classList.add('hidden');
      renderAdminBundle(res.data);
      window.Swal?.fire({
        icon: 'success',
        title: 'เพิ่มเครือข่ายสำเร็จ',
        timer: 1300,
        showConfirmButton: false
      });
    } else if (res && !res.isSessionExpired) {
      window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถบันทึกได้', 'error');
    }
  } catch (err) {
    window.Swal?.fire('Error', err?.message || 'ไม่สามารถบันทึกได้', 'error');
  }
}

function startEditMOU(id) {
  const d = dbCache.mou[id];
  if (!d) return;

  window.Swal?.fire({
    title: 'แก้ไขข้อมูลเครือข่าย MOU',
    html: `
      <div class="text-left space-y-3 mt-4">
        <div>
          <label class="block text-xs font-bold text-gray-500 mb-1">ชื่อโรงเรียน</label>
          <input id="sw-mName" class="w-full border border-gray-300 rounded-xl p-3 text-sm font-bold" value="${escapeHTML(d.name || '')}">
        </div>
        <div class="bg-orange-50 p-3 rounded-xl border border-orange-100">
          <label class="block text-xs font-bold text-orange-800 mb-1.5">อัปโหลดไฟล์โลโก้ใหม่ (ถ้าต้องการเปลี่ยน)</label>
          <input id="sw-mLogoFile" type="file" accept="image/*" class="block w-full text-xs text-gray-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-orange-500 file:text-white bg-white p-1.5 rounded-lg border border-gray-200">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-500 mb-1">หรือแก้ไข URL โลโก้เดิม</label>
          <input id="sw-mLogo" class="w-full border border-gray-300 rounded-xl p-3 text-sm" value="${escapeHTML(d.logo || '')}">
        </div>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: 'บันทึกการแก้ไข',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#f97316',
    preConfirm: async () => {
      const fileInput = document.getElementById('sw-mLogoFile');
      let fileBase64 = null;
      let mimeType = null;
      if (fileInput?.files?.[0]) {
        const f = fileInput.files[0];
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
          window.Swal.showValidationMessage('รองรับเฉพาะไฟล์ภาพ JPG, PNG หรือ WEBP เท่านั้น');
          return false;
        }
        if (f.size > 5 * 1024 * 1024) {
          window.Swal.showValidationMessage('ขนาดรูปภาพต้องไม่เกิน 5 MB');
          return false;
        }
        const dataUrl = await getBase64(f);
        fileBase64 = dataUrl.split(',')[1] || null;
        mimeType = f.type;
      }
      return {
        id,
        name: document.getElementById('sw-mName')?.value.trim() || '',
        logo: document.getElementById('sw-mLogo')?.value.trim() || '',
        fileBase64,
        mimeType
      };
    }
  }).then(async (r) => {
    if (r.isConfirmed) {
      window.Swal?.fire({
        title: 'กำลังอัปเดตข้อมูล...',
        allowOutsideClick: false,
        didOpen: () => window.Swal.showLoading()
      });
      const res = await portalApi({ action: 'saveMOU', ...r.value });
      if (res && res.status === 'success') {
        renderAdminBundle(res.data);
        window.Swal?.fire({
          icon: 'success',
          title: 'อัปเดตสำเร็จ',
          timer: 1200,
          showConfirmButton: false
        });
      }
    }
  });
}

function compressPosterImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.onload = (ev) => {
      const rawUrl = String(ev.target?.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('ไฟล์ที่เลือกไม่ใช่รูปภาพที่ถูกต้อง'));
      img.onload = () => {
        const origW = img.naturalWidth || img.width;
        const origH = img.naturalHeight || img.height;
        const maxWidth = 1400;
        let targetW = origW;
        let targetH = origH;
        if (origW > maxWidth) {
          targetW = maxWidth;
          targetH = Math.round((origH * maxWidth) / origW);
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const outMime = 'image/jpeg';
        const dataUrl = canvas.toDataURL(outMime, 0.88);
        resolve({
          base64: dataUrl.split(',')[1] || '',
          mimeType: outMime,
          previewUrl: dataUrl,
          origW,
          origH
        });
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

function previewPosterImage(input) {
  const box = document.getElementById('posterPreviewBox');
  const img = document.getElementById('posterPreviewImg');
  const dimEl = document.getElementById('posterDimBadge');
  const warnEl = document.getElementById('posterRatioWarn');
  const file = input?.files?.[0];

  if (!file || !img || !box) {
    box?.classList.add('hidden');
    box?.classList.remove('flex');
    return;
  }

  const reader = new FileReader();
  reader.onload = (e) => {
    const src = String(e.target?.result || '');
    const probe = new Image();
    probe.onload = () => {
      const w = probe.naturalWidth;
      const h = probe.naturalHeight;
      img.src = src;
      box.classList.remove('hidden');
      box.classList.add('flex');
      if (dimEl) safeSetText(dimEl, `ขนาดต้นฉบับ: ${w} × ${h} px`);
      if (warnEl) warnEl.classList.toggle('hidden', w <= h * 1.05);
    };
    probe.src = src;
  };
  reader.readAsDataURL(file);
}

function cancelEditPoster() {
  editingPosterId = null;
  document.getElementById('posterForm')?.reset();
  const activeEl = document.getElementById('posterActive');
  if (activeEl) activeEl.checked = true;
  const box = document.getElementById('posterPreviewBox');
  box?.classList.add('hidden');
  box?.classList.remove('flex');
  document.getElementById('posterRatioWarn')?.classList.add('hidden');
  document.getElementById('btnCancelPoster')?.classList.add('hidden');
  const submitBtn = document.getElementById('btnSubmitPoster');
  if (submitBtn) {
    submitBtn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up mr-1"></i> บันทึกโปสเตอร์';
  }
}

function startEditPoster(id) {
  const p = dbCache.poster[id];
  if (!p) return;
  editingPosterId = id;

  const titleEl = document.getElementById('posterTitle');
  const imgUrlEl = document.getElementById('posterImgUrl');
  const imgFileEl = document.getElementById('posterImgFile');
  const linkEl = document.getElementById('posterLinkUrl');
  const activeEl = document.getElementById('posterActive');
  const prevBox = document.getElementById('posterPreviewBox');
  const prevImg = document.getElementById('posterPreviewImg');

  if (titleEl) titleEl.value = p.title || '';
  if (imgUrlEl) imgUrlEl.value = p.image || '';
  if (imgFileEl) imgFileEl.value = '';
  if (linkEl) linkEl.value = p.linkUrl || '';
  if (activeEl) activeEl.checked = Boolean(p.active);
  if (prevImg && prevBox && p.image) {
    prevImg.src = resolveDriveImageUrl(p.image);
    prevBox.classList.remove('hidden');
    prevBox.classList.add('flex');
  }
  safeSetText(document.getElementById('posterDimBadge'), 'กำลังใช้รูปโปสเตอร์เดิม');
  document.getElementById('posterRatioWarn')?.classList.add('hidden');
  document.getElementById('btnCancelPoster')?.classList.remove('hidden');

  const submitBtn = document.getElementById('btnSubmitPoster');
  if (submitBtn) {
    submitBtn.innerHTML = '<i class="fa-solid fa-save mr-1"></i> บันทึกการแก้ไข';
  }
}

async function handlePosterFormSubmit(e) {
  e.preventDefault();
  const file = document.getElementById('posterImgFile')?.files?.[0];
  const imgUrlInput = document.getElementById('posterImgUrl')?.value.trim() || '';

  if (!file && !imgUrlInput) {
    window.Swal?.fire('แจ้งเตือน', 'กรุณาอัปโหลดไฟล์รูปโปสเตอร์ หรือวาง URL รูปภาพอย่างน้อย 1 อย่าง', 'warning');
    return;
  }

  window.Swal?.fire({
    title: 'กำลังย่อขนาดและบันทึกโปสเตอร์...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  try {
    let fileBase64 = null;
    let mimeType = null;
    if (file) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        window.Swal?.fire('ชนิดไฟล์ไม่รองรับ', 'รองรับเฉพาะไฟล์ภาพ JPG, PNG หรือ WEBP เท่านั้น', 'error');
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        window.Swal?.fire('ไฟล์ใหญ่เกินไป', 'ขนาดไฟล์ต้นฉบับต้องไม่เกิน 10 MB', 'error');
        return;
      }
      const compressed = await compressPosterImage(file);
      fileBase64 = compressed.base64;
      mimeType = compressed.mimeType;
    }

    const res = await portalApi({
      action: 'savePoster',
      id: editingPosterId,
      title: document.getElementById('posterTitle')?.value.trim() || '',
      image: imgUrlInput,
      linkUrl: document.getElementById('posterLinkUrl')?.value.trim() || '',
      active: Boolean(document.getElementById('posterActive')?.checked),
      fileBase64,
      mimeType
    });

    if (res && res.status === 'success') {
      cancelEditPoster();
      renderAdminBundle(res.data);
      window.Swal?.fire({
        icon: 'success',
        title: 'บันทึกโปสเตอร์สำเร็จ',
        timer: 1300,
        showConfirmButton: false
      });
    }
  } catch (err) {
    window.Swal?.fire('Error', err?.message || 'ไม่สามารถบันทึกได้', 'error');
  }
}

async function handleTogglePoster(id, nextActive) {
  const res = await portalApi({ action: 'togglePoster', id, active: nextActive });
  if (res && res.status === 'success') {
    renderAdminBundle(res.data);
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: nextActive ? 'เปิดแสดงผลโปสเตอร์แล้ว' : 'ปิดการแสดงผลโปสเตอร์แล้ว',
      showConfirmButton: false,
      timer: 1200
    });
  }
}

function cancelEditCalendar() {
  editingCalendarId = null;
  document.getElementById('calendarForm')?.reset();
  const catEl = document.getElementById('cCategory');
  if (catEl) {
    catEl.value = 'activity';
    catEl.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const titleHead = document.getElementById('calendarFormTitle');
  if (titleHead) {
    titleHead.innerHTML =
      '<div class="w-10 h-10 bg-rose-50 text-rose-600 rounded-xl flex items-center justify-center text-lg"><i class="fa-solid fa-calendar-plus"></i></div> เพิ่มกำหนดการใหม่';
  }
  const submitBtn = document.getElementById('btnSubmitCalendar');
  if (submitBtn) {
    submitBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> บันทึกกำหนดการลงปฏิทิน';
  }
  document.getElementById('btnCancelCalendar')?.classList.add('hidden');
}

function startEditCalendar(id) {
  const c = dbCache.calendar[id];
  if (!c) return;
  editingCalendarId = id;

  const titleEl = document.getElementById('cTitle');
  const catEl = document.getElementById('cCategory');
  const startEl = document.getElementById('cStartDate');
  const endEl = document.getElementById('cEndDate');
  const noteEl = document.getElementById('cNote');

  if (titleEl) titleEl.value = c.title || '';
  if (catEl) {
    catEl.value = c.category || 'activity';
    catEl.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (startEl) startEl.value = c.startDate || '';
  if (endEl) {
    endEl.min = c.startDate || '';
    endEl.value = c.endDate && c.endDate !== c.startDate ? c.endDate : '';
  }
  if (noteEl) noteEl.value = c.note || '';

  const titleHead = document.getElementById('calendarFormTitle');
  if (titleHead) {
    titleHead.innerHTML =
      '<div class="w-10 h-10 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center text-lg"><i class="fa-solid fa-pen-to-square"></i></div> แก้ไขกำหนดการ';
  }
  const submitBtn = document.getElementById('btnSubmitCalendar');
  if (submitBtn) {
    submitBtn.innerHTML = '<i class="fa-solid fa-save"></i> บันทึกการแก้ไข';
  }
  document.getElementById('btnCancelCalendar')?.classList.remove('hidden');
}

async function handleCalendarFormSubmit(e) {
  e.preventDefault();
  const title = document.getElementById('cTitle')?.value.trim() || '';
  const startDate = document.getElementById('cStartDate')?.value || '';
  const endDate = document.getElementById('cEndDate')?.value || startDate;

  if (!title || !startDate) {
    window.Swal?.fire('แจ้งเตือน', 'กรุณากรอกชื่อกำหนดการและวันที่เริ่มต้น', 'warning');
    return;
  }
  if (endDate && endDate < startDate) {
    window.Swal?.fire('วันที่ไม่ถูกต้อง', 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มต้น', 'warning');
    return;
  }

  window.Swal?.fire({
    title: 'กำลังบันทึกปฏิทินการศึกษา...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  const res = await portalApi({
    action: 'saveCalendarEvent',
    id: editingCalendarId,
    title,
    category: document.getElementById('cCategory')?.value || 'activity',
    startDate,
    endDate,
    note: document.getElementById('cNote')?.value.trim() || ''
  });

  if (res && res.status === 'success') {
    cancelEditCalendar();
    renderAdminBundle(res.data);
    window.Swal?.fire({
      icon: 'success',
      title: 'บันทึกกำหนดการสำเร็จ',
      timer: 1300,
      showConfirmButton: false
    });
  }
}

function deleteDocHandler(type, id) {
  window.Swal?.fire({
    title: 'ยืนยันการลบข้อมูล?',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#ef4444',
    confirmButtonText: 'ลบเลย',
    cancelButtonText: 'ยกเลิก'
  }).then(async (r) => {
    if (r.isConfirmed) {
      window.Swal?.fire({
        title: 'กำลังลบ...',
        allowOutsideClick: false,
        didOpen: () => window.Swal.showLoading()
      });
      const res = await portalApi({ action: 'deletePortalItem', type, id });
      if (res && res.status === 'success') {
        renderAdminBundle(res.data);
        window.Swal?.fire({
          icon: 'success',
          title: 'ลบข้อมูลแล้ว',
          timer: 1200,
          showConfirmButton: false
        });
      }
    }
  });
}

async function handleSettingsFormSubmit(e) {
  e.preventDefault();
  window.Swal?.fire({
    title: 'กำลังบันทึก...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  const res = await portalApi({
    action: 'savePersonnelSettings',
    directorName: document.getElementById('sDir')?.value || '',
    advisorName: document.getElementById('sAdv')?.value || ''
  });

  if (res && res.status === 'success') {
    renderAdminBundle(res.data);
    window.Swal?.fire({
      icon: 'success',
      title: 'บันทึกการตั้งค่าสำเร็จ',
      timer: 1400,
      showConfirmButton: false
    });
  }
}

// ==========================================================================
// DOM Ready & Event Delegation
// ==========================================================================
document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();

  if (typeof window.Quill === 'function') {
    quillEditor = new window.Quill('#editor-container', {
      theme: 'snow',
      placeholder: 'พิมพ์รายละเอียดเนื้อหาข่าวที่นี่...',
      modules: {
        toolbar: [
          ['bold', 'italic', 'underline', 'strike'],
          [{ list: 'ordered' }, { list: 'bullet' }],
          [{ color: [] }, { background: [] }],
          ['link', 'clean']
        ]
      }
    });
  }

  // ผูกปุ่มเปิด-ปิด Sidebar และสลับแท็บ
  document.getElementById('sidebarOverlay')?.addEventListener('click', toggleSidebar);
  document.getElementById('btnCloseSidebarMobile')?.addEventListener('click', toggleSidebar);
  document.getElementById('btnOpenSidebarMobile')?.addEventListener('click', toggleSidebar);

  document.getElementById('sidebarNav')?.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('button[data-tab-target]');
    if (tabBtn) {
      switchTab(tabBtn.dataset.tabTarget, tabBtn, tabBtn.dataset.tabTitle);
    }
  });

  document.getElementById('btnQuickGoNews')?.addEventListener('click', () => {
    const btn = document.querySelector('button[data-tab-target="newsTab"]');
    switchTab('newsTab', btn, 'จัดการข่าวสารและประกาศ');
  });

  document.getElementById('btnQuickGoCalendar')?.addEventListener('click', () => {
    const btn = document.querySelector('button[data-tab-target="calendarTab"]');
    switchTab('calendarTab', btn, 'จัดการปฏิทินการศึกษา');
  });

  // ผูกฟอร์มและตารางปฏิทินการศึกษา
  document.getElementById('cStartDate')?.addEventListener('change', function () {
    const endEl = document.getElementById('cEndDate');
    if (!endEl) return;
    endEl.min = this.value || '';
    if (endEl.value && this.value && endEl.value < this.value) {
      endEl.value = this.value;
    }
  });
  document.getElementById('btnCancelCalendar')?.addEventListener('click', cancelEditCalendar);
  document.getElementById('calendarForm')?.addEventListener('submit', handleCalendarFormSubmit);
  document.getElementById('calFilterCat')?.addEventListener('change', renderCalendarAdminTable);
  document.getElementById('calSearchInput')?.addEventListener('input', renderCalendarAdminTable);

  document.getElementById('calendarTableBody')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('button[data-action="edit-calendar"]');
    if (editBtn) {
      startEditCalendar(editBtn.dataset.id);
      return;
    }
    const delBtn = e.target.closest('button[data-action="delete-item"]');
    if (delBtn) {
      deleteDocHandler(delBtn.dataset.type, delBtn.dataset.id);
    }
  });

  document.getElementById('btnQuickGoMou')?.addEventListener('click', () => {
    const btn = document.querySelector('button[data-tab-target="mouTab"]');
    switchTab('mouTab', btn, 'เครือข่ายโรงเรียน (MOU)');
  });

  document.getElementById('btnRefreshPortalAdmin')?.addEventListener('click', refreshPortalAdmin);
  document.getElementById('btnLogoutAdmin')?.addEventListener('click', logoutAdmin);

  // ผูกฟอร์มและปุ่มจัดการข้อมูล
  document.getElementById('btnCancelNews')?.addEventListener('click', cancelEditNews);
  document.getElementById('newsForm')?.addEventListener('submit', handleNewsFormSubmit);
  document.getElementById('btnSaveSpreadsheetData')?.addEventListener('click', saveSpreadsheetData);
  document.getElementById('projForm')?.addEventListener('submit', handleProjectFormSubmit);
  document.getElementById('pProg')?.addEventListener('input', function () {
    safeSetText(document.getElementById('progValText'), `${this.value}%`);
  });

  document.getElementById('mLogoFile')?.addEventListener('change', function () {
    previewMouLogo(this);
  });
  document.getElementById('mouForm')?.addEventListener('submit', handleMouFormSubmit);
  document.getElementById('setForm')?.addEventListener('submit', handleSettingsFormSubmit);

  // Event Delegation สำหรับตารางข่าวสาร, โครงการ และ MOU
  document.getElementById('newsTableBody')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('button[data-action="edit-news"]');
    if (editBtn) {
      startEditNews(editBtn.dataset.id);
      return;
    }
    const delBtn = e.target.closest('button[data-action="delete-item"]');
    if (delBtn) {
      deleteDocHandler(delBtn.dataset.type, delBtn.dataset.id);
    }
  });

  document.getElementById('projTableBody')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('button[data-action="edit-proj"]');
    if (editBtn) {
      startEditProj(editBtn.dataset.id);
      return;
    }
    const delBtn = e.target.closest('button[data-action="delete-item"]');
    if (delBtn) {
      deleteDocHandler(delBtn.dataset.type, delBtn.dataset.id);
    }
  });

  document.getElementById('mouTableBody')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('button[data-action="edit-mou"]');
    if (editBtn) {
      startEditMOU(editBtn.dataset.id);
      return;
    }
    const delBtn = e.target.closest('button[data-action="delete-item"]');
    if (delBtn) {
      deleteDocHandler(delBtn.dataset.type, delBtn.dataset.id);
    }
  });

  document.getElementById('posterImgFile')?.addEventListener('change', function () {
    previewPosterImage(this);
  });
  document.getElementById('btnCancelPoster')?.addEventListener('click', cancelEditPoster);
  document.getElementById('posterForm')?.addEventListener('submit', handlePosterFormSubmit);

  document.getElementById('posterTableBody')?.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('button[data-action="toggle-poster"]');
    if (toggleBtn) {
      handleTogglePoster(toggleBtn.dataset.id, toggleBtn.dataset.active !== 'true');
      return;
    }
    const editBtn = e.target.closest('button[data-action="edit-poster"]');
    if (editBtn) {
      startEditPoster(editBtn.dataset.id);
      return;
    }
    const delBtn = e.target.closest('button[data-action="delete-item"]');
    if (delBtn) {
      deleteDocHandler(delBtn.dataset.type, delBtn.dataset.id);
    }
  });

  fixAllDriveImages(document);
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((m) => {
      m.addedNodes.forEach((node) => {
        if (node.nodeType === 1) {
          if (node.tagName === 'IMG') fixAllDriveImages(node.parentElement);
          else fixAllDriveImages(node);
        }
      });
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // ตรวจสอบเซสชัน SSO กลางก่อน
  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN, ssoSession.idToken);
    sessionStorage.setItem(
      ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_INFO,
      JSON.stringify({
        email: ssoSession.email,
        name: ssoSession.name,
        picture: ssoSession.picture
      })
    );
    verifyAndLoadAdmin(ssoSession.email, ssoSession.name, ssoSession.picture);
    return;
  }

  const savedToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN);
  if (savedToken) {
    forceBounceToCmsLogin();
  }
});