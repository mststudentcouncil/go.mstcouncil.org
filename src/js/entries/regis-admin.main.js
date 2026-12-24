/**
 * @file regis-admin.main.js
 * @description Entry Point สำหรับหน้าผู้ดูแลระบบรายงานตัวสภานักเรียน (/public/regis/admin.html)
 * ปราศจาก Inline Event Handlers และป้องกัน DOM XSS 100%
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { RegisService } from '../services/regis.service.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  setBtnLoading,
  resetBtnLoading,
  parseJwtPayload,
  isJwtExpired,
  initWebViewGuard
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const EXPORTABLE_COLUMNS = Object.freeze([
  { key: 'std_id', name: 'รหัสนักเรียน' },
  { key: 'full_name_th', name: 'ชื่อ-สกุล (ไทย)' },
  { key: 'nickname', name: 'ชื่อเล่น' },
  { key: 'academic_year', name: 'ปีการศึกษา' },
  { key: 'room', name: 'ห้องเรียน' },
  { key: 'status', name: 'สถานะรายงานตัว' },
  { key: 'phone', name: 'เบอร์โทรศัพท์' },
  { key: 'full_name_en', name: 'ชื่อ-สกุล (Eng)' },
  { key: 'id_card', name: 'เลขบัตรประชาชน' },
  { key: 'birthdate', name: 'วันเกิด' },
  { key: 'blood_type', name: 'หมู่เลือด' },
  { key: 'shirt_size', name: 'ไซส์เสื้อ' },
  { key: 'school_email', name: 'อีเมลโรงเรียน' },
  { key: 'personal_email', name: 'อีเมลส่วนตัว' },
  { key: 'line_id', name: 'Line ID' },
  { key: 'social', name: 'Social Media' },
  { key: 'full_address', name: 'ที่อยู่ปัจจุบัน' },
  { key: 'med_condition', name: 'โรคประจำตัว' },
  { key: 'food_limit', name: 'อาหารที่แพ้' },
  { key: 'parent_name', name: 'ชื่อผู้ปกครอง' },
  { key: 'parent_phone', name: 'เบอร์โทรผู้ปกครอง' }
]);

let allStudents = [];
let cachedSettings = { open_time: '', close_time: '' };
let currentSortCol = 'std_id';
let isSortDesc = false;

function showInlineLoader(text) {
  safeSetText(document.getElementById('globalBottomLoaderText'), text || 'กำลังอัปเดตข้อมูล...');
  const loader = document.getElementById('globalBottomLoader');
  if (loader) {
    loader.classList.remove('hidden');
    loader.classList.add('flex');
  }
}

function hideInlineLoader() {
  const loader = document.getElementById('globalBottomLoader');
  if (loader) {
    loader.classList.add('hidden');
    loader.classList.remove('flex');
  }
}

function forceBounceToRegisAdminLogin(msg) {
  AdminSSO.clearSession();
  hideInlineLoader();
  ['editModal', 'bulkEditModal', 'exportModal', 'importModal'].forEach((id) => {
    document.getElementById(id)?.classList.add('hidden');
  });
  const dashEl = document.getElementById('adminDashboardView');
  const loginEl = document.getElementById('adminLoginView');
  if (dashEl) {
    dashEl.classList.add('hidden');
    dashEl.style.display = 'none';
  }
  if (loginEl) {
    loginEl.classList.remove('hidden');
    loginEl.style.display = 'flex';
  }
  const wrapper = document.getElementById('google-login-wrapper');
  const loader = document.getElementById('loginLoader');
  if (wrapper) wrapper.style.display = '';
  if (loader) {
    loader.classList.add('hidden');
    loader.classList.remove('flex');
  }
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: msg || 'กรุณาเข้าสู่ระบบผู้ดูแลระบบใหม่อีกครั้ง',
    confirmButtonColor: '#6A1B9A'
  });
}

async function apiCall(payload) {
  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_EMAIL, ssoSession.email);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN, ssoSession.idToken);
  }
  const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN) || '';
  if (payload.action !== 'adminLogin' && isJwtExpired(idToken)) {
    forceBounceToRegisAdminLogin();
    return { status: 'error', isSessionExpired: true };
  }

  const res = await RegisService.callAdminApi(payload);
  if (res?.isSessionExpired) {
    forceBounceToRegisAdminLogin(res.message);
  }
  return res;
}

function updateNavTime() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  const dateStr = now.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
  const el = document.getElementById('navDateTimeDisplay');
  if (el) {
    el.innerHTML = `<i class="fa-regular fa-clock text-[#4C1D95]"></i> ${escapeHTML(dateStr)} เวลา ${escapeHTML(timeStr)} น.`;
  }
  updateLiveStatusBadge(cachedSettings);
}

function updateLiveStatusBadge(settings) {
  cachedSettings = settings || { open_time: '', close_time: '' };
  const badge = document.getElementById('liveStatusBadge');
  const navBadge = document.getElementById('navLiveStatus');
  const now = new Date();

  const openTime = cachedSettings.open_time ? new Date(cachedSettings.open_time) : null;
  const closeTime = cachedSettings.close_time ? new Date(cachedSettings.close_time) : null;
  const formatDT = (d) =>
    escapeHTML(
      d.toLocaleString('th-TH', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      }) + ' น.'
    );

  let classMain = '';
  let htmlMain = '';
  let classNav = '';
  let htmlNav = '';

  if (openTime && now < openTime) {
    classMain = 'w-full bg-amber-50 border border-amber-300 rounded-2xl p-5 mb-2 shadow-sm';
    htmlMain = `<div class="flex flex-col items-center space-y-1"><div class="flex items-center text-amber-700 font-black text-base md:text-lg"><div class="w-3.5 h-3.5 bg-amber-500 rounded-full mr-2.5"></div> รอเปิดระบบรายงานตัว</div><div class="text-amber-800 font-bold text-xs md:text-sm">จะเปิดในวันที่ ${formatDT(openTime)}</div></div>`;
    classNav =
      'hidden lg:flex flex-col justify-center px-4 py-1.5 rounded-xl shadow-sm border border-amber-200 bg-amber-50 leading-tight';
    htmlNav = `<div class="text-[12px] font-black text-amber-700 flex items-center gap-1.5"><i class="fa-solid fa-clock"></i> รอเปิดรายงานตัว</div><div class="text-[10px] font-bold text-mstPurple">เปิด ${formatDT(openTime)}</div>`;
  } else if (closeTime && now > closeTime) {
    classMain = 'w-full bg-red-50 border border-red-300 rounded-2xl p-5 mb-2 shadow-sm';
    htmlMain = `<div class="flex flex-col items-center space-y-1"><div class="flex items-center text-red-600 font-black text-base md:text-lg"><div class="w-3.5 h-3.5 bg-red-500 rounded-full mr-2.5"></div> ปิดระบบรายงานตัวแล้ว</div><div class="text-red-700 font-bold text-xs md:text-sm">สิ้นสุดเมื่อ ${formatDT(closeTime)}</div></div>`;
    classNav =
      'hidden lg:flex flex-col justify-center px-4 py-1.5 rounded-xl shadow-sm border border-red-200 bg-red-50 leading-tight';
    htmlNav = `<div class="text-[12px] font-black text-red-700 flex items-center gap-1.5"><i class="fa-solid fa-lock"></i> ปิดรับรายงานตัว</div><div class="text-[10px] font-bold text-red-500">ปิดเมื่อ ${formatDT(closeTime)}</div>`;
  } else {
    const subText = closeTime ? `เปิดถึง ${formatDT(closeTime)}` : 'เปิดระบบตลอดเวลา (ไม่จำกัดเวลา)';
    classMain = 'w-full bg-[#f0fdf4] border border-[#bbf7d0] rounded-2xl p-5 mb-2 shadow-sm';
    htmlMain = `<div class="flex flex-col items-center space-y-1"><div class="flex items-center text-green-700 font-black text-base md:text-lg animate-pulse"><div class="w-3.5 h-3.5 bg-green-500 rounded-full mr-2.5"></div> เปิดรับการรายงานตัว</div><div class="text-green-800 font-bold text-xs md:text-sm">${subText}</div></div>`;
    classNav =
      'hidden lg:flex flex-col justify-center px-4 py-1.5 rounded-xl shadow-sm border border-green-300 bg-green-50 leading-tight';
    htmlNav = `<div class="text-[12px] font-black text-green-700 flex items-center gap-1.5"><i class="fa-solid fa-door-open"></i> เปิดรับรายงานตัว</div><div class="text-[10px] font-bold text-green-600">${subText}</div>`;
  }

  if (badge) {
    badge.className = classMain;
    badge.innerHTML = htmlMain;
  }
  if (navBadge) {
    navBadge.className = classNav;
    navBadge.innerHTML = htmlNav;
  }
}

function switchAdminTab(tab) {
  const settingsView = document.getElementById('settingsView');
  const dataView = document.getElementById('dataView');
  const tabBtnSettings = document.getElementById('tabBtnSettings');
  const tabBtnData = document.getElementById('tabBtnData');

  if (tab === 'settings') {
    if (settingsView) {
      settingsView.classList.remove('hidden');
      settingsView.style.display = 'block';
    }
    if (dataView) {
      dataView.classList.add('hidden');
      dataView.style.display = 'none';
    }
    if (tabBtnSettings) {
      tabBtnSettings.className =
        'px-4 py-1.5 rounded-full font-bold text-xs transition-all bg-zinc-950 text-white flex items-center gap-1.5 shrink-0';
    }
    if (tabBtnData) {
      tabBtnData.className =
        'px-4 py-1.5 rounded-full font-semibold text-xs transition-all text-zinc-600 hover:text-zinc-950 border border-transparent flex items-center gap-1.5 shrink-0';
    }
  } else {
    if (settingsView) {
      settingsView.classList.add('hidden');
      settingsView.style.display = 'none';
    }
    if (dataView) {
      dataView.classList.remove('hidden');
      dataView.style.display = 'block';
    }
    if (tabBtnData) {
      tabBtnData.className =
        'px-4 py-1.5 rounded-full font-bold text-xs transition-all bg-zinc-950 text-white flex items-center gap-1.5 shrink-0';
    }
    if (tabBtnSettings) {
      tabBtnSettings.className =
        'px-4 py-1.5 rounded-full font-semibold text-xs transition-all text-zinc-600 hover:text-zinc-950 border border-transparent flex items-center gap-1.5 shrink-0';
    }
  }
}

function formatPhone(val) {
  if (!val) return '';
  let s = String(val).replace(/\.0$/, '').trim();
  if (s && !s.startsWith('0') && /^\d{8,9}$/.test(s)) s = '0' + s;
  return s;
}

function formatDateForInput(dateStr) {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return String(dateStr).split('T')[0];
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  } catch {
    return '';
  }
}

function formatDisplayDate(dateStr) {
  if (!dateStr) return '-';
  try {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return String(dateStr);
  }
}

function getDriveDirectLink(url) {
  if (!url) return '';
  const s = String(url).trim();
  if (s.includes('/api/media?')) return s;
  const match = s.match(/[-\w]{25,}/);
  if (match && match[0]) return `/api/media?id=${encodeURIComponent(match[0])}`;
  return s;
}

// ==========================================================================
// Google Sign-In สำหรับผู้ดูแลระบบ
// ==========================================================================
window.handleAdminLogin = async (response) => {
  const wrapper = document.getElementById('google-login-wrapper');
  const loader = document.getElementById('loginLoader');
  const errBox = document.getElementById('loginError');

  if (wrapper) wrapper.style.display = 'none';
  if (loader) {
    loader.classList.remove('hidden');
    loader.classList.add('flex');
  }
  errBox?.classList.add('hidden');

  try {
    const session = AdminSSO.saveToken(response?.credential);
    const email = session.email;
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN, session.idToken);

    const data = await apiCall({ action: 'adminLogin', email });
    if (data && data.status === 'success') {
      sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_EMAIL, email);
      const loginView = document.getElementById('adminLoginView');
      const dashView = document.getElementById('adminDashboardView');
      if (loginView) loginView.style.display = 'none';
      if (dashView) {
        dashView.classList.remove('hidden');
        dashView.style.display = 'block';
      }
      safeSetText(document.getElementById('adminEmailShow'), email);
      switchAdminTab('data');
      loadData(null, true);
    } else {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN);
      if (errBox) {
        errBox.innerHTML = `<i class="fa-solid fa-triangle-exclamation mr-1"></i> ${escapeHTML(data?.message || 'บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ')}`;
        errBox.classList.remove('hidden');
      }
      if (wrapper) wrapper.style.display = '';
      if (loader) {
        loader.classList.add('hidden');
        loader.classList.remove('flex');
      }
    }
  } catch {
    if (errBox) {
      errBox.innerHTML =
        '<i class="fa-solid fa-triangle-exclamation mr-1"></i> ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้';
      errBox.classList.remove('hidden');
    }
    if (wrapper) wrapper.style.display = '';
    if (loader) {
      loader.classList.add('hidden');
      loader.classList.remove('flex');
    }
  }
};

function logoutAdmin() {
  window.Swal?.fire({
    title: 'ยืนยันการออกจากระบบ',
    text: 'คุณต้องการออกจากระบบจัดการรายงานตัวใช่หรือไม่',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#9ca3af',
    confirmButtonText: '<i class="fa-solid fa-power-off mr-1"></i> ออกจากระบบ',
    cancelButtonText: 'ยกเลิก',
    customClass: { confirmButton: 'rounded-xl font-bold', cancelButton: 'rounded-xl font-bold' }
  }).then((result) => {
    if (result.isConfirmed) {
      AdminSSO.clearSession();
      window.location.reload();
    }
  });
}

// ==========================================================================
// ดึงข้อมูลและอัปเดตตาราง (loadData & renderTable)
// ==========================================================================
function applyLoadedData(studentsArr, settingsObj) {
  allStudents = (studentsArr || []).map((s) => ({
    ...s,
    std_id: s.std_id != null ? String(s.std_id).replace(/\.0$/, '').trim() : '',
    academic_year:
      s.academic_year != null ? String(s.academic_year).replace(/\.0$/, '').trim() : '',
    room: s.room != null && s.room !== '' ? String(s.room).replace(/\.0$/, '').trim() : '',
    id_card:
      s.id_card != null && s.id_card !== '' ? String(s.id_card).replace(/\.0$/, '').trim() : '',
    zipcode:
      s.zipcode != null && s.zipcode !== '' ? String(s.zipcode).replace(/\.0$/, '').trim() : '',
    phone: formatPhone(s.phone),
    parent_phone: formatPhone(s.parent_phone),
    status: s.status === 'รายงานตัวสำเร็จ' ? 'รายงานตัวสำเร็จ' : 'รอดำเนินการ'
  }));

  populateYearFilter();
  updateDashboardStats();
  renderTable();

  if (settingsObj) {
    const safeTime = (t) => {
      if (!t) return '';
      let str = String(t).trim();
      if (str.includes(' ')) str = str.replace(' ', 'T');
      return str.substring(0, 16);
    };
    const openInput = document.getElementById('sys_open_time');
    const closeInput = document.getElementById('sys_close_time');
    if (openInput) openInput.value = safeTime(settingsObj.open_time);
    if (closeInput) closeInput.value = safeTime(settingsObj.close_time);
    updateLiveStatusBadge(settingsObj);
  }
}

async function loadData(btn, showToast = false) {
  sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_CACHE);

  if (btn) setBtnLoading(btn, '');
  else showInlineLoader('กำลังซิงค์ข้อมูลล่าสุด...');

  try {
    const [dataRes, settingsRes] = await Promise.all([
      apiCall({ action: 'getAllData' }),
      apiCall({ action: 'getSettings' }).catch(() => ({ status: 'error' }))
    ]);

    if (dataRes && dataRes.isSessionExpired) return;
    if (dataRes && dataRes.status === 'success') {
      const newSettings =
        settingsRes && settingsRes.status === 'success' ? settingsRes.data : cachedSettings;
      applyLoadedData(dataRes.data, newSettings);

      if (showToast) {
        window.Swal?.fire({
          toast: true,
          position: 'top-end',
          icon: 'success',
          title: 'อัปเดตข้อมูลล่าสุดเรียบร้อย',
          showConfirmButton: false,
          timer: 1400
        });
      }
    } else {
      window.Swal?.fire('ข้อผิดพลาด', dataRes?.message || 'ไม่สามารถโหลดข้อมูลได้', 'error');
    }
  } catch {
    if (allStudents.length === 0) {
      window.Swal?.fire(
        'การเชื่อมต่อขัดข้อง',
        'ไม่สามารถดึงข้อมูลจากฐานข้อมูลได้ในขณะนี้',
        'warning'
      );
    }
  } finally {
    if (btn) resetBtnLoading(btn);
    else hideInlineLoader();
  }
}

function populateYearFilter() {
  const select = document.getElementById('filterYear');
  if (!select) return;
  const currentSelected = select.value;
  const years = [...new Set(allStudents.map((s) => s.academic_year))]
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a));

  let html = '<option value="all">ทุกปีการศึกษา</option>';
  years.forEach((y) => {
    html += `<option value="${escapeHTML(y)}">ปีการศึกษา ${escapeHTML(y)}</option>`;
  });
  select.innerHTML = html;

  if (years.includes(currentSelected)) {
    select.value = currentSelected;
  }
}

function updateDashboardStats() {
  const selectedYear = document.getElementById('filterYear')?.value || 'all';
  const targetList =
    selectedYear === 'all'
      ? allStudents
      : allStudents.filter((s) => s.academic_year === selectedYear);

  const total = targetList.length;
  const completed = targetList.filter((s) => s.status === 'รายงานตัวสำเร็จ').length;
  const pending = total - completed;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

  safeSetText(document.getElementById('stTotal'), String(total));
  safeSetText(document.getElementById('stCompleted'), String(completed));
  safeSetText(document.getElementById('stPending'), String(pending));
  safeSetText(document.getElementById('stPercent'), `${pct}%`);
  safeSetText(document.getElementById('stYear'), selectedYear === 'all' ? 'ทุกปี' : selectedYear);
}

function quickFilterStatus(statusVal) {
  const sel = document.getElementById('filterStatus');
  if (sel) sel.value = statusVal;
  renderTable();
}

function resetAllFilters() {
  const ySel = document.getElementById('filterYear');
  const rSel = document.getElementById('filterRoom');
  const sSel = document.getElementById('filterStatus');
  const qInput = document.getElementById('searchInput');
  if (ySel) ySel.value = 'all';
  if (rSel) rSel.value = 'all';
  if (sSel) sSel.value = 'all';
  if (qInput) qInput.value = '';
  updateDashboardStats();
  renderTable();
}

function handleSort(col) {
  if (currentSortCol === col) {
    isSortDesc = !isSortDesc;
  } else {
    currentSortCol = col;
    isSortDesc = false;
  }
  renderTable();
}

function updateSortIcons() {
  ['std_id', 'fname_th', 'academic_year', 'status'].forEach((c) => {
    const el = document.getElementById(`sortIcon_${c}`);
    if (!el) return;
    if (c === currentSortCol) {
      safeSetText(el, isSortDesc ? '▼' : '▲');
      el.classList.remove('opacity-0');
    } else {
      el.classList.add('opacity-0');
    }
  });
}

function getFilteredStudents() {
  const fYear = document.getElementById('filterYear')?.value || 'all';
  const fRoom = document.getElementById('filterRoom')?.value || 'all';
  const fStatus = document.getElementById('filterStatus')?.value || 'all';
  const q = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();

  return allStudents.filter((s) => {
    const matchYear = fYear === 'all' || s.academic_year === fYear;
    const matchRoom = fRoom === 'all' || (fRoom === 'none' ? !s.room : s.room === fRoom);
    const matchStatus = fStatus === 'all' || s.status === fStatus;

    let matchSearch = true;
    if (q) {
      const searchPool = [
        s.std_id, s.prefix, s.fname_th, s.lname_th, s.nickname,
        s.fname_en, s.lname_en, s.phone, s.school_email, s.line_id
      ]
        .join(' ')
        .toLowerCase();
      matchSearch = searchPool.includes(q);
    }
    return matchYear && matchRoom && matchStatus && matchSearch;
  });
}

function renderTable() {
  const tbody = document.getElementById('adminTableBody');
  if (!tbody) return;
  const filtered = getFilteredStudents();

  filtered.sort((a, b) => {
    const valA = String(a[currentSortCol] || '').toLowerCase();
    const valB = String(b[currentSortCol] || '').toLowerCase();
    const cmp = valA.localeCompare(valB, 'th', { numeric: true });
    return isSortDesc ? -cmp : cmp;
  });

  updateSortIcons();
  safeSetText(
    document.getElementById('tableCountInfo'),
    `แสดง ${filtered.length} รายการ (จากทั้งหมด ${allStudents.length} รายการ)`
  );

  if (filtered.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="6" class="text-center py-12 text-gray-400 font-bold"><i class="fa-solid fa-inbox text-3xl mb-2 block opacity-50"></i>ไม่พบข้อมูลสภานักเรียนตามเงื่อนไขที่เลือก</td></tr>';
    return;
  }

  const rowsHtml = filtered
    .map((s) => {
      const rawNameTh = `${s.prefix || ''}${s.fname_th || ''} ${s.lname_th || ''}`.trim();
      const fullNameTh = escapeHTML(rawNameTh);
      const fullNameEn = escapeHTML(`${s.fname_en || ''} ${s.lname_en || ''}`.trim());
      const safeStdId = escapeHTML(s.std_id);
      const safeNick = escapeHTML(s.nickname);
      const isDone = s.status === 'รายงานตัวสำเร็จ';

      const statusSelectClass = isDone
        ? 'text-green-700 bg-green-50 border-green-300'
        : 'text-amber-700 bg-amber-50 border-amber-300';

      const stepBadge = isDone
        ? '<span class="inline-flex items-center gap-1.5 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border bg-green-100 text-green-800 border-green-300"><span class="w-2 h-2 rounded-full bg-green-600"></span>รายงานตัวครบถ้วน</span>'
        : '<span class="inline-flex items-center gap-1.5 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border bg-amber-100 text-amber-800 border-amber-300"><span class="w-2 h-2 rounded-full bg-amber-500"></span>รอกรอกข้อมูล</span>';

      const safeDocUrl =
        s.document_url && /^https?:\/\//i.test(s.document_url) ? escapeHTML(s.document_url) : '';
      const docBtn = safeDocUrl
        ? `<a href="${safeDocUrl}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1.5 rounded-full bg-white text-zinc-700 hover:border-zinc-950 hover:text-zinc-950 border border-zinc-200 text-xs font-semibold transition-colors inline-flex items-center gap-1" title="เปิดดูรูปถ่าย/เอกสาร"><i class="fa-solid fa-image text-[#4C1D95]"></i> รูปถ่าย</a>`
        : '<span class="px-2.5 py-1.5 rounded-full bg-zinc-50 text-zinc-400 border border-zinc-200 text-xs font-semibold inline-flex items-center gap-1"><i class="fa-regular fa-image"></i> ไม่มีรูป</span>';

      return `
        <tr class="hover:bg-zinc-50/80 transition-colors">
          <td class="p-4 align-top">
            <span class="font-mono font-bold text-zinc-950 bg-zinc-100 px-2.5 py-1 rounded-lg border border-zinc-200 inline-block text-xs">${safeStdId}</span>
          </td>
          <td class="p-4 align-top">
            <div class="font-bold text-zinc-950 text-sm">${fullNameTh || '-'} ${
              safeNick
                ? `<span class="text-[11px] font-bold text-[#4C1D95] bg-purple-50 px-2 py-0.5 rounded-full ml-1">(${safeNick})</span>`
                : ''
            }</div>
            <div class="text-xs text-zinc-400 font-medium mt-0.5">${fullNameEn || 'ยังไม่ได้กรอกชื่อภาษาอังกฤษ'}</div>
          </td>
          <td class="p-4 align-top text-center">
            <span class="text-[11px] font-bold bg-zinc-100 text-zinc-800 px-2.5 py-0.5 rounded-full border border-zinc-200 inline-block">ปี ${escapeHTML(s.academic_year) || '-'}</span>
            <div class="text-xs font-semibold text-zinc-600 mt-1">${
              s.room
                ? `ห้อง ${escapeHTML(s.room)}`
                : '<span class="text-zinc-400">ไม่ระบุห้อง</span>'
            }</div>
          </td>
          <td class="p-4 align-top text-xs">
            <div class="font-semibold text-zinc-800"><i class="fa-solid fa-phone text-zinc-400 mr-1"></i> ${escapeHTML(s.phone) || '-'}</div>
            <div class="text-zinc-500 mt-0.5 truncate max-w-[180px]" title="${escapeHTML(s.school_email)}"><i class="fa-regular fa-envelope text-zinc-400 mr-1"></i> ${escapeHTML(s.school_email) || '-'}</div>
            <div class="mt-1.5 flex items-center gap-1.5">
              <span class="bg-zinc-50 text-zinc-700 px-2 py-0.5 rounded-full font-semibold border border-zinc-200 text-[11px]">เสื้อ: ${escapeHTML(s.shirt_size) || '-'}</span>
              <span class="bg-zinc-50 text-zinc-700 px-2 py-0.5 rounded-full font-semibold border border-zinc-200 text-[11px]">เลือด: ${escapeHTML(s.blood_type) || '-'}</span>
            </div>
          </td>
          <td class="p-4 align-top text-center">
            <div class="mb-1.5 flex justify-center">${stepBadge}</div>
            <select data-action="quick-status" data-std-id="${safeStdId}" class="border rounded-xl px-2.5 py-1.5 text-xs font-bold w-full max-w-[180px] outline-none cursor-pointer transition-all ${statusSelectClass}">
              <option value="รอดำเนินการ" ${!isDone ? 'selected' : ''}>รอดำเนินการ</option>
              <option value="รายงานตัวสำเร็จ" ${isDone ? 'selected' : ''}>รายงานตัวสำเร็จ</option>
            </select>
          </td>
          <td class="p-4 align-top text-center">
            <div class="flex items-center justify-center gap-1.5 flex-wrap">
              ${docBtn}
              <button type="button" data-action="edit-student" data-std-id="${safeStdId}" class="w-8 h-8 rounded-full bg-white text-zinc-600 hover:border-zinc-950 hover:text-zinc-950 border border-zinc-200 transition-colors flex items-center justify-center" title="แก้ไขประวัติ"><i class="fa-solid fa-pen text-xs"></i></button>
              <button type="button" data-action="print-profile" data-std-id="${safeStdId}" class="w-8 h-8 rounded-full bg-white text-zinc-600 hover:border-emerald-600 hover:text-emerald-700 border border-zinc-200 transition-colors flex items-center justify-center" title="พิมพ์ใบประวัติ A4"><i class="fa-solid fa-print text-xs"></i></button>
              <button type="button" data-action="delete-student" data-std-id="${safeStdId}" data-name="${fullNameTh}" class="w-8 h-8 rounded-full bg-red-50 text-red-600 hover:bg-red-600 hover:text-white border border-red-200 transition-colors flex items-center justify-center" title="ลบรายชื่อ"><i class="fa-solid fa-trash-can text-xs"></i></button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.innerHTML = rowsHtml;
}

async function quickUpdateStatus(stdId, newStatus, selectEl) {
  if (selectEl) {
    selectEl.disabled = true;
    selectEl.classList.add('opacity-50');
  }
  showInlineLoader(`กำลังบันทึกสถานะ "${newStatus}"...`);

  try {
    const res = await apiCall({
      action: 'updateByAdmin',
      data: { std_id: stdId, status: newStatus }
    });
    if (res && res.status === 'success') {
      const target = allStudents.find((s) => s.std_id === String(stdId));
      if (target) target.status = newStatus;
      updateDashboardStats();
      renderTable();
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: `อัปเดตสถานะเป็น "${newStatus}" แล้ว`,
        showConfirmButton: false,
        timer: 1400
      });
    } else {
      throw new Error(res?.message || 'Update failed');
    }
  } catch {
    window.Swal?.fire('ผิดพลาด', 'ไม่สามารถเปลี่ยนสถานะได้', 'error');
    renderTable();
  } finally {
    hideInlineLoader();
  }
}

// ==========================================================================
// แก้ไขประวัติรายบุคคล (Full Edit Modal) & แก้ไขแบบตาราง (Bulk Edit)
// ==========================================================================
function openEditModal(stdId) {
  const $ = window.jQuery;
  const s = allStudents.find((st) => st.std_id === String(stdId));
  if (!s || !$) return;

  $('#e_std_id').val(s.std_id);
  $('#e_academic_year').val(s.academic_year);
  $('#e_room').val(s.room);
  $('#e_id_card').val(s.id_card);
  $('#e_prefix').val(s.prefix);
  $('#e_fname_th').val(s.fname_th);
  $('#e_lname_th').val(s.lname_th);
  $('#e_fname_en').val(s.fname_en);
  $('#e_lname_en').val(s.lname_en);
  $('#e_nickname').val(s.nickname);
  $('#e_birthdate').val(formatDateForInput(s.birthdate));
  $('#e_blood').val(s.blood_type);
  $('#e_shirt').val(s.shirt_size);
  $('#e_phone').val(s.phone);
  $('#e_line').val(s.line_id);
  $('#e_social').val(s.social);
  $('#e_school_email').val(s.school_email);
  $('#e_personal_email').val(s.personal_email);
  $('#e_addr_no').val(s.addr_no);
  $('#e_district').val(s.district);
  $('#e_amphoe').val(s.amphoe);
  $('#e_province').val(s.province);
  $('#e_zipcode').val(s.zipcode);
  $('#e_parent_name').val(s.parent_name);
  $('#e_parent_phone').val(s.parent_phone);
  $('#e_med_condition').val(s.med_condition);
  $('#e_food_limit').val(s.food_limit);
  $('#e_status').val(s.status === 'รายงานตัวสำเร็จ' ? 'รายงานตัวสำเร็จ' : 'รอดำเนินการ');

  document.getElementById('editModal')?.classList.remove('hidden');
}

async function saveFullEdit(e) {
  if (e) e.preventDefault();
  const $ = window.jQuery;
  const btn = document.getElementById('btnSaveFullEdit');
  setBtnLoading(btn, 'กำลังบันทึก...');

  const payload = {
    std_id: $('#e_std_id').val(),
    academic_year: $('#e_academic_year').val(),
    room: $('#e_room').val(),
    id_card: $('#e_id_card').val(),
    prefix: $('#e_prefix').val(),
    fname_th: $('#e_fname_th').val(),
    lname_th: $('#e_lname_th').val(),
    fname_en: String($('#e_fname_en').val() || '').toUpperCase(),
    lname_en: String($('#e_lname_en').val() || '').toUpperCase(),
    nickname: $('#e_nickname').val(),
    birthdate: $('#e_birthdate').val(),
    blood_type: $('#e_blood').val(),
    shirt_size: $('#e_shirt').val(),
    phone: $('#e_phone').val(),
    line_id: $('#e_line').val(),
    social: $('#e_social').val(),
    school_email: $('#e_school_email').val(),
    personal_email: $('#e_personal_email').val(),
    addr_no: $('#e_addr_no').val(),
    district: $('#e_district').val(),
    amphoe: $('#e_amphoe').val(),
    province: $('#e_province').val(),
    zipcode: $('#e_zipcode').val(),
    parent_name: $('#e_parent_name').val(),
    parent_phone: $('#e_parent_phone').val(),
    med_condition: $('#e_med_condition').val(),
    food_limit: $('#e_food_limit').val(),
    status: $('#e_status').val()
  };

  try {
    const res = await apiCall({ action: 'updateByAdmin', data: payload });
    if (res && res.status === 'success') {
      const idx = allStudents.findIndex((s) => s.std_id === String(payload.std_id));
      if (idx !== -1) allStudents[idx] = { ...allStudents[idx], ...payload };

      document.getElementById('editModal')?.classList.add('hidden');
      updateDashboardStats();
      renderTable();
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: 'บันทึกข้อมูลเรียบร้อย!',
        showConfirmButton: false,
        timer: 1500
      });
      loadData(null, false);
    } else {
      window.Swal?.fire('ผิดพลาด', res?.message || 'ไม่สามารถบันทึกได้', 'error');
    }
  } catch {
    window.Swal?.fire('ผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  } finally {
    resetBtnLoading(btn);
  }
}

function openBulkEditModal() {
  const $ = window.jQuery;
  const targetList = getFilteredStudents();
  const html = targetList
    .map((r) => {
      const bDate = escapeHTML(formatDateForInput(r.birthdate));
      return `
        <tr data-stdid="${escapeHTML(r.std_id)}" class="hover:bg-indigo-50/40 transition-colors">
          <td class="p-1 border-b border-r"><input type="number" class="bulk-input be-year text-center font-bold text-mst-purple" value="${escapeHTML(r.academic_year)}"></td>
          <td class="p-1 border-b border-r bg-slate-100 font-bold font-mono text-center text-slate-600">${escapeHTML(r.std_id)}</td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-prefix" value="${escapeHTML(r.prefix)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-fname font-bold" value="${escapeHTML(r.fname_th)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-lname font-bold" value="${escapeHTML(r.lname_th)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-fname-en uppercase text-xs" value="${escapeHTML(r.fname_en)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-lname-en uppercase text-xs" value="${escapeHTML(r.lname_en)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-nick" value="${escapeHTML(r.nickname)}"></td>
          <td class="p-1 border-b border-r"><input type="number" class="bulk-input be-room text-center" value="${escapeHTML(r.room)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-idcard text-center text-xs font-mono" maxlength="13" value="${escapeHTML(r.id_card)}"></td>
          <td class="p-1 border-b border-r"><input type="date" class="bulk-input be-birth text-xs" value="${bDate}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-blood text-center" value="${escapeHTML(r.blood_type)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-shirt text-center" value="${escapeHTML(r.shirt_size)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-phone text-center" value="${escapeHTML(r.phone)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-line text-xs" value="${escapeHTML(r.line_id)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-social text-xs" value="${escapeHTML(r.social)}"></td>
          <td class="p-1 border-b border-r"><input type="email" class="bulk-input be-semail text-xs" value="${escapeHTML(r.school_email)}"></td>
          <td class="p-1 border-b border-r"><input type="email" class="bulk-input be-pemail text-xs" value="${escapeHTML(r.personal_email)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-addr text-xs" value="${escapeHTML(r.addr_no)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-dist text-xs" value="${escapeHTML(r.district)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-amphoe text-xs" value="${escapeHTML(r.amphoe)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-prov text-xs" value="${escapeHTML(r.province)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-zip text-center text-xs" value="${escapeHTML(r.zipcode)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-med text-xs" value="${escapeHTML(r.med_condition)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-food text-xs" value="${escapeHTML(r.food_limit)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-pname text-xs" value="${escapeHTML(r.parent_name)}"></td>
          <td class="p-1 border-b border-r"><input type="text" class="bulk-input be-pphone text-center text-xs" value="${escapeHTML(r.parent_phone)}"></td>
          <td class="p-1 border-b">
            <select class="bulk-input be-status font-bold text-xs ${r.status === 'รายงานตัวสำเร็จ' ? 'text-green-600' : 'text-mstPurple'}">
              <option value="รอดำเนินการ" ${r.status !== 'รายงานตัวสำเร็จ' ? 'selected' : ''}>รอดำเนินการ</option>
              <option value="รายงานตัวสำเร็จ" ${r.status === 'รายงานตัวสำเร็จ' ? 'selected' : ''}>รายงานตัวสำเร็จ</option>
            </select>
          </td>
        </tr>
      `;
    })
    .join('');

  $('#bulkEditBody').html(html);
  safeSetText(document.getElementById('bulkDirtyBadge'), 'แก้ไขแล้ว 0 แถว');

  $('#bulkEditBody')
    .off('input change')
    .on('input change', 'input, select', function () {
      const tr = $(this).closest('tr');
      tr.addClass('is-dirty bg-blue-50/80');
      const dirtyCount = $('#bulkEditBody tr.is-dirty').length;
      safeSetText(document.getElementById('bulkDirtyBadge'), `แก้ไขแล้ว ${dirtyCount} แถว`);
    });

  document.getElementById('bulkEditModal')?.classList.remove('hidden');
}

async function saveBulkEdit(btn) {
  const $ = window.jQuery;
  const updates = [];
  const targetRows =
    $('#bulkEditBody tr.is-dirty').length > 0
      ? $('#bulkEditBody tr.is-dirty')
      : $('#bulkEditBody tr');

  targetRows.each(function () {
    const tr = $(this);
    updates.push({
      std_id: String(tr.data('stdid')),
      academic_year: tr.find('.be-year').val(),
      prefix: tr.find('.be-prefix').val(),
      fname_th: tr.find('.be-fname').val(),
      lname_th: tr.find('.be-lname').val(),
      fname_en: String(tr.find('.be-fname-en').val() || '').toUpperCase(),
      lname_en: String(tr.find('.be-lname-en').val() || '').toUpperCase(),
      nickname: tr.find('.be-nick').val(),
      room: tr.find('.be-room').val(),
      id_card: tr.find('.be-idcard').val(),
      birthdate: tr.find('.be-birth').val(),
      blood_type: tr.find('.be-blood').val(),
      shirt_size: tr.find('.be-shirt').val(),
      phone: tr.find('.be-phone').val(),
      line_id: tr.find('.be-line').val(),
      social: tr.find('.be-social').val(),
      school_email: tr.find('.be-semail').val(),
      personal_email: tr.find('.be-pemail').val(),
      addr_no: tr.find('.be-addr').val(),
      district: tr.find('.be-dist').val(),
      amphoe: tr.find('.be-amphoe').val(),
      province: tr.find('.be-prov').val(),
      zipcode: tr.find('.be-zip').val(),
      med_condition: tr.find('.be-med').val(),
      food_limit: tr.find('.be-food').val(),
      parent_name: tr.find('.be-pname').val(),
      parent_phone: tr.find('.be-pphone').val(),
      status: tr.find('.be-status').val()
    });
  });

  setBtnLoading(btn, `กำลังบันทึก (${updates.length} แถว)...`);
  try {
    const res = await apiCall({ action: 'bulkUpdateByAdmin', data: updates });
    if (res && res.status === 'success') {
      document.getElementById('bulkEditModal')?.classList.add('hidden');
      window.Swal?.fire({
        icon: 'success',
        title: 'สำเร็จ!',
        text: `บันทึกข้อมูลจำนวน ${updates.length} รายการเรียบร้อยแล้ว`,
        timer: 1500,
        showConfirmButton: false
      });
      loadData(null, false);
    } else {
      window.Swal?.fire('ผิดพลาด', res?.message || 'ไม่สามารถบันทึกตารางได้', 'error');
    }
  } catch {
    window.Swal?.fire('ผิดพลาด', 'ไม่สามารถบันทึกตารางได้', 'error');
  } finally {
    resetBtnLoading(btn);
  }
}

// ==========================================================================
// ส่งออก Excel / CSV / พิมพ์ตาราง / พิมพ์ใบประวัติ A4
// ==========================================================================
function openExportModal() {
  const $ = window.jQuery;
  const years = [...new Set(allStudents.map((s) => s.academic_year))]
    .filter(Boolean)
    .sort()
    .reverse();

  let yHtml =
    '<label class="flex items-center p-2.5 bg-white rounded-xl cursor-pointer border border-zinc-200 hover:border-zinc-950 transition-colors mb-1"><input type="checkbox" id="chkAllYears" checked class="h-4 w-4 rounded"> <span class="ml-2.5 font-bold text-zinc-950 text-xs">เลือกทุกปีการศึกษา</span></label>';
  years.forEach((y) => {
    yHtml += `<label class="flex items-center p-2 hover:bg-white rounded-lg cursor-pointer transition-colors"><input type="checkbox" value="${escapeHTML(y)}" class="chk-yr h-4 w-4 rounded" checked> <span class="ml-2.5 text-xs text-zinc-700 font-semibold">ปีการศึกษา ${escapeHTML(y)}</span></label>`;
  });
  $('#exportYearCheckboxes').html(yHtml);

  document.getElementById('chkAllYears')?.addEventListener('change', function () {
    $('.chk-yr').prop('checked', this.checked);
  });

  const cHtml = EXPORTABLE_COLUMNS.map(
    (c) =>
      `<label class="flex items-center p-2 bg-white border border-gray-200 rounded-xl cursor-pointer hover:border-mst-purple transition-colors shadow-xs"><input type="checkbox" value="${escapeHTML(c.key)}" data-label="${escapeHTML(c.name)}" class="chk-col h-4 w-4 text-mst-purple rounded" checked> <span class="ml-2 text-xs font-bold text-gray-700 truncate">${escapeHTML(c.name)}</span></label>`
  ).join('');
  $('#exportColumnCheckboxes').html(cHtml);

  document.getElementById('exportModal')?.classList.remove('hidden');
}

function formatStudentForExport(s) {
  const fullAddr = `${s.addr_no || ''} ต.${s.district || ''} อ.${s.amphoe || ''} จ.${s.province || ''} ${s.zipcode || ''}`
    .replace(/\s+/g, ' ')
    .trim();
  return {
    ...s,
    full_name_th: `${s.prefix || ''}${s.fname_th || ''} ${s.lname_th || ''}`.trim(),
    full_name_en: `${s.fname_en || ''} ${s.lname_en || ''}`.trim(),
    birthdate: s.birthdate ? formatDisplayDate(s.birthdate) : '-',
    full_address: fullAddr === 'ต. อ. จ.' ? '-' : fullAddr
  };
}

function executeExport(format) {
  const $ = window.jQuery;
  const selectedYears = [];
  $('.chk-yr:checked').each(function () {
    selectedYears.push(String($(this).val()));
  });
  if (selectedYears.length === 0) {
    window.Swal?.fire('แจ้งเตือน', 'กรุณาเลือกปีการศึกษาอย่างน้อย 1 ปี', 'warning');
    return;
  }

  const targetData = allStudents.filter((s) =>
    selectedYears.includes(String(s.academic_year || ''))
  );
  if (targetData.length === 0) {
    window.Swal?.fire('แจ้งเตือน', 'ไม่พบข้อมูลในปีการศึกษาที่เลือก', 'warning');
    return;
  }

  if (format === 'print_profiles') {
    printStudentProfiles(targetData);
    document.getElementById('exportModal')?.classList.add('hidden');
    return;
  }

  const selectedCols = [];
  $('.chk-col:checked').each(function () {
    selectedCols.push({ key: $(this).val(), label: $(this).data('label') });
  });
  if (selectedCols.length === 0) {
    window.Swal?.fire('แจ้งเตือน', 'กรุณาเลือกคอลัมน์อย่างน้อย 1 คอลัมน์', 'warning');
    return;
  }

  const neutralizeFormula = (v) => {
    const str = String(v ?? '-');
    return /^[\t\r\n=+\-@]/.test(str.trimStart()) ? "'" + str : str;
  };
  const exportRows = targetData.map((s) => {
    const formatted = formatStudentForExport(s);
    const obj = {};
    selectedCols.forEach((col) => {
      obj[col.label] = neutralizeFormula(formatted[col.key] || '-');
    });
    return obj;
  });

  if (format === 'excel') {
    const ws = window.XLSX.utils.json_to_sheet(exportRows);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, 'MSTSC_Students');
    window.XLSX.writeFile(wb, `ข้อมูลสภานักเรียน_${selectedYears.join('_')}.xlsx`);
  } else if (format === 'csv') {
    const ws = window.XLSX.utils.json_to_sheet(exportRows);
    const csv = window.XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `ข้อมูลสภานักเรียน_${selectedYears.join('_')}.csv`;
    link.click();
  } else if (format === 'print') {
    printSummaryTable(
      exportRows,
      selectedCols.map((c) => c.label),
      selectedYears.join(', ')
    );
  }

  document.getElementById('exportModal')?.classList.add('hidden');
}

function printSummaryTable(rows, headers, yearStr) {
  const thead = headers.map((h) => `<th>${escapeHTML(h)}</th>`).join('');
  const tbody = rows
    .map(
      (r, i) =>
        `<tr><td style="text-align:center;">${i + 1}</td>${headers
          .map((h) => `<td>${escapeHTML(r[h] || '-')}</td>`)
          .join('')}</tr>`
    )
    .join('');

  const win = window.open('', '_blank');
  if (!win) return;
  win.document.write(`
    <html><head><title>พิมพ์ตารางรายชื่อสภานักเรียน</title>
    <link href="${window.location.origin}/fonts/fonts.css" rel="stylesheet">
    <style>
      body { font-family: 'Sarabun', sans-serif; padding: 20px; color: #111; }
      h2 { color: #6A1B9A; margin-bottom: 4px; }
      p { font-size: 13px; color: #555; margin-top: 0; margin-bottom: 15px; }
      table { width: 100%; border-collapse: collapse; font-size: 12px; }
      th, td { border: 1px solid #cbd5e1; padding: 7px 9px; text-align: left; }
      th { background-color: #f3e8ff; color: #4a0072; font-weight: 700; }
    </style></head><body>
    <h2>รายงานข้อมูลคณะกรรมการสภานักเรียน โรงเรียนเมืองสุราษฎร์ธานี</h2>
    <p>ประจำปีการศึกษา: ${escapeHTML(yearStr)} | จำนวนทั้งหมด ${rows.length} คน</p>
    <table><thead><tr><th style="width:40px;text-align:center;">#</th>${thead}</tr></thead><tbody>${tbody}</tbody></table>
    </body></html>
  `);
  win.document.close();
  win.onload = () => setTimeout(() => win.print(), 600);
}

function printProfile(stdId) {
  const s = allStudents.find((st) => st.std_id === String(stdId));
  if (s) printStudentProfiles([s]);
}

function printStudentProfiles(students) {
  const origin = window.location.origin;

  const formatIdCardFormal = (val) => {
    const d = String(val || '').replace(/\D/g, '');
    if (d.length === 13) {
      return `${d.slice(0, 1)}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d.slice(12)}`;
    }
    return String(val || '-').trim() || '-';
  };

  const formatPhoneFormal = (val) => {
    const d = formatPhone(val).replace(/\D/g, '');
    if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
    if (d.length === 9) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
    return formatPhone(val) || '-';
  };

  const formatFormalThaiDate = (dateStr) => {
    if (!dateStr) return '-';
    try {
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime())) return String(dateStr);
      return d.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
    } catch {
      return String(dateStr);
    }
  };

  const resolvePrintPhotoUrl = (rawUrl) => {
    const link = getDriveDirectLink(rawUrl);
    if (!link) return '';
    if (/^https?:\/\//i.test(link)) return link;
    if (link.startsWith('/')) return `${origin}${link}`;
    return '';
  };

  const cleanText = (val, fallback = '-') => {
    const s = String(val ?? '').trim();
    return s && s !== '-' ? s : fallback;
  };

  let html = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8">
  <title>แบบทะเบียนประวัติและใบรายงานตัวคณะกรรมการสภานักเรียน</title>
  <link href="${origin}/fonts/fonts.css" rel="stylesheet">
  <style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: 'Sarabun', sans-serif;
      color: #111827;
      font-size: 13.5px;
      line-height: 1.42;
      background: #ffffff;
    }
    .page {
      width: 210mm;
      height: 297mm;
      padding: 12mm 15mm 10mm 15mm;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      page-break-after: always;
      break-after: page;
      overflow: hidden;
      background: #ffffff;
    }
    .page:last-child {
      page-break-after: auto;
      break-after: auto;
    }

    /* แถบข้อมูลด้านบนสุด */
    .doc-top-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: #4b5563;
      margin-bottom: 6px;
    }
    .doc-code-badge {
      border: 1px solid #2e1065;
      background: #faf8ff;
      padding: 1.5px 10px;
      font-weight: 700;
      color: #2e1065;
      font-size: 11.5px;
      letter-spacing: 0.2px;
      width: 3.1cm;
      text-align: center;
    }

    /* ส่วนหัวเอกสารสมมาตร 3 คอลัมน์ (ซ้าย-ขวาเท่ากัน 3.1cm เพื่อให้หัวเรื่องอยู่กึ่งกลางหน้าเป๊ะ) */
    .doc-header {
      display: grid;
      grid-template-columns: 3.1cm 1fr 3.1cm;
      align-items: center;
      gap: 8px;
      padding-bottom: 10px;
    }
    .header-logo-wrap {
      display: flex;
      align-items: center;
      justify-content: flex-start;
    }
    .header-logo {
      width: 82px;
      height: 82px;
      object-fit: contain;
      display: block;
    }
    .header-center {
      text-align: center;
    }
    .header-title {
      font-size: 17.5px;
      font-weight: 700;
      color: #1e1b4b;
      margin: 0 0 2px 0;
      line-height: 1.32;
    }
    .header-school {
      font-size: 14px;
      font-weight: 600;
      color: #1f2937;
      margin: 0;
    }
    .header-area {
      font-size: 12px;
      color: #4b5563;
      margin: 1px 0 6px 0;
    }
    .header-year-pill {
      display: inline-block;
      border: 1px solid #4c1d95;
      padding: 1.5px 16px;
      font-size: 12.5px;
      font-weight: 700;
      color: #2e1065;
      background: #f5f3ff;
    }
    .photo-box {
      width: 3.1cm;
      height: 4cm;
      border: 1px solid #374151;
      padding: 2px;
      background: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
      overflow: hidden;
      justify-self: end;
    }
    .photo-box img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .photo-placeholder {
      font-size: 11px;
      color: #6b7280;
      line-height: 1.4;
      padding: 6px;
    }
    .double-rule {
      border-top: 2px solid #2e1065;
      border-bottom: 0.75px solid #9ca3af;
      height: 4px;
      margin-bottom: 11px;
    }

    /* หัวข้อส่วนและตารางฟอร์ม (กรอบนอกคม เส้นในนุ่ม อ่านสบายตาทั้งพิมพ์สีและขาว-ดำ) */
    .section-block {
      margin-bottom: 10px;
    }
    .section-bar {
      background: #f5f3ff;
      border: 1px solid #374151;
      border-left: 3.5px solid #4c1d95;
      border-bottom: none;
      padding: 4px 10px;
      font-size: 13px;
      font-weight: 700;
      color: #1e1b4b;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .section-bar-en {
      font-size: 10px;
      font-weight: 600;
      color: #6b7280;
      letter-spacing: 0.5px;
      text-transform: uppercase;
    }
    .form-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      border: 1px solid #374151;
    }
    .form-table td {
      border: 0.75px solid #cbd5e1;
      padding: 5px 9px;
      vertical-align: middle;
      word-break: break-word;
    }
    .cell-label {
      display: block;
      font-size: 10.5px;
      font-weight: 600;
      color: #64748b;
      line-height: 1.2;
      margin-bottom: 1.5px;
    }
    .cell-value {
      display: block;
      font-size: 13.5px;
      font-weight: 700;
      color: #111827;
      line-height: 1.35;
    }
    .cell-value.alert {
      color: #b91c1c;
    }
    .cell-value.normal-weight {
      font-weight: 600;
    }
    .cell-value.muted {
      font-weight: 500;
      color: #6b7280;
    }

    /* ส่วนที่ 4: คำรับรองและลงนามแบบฟอร์มราชการแท้ */
    .declaration-box {
      border: 1px solid #374151;
      padding: 10px 14px 14px 14px;
    }
    .declaration-text {
      margin: 0;
      font-size: 12.5px;
      text-indent: 30px;
      text-align: left;
      color: #1f2937;
      line-height: 1.58;
    }
    .sig-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin-top: 26px;
      text-align: center;
    }
    .sig-col {
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .sig-line-row {
      font-size: 12.5px;
      color: #111827;
      margin-bottom: 5px;
      white-space: nowrap;
    }
    .sig-dots {
      display: inline-block;
      width: 48mm;
      border-bottom: 1px dotted #374151;
      margin: 0 3px;
      vertical-align: 2px;
    }
    .sig-name {
      font-weight: 700;
      font-size: 13px;
      color: #111827;
      margin: 0 0 2px 0;
    }
    .sig-role {
      font-size: 12px;
      font-weight: 600;
      color: #374151;
      margin: 0 0 3px 0;
    }
    .sig-date {
      font-size: 11.5px;
      color: #4b5563;
      margin: 0;
    }

    /* ส่วนสำหรับเจ้าหน้าที่ + ฟุตเตอร์ล่างสุด */
    .bottom-wrap {
      margin-top: auto;
    }
    .official-box {
      border: 1px dashed #64748b;
      background: #fafafa;
      padding: 8px 12px;
      font-size: 11.5px;
      color: #1f2937;
    }
    .official-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .chk-box {
      display: inline-block;
      width: 11px;
      height: 11px;
      border: 1px solid #374151;
      vertical-align: -1.5px;
      margin-right: 4px;
      background: #ffffff;
    }
    .official-sign-row {
      margin-top: 9px;
      padding-top: 7px;
      border-top: 1px dotted #cbd5e1;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11.5px;
      color: #374151;
    }
    .page-footer {
      margin-top: 6px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 10px;
      color: #6b7280;
    }
  </style>
</head>
<body>`;

  students.forEach((r) => {
    const fullNameTh = `${r.prefix || ''}${r.fname_th || ''} ${r.lname_th || ''}`.replace(/\s+/g, ' ').trim() || '-';
    const fullNameEn = `${r.fname_en || ''} ${r.lname_en || ''}`.replace(/\s+/g, ' ').trim().toUpperCase() || '-';
    const addrParts = [
      r.addr_no ? String(r.addr_no).trim() : '',
      r.district ? `ต.${String(r.district).trim()}` : '',
      r.amphoe ? `อ.${String(r.amphoe).trim()}` : '',
      r.province ? `จ.${String(r.province).trim()}` : '',
      r.zipcode ? String(r.zipcode).trim() : ''
    ].filter(Boolean);
    const fullAddr = addrParts.length > 0 ? addrParts.join(' ') : '-';
    const bDateStr = formatFormalThaiDate(r.birthdate);
    const safePicUrl = resolvePrintPhotoUrl(r.document_url);
    const imgHTML = safePicUrl
      ? `<img src="${escapeHTML(safePicUrl)}" alt="รูปถ่ายผู้รายงานตัว" />`
      : '<div class="photo-placeholder">ติดรูปถ่าย<br>ขนาด 1.5 นิ้ว<br>(ชุดนักเรียน)</div>';

    const medText = cleanText(r.med_condition, 'ไม่มี');
    const foodText = cleanText(r.food_limit, 'ไม่มี');
    const personalEmail = cleanText(r.personal_email, 'ไม่ระบุ');
    const hasMedAlert = medText !== 'ไม่มี';
    const hasFoodAlert = foodText !== 'ไม่มี';

    html += `
      <div class="page">
        <div>
          <div class="doc-top-meta">
            <span>งานสภานักเรียน กลุ่มบริหารกิจการนักเรียน โรงเรียนเมืองสุราษฎร์ธานี</span>
            <span class="doc-code-badge">รหัสประจำตัว ${escapeHTML(r.std_id || '-')}</span>
          </div>

          <div class="doc-header">
            <div class="header-logo-wrap">
              <img class="header-logo" src="${origin}/logo-bw.webp" alt="ตราคณะกรรมการสภานักเรียน">
            </div>
            <div class="header-center">
              <h1 class="header-title">แบบทะเบียนประวัติและใบรายงานตัว<br>คณะกรรมการสภานักเรียน</h1>
              <p class="header-school">โรงเรียนเมืองสุราษฎร์ธานี</p>
              <p class="header-area">สำนักงานเขตพื้นที่การศึกษามัธยมศึกษาสุราษฎร์ธานี ชุมพร</p>
              <span class="header-year-pill">ประจำปีการศึกษา ${escapeHTML(r.academic_year || '-')}</span>
            </div>
            <div class="photo-box">${imgHTML}</div>
          </div>

          <div class="double-rule"></div>

          <!-- ส่วนที่ 1 -->
          <div class="section-block">
            <div class="section-bar">
              <span>ส่วนที่ 1 ข้อมูลส่วนตัวและประวัติการศึกษา</span>
              <span class="section-bar-en">Personal &amp; Academic Profile</span>
            </div>
            <table class="form-table">
              <tr>
                <td style="width: 34%;">
                  <span class="cell-label">รหัสประจำตัวนักเรียน</span>
                  <span class="cell-value">${escapeHTML(r.std_id || '-')}</span>
                </td>
                <td style="width: 33%;">
                  <span class="cell-label">ห้องเรียน</span>
                  <span class="cell-value">ห้อง ${escapeHTML(r.room || '-')}</span>
                </td>
                <td style="width: 33%;">
                  <span class="cell-label">สถานะการรายงานตัว</span>
                  <span class="cell-value">${escapeHTML(r.status || 'รายงานตัวแล้ว')}</span>
                </td>
              </tr>
              <tr>
                <td colspan="2">
                  <span class="cell-label">ชื่อ–นามสกุล (ภาษาไทย)</span>
                  <span class="cell-value">${escapeHTML(fullNameTh)}</span>
                </td>
                <td>
                  <span class="cell-label">ชื่อเล่น</span>
                  <span class="cell-value">${escapeHTML(cleanText(r.nickname))}</span>
                </td>
              </tr>
              <tr>
                <td colspan="2">
                  <span class="cell-label">ชื่อ–นามสกุล (ภาษาอังกฤษ)</span>
                  <span class="cell-value">${escapeHTML(fullNameEn)}</span>
                </td>
                <td>
                  <span class="cell-label">วัน/เดือน/ปีเกิด</span>
                  <span class="cell-value">${escapeHTML(bDateStr)}</span>
                </td>
              </tr>
              <tr>
                <td>
                  <span class="cell-label">เลขประจำตัวประชาชน</span>
                  <span class="cell-value">${escapeHTML(formatIdCardFormal(r.id_card))}</span>
                </td>
                <td>
                  <span class="cell-label">หมู่โลหิต</span>
                  <span class="cell-value">${escapeHTML(cleanText(r.blood_type))}</span>
                </td>
                <td>
                  <span class="cell-label">ขนาดเสื้อ (ไซส์)</span>
                  <span class="cell-value">${escapeHTML(cleanText(r.shirt_size))}</span>
                </td>
              </tr>
            </table>
          </div>

          <!-- ส่วนที่ 2 -->
          <div class="section-block">
            <div class="section-bar">
              <span>ส่วนที่ 2 ข้อมูลการติดต่อและที่อยู่ปัจจุบัน</span>
              <span class="section-bar-en">Contact &amp; Address</span>
            </div>
            <table class="form-table">
              <tr>
                <td style="width: 34%;">
                  <span class="cell-label">เบอร์โทรศัพท์มือถือ</span>
                  <span class="cell-value">${escapeHTML(formatPhoneFormal(r.phone))}</span>
                </td>
                <td style="width: 33%;">
                  <span class="cell-label">LINE ID</span>
                  <span class="cell-value normal-weight">${escapeHTML(cleanText(r.line_id))}</span>
                </td>
                <td style="width: 33%;">
                  <span class="cell-label">Instagram / โซเชียลมีเดีย</span>
                  <span class="cell-value normal-weight">${escapeHTML(cleanText(r.social))}</span>
                </td>
              </tr>
              <tr>
                <td style="width: 50%;" colspan="1">
                  <span class="cell-label">อีเมลโรงเรียน (@mst.ac.th)</span>
                  <span class="cell-value normal-weight">${escapeHTML(cleanText(r.school_email))}</span>
                </td>
                <td colspan="2">
                  <span class="cell-label">อีเมลส่วนตัว</span>
                  <span class="cell-value ${personalEmail === 'ไม่ระบุ' ? 'muted' : 'normal-weight'}">${escapeHTML(personalEmail)}</span>
                </td>
              </tr>
              <tr>
                <td colspan="3">
                  <span class="cell-label">ที่อยู่ปัจจุบันที่สามารถติดต่อได้</span>
                  <span class="cell-value normal-weight">${escapeHTML(fullAddr)}</span>
                </td>
              </tr>
            </table>
          </div>

          <!-- ส่วนที่ 3 -->
          <div class="section-block">
            <div class="section-bar">
              <span>ส่วนที่ 3 ข้อมูลผู้ปกครองและข้อมูลสุขภาพฉุกเฉิน</span>
              <span class="section-bar-en">Guardian &amp; Medical Info</span>
            </div>
            <table class="form-table">
              <tr>
                <td colspan="2" style="width: 67%;">
                  <span class="cell-label">ชื่อ–นามสกุล ผู้ปกครอง</span>
                  <span class="cell-value">${escapeHTML(cleanText(r.parent_name))}</span>
                </td>
                <td style="width: 33%;">
                  <span class="cell-label">เบอร์โทรศัพท์ผู้ปกครอง (ฉุกเฉิน)</span>
                  <span class="cell-value">${escapeHTML(formatPhoneFormal(r.parent_phone))}</span>
                </td>
              </tr>
              <tr>
                <td colspan="2">
                  <span class="cell-label">โรคประจำตัว</span>
                  <span class="cell-value ${hasMedAlert ? 'alert' : 'muted'}">${escapeHTML(medText)}</span>
                </td>
                <td>
                  <span class="cell-label">อาหารที่แพ้ / ข้อจำกัดด้านอาหาร</span>
                  <span class="cell-value ${hasFoodAlert ? 'alert' : 'muted'}">${escapeHTML(foodText)}</span>
                </td>
              </tr>
            </table>
          </div>

          <!-- ส่วนที่ 4 -->
          <div class="section-block" style="margin-bottom: 0;">
            <div class="section-bar">
              <span>ส่วนที่ 4 คำรับรองการรายงานตัว</span>
              <span class="section-bar-en">Declaration &amp; Signature</span>
            </div>
            <div class="declaration-box">
              <p class="declaration-text">
                ข้าพเจ้าขอรับรองว่าข้อมูลข้างต้นเป็นความจริงทุกประการ และยินดีปฏิบัติหน้าที่ในฐานะคณะกรรมการสภานักเรียนโรงเรียนเมืองสุราษฎร์ธานีด้วยความซื่อสัตย์สุจริต เสียสละ มีวินัย และปฏิบัติตามระเบียบของโรงเรียนอย่างเคร่งครัด รวมถึงยินยอมให้คณะกรรมการสภานักเรียนใช้ข้อมูลข้างต้นเพื่อการบริหารจัดการและติดต่อประสานงานภายในสถานศึกษา
              </p>
              <div class="sig-grid">
                <div class="sig-col">
                  <div class="sig-line-row">ลงชื่อ<span class="sig-dots"></span></div>
                  <p class="sig-name">( ${escapeHTML(cleanText(r.parent_name, '............................................'))} )</p>
                  <p class="sig-role">ผู้ปกครองรับทราบ</p>
                  <p class="sig-date">วันที่ .......... / .......................... / ..................</p>
                </div>
                <div class="sig-col">
                  <div class="sig-line-row">ลงชื่อ<span class="sig-dots"></span></div>
                  <p class="sig-name">( ${escapeHTML(fullNameTh)} )</p>
                  <p class="sig-role">ผู้รายงานตัว</p>
                  <p class="sig-date">วันที่ .......... / .......................... / ..................</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ส่วนท้ายสำหรับเจ้าหน้าที่ -->
        <div class="bottom-wrap">
          <div class="official-box">
            <div class="official-row">
              <strong>สำหรับเจ้าหน้าที่ตรวจสอบเอกสาร:</strong>
              <span><span class="chk-box"></span>รูปถ่ายชุดนักเรียนถูกต้อง</span>
              <span><span class="chk-box"></span>ข้อมูลส่วนตัวครบถ้วน</span>
              <span><span class="chk-box"></span>บันทึกทะเบียนเรียบร้อย</span>
            </div>
            <div class="official-sign-row">
              <span>ลงชื่อผู้รับรายงานตัว ........................................ (........................................)</span>
              <span>วันที่ ...... / ................ / ............</span>
            </div>
          </div>
          <div class="page-footer">
            <span>ระบบทะเบียนประวัติอิเล็กทรอนิกส์ สภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี (MSTSC Regis)</span>
            <span>หน้า 1 / 1</span>
          </div>
        </div>
      </div>
    `;
  });

  html += '</body></html>';
  const printWin = window.open('', '_blank');
  if (!printWin) return;
  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();

  const triggerPrint = async () => {
    try {
      if (printWin.document?.fonts?.ready) {
        await printWin.document.fonts.ready;
      }
      const imgs = Array.from(printWin.document?.images || []);
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((resolve) => {
                img.addEventListener('load', resolve, { once: true });
                img.addEventListener('error', resolve, { once: true });
                setTimeout(resolve, 2000);
              })
        )
      );
    } catch {
      // ignore wait error
    }
    printWin.focus();
    printWin.print();
  };

  if (printWin.document.readyState === 'complete') {
    setTimeout(triggerPrint, 250);
  } else {
    printWin.addEventListener('load', () => setTimeout(triggerPrint, 250), { once: true });
  }
}

// ==========================================================================
// ตั้งค่าเวลาเปิด-ปิด, Smart Import และลบข้อมูล
// ==========================================================================
function clearSystemTime() {
  const openEl = document.getElementById('sys_open_time');
  const closeEl = document.getElementById('sys_close_time');
  if (openEl) openEl.value = '';
  if (closeEl) closeEl.value = '';
}

async function saveSettings(btn) {
  const payload = {
    open_time: document.getElementById('sys_open_time')?.value || '',
    close_time: document.getElementById('sys_close_time')?.value || ''
  };
  setBtnLoading(btn, 'กำลังบันทึก...');
  try {
    const res = await apiCall({ action: 'updateSettings', data: payload });
    if (res && res.status === 'success') {
      updateLiveStatusBadge(payload);
      window.Swal?.fire({
        icon: 'success',
        title: 'บันทึกสำเร็จ!',
        text: 'อัปเดตเวลาเปิด-ปิดระบบเรียบร้อยแล้ว',
        timer: 1500,
        showConfirmButton: false
      });
    } else {
      window.Swal?.fire('ผิดพลาด', res?.message || 'ไม่สามารถบันทึกการตั้งค่าได้', 'error');
    }
  } catch {
    window.Swal?.fire('ผิดพลาด', 'ไม่สามารถบันทึกการตั้งค่าได้', 'error');
  } finally {
    resetBtnLoading(btn);
  }
}

async function processSmartImport(btn) {
  const textEl = document.getElementById('importTextarea');
  const yearEl = document.getElementById('importYear');
  const text = textEl?.value.trim() || '';
  const year = yearEl?.value || '';
  if (!text || !year) {
    window.Swal?.fire('ข้อมูลไม่ครบ', 'กรุณาระบุปีการศึกษาและวางรายชื่อนักเรียน', 'warning');
    return;
  }

  const lines = text.split('\n');
  const parsedData = [];
  let errCount = 0;
  const regex = /^(\d{5})\s*(นาย|นางสาว|น\.ส\.|ด\.ช\.|ด\.ญ\.)?\s*([^\s]+)\s+(.+)$/;

  lines.forEach((l) => {
    const m = l.trim().match(regex);
    if (m) {
      parsedData.push({
        std_id: m[1],
        prefix: m[2] === 'น.ส.' ? 'นางสาว' : m[2] || '',
        fname_th: m[3],
        lname_th: m[4],
        academic_year: year
      });
    } else if (l.trim() !== '') {
      errCount++;
    }
  });

  if (parsedData.length === 0) {
    window.Swal?.fire(
      'ผิดพลาด',
      'ไม่พบรูปแบบรายชื่อที่ถูกต้อง (ต้องขึ้นต้นด้วยรหัส 5 หลัก)',
      'error'
    );
    return;
  }

  setBtnLoading(btn, 'กำลังนำเข้า...');
  try {
    const res = await apiCall({ action: 'importData', data: parsedData });
    if (res && res.status === 'success') {
      document.getElementById('importModal')?.classList.add('hidden');
      if (textEl) textEl.value = '';
      window.Swal?.fire(
        'สำเร็จ!',
        `${res.message} ${errCount > 0 ? `(ข้ามรูปแบบไม่ถูกต้อง ${errCount} บรรทัด)` : ''}`,
        'success'
      );
      loadData(null, false);
    } else {
      window.Swal?.fire('ผิดพลาด', res?.message || 'นำเข้าไม่สำเร็จ', 'error');
    }
  } catch {
    window.Swal?.fire('ผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  } finally {
    resetBtnLoading(btn);
  }
}

function deleteStudent(stdId, name) {
  const myEmail = String(
    sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_EMAIL) || ''
  )
    .trim()
    .toLowerCase();
  const myPrefix = myEmail.split('@')[0];
  const myStdId = /^\d{5,7}$/.test(myPrefix) ? myPrefix.slice(-5) : '';

  if (myStdId && String(stdId).trim() === myStdId) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ไม่สามารถลบบัญชีตนเองได้',
      text: 'คุณไม่สามารถลบข้อมูลของตนเองออกจากฐานข้อมูลสภานักเรียนได้',
      confirmButtonColor: '#6A1B9A'
    });
    return;
  }

  window.Swal?.fire({
    title: 'ยืนยันการลบรายชื่อ?',
    html: `ต้องการลบข้อมูลของ <b>"${escapeHTML(name)}" (${escapeHTML(stdId)})</b> ออกจากฐานข้อมูลอย่างถาวรหรือไม่?`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#6b7280',
    confirmButtonText: 'ใช่, ลบถาวร',
    cancelButtonText: 'ยกเลิก',
    customClass: { confirmButton: 'rounded-xl font-bold', cancelButton: 'rounded-xl font-bold' }
  }).then(async (r) => {
    if (r.isConfirmed) {
      showInlineLoader('กำลังลบรายชื่อ...');
      try {
        const res = await apiCall({ action: 'deleteStudent', std_id: stdId });
        if (res && res.status === 'success') {
          allStudents = allStudents.filter((s) => s.std_id !== String(stdId));
          updateDashboardStats();
          renderTable();
          window.Swal?.fire({
            toast: true,
            position: 'top-end',
            icon: 'success',
            title: 'ลบข้อมูลเรียบร้อยแล้ว',
            showConfirmButton: false,
            timer: 1400
          });
        }
      } catch {
        window.Swal?.fire('ผิดพลาด', 'ไม่สามารถลบข้อมูลได้', 'error');
      } finally {
        hideInlineLoader();
      }
    }
  });
}

async function deleteByYearPrompt() {
  const { value: y } = await window.Swal.fire({
    title: 'ล้างข้อมูลรายปีการศึกษา',
    input: 'number',
    inputPlaceholder: 'ระบุปี พ.ศ. เช่น 2567',
    showCancelButton: true,
    confirmButtonText: 'ถัดไป',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#6A1B9A'
  });
  if (y) {
    const conf = await window.Swal.fire({
      title: `ยืนยันการล้างข้อมูลปี ${escapeHTML(y)}?`,
      html: `ข้อมูลของสภานักเรียนปีการศึกษา <b>${escapeHTML(y)}</b> ทั้งหมดจะถูกลบถาวร<br><span class="text-red-500 text-xs font-bold">กรุณาตรวจสอบว่าได้ Export Excel เก็บไว้แล้ว</span>`,
      icon: 'error',
      showCancelButton: true,
      confirmButtonText: 'ยืนยันลบถาวร',
      cancelButtonText: 'ยกเลิก',
      confirmButtonColor: '#dc2626'
    });
    if (conf.isConfirmed) {
      showInlineLoader(`กำลังล้างข้อมูลปีการศึกษา ${y}...`);
      try {
        const res = await apiCall({ action: 'deleteByYear', year: y });
        if (res && res.status === 'success') {
          window.Swal?.fire('สำเร็จ', `ล้างข้อมูลปีการศึกษา ${y} เรียบร้อยแล้ว`, 'success');
          loadData(null, false);
        }
      } catch {
        window.Swal?.fire('ผิดพลาด', 'ไม่สามารถลบข้อมูลได้', 'error');
      } finally {
        hideInlineLoader();
      }
    }
  }
}

function showHelp() {
  window.Swal?.fire({
    title:
      '<strong class="text-purple-800 text-xl"><i class="fa-solid fa-book-open mr-1"></i> คู่มือผู้ดูแลระบบรายงานตัว (REGIS)</strong>',
    html: `
      <div class="text-left text-sm space-y-3.5 text-gray-700 mt-3 max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
        <div class="bg-purple-50 p-4 rounded-xl border border-purple-200">
          <h4 class="font-bold text-purple-800 mb-1.5"><i class="fa-solid fa-1 mr-1"></i> การนำเข้ารายชื่อผู้ผ่านการคัดเลือก</h4>
          <p class="text-xs leading-relaxed">สามารถกดปุ่ม <b>"ส่งเข้าระบบรายงานตัว"</b> จากหน้าแอดมินรับสมัคร (Admission) เพื่อซิงค์รายชื่อมาที่นี่โดยตรง หรือกดปุ่ม <b>"นำเข้ารายชื่อ"</b> เพื่อวางข้อความรหัส 5 หลักตามด้วยชื่อ-สกุล</p>
        </div>
        <div class="bg-blue-50 p-4 rounded-xl border border-blue-200">
          <h4 class="font-bold text-blue-800 mb-1.5"><i class="fa-solid fa-2 mr-1"></i> การตรวจสอบและแก้ไขประวัติ</h4>
          <p class="text-xs leading-relaxed">สามารถเปลี่ยนสถานะ <b>รายงานตัวสำเร็จ / รอดำเนินการ</b> จาก Dropdown ในตารางได้ทันที หรือกดปุ่มดินสอเพื่อแก้รายบุคคล และกดปุ่ม <b>"แก้ไขแบบตาราง"</b> เพื่อแก้พร้อมกันหลายคนด้วยความเร็วสูง</p>
        </div>
        <div class="bg-emerald-50 p-4 rounded-xl border border-emerald-200">
          <h4 class="font-bold text-emerald-800 mb-1.5"><i class="fa-solid fa-3 mr-1"></i> การส่งออก Excel และพิมพ์ใบประวัติ A4</h4>
          <p class="text-xs leading-relaxed">กดปุ่ม <b>"ส่งออก / พิมพ์ประวัติ"</b> บนแถบด้านบน สามารถเลือกปีการศึกษาและคอลัมน์ที่ต้องการส่งออกเป็นไฟล์ Excel (.xlsx), CSV หรือพิมพ์ใบประวัติรายบุคคลพร้อมรูปถ่าย 1.5x2 นิ้วได้ทันที</p>
        </div>
      </div>
    `,
    confirmButtonText: 'เข้าใจแล้ว',
    confirmButtonColor: '#6A1B9A',
    width: '600px',
    customClass: { confirmButton: 'rounded-xl font-bold' }
  });
}

// ==========================================================================
// DOMContentLoaded & Event Delegation
// ==========================================================================
document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();

  updateNavTime();
  setInterval(updateNavTime, 1000);

  const $ = window.jQuery;
  const today = new Date();
  let sysYear = today.getFullYear() + 543;
  if (today.getMonth() < 4 || (today.getMonth() === 4 && today.getDate() < 15)) {
    sysYear -= 1;
  }
  const importYearEl = document.getElementById('importYear');
  if (importYearEl) importYearEl.value = String(sysYear);

  const setupThailandModalAddress = () => {
    if ($ && typeof $.Thailand === 'function') {
      $.Thailand({
        $district: $('#e_district'),
        $amphoe: $('#e_amphoe'),
        $province: $('#e_province'),
        $zipcode: $('#e_zipcode')
      });
    }
  };
  if ($ && typeof $.Thailand === 'function') {
    setupThailandModalAddress();
  } else {
    window.addEventListener('load', setupThailandModalAddress);
  }

  // ผูกปุ่มบน Navbar
  document.getElementById('btnShowHelp')?.addEventListener('click', showHelp);
  document.getElementById('btnOpenImportModal')?.addEventListener('click', () => {
    document.getElementById('importModal')?.classList.remove('hidden');
  });
  document.getElementById('btnOpenImportModal2')?.addEventListener('click', () => {
    document.getElementById('importModal')?.classList.remove('hidden');
  });
  document.getElementById('btnOpenBulkEditModal')?.addEventListener('click', openBulkEditModal);
  document.getElementById('btnOpenExportModal')?.addEventListener('click', openExportModal);
  document.getElementById('btnRefreshData')?.addEventListener('click', function () {
    loadData(this, true);
  });
  document.getElementById('btnLogoutAdmin')?.addEventListener('click', logoutAdmin);

  // ผูกปุ่มสลับ Tab
  document.getElementById('tabBtnData')?.addEventListener('click', () => switchAdminTab('data'));
  document.getElementById('tabBtnSettings')?.addEventListener('click', () => switchAdminTab('settings'));

  // ผูกปุ่มกรองด่วนและตัวกรองตาราง
  document.getElementById('btnResetAllFilters')?.addEventListener('click', resetAllFilters);
  document.getElementById('statCardsContainer')?.addEventListener('click', (e) => {
    const filterCard = e.target.closest('[data-quick-filter]');
    if (filterCard) {
      quickFilterStatus(filterCard.dataset.quickFilter);
      return;
    }
    const tabCard = e.target.closest('[data-switch-tab]');
    if (tabCard) {
      switchAdminTab(tabCard.dataset.switchTab);
    }
  });

  document.getElementById('filterYear')?.addEventListener('change', () => {
    updateDashboardStats();
    renderTable();
  });
  document.getElementById('filterRoom')?.addEventListener('change', renderTable);
  document.getElementById('filterStatus')?.addEventListener('change', renderTable);
  document.getElementById('searchInput')?.addEventListener('input', renderTable);

  // Event Delegation สำหรับเรียงลำดับหัวตาราง
  document.getElementById('regisTableHeader')?.addEventListener('click', (e) => {
    const sortTh = e.target.closest('[data-sort-col]');
    if (sortTh) {
      handleSort(sortTh.dataset.sortCol);
    }
  });

  // Event Delegation สำหรับจัดการปุ่มในตาราง
  const tableBody = document.getElementById('adminTableBody');
  tableBody?.addEventListener('change', (e) => {
    const selectEl = e.target.closest('select[data-action="quick-status"]');
    if (selectEl) {
      quickUpdateStatus(selectEl.dataset.stdId, selectEl.value, selectEl);
    }
  });

  tableBody?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('button[data-action="edit-student"]');
    if (editBtn) {
      openEditModal(editBtn.dataset.stdId);
      return;
    }
    const printBtn = e.target.closest('button[data-action="print-profile"]');
    if (printBtn) {
      printProfile(printBtn.dataset.stdId);
      return;
    }
    const delBtn = e.target.closest('button[data-action="delete-student"]');
    if (delBtn) {
      deleteStudent(delBtn.dataset.stdId, delBtn.dataset.name);
    }
  });

  // ผูกปุ่มในหน้า Settings
  document.getElementById('btnClearSystemTime')?.addEventListener('click', clearSystemTime);
  document.getElementById('btnSaveTimeSettings')?.addEventListener('click', function () {
    saveSettings(this);
  });
  document.getElementById('btnDeleteByYear')?.addEventListener('click', deleteByYearPrompt);

  // ผูกปุ่มใน Modal 1 (แก้ไขรายบุคคล)
  document.getElementById('btnCloseEditModalTop')?.addEventListener('click', () => {
    document.getElementById('editModal')?.classList.add('hidden');
  });
  document.getElementById('btnCloseEditModalBottom')?.addEventListener('click', () => {
    document.getElementById('editModal')?.classList.add('hidden');
  });
  document.getElementById('fullEditForm')?.addEventListener('submit', saveFullEdit);
  document.getElementById('btnSaveFullEdit')?.addEventListener('click', () => {
    document.getElementById('fullEditForm')?.requestSubmit();
  });

  // ผูกปุ่มใน Modal 2 (แก้ไขแบบตาราง Bulk Edit)
  document.getElementById('btnCloseBulkModalTop')?.addEventListener('click', () => {
    document.getElementById('bulkEditModal')?.classList.add('hidden');
  });
  document.getElementById('btnCloseBulkModalBottom')?.addEventListener('click', () => {
    document.getElementById('bulkEditModal')?.classList.add('hidden');
  });
  document.getElementById('btnSaveBulk')?.addEventListener('click', function () {
    saveBulkEdit(this);
  });

  // ผูกปุ่มใน Modal 3 (Export)
  document.getElementById('btnCloseExportModal')?.addEventListener('click', () => {
    document.getElementById('exportModal')?.classList.add('hidden');
  });
  document.getElementById('chkAllCols')?.addEventListener('change', function () {
    if ($) $('.chk-col').prop('checked', this.checked);
  });
  document.getElementById('exportFormatButtons')?.addEventListener('click', (e) => {
    const fmtBtn = e.target.closest('button[data-export-format]');
    if (fmtBtn) {
      executeExport(fmtBtn.dataset.exportFormat);
    }
  });

  // ผูกปุ่มใน Modal 4 (Smart Import)
  document.getElementById('btnCloseImportModalTop')?.addEventListener('click', () => {
    document.getElementById('importModal')?.classList.add('hidden');
  });
  document.getElementById('btnCloseImportModalBottom')?.addEventListener('click', () => {
    document.getElementById('importModal')?.classList.add('hidden');
  });
  document.getElementById('btnProcessSmartImport')?.addEventListener('click', function () {
    processSmartImport(this);
  });

  // ซิงค์เซสชันจาก Admin SSO กลางอัตโนมัติ
  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_EMAIL, ssoSession.email);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN, ssoSession.idToken);
  }

  // ตรวจสอบ Session แอดมิน
  const savedEmail = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_EMAIL);
  const savedToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN);

  if (savedEmail && savedToken && !isJwtExpired(savedToken)) {
    const loginView = document.getElementById('adminLoginView');
    const dashView = document.getElementById('adminDashboardView');
    if (loginView) loginView.style.display = 'none';
    if (dashView) {
      dashView.classList.remove('hidden');
      dashView.style.display = 'block';
    }
    safeSetText(document.getElementById('adminEmailShow'), savedEmail);
    switchAdminTab('data');
    loadData(null, false);
  } else {
    const hadToken = Boolean(savedToken);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_EMAIL);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_TOKEN);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ADMIN_CACHE);
    if (hadToken) {
      window.Swal?.fire({
        icon: 'info',
        title: 'เซสชันหมดอายุ',
        text: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
        confirmButtonColor: '#6A1B9A'
      });
    }
  }
});