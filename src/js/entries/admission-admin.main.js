/**
 * @file admission-admin.main.js
 * @description Entry Point สำหรับหน้าจัดการระบบรับสมัครสภานักเรียน (/admission/admin_admission.html)
 * Workflow 5 ขั้นตอน + จัดตารางสัมภาษณ์หลายวันอัตโนมัติ + ส่งออก Excel แยกวัน/ใบเซ็นชื่อ + ตั้งค่า LINE OpenChat
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { AdmissionService } from '../services/admission.service.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  setBtnLoading,
  resetBtnLoading,
  setBtnSuccess,
  renderTableSkeleton,
  runOptimisticUpdate,
  bumpBadge,
  attachHoldToConfirm,
  showUndoToast,
  enhanceQuantitySteppers,
  initPullToRefresh,
  parseJwtPayload,
  isJwtExpired,
  initWebViewGuard
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const SVG_ICONS = Object.freeze({
  photo: '<i class="fa-regular fa-image text-blue-600"></i>',
  pdf: '<i class="fa-regular fa-file-pdf text-red-600"></i>',
  target: '<i class="fa-solid fa-bolt text-blue-700 text-[10px]"></i>'
});

const ALLOWED_STATUSES = Object.freeze([
  '--- สถานะเริ่มต้น ---',
  'รอตรวจสอบ',
  '--- หลังจากพิมพ์ใบสมัครแล้วเริ่มปรับสถานะได้ตามด้านล่าง ---',
  'พิมพ์ใบสมัครแล้ว',
  'กลุ่มที่ 1: หลังตรวจสอบแล้วเอกสารไม่เรียบร้อย ---',
  'เอกสารไม่เรียบร้อย (ไม่ได้แนบผลการเรียน)',
  'เอกสารไม่เรียบร้อย (ไม่มีความคิดเห็นของหัวหน้าระดับ)',
  'เอกสารไม่เรียบร้อย (ไม่มีความคิดเห็นของครูที่ปรึกษา)',
  'เอกสารไม่เรียบร้อย (ไม่มีความคิดเห็นของผู้ปกครอง)',
  'กลุ่มที่ 2: หลังตรวจสอบแล้วเอกสารถูกต้องสมบูรณ์ ---',
  'ส่งใบสมัครเรียบร้อย',
  'สำคัญ: สถานะด้านล่างตั้งได้เพียง 1 คนเท่านั้น ---',
  'ประธานนักเรียน',
  '--- อย่าลืมเปลี่ยนของผู้ชนะการเลือกตั้งประธานนักเรียน ---',
  '--- สถานะการยืนยันสิทธิ์และผลการคัดเลือก ---',
  'ยืนยันสมัครต่อ',
  'สละสิทธิ์การสมัคร',
  'ขาดสอบ',
  'ผ่านการคัดเลือก',
  'ไม่ผ่านการคัดเลือก'
]);

let allApplications = [];
let cachedSettings = {};
let interviewScheduleDays = [];
let selectedPreviewDayFilter = 'all';
let selectedViewYear = '';
let currentSortCol = 'appNumber';
let isSortDesc = true;

function showInlineLoader(text) {
  safeSetText(document.getElementById('globalBottomLoaderText'), text || 'กำลังดำเนินการ...');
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

function updateNavTime() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateStr = now.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
  const el = document.getElementById('navDateTimeDisplay');
  if (el) {
    el.innerHTML = `<i class="fa-regular fa-clock text-purple-500"></i> ${escapeHTML(dateStr)} เวลา ${escapeHTML(timeStr)} น.`;
  }
  if (Object.keys(cachedSettings).length > 0) {
    updateLiveStatusBadge(cachedSettings);
  }
}

function switchWorkflowStep(stepKey) {
  document.querySelectorAll('.step-panel').forEach((panel) => {
    const isTarget = panel.id === `stepPanel_${stepKey}`;
    panel.classList.toggle('hidden', !isTarget);
  });

  document.querySelectorAll('#workflowStepNav .step-nav-btn').forEach((btn) => {
    const isAct = btn.dataset.stepTab === stepKey;
    const numEl = btn.querySelector('.step-num');
    if (isAct) {
      btn.className =
        'step-nav-btn text-left p-3 rounded-xl border border-zinc-950 bg-zinc-950 text-white transition flex items-center gap-2.5';
      if (numEl) numEl.className = 'step-num w-7 h-7 rounded-full flex items-center justify-center font-extrabold text-xs shrink-0 bg-white/15 text-amber-300';
    } else {
      btn.className =
        'step-nav-btn text-left p-3 rounded-xl border border-transparent bg-white hover:border-zinc-300 text-zinc-700 transition flex items-center gap-2.5';
      if (numEl) numEl.className = 'step-num w-7 h-7 rounded-full flex items-center justify-center font-extrabold text-xs shrink-0 bg-zinc-100 text-zinc-600';
    }
  });

  if (stepKey === 'step3') {
    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();
  }
}

function forceBounceToAdmAdminLogin(msg) {
  AdminSSO.clearSession();
  hideInlineLoader();
  document.getElementById('previewScoresModal')?.classList.add('hidden');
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
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุหรือไม่มีสิทธิ์เข้าถึง',
    text: msg || 'กรุณาเข้าสู่ระบบผู้ดูแลระบบใหม่อีกครั้ง',
    confirmButtonColor: '#6A1B9A'
  });
}

async function apiCall(payload) {
  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_LOGIN, ssoSession.email);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN, ssoSession.idToken);
  }
  const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN) || '';
  if (isJwtExpired(idToken)) {
    forceBounceToAdmAdminLogin();
    return { status: 'error', isSessionExpired: true };
  }
  const data = await AdmissionService.callAdminApi(payload);
  if (data?.isSessionExpired) {
    forceBounceToAdmAdminLogin(data.message);
  }
  return data;
}

// ==========================================================================
// ตัวคำนวณตารางสัมภาษณ์หลายวัน (สูตรเดียวกับ Worker 100%)
// ==========================================================================
function hhmmToMinutes(str) {
  const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number.parseInt(m[1], 10);
  const min = Number.parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function minutesToHhmm(totalMin) {
  const safe = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

function formatThaiDateOnly(yyyyMmDd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(yyyyMmDd || '').trim())) return String(yyyyMmDd || '-');
  try {
    const d = new Date(`${yyyyMmDd}T12:00:00+07:00`);
    return new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(d);
  } catch {
    return yyyyMmDd;
  }
}

function formatShortDateSheetName(yyyyMmDd, dayIdx) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(yyyyMmDd || ''))) return `วันที่ ${dayIdx}`;
  try {
    const d = new Date(`${yyyyMmDd}T12:00:00+07:00`);
    const shortD = new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      day: 'numeric',
      month: 'short'
    }).format(d);
    return `วันที่ ${dayIdx} (${shortD})`.slice(0, 31);
  } catch {
    return `วันที่ ${dayIdx}`;
  }
}

function getSelectedViewYear() {
  return (
    selectedViewYear ||
    document.getElementById('viewAcademicYearSelect')?.value.trim() ||
    document.getElementById('academicYearInput')?.value.trim() ||
    String(cachedSettings.CurrentAcademicYear || new Date().getFullYear() + 543)
  );
}

function getCurrentYearSuffix() {
  const yr = getSelectedViewYear();
  return yr.length >= 2 ? yr.slice(-2) : '';
}

function populateAcademicYearDropdowns(activeYear, applications) {
  const currentBE = new Date().getFullYear() + 543;
  const activeNum = Number.parseInt(activeYear, 10) || currentBE;
  const yearsSet = new Set();

  for (let y = currentBE - 2; y <= currentBE + 3; y++) yearsSet.add(String(y));
  yearsSet.add(String(activeNum));
  yearsSet.add(String(activeNum + 1));

  (applications || []).forEach((app) => {
    const rawY = String(app.academicYear || '').trim();
    if (/^25\d{2}$/.test(rawY)) yearsSet.add(rawY);
    const m = String(app.appNumber || '').match(/MSTSC(\d{2})/);
    if (m && m[1]) yearsSet.add(`25${m[1]}`);
  });

  const sortedYears = Array.from(yearsSet).sort((a, b) => Number(b) - Number(a));
  const activeStr = String(activeNum);
  if (!selectedViewYear || !sortedYears.includes(selectedViewYear)) {
    selectedViewYear = activeStr;
  }

  const settingSel = document.getElementById('academicYearInput');
  if (settingSel) {
    settingSel.innerHTML = sortedYears
      .map((y) => `<option value="${y}" ${y === activeStr ? 'selected' : ''}>ปีการศึกษา ${y}</option>`)
      .join('');
    settingSel.value = activeStr;
  }

  const navSel = document.getElementById('viewAcademicYearSelect');
  if (navSel) {
    navSel.innerHTML = sortedYears
      .map((y) => {
        const tag = y === activeStr ? ' (ปีปัจจุบัน)' : ' (ย้อนหลัง)';
        return `<option value="${y}" ${y === selectedViewYear ? 'selected' : ''}>ปีการศึกษา ${y}${tag}</option>`;
      })
      .join('');
    navSel.value = selectedViewYear;
  }

  updateArchiveYearBanner();
}

function updateArchiveYearBanner() {
  const activeStr = String(cachedSettings.CurrentAcademicYear || '').trim();
  const viewStr = getSelectedViewYear();
  const banner = document.getElementById('archiveYearBanner');
  const txt = document.getElementById('archiveYearBannerText');
  if (!banner) return;

  const isViewingArchive = Boolean(activeStr && viewStr && viewStr !== activeStr);
  banner.classList.toggle('hidden', !isViewingArchive);
  if (isViewingArchive && txt) {
    safeSetText(
      txt,
      `กำลังดูข้อมูลของปีการศึกษา ${viewStr} (ปีที่เปิดรับสมัครจริงปัจจุบันคือ พ.ศ. ${activeStr} • ข้อมูลปีเก่าถูกเก็บไว้อย่างปลอดภัย)`
    );
  }
}

async function openStartNewAcademicYearWizard() {
  const activeNum = Number.parseInt(cachedSettings.CurrentAcademicYear, 10) || new Date().getFullYear() + 543;
  const suggestedNext = String(activeNum + 1);

  const { value: formVal } = await window.Swal.fire({
    title: 'เปิดรอบรับสมัครปีการศึกษาใหม่',
    html: `
      <div class="text-left text-xs space-y-3 mt-2">
        <div class="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-900 leading-relaxed">
          <p class="font-black"><i class="fa-solid fa-shield-halved mr-1"></i> ปลอดภัย 100% — ไม่ลบข้อมูลปีเก่า</p>
          <p class="mt-0.5">รายชื่อผู้สมัคร ใบสมัคร PDF และคะแนนปี <b>${activeNum}</b> จะยังอยู่ครบ ย้อนกลับมาเลือกดูได้ตลอดจากปุ่มปีการศึกษาด้านบน</p>
        </div>
        <div>
          <label class="block font-bold text-gray-700 mb-1">เลือกปีการศึกษาใหม่ที่ต้องการเปิดรับ (พ.ศ.)</label>
          <select id="swal-new-year" class="w-full border border-purple-300 rounded-xl p-2.5 text-sm font-black text-purple-900 bg-white">
            ${[activeNum + 1, activeNum + 2, activeNum + 3, activeNum]
              .map((y) => `<option value="${y}" ${String(y) === suggestedNext ? 'selected' : ''}>ปีการศึกษา ${y} (รหัสใบสมัคร MSTSC${String(y).slice(-2)}...)</option>`)
              .join('')}
          </select>
        </div>
        <label class="flex items-start gap-2 bg-purple-50 p-3 rounded-xl border border-purple-100 cursor-pointer">
          <input type="checkbox" id="swal-reset-cycle" checked class="mt-0.5 accent-purple-700">
          <span class="text-gray-700 leading-relaxed"><b>ล้างการตั้งค่ารอบเก่าให้พร้อมเริ่มปีใหม่:</b> ล้างตารางวันสัมภาษณ์เก่า, ปิดลิงก์ LINE OpenChat เก่า และตั้งสถานะปิดระบบชั่วคราวไว้ก่อน (เพื่อให้กรอกวันเวลาใหม่ก่อนเปิดจริง)</span>
        </label>
      </div>
    `,
    showCancelButton: true,
    confirmButtonColor: '#6D28D9',
    cancelButtonColor: '#9ca3af',
    confirmButtonText: 'ยืนยันเปิดรอบปีใหม่',
    cancelButtonText: 'ยกเลิก',
    preConfirm: () => ({
      newYear: document.getElementById('swal-new-year')?.value || suggestedNext,
      resetCycle: Boolean(document.getElementById('swal-reset-cycle')?.checked)
    })
  });

  if (!formVal) return;

  showInlineLoader(`กำลังเปิดรอบรับสมัครปีการศึกษา ${formVal.newYear}...`);
  try {
    const payload = {
      action: 'updateSettings',
      CurrentAcademicYear: formVal.newYear
    };

    if (formVal.resetCycle) {
      payload.SystemStatus = 'closed';
      payload.InterviewScheduleJson = '[]';
      payload.InterviewStartTime = '';
      payload.OpenChatEnabled = false;
      payload.OpenChatUrl = '';
      payload.OpenChatName = `กลุ่มประสานงานผู้สมัครปี ${formVal.newYear}`;
    }

    const res = await apiCall(payload);
    hideInlineLoader();
    if (!res || res.isSessionExpired || res.status !== 'success') {
      window.Swal?.fire('เกิดข้อผิดพลาด', res?.message || 'ไม่สามารถเปลี่ยนปีการศึกษาได้', 'error');
      return;
    }

    selectedViewYear = formVal.newYear;
    await loadData(null);
    switchWorkflowStep('step1');
    window.Swal?.fire({
      icon: 'success',
      title: `สลับเป็นปีการศึกษา ${formVal.newYear} แล้ว`,
      text: formVal.resetCycle
        ? 'ระบบตั้งสถานะปิดรับชั่วคราวไว้ให้แล้ว กรุณากรอกวันเวลาเปิด-ปิดรับสมัครและลิงก์ OpenChat ของปีใหม่แล้วกดบันทึก'
        : 'พร้อมใช้งานปีการศึกษาใหม่เรียบร้อยแล้ว',
      confirmButtonColor: '#6D28D9'
    });
  } catch {
    hideInlineLoader();
    window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  }
}

function getRoomNum(roomStr) {
  const s = String(roomStr || '').trim();
  if (!s) return 999;
  const slashIdx = s.lastIndexOf('/');
  const target = slashIdx !== -1 ? s.slice(slashIdx + 1) : s;
  const digits = target.replace(/[^0-9]/g, '');
  const num = Number.parseInt(digits, 10);
  return Number.isNaN(num) ? 999 : num;
}

function getConfirmedAppsCurrentYear() {
  const yearSuffix = getCurrentYearSuffix();
  const list = allApplications.filter((app) => {
    if (yearSuffix && app.appNumber && !String(app.appNumber).replace(/\s/g, '').includes(`MSTSC${yearSuffix}`)) {
      return false;
    }
    const s = String(app.status || '').trim();
    return ['ยืนยันสมัครต่อ', 'ผ่านการคัดเลือก', 'ไม่ผ่านการคัดเลือก', 'ขาดสอบ'].includes(s);
  });

  list.sort((a, b) => {
    const roomA = getRoomNum(a.room);
    const roomB = getRoomNum(b.room);
    if (roomA !== roomB) return roomA - roomB;
    return String(a.studentId || '').localeCompare(String(b.studentId || ''));
  });
  return list;
}

function recalculateQueuesAndSlots() {
  allApplications.forEach((app) => {
    app.queueNumber = null;
    app.interviewSlot = null;
  });

  const confirmedList = getConfirmedAppsCurrentYear();
  confirmedList.forEach((app, idx) => {
    app.queueNumber = idx + 1;
  });

  const validDays = [...interviewScheduleDays]
    .filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || '').trim()))
    .map((d) => ({
      date: String(d.date).trim(),
      startTime: hhmmToMinutes(d.startTime) !== null ? String(d.startTime).trim() : '16:00',
      breakStart: hhmmToMinutes(d.breakStart) !== null ? String(d.breakStart).trim() : '',
      breakEnd: hhmmToMinutes(d.breakEnd) !== null ? String(d.breakEnd).trim() : '',
      capacity: Math.max(1, Number.parseInt(d.capacity, 10) || 20),
      durationMin: Math.max(1, Number.parseInt(d.durationMin, 10) || 5),
      location: String(d.location || '').trim()
    }))
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));

  const defaultLoc = document.getElementById('interviewLocationInput')?.value.trim() || '';

  if (validDays.length === 0) {
    updateInterviewCapacitySummary(confirmedList.length, 0, 0);
    return;
  }

  let dayIdx = 0;
  let usedInDay = 0;
  let cursorMin = hhmmToMinutes(validDays[0].startTime) ?? 960;

  confirmedList.forEach((app) => {
    while (dayIdx < validDays.length && usedInDay >= validDays[dayIdx].capacity) {
      dayIdx += 1;
      usedInDay = 0;
      if (dayIdx < validDays.length) {
        cursorMin = hhmmToMinutes(validDays[dayIdx].startTime) ?? 960;
      }
    }

    if (dayIdx >= validDays.length) {
      app.interviewSlot = {
        dayIndex: 0,
        date: '',
        dateThai: 'เกินโควตาที่ตั้งไว้ (กรุณาเพิ่มวันหรือโควตา)',
        startTime: '',
        endTime: '',
        timeRange: '-',
        durationMin: 0,
        location: defaultLoc,
        isOverflow: true
      };
      return;
    }

    const day = validDays[dayIdx];
    const dur = day.durationMin;
    const bStart = hhmmToMinutes(day.breakStart);
    const bEnd = hhmmToMinutes(day.breakEnd);
    if (bStart !== null && bEnd !== null && bEnd > bStart) {
      if (cursorMin < bEnd && cursorMin + dur > bStart) {
        cursorMin = bEnd;
      }
    }

    const slotStart = minutesToHhmm(cursorMin);
    const slotEnd = minutesToHhmm(cursorMin + dur);
    app.interviewSlot = {
      dayIndex: dayIdx + 1,
      date: day.date,
      dateThai: formatThaiDateOnly(day.date),
      startTime: slotStart,
      endTime: slotEnd,
      timeRange: `${slotStart} - ${slotEnd} น.`,
      durationMin: dur,
      location: day.location || defaultLoc,
      isOverflow: false
    };

    cursorMin += dur;
    usedInDay += 1;
  });

  const totalCap = validDays.reduce((sum, d) => sum + d.capacity, 0);
  updateInterviewCapacitySummary(confirmedList.length, totalCap, validDays.length);
}

function updateInterviewCapacitySummary(confirmedCount, totalCap, dayCount) {
  const el = document.getElementById('interviewCapacitySummary');
  if (!el) return;

  if (dayCount === 0) {
    el.className = 'rounded-xl p-3.5 text-xs font-bold bg-amber-50 border border-amber-200 text-amber-800';
    el.innerHTML = `<i class="fa-solid fa-circle-info mr-1.5"></i> ยังไม่ได้เพิ่มวันสัมภาษณ์ • มีผู้ยืนยันสิทธิ์แล้ว <b>${confirmedCount}</b> คน (กดปุ่ม "+ เพิ่มวัน" เพื่อจัดตารางเวลาอัตโนมัติ)`;
    return;
  }

  if (confirmedCount > totalCap) {
    const over = confirmedCount - totalCap;
    el.className = 'rounded-xl p-3.5 text-xs font-bold bg-red-50 border border-red-200 text-red-700';
    el.innerHTML = `<i class="fa-solid fa-triangle-exclamation mr-1.5"></i> โควตาไม่พอ! ผู้ยืนยันสิทธิ์ <b>${confirmedCount}</b> คน แต่ตั้งโควตารวมไว้ <b>${totalCap}</b> คน (${dayCount} วัน) — เกินมา <b>${over}</b> คน กรุณาเพิ่มวันหรือขยายโควตา`;
  } else {
    const remain = totalCap - confirmedCount;
    el.className = 'rounded-xl p-3.5 text-xs font-bold bg-emerald-50 border border-emerald-200 text-emerald-800';
    el.innerHTML = `<i class="fa-solid fa-circle-check mr-1.5"></i> โควตาเพียงพอ • ผู้ยืนยันสิทธิ์ <b>${confirmedCount}</b> / <b>${totalCap}</b> คน (${dayCount} วัน | เหลือที่ว่าง ${remain} ที่)`;
  }
}

function renderInterviewDaysBuilder() {
  const container = document.getElementById('interviewDaysContainer');
  if (!container) return;

  if (interviewScheduleDays.length === 0) {
    container.innerHTML = `
      <div class="text-center py-6 px-4 rounded-2xl border-2 border-dashed border-purple-200 bg-purple-50/30 text-xs text-gray-500 font-bold">
        ยังไม่มีวันสัมภาษณ์ กดปุ่ม <b class="text-purple-700">"+ เพิ่มวัน"</b> ด้านบนเพื่อเริ่มกำหนดวัน เวลา และจำนวนคนต่อวัน
      </div>`;
    return;
  }

  container.innerHTML = interviewScheduleDays
    .map((day, idx) => {
      const estEndMin =
        (hhmmToMinutes(day.startTime) ?? 960) +
        (Math.max(1, Number.parseInt(day.capacity, 10) || 20) * Math.max(1, Number.parseInt(day.durationMin, 10) || 5));
      const bStart = hhmmToMinutes(day.breakStart);
      const bEnd = hhmmToMinutes(day.breakEnd);
      const breakDur = bStart !== null && bEnd !== null && bEnd > bStart ? bEnd - bStart : 0;
      const estEndStr = minutesToHhmm(estEndMin + breakDur);

      return `
        <div data-day-idx="${idx}" class="bg-zinc-50/70 rounded-2xl p-4 border border-zinc-200 space-y-3">
          <div class="flex items-center justify-between gap-2 border-b border-zinc-200/70 pb-2">
            <span class="text-xs font-extrabold text-zinc-950 bg-white px-2.5 py-1 rounded-full border border-zinc-200">
              วันที่ ${idx + 1} ${day.date ? '· ' + escapeHTML(formatThaiDateOnly(day.date)) : ''}
            </span>
            <button type="button" data-action="remove-interview-day" data-day-idx="${idx}" class="text-red-500 hover:bg-red-50 w-7 h-7 rounded-lg flex items-center justify-center transition" title="ลบวันนี้">
              <i class="fa-solid fa-trash-can text-xs"></i>
            </button>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[11px] font-bold text-gray-500 mb-1">วันที่สัมภาษณ์ *</label>
              <input type="date" data-day-field="date" value="${escapeHTML(day.date || '')}" class="w-full bg-gray-50 border border-gray-200 rounded-xl p-2 text-xs font-bold">
            </div>
            <div>
              <label class="block text-[11px] font-bold text-gray-500 mb-1">เวลาเริ่มสัมภาษณ์ *</label>
              <input type="time" data-day-field="startTime" value="${escapeHTML(day.startTime || '16:00')}" class="w-full bg-gray-50 border border-gray-200 rounded-xl p-2 text-xs font-bold">
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[11px] font-bold text-gray-500 mb-1">รับจำนวน (คน/วัน) *</label>
              <input type="number" min="1" max="300" data-stepper data-day-field="capacity" value="${Number(day.capacity) || 20}" class="w-full bg-gray-50 border border-gray-200 rounded-xl p-2 text-xs font-black text-center text-purple-800">
            </div>
            <div>
              <label class="block text-[11px] font-bold text-gray-500 mb-1">คนละกี่นาที *</label>
              <input type="number" min="1" max="60" data-stepper data-day-field="durationMin" value="${Number(day.durationMin) || 5}" class="w-full bg-gray-50 border border-gray-200 rounded-xl p-2 text-xs font-black text-center text-blue-700">
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5 bg-amber-50/50 p-2.5 rounded-xl border border-amber-100">
            <div>
              <label class="block text-[10px] font-bold text-amber-800 mb-1">พักเบรกเริ่ม (ไม่บังคับ)</label>
              <input type="time" data-day-field="breakStart" value="${escapeHTML(day.breakStart || '')}" class="w-full bg-white border border-amber-200 rounded-lg p-1.5 text-xs font-bold">
            </div>
            <div>
              <label class="block text-[10px] font-bold text-amber-800 mb-1">พักเบรกถึง (ไม่บังคับ)</label>
              <input type="time" data-day-field="breakEnd" value="${escapeHTML(day.breakEnd || '')}" class="w-full bg-white border border-amber-200 rounded-lg p-1.5 text-xs font-bold">
            </div>
          </div>

          <div>
            <label class="block text-[11px] font-bold text-gray-500 mb-1">สถานที่เฉพาะวันนี้ (เว้นว่างเพื่อใช้ค่าเริ่มต้น)</label>
            <input type="text" data-day-field="location" value="${escapeHTML(day.location || '')}" placeholder="ใช้สถานที่หลัก" class="w-full bg-gray-50 border border-gray-200 rounded-xl p-2 text-xs font-medium">
          </div>

          <p class="text-[11px] text-gray-500 font-semibold flex items-center justify-between pt-1">
            <span><i class="fa-regular fa-clock text-purple-500 mr-1"></i> คาดว่าจะเสร็จประมาณ <b>${escapeHTML(estEndStr)} น.</b></span>
          </p>
        </div>`;
    })
    .join('');
    enhanceQuantitySteppers(container);
}

function renderInterviewSchedulePreview() {
  const pillsEl = document.getElementById('interviewDayFilterPills');
  const tbody = document.getElementById('interviewSchedulePreviewBody');
  if (!tbody) return;

  const confirmed = getConfirmedAppsCurrentYear();
  const uniqueDates = [...new Set(confirmed.map((a) => a.interviewSlot?.date).filter(Boolean))];

  if (pillsEl) {
    let pillsHtml = `<button type="button" data-preview-day="all" class="px-3 py-1 rounded-full text-xs font-bold border transition ${
      selectedPreviewDayFilter === 'all'
        ? 'bg-zinc-950 text-white border-zinc-950'
        : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-950'
    }">ทั้งหมด (${confirmed.length})</button>`;

    uniqueDates.forEach((dt, i) => {
      const cnt = confirmed.filter((a) => a.interviewSlot?.date === dt).length;
      const isAct = selectedPreviewDayFilter === dt;
      pillsHtml += `<button type="button" data-preview-day="${escapeHTML(dt)}" class="px-3 py-1 rounded-full text-xs font-bold border transition ${
        isAct
          ? 'bg-zinc-950 text-white border-zinc-950'
          : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-950'
      }">วันที่ ${i + 1}: ${escapeHTML(formatShortDateSheetName(dt, i + 1).replace(/^วันที่ \d+ /, ''))} (${cnt})</button>`;
    });

    const overflowCnt = confirmed.filter((a) => a.interviewSlot?.isOverflow).length;
    if (overflowCnt > 0) {
      pillsHtml += `<button type="button" data-preview-day="overflow" class="px-3 py-1 rounded-full text-xs font-bold border transition ${
        selectedPreviewDayFilter === 'overflow'
          ? 'bg-red-600 text-white border-red-600'
          : 'bg-red-50 text-red-600 border-red-200'
      }">เกินโควตา (${overflowCnt})</button>`;
    }
    pillsEl.innerHTML = pillsHtml;
  }

  const list = confirmed.filter((a) => {
    if (selectedPreviewDayFilter === 'all') return true;
    if (selectedPreviewDayFilter === 'overflow') return Boolean(a.interviewSlot?.isOverflow);
    return a.interviewSlot?.date === selectedPreviewDayFilter;
  });

  if (list.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="p-8 text-center text-gray-400 font-bold text-xs">ยังไม่มีผู้สมัครที่ยืนยันสิทธิ์เข้าสัมภาษณ์</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .map((app) => {
      const slot = app.interviewSlot;
      const qCode = `Q-${('00' + app.queueNumber).slice(-3)}`;
      let timeHtml = '<span class="text-xs text-gray-400">ยังไม่ได้ตั้งวันสัมภาษณ์</span>';
      if (slot) {
        timeHtml = slot.isOverflow
          ? '<span class="text-xs font-bold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200">เกินโควตา</span>'
          : `<div class="font-bold text-gray-800 text-xs">${escapeHTML(slot.dateThai)}</div>
             <div class="text-xs font-black text-blue-700 font-mono mt-0.5">${escapeHTML(slot.timeRange)}</div>`;
      }

      return `
        <tr class="hover:bg-purple-50/40 transition">
          <td class="p-3 align-top whitespace-nowrap">
            <span class="font-mono font-black text-xs bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-md">${qCode}</span>
          </td>
          <td class="p-3 align-top whitespace-nowrap">${timeHtml}</td>
          <td class="p-3 align-top">
            <div class="font-bold text-gray-900 text-xs">${escapeHTML(app.name)}</div>
            <div class="text-[11px] text-gray-500 font-mono">${escapeHTML(app.studentId)} • ${escapeHTML(app.appNumber)}</div>
          </td>
          <td class="p-3 align-top whitespace-nowrap">
            <div class="text-xs font-bold text-purple-700">ห้อง ${escapeHTML(app.room)}</div>
            <div class="text-[11px] text-gray-500">${escapeHTML(app.position)}</div>
          </td>
          <td class="p-3 align-top text-xs text-gray-600 font-medium">${escapeHTML(slot?.location || cachedSettings.InterviewLocation || '-')}</td>
        </tr>`;
    })
    .join('');
}

// ==========================================================================
// Google OAuth Admin Login
// ==========================================================================
window.handleAdminLogin = async (response) => {
  const errBox = document.getElementById('loginError');
  try {
    const payload = parseJwtPayload(response?.credential);
    const email = String(payload?.email || '').toLowerCase();

    if (!email.endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`)) {
      if (errBox) {
        errBox.innerHTML =
          '<i class="fa-solid fa-triangle-exclamation mr-1"></i> กรุณาใช้อีเมล @mst.ac.th เท่านั้น';
        errBox.classList.remove('hidden');
      }
      return;
    }

    errBox?.classList.add('hidden');
    const session = AdminSSO.saveToken(response.credential);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_LOGIN, session.email);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN, session.idToken);
    sessionStorage.setItem('mstsc_portal_admin_id_token', session.idToken);

    const ok = await loadData(null);
    if (ok) {
      const loginEl = document.getElementById('adminLoginView');
      const dashEl = document.getElementById('adminDashboardView');
      if (loginEl) loginEl.style.display = 'none';
      if (dashEl) {
        dashEl.classList.remove('hidden');
        dashEl.style.display = 'block';
      }
      switchWorkflowStep('step2');
    } else {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_LOGIN);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN);
      if (errBox) {
        errBox.innerHTML =
          '<i class="fa-solid fa-triangle-exclamation mr-1"></i> บัญชี @mst.ac.th นี้ไม่มีสิทธิ์ผู้ดูแลระบบ';
        errBox.classList.remove('hidden');
      }
    }
  } catch {
    if (errBox) {
      errBox.innerHTML =
        '<i class="fa-solid fa-triangle-exclamation mr-1"></i> เกิดข้อผิดพลาดในการเข้าสู่ระบบ';
      errBox.classList.remove('hidden');
    }
  }
};

function logoutAdmin() {
  window.Swal?.fire({
    title: 'ยืนยันการออกจากระบบ',
    text: 'คุณต้องการออกจากระบบจัดการรับสมัครใช่หรือไม่?',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#9ca3af',
    confirmButtonText: 'ออกจากระบบ',
    cancelButtonText: 'ยกเลิก'
  }).then((result) => {
    if (result.isConfirmed) {
      AdminSSO.clearSession();
      window.location.reload();
    }
  });
}

// ==========================================================================
// Status Badge & Data Loading
// ==========================================================================
function updateLiveStatusBadge(settings) {
  cachedSettings = settings;
  const badge = document.getElementById('liveStatusBadge');
  const navBadge = document.getElementById('navLiveStatus');
  const now = new Date();
  const formatDT = (d) =>
    escapeHTML(
      d.toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' น.'
    );

  let htmlMain = '';
  let classMain = 'w-full bg-gray-50 border border-gray-200 rounded-2xl p-4 text-sm font-bold text-center text-gray-600';
  let htmlNav = '<div class="text-xs font-black text-gray-600">เปิดระบบปกติ</div>';
  let classNav = 'hidden lg:flex flex-col justify-center px-3.5 py-1.5 rounded-xl border border-gray-200 bg-gray-50 leading-tight';

  if (settings.SystemStatus === 'closed') {
    classMain = 'w-full bg-red-50 border border-red-200 rounded-2xl p-4 text-sm font-black text-center text-red-700';
    htmlMain = '<i class="fa-solid fa-lock mr-1.5"></i> ปิดระบบรับสมัครชั่วคราว (Manual)';
    classNav = 'hidden lg:flex flex-col justify-center px-3.5 py-1.5 rounded-xl border border-red-200 bg-red-50 leading-tight';
    htmlNav = '<div class="text-xs font-black text-red-700"><i class="fa-solid fa-lock mr-1"></i> ปิดระบบชั่วคราว</div>';
  } else {
    const appStart = settings.AppStartTime ? new Date(settings.AppStartTime) : null;
    const appEnd = settings.AppEndTime ? new Date(settings.AppEndTime) : null;
    const confStart = settings.ConfirmStartTime ? new Date(settings.ConfirmStartTime) : null;
    const confEnd = settings.ConfirmEndTime ? new Date(settings.ConfirmEndTime) : null;
    const intAnn = settings.InterviewAnnounceTime ? new Date(settings.InterviewAnnounceTime) : null;
    const resAnn = settings.ResultAnnounceTime ? new Date(settings.ResultAnnounceTime) : null;

    if (appStart && now < appStart) {
      htmlMain = `<i class="fa-solid fa-clock mr-1.5"></i> รอเปิดรับสมัคร (${formatDT(appStart)})`;
      htmlNav = `<div class="text-xs font-black text-gray-600">รอเปิดรับสมัคร</div><div class="text-[10px] text-gray-500">${formatDT(appStart)}</div>`;
    } else if (appStart && appEnd && now >= appStart && now <= appEnd) {
      classMain = 'w-full bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-sm font-black text-center text-emerald-700';
      htmlMain = `<i class="fa-solid fa-door-open mr-1.5"></i> กำลังเปิดรับสมัคร (ปิด ${formatDT(appEnd)})`;
      classNav = 'hidden lg:flex flex-col justify-center px-3.5 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 leading-tight';
      htmlNav = `<div class="text-xs font-black text-emerald-700">เปิดรับสมัครอยู่</div><div class="text-[10px] text-emerald-600">ถึง ${formatDT(appEnd)}</div>`;
    } else if (confStart && confEnd && now >= confStart && now <= confEnd) {
      classMain = 'w-full bg-blue-50 border border-blue-200 rounded-2xl p-4 text-sm font-black text-center text-blue-700';
      htmlMain = `<i class="fa-regular fa-hand-pointer mr-1.5"></i> กำลังเปิดยืนยันสิทธิ์ (ถึง ${formatDT(confEnd)})`;
      classNav = 'hidden lg:flex flex-col justify-center px-3.5 py-1.5 rounded-xl border border-blue-200 bg-blue-50 leading-tight';
      htmlNav = `<div class="text-xs font-black text-blue-700">ช่วงยืนยันสิทธิ์</div><div class="text-[10px] text-blue-600">ถึง ${formatDT(confEnd)}</div>`;
    } else if (intAnn && resAnn && now >= intAnn && now < resAnn) {
      classMain = 'w-full bg-purple-50 border border-purple-200 rounded-2xl p-4 text-sm font-black text-center text-purple-800';
      htmlMain = `<i class="fa-solid fa-list-ol mr-1.5"></i> ช่วงสอบสัมภาษณ์ (ประกาศผล ${formatDT(resAnn)})`;
      classNav = 'hidden lg:flex flex-col justify-center px-3.5 py-1.5 rounded-xl border border-purple-200 bg-purple-50 leading-tight';
      htmlNav = `<div class="text-xs font-black text-purple-800">ช่วงสอบสัมภาษณ์</div><div class="text-[10px] text-purple-600">ประกาศผล ${formatDT(resAnn)}</div>`;
    } else if (resAnn && now >= resAnn) {
      classMain = 'w-full bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-sm font-black text-center text-emerald-700';
      htmlMain = '<i class="fa-solid fa-trophy mr-1.5"></i> ประกาศผลการคัดเลือกแล้ว';
      classNav = 'hidden lg:flex flex-col justify-center px-3.5 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 leading-tight';
      htmlNav = '<div class="text-xs font-black text-emerald-700">ประกาศผลแล้ว</div><div class="text-[10px] text-emerald-600">ขั้นตอนที่ 5/5</div>';
    } else {
      htmlMain = 'เปิดระบบตามช่วงเวลาที่กำหนด';
    }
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

async function loadData(btn) {
  if (btn) setBtnLoading(btn, '');
  else showInlineLoader('กำลังดึงข้อมูลล่าสุด...');
  if (allApplications.length === 0) {
    renderTableSkeleton(document.getElementById('adminTableBody'), 6, 5);
  }

  try {
    const result = await apiCall({ action: 'getAdminData' });
    if (!result || result.isSessionExpired) return false;

    if (result.status === 'success') {
      const settings = result.settings || {};
      const safeTime = (t) => {
        if (!t) return '';
        let str = String(t).trim().replace(' ', 'T');
        if (str.includes('T')) {
          const [dPart, tPart] = str.split('T');
          const [h, m] = (tPart || '00:00').split(':');
          return `${dPart}T${String(h || '00').padStart(2, '0')}:${String(m || '00').padStart(2, '0')}`;
        }
        return str.substring(0, 16);
      };
      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
      };

      setVal('systemStatusSelect', settings.SystemStatus || 'open');
      setVal('academicYearInput', settings.CurrentAcademicYear || '');
      setVal('appStartTimeInput', safeTime(settings.AppStartTime));
      setVal('appEndTimeInput', safeTime(settings.AppEndTime));
      setVal('confirmStartTimeInput', safeTime(settings.ConfirmStartTime));
      setVal('confirmEndTimeInput', safeTime(settings.ConfirmEndTime));
      setVal('interviewAnnounceTimeInput', safeTime(settings.InterviewAnnounceTime));
      setVal('interviewLocationInput', settings.InterviewLocation || '');
      setVal('interviewNoteInput', settings.InterviewNote || '');
      setVal('resultAnnounceTimeInput', safeTime(settings.ResultAnnounceTime));

      setVal('openChatNameInput', settings.OpenChatName || '');
      setVal('openChatUrlInput', settings.OpenChatUrl || '');
      const openChatChk = document.getElementById('openChatEnabled');
      if (openChatChk) openChatChk.checked = Boolean(settings.OpenChatEnabled);

      const isSwitchOn = (val) =>
        val === undefined || val === true || String(val).trim().toLowerCase() !== 'false';
      const emailOnApplyEl = document.getElementById('emailOnApply');
      const emailOnStatusEl = document.getElementById('emailOnStatusChange');
      if (emailOnApplyEl) emailOnApplyEl.checked = isSwitchOn(settings.emailOnApply);
      if (emailOnStatusEl) emailOnStatusEl.checked = isSwitchOn(settings.emailOnStatusChange);

      try {
        const parsedDays = settings.InterviewScheduleJson ? JSON.parse(settings.InterviewScheduleJson) : [];
        interviewScheduleDays = Array.isArray(parsedDays) ? parsedDays : [];
      } catch {
        interviewScheduleDays = [];
      }

      const lastUpdatedEl = document.getElementById('lastUpdatedText');
      if (lastUpdatedEl) {
        lastUpdatedEl.innerHTML = `<span class="font-bold text-amber-800">${escapeHTML(settings.LastUpdatedM4 || '-')}</span>`;
      }

      cachedSettings = settings;
      allApplications = Array.isArray(result.data) ? result.data : [];
      populateAcademicYearDropdowns(settings.CurrentAcademicYear, allApplications);
      recalculateQueuesAndSlots();
      renderInterviewDaysBuilder();
      renderInterviewSchedulePreview();
      updateDashboardStats();
      updateLiveStatusBadge(settings);
      renderTable();
      fetchJudges();
      return true;
    }

    window.Swal?.fire('เกิดข้อผิดพลาด', result.message || 'ไม่สามารถโหลดข้อมูลได้', 'error');
    return false;
  } catch {
    window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์ได้', 'warning');
    return false;
  } finally {
    if (btn) resetBtnLoading(btn);
    else hideInlineLoader();
  }
}

// ==========================================================================
// Step 2: Stats, Sorting, Table & Status Updates
// ==========================================================================
function handleSort(col) {
  if (currentSortCol === col) isSortDesc = !isSortDesc;
  else {
    currentSortCol = col;
    isSortDesc = col === 'appNumber';
  }
  renderTable();
}

function updateSortIcons() {
  ['appNumber', 'studentId', 'room', 'position', 'status'].forEach((c) => {
    const iconEl = document.getElementById(`sortIcon_${c}`);
    if (!iconEl) return;
    if (c === currentSortCol) {
      safeSetText(iconEl, isSortDesc ? '▼' : '▲');
      iconEl.classList.remove('opacity-0');
    } else {
      safeSetText(iconEl, '▼');
      iconEl.classList.add('opacity-0');
    }
  });
}

function quickFilterStatus(statusVal) {
  const stepSel = document.getElementById('filterStep');
  const statusSel = document.getElementById('filterStatus');
  if (stepSel) stepSel.value = 'all';
  if (statusSel) statusSel.value = statusVal;
  renderTable();
}

function updateDashboardStats() {
  const yearSuffix = getCurrentYearSuffix();
  let total = 0, pres = 0, com = 0, pend = 0, inc = 0, sub = 0, conf = 0, waive = 0;

  allApplications.forEach((app) => {
    if (yearSuffix && app.appNumber && !String(app.appNumber).replace(/\s/g, '').includes(`MSTSC${yearSuffix}`)) return;
    total++;
    if (app.position === 'ประธานนักเรียน') pres++;
    if (app.position === 'คณะกรรมการสภานักเรียน') com++;
    const s = String(app.status || '').trim();
    if (s === 'รอตรวจสอบ' || s.includes('พิมพ์ใบสมัครแล้ว') || s === 'กำลังตรวจสอบ') pend++;
    if (s.includes('เอกสารไม่เรียบร้อย')) inc++;
    if (s === 'ส่งใบสมัครเรียบร้อย') sub++;
    if (['ยืนยันสมัครต่อ', 'ผ่านการคัดเลือก', 'ไม่ผ่านการคัดเลือก', 'ประธานนักเรียน', 'ได้รับตำแหน่งแล้ว'].includes(s)) conf++;
    if (s.includes('สละสิทธิ์') || s.includes('ไม่ได้รับเลือกตั้ง') || s.includes('ขาดสอบ')) waive++;
  });

  bumpBadge(document.getElementById('stTotal'), String(total));
  bumpBadge(document.getElementById('stRole'), `${pres} / ${com}`);
  bumpBadge(document.getElementById('stPending'), String(pend));
  bumpBadge(document.getElementById('stIncomplete'), String(inc));
  bumpBadge(document.getElementById('stSubmitted'), String(sub));
  bumpBadge(document.getElementById('stConfirmed'), String(conf));
  bumpBadge(document.getElementById('stWaived'), String(waive));
}

function getApplicantStepMeta(statusStr) {
  const s = String(statusStr || 'รอตรวจสอบ').trim();
  if (s === 'รอตรวจสอบ') return { stepCode: '2', badgeText: 'ขั้นที่ 2/5 : รอพิมพ์ใบสมัคร', badgeClass: 'bg-yellow-100 text-yellow-800 border-yellow-300', dotClass: 'bg-yellow-500' };
  if (s === 'พิมพ์ใบสมัครแล้ว') return { stepCode: '2', badgeText: 'ขั้นที่ 2/5 : พิมพ์แล้ว (รอมารับ)', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200', dotClass: 'bg-blue-500' };
  if (s.includes('เอกสารไม่เรียบร้อย')) return { stepCode: '2', badgeText: 'ขั้นที่ 2/5 : ตีกลับแก้ไขเอกสาร', badgeClass: 'bg-amber-100 text-amber-800 border-amber-300', dotClass: 'bg-amber-500' };
  if (s === 'ส่งใบสมัครเรียบร้อย') return { stepCode: '3', badgeText: 'ขั้นที่ 3/5 : รอยืนยันสิทธิ์', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200', dotClass: 'bg-emerald-500' };
  if (s === 'ยืนยันสมัครต่อ') return { stepCode: '4', badgeText: 'ขั้นที่ 4/5 : รอสัมภาษณ์', badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200', dotClass: 'bg-indigo-600' };
  if (s === 'ประธานนักเรียน' || s === 'ได้รับตำแหน่งแล้ว') return { stepCode: '5', badgeText: 'ขั้นที่ 5/5 : ประธานนักเรียน', badgeClass: 'bg-purple-100 text-purple-800 border-purple-300', dotClass: 'bg-purple-600' };
  if (s === 'ผ่านการคัดเลือก') return { stepCode: '5', badgeText: 'ขั้นที่ 5/5 : ผ่านการคัดเลือก', badgeClass: 'bg-green-100 text-green-800 border-green-300', dotClass: 'bg-green-600' };
  if (s === 'ไม่ผ่านการคัดเลือก') return { stepCode: '5', badgeText: 'ขั้นที่ 5/5 : ไม่ผ่านการคัดเลือก', badgeClass: 'bg-red-50 text-red-600 border-red-200', dotClass: 'bg-red-500' };
  return { stepCode: 'stopped', badgeText: `สิ้นสุด : ${escapeHTML(s)}`, badgeClass: 'bg-gray-100 text-gray-600 border-gray-300', dotClass: 'bg-gray-400' };
}

function renderTable() {
  const tbody = document.getElementById('adminTableBody');
  if (!tbody) return;

  const filterRole = document.getElementById('filterRole')?.value || 'all';
  const filterStep = document.getElementById('filterStep')?.value || 'all';
  const filterStatus = document.getElementById('filterStatus')?.value || 'all';
  const searchTerm = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  const yearSuffix = getCurrentYearSuffix();

  const filteredData = allApplications.filter((app) => {
    if (yearSuffix && app.appNumber && !String(app.appNumber).replace(/\s/g, '').includes(`MSTSC${yearSuffix}`)) return false;
    const matchRole = filterRole === 'all' || app.position === filterRole;
    const appStatus = String(app.status || 'รอตรวจสอบ').trim();
    const stepMeta = getApplicantStepMeta(appStatus);
    const matchStep = filterStep === 'all' || stepMeta.stepCode === filterStep;
    const matchStatus =
      filterStatus === 'all' ||
      (filterStatus === 'เอกสารไม่เรียบร้อย' && appStatus.includes('เอกสารไม่เรียบร้อย')) ||
      (filterStatus === 'สละสิทธิ์' && (appStatus.includes('สละสิทธิ์') || appStatus.includes('ไม่ได้รับเลือกตั้ง'))) ||
      (filterStatus === 'ประธานนักเรียน' && (appStatus === 'ประธานนักเรียน' || appStatus === 'ได้รับตำแหน่งแล้ว')) ||
      appStatus === filterStatus;
    const matchSearch =
      String(app.studentId || '').includes(searchTerm) ||
      String(app.name || '').toLowerCase().includes(searchTerm) ||
      String(app.party || '').toLowerCase().includes(searchTerm) ||
      String(app.appNumber || '').toLowerCase().includes(searchTerm);
    return matchRole && matchStep && matchStatus && matchSearch;
  });

  filteredData.sort((a, b) => {
    if (currentSortCol === 'room') {
      let comp = getRoomNum(a.room) - getRoomNum(b.room);
      if (comp === 0) comp = String(a.studentId || '').localeCompare(String(b.studentId || ''));
      return isSortDesc ? comp * -1 : comp;
    }
    const valA = String(a[currentSortCol] || '').toLowerCase();
    const valB = String(b[currentSortCol] || '').toLowerCase();
    const comp = valA > valB ? -1 : valA < valB ? 1 : 0;
    return isSortDesc ? comp * -1 : comp;
  });

  updateSortIcons();

  if (filteredData.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="text-center py-10 text-gray-400 font-bold">ไม่พบข้อมูลผู้สมัครตามเงื่อนไขที่ค้นหา</td></tr>';
    return;
  }

  tbody.innerHTML = filteredData
    .map((app) => {
      const currentStatus = String(app.status || 'รอตรวจสอบ').trim();
      let statusColor = 'text-yellow-700 bg-yellow-50 border-yellow-200';
      if (['ส่งใบสมัครเรียบร้อย', 'ยืนยันสมัครต่อ', 'ผ่านการคัดเลือก'].includes(currentStatus)) statusColor = 'text-green-700 bg-green-50 border-green-200';
      else if (currentStatus === 'พิมพ์ใบสมัครแล้ว') statusColor = 'text-blue-700 bg-blue-50 border-blue-200';
      else if (currentStatus === 'ประธานนักเรียน' || currentStatus === 'ได้รับตำแหน่งแล้ว') statusColor = 'text-purple-700 bg-purple-100 border-purple-400 font-black';
      else if (currentStatus.includes('เอกสารไม่เรียบร้อย')) statusColor = 'text-amber-700 bg-amber-50 border-amber-300';
      else if (currentStatus.includes('ไม่ผ่าน') || currentStatus === 'ขาดสอบ') statusColor = 'text-red-600 bg-red-50 border-red-200';
      else if (currentStatus.includes('สละสิทธิ์') || currentStatus.includes('ไม่ได้รับเลือกตั้ง')) statusColor = 'text-gray-600 bg-gray-100 border-gray-300';

      const stepMeta = getApplicantStepMeta(currentStatus);
      const slot = app.interviewSlot;
      const queueBadge = app.queueNumber
        ? `<div class="mt-1.5 space-y-1">
             <span class="inline-flex items-center gap-1 bg-blue-50 text-blue-700 border border-blue-200 text-xs px-2 py-0.5 rounded font-bold">${SVG_ICONS.target} Q-${('00' + app.queueNumber).slice(-3)}</span>
             ${
               slot && !slot.isOverflow
                 ? `<div class="text-[10.5px] font-bold text-indigo-700">${escapeHTML(slot.dateThai)} • ${escapeHTML(slot.timeRange)}</div>`
                 : ''
             }
           </div>`
        : '';

      let optionsHtml = ALLOWED_STATUSES.map((s) =>
        s.includes('---')
          ? `<option disabled class="bg-gray-100 text-gray-500 font-bold text-center text-xs">${escapeHTML(s)}</option>`
          : `<option value="${escapeHTML(s)}" ${currentStatus === s ? 'selected' : ''}>${escapeHTML(s)}</option>`
      ).join('');
      if (!ALLOWED_STATUSES.includes(currentStatus) && !currentStatus.includes('---')) {
        optionsHtml = `<option value="${escapeHTML(currentStatus)}" selected hidden>${escapeHTML(currentStatus)}</option>${optionsHtml}`;
      }

      const cleanPhotoUrl = app.photoUrl && /^https?:\/\//i.test(String(app.photoUrl).trim()) ? escapeHTML(String(app.photoUrl).trim()) : '';
      const cleanPdfLink = app.pdfLink && /^https?:\/\//i.test(String(app.pdfLink).trim()) ? escapeHTML(String(app.pdfLink).trim()) : '';
      const safeSheet = escapeHTML(app.sheet || '');
      const safeRow = Number(app.rowIndex) || 0;

      const quickMarkPrintedBtn =
        currentStatus === 'รอตรวจสอบ'
          ? `<button type="button" data-action="quick-mark-printed" data-sheet="${safeSheet}" data-row="${safeRow}"
               class="mt-1.5 w-full text-[11px] bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white font-bold py-1 px-2 rounded-lg border border-blue-200 transition flex items-center justify-center gap-1">
               <i class="fa-solid fa-check"></i> พิมพ์ใบสมัครแล้ว
             </button>`
          : '';

      const formattedDate = app.Timestamp
        ? String(app.Timestamp).includes('T')
          ? escapeHTML(new Date(app.Timestamp).toLocaleDateString('th-TH'))
          : escapeHTML(app.Timestamp)
        : '-';

      return `
        <tr class="hover:bg-zinc-50/80 transition-colors">
          <td class="p-3.5 align-top">
            <span class="font-bold text-zinc-950 font-mono bg-zinc-100 px-2.5 py-1 rounded-lg border border-zinc-200 text-xs inline-block">${escapeHTML(app.appNumber)}</span>
            <span class="text-[11px] text-zinc-400 mt-1 block"><i class="fa-regular fa-calendar mr-1"></i>${formattedDate}</span>
            ${queueBadge}
          </td>
          <td class="p-3.5 align-top">
            <div class="flex items-center gap-1.5 mb-1">
              <span class="font-mono font-bold text-xs bg-zinc-100 text-zinc-700 px-2 py-0.5 rounded-full border border-zinc-200">${escapeHTML(app.studentId)}</span>
              <span class="text-[11px] text-[#4C1D95] font-bold bg-purple-50 px-2 py-0.5 rounded-full border border-purple-200/70">ห้อง ${escapeHTML(app.room)}</span>
            </div>
            <span class="text-sm font-bold text-zinc-950 block">${escapeHTML(app.name)}</span>
          </td>
          <td class="p-3.5 align-top">
            <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full mb-1 inline-block border ${app.position === 'ประธานนักเรียน' ? 'bg-amber-50 text-amber-900 border-amber-200' : 'bg-zinc-100 text-zinc-800 border-zinc-200'}">${escapeHTML(app.position)}</span>
            <br><span class="text-xs font-semibold text-zinc-600"><i class="fa-solid fa-flag text-zinc-400 mr-1"></i>${escapeHTML(app.party || '-')}</span>
          </td>
          <td class="p-3.5 align-top text-center">
            <div class="mb-1.5 flex items-center justify-center">
              <span class="inline-flex items-center gap-1.5 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border ${stepMeta.badgeClass}">
                <span class="w-1.5 h-1.5 rounded-full ${stepMeta.dotClass}"></span>
                ${stepMeta.badgeText}
              </span>
            </div>
            <select data-action="change-status" data-sheet="${safeSheet}" data-row="${safeRow}"
              class="bg-white border rounded-xl p-2 text-xs cursor-pointer font-bold w-full outline-none ${statusColor}">
              ${optionsHtml}
            </select>
            ${quickMarkPrintedBtn}
          </td>
          <td class="p-3.5 align-top text-center">
            <div class="flex flex-col gap-1.5 max-w-[145px] mx-auto">
              ${cleanPhotoUrl ? `<a href="${cleanPhotoUrl}" target="_blank" rel="noopener noreferrer" class="text-xs text-zinc-800 font-semibold flex items-center justify-center gap-1.5 hover:border-zinc-950 bg-white py-1.5 px-3 rounded-full border border-zinc-200 transition">${SVG_ICONS.photo} ดูรูปถ่าย</a>` : ''}
              ${
                cleanPdfLink
                  ? `<div class="flex items-center gap-1">
                       <button type="button" data-action="print-pdf" data-sheet="${safeSheet}" data-row="${safeRow}" class="flex-1 text-xs text-white font-bold flex items-center justify-center gap-1 bg-zinc-950 hover:bg-[#4C1D95] py-1.5 px-2.5 rounded-full transition cursor-pointer" title="เปิดหน้าพร้อมพิมพ์ทันที (ไม่ต้องเข้า Google Drive)"><i class="fa-solid fa-print text-[11px]"></i> พิมพ์</button>
                       <button type="button" data-action="view-pdf" data-sheet="${safeSheet}" data-row="${safeRow}" class="text-xs text-red-700 hover:border-red-500 bg-white py-1.5 px-2 rounded-full border border-red-200 transition cursor-pointer" title="เปิดดูไฟล์ PDF">${SVG_ICONS.pdf}</button>
                       <button type="button" data-action="generate-pdf" data-sheet="${safeSheet}" data-row="${safeRow}" class="text-xs text-zinc-500 hover:text-zinc-950 hover:border-zinc-950 bg-white py-1.5 px-2 rounded-full border border-zinc-200 transition cursor-pointer" title="สร้างไฟล์ PDF ใหม่"><i class="fa-solid fa-rotate"></i></button>
                     </div>`
                  : `<button type="button" data-action="generate-pdf" data-sheet="${safeSheet}" data-row="${safeRow}" class="w-full text-xs text-amber-800 hover:bg-amber-500 hover:text-white font-bold flex items-center justify-center gap-1.5 bg-amber-50 py-1.5 px-3 rounded-full border border-amber-200 transition cursor-pointer"><i class="fa-solid fa-bolt"></i> กดสร้าง PDF</button>`
              }
            </div>
          </td>
        </tr>`;
    })
    .join('');
}

async function updateSingleStatus(sheet, rowIndex, newStatus, selectEl) {
  const appIndex = allApplications.findIndex((a) => a.sheet === sheet && Number(a.rowIndex) === Number(rowIndex));
  if (selectEl) selectEl.classList.add('opacity-60');

  const { ok, result: res } = await runOptimisticUpdate({
    apply: () => {
      const prevStatus = appIndex !== -1 ? allApplications[appIndex].status : null;
      if (appIndex !== -1) allApplications[appIndex].status = newStatus;
      recalculateQueuesAndSlots();
      renderInterviewSchedulePreview();
      updateDashboardStats();
      renderTable();
      return prevStatus;
    },
    commit: () => apiCall({ action: 'updateStatus', sheet, rowIndex: Number(rowIndex), status: newStatus }),
    rollback: (prevStatus) => {
      if (appIndex !== -1 && prevStatus !== null) {
        allApplications[appIndex].status = prevStatus;
        recalculateQueuesAndSlots();
        renderInterviewSchedulePreview();
        updateDashboardStats();
        renderTable();
      }
    },
    onError: () => {
      window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถบันทึกสถานะได้ ระบบคืนค่าเดิมให้แล้ว', 'error');
    }
  });

  if (ok && res) {
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: res.delayedNotify ? `บันทึก "${newStatus}" แล้ว (รอส่งแจ้งเตือนเมื่อถึงเวลาประกาศผล)` : `อัปเดตเป็น "${newStatus}" แล้ว`,
      showConfirmButton: false,
      timer: 1800
    });
  }
}

async function generateSinglePdf(sheetName, rowIndex, btn) {
  setBtnLoading(btn, 'กำลังสร้าง...');
  showInlineLoader('กำลังสร้างไฟล์ใบสมัคร PDF...');
  try {
    const res = await apiCall({ action: 'generatePdf', sheet: sheetName, rowIndex: Number(rowIndex) });
    if (res?.status === 'success' && res.pdfUrl) {
      const idx = allApplications.findIndex((a) => a.sheet === sheetName && Number(a.rowIndex) === Number(rowIndex));
      if (idx !== -1) allApplications[idx].pdfLink = res.pdfUrl;
      renderTable();
      window.Swal?.fire({ toast: true, position: 'top-end', icon: 'success', title: `สร้าง PDF ของ ${escapeHTML(res.name || '')} สำเร็จ`, showConfirmButton: false, timer: 1800 });
    } else {
      window.Swal?.fire('เกิดข้อผิดพลาด', res?.message || 'ไม่สามารถสร้าง PDF ได้', 'error');
      resetBtnLoading(btn);
    }
  } catch {
    window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อระบบสร้าง PDF ได้', 'error');
    resetBtnLoading(btn);
  } finally {
    hideInlineLoader();
  }
}

async function generateAllMissingPdfs(btn) {
  const missingList = allApplications.filter((a) => !a.pdfLink || !String(a.pdfLink).trim().startsWith('http'));
  if (missingList.length === 0) {
    window.Swal?.fire('ครบถ้วนแล้ว', 'ผู้สมัครทุกคนมีไฟล์ใบสมัคร PDF ครบหมดแล้ว', 'info');
    return;
  }
  const cf = await window.Swal?.fire({
    title: 'สร้างใบสมัคร PDF ที่ตกค้าง?',
    html: `พบผู้สมัครที่ยังไม่มีไฟล์ PDF จำนวน <b>${missingList.length}</b> คน ต้องการสั่งสร้างทั้งหมดตอนนี้เลยหรือไม่?`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#d97706',
    confirmButtonText: 'สร้าง PDF ทั้งหมด',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;

  setBtnLoading(btn, `กำลังสร้าง (${missingList.length})...`);
  showInlineLoader(`กำลังสร้างไฟล์ PDF จำนวน ${missingList.length} รายการ...`);
  try {
    const res = await apiCall({ action: 'generateMissingPdfs' });
    if (res?.status === 'success') {
      window.Swal?.fire('สำเร็จ', `สร้างไฟล์ใบสมัคร PDF เรียบร้อยแล้ว ${res.generatedCount} รายการ`, 'success');
      await loadData(null);
    } else {
      window.Swal?.fire('เกิดข้อผิดพลาด', res?.message || 'สร้าง PDF ไม่สำเร็จ', 'error');
    }
  } catch {
    window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  } finally {
    resetBtnLoading(btn);
    hideInlineLoader();
  }
}

// ==========================================================================
// Save All Settings (รวมตารางสัมภาษณ์หลายวัน + OpenChat)
// ==========================================================================
async function saveSettings(btn) {
  for (let i = 0; i < interviewScheduleDays.length; i++) {
    const d = interviewScheduleDays[i];
    if (!d.date || !d.startTime) {
      window.Swal?.fire('ข้อมูลตารางสัมภาษณ์ไม่ครบ', `กรุณาระบุวันที่และเวลาเริ่มของรอบวันที่ ${i + 1}`, 'warning');
      return;
    }
    const bS = hhmmToMinutes(d.breakStart);
    const bE = hhmmToMinutes(d.breakEnd);
    if ((d.breakStart || d.breakEnd) && (bS === null || bE === null || bE <= bS)) {
      window.Swal?.fire('เวลาพักเบรกไม่ถูกต้อง', `ตรวจสอบเวลาพักเบรกของวันที่ ${i + 1} (เวลาสิ้นสุดต้องมากกว่าเวลาเริ่ม)`, 'warning');
      return;
    }
  }

  const openChatEnabled = Boolean(document.getElementById('openChatEnabled')?.checked);
  const openChatUrl = (document.getElementById('openChatUrlInput')?.value || '').trim();
  if (openChatEnabled && openChatUrl && !/^https:\/\/(line\.me|openchat\.line\.me)\//i.test(openChatUrl)) {
    window.Swal?.fire('ลิงก์ LINE OpenChat ไม่ถูกต้อง', 'กรุณาวางลิงก์เชิญจาก LINE (ขึ้นต้นด้วย https://line.me/ หรือ https://openchat.line.me/)', 'warning');
    return;
  }

  const sortedDays = [...interviewScheduleDays]
    .filter((d) => d.date)
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));

  const derivedStartTime =
    sortedDays.length > 0
      ? `${sortedDays[0].date}T${sortedDays[0].startTime}`
      : cachedSettings.InterviewStartTime || '';

  const payload = {
    action: 'updateSettings',
    SystemStatus: document.getElementById('systemStatusSelect')?.value || 'open',
    CurrentAcademicYear: document.getElementById('academicYearInput')?.value || '',
    AppStartTime: document.getElementById('appStartTimeInput')?.value || '',
    AppEndTime: document.getElementById('appEndTimeInput')?.value || '',
    ConfirmStartTime: document.getElementById('confirmStartTimeInput')?.value || '',
    ConfirmEndTime: document.getElementById('confirmEndTimeInput')?.value || '',
    InterviewAnnounceTime: document.getElementById('interviewAnnounceTimeInput')?.value || '',
    InterviewStartTime: derivedStartTime,
    InterviewLocation: document.getElementById('interviewLocationInput')?.value || '',
    InterviewNote: document.getElementById('interviewNoteInput')?.value || '',
    InterviewScheduleJson: JSON.stringify(sortedDays),
    OpenChatEnabled: openChatEnabled,
    OpenChatName: (document.getElementById('openChatNameInput')?.value || '').trim(),
    OpenChatUrl: openChatUrl,
    ResultAnnounceTime: document.getElementById('resultAnnounceTimeInput')?.value || '',
    emailOnApply: Boolean(document.getElementById('emailOnApply')?.checked),
    emailOnStatusChange: Boolean(document.getElementById('emailOnStatusChange')?.checked)
  };

  setBtnLoading(btn, 'กำลังบันทึก...');
  const res = await apiCall(payload);
  if (!res || res.isSessionExpired) {
    resetBtnLoading(btn);
    return;
  }
  setBtnSuccess(btn, 'บันทึกแล้ว');

  window.Swal?.fire({
    icon: 'success',
    title: 'บันทึกการตั้งค่าเรียบร้อยแล้ว',
    timer: 1500,
    showConfirmButton: false
  });
  await loadData(null);
}

// ==========================================================================
// ส่งออก Excel ตารางสัมภาษณ์แบบละเอียด (แยกชีตตามวัน) & พิมพ์ใบเซ็นชื่อ
// ==========================================================================
function exportQueueToExcel() {
  recalculateQueuesAndSlots();
  const queueData = getConfirmedAppsCurrentYear();
  if (queueData.length === 0) {
    window.Swal?.fire('ไม่พบข้อมูล', 'ยังไม่มีผู้สมัครที่อยู่ในคิวสัมภาษณ์', 'warning');
    return;
  }

  const safeCell = (v) => {
    const str = String(v ?? '');
    return /^[\t\r\n=+\-@]/.test(str.trimStart()) ? "'" + str : str;
  };
  const mapRow = (a, idx) => {
    const slot = a.interviewSlot;
    return {
      ลำดับที่: idx + 1,
      หมายเลขคิว: `Q-${('00' + a.queueNumber).slice(-3)}`,
      วันที่สัมภาษณ์: safeCell(slot ? slot.dateThai : '-'),
      เวลาเริ่ม: safeCell(slot && !slot.isOverflow ? slot.startTime : '-'),
      เวลาสิ้นสุด: safeCell(slot && !slot.isOverflow ? slot.endTime : '-'),
      ช่วงเวลา: safeCell(slot ? slot.timeRange : '-'),
      สถานที่: safeCell(slot?.location || cachedSettings.InterviewLocation || '-'),
      เลขที่ใบสมัคร: safeCell(a.appNumber),
      รหัสนักเรียน: safeCell(a.studentId),
      'ชื่อ-นามสกุล': safeCell(a.name),
      ห้อง: safeCell(a.room),
      ตำแหน่งที่สมัคร: safeCell(a.position),
      'พรรค/สังกัด': safeCell(a.party || '-'),
      สถานะ: safeCell(a.status)
    };
  };

  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(queueData.map(mapRow)), 'รวมทุกวัน');

  const uniqueDates = [...new Set(queueData.map((a) => a.interviewSlot?.date).filter(Boolean))];
  uniqueDates.forEach((dt, i) => {
    const dayItems = queueData.filter((a) => a.interviewSlot?.date === dt);
    const sheetName = formatShortDateSheetName(dt, i + 1).replace(/[/\\?*[\]:]/g, '-');
    window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(dayItems.map(mapRow)), sheetName);
  });

  const overflowItems = queueData.filter((a) => a.interviewSlot?.isOverflow);
  if (overflowItems.length > 0) {
    window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(overflowItems.map(mapRow)), 'เกินโควตา');
  }

  window.XLSX.writeFile(wb, `ตารางคิวสัมภาษณ์สภานักเรียน_${getCurrentYearSuffix() || 'MSTSC'}.xlsx`);
}

function printInterviewSignInSheet() {
  recalculateQueuesAndSlots();
  const queueData = getConfirmedAppsCurrentYear();
  if (queueData.length === 0) {
    window.Swal?.fire('ไม่พบข้อมูล', 'ยังไม่มีผู้สมัครที่ยืนยันสิทธิ์เข้าสัมภาษณ์', 'warning');
    return;
  }

  const yearLabel = getSelectedViewYear() || '2569';
  const groups = new Map();
  queueData.forEach((a) => {
    const key = a.interviewSlot?.date || 'unscheduled';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  });

  const sectionsHtml = Array.from(groups.entries())
    .map(([key, items], grpIdx) => {
      const firstSlot = items[0]?.interviewSlot;
      const dateTitle = key === 'unscheduled' ? 'ยังไม่ได้กำหนดวันสัมภาษณ์' : firstSlot?.dateThai || key;
      const locTitle = firstSlot?.location || cachedSettings.InterviewLocation || '-';
      const rowsHtml = items
        .map(
          (a) => `
          <tr>
            <td style="text-align:center;font-weight:700;">Q-${('00' + a.queueNumber).slice(-3)}</td>
            <td style="text-align:center;">${escapeHTML(a.interviewSlot?.timeRange || '-')}</td>
            <td style="text-align:center;">${escapeHTML(a.studentId)}</td>
            <td>${escapeHTML(a.name)}</td>
            <td style="text-align:center;">${escapeHTML(a.room)}</td>
            <td style="text-align:center;">${escapeHTML(a.position === 'ประธานนักเรียน' ? 'ประธานฯ' : 'กรรมการฯ')}</td>
            <td></td>
            <td></td>
          </tr>`
        )
        .join('');

      return `
        <section class="page-block">
          <div class="hdr">
            <h2>ใบลงทะเบียนเข้าสอบสัมภาษณ์คณะกรรมการสภานักเรียน ปีการศึกษา ${escapeHTML(yearLabel)}</h2>
            <p>โรงเรียนเมืองสุราษฎร์ธานี • รอบวันที่ ${grpIdx + 1}: <b>${escapeHTML(dateTitle)}</b> • สถานที่: <b>${escapeHTML(locTitle)}</b> (จำนวน ${items.length} คน)</p>
          </div>
          <table>
            <thead>
              <tr>
                <th style="width:9%">คิว</th>
                <th style="width:16%">ช่วงเวลา</th>
                <th style="width:10%">รหัส</th>
                <th style="width:24%">ชื่อ - นามสกุล</th>
                <th style="width:9%">ห้อง</th>
                <th style="width:10%">ตำแหน่ง</th>
                <th style="width:13%">ลายมือชื่อ</th>
                <th style="width:9%">หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </section>`;
    })
    .join('');

  const printWin = window.open('', '_blank');
  if (!printWin) {
    window.Swal?.fire('ถูกบล็อกหน้าต่าง', 'กรุณาอนุญาต Pop-up เพื่อเปิดหน้าพิมพ์เอกสาร', 'warning');
    return;
  }
  printWin.document.write(`<!DOCTYPE html>
<html lang="th"><head><meta charset="UTF-8"><title>ใบลงทะเบียนสอบสัมภาษณ์ MSTSC</title>
<link rel="stylesheet" href="/fonts/fonts.css">
<style>
  body { font-family: 'TH Sarabun New', 'Sarabun', 'Anuphan', sans-serif; color: #111; margin: 0; padding: 16px; }
  .page-block { page-break-after: always; }
  .page-block:last-child { page-break-after: auto; }
  .hdr { text-align: center; margin-bottom: 12px; }
  .hdr h2 { margin: 0 0 4px; font-size: 18px; }
  .hdr p { margin: 0; font-size: 13px; color: #333; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border: 1px solid #333; padding: 6px 6px; }
  th { background: #f3f4f6; }
  @media print { body { padding: 0; } }
</style></head><body>${sectionsHtml}<script>window.onload = () => window.print();</script></body></html>`);
  printWin.document.close();
}

// ==========================================================================
// Step 4 & Step 5: Judges, Scoring, Export Passed & Sync REGIS
// ==========================================================================
async function fetchJudges() {
  try {
    const res = await apiCall({ action: 'getJudges' });
    if (!res || res.isSessionExpired || res.status !== 'success') return;
    const list = document.getElementById('judgeList');
    safeSetText(document.getElementById('judgeCount'), String(res.judges.length));
    if (!list) return;

    if (res.judges.length === 0) {
      list.innerHTML = '<li class="text-gray-400 text-center py-4">ยังไม่มีรายชื่อกรรมการในระบบ</li>';
      return;
    }

    const myAdminEmail = String(sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_LOGIN) || '').trim().toLowerCase();
    list.innerHTML = res.judges
      .map((j, idx) => {
        const jEmail = String(j.email || '').trim();
        const isSelf = myAdminEmail && jEmail.toLowerCase() === myAdminEmail;
        return `
          <li class="flex justify-between items-center bg-zinc-50/70 p-3.5 rounded-2xl border border-zinc-200">
            <div>
              <span class="font-bold text-zinc-950 text-sm">${idx + 1}. ${escapeHTML(j.name)} ${isSelf ? '<span class="text-[10px] bg-purple-50 text-[#4C1D95] border border-purple-200 px-2 py-0.5 rounded-full ml-1">คุณ</span>' : ''}</span><br>
              <span class="text-xs text-zinc-500 font-mono">${escapeHTML(jEmail)}</span>
            </div>
            ${
              isSelf
                ? '<span class="text-xs font-bold text-zinc-400 px-2"><i class="fa-solid fa-lock"></i></span>'
                : `<button type="button" data-action="delete-judge" data-email="${escapeHTML(jEmail)}" class="text-red-600 hover:text-white hover:bg-red-600 bg-white border border-red-200 w-8 h-8 rounded-full flex items-center justify-center transition"><i class="fa-solid fa-trash-can text-xs"></i></button>`
            }
          </li>`;
      })
      .join('');
  } catch {
    // Ignore error
  }
}

async function addJudge(btn) {
  const nameInput = document.getElementById('judgeNameInput');
  const emailInput = document.getElementById('judgeEmailInput');
  const name = nameInput?.value.trim() || '';
  const email = emailInput?.value.trim() || '';
  if (!name || !email) return window.Swal?.fire('แจ้งเตือน', 'กรุณากรอกชื่อและอีเมลกรรมการให้ครบถ้วน', 'warning');
  if (!email.endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`)) return window.Swal?.fire('แจ้งเตือน', 'ต้องใช้อีเมลโรงเรียน @mst.ac.th เท่านั้น', 'warning');

  setBtnLoading(btn, 'กำลังบันทึก...');
  try {
    const res = await apiCall({ action: 'addJudge', judgeName: name, judgeEmail: email });
    resetBtnLoading(btn);
    if (!res || res.isSessionExpired) return;
    if (res.status === 'success') {
      if (nameInput) nameInput.value = '';
      if (emailInput) emailInput.value = '';
      fetchJudges();
      window.Swal?.fire({ toast: true, position: 'top-end', icon: 'success', title: 'เพิ่มกรรมการสำเร็จ', showConfirmButton: false, timer: 1400 });
    } else {
      window.Swal?.fire('เกิดข้อผิดพลาด', res.message || 'ไม่สามารถเพิ่มกรรมการได้', 'error');
    }
  } catch {
    resetBtnLoading(btn);
  }
}

async function deleteJudge(email, btn) {
  const cf = await window.Swal?.fire({
    title: 'ลบรายชื่อกรรมการ?',
    text: `ต้องการลบสิทธิ์ของ ${email} ใช่หรือไม่?`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#d33',
    confirmButtonText: 'ลบรายชื่อ',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;
  setBtnLoading(btn, '');
  const res = await apiCall({ action: 'deleteJudge', email });
  resetBtnLoading(btn);
  if (res?.status === 'success') fetchJudges();
}

async function previewScores(btn) {
  setBtnLoading(btn, 'กำลังคำนวณ...');
  try {
    const res = await apiCall({ action: 'previewFinalResults' });
    resetBtnLoading(btn);
    if (!res || res.isSessionExpired || res.status !== 'success') return;

    safeSetText(document.getElementById('totalPreviewCount'), String(res.data.length));
    const container = document.getElementById('previewListContainer');
    if (!container) return;

    container.innerHTML =
      res.data.length === 0
        ? '<div class="text-center py-10 text-gray-500 font-bold">ยังไม่มีผู้สมัครที่อยู่ในสถานะ "ยืนยันสมัครต่อ" หรือยังไม่มีคะแนน</div>'
        : res.data
            .map((candidate, index) => {
              const isPassed = index < 39;
              return `
                <div class="p-3 mb-2 rounded-2xl border ${isPassed ? 'bg-white border-green-200' : 'bg-gray-50 border-red-200 opacity-80'} flex justify-between items-center">
                  <div class="flex items-center gap-3 min-w-0">
                    <div class="w-9 h-9 rounded-full ${isPassed ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-500'} flex items-center justify-center font-black text-sm shrink-0">${index + 1}</div>
                    <div class="min-w-0">
                      <p class="text-sm font-black ${isPassed ? 'text-green-800' : 'text-red-500'} truncate">${escapeHTML(candidate.name)}</p>
                      <p class="text-[11px] text-gray-500">${escapeHTML(candidate.appNum)} | ${escapeHTML(candidate.position)}</p>
                    </div>
                  </div>
                  <div class="text-right shrink-0">
                    <div class="font-black text-lg ${isPassed ? 'text-green-700' : 'text-red-500'}">${Number(candidate.score || 0).toFixed(2)}</div>
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded ${isPassed ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}">${isPassed ? 'ผ่านการคัดเลือก' : 'ไม่ผ่าน'}</span>
                  </div>
                </div>`;
            })
            .join('');

    document.getElementById('previewScoresModal')?.classList.remove('hidden');
  } catch {
    resetBtnLoading(btn);
  }
}

async function confirmFinalResults(btn) {
  const cf = await window.Swal?.fire({
    title: 'ยืนยันการประกาศผลคัดเลือก?',
    text: 'ระบบจะปรับสถานะ 39 อันดับแรกเป็น "ผ่านการคัดเลือก" และลำดับถัดไปเป็น "ไม่ผ่านการคัดเลือก" ทันที',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#16a34a',
    confirmButtonText: 'ยืนยันประมวลผล',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;

  setBtnLoading(btn, 'กำลังประมวลผล...');
  const res = await apiCall({ action: 'processFinalResults' });
  resetBtnLoading(btn);
  if (res?.status === 'success') {
    document.getElementById('previewScoresModal')?.classList.add('hidden');
    window.Swal?.fire('สำเร็จ', res.message, 'success');
    loadData(null);
  }
}

function exportPassedToExcel() {
  const yearSuffix = getCurrentYearSuffix();
  const passedData = allApplications.filter((a) => {
    if (yearSuffix && a.appNumber && !String(a.appNumber).replace(/\s/g, '').includes(`MSTSC${yearSuffix}`)) return false;
    return ['ผ่านการคัดเลือก', 'ได้รับตำแหน่งแล้ว', 'ประธานนักเรียน'].includes(String(a.status || '').trim());
  });
  if (passedData.length === 0) return window.Swal?.fire('ไม่พบข้อมูล', 'ยังไม่มีรายชื่อผู้ผ่านการคัดเลือก', 'warning');

  const safeCell = (v) => (/^[\t\r\n=+\-@]/.test(String(v ?? '').trimStart()) ? "'" + String(v ?? '') : String(v ?? ''));
  const exportArr = passedData.map((a, idx) => ({
    ลำดับที่: idx + 1,
    เลขที่ใบสมัคร: safeCell(a.appNumber),
    รหัสนักเรียน: safeCell(a.studentId),
    'ชื่อ-นามสกุล': safeCell(a.name),
    ห้อง: safeCell(a.room),
    ตำแหน่ง: safeCell(a.position),
    'พรรค/สังกัด': safeCell(a.party),
    สถานะ: safeCell(a.status)
  }));
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(exportArr), 'Passed_Candidates');
  window.XLSX.writeFile(wb, 'รายชื่อผู้ผ่านการคัดเลือกสภานักเรียน.xlsx');
}

async function syncToRegisSystem() {
  const yearSuffix = getCurrentYearSuffix();
  const fullYear = getSelectedViewYear() || String(new Date().getFullYear() + 543);
  const passedData = allApplications.filter((a) => {
    if (yearSuffix && a.appNumber && !String(a.appNumber).replace(/\s/g, '').includes(`MSTSC${yearSuffix}`)) return false;
    return ['ผ่านการคัดเลือก', 'ได้รับตำแหน่งแล้ว', 'ประธานนักเรียน'].includes(String(a.status || '').trim());
  });
  if (passedData.length === 0) return window.Swal?.fire('ไม่พบข้อมูล', 'ยังไม่มีผู้ผ่านการคัดเลือกในระบบ', 'warning');

  const parsedData = passedData.map((a) => {
    let fullName = String(a.name || '').trim();
    let prefix = '';
    for (const [rawP, normP] of [['นางสาว', 'นางสาว'], ['น.ส.', 'นางสาว'], ['เด็กชาย', 'เด็กชาย'], ['ด.ช.', 'เด็กชาย'], ['เด็กหญิง', 'เด็กหญิง'], ['ด.ญ.', 'เด็กหญิง'], ['นาย', 'นาย']]) {
      if (fullName.startsWith(rawP)) {
        prefix = normP;
        fullName = fullName.substring(rawP.length).trim();
        break;
      }
    }
    const parts = fullName.split(/\s+/);
    const lname = parts.length >= 2 ? parts.pop() : '';
    return { std_id: a.studentId, prefix, fname_th: parts.join(' '), lname_th: lname, academic_year: fullYear };
  });

  const cf = await window.Swal?.fire({
    title: 'ส่งรายชื่อไประบบรายงานตัว?',
    html: `ต้องการส่งข้อมูลผู้ผ่านการคัดเลือก <b>${parsedData.length}</b> คน ไปยังระบบ REGIS ใช่หรือไม่?`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#6A1B9A',
    confirmButtonText: 'ยืนยันส่งข้อมูล',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;

  window.Swal?.fire({ title: 'กำลังส่งข้อมูล...', allowOutsideClick: false, didOpen: () => window.Swal.showLoading() });
  try {
    const data = await AdmissionService.syncPassedToRegis(parsedData);
    if (data?.status === 'success') window.Swal?.fire('สำเร็จ', `ส่งข้อมูลจำนวน ${parsedData.length} คน เรียบร้อยแล้ว`, 'success');
    else window.Swal?.fire('เกิดข้อผิดพลาด', data?.message || 'ไม่สามารถส่งข้อมูลได้', 'error');
  } catch {
    window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อระบบรายงานตัวได้', 'error');
  }
}

async function testSystemNotification(btn) {
  const { value: formValues } = await window.Swal.fire({
    title: 'ทดสอบส่งแจ้งเตือน (อีเมล + แอป)',
    html: `
      <div class="text-left space-y-3 mt-2">
        <div>
          <label class="block text-xs font-bold text-gray-600 mb-1">รหัสนักเรียน 5 หลัก (Web Push)</label>
          <input id="swal-test-id" class="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold" placeholder="เช่น 29903">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-600 mb-1">อีเมลผู้รับ (@mst.ac.th)</label>
          <input id="swal-test-email" type="email" class="w-full border border-gray-300 rounded-xl p-2.5 text-sm font-bold" value="${escapeHTML(sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_LOGIN) || '')}">
        </div>
      </div>`,
    showCancelButton: true,
    confirmButtonText: 'ส่งทดสอบ',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#f97316',
    preConfirm: () => ({
      studentId: document.getElementById('swal-test-id')?.value.trim() || '',
      email: document.getElementById('swal-test-email')?.value.trim() || ''
    })
  });
  if (!formValues) return;

  setBtnLoading(btn, 'กำลังทดสอบ...');
  try {
    const res = await apiCall({ action: 'testNotification', ...formValues });
    if (!res || res.isSessionExpired) return;
    const mailOk = res.emailResult?.status === 'success';
    const pushOk = res.pushResult?.sent === true;
    window.Swal?.fire({
      icon: mailOk && pushOk ? 'success' : 'info',
      title: 'ผลการทดสอบส่งแจ้งเตือน',
      html: `<div class="text-left text-sm space-y-2 mt-2 bg-gray-50 p-4 rounded-xl border">
        <div><i class="fa-solid fa-envelope mr-1 text-purple-600"></i> <b>อีเมล:</b> ${mailOk ? '<span class="text-green-600 font-bold">ส่งสำเร็จ</span>' : `<span class="text-red-500 font-bold">${escapeHTML(res.emailResult?.message || 'ไม่สำเร็จ')}</span>`}</div>
        <div><i class="fa-solid fa-bell mr-1 text-amber-500"></i> <b>Web Push:</b> ${pushOk ? '<span class="text-green-600 font-bold">ส่งสำเร็จ</span>' : `<span class="text-mstPurple font-bold">${escapeHTML(res.pushResult?.reason || 'ไม่พบอุปกรณ์')}</span>`}</div>
      </div>`,
      confirmButtonColor: '#6A1B9A'
    });
  } finally {
    resetBtnLoading(btn);
  }
}

function showScoringQR() {
  const scoringUrl = ENV_CONFIG.SCORING_QR_TARGET_URL;
  window.Swal?.fire({
    title: '<strong class="text-purple-800">QR Code สำหรับกรรมการให้คะแนน</strong>',
    html: '<p class="text-sm text-gray-500 mb-3">ให้กรรมการสแกนเพื่อเข้าสู่หน้าให้คะแนนสัมภาษณ์</p>',
    imageUrl: `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(scoringUrl)}`,
    imageWidth: 250,
    imageHeight: 250,
    confirmButtonText: 'ปิดหน้าต่าง',
    confirmButtonColor: '#6A1B9A'
  });
}

function showHelp() {
  window.Swal?.fire({
    title: '<strong class="text-purple-800 text-lg">คู่มือการทำงาน 5 ขั้นตอน (ADMIN MSTSC)</strong>',
    html: `
      <div class="text-left text-xs space-y-2.5 text-gray-700 mt-2 leading-relaxed">
        <p><b>Step 1 ตั้งค่ารับสมัคร & กลุ่ม:</b> กำหนดปีการศึกษา, วันเวลารับสมัคร-ยืนยันสิทธิ์ และเปิดลิงก์กลุ่ม LINE OpenChat ให้ผู้สมัครเข้ากลุ่มประสานงาน</p>
        <p><b>Step 2 ตรวจใบสมัคร & PDF:</b> กดสร้าง PDF ที่ตกค้าง, พิมพ์ใบสมัครแล้วปรับสถานะเป็น "พิมพ์ใบสมัครแล้ว" และตรวจรับเอกสารฉบับจริง</p>
        <p><b>Step 3 จัดตารางสัมภาษณ์:</b> กดเพิ่มวันสัมภาษณ์ได้หลายวัน ตั้งโควตาคน/วัน และนาทีต่อคน ระบบจะจัดคิวและเวลาอัตโนมัติพร้อมส่งออก Excel แยกวันและพิมพ์ใบเซ็นชื่อ</p>
        <p><b>Step 4 กรรมการสัมภาษณ์:</b> เพิ่มอีเมลกรรมการ (@mst.ac.th) และเปิด QR Code ให้กรรมการให้คะแนน</p>
        <p><b>Step 5 ประกาศผล & รายงานตัว:</b> ตั้งเวลาประกาศผล, ประมวลผลคะแนน 39 อันดับ และส่งรายชื่อไประบบ REGIS</p>
      </div>`,
    confirmButtonText: 'เข้าใจแล้ว',
    confirmButtonColor: '#6A1B9A'
  });
}

// ==========================================================================
// DOMContentLoaded & Bindings
// ==========================================================================
document.addEventListener('DOMContentLoaded', async () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();

  updateNavTime();
  setInterval(updateNavTime, 1000);

  document.getElementById('btnShowHelp')?.addEventListener('click', showHelp);
  document.getElementById('btnReloadData')?.addEventListener('click', function () { loadData(this); });
  document.getElementById('btnLogoutAdmin')?.addEventListener('click', logoutAdmin);
  initAdmissionBarcodeSystem();

  // 5-Step Workflow Navigation
  document.getElementById('workflowStepNav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-step-tab]');
    if (btn) switchWorkflowStep(btn.dataset.stepTab);
  });

  // Navbar View Year Switcher & New Academic Year Wizard
  document.getElementById('viewAcademicYearSelect')?.addEventListener('change', (e) => {
    selectedViewYear = String(e.target.value || '').trim();
    selectedPreviewDayFilter = 'all';
    updateArchiveYearBanner();
    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();
    renderTable();
    updateDashboardStats();
  });

  document.getElementById('btnBackToActiveYear')?.addEventListener('click', () => {
    const activeStr = String(cachedSettings.CurrentAcademicYear || '').trim();
    if (!activeStr) return;
    selectedViewYear = activeStr;
    const navSel = document.getElementById('viewAcademicYearSelect');
    if (navSel) navSel.value = activeStr;
    updateArchiveYearBanner();
    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();
    renderTable();
    updateDashboardStats();
  });

  document.getElementById('btnStartNewYearNav')?.addEventListener('click', openStartNewAcademicYearWizard);
  document.getElementById('btnStartNewYearStep1')?.addEventListener('click', openStartNewAcademicYearWizard);

  // Step 1
  document.getElementById('academicYearInput')?.addEventListener('change', (e) => {
    selectedViewYear = String(e.target.value || '').trim();
    const navSel = document.getElementById('viewAcademicYearSelect');
    if (navSel) navSel.value = selectedViewYear;
    updateArchiveYearBanner();
    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();
    renderTable();
    updateDashboardStats();
  });
  document.getElementById('btnSaveStep1Settings')?.addEventListener('click', function () { saveSettings(this); });
  document.getElementById('btnTestNotification')?.addEventListener('click', function () { testSystemNotification(this); });

  // Step 2
  document.getElementById('btnGenerateMissingPdfs')?.addEventListener('click', function () { generateAllMissingPdfs(this); });
  document.getElementById('btnResetFilters')?.addEventListener('click', () => {
    const st = document.getElementById('filterStatus');
    const sp = document.getElementById('filterStep');
    if (st) st.value = 'all';
    if (sp) sp.value = 'all';
    renderTable();
  });
  document.getElementById('statCardsContainer')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-quick-filter]');
    if (card) quickFilterStatus(card.dataset.quickFilter || 'all');
  });
  ['filterRole', 'filterStep', 'filterStatus'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', renderTable);
  });
  document.getElementById('searchInput')?.addEventListener('keyup', renderTable);
  document.getElementById('adminTableHeader')?.addEventListener('click', (e) => {
    const target = e.target.closest('[data-sort-col]');
    if (target) handleSort(target.dataset.sortCol);
  });
  document.getElementById('adminTableBody')?.addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-action="change-status"]');
    if (sel) updateSingleStatus(sel.dataset.sheet, Number(sel.dataset.row), sel.value, sel);
  });
  document.getElementById('adminTableBody')?.addEventListener('click', (e) => {
    const qBtn = e.target.closest('button[data-action="quick-mark-printed"]');
    if (qBtn) return updateSingleStatus(qBtn.dataset.sheet, Number(qBtn.dataset.row), 'พิมพ์ใบสมัครแล้ว', null);
    const printBtn = e.target.closest('button[data-action="print-pdf"]');
    if (printBtn) return openOrPrintApplicantPdf(printBtn.dataset.sheet, Number(printBtn.dataset.row), 'print', printBtn);
    const viewBtn = e.target.closest('button[data-action="view-pdf"]');
    if (viewBtn) return openOrPrintApplicantPdf(viewBtn.dataset.sheet, Number(viewBtn.dataset.row), 'view', viewBtn);
    const pdfBtn = e.target.closest('button[data-action="generate-pdf"]');
    if (pdfBtn) generateSinglePdf(pdfBtn.dataset.sheet, Number(pdfBtn.dataset.row), pdfBtn);
  });

  // Step 3: Multi-Day Flexible Interview Scheduler
  document.getElementById('btnAddInterviewDay')?.addEventListener('click', () => {
    const last = interviewScheduleDays[interviewScheduleDays.length - 1];
    let nextDate = new Date().toISOString().slice(0, 10);
    if (last?.date && /^\d{4}-\d{2}-\d{2}$/.test(last.date)) {
      const d = new Date(`${last.date}T12:00:00+07:00`);
      d.setDate(d.getDate() + 1);
      nextDate = d.toISOString().slice(0, 10);
    }
    interviewScheduleDays.push({
      date: nextDate,
      startTime: last?.startTime || '16:00',
      breakStart: '',
      breakEnd: '',
      capacity: last?.capacity || 20,
      durationMin: last?.durationMin || 5,
      location: last?.location || ''
    });
    renderInterviewDaysBuilder();
    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();
  });

  const syncDayInputChange = (e) => {
    const fieldEl = e.target.closest('[data-day-field]');
    const cardEl = e.target.closest('[data-day-idx]');
    if (!fieldEl || !cardEl) return;
    const idx = Number(cardEl.dataset.dayIdx);
    const field = fieldEl.dataset.dayField;
    if (!interviewScheduleDays[idx]) return;
    interviewScheduleDays[idx][field] = ['capacity', 'durationMin'].includes(field)
      ? Math.max(1, Number.parseInt(fieldEl.value, 10) || 1)
      : fieldEl.value;
    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();
  };
  document.getElementById('interviewDaysContainer')?.addEventListener('input', syncDayInputChange);
  document.getElementById('interviewDaysContainer')?.addEventListener('change', syncDayInputChange);
  document.getElementById('interviewDaysContainer')?.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('button[data-action="remove-interview-day"]');
    if (!rmBtn) return;
    const idx = Number(rmBtn.dataset.dayIdx);
    const removed = interviewScheduleDays[idx];
    if (!removed) return;
    interviewScheduleDays.splice(idx, 1);
    selectedPreviewDayFilter = 'all';
    renderInterviewDaysBuilder();
    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();

    showUndoToast({
      message: `ลบวันสัมภาษณ์วันที่ ${idx + 1} แล้ว`,
      onUndo: () => {
        interviewScheduleDays.splice(idx, 0, removed);
        renderInterviewDaysBuilder();
        recalculateQueuesAndSlots();
        renderInterviewSchedulePreview();
      }
    });
  });

  document.getElementById('interviewLocationInput')?.addEventListener('input', () => {
    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();
  });
  document.getElementById('interviewDayFilterPills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-preview-day]');
    if (!btn) return;
    selectedPreviewDayFilter = btn.dataset.previewDay || 'all';
    renderInterviewSchedulePreview();
  });
  document.getElementById('btnSaveInterviewSchedule')?.addEventListener('click', function () { saveSettings(this); });
  document.getElementById('btnExportQueue')?.addEventListener('click', exportQueueToExcel);
  document.getElementById('btnPrintSignInSheet')?.addEventListener('click', printInterviewSignInSheet);

  // Step 4
  document.getElementById('btnAddJudge')?.addEventListener('click', function () { addJudge(this); });
  document.getElementById('btnShowScoringQR')?.addEventListener('click', showScoringQR);
  document.getElementById('judgeList')?.addEventListener('click', (e) => {
    const delBtn = e.target.closest('button[data-action="delete-judge"]');
    if (delBtn) deleteJudge(delBtn.dataset.email || '', delBtn);
  });

  // Step 5
  document.getElementById('btnSaveResultSettings')?.addEventListener('click', function () { saveSettings(this); });
  document.getElementById('btnPreviewScores')?.addEventListener('click', function () { previewScores(this); });
  document.getElementById('btnExportPassed')?.addEventListener('click', exportPassedToExcel);
  document.getElementById('btnSyncRegis')?.addEventListener('click', syncToRegisSystem);
  document.getElementById('btnClosePreviewModalTop')?.addEventListener('click', () => document.getElementById('previewScoresModal')?.classList.add('hidden'));
  document.getElementById('btnClosePreviewModalBottom')?.addEventListener('click', () => document.getElementById('previewScoresModal')?.classList.add('hidden'));
  const confirmFinalBtn = document.getElementById('confirmStatusBtn');
  if (confirmFinalBtn) {
    attachHoldToConfirm(confirmFinalBtn, {
      durationMs: 1200,
      holdLabel: 'กดค้างไว้เพื่อยืนยันประกาศผลทั้งระบบ...',
      onConfirm: (btn) => confirmFinalResults(btn)
    });
  }
  initPullToRefresh({ onRefresh: () => loadData(null) });

  // Auto-Login Check
  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_LOGIN, ssoSession.email);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN, ssoSession.idToken);
  }
  const savedAdmin = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_LOGIN);
  const savedToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.ADMIN_TOKEN);

  if (savedAdmin && savedToken && !isJwtExpired(savedToken)) {
    const ok = await loadData(null);
    if (ok) {
      document.getElementById('adminLoginView').style.display = 'none';
      const dashEl = document.getElementById('adminDashboardView');
      dashEl.classList.remove('hidden');
      dashEl.style.display = 'block';
      switchWorkflowStep('step2');
    } else {
      forceBounceToAdmAdminLogin();
    }
  }
});

// =========================================================================
// ระบบสแกนบาร์โค้ดใบสมัคร (เครื่องยิง USB เบื้องหลัง + กล้องมือถือ/iPad)
// =========================================================================
const scannerState = {
  usbEnabled: true,
  mode: 'verify', // 'verify' = ตรวจก่อนอัปเดต | 'express' = ยิงอัปเดตรัว
  isProcessing: false,
  cameraInstance: null,
  cameraActive: false,
  activeApp: null,
  expressQueue: [],
  queuedKeys: new Set(),
  lastScanCode: '',
  lastScanAt: 0,
  scanHistory: []
};

function playScannerBeep(ok = true) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = ok ? 1040 : 320;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.09 : 0.22));
    setTimeout(() => ctx.close().catch(() => {}), 350);
  } catch {
    // ignore audio block
  }
}

// แปลงปุ่มกายภาพ (e.code) เป็นตัวอักษรบาร์โค้ด -> ยิงติด 100% แม้เปิดแป้นภาษาไทยค้างไว้
function extractBarcodeCharFromEvent(e) {
  if (e.code) {
    if (/^Key([A-Z])$/.test(e.code)) return e.code.slice(3);
    if (/^Digit([0-9])$/.test(e.code)) return e.code.slice(5);
    if (/^Numpad([0-9])$/.test(e.code)) return e.code.slice(6);
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') return '-';
  }
  if (/^[A-Za-z0-9-]$/.test(e.key || '')) return e.key.toUpperCase();
  return null;
}

function isEditableInputEl(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const nonText = ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'range', 'color'];
    return !nonText.includes((el.type || 'text').toLowerCase());
  }
  return false;
}

function showAdmScannerToast(type, title, subtitle = '') {
  let container = document.getElementById('admScannerToastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'admScannerToastContainer';
    document.body.appendChild(container);
  }
  const styles = {
    success: { bg: 'bg-emerald-100 text-emerald-700', icon: 'fa-check' },
    warning: { bg: 'bg-amber-100 text-amber-700', icon: 'fa-exclamation' },
    error: { bg: 'bg-red-100 text-red-600', icon: 'fa-xmark' }
  };
  const st = styles[type] || styles.success;
  const el = document.createElement('div');
  el.className = 'adm-scanner-toast';
  el.innerHTML = `
    <div class="w-9 h-9 rounded-full ${st.bg} flex items-center justify-center shrink-0">
      <i class="fa-solid ${st.icon} text-sm"></i>
    </div>
    <div class="min-w-0 flex-1 text-left">
      <p class="text-xs font-extrabold text-zinc-900 truncate m-0">${escapeHTML(title)}</p>
      ${subtitle ? `<p class="text-[11px] font-semibold text-zinc-500 truncate m-0 mt-0.5">${escapeHTML(subtitle)}</p>` : ''}
    </div>
  `;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.22s ease';
    setTimeout(() => el.remove(), 240);
  }, 3200);
}

function findApplicantByScannedCode(rawCode) {
  const clean = String(rawCode || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!clean) return null;
  const compact = clean.replace(/-/g, '');
  const digitsOnly = clean.replace(/[^0-9]/g, '');
  const std5 = digitsOnly.length >= 5 ? digitsOnly.slice(-5) : digitsOnly;
  const yearSuffix = getCurrentYearSuffix();

  // 1. หาตรงตามเลขที่ใบสมัคร (MSTSC7001-001)
  let found = allApplications.find((a) => {
    const appNo = String(a.appNumber || '').trim().toUpperCase().replace(/\s+/g, '');
    return appNo === clean || appNo.replace(/-/g, '') === compact;
  });
  if (found) return found;

  // 2. หาตามรหัสนักเรียน 5 หลัก (เน้นปีการศึกษาที่กำลังดูอยู่ก่อน)
  if (std5.length >= 4) {
    const matches = allApplications.filter((a) => {
      const sid = String(a.studentId || '').replace(/[^0-9]/g, '');
      return sid === digitsOnly || (sid.length >= 5 && sid.slice(-5) === std5);
    });
    if (matches.length > 0) {
      return (
        matches.find((a) => yearSuffix && String(a.appNumber || '').includes(`MSTSC${yearSuffix}`)) ||
        matches[matches.length - 1]
      );
    }
  }
  return null;
}

function pushScanHistory(app, actionLabel, type = 'success') {
  if (!app) return;
  const nowStr = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  scannerState.scanHistory.unshift({
    sheet: app.sheet,
    rowIndex: Number(app.rowIndex),
    appNumber: app.appNumber || '-',
    name: app.name || '-',
    room: app.room || '-',
    status: actionLabel || app.status || '-',
    type,
    time: nowStr
  });
  if (scannerState.scanHistory.length > 25) scannerState.scanHistory.pop();
  renderScanHistorySidebar();
}

function renderScanHistorySidebar() {
  const listEl = document.getElementById('qsHistoryList');
  const countEl = document.getElementById('qsHistoryCount');
  if (countEl) countEl.textContent = String(scannerState.scanHistory.length);
  if (!listEl) return;

  if (scannerState.scanHistory.length === 0) {
    listEl.innerHTML = '<div class="text-center py-10 text-xs text-zinc-400">ยังไม่มีรายการสแกนในรอบนี้</div>';
    return;
  }

  const dotMap = {
    success: 'bg-emerald-500',
    warning: 'bg-amber-500',
    info: 'bg-[#4C1D95]'
  };

  listEl.innerHTML = scannerState.scanHistory
    .map(
      (item) => `
      <button type="button" data-qs-history-sheet="${escapeHTML(item.sheet)}" data-qs-history-row="${item.rowIndex}"
        class="w-full text-left p-3 rounded-2xl border border-zinc-200/80 hover:border-zinc-950 bg-zinc-50/60 hover:bg-white transition cursor-pointer">
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono text-[11px] font-extrabold text-zinc-900">${escapeHTML(item.appNumber)}</span>
          <span class="font-mono text-[10px] text-zinc-400">${escapeHTML(item.time)}</span>
        </div>
        <p class="text-xs font-bold text-zinc-800 truncate mt-0.5">${escapeHTML(item.name)} <span class="text-zinc-400 font-normal">(${escapeHTML(item.room)})</span></p>
        <div class="flex items-center gap-1.5 mt-1">
          <span class="w-1.5 h-1.5 rounded-full shrink-0 ${dotMap[item.type] || dotMap.info}"></span>
          <span class="text-[11px] font-semibold text-zinc-600 truncate">${escapeHTML(item.status)}</span>
        </div>
      </button>`
    )
    .join('');
}

function renderQuickScanIdle() {
  const body = document.getElementById('admQuickScanBody');
  const appNoEl = document.getElementById('qsAppNumber');
  if (!body) return;
  scannerState.activeApp = null;
  safeSetText(appNoEl, 'สแกนบาร์โค้ดใบสมัคร บัตรคิว หรือบัตรดิจิทัลได้ทันที');

  const stPending = document.getElementById('stPending')?.textContent || '0';
  const stSubmitted = document.getElementById('stSubmitted')?.textContent || '0';
  const stConfirmed = document.getElementById('stConfirmed')?.textContent || '0';
  const stTotal = document.getElementById('stTotal')?.textContent || '0';
  const isExpress = scannerState.mode === 'express';
  const targetVal = document.getElementById('admExpressTargetStatus')?.value || 'ส่งใบสมัครเรียบร้อย';

  body.innerHTML = `
    <div class="bg-white border border-zinc-200 rounded-3xl p-8 sm:p-12 text-center space-y-5">
      <div class="w-20 h-20 rounded-3xl bg-purple-50 border border-purple-100 text-[#4C1D95] flex items-center justify-center mx-auto">
        <i class="fa-solid fa-barcode text-4xl"></i>
      </div>
      <div class="space-y-1.5">
        <span class="inline-flex items-center gap-2 px-3 py-1 rounded-full ${isExpress ? 'bg-purple-50 text-[#4C1D95] border-purple-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'} border text-xs font-bold">
          <span class="w-2 h-2 rounded-full ${isExpress ? 'bg-[#4C1D95]' : 'bg-emerald-500'} animate-pulse"></span>
          ${isExpress ? `โหมดยิงอัปเดตรัว · เป้าหมาย: ${escapeHTML(targetVal)}` : 'โหมดตรวจก่อนอัปเดต · พร้อมรับสัญญาณสแกน'}
        </span>
        <h3 class="text-xl sm:text-2xl font-extrabold text-zinc-950 pt-1">ยิงบาร์โค้ดเพื่อตรวจสอบและอัปเดตสถานะ</h3>
        <p class="text-xs sm:text-sm text-zinc-500 max-w-md mx-auto">รองรับบาร์โค้ดบนหัวใบสมัคร PDF, บาร์โค้ดบนบัตรคิวสัมภาษณ์ และรหัสนักเรียนด้านหลังบัตรดิจิทัล (ใช้ได้แม้เปิดแป้นภาษาไทย)</p>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 max-w-xl mx-auto">
        <div class="bg-[#F5F5F7] rounded-2xl p-3 border border-zinc-200/70">
          <p class="text-[11px] font-semibold text-zinc-500">ผู้สมัครทั้งหมด</p>
          <p class="text-xl font-extrabold text-zinc-950 font-mono mt-0.5">${escapeHTML(stTotal)}</p>
        </div>
        <div class="bg-[#F5F5F7] rounded-2xl p-3 border border-zinc-200/70">
          <p class="text-[11px] font-semibold text-amber-700">รอพิมพ์ / พิมพ์แล้ว</p>
          <p class="text-xl font-extrabold text-amber-600 font-mono mt-0.5">${escapeHTML(stPending)}</p>
        </div>
        <div class="bg-[#F5F5F7] rounded-2xl p-3 border border-zinc-200/70">
          <p class="text-[11px] font-semibold text-emerald-700">ส่งเอกสารครบ</p>
          <p class="text-xl font-extrabold text-emerald-700 font-mono mt-0.5">${escapeHTML(stSubmitted)}</p>
        </div>
        <div class="bg-[#F5F5F7] rounded-2xl p-3 border border-zinc-200/70">
          <p class="text-[11px] font-semibold text-blue-700">ยืนยันสัมภาษณ์</p>
          <p class="text-xl font-extrabold text-blue-700 font-mono mt-0.5">${escapeHTML(stConfirmed)}</p>
        </div>
      </div>
    </div>
  `;
}

function openFullScreenScanStation(app = null) {
  const modal = document.getElementById('admQuickScanModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  renderScanHistorySidebar();
  if (app) renderQuickScanModal(app);
  else if (scannerState.activeApp) renderQuickScanModal(scannerState.activeApp);
  else renderQuickScanIdle();
}

function closeFullScreenScanStation() {
  document.getElementById('admQuickScanModal')?.classList.add('hidden');
  document.body.classList.remove('overflow-hidden');
  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

async function applyQuickScanStatus(app, newStatus, btnEl = null) {
  if (!app || scannerState.isProcessing) return;
  const currentSt = String(app.status || 'รอตรวจสอบ').trim();
  if (currentSt === newStatus) {
    playScannerBeep(false);
    showAdmScannerToast('warning', `เป็นสถานะ "${newStatus}" อยู่แล้ว`, `${app.appNumber} · ${app.name}`);
    pushScanHistory(app, `ซ้ำ: ${newStatus}`, 'warning');
    return;
  }

  scannerState.isProcessing = true;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.classList.add('opacity-50');
  }

  try {
    const res = await apiCall({
      action: 'updateStatus',
      sheet: app.sheet,
      rowIndex: Number(app.rowIndex),
      status: newStatus
    });
    if (!res || res.status !== 'success') throw new Error(res?.message || 'ไม่สามารถบันทึกสถานะได้');

    const idx = allApplications.findIndex(
      (a) => a.sheet === app.sheet && Number(a.rowIndex) === Number(app.rowIndex)
    );
    if (idx !== -1) allApplications[idx].status = newStatus;
    app.status = newStatus;

    recalculateQueuesAndSlots();
    renderInterviewSchedulePreview();
    updateDashboardStats();
    renderTable();

    playScannerBeep(true);
    showAdmScannerToast('success', `${newStatus}`, `${app.appNumber} · ${app.name}`);
    pushScanHistory(app, newStatus, 'success');

    const isStationOpen = !document.getElementById('admQuickScanModal')?.classList.contains('hidden');
    if (isStationOpen || scannerState.mode === 'verify') {
      renderQuickScanModal(app, scannerState.mode === 'express' ? `บันทึกอัตโนมัติเป็น "${newStatus}" สำเร็จ` : '');
    }
  } catch (err) {
    playScannerBeep(false);
    showAdmScannerToast('error', 'อัปเดตสถานะไม่สำเร็จ', err?.message || app.appNumber);
  } finally {
    scannerState.isProcessing = false;
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.classList.remove('opacity-50');
    }
  }
}

function renderQuickScanModal(app, expressBannerText = '') {
  const modal = document.getElementById('admQuickScanModal');
  const body = document.getElementById('admQuickScanBody');
  const appNoEl = document.getElementById('qsAppNumber');
  if (!modal || !body) return;

  scannerState.activeApp = app;
  safeSetText(appNoEl, `${app.appNumber || '-'} · ${app.position || '-'}`);

  const curStatus = String(app.status || 'รอตรวจสอบ').trim();
  const meta = getApplicantStepMeta(curStatus);
  const photoUrl =
    app.photoUrl && /^https?:\/\//i.test(String(app.photoUrl).trim())
      ? escapeHTML(String(app.photoUrl).trim())
      : '/logo.webp';
  const hasPdf = Boolean(app.pdfLink && /^https?:\/\//i.test(String(app.pdfLink).trim()));
  const queueText = app.queueNumber ? `คิว Q-${String(app.queueNumber).padStart(3, '0')}` : '';
  const slotText = app.interviewSlot && !app.interviewSlot.isOverflow
    ? `${app.interviewSlot.dateThai} (${app.interviewSlot.timeRange})`
    : '';

  const mainButtons = [
    { status: 'พิมพ์ใบสมัครแล้ว', label: 'พิมพ์ใบสมัครแล้ว', icon: 'fa-print', cls: 'bg-blue-50 hover:bg-blue-600 text-blue-800 hover:text-white border-blue-200' },
    { status: 'ส่งใบสมัครเรียบร้อย', label: 'ส่งใบสมัครเรียบร้อย (เอกสารครบ)', icon: 'fa-circle-check', cls: 'bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border-emerald-200' },
    { status: 'ยืนยันสมัครต่อ', label: 'ยืนยันสมัครต่อ (เข้าสัมภาษณ์)', icon: 'fa-user-check', cls: 'bg-indigo-50 hover:bg-indigo-600 text-indigo-800 hover:text-white border-indigo-200' },
    { status: 'ขาดสอบ', label: 'ขาดสอบ', icon: 'fa-user-xmark', cls: 'bg-zinc-100 hover:bg-zinc-800 text-zinc-700 hover:text-white border-zinc-200' }
  ];

  const rejectButtons = [
    'เอกสารไม่เรียบร้อย (ไม่ได้แนบผลการเรียน)',
    'เอกสารไม่เรียบร้อย (ไม่มีความคิดเห็นของหัวหน้าระดับ)',
    'เอกสารไม่เรียบร้อย (ไม่มีความคิดเห็นของครูที่ปรึกษา)',
    'เอกสารไม่เรียบร้อย (ไม่มีความคิดเห็นของผู้ปกครอง)'
  ];

  body.innerHTML = `
    <div class="bg-white border border-zinc-200 rounded-3xl p-5 sm:p-7 space-y-6">
      ${expressBannerText ? `
        <div class="flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-extrabold">
          <i class="fa-solid fa-circle-check text-emerald-600 text-base"></i>
          <span>${escapeHTML(expressBannerText)}</span>
        </div>
      ` : ''}

      <!-- ข้อมูลผู้สมัคร -->
      <div class="flex flex-col sm:flex-row items-center sm:items-start gap-5 pb-5 border-b border-zinc-100">
        <img src="${photoUrl}" alt="${escapeHTML(app.name)}" class="w-24 h-32 sm:w-28 sm:h-36 rounded-2xl object-cover border border-zinc-200 bg-zinc-50 shrink-0">
        <div class="min-w-0 flex-1 text-center sm:text-left space-y-2">
          <div class="flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
            <span class="font-mono font-extrabold text-xs bg-zinc-950 text-white px-2.5 py-0.5 rounded-full">${escapeHTML(app.appNumber)}</span>
            <span class="font-mono font-bold text-xs bg-zinc-100 px-2.5 py-0.5 rounded-full border border-zinc-200 text-zinc-700">${escapeHTML(app.studentId)}</span>
            <span class="text-xs font-bold text-[#4C1D95] bg-purple-50 px-2.5 py-0.5 rounded-full border border-purple-200">ห้อง ${escapeHTML(app.room)}</span>
            ${queueText ? `<span class="font-mono text-xs font-extrabold bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-0.5 rounded-full">${escapeHTML(queueText)}</span>` : ''}
          </div>
          <h3 class="text-xl sm:text-2xl font-extrabold text-zinc-950 leading-snug">${escapeHTML(app.name)}</h3>
          <p class="text-xs sm:text-sm font-semibold text-zinc-500">
            <span>${escapeHTML(app.position || '-')}</span> ·
            <span><i class="fa-solid fa-flag text-zinc-400 mr-1"></i>${escapeHTML(app.party || '-')}</span>
          </p>
          ${slotText ? `<p class="text-xs font-bold text-blue-700"><i class="fa-regular fa-clock mr-1"></i>รอบสัมภาษณ์: ${escapeHTML(slotText)}</p>` : ''}
          <div class="pt-1 flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <span class="inline-flex items-center gap-1.5 text-xs font-extrabold px-3 py-1 rounded-full border ${meta.badgeClass}">
              <span class="w-2 h-2 rounded-full ${meta.dotClass}"></span>${escapeHTML(curStatus)}
            </span>
            ${hasPdf ? `
              <button type="button" data-qs-print="print" class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs font-bold transition cursor-pointer">
                <i class="fa-solid fa-print text-[11px]"></i> พิมพ์ใบสมัคร
              </button>
              <button type="button" data-qs-print="view" class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white hover:border-red-500 text-red-700 border border-red-200 text-xs font-bold transition cursor-pointer">
                <i class="fa-regular fa-file-pdf"></i> ดู PDF
              </button>
            ` : ''}
          </div>
        </div>
      </div>

      <!-- ปุ่มอัปเดตสถานะหลัก (ขนาดใหญ่ กดง่าย) -->
      <div class="space-y-2.5">
        <p class="text-[11px] font-extrabold uppercase tracking-wider text-zinc-500">อัปเดตสถานะใน 1 คลิก</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          ${mainButtons.map((b) => `
            <button type="button" data-qs-status="${escapeHTML(b.status)}" ${curStatus === b.status ? 'disabled' : ''}
              class="py-3.5 px-4 rounded-2xl border text-xs sm:text-sm font-bold transition flex items-center justify-center gap-2 cursor-pointer ${curStatus === b.status ? 'bg-zinc-950 text-white border-zinc-950 opacity-75 cursor-default' : b.cls}">
              <i class="fa-solid ${b.icon}"></i>
              <span>${escapeHTML(b.label)}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <!-- ปุ่มตีกลับเอกสาร -->
      <div class="space-y-2 pt-3 border-t border-zinc-100">
        <p class="text-[11px] font-extrabold uppercase tracking-wider text-amber-700">ตีกลับเอกสารไม่เรียบร้อย</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          ${rejectButtons.map((st) => `
            <button type="button" data-qs-status="${escapeHTML(st)}"
              class="text-left py-2.5 px-3.5 rounded-xl border border-amber-200 bg-amber-50/70 hover:bg-amber-500 text-amber-900 hover:text-white text-xs font-bold transition cursor-pointer">
              <i class="fa-solid fa-triangle-exclamation mr-1.5"></i>${escapeHTML(st)}
            </button>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
}

async function drainExpressScanQueue() {
  if (scannerState.isProcessing) return;
  while (scannerState.expressQueue.length > 0) {
    const job = scannerState.expressQueue.shift();
    if (!job) continue;
    try {
      await applyQuickScanStatus(job.app, job.targetStatus, null);
    } finally {
      scannerState.queuedKeys.delete(job.key);
    }
  }
}

async function handleAdmissionBarcodeScan(rawCode) {
  const clean = String(rawCode || '').trim().toUpperCase();
  if (clean.length < 4) return;

  const now = Date.now();
  if (clean === scannerState.lastScanCode && now - scannerState.lastScanAt < 3000) {
    return;
  }
  scannerState.lastScanCode = clean;
  scannerState.lastScanAt = now;

  const app = findApplicantByScannedCode(clean);
  if (!app) {
    playScannerBeep(false);
    showAdmScannerToast('error', 'ไม่พบใบสมัครจากบาร์โค้ดนี้', `รหัสที่สแกน: ${clean}`);
    return;
  }

  if (scannerState.mode === 'express') {
    const targetStatus = document.getElementById('admExpressTargetStatus')?.value || 'ส่งใบสมัครเรียบร้อย';
    const key = `${app.sheet}:${app.rowIndex}`;

    if (scannerState.queuedKeys.has(key)) {
      showAdmScannerToast('warning', 'ใบสมัครนี้อยู่ในคิวกำลังบันทึกแล้ว', `${app.appNumber} · ${app.name}`);
      return;
    }

    if (String(app.status || 'รอตรวจสอบ').trim() === targetStatus) {
      playScannerBeep(false);
      showAdmScannerToast('warning', `เป็นสถานะ "${targetStatus}" อยู่แล้ว`, `${app.appNumber} · ${app.name}`);
      pushScanHistory(app, `ซ้ำ: ${targetStatus}`, 'warning');
      if (!document.getElementById('admQuickScanModal')?.classList.contains('hidden')) {
        renderQuickScanModal(app);
      }
      return;
    }

    scannerState.queuedKeys.add(key);
    scannerState.expressQueue.push({ key, app, targetStatus });

    if (scannerState.isProcessing) {
      showAdmScannerToast('warning', `รับเข้าคิวแล้ว (รออีก ${scannerState.expressQueue.length} ใบ)`, `${app.appNumber} · ${app.name}`);
    }
    await drainExpressScanQueue();
  } else {
    if (scannerState.isProcessing) return;
    playScannerBeep(true);
    pushScanHistory(app, `เปิดตรวจ (${app.status || 'รอตรวจสอบ'})`, 'info');
    openFullScreenScanStation(app);
  }
}

async function stopAdmCameraScanner() {
  if (scannerState.cameraInstance && scannerState.cameraActive) {
    await scannerState.cameraInstance.stop().catch(() => {});
    try { scannerState.cameraInstance.clear(); } catch {}
  }
  scannerState.cameraActive = false;
  document.getElementById('admCameraModal')?.classList.add('hidden');
}

async function openAdmCameraScanner() {
  const modal = document.getElementById('admCameraModal');
  if (!modal) return;
  modal.classList.remove('hidden');

  if (!window.Html5Qrcode) {
    showAdmScannerToast('warning', 'ไม่พบไลบรารีกล้อง', 'สามารถพิมพ์เลขที่ใบสมัครด้านล่างแทนได้');
    return;
  }

  if (scannerState.cameraActive) return;
  const formats = window.Html5QrcodeSupportedFormats
    ? [
        window.Html5QrcodeSupportedFormats.CODE_128,
        window.Html5QrcodeSupportedFormats.QR_CODE,
        window.Html5QrcodeSupportedFormats.CODE_39,
        window.Html5QrcodeSupportedFormats.EAN_13
      ]
    : undefined;

  scannerState.cameraInstance = new window.Html5Qrcode('admCameraReader', formats ? { formatsToSupport: formats } : undefined);
  try {
    await scannerState.cameraInstance.start(
      { facingMode: 'environment' },
      { fps: 12, qrbox: { width: 280, height: 120 } },
      async (decodedText) => {
        const clean = String(decodedText || '').trim();
        if (!clean) return;
        if (scannerState.mode === 'verify') {
          await stopAdmCameraScanner();
        }
        await handleAdmissionBarcodeScan(clean);
      }
    );
    scannerState.cameraActive = true;
  } catch {
    showAdmScannerToast('error', 'ไม่สามารถเปิดกล้องได้', 'กรุณาอนุญาตสิทธิ์กล้องในเบราว์เซอร์ หรือพิมพ์รหัสแทน');
  }
}

function setAdmissionScanMode(mode) {
  scannerState.mode = mode === 'express' ? 'express' : 'verify';
  const isExpress = scannerState.mode === 'express';

  const activeVerifyCls = 'px-3 py-1 rounded-full bg-zinc-950 text-white transition cursor-pointer';
  const activeExpressCls = 'px-3 py-1 rounded-full bg-[#4C1D95] text-white transition cursor-pointer';
  const idleCls = 'px-3 py-1 rounded-full text-zinc-600 hover:text-zinc-950 transition cursor-pointer';

  ['btnScanModeVerify', 'qsBtnModeVerify'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.className = !isExpress ? activeVerifyCls : idleCls;
  });
  ['btnScanModeExpress', 'qsBtnModeExpress'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.className = isExpress ? activeExpressCls : idleCls;
  });
  ['admExpressTargetStatus', 'qsExpressTargetStatus'].forEach((id) => {
    document.getElementById(id)?.classList.toggle('hidden', !isExpress);
  });

  const hint = document.getElementById('admScannerHintText');
  if (hint) {
    safeSetText(
      hint,
      isExpress
        ? 'โหมดยิงอัปเดตรัว: ยิงบาร์โค้ดต่อเนื่องเพื่อบันทึกสถานะเป้าหมายทันทีโดยไม่ต้องจับเมาส์'
        : 'ยิงบาร์โค้ดบนใบสมัคร บัตรคิวสัมภาษณ์ หรือรหัสนักเรียนบนบัตรดิจิทัลได้ทันที (ใช้ได้แม้แป้นพิมพ์เป็นภาษาไทย)'
    );
  }
  if (!scannerState.activeApp && !document.getElementById('admQuickScanModal')?.classList.contains('hidden')) {
    renderQuickScanIdle();
  }
}

function initAdmissionBarcodeSystem() {
  document.getElementById('btnToggleAdmUsbScanner')?.addEventListener('click', () => {
    scannerState.usbEnabled = !scannerState.usbEnabled;
    const lbl = document.getElementById('admUsbScannerLabel');
    const btn = document.getElementById('btnToggleAdmUsbScanner');
    if (lbl) lbl.textContent = scannerState.usbEnabled ? 'สแกน USB: เปิด' : 'สแกน USB: ปิด';
    if (btn) {
      btn.classList.toggle('text-[#4C1D95]', scannerState.usbEnabled);
      btn.classList.toggle('border-purple-200', scannerState.usbEnabled);
      btn.classList.toggle('text-zinc-400', !scannerState.usbEnabled);
      btn.classList.toggle('border-zinc-200', !scannerState.usbEnabled);
    }
    showAdmScannerToast(
      scannerState.usbEnabled ? 'success' : 'warning',
      scannerState.usbEnabled ? 'เปิดรับเครื่องสแกน USB แล้ว' : 'พักรับเครื่องสแกน USB ชั่วคราว'
    );
  });

  document.getElementById('btnOpenAdmScanStation')?.addEventListener('click', () => openFullScreenScanStation(null));
  document.getElementById('btnOpenAdmCameraScan')?.addEventListener('click', openAdmCameraScanner);
  document.getElementById('qsBtnCameraScan')?.addEventListener('click', openAdmCameraScanner);
  document.getElementById('btnCloseAdmCameraModal')?.addEventListener('click', stopAdmCameraScanner);
  document.getElementById('btnCloseQuickScanModal')?.addEventListener('click', closeFullScreenScanStation);

  document.getElementById('qsBtnToggleFullscreen')?.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  document.getElementById('btnScanModeVerify')?.addEventListener('click', () => setAdmissionScanMode('verify'));
  document.getElementById('btnScanModeExpress')?.addEventListener('click', () => setAdmissionScanMode('express'));
  document.getElementById('qsBtnModeVerify')?.addEventListener('click', () => setAdmissionScanMode('verify'));
  document.getElementById('qsBtnModeExpress')?.addEventListener('click', () => setAdmissionScanMode('express'));

  // ซิงค์ค่า Dropdown สถานะเป้าหมายระหว่างหน้าตารางกับหน้าเต็มจอ
  const mainTargetSel = document.getElementById('admExpressTargetStatus');
  const qsTargetSel = document.getElementById('qsExpressTargetStatus');
  mainTargetSel?.addEventListener('change', () => {
    if (qsTargetSel) qsTargetSel.value = mainTargetSel.value;
    if (!scannerState.activeApp) renderQuickScanIdle();
  });
  qsTargetSel?.addEventListener('change', () => {
    if (mainTargetSel) mainTargetSel.value = qsTargetSel.value;
    if (!scannerState.activeApp) renderQuickScanIdle();
  });

  document.getElementById('admManualBarcodeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = document.getElementById('admManualBarcodeInput');
    const val = String(inp?.value || '').trim();
    if (!val) return;
    inp.value = '';
    await stopAdmCameraScanner();
    await handleAdmissionBarcodeScan(val);
  });

  document.getElementById('qsManualSearchForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = document.getElementById('qsManualSearchInput');
    const val = String(inp?.value || '').trim();
    if (!val) return;
    inp.value = '';
    inp.blur();
    scannerState.lastScanCode = ''; // อนุญาตให้ค้นหาซ้ำด้วยมือทันที
    await handleAdmissionBarcodeScan(val);
  });

  document.getElementById('qsBtnClearHistory')?.addEventListener('click', () => {
    if (scannerState.scanHistory.length === 0) return;
    const backup = [...scannerState.scanHistory];
    scannerState.scanHistory = [];
    renderScanHistorySidebar();
    showUndoToast({
      message: `ล้างประวัติสแกน ${backup.length} รายการแล้ว`,
      onUndo: () => {
        scannerState.scanHistory = backup;
        renderScanHistorySidebar();
      }
    });
  });

  document.getElementById('qsHistoryList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-qs-history-sheet]');
    if (!btn) return;
    const found = allApplications.find(
      (a) => a.sheet === btn.dataset.qsHistorySheet && Number(a.rowIndex) === Number(btn.dataset.qsHistoryRow)
    );
    if (found) renderQuickScanModal(found);
  });

  document.getElementById('admQuickScanBody')?.addEventListener('click', (e) => {
    const printBtn = e.target.closest('button[data-qs-print]');
    if (printBtn && scannerState.activeApp) {
      openOrPrintApplicantPdf(scannerState.activeApp.sheet, Number(scannerState.activeApp.rowIndex), printBtn.dataset.qsPrint, printBtn);
      return;
    }
    const btn = e.target.closest('button[data-qs-status]');
    if (!btn || !scannerState.activeApp) return;
    applyQuickScanStatus(scannerState.activeApp, btn.dataset.qsStatus, btn);
  });

  // เอนจิ้นดักคีย์บอร์ดเครื่องยิงบาร์โค้ด USB เบื้องหลัง + ปุ่ม Esc ปิดหน้าเต็มจอ
  let scanBuffer = '';
  let lastKeyTime = 0;

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        const camOpen = !document.getElementById('admCameraModal')?.classList.contains('hidden');
        const stationOpen = !document.getElementById('admQuickScanModal')?.classList.contains('hidden');
        if (camOpen) {
          stopAdmCameraScanner();
          return;
        }
        if (stationOpen) {
          closeFullScreenScanStation();
          return;
        }
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!scannerState.usbEnabled) return;

      const dash = document.getElementById('adminDashboardView');
      if (!dash || dash.classList.contains('hidden')) return;
      if (isEditableInputEl(document.activeElement)) {
        scanBuffer = '';
        return;
      }

      const now = Date.now();
      if (now - lastKeyTime > 90) scanBuffer = '';

      if (e.key === 'Enter') {
        if (scanBuffer.length >= 4 && now - lastKeyTime <= 130) {
          e.preventDefault();
          e.stopPropagation();
          const code = scanBuffer;
          scanBuffer = '';
          handleAdmissionBarcodeScan(code);
        } else {
          scanBuffer = '';
        }
        return;
      }

      const ch = extractBarcodeCharFromEvent(e);
      if (ch !== null) {
        scanBuffer += ch;
        lastKeyTime = now;
      } else if ((e.key || '').length === 1) {
        scanBuffer = '';
      }
    },
    true
  );
}

// =========================================================================
// สั่งพิมพ์ / เปิดดูใบสมัคร PDF โดยตรงผ่าน Proxy (ไม่ต้องเข้า Google Drive)
// =========================================================================
let activePrintIframe = null;
let activePrintBlobUrl = '';

function cleanupDirectPrintFrame() {
  if (activePrintIframe) {
    activePrintIframe.remove();
    activePrintIframe = null;
  }
  if (activePrintBlobUrl) {
    URL.revokeObjectURL(activePrintBlobUrl);
    activePrintBlobUrl = '';
  }
}

async function openOrPrintApplicantPdf(sheetName, rowIndex, mode = 'print', btn = null) {
  if (!sheetName || !rowIndex) return;
  const app = allApplications.find((a) => a.sheet === sheetName && Number(a.rowIndex) === Number(rowIndex));

  // สำหรับมือถือ/iPad หรือโหมดเปิดดู -> เปิดแท็บรอไว้ก่อนกันเบราว์เซอร์บล็อก Popup
  const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const useNewTab = mode === 'view' || isIOS;
  const popupWin = useNewTab ? window.open('', '_blank') : null;
  if (popupWin) {
    popupWin.document.write(
      '<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>กำลังโหลดใบสมัคร PDF...</title></head>' +
      '<body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;font-family:sans-serif;color:#3f3f46;background:#f5f5f7;">' +
      '<div>กำลังเตรียมไฟล์ใบสมัคร PDF...</div></body></html>'
    );
  }

  setBtnLoading(btn, mode === 'print' ? '' : '');
  showInlineLoader(mode === 'print' ? 'กำลังดึงไฟล์ใบสมัครเข้าหน้าพร้อมพิมพ์...' : 'กำลังเปิดไฟล์ใบสมัคร PDF...');

  try {
    const signed = await apiCall({ action: 'getSignedPdf', sheet: sheetName, rowIndex: Number(rowIndex) });
    if (!signed || signed.status !== 'success' || !signed.url) {
      throw new Error(signed?.message || 'ไม่พบไฟล์ใบสมัคร PDF');
    }

    if (useNewTab) {
      hideInlineLoader();
      if (popupWin && !popupWin.closed) {
        popupWin.location.replace(signed.url);
      } else {
        window.open(signed.url, '_blank', 'noopener,noreferrer');
      }
      return;
    }

    // โหมดพิมพ์ทันทีบนคอมพิวเตอร์ (Chrome / Edge / Safari Desktop)
    const pdfRes = await fetch(signed.url, { credentials: 'same-origin' });
    if (!pdfRes.ok) {
      throw new Error('ไม่สามารถโหลดไฟล์ PDF ได้ (หากเป็นไฟล์เก่ากรุณากดปุ่มสร้าง PDF ใหม่ 1 ครั้ง)');
    }

    const pdfBlob = await pdfRes.blob();
    cleanupDirectPrintFrame();
    activePrintBlobUrl = URL.createObjectURL(pdfBlob);

    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
    iframe.src = activePrintBlobUrl;
    activePrintIframe = iframe;

    iframe.onload = () => {
      hideInlineLoader();
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          window.open(activePrintBlobUrl, '_blank');
        }

        // ถ้าสถานะยังเป็น "รอตรวจสอบ" ถามย้ำหลังสั่งพิมพ์เสร็จให้เปลี่ยนเป็น "พิมพ์ใบสมัครแล้ว" ใน 1 คลิก
        if (app && String(app.status || 'รอตรวจสอบ').trim() === 'รอตรวจสอบ') {
          setTimeout(async () => {
            const ans = await window.Swal?.fire({
              title: 'พิมพ์ใบสมัครเรียบร้อยแล้วหรือไม่?',
              html: `<p class="text-xs text-zinc-600">ต้องการเปลี่ยนสถานะของ <b>${escapeHTML(app.name)}</b> (${escapeHTML(app.appNumber)}) เป็น <b>"พิมพ์ใบสมัครแล้ว"</b> เลยไหม?</p>`,
              icon: 'question',
              showCancelButton: true,
              confirmButtonText: 'ใช่, เปลี่ยนเป็นพิมพ์แล้ว',
              cancelButtonText: 'ยังก่อน',
              confirmButtonColor: '#111827'
            });
            if (ans?.isConfirmed) {
              updateSingleStatus(sheetName, rowIndex, 'พิมพ์ใบสมัครแล้ว', null);
            }
          }, 800);
        }
      }, 280);
    };

    document.body.appendChild(iframe);
  } catch (err) {
    hideInlineLoader();
    if (popupWin && !popupWin.closed) popupWin.close();
    window.Swal?.fire('ไม่สามารถเปิดไฟล์ PDF ได้', err?.message || 'กรุณาลองใหม่อีกครั้ง', 'error');
  } finally {
    resetBtnLoading(btn);
  }
}