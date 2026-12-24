/**
 * @file system-core-students.main.js
 * @description Entry Point สำหรับศูนย์จัดการฐานข้อมูลบุคคลกลาง (/system/core/admin_students.html)
 * รองรับ 3 แท็บ: นักเรียนปัจจุบัน (Students_All), ครู/บุคลากร (Staff), ศิษย์เก่า & บัญชีที่ผูก LINE (LIFF_Users)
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

const ADMIN_TOKEN_KEY = ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN;
const ADMIN_INFO_KEY = ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_INFO;

const STAFF_DEPT_OPTIONS = [
  'บุคลากร',
  'กลุ่มสาระวิทยาศาสตร์และเทคโนโลยี',
  'กลุ่มสาระคณิตศาสตร์',
  'กลุ่มสาระภาษาต่างประเทศ',
  'กลุ่มสาระภาษาไทย',
  'กลุ่มสาระสังคมศึกษาฯ',
  'กลุ่มสาระศิลปะ',
  'กลุ่มสาระการงานอาชีพ',
  'กลุ่มสาระสุขศึกษาและพลศึกษา',
  'งานแนะแนว',
  'ครูอัตราจ้าง',
  'เจ้าหน้าที่ประจำสำนักงาน',
  'ลูกจ้างประจำ/ลูกจ้างชั่วคราว',
  'อื่นๆ'
];

const PLAN_OPTIONS = [
  'ห้องเรียนทั่วไป',
  'ภาษาไทย - สังคมศึกษา',
  'ศิลป์ภาษาจีน',
  'คณิตศาสตร์ - ภาษาอังกฤษ',
  'วิทยาศาสตร์ - คณิตศาสตร์',
  'ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ - ภาษาอังกฤษ (S.M.E.)',
  'ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ - เทคโนโลยี (S.M.T.)',
  'ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ (S.M.)'
];

let allStudentsCache = [];
let allStaffCache = [];
let allConnectedCache = [];
let activeCoreTab = 'students';

function parseSchoolExcelWorkbook(workbook) {
  const sheetNames = workbook?.SheetNames || [];
  const sheetMetaList = workbook?.Workbook?.Sheets || [];
  const extractedStudents = [];

  sheetNames.forEach((rawName, idx) => {
    const meta = sheetMetaList[idx] || {};
    if (meta.Hidden && Number(meta.Hidden) !== 0) return;

    const cleanSheetName = String(rawName || '').trim().toLowerCase();
    if (!/^m\.[1-6]$/.test(cleanSheetName)) return;

    const gradeNum = cleanSheetName.split('.')[1];
    const defaultLevel = `ม.${gradeNum}`;
    const worksheet = workbook.Sheets[rawName];
    const rows = window.XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });

    let currentRoom = '1';
    let currentPlan = 'ห้องเรียนทั่วไป';

    rows.forEach((row) => {
      if (!Array.isArray(row)) return;
      const joinedRow = row.map((c) => String(c || '').trim()).filter(Boolean).join(' ');

      const roomHeaderMatch = joinedRow.match(/ห้อง\s*ม\.[1-6]\s*\/\s*(\d+)/);
      if (roomHeaderMatch) {
        currentRoom = roomHeaderMatch[1];
        currentPlan = 'ห้องเรียนทั่วไป';
        for (let c = 2; c < row.length; c++) {
          const cellText = String(row[c] || '').trim();
          if (!cellText) continue;
          if (cellText.includes('แผนการเรียน')) {
            currentPlan = cellText.replace(/^แผนการเรียน\s*/, '').trim() || 'ห้องเรียนทั่วไป';
            break;
          } else if (cellText.includes('ห้องเรียนพิเศษ')) {
            currentPlan =
              cellText.replace(/^ห้องเรียนพิเศษ\s*:\s*/, 'ห้องเรียนพิเศษ ').replace(/\s+/g, ' ').trim() ||
              'ห้องเรียนทั่วไป';
            break;
          }
        }
        return;
      }

      for (let c = 2; c <= 4; c++) {
        const cellText = String(row[c] || '').trim();
        if (cellText.startsWith('แผนการเรียน')) {
          currentPlan = cellText.replace(/^แผนการเรียน\s*/, '').trim() || 'ห้องเรียนทั่วไป';
        } else if (cellText.startsWith('ห้องเรียนพิเศษ')) {
          currentPlan =
            cellText.replace(/^ห้องเรียนพิเศษ\s*:\s*/, 'ห้องเรียนพิเศษ ').replace(/\s+/g, ' ').trim() ||
            'ห้องเรียนทั่วไป';
        }
      }

      const rawCol1 = String(row[1] || '').replace(/\.0$/, '').trim();
      const prefix = String(row[2] || '').trim();
      const fname = String(row[3] || '').trim();
      const lname = String(row[4] || '').trim();

      if (/^\d{5}$/.test(rawCol1) && prefix && fname) {
        let detectedLevel = defaultLevel;
        let detectedRoom = currentRoom;
        for (let c = 5; c < row.length; c++) {
          const cellStr = String(row[c] || '').trim();
          const mMatch = cellStr.match(/^(ม\.[1-6])\s*\/\s*(\d+)$/);
          if (mMatch) {
            detectedLevel = mMatch[1];
            detectedRoom = mMatch[2];
            break;
          }
        }

        extractedStudents.push({
          std_id: rawCol1,
          prefix,
          fname,
          lname,
          level: detectedLevel,
          room: detectedRoom,
          plan: currentPlan && currentPlan !== '-' ? currentPlan : 'ห้องเรียนทั่วไป'
        });
      }
    });
  });

  return extractedStudents;
}

function extractDriveFileId(url) {
  const s = String(url || '').trim();
  const m = s.match(/(?:\/d\/|[?&]id=)([a-zA-Z0-9_-]{15,50})/);
  return m ? m[1] : '';
}

function forceBounceToCoreLogin(msg) {
  AdminSSO.clearSession();
  document.getElementById('appWorkspace')?.classList.add('hidden');
  document.getElementById('loginOverlay')?.classList.remove('hidden');
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: msg || 'กรุณาเข้าสู่ระบบด้วยอีเมล Super Admin ใหม่อีกครั้ง',
    confirmButtonColor: '#4C1D95'
  });
}

async function callCoreApi(payload) {
  const idToken = AdminSSO.getToken() || sessionStorage.getItem(ADMIN_TOKEN_KEY) || '';

  if (isJwtExpired(idToken)) {
    forceBounceToCoreLogin();
    return { status: 'error', isSessionExpired: true };
  }

  const { httpStatus, data } = await ApiClient.postGateway(
    ENV_CONFIG.ENDPOINTS.CORE_STUDENTS,
    payload,
    { idToken }
  );

  if (
    httpStatus === 401 ||
    data?.isSessionExpired ||
    (data?.message && String(data.message).includes('เซสชันหมดอายุ'))
  ) {
    forceBounceToCoreLogin(data?.message);
    return { ...data, isSessionExpired: true };
  }
  return data;
}

window.handleCoreLogin = async (response) => {
  try {
    const session = AdminSSO.saveToken(response?.credential);
    sessionStorage.setItem(ADMIN_TOKEN_KEY, session.idToken);
    sessionStorage.setItem(
      ADMIN_INFO_KEY,
      JSON.stringify({
        email: session.email,
        name: session.name,
        picture: session.picture
      })
    );
    await loadCoreDashboard();
  } catch (err) {
    window.Swal?.fire('ผิดพลาด', err?.message || 'ไม่สามารถเข้าสู่ระบบได้', 'error');
  }
};

function switchCoreTab(tabName) {
  const validTabs = ['students', 'staff', 'directory'];
  activeCoreTab = validTabs.includes(tabName) ? tabName : 'students';

  document.querySelectorAll('.core-tab-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== `coreTab-${activeCoreTab}`);
  });

  document.querySelectorAll('.core-tab-btn').forEach((btn) => {
    const isActive = btn.dataset.coreTab === activeCoreTab;
    btn.classList.toggle('bg-zinc-950', isActive);
    btn.classList.toggle('text-white', isActive);
    btn.classList.toggle('text-zinc-600', !isActive);
    btn.classList.toggle('hover:bg-zinc-100', !isActive);
    btn.classList.toggle('hover:text-zinc-950', !isActive);

    const badge = btn.querySelector('span[id^="tabBadge"]');
    if (badge) {
      badge.className = isActive
        ? 'bg-white/20 text-white text-[10px] px-2 py-0.5 rounded-full tabular-nums'
        : 'bg-zinc-100 text-zinc-600 text-[10px] px-2 py-0.5 rounded-full tabular-nums';
    }
  });

  if (window.location.hash !== `#${activeCoreTab}`) {
    window.history.replaceState(null, '', `#${activeCoreTab}`);
  }
}

async function loadCoreDashboard(silent = false) {
  if (!silent) {
    window.Swal?.fire({
      title: 'กำลังโหลดฐานข้อมูลบุคคลกลาง...',
      allowOutsideClick: false,
      didOpen: () => window.Swal.showLoading()
    });
  }
  try {
    const res = await callCoreApi({ action: 'getCoreStudentSummary' });
    if (!res || res.isSessionExpired) return;
    if (!silent) window.Swal?.close();

    if (res.status === 'success') {
      document.getElementById('loginOverlay')?.classList.add('hidden');
      document.getElementById('appWorkspace')?.classList.remove('hidden');
      safeSetText(document.getElementById('adminEmailBadge'), res.adminEmail || '');
      updateDashboardUI(res);
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      sessionStorage.removeItem(ADMIN_INFO_KEY);
      document.getElementById('appWorkspace')?.classList.add('hidden');
      document.getElementById('loginOverlay')?.classList.remove('hidden');
      window.Swal?.fire(
        'ปฏิเสธการเข้าถึง',
        res.message || 'บัญชีนี้ไม่มีสิทธิ์จัดการฐานข้อมูลกลาง',
        'error'
      );
    }
  } catch {
    if (!silent) {
      window.Swal?.fire('ข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
    }
  }
}

function updateDashboardUI(data) {
  const sum = data.summaryByGrade || {};
  const stats = data.stats || {};

  safeSetText(document.getElementById('statTotal'), Number(data.totalCount || 0).toLocaleString());
  safeSetText(document.getElementById('statM1'), Number(sum['ม.1'] || 0).toLocaleString());
  safeSetText(document.getElementById('statM2'), Number(sum['ม.2'] || 0).toLocaleString());
  safeSetText(document.getElementById('statM3'), Number(sum['ม.3'] || 0).toLocaleString());
  safeSetText(document.getElementById('statM4'), Number(sum['ม.4'] || 0).toLocaleString());
  safeSetText(document.getElementById('statM5'), Number(sum['ม.5'] || 0).toLocaleString());
  safeSetText(document.getElementById('statM6'), Number(sum['ม.6'] || 0).toLocaleString());
  safeSetText(document.getElementById('lastUpdatedText'), data.lastUpdated || '-');

  const totalStaff = Number(stats.totalStaff || 0);
  const totalLinked = Number(stats.totalLineLinked || 0);
  const totalAlumniAll = Number(stats.totalAlumni || 0) + Number(stats.totalScAlumni || 0);

  safeSetText(document.getElementById('statStaffTotal'), totalStaff.toLocaleString());
  safeSetText(
    document.getElementById('statStaffSub'),
    `ปกติ ${Number(stats.activeStaff || 0).toLocaleString()} • ระงับ ${Number(stats.suspendedStaff || 0).toLocaleString()}`
  );
  safeSetText(document.getElementById('statLineLinked'), totalLinked.toLocaleString());
  safeSetText(
    document.getElementById('statOfficialCardsSub'),
    `ออกบัตรดิจิทัลทางการแล้ว ${Number(stats.totalOfficialCards || 0).toLocaleString()} ใบ`
  );
  safeSetText(document.getElementById('statAlumniTotal'), totalAlumniAll.toLocaleString());
  safeSetText(
    document.getElementById('statAlumniSub'),
    `ศิษย์เก่าสภาฯ ${Number(stats.totalScAlumni || 0).toLocaleString()} • ศิษย์เก่าทั่วไป ${Number(stats.totalAlumni || 0).toLocaleString()}`
  );

  safeSetText(document.getElementById('tabBadgeStudents'), Number(data.totalCount || 0).toLocaleString());
  safeSetText(document.getElementById('tabBadgeStaff'), totalStaff.toLocaleString());
  safeSetText(document.getElementById('tabBadgeDirectory'), totalLinked.toLocaleString());

  if (Array.isArray(data.students)) {
    allStudentsCache = data.students;
    renderFilteredStudents();
  }
  if (Array.isArray(data.staff)) {
    allStaffCache = data.staff;
    populateStaffDeptFilter();
    renderFilteredStaff();
  }
  if (Array.isArray(data.connectedUsers)) {
    allConnectedCache = data.connectedUsers;
    renderFilteredDirectory();
  }
}

// =========================================================================
// แท็บ 1: นักเรียนปัจจุบัน (Students_All)
// =========================================================================
function renderFilteredStudents() {
  const kw = (document.getElementById('searchKeyword')?.value || '').trim().toLowerCase();
  const grade = document.getElementById('filterGrade')?.value || '';
  const linkFilter = document.getElementById('filterStudentLink')?.value || '';
  const tbody = document.getElementById('studentTableBody');
  if (!tbody) return;

  const filtered = allStudentsCache.filter((s) => {
    if (grade && s.level !== grade) return false;
    if (linkFilter === 'linked' && !s.isLineLinked) return false;
    if (linkFilter === 'unlinked' && s.isLineLinked) return false;
    if (!kw) return true;
    const full = `${s.std_id} ${s.prefix || ''}${s.fname || ''} ${s.lname || ''}`.toLowerCase();
    return full.includes(kw);
  });

  const displaySlice = filtered.slice(0, 100);
  if (displaySlice.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="6" class="p-8 text-center text-gray-400 font-bold">ไม่พบข้อมูลนักเรียนที่ค้นหา</td></tr>';
  } else {
    tbody.innerHTML = displaySlice
      .map((s) => {
        const safeId = escapeHTML(s.std_id);
        let connectBadge = '<span class="bg-gray-100 text-gray-500 px-2.5 py-1 rounded-full text-[11px] font-bold">ยังไม่ผูก</span>';
        if (s.hasOfficialId) {
          connectBadge = `<button type="button" data-action="view-card" data-std-id="${safeId}" class="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer"><i class="fa-solid fa-id-card mr-1"></i>ออกบัตรแล้ว</button>`;
        } else if (s.isLineLinked) {
          connectBadge = '<span class="bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-1 rounded-full text-[11px] font-bold"><i class="fa-brands fa-line mr-1"></i>ผูก LINE แล้ว</span>';
        }
        return `
          <tr class="hover:bg-gray-50 transition">
            <td class="p-4 font-mono font-black text-mstPurple">${safeId}</td>
            <td class="p-4 font-bold text-gray-800">${escapeHTML(s.prefix || '')}${escapeHTML(s.fname || '')} ${escapeHTML(s.lname || '')}</td>
            <td class="p-4 text-center"><span class="bg-purple-50 text-mstPurple px-2.5 py-1 rounded-lg text-xs font-bold">${escapeHTML(s.level)}/${escapeHTML(s.room)}</span></td>
            <td class="p-4 text-gray-600 text-xs font-medium">${escapeHTML(s.plan && s.plan !== '-' ? s.plan : 'ห้องเรียนทั่วไป')}</td>
            <td class="p-4 text-center">${connectBadge}</td>
            <td class="p-4 text-center">
              <div class="inline-flex items-center gap-1">
                <button type="button" data-action="edit-student" data-std-id="${safeId}" class="text-blue-600 hover:bg-blue-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="แก้ไข">
                  <i class="fa-solid fa-pen"></i>
                </button>
                <button type="button" data-action="delete-student" data-std-id="${safeId}" class="text-red-500 hover:bg-red-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="ลบออกจากนักเรียนปัจจุบัน">
                  <i class="fa-solid fa-trash-can"></i>
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }
  safeSetText(
    document.getElementById('tableFooterNote'),
    `แสดง ${displaySlice.length.toLocaleString()} จากทั้งหมด ${filtered.length.toLocaleString()} รายชื่อ`
  );
}

function openUpsertModalById(stdId) {
  const target = allStudentsCache.find((s) => String(s.std_id) === String(stdId));
  if (target) openUpsertModal(target);
}

async function confirmDeleteStudent(stdId) {
  const target = allStudentsCache.find((s) => String(s.std_id) === String(stdId));
  const label = target ? `${target.std_id} (${target.prefix || ''}${target.fname} ${target.lname})` : stdId;
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: 'ยืนยันลบนักเรียนออกจากฐานข้อมูลปัจจุบัน?',
    text: `ระบบจะลบ ${label} ออกจาก Students_All และ E-Voting (หากมีบัญชี LINE อยู่จะปรับสถานะเป็นศิษย์เก่าอัตโนมัติ)`,
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    confirmButtonText: 'ลบรายชื่อ',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;

  window.Swal?.fire({
    title: 'กำลังลบข้อมูล...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });
  const res = await callCoreApi({ action: 'deleteSingleStudent', std_id: stdId });
  if (!res || res.isSessionExpired) return;
  if (res.status === 'success') {
    await loadCoreDashboard(true);
    window.Swal?.fire('สำเร็จ', res.message, 'success');
  } else {
    window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถลบได้', 'error');
  }
}

function showSyncProgressSwal(title) {
  if (window.Swal?.isVisible()) {
    const titleEl = window.Swal.getTitle();
    if (titleEl) titleEl.textContent = title;
    return;
  }
  window.Swal?.fire({
    title,
    allowOutsideClick: false,
    allowEscapeKey: false,
    showConfirmButton: false,
    didOpen: () => window.Swal.showLoading()
  });
}

async function runChunkedStudentSync(students) {
  // ขั้นที่ 1: บันทึกลง Google Sheets (Students_All) และอัปเดตสถานะใน LIFF_Users
  showSyncProgressSwal(`1/3 กำลังบันทึก ${students.length.toLocaleString()} รายชื่อลงฐานข้อมูลกลาง...`);
  const sheetRes = await callCoreApi({ action: 'importStudentsSheetOnly', students });
  if (!sheetRes || sheetRes.isSessionExpired) return null;
  if (sheetRes.status !== 'success') {
    throw new Error(sheetRes.message || 'ไม่สามารถบันทึกข้อมูลลงชีตได้');
  }

  // ขั้นที่ 2: ซิงค์เข้า E-Voting Firestore ทีละ 350 คน (ไม่ชนเพดาน CPU 10 ms)
  let evDeleted = 0;
  let evSynced = false;
  if (sheetRes.evotingEnabled) {
    const CHUNK_SIZE = 350;
    for (let i = 0; i < students.length; i += CHUNK_SIZE) {
      const chunk = students.slice(i, i + CHUNK_SIZE);
      const done = Math.min(i + chunk.length, students.length);
      showSyncProgressSwal(`2/3 กำลังซิงค์เข้า E-Voting (${done.toLocaleString()} / ${students.length.toLocaleString()} คน)...`);
      const batchRes = await callCoreApi({ action: 'syncEvotingBatch', students: chunk });
      if (!batchRes || batchRes.isSessionExpired) return null;
      if (batchRes.status !== 'success') {
        throw new Error(batchRes.message || 'ซิงค์รายชื่อเข้า E-Voting ไม่สำเร็จ');
      }
      if (batchRes.skipped) break;
      evSynced = true;
    }

    // ขั้นที่ 3: ลบนักเรียนที่จบ/ย้ายออกออกจาก E-Voting
    if (evSynced) {
      showSyncProgressSwal('3/3 กำลังเคลียร์รายชื่อตกค้างและรีเฟรชข้อมูล...');
      const finRes = await callCoreApi({
        action: 'finalizeEvotingSync',
        validIds: students.map((s) => s.std_id)
      });
      if (!finRes || finRes.isSessionExpired) return null;
      evDeleted = Number(finRes?.deleted || 0);
    }
  }

  await loadCoreDashboard(true);
  const evNote = evSynced ? ` และซิงค์เข้า E-Voting แล้ว (ลบรายชื่อตกค้าง ${evDeleted.toLocaleString()} คน)` : '';
  return `บันทึกและซิงค์รายชื่อนักเรียน ม.1 - ม.6 สำเร็จรวม ${students.length.toLocaleString()} คน${evNote}`;
}

async function syncFromSchoolWebsite() {
  if (typeof window.XLSX === 'undefined') {
    window.Swal?.fire('กำลังโหลดไลบรารี Excel', 'กรุณารีเฟรชหน้าเว็บแล้วลองใหม่อีกครั้ง', 'warning');
    return;
  }
  const customFileUrl = (document.getElementById('customFileUrlInput')?.value || '').trim();
  if (customFileUrl) {
    try {
      const parsed = new URL(customFileUrl);
      const allowedHosts = ['www.mst.ac.th', 'mst.ac.th', 'drive.google.com', 'docs.google.com'];
      if (!['http:', 'https:'].includes(parsed.protocol) || !allowedHosts.includes(parsed.hostname.toLowerCase())) {
        window.Swal?.fire('ไม่อนุญาตลิงก์นี้', 'รองรับเฉพาะลิงก์จาก mst.ac.th, drive.google.com หรือ docs.google.com เท่านั้น', 'warning');
        return;
      }
    } catch {
      window.Swal?.fire('รูปแบบลิงก์ไม่ถูกต้อง', 'กรุณากรอก URL ให้ถูกต้อง', 'warning');
      return;
    }
  }
  const confirm = await window.Swal?.fire({
    title: 'ยืนยันการซิงค์ฐานข้อมูลนักเรียนกลาง?',
    text: customFileUrl
      ? 'ระบบจะดึงไฟล์จากลิงก์ที่ระบุ อัปเดต Students_All และซิงค์เข้า LINE Connect + E-Voting อัตโนมัติ'
      : 'ระบบจะดึงไฟล์รายชื่อนักเรียนจากเว็บไซต์ mst.ac.th อัปเดต Students_All และซิงค์เข้าทุกระบบอัตโนมัติ',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#4C1D95',
    confirmButtonText: 'ซิงค์ข้อมูลทันที',
    cancelButtonText: 'ยกเลิก'
  });
  if (!confirm?.isConfirmed) return;

  showSyncProgressSwal('กำลังดาวน์โหลดและอ่านไฟล์ Excel...');
  try {
    const fileRes = await callCoreApi({ action: 'fetchSchoolExcelBase64', customFileUrl });
    if (!fileRes || fileRes.isSessionExpired) return;
    if (fileRes.status !== 'success' || !fileRes.excelBase64) {
      window.Swal?.fire('ผิดพลาด', fileRes.message || 'ไม่สามารถดาวน์โหลดไฟล์ต้นทางได้', 'error');
      return;
    }

    const workbook = window.XLSX.read(fileRes.excelBase64, { type: 'base64' });
    const students = parseSchoolExcelWorkbook(workbook);
    if (students.length === 0) {
      window.Swal?.fire('ไม่พบข้อมูล', 'ไม่พบรายชื่อนักเรียนในชีต m.1 - m.6 ที่แสดงผล', 'warning');
      return;
    }

    const msg = await runChunkedStudentSync(students);
    if (msg) window.Swal?.fire('ซิงค์สำเร็จ!', msg, 'success');
  } catch (err) {
    window.Swal?.fire('ผิดพลาด', err?.message || 'ไม่สามารถเชื่อมต่อหรือประมวลผลไฟล์ Excel ได้ กรุณาลองใหม่อีกครั้ง', 'error');
  }
}

async function uploadExcelToCoreDB() {
  if (typeof window.XLSX === 'undefined') {
    window.Swal?.fire('กำลังโหลดไลบรารี Excel', 'กรุณารีเฟรชหน้าเว็บแล้วลองใหม่อีกครั้ง', 'warning');
    return;
  }
  const fileInput = document.getElementById('excelFileInput');
  const file = fileInput?.files?.[0];
  if (!file) {
    window.Swal?.fire('แจ้งเตือน', 'กรุณาเลือกไฟล์ Excel (.xlsx หรือ .xls) ก่อนกดอัปโหลด', 'warning');
    return;
  }
  if (!/\.(xlsx|xls)$/i.test(file.name)) {
    window.Swal?.fire('ชนิดไฟล์ไม่รองรับ', 'กรุณาเลือกเฉพาะไฟล์นามสกุล .xlsx หรือ .xls เท่านั้น', 'error');
    fileInput.value = '';
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    window.Swal?.fire('ไฟล์ใหญ่เกินไป', 'ขนาดไฟล์ Excel ต้องไม่เกิน 15 MB', 'error');
    fileInput.value = '';
    return;
  }

  showSyncProgressSwal('กำลังอ่านไฟล์ Excel บนเบราว์เซอร์...');
  try {
    const arrayBuffer = await file.arrayBuffer();
    const workbook = window.XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });
    const students = parseSchoolExcelWorkbook(workbook);
    if (students.length === 0) {
      window.Swal?.fire(
        'ไม่พบข้อมูล',
        'ไม่พบรายชื่อนักเรียนในชีต m.1 - m.6 ที่แสดงผล (ชื่อแท็บใน Excel ต้องเป็น m.1 ถึง m.6)',
        'warning'
      );
      return;
    }

    const msg = await runChunkedStudentSync(students);
    if (msg) {
      fileInput.value = '';
      window.Swal?.fire('นำเข้าข้อมูลสำเร็จ!', msg, 'success');
    }
  } catch (err) {
    window.Swal?.fire('ผิดพลาด', err?.message || 'ไม่สามารถประมวลผลหรือนำเข้าไฟล์ Excel ได้', 'error');
  }
}

function openUpsertModal(existing = null) {
  const PREFIX_OPTIONS = ['ด.ช.', 'ด.ญ.', 'นาย', 'น.ส.', 'นาง'];
  const LEVEL_OPTIONS = ['ม.1', 'ม.2', 'ม.3', 'ม.4', 'ม.5', 'ม.6'];
  const ROOM_OPTIONS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

  const s = existing || {
    std_id: '',
    prefix: 'นาย',
    fname: '',
    lname: '',
    level: 'ม.4',
    room: '1',
    plan: 'ห้องเรียนทั่วไป'
  };

  const prefixMap = { เด็กชาย: 'ด.ช.', เด็กหญิง: 'ด.ญ.', นางสาว: 'น.ส.' };
  const currentPrefix = prefixMap[String(s.prefix || '').trim()] || String(s.prefix || 'นาย').trim();
  const currentLevel = String(s.level || 'ม.4').trim();
  const currentRoom = String(s.room || '1').replace(/^ม\.[1-6]\//, '').trim();
  const rawPlan = String(s.plan || '').replace(/^ห้องเรียนพิเศษ\s*:\s*/, 'ห้องเรียนพิเศษ ').replace(/\s+/g, ' ').trim();
  const currentPlan = !rawPlan || rawPlan === '-' ? 'ห้องเรียนทั่วไป' : rawPlan;

  window.Swal?.fire({
    title: existing ? `แก้ไขข้อมูลรหัส ${escapeHTML(s.std_id)}` : 'เพิ่มนักเรียนรายบุคคลเข้าฐานข้อมูลกลาง',
    html: `
      <div class="text-left space-y-3 mt-3 text-sm">
        <div>
          <label class="block text-xs font-bold text-gray-500 mb-1">รหัสนักเรียน 5 หลัก</label>
          <input id="sw-stdId" type="tel" maxlength="5"
                 class="w-full border border-gray-200 rounded-xl p-2.5 font-bold outline-none focus:border-mstPurple ${existing ? 'bg-gray-100 text-gray-500' : 'bg-white'}"
                 placeholder="เช่น 12345" value="${escapeHTML(s.std_id)}" ${existing ? 'readonly' : ''}>
        </div>
        <div class="grid grid-cols-3 gap-2">
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">คำนำหน้า</label>
            <select id="sw-prefix" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white">
              ${PREFIX_OPTIONS.map((p) => `<option value="${escapeHTML(p)}" ${currentPrefix === p ? 'selected' : ''}>${escapeHTML(p)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">ชื่อ</label>
            <input id="sw-fname" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white outline-none focus:border-mstPurple" placeholder="ชื่อจริง" value="${escapeHTML(s.fname || '')}">
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">นามสกุล</label>
            <input id="sw-lname" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white outline-none focus:border-mstPurple" placeholder="นามสกุล" value="${escapeHTML(s.lname || '')}">
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">ระดับชั้น (ม.1 - ม.6)</label>
            <select id="sw-level" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white">
              ${LEVEL_OPTIONS.map((lv) => `<option value="${escapeHTML(lv)}" ${currentLevel === lv ? 'selected' : ''}>${escapeHTML(lv)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">ห้อง (1 - 10)</label>
            <select id="sw-room" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white">
              ${ROOM_OPTIONS.map((rm) => `<option value="${escapeHTML(rm)}" ${currentRoom === rm ? 'selected' : ''}>ห้อง ${escapeHTML(rm)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-500 mb-1">แผนการเรียน</label>
          <select id="sw-plan" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white text-xs sm:text-sm">
            ${PLAN_OPTIONS.map((pl) => `<option value="${escapeHTML(pl)}" ${currentPlan === pl ? 'selected' : ''}>${escapeHTML(pl)}</option>`).join('')}
            ${!PLAN_OPTIONS.includes(currentPlan) ? `<option value="${escapeHTML(currentPlan)}" selected>${escapeHTML(currentPlan)}</option>` : ''}
          </select>
        </div>
      </div>
    `,
    didOpen: (popup) => {
      popup.querySelector('#sw-stdId')?.addEventListener('input', function () {
        this.value = this.value.replace(/[^0-9]/g, '').slice(0, 5);
      });
    },
    showCancelButton: true,
    confirmButtonText: 'บันทึกข้อมูล',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#4C1D95',
    preConfirm: () => {
      const std_id = (document.getElementById('sw-stdId')?.value || '').trim();
      const prefix = (document.getElementById('sw-prefix')?.value || '').trim();
      const fname = (document.getElementById('sw-fname')?.value || '').trim();
      const lname = (document.getElementById('sw-lname')?.value || '').trim();
      const level = document.getElementById('sw-level')?.value || 'ม.4';
      const room = (document.getElementById('sw-room')?.value || '').trim();
      const plan = (document.getElementById('sw-plan')?.value || '').trim();

      if (!/^\d{5}$/.test(std_id)) {
        window.Swal.showValidationMessage('กรุณากรอกรหัสนักเรียนให้ครบ 5 หลัก');
        return false;
      }
      if (!fname || !lname) {
        window.Swal.showValidationMessage('กรุณากรอกชื่อและนามสกุลให้ครบถ้วน');
        return false;
      }
      return { std_id, prefix, fname, lname, level, room, plan };
    }
  }).then(async (r) => {
    if (r.isConfirmed) {
      window.Swal?.fire({
        title: 'กำลังบันทึก...',
        allowOutsideClick: false,
        didOpen: () => window.Swal.showLoading()
      });
      const res = await callCoreApi({ action: 'upsertSingleStudent', ...r.value });
      if (!res || res.isSessionExpired) return;
      if (res.status === 'success') {
        await loadCoreDashboard(true);
        window.Swal?.fire('สำเร็จ', res.message, 'success');
      } else {
        window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถบันทึกได้', 'error');
      }
    }
  });
}

// =========================================================================
// แท็บ 2: ครู / บุคลากร (Staff Directory)
// =========================================================================
function populateStaffDeptFilter() {
  const sel = document.getElementById('filterStaffDept');
  if (!sel) return;
  const currentVal = sel.value || '';
  const depts = Array.from(new Set(allStaffCache.map((s) => s.dept).filter(Boolean))).sort();
  sel.innerHTML =
    '<option value="">ทุกกลุ่มสาระ / หน่วยงาน</option>' +
    depts.map((d) => `<option value="${escapeHTML(d)}" ${currentVal === d ? 'selected' : ''}>${escapeHTML(d)}</option>`).join('');
}

function renderFilteredStaff() {
  const kw = (document.getElementById('staffSearchKeyword')?.value || '').trim().toLowerCase();
  const dept = document.getElementById('filterStaffDept')?.value || '';
  const st = document.getElementById('filterStaffStatus')?.value || '';
  const tbody = document.getElementById('staffTableBody');
  if (!tbody) return;

  const filtered = allStaffCache.filter((s) => {
    if (dept && s.dept !== dept) return false;
    if (st && s.status !== st) return false;
    if (!kw) return true;
    return `${s.id} ${s.email} ${s.name} ${s.dept}`.toLowerCase().includes(kw);
  });

  if (filtered.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="6" class="p-8 text-center text-gray-400 font-bold">ยังไม่มีข้อมูลครู/บุคลากรที่ตรงกับเงื่อนไข</td></tr>';
  } else {
    tbody.innerHTML = filtered
      .map((staff) => {
        const safeId = escapeHTML(staff.id);
        const isSuspended = staff.status === 'suspended';
        const statusBadge = isSuspended
          ? '<span class="bg-red-100 text-red-600 px-2.5 py-1 rounded-full text-[11px] font-bold">ระงับสิทธิ์โหวต</span>'
          : '<span class="bg-emerald-100 text-emerald-700 px-2.5 py-1 rounded-full text-[11px] font-bold">ปกติ</span>';

        const sourceBadges = [];
        if (staff.isLineLinked) {
          sourceBadges.push('<span class="bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-md text-[10px] font-bold"><i class="fa-brands fa-line mr-1"></i>LINE</span>');
        }
        if (staff.inEvoting) {
          sourceBadges.push('<span class="bg-purple-50 text-mstPurple border border-purple-200 px-2 py-0.5 rounded-md text-[10px] font-bold"><i class="fa-solid fa-check-to-slot mr-1"></i>E-Voting</span>');
        }
        if (staff.hasOfficialId) {
          sourceBadges.push(`<button type="button" data-action="view-card" data-std-id="${safeId}" class="bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-md text-[10px] font-bold transition cursor-pointer"><i class="fa-solid fa-id-card mr-1"></i>บัตร</button>`);
        }

        const toggleBtn = isSuspended
          ? `<button type="button" data-action="toggle-staff" data-staff-id="${safeId}" data-status="active" class="text-emerald-600 hover:bg-emerald-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="ปลดระงับสิทธิ์โหวต"><i class="fa-solid fa-circle-check"></i></button>`
          : `<button type="button" data-action="toggle-staff" data-staff-id="${safeId}" data-status="suspended" class="text-mstPurple hover:bg-amber-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="ระงับสิทธิ์โหวต"><i class="fa-solid fa-ban"></i></button>`;

        return `
          <tr class="hover:bg-gray-50 transition ${isSuspended ? 'bg-red-50/30' : ''}">
            <td class="p-4 font-mono font-bold text-mstPurple text-xs">${escapeHTML(staff.email)}</td>
            <td class="p-4 font-bold text-gray-800">${escapeHTML(staff.prefix ? `${staff.prefix}${staff.name}` : staff.name)}</td>
            <td class="p-4 text-gray-600 text-xs font-semibold">${escapeHTML(staff.dept)}</td>
            <td class="p-4 text-center"><div class="inline-flex items-center gap-1 flex-wrap justify-center">${sourceBadges.join('')}</div></td>
            <td class="p-4 text-center">${statusBadge}</td>
            <td class="p-4 text-center">
              <div class="inline-flex items-center gap-1">
                <button type="button" data-action="edit-staff" data-staff-id="${safeId}" class="text-blue-600 hover:bg-blue-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="แก้ไขข้อมูล"><i class="fa-solid fa-pen"></i></button>
                ${toggleBtn}
                <button type="button" data-action="delete-staff" data-staff-id="${safeId}" class="text-red-500 hover:bg-red-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="ลบออกจากทุกระบบ"><i class="fa-solid fa-trash-can"></i></button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }
  safeSetText(
    document.getElementById('staffFooterNote'),
    `แสดง ${filtered.length.toLocaleString()} จากทั้งหมด ${allStaffCache.length.toLocaleString()} บัญชี`
  );
}

function openStaffModal(existing = null) {
  const s = existing || { id: '', prefix: '', name: '', dept: 'กลุ่มสาระวิทยาศาสตร์และเทคโนโลยี', status: 'active' };
  const currentDept = s.dept || 'บุคลากร';

  window.Swal?.fire({
    title: existing ? `แก้ไขข้อมูล ${escapeHTML(s.email)}` : 'เพิ่มครู / บุคลากรรายบุคคล',
    html: `
      <div class="text-left space-y-3 mt-3 text-sm">
        <div>
          <label class="block text-xs font-bold text-gray-500 mb-1">ชื่อผู้ใช้โรงเรียน (หน้า @mst.ac.th)</label>
          <div class="flex items-center border border-gray-200 rounded-xl overflow-hidden ${existing ? 'bg-gray-100' : 'bg-white'}">
            <input id="sw-staffId" type="text" class="flex-1 p-2.5 font-mono font-bold text-sm outline-none bg-transparent ${existing ? 'text-gray-500' : ''}"
                   placeholder="เช่น tassanee" value="${escapeHTML(s.id)}" ${existing ? 'readonly' : ''}>
            <span class="px-3 text-xs font-bold text-gray-400 bg-gray-50 py-2.5 border-l border-gray-200">@mst.ac.th</span>
          </div>
        </div>
        <div class="grid grid-cols-3 gap-2">
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">คำนำหน้า (ถ้ามี)</label>
            <input id="sw-staffPrefix" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white outline-none focus:border-mstPurple" placeholder="นาย/นาง/น.ส." value="${escapeHTML(s.prefix || '')}">
          </div>
          <div class="col-span-2">
            <label class="block text-xs font-bold text-gray-500 mb-1">ชื่อ - นามสกุล (ไม่มีคำนำหน้า)</label>
            <input id="sw-staffName" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white outline-none focus:border-mstPurple" placeholder="เช่น สมชาย ใจดี" value="${escapeHTML(s.name || '')}">
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-500 mb-1">กลุ่มสาระ / หน่วยงาน</label>
          <select id="sw-staffDept" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white text-xs sm:text-sm">
            ${STAFF_DEPT_OPTIONS.map((d) => `<option value="${escapeHTML(d)}" ${currentDept === d ? 'selected' : ''}>${escapeHTML(d)}</option>`).join('')}
            ${!STAFF_DEPT_OPTIONS.includes(currentDept) ? `<option value="${escapeHTML(currentDept)}" selected>${escapeHTML(currentDept)}</option>` : ''}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-500 mb-1">สถานะสิทธิ์ลงคะแนน (E-Voting)</label>
          <select id="sw-staffStatus" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white">
            <option value="active" ${s.status !== 'suspended' ? 'selected' : ''}>ปกติ (ลงคะแนนได้)</option>
            <option value="suspended" ${s.status === 'suspended' ? 'selected' : ''}>ระงับสิทธิ์ลงคะแนน</option>
          </select>
        </div>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: 'บันทึกข้อมูล',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#4C1D95',
    preConfirm: () => {
      const staffId = (document.getElementById('sw-staffId')?.value || '').trim().toLowerCase().replace('@mst.ac.th', '');
      const prefix = (document.getElementById('sw-staffPrefix')?.value || '').trim();
      const name = (document.getElementById('sw-staffName')?.value || '').trim();
      const dept = (document.getElementById('sw-staffDept')?.value || '').trim();
      const status = document.getElementById('sw-staffStatus')?.value || 'active';

      if (!/^[a-z][a-z0-9._-]{1,63}$/.test(staffId)) {
        window.Swal.showValidationMessage('ชื่อผู้ใช้ต้องขึ้นต้นด้วยตัวอักษรภาษาอังกฤษ a-z');
        return false;
      }
      if (!name) {
        window.Swal.showValidationMessage('กรุณากรอกชื่อ-นามสกุล');
        return false;
      }
      return { staffId, prefix, name, dept, status };
    }
  }).then(async (r) => {
    if (!r.isConfirmed) return;
    window.Swal?.fire({
      title: 'กำลังบันทึกข้อมูลบุคลากร...',
      allowOutsideClick: false,
      didOpen: () => window.Swal.showLoading()
    });
    const res = await callCoreApi({ action: 'upsertStaff', ...r.value });
    if (!res || res.isSessionExpired) return;
    if (res.status === 'success') {
      await loadCoreDashboard(true);
      window.Swal?.fire('สำเร็จ', res.message, 'success');
    } else {
      window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถบันทึกได้', 'error');
    }
  });
}

async function handleToggleStaffStatus(staffId, nextStatus) {
  window.Swal?.fire({
    title: 'กำลังอัปเดตสถานะ...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });
  const res = await callCoreApi({ action: 'toggleStaffStatus', staffId, status: nextStatus });
  if (!res || res.isSessionExpired) return;
  if (res.status === 'success') {
    await loadCoreDashboard(true);
    window.Swal?.fire('สำเร็จ', res.message, 'success');
  } else {
    window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถอัปเดตได้', 'error');
  }
}

async function handleDeleteStaff(staffId) {
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: 'ยืนยันลบบัญชีบุคลากรออกจากทุกระบบ?',
    text: `จะลบ ${staffId}@mst.ac.th ออกจากทั้งระบบ E-Voting และบัตรดิจิทัล LINE (LIFF_Users) เพื่อไม่ให้ข้อมูลเด้งกลับมาอีก`,
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    confirmButtonText: 'ลบออกจากทุกระบบ',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;

  window.Swal?.fire({
    title: 'กำลังลบข้อมูล...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });
  const res = await callCoreApi({ action: 'deleteStaff', staffId });
  if (!res || res.isSessionExpired) return;
  if (res.status === 'success') {
    await loadCoreDashboard(true);
    window.Swal?.fire('สำเร็จ', res.message, 'success');
  } else {
    window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถลบได้', 'error');
  }
}

// =========================================================================
// แท็บ 3: ศิษย์เก่า & บัญชีที่ผูก LINE (LIFF_Users Directory)
// =========================================================================
function getAlumniMstGenNumber(u) {
  if (!u) return '';
  const cohortYr = String(u.cohortYear || '').trim();
  if (/^\d{2}$/.test(cohortYr)) {
    const gen = parseInt(cohortYr, 10) - 25;
    if (gen > 0) return String(gen);
  }
  const lvl = String(u.level || '').trim().toUpperCase();
  const endMatch = lvl.match(/^END\s*(\d{2})$/);
  if (endMatch) {
    const gen = parseInt(endMatch[1], 10) - 25;
    if (gen > 0) return String(gen);
  }
  const scMatch = lvl.match(/^SC(\d{2})$/);
  if (scMatch) {
    const gen = parseInt(scMatch[1], 10) + 1 - 25;
    if (gen > 0) return String(gen);
  }
  return '';
}

function getAlumniMstGenCode(u) {
  const num = getAlumniMstGenNumber(u);
  return num ? `MST${num}` : '';
}

function formatAlumniThaiTags(u) {
  if (!u) return '';
  const lvl = String(u.level || '').trim();
  const genNum = getAlumniMstGenNumber(u);
  const genLabel = genNum ? `รุ่น ${genNum}` : '';

  if (u.category === 'SC_ALUMNI' || /^SC\d+/i.test(lvl)) {
    const scMatch = lvl.match(/^SC(\d+)$/i);
    const scLabel = scMatch ? `สภา ${scMatch[1]}` : '';
    return [genLabel, scLabel].filter(Boolean).join(' • ') || lvl.toUpperCase();
  }

  return genLabel || lvl.toUpperCase();
}

function renderFilteredDirectory() {
  const kw = (document.getElementById('dirSearchKeyword')?.value || '').trim().toLowerCase();
  const cat = document.getElementById('filterDirCategory')?.value || 'ALL';
  const cardFilter = document.getElementById('filterDirCardStatus')?.value || '';
  const tbody = document.getElementById('directoryTableBody');
  if (!tbody) return;

  const filtered = allConnectedCache.filter((u) => {
    if (cat === 'ALUMNI_ALL' && !['ALUMNI', 'SC_ALUMNI'].includes(u.category)) return false;
    if (cat !== 'ALL' && cat !== 'ALUMNI_ALL' && u.category !== cat) return false;
    if (cardFilter === 'complete' && !u.isOfficialProfileComplete) return false;
    if (cardFilter === 'incomplete' && u.isOfficialProfileComplete) return false;
    if (!kw) return true;
    const isAlum = ['ALUMNI', 'SC_ALUMNI'].includes(u.category);
    const mstGen = isAlum ? getAlumniMstGenCode(u) : '';
    const thaiTags = isAlum ? formatAlumniThaiTags(u) : '';
    const text = `${u.std_id} ${u.fullName} ${u.fullNameEn} ${u.level} ${mstGen} ${thaiTags} ${u.room} ${u.plan}`.toLowerCase();
    return text.includes(kw);
  });

  const displaySlice = filtered.slice(0, 100);
  if (displaySlice.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="6" class="p-8 text-center text-gray-400 font-bold">ไม่พบบัญชีที่ตรงกับเงื่อนไขการค้นหา</td></tr>';
  } else {
    const catBadgeMap = {
      STAFF: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      SC_ALUMNI: 'bg-amber-50 text-amber-800 border-amber-200',
      SC: 'bg-purple-100 text-mstPurple border-purple-200',
      ALUMNI: 'bg-slate-100 text-slate-700 border-slate-200',
      STUDENT: 'bg-blue-50 text-blue-700 border-blue-200'
    };
    const catLabelMap = {
      STAFF: 'ครู/บุคลากร',
      SC_ALUMNI: 'ศิษย์เก่าสภานักเรียน',
      SC: 'สภานักเรียน',
      ALUMNI: 'ศิษย์เก่า',
      STUDENT: 'นักเรียน'
    };

    tbody.innerHTML = displaySlice
      .map((u) => {
        const safeUid = escapeHTML(u.lineUserId);
        const badgeStyle = catBadgeMap[u.category] || catBadgeMap.STUDENT;
        const mstGen = ['ALUMNI', 'SC_ALUMNI'].includes(u.category) ? getAlumniMstGenCode(u) : '';
        let levelDisplay = u.room && u.room !== '-' ? `${u.level}/${u.room}` : u.level;
        if (u.category === 'STAFF') {
          levelDisplay = 'ครู/บุคลากร';
        } else if (u.category === 'SC_ALUMNI' || u.category === 'ALUMNI') {
          levelDisplay = formatAlumniThaiTags(u);
        }

        const cardBadge = u.isOfficialProfileComplete
          ? `<button type="button" data-action="view-card" data-line-uid="${safeUid}" class="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer"><i class="fa-solid fa-id-card mr-1"></i>ออกบัตรแล้ว${u.photoUpdatedYear ? ` (${escapeHTML(u.photoUpdatedYear)})` : ''}</button>`
          : '<span class="bg-amber-50 text-amber-700 border border-amber-200 px-2.5 py-1 rounded-full text-[11px] font-bold">ยังไม่ครบ</span>';

        return `
          <tr class="hover:bg-gray-50 transition">
            <td class="p-4">
              <div class="font-mono font-black text-mstPurple text-xs">${escapeHTML(u.std_id)}</div>
              <div class="text-[10px] text-gray-400 font-medium mt-0.5">${escapeHTML(u.linkedAt || '-')}</div>
            </td>
            <td class="p-4">
              <div class="font-bold text-gray-800">${escapeHTML(u.fullName)}</div>
              <div class="text-[11px] font-mono text-gray-500">${escapeHTML(u.fullNameEn || 'ยังไม่ระบุชื่ออังกฤษ')}</div>
            </td>
            <td class="p-4 text-center">
              <span class="inline-flex flex-col items-center gap-0.5">
                <span class="border px-2.5 py-0.5 rounded-full text-[10px] font-black ${badgeStyle}">${escapeHTML(catLabelMap[u.category] || u.role)}</span>
                <span class="text-xs font-bold text-gray-700">${escapeHTML(levelDisplay)}</span>
              </span>
            </td>
            <td class="p-4 text-gray-600 text-xs font-medium">${escapeHTML(u.plan || '-')}</td>
            <td class="p-4 text-center">${cardBadge}</td>
            <td class="p-4 text-center">
              <div class="inline-flex items-center gap-1">
                <button type="button" data-action="edit-connected" data-line-uid="${safeUid}" class="text-blue-600 hover:bg-blue-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="แก้ไขชื่ออังกฤษ/แผน/รุ่น">
                  <i class="fa-solid fa-pen"></i>
                </button>
                ${
                  u.photoUpdatedYear
                    ? `<button type="button" data-action="reset-photo-lock" data-line-uid="${safeUid}" class="text-mstPurple hover:bg-amber-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="ปลดล็อกสิทธิ์เปลี่ยนรูปประจำปี"><i class="fa-solid fa-unlock-keyhole"></i></button>`
                    : ''
                }
                <button type="button" data-action="unlink-connected" data-line-uid="${safeUid}" class="text-red-500 hover:bg-red-50 px-2.5 py-1.5 rounded-lg text-xs font-bold transition" title="ยกเลิกการผูกบัญชี LINE">
                  <i class="fa-solid fa-link-slash"></i>
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }
  safeSetText(
    document.getElementById('directoryFooterNote'),
    `แสดง ${displaySlice.length.toLocaleString()} จากทั้งหมด ${filtered.length.toLocaleString()} บัญชี`
  );
}

function openConnectedEditModal(lineUserId) {
  const u = allConnectedCache.find((x) => x.lineUserId === lineUserId);
  if (!u) return;

  const isStaff = u.category === 'STAFF';
  const planChoices = isStaff ? STAFF_DEPT_OPTIONS : PLAN_OPTIONS;
  const currentPlan = u.plan || (isStaff ? 'บุคลากร' : 'ห้องเรียนทั่วไป');
  const isAlum = ['ALUMNI', 'SC_ALUMNI'].includes(u.category);
  const thaiTags = isAlum ? formatAlumniThaiTags(u) : '';
  const levelSummary =
    thaiTags && thaiTags !== String(u.level || '').toUpperCase()
      ? `${thaiTags} (${u.level})`
      : u.level;

  window.Swal?.fire({
    title: `แก้ไขบัญชี ${escapeHTML(u.std_id)}`,
    html: `
      <div class="text-left space-y-3 mt-3 text-sm">
        <div class="bg-purple-50 p-3 rounded-xl border border-purple-100 text-xs">
          <p class="font-black text-mstDark">${escapeHTML(u.fullName)}</p>
          <p class="text-gray-500 mt-0.5">ระดับชั้น/รุ่นปัจจุบัน: <b>${escapeHTML(levelSummary)}</b></p>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">ชื่อ (ภาษาอังกฤษ)</label>
            <input id="sw-dirFnameEn" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white uppercase outline-none focus:border-mstPurple" value="${escapeHTML(u.fname_en || '')}">
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-500 mb-1">นามสกุล (ภาษาอังกฤษ)</label>
            <input id="sw-dirLnameEn" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white uppercase outline-none focus:border-mstPurple" value="${escapeHTML(u.lname_en || '')}">
          </div>
        </div>
        ${
          !isStaff
            ? `<div>
                 <label class="block text-xs font-bold text-gray-500 mb-1">ระดับชั้น / รุ่น (เช่น ม.6, END 68, SC67)</label>
                 <input id="sw-dirLevel" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white outline-none focus:border-mstPurple" value="${escapeHTML(u.level || '')}">
               </div>`
            : ''
        }
        <div>
          <label class="block text-xs font-bold text-gray-500 mb-1">${isStaff ? 'กลุ่มสาระ / หน่วยงาน' : 'แผนการเรียน'}</label>
          <select id="sw-dirPlan" class="w-full border border-gray-200 rounded-xl p-2.5 font-bold bg-white text-xs sm:text-sm">
            ${planChoices.map((p) => `<option value="${escapeHTML(p)}" ${currentPlan === p ? 'selected' : ''}>${escapeHTML(p)}</option>`).join('')}
            ${!planChoices.includes(currentPlan) ? `<option value="${escapeHTML(currentPlan)}" selected>${escapeHTML(currentPlan)}</option>` : ''}
          </select>
        </div>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: 'บันทึกการแก้ไข',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#4C1D95',
    preConfirm: () => ({
      fname_en: (document.getElementById('sw-dirFnameEn')?.value || '').trim(),
      lname_en: (document.getElementById('sw-dirLnameEn')?.value || '').trim(),
      level: document.getElementById('sw-dirLevel')?.value?.trim(),
      plan: (document.getElementById('sw-dirPlan')?.value || '').trim()
    })
  }).then(async (r) => {
    if (!r.isConfirmed) return;
    window.Swal?.fire({
      title: 'กำลังอัปเดตข้อมูล...',
      allowOutsideClick: false,
      didOpen: () => window.Swal.showLoading()
    });
    const res = await callCoreApi({
      action: 'manageConnectedAccount',
      subAction: 'updateInfo',
      lineUserId,
      ...r.value
    });
    if (!res || res.isSessionExpired) return;
    if (res.status === 'success') {
      await loadCoreDashboard(true);
      window.Swal?.fire('สำเร็จ', res.message, 'success');
    } else {
      window.Swal?.fire('ผิดพลาด', res.message || 'ไม่สามารถบันทึกได้', 'error');
    }
  });
}

async function handleResetPhotoLock(lineUserId) {
  const u = allConnectedCache.find((x) => x.lineUserId === lineUserId);
  const cf = await window.Swal?.fire({
    icon: 'question',
    title: 'ปลดล็อกสิทธิ์เปลี่ยนรูปถ่ายติดบัตร?',
    text: `อนุญาตให้ ${u ? `${u.fullName} (${u.std_id})` : 'บัญชีนี้'} อัปโหลดรูปถ่ายติดบัตรใหม่ได้ทันทีในปีการศึกษานี้`,
    showCancelButton: true,
    confirmButtonColor: '#4C1D95',
    confirmButtonText: 'ปลดล็อกทันที',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;

  window.Swal?.fire({
    title: 'กำลังปลดล็อก...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });
  const res = await callCoreApi({
    action: 'manageConnectedAccount',
    subAction: 'resetPhotoLock',
    lineUserId
  });
  if (!res || res.isSessionExpired) return;
  if (res.status === 'success') {
    await loadCoreDashboard(true);
    window.Swal?.fire('สำเร็จ', res.message, 'success');
  } else {
    window.Swal?.fire('ผิดพลาด', res.message || 'เกิดข้อผิดพลาด', 'error');
  }
}

async function handleUnlinkConnected(lineUserId) {
  const u = allConnectedCache.find((x) => x.lineUserId === lineUserId);
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: 'ยกเลิกการผูกบัญชี LINE นี้?',
    text: `ระบบจะถอดการเชื่อมต่อของ ${u ? `${u.fullName} (${u.std_id})` : 'บัญชีนี้'} ออกจาก LIFF_Users เพื่อให้สามารถไปผูกกับบัญชี LINE ใหม่ได้ (ไม่ลบรายชื่อนักเรียนใน Students_All)`,
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    confirmButtonText: 'ยกเลิกการผูกบัญชี',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;

  window.Swal?.fire({
    title: 'กำลังยกเลิกการผูกบัญชี...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });
  const res = await callCoreApi({
    action: 'manageConnectedAccount',
    subAction: 'unlinkAccount',
    lineUserId
  });
  if (!res || res.isSessionExpired) return;
  if (res.status === 'success') {
    await loadCoreDashboard(true);
    window.Swal?.fire('สำเร็จ', res.message, 'success');
  } else {
    window.Swal?.fire('ผิดพลาด', res.message || 'เกิดข้อผิดพลาด', 'error');
  }
}

const CODE128B_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112'
];

function generateCode128BSvg(rawText) {
  const safeText = String(rawText || '00000')
    .trim()
    .replace(/[^\x20-\x7E]/g, '') || '00000';

  const codes = [104];
  for (let i = 0; i < safeText.length; i++) {
    codes.push(safeText.charCodeAt(i) - 32);
  }
  let checksum = 104;
  for (let i = 1; i < codes.length; i++) {
    checksum += codes[i] * i;
  }
  codes.push(checksum % 103);
  codes.push(106);

  const quietZone = 8;
  let cursorX = quietZone;
  const bars = [];
  codes.forEach((codeVal) => {
    const pattern = CODE128B_PATTERNS[codeVal] || CODE128B_PATTERNS[0];
    for (let j = 0; j < pattern.length; j++) {
      const width = Number(pattern[j]);
      if (j % 2 === 0) {
        bars.push(`<rect x="${cursorX}" y="0" width="${width}" height="64" fill="#0F172A"/>`);
      }
      cursorX += width;
    }
  });
  const totalWidth = cursorX + quietZone;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} 64" preserveAspectRatio="none" shape-rendering="crispEdges" class="mst-barcode-svg" role="img" aria-label="Barcode ${escapeHTML(safeText)}">${bars.join('')}</svg>`;
}

function resolveCoreCardPhotoSrc(rawUrl, userObj = {}) {
  const fallback = resolveDefaultAvatar(userObj);
  const s = String(rawUrl || '').trim();
  if (!s) return fallback;
  if (s.includes('/api/media?t=')) return s;
  const fid = extractDriveFileId(s);
  if (fid) return `/api/media?id=${encodeURIComponent(fid)}`;
  if (/^https?:\/\//i.test(s) || s.startsWith('/')) return s;
  return fallback;
}

function formatCoreCardNameNoPrefix(u) {
  const f = String(u?.fname || '').trim();
  const l = String(u?.lname || '').trim();
  if (f && l) return `${f} ${l}`;
  return String(u?.fullName || '-')
    .replace(/^(ว่าที่\s*ร\.ต\.|ดร\.|นางสาว|น\.ส\.|นาย|นาง|ด\.ช\.|ด\.ญ\.)\s*/i, '')
    .trim() || '-';
}

function openDigitalIdCardViewer(targetUser) {
  if (!targetUser) return;
  const viewer = document.getElementById('coreIdCardViewer');
  const inner = document.getElementById('coreCardInner');
  const rawBox = document.getElementById('coreRawPortraitBox');
  if (!viewer || !inner) return;

  inner.classList.remove('is-flipped');
  rawBox?.classList.toggle('hidden', window.innerWidth < 1024);

  const cat = String(targetUser.category || 'STUDENT').toUpperCase();
  const lvl = String(targetUser.level || '').trim();
  const rm = String(targetUser.room || '').trim();
  const plan = String(targetUser.plan || '').trim();
  const stdId = String(targetUser.std_id || '-').trim();
  const fullNameNoPrefix = formatCoreCardNameNoPrefix(targetUser);
  const fullNameEn =
    String(targetUser.fullNameEn || '').trim() ||
    `${targetUser.fname_en || ''} ${targetUser.lname_en || ''}`.trim().toUpperCase() ||
    '-';

  let themeClass = 'mst-card-theme-student';
  let roleBadge = 'นักเรียน';
  let subline = '-';
  let detailStatus = '-';

  if (cat === 'STAFF') {
    themeClass = 'mst-card-theme-staff';
    roleBadge = 'ครู / บุคลากร';
    subline = plan && plan !== '-' ? plan : 'ครู / บุคลากร';
    detailStatus = 'ครู / บุคลากร';
  } else if (cat === 'SC_ALUMNI') {
    themeClass = 'mst-card-theme-sc-alumni';
    roleBadge = 'ศิษย์เก่าสภานักเรียน';
    const genTags = formatAlumniThaiTags(targetUser);
    subline = genTags ? `ศิษย์เก่า • ${genTags}` : 'ศิษย์เก่า';
    detailStatus = subline;
  } else if (cat === 'ALUMNI') {
    themeClass = 'mst-card-theme-alumni';
    roleBadge = 'ศิษย์เก่า';
    const genTags = formatAlumniThaiTags(targetUser);
    subline = genTags ? `ศิษย์เก่า • ${genTags}` : 'ศิษย์เก่า';
    detailStatus = subline;
  } else {
    themeClass = cat === 'SC' ? 'mst-card-theme-sc' : 'mst-card-theme-student';
    roleBadge = cat === 'SC' ? 'สภานักเรียน' : 'นักเรียน';
    const classRoom = rm && rm !== '-' ? `${lvl}/${rm}` : lvl;
    const cleanPlan = !plan || plan === '-' || plan === 'ห้องเรียนทั่วไป'
      ? 'ทั่วไป'
      : plan.replace(/^ห้องเรียนพิเศษ\s*:?\s*/, '').replace(/^แผนการเรียน\s*:?\s*/, '').trim();
    subline = cleanPlan ? `${classRoom} • ${cleanPlan}` : classRoom;
    detailStatus = `กำลังศึกษา • ${classRoom}`;
  }

  const allThemes = [
    'mst-card-theme-student',
    'mst-card-theme-sc',
    'mst-card-theme-sc-alumni',
    'mst-card-theme-staff',
    'mst-card-theme-alumni'
  ];
  ['coreCardFront', 'coreCardBack'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove(...allThemes);
    el.classList.add(themeClass);
  });

  const photoSrc = resolveCoreCardPhotoSrc(targetUser.officialPhotoUrl, targetUser);
  const avatarImg = document.getElementById('coreCardAvatar');
  const rawPortraitImg = document.getElementById('coreRawPortraitImg');
  if (avatarImg) avatarImg.src = photoSrc;
  if (rawPortraitImg) rawPortraitImg.src = photoSrc;

  safeSetText(document.getElementById('coreCardFullName'), fullNameNoPrefix);
  safeSetText(document.getElementById('coreCardFullNameEn'), fullNameEn);
  safeSetText(document.getElementById('coreCardSubline'), subline);
  safeSetText(document.getElementById('coreCardStdId'), stdId);
  safeSetText(document.getElementById('coreCardRoleBadge'), roleBadge);

  const barcodeEl = document.getElementById('coreCardBarcode');
  if (barcodeEl) barcodeEl.innerHTML = generateCode128BSvg(stdId);
  safeSetText(document.getElementById('coreCardBackCode'), stdId);

  safeSetText(
    document.getElementById('coreCardPhotoYear'),
    targetUser.photoUpdatedYear ? `อัปเดตรูปล่าสุด พ.ศ. ${targetUser.photoUpdatedYear}` : ''
  );
  safeSetText(document.getElementById('coreCardDetailId'), stdId);
  safeSetText(document.getElementById('coreCardDetailName'), targetUser.fullName || fullNameNoPrefix);
  safeSetText(document.getElementById('coreCardDetailNameEn'), fullNameEn);
  safeSetText(document.getElementById('coreCardDetailPlan'), plan || '-');
  safeSetText(document.getElementById('coreCardDetailStatus'), detailStatus);

  viewer.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
}

function closeDigitalIdCardViewer() {
  document.getElementById('coreIdCardViewer')?.classList.add('hidden');
  document.body.classList.remove('overflow-hidden');
}

function openDigitalIdCardByKey({ lineUserId = '', stdId = '' } = {}) {
  let target = null;
  if (lineUserId) {
    target = allConnectedCache.find((u) => u.lineUserId === lineUserId);
  }
  if (!target && stdId) {
    const clean = String(stdId).trim().toLowerCase();
    target = allConnectedCache.find((u) => String(u.std_id || '').trim().toLowerCase() === clean);
  }
  if (!target) {
    window.Swal?.fire('ไม่พบข้อมูลบัตร', 'ยังไม่มีข้อมูลบัตรดิจิทัลของบัญชีนี้ในระบบ', 'info');
    return;
  }
  openDigitalIdCardViewer(target);
}

function logoutCore() {
  AdminSSO.clearSession();
  window.location.reload();
}

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();

  // รองรับเปิดตรงเข้าแท็บผ่าน Hash (#students, #staff, #directory)
  const initialHash = window.location.hash.replace('#', '').trim();
  if (['students', 'staff', 'directory'].includes(initialHash)) {
    switchCoreTab(initialHash);
  }

  document.querySelectorAll('.core-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchCoreTab(btn.dataset.coreTab));
  });

  document.getElementById('btnLogoutCore')?.addEventListener('click', logoutCore);
  document.getElementById('btnRefreshCore')?.addEventListener('click', () => loadCoreDashboard(false));
  document.getElementById('btnSyncSchoolWeb')?.addEventListener('click', syncFromSchoolWebsite);
  document.getElementById('btnUploadExcelCore')?.addEventListener('click', uploadExcelToCoreDB);
  document.getElementById('btnOpenUpsertNew')?.addEventListener('click', () => openUpsertModal(null));
  document.getElementById('btnOpenStaffNew')?.addEventListener('click', () => openStaffModal(null));

  // ตัวกรองแท็บ 1: นักเรียนปัจจุบัน
  document.getElementById('searchKeyword')?.addEventListener('input', renderFilteredStudents);
  document.getElementById('filterGrade')?.addEventListener('change', renderFilteredStudents);
  document.getElementById('filterStudentLink')?.addEventListener('change', renderFilteredStudents);

  document.getElementById('studentTableBody')?.addEventListener('click', (e) => {
    const cardBtn = e.target.closest('button[data-action="view-card"]');
    if (cardBtn) return openDigitalIdCardByKey({ stdId: cardBtn.dataset.stdId });
    const editBtn = e.target.closest('button[data-action="edit-student"]');
    if (editBtn) return openUpsertModalById(editBtn.dataset.stdId);
    const delBtn = e.target.closest('button[data-action="delete-student"]');
    if (delBtn) confirmDeleteStudent(delBtn.dataset.stdId);
  });

  // ตัวกรองแท็บ 2: ครู / บุคลากร
  document.getElementById('staffSearchKeyword')?.addEventListener('input', renderFilteredStaff);
  document.getElementById('filterStaffDept')?.addEventListener('change', renderFilteredStaff);
  document.getElementById('filterStaffStatus')?.addEventListener('change', renderFilteredStaff);

  document.getElementById('staffTableBody')?.addEventListener('click', (e) => {
    const cardBtn = e.target.closest('button[data-action="view-card"]');
    if (cardBtn) return openDigitalIdCardByKey({ stdId: cardBtn.dataset.stdId });
    const editBtn = e.target.closest('button[data-action="edit-staff"]');
    if (editBtn) {
      const target = allStaffCache.find((s) => s.id === editBtn.dataset.staffId);
      if (target) openStaffModal(target);
      return;
    }
    const togBtn = e.target.closest('button[data-action="toggle-staff"]');
    if (togBtn) return handleToggleStaffStatus(togBtn.dataset.staffId, togBtn.dataset.status);
    const delBtn = e.target.closest('button[data-action="delete-staff"]');
    if (delBtn) handleDeleteStaff(delBtn.dataset.staffId);
  });

  // ตัวกรองแท็บ 3: ศิษย์เก่า & บัญชีที่ผูก LINE
  document.getElementById('dirSearchKeyword')?.addEventListener('input', renderFilteredDirectory);
  document.getElementById('filterDirCategory')?.addEventListener('change', renderFilteredDirectory);
  document.getElementById('filterDirCardStatus')?.addEventListener('change', renderFilteredDirectory);

  document.getElementById('directoryTableBody')?.addEventListener('click', (e) => {
    const cardBtn = e.target.closest('button[data-action="view-card"]');
    if (cardBtn) return openDigitalIdCardByKey({ lineUserId: cardBtn.dataset.lineUid });
    const editBtn = e.target.closest('button[data-action="edit-connected"]');
    if (editBtn) return openConnectedEditModal(editBtn.dataset.lineUid);
    const resetBtn = e.target.closest('button[data-action="reset-photo-lock"]');
    if (resetBtn) return handleResetPhotoLock(resetBtn.dataset.lineUid);
    const unlinkBtn = e.target.closest('button[data-action="unlink-connected"]');
    if (unlinkBtn) handleUnlinkConnected(unlinkBtn.dataset.lineUid);
  });

  // ควบคุมหน้าจอบัตรดิจิทัลเต็มจอ (พลิกบัตร / ดูรูปหน้าตรง / ปิดหน้าจอ)
  const toggleCoreCardFlip = () => {
    document.getElementById('coreCardInner')?.classList.toggle('is-flipped');
  };
  document.getElementById('coreCardScene')?.addEventListener('click', toggleCoreCardFlip);
  document.getElementById('btnFlipCoreCard')?.addEventListener('click', toggleCoreCardFlip);
  document.getElementById('btnCloseCoreCardViewer')?.addEventListener('click', closeDigitalIdCardViewer);
  document.getElementById('btnInspectRawPortrait')?.addEventListener('click', () => {
    document.getElementById('coreRawPortraitBox')?.classList.toggle('hidden');
  });
  document.getElementById('btnHideRawPortrait')?.addEventListener('click', () => {
    document.getElementById('coreRawPortraitBox')?.classList.add('hidden');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('coreIdCardViewer')?.classList.contains('hidden')) {
      closeDigitalIdCardViewer();
    }
  });

  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    sessionStorage.setItem(ADMIN_TOKEN_KEY, ssoSession.idToken);
    loadCoreDashboard();
    return;
  }

  const savedToken = sessionStorage.getItem(ADMIN_TOKEN_KEY);
  if (savedToken && !isJwtExpired(savedToken)) {
    loadCoreDashboard();
  }
});