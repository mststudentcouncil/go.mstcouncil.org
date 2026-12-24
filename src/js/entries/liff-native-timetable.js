/**
 * @file liff-native-timetable.js
 * @description โมดูลตารางเรียนและตารางสอนอัจฉริยะ (Native View ภายใน MSTSC CONNECT Super App)
 * รองรับการสกัดตารางจากไฟล์ PDF งานวิชาการ, แถบสถานะคาบเรียนสด, ปักหมุดตาราง และจดโน้ตรายวิชา
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  getAppState,
  navigateToView,
  registerNativeViewController,
  triggerHaptic
} from './liff-richmenu.main.js';

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const WORKER_API_URL = ENV_CONFIG.ENDPOINTS.TIMETABLE_WORKER;
const PINNED_KEY = ENV_CONFIG.STORAGE_KEYS.TIMETABLE_PINNED;
const NOTES_KEY = ENV_CONFIG.STORAGE_KEYS.TIMETABLE_NOTES;
const TEACHER_NAME_CACHE_KEY = ENV_CONFIG.STORAGE_KEYS.TIMETABLE_TEACHER_NAMES;

let teacherFullNameMap = {};
try {
  teacherFullNameMap = JSON.parse(localStorage.getItem(TEACHER_NAME_CACHE_KEY) || '{}');
} catch {
  teacherFullNameMap = {};
}

const MST_PERIODS = Object.freeze([
  { period: 0, range: '08.15-08.30', start: '08:15', end: '08:30', label: 'คาบ 0 (โฮมรูม)' },
  { period: 1, range: '08.30-09.20', start: '08:30', end: '09:20', label: 'คาบที่ 1' },
  { period: 2, range: '09.20-10.10', start: '09:20', end: '10:10', label: 'คาบที่ 2' },
  { period: 3, range: '10.10-11.00', start: '10:10', end: '11:00', label: 'คาบที่ 3' },
  { period: 4, range: '11.00-11.50', start: '11:00', end: '11:50', label: 'คาบที่ 4' },
  { period: 5, range: '11.50-12.40', start: '11:50', end: '12:40', label: 'คาบที่ 5' },
  { period: 6, range: '12.40-13.30', start: '12:40', end: '13:30', label: 'คาบที่ 6' },
  { period: 7, range: '13.30-14.20', start: '13:30', end: '14:20', label: 'คาบที่ 7' },
  { period: 8, range: '14.20-15.10', start: '14:20', end: '15:10', label: 'คาบที่ 8' },
  { period: 9, range: '15.10-16.00', start: '15:10', end: '16:00', label: 'คาบที่ 9' },
  { period: 10, range: '16.00-16.50', start: '16:00', end: '16:50', label: 'คาบที่ 10' }
]);

const DAY_NAMES = Object.freeze({
  1: 'วันจันทร์',
  2: 'วันอังคาร',
  3: 'วันพุธ',
  4: 'วันพฤหัสบดี',
  5: 'วันศุกร์'
});

const DAY_PERIOD_THEMES = Object.freeze({
  1: 'bg-amber-100/70 border-amber-300/80 text-amber-900',
  2: 'bg-pink-100/70 border-pink-300/80 text-pink-900',
  3: 'bg-emerald-100/70 border-emerald-300/80 text-emerald-900',
  4: 'bg-orange-100/70 border-orange-300/80 text-orange-900',
  5: 'bg-sky-100/70 border-sky-300/80 text-sky-900'
});

const catalogData = {
  semester: '',
  studentDriveUrl: 'http://www.mst.ac.th/index.php',
  teacherDriveUrl: 'http://www.mst.ac.th/index.php',
  studentGroups: [],
  teacherGroups: []
};

let activeTab = 'student';
let currentMode = 'student';
const initTodayNum = new Date().getDay();
let selectedDay = initTodayNum >= 1 && initTodayNum <= 5 ? initTodayNum : 0;
let currentScheduleData = { header: '-', type: 'student', entries: [] };
let currentFileMeta = null;
let lastPdfDoc = null;
let catalogSyncedOnce = false;
let liveBannerTimer = null;
let isCatalogLoading = false;
let isScheduleLoading = false;
let scheduleLoadSeq = 0;

function setTimetableInitialLoading(loading, titleText = '', subText = '') {
  const loadingEl = document.getElementById('tt_loadingScreen');
  const mainEl = document.getElementById('tt_mainScreen');
  if (!loadingEl || !mainEl) return;

  if (loading) {
    const { currentLang } = getAppState();
    const isEn = currentLang === 'en';
    safeSetText(
      document.getElementById('tt_loadingTitle'),
      titleText || (isEn ? 'Loading Timetable...' : 'กำลังโหลดข้อมูลตารางเรียน...')
    );
    safeSetText(
      document.getElementById('tt_loadingSub'),
      subText ||
        (isEn
          ? 'Syncing class schedules & teacher rosters'
          : 'กำลังเชื่อมต่อและจัดเตรียมตารางเรียน-ตารางสอนล่าสุด')
    );
    mainEl.classList.add('hidden');
    mainEl.classList.remove('flex');
    loadingEl.classList.remove('hidden');
    loadingEl.classList.add('flex');
  } else {
    loadingEl.classList.add('hidden');
    loadingEl.classList.remove('flex');
    mainEl.classList.remove('hidden');
    mainEl.classList.add('flex');
  }
}

function buildScheduleSkeletonHtml(loadingLabel = '') {
  const { currentLang } = getAppState();
  const isEn = currentLang === 'en';
  const msg =
    loadingLabel || (isEn ? 'Loading schedule data...' : 'กำลังดึงข้อมูลตารางเรียน...');

  const skeletonCard = `
    <div class="bg-white/85 backdrop-blur-md rounded-[20px] p-3.5 border border-purple-100/80 shadow-2xs animate-pulse flex items-center gap-3">
      <div class="w-14 h-12 rounded-xl bg-purple-100/70 shrink-0"></div>
      <div class="flex-1 space-y-2 min-w-0">
        <div class="h-3.5 bg-purple-100/80 rounded-full w-3/5"></div>
        <div class="h-2.5 bg-slate-100 rounded-full w-2/5"></div>
      </div>
      <div class="w-12 h-6 rounded-lg bg-amber-100/70 shrink-0"></div>
    </div>
  `;

  return `
    <div class="space-y-2.5">
      <div class="bg-white/90 backdrop-blur-md px-4 py-3 rounded-2xl border border-purple-100 shadow-2xs flex items-center justify-center gap-2.5">
        <i class="fa-solid fa-circle-notch fa-spin text-mstPurple text-sm"></i>
        <span class="text-xs font-extrabold text-mstPurple">${escapeHTML(msg)}</span>
      </div>
      ${skeletonCard}
      ${skeletonCard}
      ${skeletonCard}
    </div>
  `;
}

// =========================================================================
// 1. ฟังก์ชันแปลงรหัสอักขระพิเศษภาษาไทยจาก PDF (Thai PUA)
// =========================================================================
function normalizeThaiPdfText(rawStr) {
  if (!rawStr) return '';
  const puaMap = {
    '\uF700': '\u0E10',
    '\uF701': '\u0E34',
    '\uF702': '\u0E35',
    '\uF703': '\u0E36',
    '\uF704': '\u0E37',
    '\uF705': '\u0E48',
    '\uF706': '\u0E49',
    '\uF707': '\u0E4A',
    '\uF708': '\u0E4B',
    '\uF709': '\u0E4C',
    '\uF70A': '\u0E48',
    '\uF70B': '\u0E49',
    '\uF70C': '\u0E4A',
    '\uF70D': '\u0E4B',
    '\uF70E': '\u0E4C',
    '\uF70F': '\u0E0D',
    '\uF710': '\u0E31',
    '\uF711': '\u0E4D',
    '\uF712': '\u0E47',
    '\uF713': '\u0E48',
    '\uF714': '\u0E49',
    '\uF715': '\u0E4A',
    '\uF716': '\u0E4B',
    '\uF717': '\u0E4C',
    '\uF718': '\u0E38',
    '\uF719': '\u0E39',
    '\uF71A': '\u0E3A'
  };
  return String(rawStr)
    .replace(/[\uF700-\uF71A]/g, (ch) => puaMap[ch] || '')
    .replace(/[\uF71B-\uF8FF\uFFFD]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function joinThaiLinesSmart(parts) {
  const cleaned = (parts || []).map((p) => normalizeThaiPdfText(p)).filter(Boolean);
  if (cleaned.length === 0) return '';

  let result = cleaned[0];
  const isSubjCode = (s) => /^([ก-ฮA-Za-z]|12)\d{4,5}\.*$/.test(s);

  for (let i = 1; i < cleaned.length; i++) {
    const prev = cleaned[i - 1];
    const curr = cleaned[i];
    const needSpace =
      isSubjCode(prev) ||
      /^ม\.\d*/.test(curr) ||
      /[0-9A-Za-z]\.*$/.test(prev) ||
      /^[0-9A-Za-z]/.test(curr);
    result += (needSpace ? ' ' : '') + curr;
  }

  return result
    .replace(/([ก-ฮ])(ม\.)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyCellLines(rawLines, isTeacherMode) {
  const isSubjectCode = (str) =>
    /^([ก-ฮA-Za-z]|12)\d{4,5}\.*$/.test(str) && !/^\d{3}\.*$/.test(str);
  const isTeacherName = (str) => /^ครู/.test(str);
  const isClassTarget = (str) => /^(ม\.)?\d+\/\d+(-\d+)?\.*$/.test(str);
  const isRoomLocation = (str) => {
    if (/^\d{3}[A-Za-z]?\.*$/.test(str)) return true;
    return /^(สนาม|เทนนิส|อาหาร|นาฏศิลป|ดนตรี|ศิลปะ|คอม|แล็บ|LAB|หอประชุม|โรงยิม|สระว่ายน้ำ|ห้องสมุด|เกษตร|อุตสาหกรรม|คหกรรม|พละ|ฟุตบอล|บาส)/i.test(
      str
    );
  };

  const lines = [];
  rawLines.forEach((raw) => {
    const norm = normalizeThaiPdfText(raw);
    if (!norm) return;
    const tokens = norm.split(/\s+/).filter(Boolean);
    const hasStructuredTokens =
      tokens.length > 1 &&
      tokens.some((t) => isSubjectCode(t) || isClassTarget(t) || /^\d{3}[A-Za-z]?\.*$/.test(t));
    if (
      hasStructuredTokens &&
      !norm.includes('วิชาเลือก') &&
      !norm.includes('อบรม') &&
      !norm.includes('ที่ปรึกษา')
    ) {
      lines.push(...tokens);
    } else {
      lines.push(norm);
    }
  });

  if (lines.length === 0) return null;

  const joinedNoSpace = lines.join('').replace(/\s+/g, '');
  const joinedSmart = joinThaiLinesSmart(lines);

  if (/^(พัก|พก|พักกลางวัน)$/.test(joinedNoSpace)) {
    return {
      isBreak: true,
      isActivity: false,
      title: 'พักกลางวัน',
      subTitle: '',
      canJump: false,
      jumpTarget: '',
      room: ''
    };
  }

  if (joinedNoSpace.includes('กิจกรรมในเครื่องแบบ')) {
    return {
      isBreak: false,
      isActivity: true,
      title: 'กิจกรรมในเครื่องแบบ',
      subTitle: 'กิจกรรมพัฒนาผู้เรียน',
      canJump: false,
      jumpTarget: '',
      room: ''
    };
  }
  if (joinedNoSpace.includes('รักการอ่าน')) {
    return {
      isBreak: false,
      isActivity: true,
      title: 'รักการอ่าน',
      subTitle: 'กิจกรรมส่งเสริมการอ่าน',
      canJump: false,
      jumpTarget: '',
      room: ''
    };
  }
  if (joinedNoSpace.includes('อบรมระดับ') || (lines[0] === 'อบรม' && joinedNoSpace.includes('ระดับ'))) {
    const levelMatch = joinedNoSpace.match(/ม\.\d+(\/\d+(-\d+)?)?\.*$/);
    return {
      isBreak: false,
      isActivity: true,
      title: levelMatch ? `อบรมระดับ ${levelMatch[0]}` : 'อบรมระดับ',
      subTitle: 'กิจกรรมอบรมนักเรียนประจำระดับชั้น',
      canJump: false,
      jumpTarget: '',
      room: ''
    };
  }
  if (joinedNoSpace.includes('โฮมรูม')) {
    const classMatch = joinedNoSpace.match(/(ม\.)?\d+\/\d+\.*/);
    const roomMatch = lines.find((l) => /^\d{3}[A-Za-z]?\.*$/.test(l));
    return {
      isBreak: false,
      isActivity: true,
      title: 'โฮมรูม',
      subTitle:
        isTeacherMode && classMatch
          ? `ชั้น ม.${classMatch[0].replace(/^ม\./, '')}`
          : 'พบครูที่ปรึกษา',
      canJump: Boolean(isTeacherMode && classMatch),
      jumpTarget: classMatch ? classMatch[0] : '',
      room: roomMatch || ''
    };
  }
  if (joinedNoSpace === 'สอนเสริม') {
    return {
      isBreak: false,
      isActivity: true,
      title: 'สอนเสริม',
      subTitle: 'คาบสอนเสริมทางวิชาการ',
      canJump: false,
      jumpTarget: '',
      room: ''
    };
  }
  if (joinedNoSpace === 'ชุมนุม') {
    return {
      isBreak: false,
      isActivity: true,
      title: 'ชุมนุม',
      subTitle: 'กิจกรรมชุมนุม',
      canJump: false,
      jumpTarget: '',
      room: ''
    };
  }
  if (joinedNoSpace === 'PLC' || joinedNoSpace.startsWith('ประชุม')) {
    return {
      isBreak: false,
      isActivity: true,
      title: joinedSmart,
      subTitle: 'งานบริหารวิชาการ / กลุ่มสาระฯ',
      canJump: false,
      jumpTarget: '',
      room: ''
    };
  }

  if (joinedNoSpace.includes('ที่ปรึกษา')) {
    const subjLine = lines.find((l) => isSubjectCode(l)) || lines[0];
    const roomLine = lines.find((l) => l !== subjLine && /^\d{3}[A-Za-z]?\.*$/.test(l)) || '';
    const classMatch = joinedNoSpace.match(/ม\.\d+(\/\d+)?\.*/);
    const levelText = classMatch ? classMatch[0] : '';

    return {
      isBreak: false,
      isActivity: false,
      title: `${subjLine} (ที่ปรึกษา ${levelText})`.trim(),
      subTitle: isTeacherMode
        ? levelText
          ? `พบนักเรียนที่ปรึกษา ${levelText}`
          : 'พบนักเรียนในที่ปรึกษา'
        : 'พบครูที่ปรึกษาของตนเอง',
      canJump: Boolean(isTeacherMode && levelText && levelText.includes('/')),
      jumpTarget: isTeacherMode ? levelText : '',
      room: roomLine
    };
  }

  const subjectParts = [];
  let teacherName = '';
  let classTarget = '';
  let roomName = '';

  lines.forEach((line, idx) => {
    if (isTeacherName(line)) {
      teacherName = line;
    } else if (isClassTarget(line)) {
      classTarget = line.replace(/^ม\./, '');
    } else if (isSubjectCode(line) && subjectParts.length === 0) {
      subjectParts.push(line);
    } else if (isRoomLocation(line)) {
      roomName = roomName ? `${roomName} ${line}` : line;
    } else if ((teacherName || classTarget) && idx === lines.length - 1 && !roomName) {
      roomName = line;
    } else {
      subjectParts.push(line);
    }
  });

  const finalTitle = joinThaiLinesSmart(subjectParts) || joinedSmart;

  if (isTeacherMode) {
    return {
      isBreak: false,
      isActivity: !classTarget && !roomName,
      title: finalTitle,
      subTitle: classTarget ? `ชั้น ม.${classTarget}` : '',
      canJump: Boolean(classTarget && !classTarget.includes('-')),
      jumpTarget: classTarget,
      room: roomName
    };
  }

  const subText = teacherName || (classTarget ? `ชั้น ม.${classTarget}` : '');
  return {
    isBreak: false,
    isActivity: !teacherName && !roomName,
    title: finalTitle,
    subTitle: subText,
    canJump: Boolean(teacherName || (classTarget && !classTarget.includes('-'))),
    jumpTarget: teacherName || classTarget,
    room: roomName
  };
}

// =========================================================================
// 2. สกัดตารางเรียนจากไฟล์ PDF ของโรงเรียน
// =========================================================================
function cleanDeptName(rawName) {
  return String(rawName || '').replace(/^\d+\s*-\s*/, '').trim();
}

function getTeacherDisplayName(shortName) {
  const cleanShort = normalizeThaiPdfText(shortName).replace(/^ครู/, '').trim();
  const full = teacherFullNameMap[cleanShort];
  if (full) {
    const trailingDots = (cleanShort.match(/\.+$/) || [''])[0];
    const fullWithDot = trailingDots && !full.endsWith('.') ? `${full}${trailingDots}` : full;
    return `ครู${fullWithDot}`;
  }
  return `ครู${cleanShort}`;
}

function getTargetDisplayLabel(meta) {
  if (!meta || !meta.fileName) return '-';
  if (meta.mode === 'teacher') {
    return getTeacherDisplayName(meta.fileName);
  }
  return `ม.${meta.fileName.replace('-', '/')}`;
}

function extractTeacherFullName(headerStr) {
  const m = String(headerStr || '').match(/ตารางสอน\s*(?:\d+\s*)?(.+?)\s*(?:ภาคเรียน|โรงเรียน|$)/);
  if (!m || !m[1]) return '';
  return m[1]
    .replace(
      /^(นางสาว|นาง|นาย|ว่าที่\s*ร\.?ต\.?(?:หญิง)?|ว่าที่ร้อยตรี(?:หญิง)?|ดร\.|ผศ\.|รศ\.|ศ\.|ครู)\s*/g,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

async function parseSchoolPdfFromWorker(fileId, scheduleName, isTeacher) {
  if (window.pdfjsLib && !window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  const pdfUrl = `${WORKER_API_URL}?action=pdf&fileId=${encodeURIComponent(fileId)}`;
  const loadingTask = window.pdfjsLib.getDocument(pdfUrl);
  const pdf = await loadingTask.promise;
  lastPdfDoc = pdf;

  const page = await pdf.getPage(1);
  const textContent = await page.getTextContent();

  const rawItems = textContent.items
    .map((it) => {
      const str = normalizeThaiPdfText(it.str);
      const x = it.transform[4];
      const y = it.transform[5];
      const w = it.width || str.length * 4.5;
      return { str, x, y, w, centerX: x + w / 2 };
    })
    .filter((it) => it.str.length > 0);

  const headerLines = rawItems
    .filter((it) => it.y > 475)
    .sort((a, b) => a.x - b.x)
    .map((it) => it.str);
  const rawHeaderText = headerLines.join(' ').replace(/\s+/g, ' ');

  const semMatch = rawHeaderText.match(/ภาคเรียนที่\s*(\d+\/\d+)/);
  if (semMatch && semMatch[1]) {
    catalogData.semester = semMatch[1];
    safeSetText(document.getElementById('tt_semesterBadge'), `ภาคเรียน ${semMatch[1]}`);
  }

  if (isTeacher) {
    const fullName = extractTeacherFullName(rawHeaderText);
    const cleanKey = normalizeThaiPdfText(scheduleName).replace(/^ครู/, '').trim();
    if (fullName && cleanKey) {
      teacherFullNameMap[cleanKey] = fullName;
      localStorage.setItem(TEACHER_NAME_CACHE_KEY, JSON.stringify(teacherFullNameMap));
      const fileSel = document.getElementById('tt_selTeacherFile');
      if (fileSel) {
        Array.from(fileSel.options).forEach((opt) => {
          if (opt.value === scheduleName) opt.textContent = getTeacherDisplayName(scheduleName);
        });
      }
    }
  }

  const headerText = isTeacher
    ? `ตารางสอน ${getTeacherDisplayName(scheduleName)}`
    : `ตารางเรียน ม.${String(scheduleName).replace('-', '/')}`;

  const detectedPeriodX = {};
  const timeRegex = /(\d{2}\.\d{2}-\d{2}\.\d{2})/g;

  rawItems.forEach((it) => {
    let match;
    while ((match = timeRegex.exec(it.str)) !== null) {
      const rangeStr = match[1];
      const pObj = MST_PERIODS.find((p) => p.range === rangeStr);
      if (pObj) {
        const ratioCenter = (match.index + rangeStr.length / 2) / it.str.length;
        detectedPeriodX[pObj.period] = it.x + it.w * ratioCenter;
      }
    }
  });

  const knownPeriods = Object.keys(detectedPeriodX)
    .map(Number)
    .sort((a, b) => a - b);
  const periodXCenters = [];
  if (knownPeriods.length >= 2) {
    const firstP = knownPeriods[0];
    const lastP = knownPeriods[knownPeriods.length - 1];
    const avgStepX = (detectedPeriodX[lastP] - detectedPeriodX[firstP]) / (lastP - firstP);
    for (let p = 0; p <= 10; p++) {
      const cx =
        detectedPeriodX[p] !== undefined
          ? detectedPeriodX[p]
          : detectedPeriodX[firstP] + (p - firstP) * avgStepX;
      periodXCenters.push({ period: p, cx });
    }
  } else {
    for (let p = 0; p <= 10; p++) {
      periodXCenters.push({ period: p, cx: 95 + p * 60 });
    }
  }

  const dayPatterns = [
    { day: 1, regex: /จันทร|^จ\.?$/ },
    { day: 2, regex: /อังคาร|^อ\.?$/ },
    { day: 3, regex: /พุธ|^พ\.?$/ },
    { day: 4, regex: /พฤหัส/ },
    { day: 5, regex: /ศุกร|^ศ\.?$/ }
  ];

  const detectedDayY = {};
  const leftColItems = rawItems.filter((it) => it.x < 95 && it.y < 470 && it.y > 70);
  dayPatterns.forEach((dp) => {
    const found = leftColItems.find((it) => dp.regex.test(it.str));
    if (found) detectedDayY[dp.day] = found.y;
  });

  const knownDays = Object.keys(detectedDayY)
    .map(Number)
    .sort((a, b) => a - b);
  const dayYCenters = [];
  if (knownDays.length >= 2) {
    const firstD = knownDays[0];
    const lastD = knownDays[knownDays.length - 1];
    const avgStepY = (detectedDayY[firstD] - detectedDayY[lastD]) / (lastD - firstD);
    for (let d = 1; d <= 5; d++) {
      const cy =
        detectedDayY[d] !== undefined
          ? detectedDayY[d]
          : detectedDayY[firstD] - (d - firstD) * avgStepY;
      dayYCenters.push({ day: d, cy });
    }
  } else {
    for (let d = 1; d <= 5; d++) {
      dayYCenters.push({ day: d, cy: 420 - (d - 1) * 68 });
    }
  }

  const colStep =
    periodXCenters.length > 1 ? Math.abs(periodXCenters[1].cx - periodXCenters[0].cx) : 60;
  const rowStep = dayYCenters.length > 1 ? Math.abs(dayYCenters[0].cy - dayYCenters[1].cy) : 68;

  const minTableX = periodXCenters[0].cx - colStep * 0.55;
  const maxTableX = periodXCenters[10].cx + colStep * 0.55;
  const maxTableY = dayYCenters[0].cy + rowStep * 0.58;
  const minTableY = dayYCenters[4].cy - rowStep * 0.58;

  const cellBuckets = {};
  rawItems.forEach((it) => {
    if (it.centerX < minTableX || it.centerX > maxTableX) return;
    if (it.y > maxTableY || it.y < minTableY) return;
    if (/\d{2}\.\d{2}-\d{2}\.\d{2}/.test(it.str)) return;
    if (/^(คาบ|เวลา|ลงชื่อ|รองฯ|ผู้อำนวยการ)/.test(it.str)) return;

    let bestDay = null;
    let minDy = rowStep * 0.58;
    dayYCenters.forEach((dm) => {
      const dy = Math.abs(it.y - dm.cy);
      if (dy <= minDy) {
        minDy = dy;
        bestDay = dm.day;
      }
    });

    let bestPeriod = null;
    let minDx = colStep * 0.55;
    periodXCenters.forEach((pm) => {
      const dx = Math.abs(it.centerX - pm.cx);
      if (dx <= minDx) {
        minDx = dx;
        bestPeriod = pm.period;
      }
    });

    if (bestDay !== null && bestPeriod !== null) {
      const key = `${bestDay}_${bestPeriod}`;
      if (!cellBuckets[key]) cellBuckets[key] = [];
      cellBuckets[key].push(it);
    }
  });

  const entries = [];
  Object.keys(cellBuckets).forEach((key) => {
    const [dStr, pStr] = key.split('_');
    const rawCellItems = cellBuckets[key].sort((a, b) => b.y - a.y || a.x - b.x);

    const mergedLines = [];
    rawCellItems.forEach((item) => {
      const last = mergedLines[mergedLines.length - 1];
      if (last && Math.abs(last.y - item.y) < 4.5) {
        last.text = `${last.text} ${item.str}`.replace(/\s+/g, ' ').trim();
      } else {
        mergedLines.push({ y: item.y, text: item.str });
      }
    });

    const classified = classifyCellLines(
      mergedLines.map((m) => m.text),
      isTeacher
    );

    if (classified) {
      entries.push({
        day: Number.parseInt(dStr, 10),
        period: Number.parseInt(pStr, 10),
        ...classified
      });
    }
  });

  return {
    header: headerText,
    type: isTeacher ? 'teacher' : 'student',
    entries
  };
}

async function renderOriginalPdfCanvas() {
  const canvas = document.getElementById('tt_pdfRenderCanvas');
  if (!canvas || !lastPdfDoc) return;
  try {
    const page = await lastPdfDoc.getPage(1);
    const viewport = page.getViewport({ scale: 1.35 });
    const ctx = canvas.getContext('2d');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: ctx, viewport }).promise;
  } catch {
    // Ignore canvas error
  }
}

async function syncDriveCatalog(autoLoadSelected = true) {
  isCatalogLoading = true;
  try {
    if (WORKER_API_URL && !WORKER_API_URL.includes('your-subdomain')) {
      const res = await fetch(`${WORKER_API_URL}?action=index&t=${Date.now()}`);
      const data = await res.json();
      if (data && data.status === 'success') {
        if (data.semester) {
          catalogData.semester = data.semester;
          safeSetText(document.getElementById('tt_semesterBadge'), `ภาคเรียน ${data.semester}`);
        }
        if (data.studentDriveUrl) catalogData.studentDriveUrl = data.studentDriveUrl;
        if (data.teacherDriveUrl) catalogData.teacherDriveUrl = data.teacherDriveUrl;
        if (data.studentGroups?.length > 0) catalogData.studentGroups = data.studentGroups;
        if (data.teacherGroups?.length > 0) catalogData.teacherGroups = data.teacherGroups;
        catalogSyncedOnce = true;
      }
    }
  } catch {
    // Fallback to cached catalog
  } finally {
    isCatalogLoading = false;
  }

  populateRootSelectors();
  if (autoLoadSelected) {
    await onSelectScheduleFile();
  }
}

function populateRootSelectors() {
  const gradeSel = document.getElementById('tt_selGradeFolder');
  const deptSel = document.getElementById('tt_selDeptFolder');
  if (!gradeSel || !deptSel) return;

  gradeSel.innerHTML =
    '<option value="">-- เลือกระดับชั้น --</option>' +
    catalogData.studentGroups
      .map((g, idx) => `<option value="${idx}">${escapeHTML(g.folderName)}</option>`)
      .join('');
  deptSel.innerHTML =
    '<option value="">-- เลือกกลุ่มสาระฯ --</option>' +
    catalogData.teacherGroups
      .map((g, idx) => `<option value="${idx}">${escapeHTML(cleanDeptName(g.folderName))}</option>`)
      .join('');

  onGradeFolderChange(false);
  onDeptFolderChange(false);

  let pinned = null;
  try {
    pinned = JSON.parse(localStorage.getItem(PINNED_KEY) || 'null');
  } catch {
    pinned = null;
  }

  if (pinned) {
    if (pinned.mode === 'student') {
      const gIdx = catalogData.studentGroups.findIndex((g) => g.folderName === pinned.folderName);
      if (gIdx !== -1) {
        gradeSel.value = String(gIdx);
        onGradeFolderChange(false);
        const classSel = document.getElementById('tt_selClassFile');
        if (classSel) classSel.value = pinned.fileName;
      }
    } else if (pinned.mode === 'teacher') {
      const dIdx = catalogData.teacherGroups.findIndex((g) => g.folderName === pinned.folderName);
      if (dIdx !== -1) {
        deptSel.value = String(dIdx);
        onDeptFolderChange(false);
        const teacherSel = document.getElementById('tt_selTeacherFile');
        if (teacherSel) teacherSel.value = pinned.fileName;
      }
    }
  }
}

function onGradeFolderChange(triggerLoad = true) {
  const val = document.getElementById('tt_selGradeFolder')?.value || '';
  const fileSel = document.getElementById('tt_selClassFile');
  if (!fileSel) return;

  if (val === '') {
    fileSel.innerHTML = '<option value="">-- เลือกห้องเรียน --</option>';
    if (triggerLoad) onSelectScheduleFile();
    return;
  }

  const gIdx = Number.parseInt(val, 10);
  const group = catalogData.studentGroups[gIdx] || { files: [] };
  fileSel.innerHTML =
    '<option value="">-- เลือกห้องเรียน --</option>' +
    group.files
      .map((f) => {
        const roomOnly = f.name.includes('-') ? f.name.split('-')[1] : f.name;
        return `<option value="${escapeHTML(f.name)}">ห้อง ${escapeHTML(roomOnly)}</option>`;
      })
      .join('');

  if (triggerLoad) onSelectScheduleFile();
}

function onDeptFolderChange(triggerLoad = true) {
  const val = document.getElementById('tt_selDeptFolder')?.value || '';
  const fileSel = document.getElementById('tt_selTeacherFile');
  if (!fileSel) return;

  if (val === '') {
    fileSel.innerHTML = '<option value="">-- เลือกครูผู้สอน --</option>';
    if (triggerLoad) onSelectScheduleFile();
    return;
  }

  const dIdx = Number.parseInt(val, 10);
  const group = catalogData.teacherGroups[dIdx] || { files: [] };
  fileSel.innerHTML =
    '<option value="">-- เลือกชื่อครูผู้สอน --</option>' +
    group.files
      .map(
        (f) => `<option value="${escapeHTML(f.name)}">${escapeHTML(getTeacherDisplayName(f.name))}</option>`
      )
      .join('');

  prefetchTeacherFullNamesInGroup(group);
  if (triggerLoad) onSelectScheduleFile();
}

async function prefetchTeacherFullNamesInGroup(group) {
  if (!group || !group.files || !window.pdfjsLib) return;
  let updated = false;
  for (const f of group.files) {
    const cleanKey = normalizeThaiPdfText(f.name).replace(/^ครู/, '').trim();
    if (teacherFullNameMap[cleanKey] || !f.id || f.id.startsWith('demo_')) continue;
    try {
      const pdfUrl = `${WORKER_API_URL}?action=pdf&fileId=${encodeURIComponent(f.id)}`;
      const pdf = await window.pdfjsLib.getDocument(pdfUrl).promise;
      const page = await pdf.getPage(1);
      const tc = await page.getTextContent();
      const topStr = tc.items
        .filter((it) => it.transform[5] > 470)
        .sort((a, b) => a.transform[4] - b.transform[4])
        .map((it) => normalizeThaiPdfText(it.str))
        .join(' ');
      const extracted = extractTeacherFullName(topStr);
      if (extracted) {
        teacherFullNameMap[cleanKey] = extracted;
        updated = true;
      }
    } catch {
      // Ignore background prefetch error
    }
  }
  if (updated) {
    localStorage.setItem(TEACHER_NAME_CACHE_KEY, JSON.stringify(teacherFullNameMap));
    const fileSel = document.getElementById('tt_selTeacherFile');
    if (fileSel) {
      Array.from(fileSel.options).forEach((opt) => {
        if (opt.value) opt.textContent = getTeacherDisplayName(opt.value);
      });
    }
    if (currentFileMeta && currentFileMeta.mode === 'teacher') {
      safeSetText(
        document.getElementById('tt_activeScheduleHeader'),
        `กำลังดูตารางสอน ${getTargetDisplayLabel(currentFileMeta)}`
      );
      updatePinButtonUI();
    }
  }
}

async function onSelectScheduleFile() {
  const isTeacher = currentMode === 'teacher';
  const folderVal =
    document.getElementById(isTeacher ? 'tt_selDeptFolder' : 'tt_selGradeFolder')?.value || '';
  const selectedName =
    document.getElementById(isTeacher ? 'tt_selTeacherFile' : 'tt_selClassFile')?.value || '';

  if (folderVal === '' || !selectedName) {
    scheduleLoadSeq += 1;
    isScheduleLoading = false;
    currentFileMeta = null;
    lastPdfDoc = null;
    currentScheduleData = { header: '-', type: currentMode, entries: [] };

    safeSetText(
      document.getElementById('tt_activeScheduleHeader'),
      isTeacher ? 'กรุณาเลือกกลุ่มสาระฯ และชื่อครูผู้สอน' : 'กรุณาเลือกระดับชั้นและห้องเรียน'
    );
    safeSetText(document.getElementById('tt_pdfViewerTitle'), 'ยังไม่ได้เลือกไฟล์ตาราง');
    const dlBtn = document.getElementById('tt_btnDownloadPdf');
    if (dlBtn) dlBtn.href = '#';
    const canvas = document.getElementById('tt_pdfRenderCanvas');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      canvas.width = 0;
      canvas.height = 0;
    }
    updatePinButtonUI();
    renderInteractiveSchedule();
    updateLiveBanner();
    return;
  }

  const groupIdx = Number.parseInt(folderVal, 10) || 0;
  const groups = isTeacher ? catalogData.teacherGroups : catalogData.studentGroups;
  const group = groups[groupIdx] || { folderName: '-', files: [] };
  const fileObj = group.files.find((f) => f.name === selectedName);
  if (!fileObj) return;

  const reqSeq = ++scheduleLoadSeq;
  currentFileMeta = {
    mode: currentMode,
    folderName: group.folderName,
    fileName: fileObj.name,
    fileId: fileObj.id || '',
    downloadUrl: fileObj.downloadUrl || ''
  };

  const pendingLabel = getTargetDisplayLabel(currentFileMeta);
  isScheduleLoading = true;
  safeSetText(
    document.getElementById('tt_activeScheduleHeader'),
    isTeacher ? `กำลังโหลดตารางสอน ${pendingLabel}...` : `กำลังโหลดตารางเรียน ${pendingLabel}...`
  );
  updatePinButtonUI();
  renderInteractiveSchedule();
  updateLiveBanner();

  if (currentFileMeta.fileId && !WORKER_API_URL.includes('your-subdomain')) {
    try {
      const parsed = await parseSchoolPdfFromWorker(
        currentFileMeta.fileId,
        currentFileMeta.fileName,
        isTeacher
      );
      if (reqSeq !== scheduleLoadSeq) return;
      if (parsed && parsed.entries.length > 0) {
        currentScheduleData = parsed;
      } else {
        currentScheduleData = { header: pendingLabel, type: currentMode, entries: [] };
      }
    } catch {
      if (reqSeq !== scheduleLoadSeq) return;
    } finally {
      if (reqSeq === scheduleLoadSeq) {
        isScheduleLoading = false;
      }
    }
  } else {
    isScheduleLoading = false;
  }

  if (reqSeq !== scheduleLoadSeq) return;

  const targetLabel = getTargetDisplayLabel(currentFileMeta);
  safeSetText(
    document.getElementById('tt_activeScheduleHeader'),
    isTeacher ? `ตารางสอน ${targetLabel}` : `ตารางเรียน ${targetLabel}`
  );
  safeSetText(
    document.getElementById('tt_pdfViewerTitle'),
    isTeacher
      ? `ไฟล์ตารางสอน: ${targetLabel} (${cleanDeptName(currentFileMeta.folderName)})`
      : `ไฟล์ตารางเรียน: ${targetLabel}`
  );

  const toSafeHttpUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '#');
  const driveBtn = document.getElementById('tt_btnOpenDriveFolder');
  const dlBtn = document.getElementById('tt_btnDownloadPdf');
  const fallbackDrive = isTeacher ? catalogData.teacherDriveUrl : catalogData.studentDriveUrl;
  if (driveBtn) {
    driveBtn.href = toSafeHttpUrl(fallbackDrive);
  }
  if (dlBtn) {
    dlBtn.href = toSafeHttpUrl(currentFileMeta.downloadUrl || fallbackDrive);
  }

  if (activeTab === 'pdf') {
    await renderOriginalPdfCanvas();
  }

  updatePinButtonUI();
  renderInteractiveSchedule();
  updateLiveBanner();
}

async function switchModeTab(tabName) {
  triggerHaptic('light');
  activeTab = tabName;

  ['student', 'teacher', 'pdf'].forEach((t) => {
    const btn = document.getElementById(`tt_modeBtn_${t}`);
    if (btn) {
      btn.className =
        t === tabName
          ? 'py-2 px-2 rounded-xl text-[11px] font-black bg-mstPurple text-white shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer'
          : 'py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer';
    }
  });

  const stdBox = document.getElementById('tt_studentSelectorBox');
  const tchBox = document.getElementById('tt_teacherSelectorBox');
  const interactiveBox = document.getElementById('tt_interactiveViewBox');
  const pdfBox = document.getElementById('tt_pdfOriginalViewBox');
  const dayBar = document.getElementById('tt_dayPillsBar');

  if (tabName === 'pdf') {
    interactiveBox?.classList.add('hidden');
    dayBar?.classList.add('hidden');
    pdfBox?.classList.remove('hidden');
    pdfBox?.classList.add('flex');
    await renderOriginalPdfCanvas();
  } else {
    currentMode = tabName;
    pdfBox?.classList.add('hidden');
    pdfBox?.classList.remove('flex');
    interactiveBox?.classList.remove('hidden');
    dayBar?.classList.remove('hidden');

    if (tabName === 'student') {
      stdBox?.classList.remove('hidden');
      stdBox?.classList.add('grid');
      tchBox?.classList.add('hidden');
      tchBox?.classList.remove('grid');
    } else {
      stdBox?.classList.add('hidden');
      stdBox?.classList.remove('grid');
      tchBox?.classList.remove('hidden');
      tchBox?.classList.add('grid');
    }
    await onSelectScheduleFile();
  }
}

function jumpToTeacherByName(rawTeacherName) {
  const targetName = normalizeThaiPdfText(rawTeacherName).replace(/^ครู/, '').trim();
  if (!targetName) return;
  const hasDot = targetName.endsWith('.');

  for (let dIdx = 0; dIdx < catalogData.teacherGroups.length; dIdx++) {
    const grp = catalogData.teacherGroups[dIdx];
    const exactFile = (grp.files || []).find((f) => {
      const fClean = normalizeThaiPdfText(f.name).replace(/^ครู/, '').trim();
      return fClean === targetName;
    });
    if (exactFile) {
      const deptSel = document.getElementById('tt_selDeptFolder');
      if (deptSel) deptSel.value = String(dIdx);
      onDeptFolderChange(false);
      const tSel = document.getElementById('tt_selTeacherFile');
      if (tSel) tSel.value = exactFile.name;
      switchModeTab('teacher');
      return;
    }
  }

  for (let dIdx = 0; dIdx < catalogData.teacherGroups.length; dIdx++) {
    const grp = catalogData.teacherGroups[dIdx];
    const matchedFile = (grp.files || []).find((f) => {
      const fClean = normalizeThaiPdfText(f.name).replace(/^ครู/, '').trim();
      if (fClean.endsWith('.') !== hasDot) return false;
      return fClean.includes(targetName) || targetName.includes(fClean);
    });
    if (matchedFile) {
      const deptSel = document.getElementById('tt_selDeptFolder');
      if (deptSel) deptSel.value = String(dIdx);
      onDeptFolderChange(false);
      const tSel = document.getElementById('tt_selTeacherFile');
      if (tSel) tSel.value = matchedFile.name;
      switchModeTab('teacher');
      return;
    }
  }

  window.Swal?.fire({
    icon: 'info',
    title: `ตารางสอน "ครู${targetName}"`,
    text: 'คุณสามารถเลือกค้นหาจากกลุ่มสาระการเรียนรู้ในแท็บ "ตารางสอนครู"',
    confirmButtonColor: '#4C1D95',
    customClass: { popup: 'swal-glass' }
  });
}

async function jumpToClassByCode(rawClassCode) {
  const normalized = String(rawClassCode)
    .replace(/^ม\./, '')
    .replace(/\.+$/g, '')
    .replace('/', '-')
    .trim();
  const gradePrefix = normalized.split('-')[0];
  const gIdx = catalogData.studentGroups.findIndex((g) => g.folderName.includes(gradePrefix));

  if (gIdx !== -1) {
    const gradeSel = document.getElementById('tt_selGradeFolder');
    if (gradeSel) gradeSel.value = String(gIdx);
    onGradeFolderChange(false);
    const grp = catalogData.studentGroups[gIdx];
    const found = grp.files.find((f) => f.name.replace(/\.+$/g, '') === normalized);
    if (found) {
      const cSel = document.getElementById('tt_selClassFile');
      if (cSel) cSel.value = found.name;
      await switchModeTab('student');
      return true;
    }
  }
  return false;
}

function selectDay(dayNum) {
  triggerHaptic('light');
  selectedDay = dayNum;
  [0, 1, 2, 3, 4, 5].forEach((d) => {
    const btn = document.getElementById(`tt_dayBtn_${d}`);
    if (btn) btn.classList.toggle('day-pill-active', d === dayNum);
  });
  renderInteractiveSchedule();
}

function updateLiveBanner() {
  const timeStr = new Date().toTimeString().slice(0, 5);
  safeSetText(document.getElementById('tt_liveClockBadge'), `${timeStr} น.`);

  if (isCatalogLoading || isScheduleLoading) {
    const { currentLang } = getAppState();
    const isEn = currentLang === 'en';
    safeSetText(
      document.getElementById('tt_livePeriodLabel'),
      isEn ? 'Syncing Timetable...' : 'กำลังซิงค์ข้อมูลตาราง...'
    );
    safeSetText(
      document.getElementById('tt_liveSubjectTitle'),
      isEn ? 'Loading schedule data...' : 'กำลังดึงข้อมูลตารางเรียน'
    );
    safeSetText(
      document.getElementById('tt_liveSubDetail'),
      isEn ? 'Please wait a moment' : 'กรุณารอสักครู่ ระบบกำลังอ่านไฟล์ตารางล่าสุด'
    );
    return;
  }

  if (!currentFileMeta) {
    const isTeacher = currentMode === 'teacher';
    safeSetText(document.getElementById('tt_livePeriodLabel'), 'ยังไม่ได้เลือกตาราง');
    safeSetText(
      document.getElementById('tt_liveSubjectTitle'),
      isTeacher ? 'เลือกกลุ่มสาระฯ และครูผู้สอนก่อน' : 'เลือกชั้นเรียนและห้องเรียนก่อน'
    );
    safeSetText(
      document.getElementById('tt_liveSubDetail'),
      'กด "ปักหมุดตารางนี้" เพื่อบันทึกไว้ดูอัตโนมัติในครั้งถัดไป'
    );
    return;
  }

  const realToday = new Date().getDay();
  const isWeekday = realToday >= 1 && realToday <= 5;
  const targetName = getTargetDisplayLabel(currentFileMeta);
  const scheduleTitle =
    currentFileMeta.mode === 'teacher'
      ? `ตารางสอน ${targetName}`
      : `ตารางเรียน ห้อง ${targetName}`;

  if (!isWeekday) {
    safeSetText(
      document.getElementById('tt_livePeriodLabel'),
      `วันหยุดสุดสัปดาห์ (${realToday === 0 ? 'วันอาทิตย์' : 'วันเสาร์'})`
    );
    safeSetText(document.getElementById('tt_liveSubjectTitle'), scheduleTitle);
    safeSetText(
      document.getElementById('tt_liveSubDetail'),
      'ไม่มีคาบเรียนในวันนี้ • เปิดเรียนวันจันทร์ 08:15 น.'
    );
    return;
  }

  const activeSlot = MST_PERIODS.find((p) => timeStr >= p.start && timeStr < p.end);
  if (!activeSlot) {
    safeSetText(
      document.getElementById('tt_livePeriodLabel'),
      `นอกเวลาเรียน (${DAY_NAMES[realToday]})`
    );
    safeSetText(document.getElementById('tt_liveSubjectTitle'), scheduleTitle);
    safeSetText(document.getElementById('tt_liveSubDetail'), 'เวลาเรียน 08:15 - 16:50 น.');
    return;
  }

  const matched = (currentScheduleData.entries || []).find(
    (e) => e.day === realToday && e.period === activeSlot.period
  );
  safeSetText(
    document.getElementById('tt_livePeriodLabel'),
    `${DAY_NAMES[realToday]} • ${activeSlot.label} (${activeSlot.start}-${activeSlot.end})`
  );

  if (matched) {
    if (matched.isBreak) {
      safeSetText(document.getElementById('tt_liveSubjectTitle'), 'พักรับประทานอาหารกลางวัน');
      safeSetText(document.getElementById('tt_liveSubDetail'), 'เตรียมตัวเรียนคาบถัดไป');
    } else {
      safeSetText(
        document.getElementById('tt_liveSubjectTitle'),
        `${matched.title}${matched.subTitle ? ' • ' + matched.subTitle : ''}`
      );
      safeSetText(
        document.getElementById('tt_liveSubDetail'),
        matched.room ? `ห้องเรียน: ${matched.room}` : 'คาบกิจกรรม / วิชาการ'
      );
    }
  } else {
    safeSetText(document.getElementById('tt_liveSubjectTitle'), 'คาบว่าง / ไม่มีตารางในคาบนี้');
    safeSetText(
      document.getElementById('tt_liveSubDetail'),
      `ช่วงเวลา ${activeSlot.start} - ${activeSlot.end} น.`
    );
  }
}

function pinCurrentTarget() {
  if (!currentFileMeta) return;
  triggerHaptic('medium');
  localStorage.setItem(PINNED_KEY, JSON.stringify(currentFileMeta));
  updatePinButtonUI();
  window.Swal?.fire({
    toast: true,
    position: 'top-end',
    icon: 'success',
    title: `ปักหมุด "${getTargetDisplayLabel(currentFileMeta)}" แล้ว`,
    showConfirmButton: false,
    timer: 1400
  });
}

function updatePinButtonUI() {
  let pinned = null;
  try {
    pinned = JSON.parse(localStorage.getItem(PINNED_KEY) || 'null');
  } catch {
    pinned = null;
  }
  const isPinned =
    pinned &&
    currentFileMeta &&
    pinned.mode === currentFileMeta.mode &&
    pinned.fileName === currentFileMeta.fileName;
  safeSetText(
    document.getElementById('tt_pinBtnText'),
    isPinned ? 'ปักหมุดแล้ว' : 'ปักหมุดตารางนี้'
  );
}

function getNotes() {
  try {
    return JSON.parse(localStorage.getItem(NOTES_KEY) || '{}');
  } catch {
    return {};
  }
}

async function openNoteModal(codeKey) {
  const notes = getNotes();
  const { value: txt } = await window.Swal.fire({
    title: 'จดโน้ตช่วยจำ',
    html: `<p class="text-xs font-bold text-mstPurple mb-1">${escapeHTML(codeKey)}</p>`,
    input: 'textarea',
    inputValue: notes[codeKey] || '',
    inputPlaceholder: 'พิมพ์บันทึกการบ้าน หรือสิ่งที่ต้องเตรียม...',
    showCancelButton: true,
    confirmButtonText: 'บันทึก',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#4C1D95',
    customClass: { popup: 'swal-glass' }
  });
  if (txt !== undefined) {
    if (!txt.trim()) delete notes[codeKey];
    else notes[codeKey] = txt.trim();
    localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
    renderInteractiveSchedule();
  }
}

function renderInteractiveSchedule() {
  const container = document.getElementById('tt_interactiveViewBox');
  if (!container) return;

  if (isCatalogLoading || isScheduleLoading) {
    const { currentLang } = getAppState();
    const isEn = currentLang === 'en';
    const label = currentFileMeta
      ? isEn
        ? `Loading ${getTargetDisplayLabel(currentFileMeta)}...`
        : `กำลังดึงตาราง ${getTargetDisplayLabel(currentFileMeta)}...`
      : '';
    container.innerHTML = buildScheduleSkeletonHtml(label);
    return;
  }

  const kw = (document.getElementById('tt_inpQuickFilter')?.value || '').trim().toLowerCase();
  if (!currentFileMeta && kw.length < 2) {
    const isTeacher = currentMode === 'teacher';
    container.innerHTML = `
      <div class="bg-white p-7 rounded-[24px] text-center space-y-2.5 border border-purple-100 shadow-2xs">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-purple-50 text-mstPurple flex items-center justify-center text-xl">
          <i class="fa-solid ${isTeacher ? 'fa-chalkboard-user' : 'fa-graduation-cap'}"></i>
        </div>
        <h3 class="text-xs font-black text-gray-800">
          ${isTeacher ? 'กรุณาเลือกกลุ่มสาระฯ และชื่อครูผู้สอน' : 'กรุณาเลือกระดับชั้นและห้องเรียน'}
        </h3>
        <p class="text-[11px] font-medium text-gray-500 leading-relaxed">
          เมื่อเลือกแล้วสามารถกด <b>"ปักหมุดตารางนี้"</b> เพื่อเปิดตารางเดิมอัตโนมัติในครั้งถัดไป
        </p>
      </div>
    `;
    return;
  }

  const isTeacherMode = currentScheduleData.type === 'teacher';
  const notes = getNotes();
  const timeStr = new Date().toTimeString().slice(0, 5);
  const days = selectedDay === 0 ? [1, 2, 3, 4, 5] : [selectedDay];

  let html = '';

  if (kw.length >= 2) {
    const matchedTeachers = [];
    catalogData.teacherGroups.forEach((grp, dIdx) => {
      (grp.files || []).forEach((f) => {
        const fullDisp = getTeacherDisplayName(f.name);
        if (fullDisp.toLowerCase().includes(kw) || f.name.toLowerCase().includes(kw)) {
          matchedTeachers.push({
            dIdx,
            fileName: f.name,
            fullDisp,
            dept: cleanDeptName(grp.folderName)
          });
        }
      });
    });
    if (matchedTeachers.length > 0) {
      html += `<div class="bg-white p-3 rounded-2xl space-y-1.5 border border-purple-200">
        <p class="text-[10px] font-black text-mstPurple"><i class="fa-solid fa-chalkboard-user mr-1"></i>พบตารางสอนครูที่ตรงกับคำค้นหา:</p>
        <div class="flex flex-wrap gap-1.5">
          ${matchedTeachers
            .map(
              (t) => `
            <button type="button" data-action="jump-teacher-search" data-dept-idx="${Number(t.dIdx) || 0}" data-file-name="${escapeHTML(t.fileName)}"
              class="bg-purple-50 hover:bg-mstPurple hover:text-white text-mstPurple border border-purple-200 text-[11px] font-bold px-2.5 py-1 rounded-xl transition cursor-pointer">
              ${escapeHTML(t.fullDisp)} (${escapeHTML(t.dept)})
            </button>
          `
            )
            .join('')}
        </div>
      </div>`;
    }
  }

  days.forEach((dNum) => {
    const rawItems = (currentScheduleData.entries || [])
      .filter((e) => e.day === dNum)
      .filter((e) => {
        if (!kw) return true;
        const teacherFull = e.subTitle ? getTeacherDisplayName(e.subTitle) : '';
        return `${e.title} ${e.subTitle} ${teacherFull} ${e.room}`.toLowerCase().includes(kw);
      })
      .sort((a, b) => a.period - b.period);

    const mergedItems = [];
    rawItems.forEach((item) => {
      const prev = mergedItems[mergedItems.length - 1];
      const lastPeriod = prev ? prev.periods[prev.periods.length - 1] : null;
      const canMerge =
        prev &&
        !item.isBreak &&
        !prev.isBreak &&
        lastPeriod + 1 === item.period &&
        prev.title === item.title &&
        prev.subTitle === item.subTitle &&
        prev.room === item.room;

      if (canMerge) {
        prev.periods.push(item.period);
      } else {
        mergedItems.push({ ...item, periods: [item.period] });
      }
    });

    if (selectedDay === 0) {
      html += `
        <div class="pt-2 pb-1 px-1 flex items-center justify-between">
          <span class="text-xs font-black text-mstPurple"><i class="fa-solid fa-calendar-day text-mstYellow mr-1"></i> ${DAY_NAMES[dNum]}</span>
          <span class="text-[10px] font-bold text-gray-500">${rawItems.length} คาบ</span>
        </div>
      `;
    }

    if (mergedItems.length === 0) {
      html += `
        <div class="bg-white p-6 rounded-2xl text-center text-xs font-bold text-gray-400 border border-gray-100">
          ไม่พบรายวิชาใน${DAY_NAMES[dNum]}
        </div>
      `;
      return;
    }

    const dayTheme = DAY_PERIOD_THEMES[dNum] || DAY_PERIOD_THEMES[1];

    mergedItems.forEach((item) => {
      const firstP = item.periods[0];
      const lastP = item.periods[item.periods.length - 1];
      const startSlot = MST_PERIODS.find((p) => p.period === firstP) || {
        start: '-',
        end: '-',
        label: `คาบ ${firstP}`
      };
      const endSlot = MST_PERIODS.find((p) => p.period === lastP) || startSlot;

      const timeRangeStr = `${startSlot.start}-${endSlot.end}`;
      const realToday = new Date().getDay();
      const isNow = dNum === realToday && timeStr >= startSlot.start && timeStr < endSlot.end;
      const isMultiPeriod = item.periods.length > 1;
      const noteText = notes[item.title] || '';

      if (item.isBreak) {
        html += `
          <div class="px-4 py-2.5 rounded-2xl border flex items-center justify-between text-xs font-extrabold ${dayTheme}">
            <span><i class="fa-solid fa-utensils mr-1.5 opacity-80"></i> ${startSlot.label} • ${timeRangeStr}</span>
            <span>พักรับประทานอาหารกลางวัน</span>
          </div>
        `;
        return;
      }

      const safeRoom = escapeHTML(item.room || '');
      const safeSubTitle = escapeHTML(item.subTitle || '');
      const safeJumpTarget = escapeHTML(item.jumpTarget || '');
      const safeTitle = escapeHTML(item.title || '');

      const roomBadgeHtml = safeRoom
        ? `<span class="${isNow ? 'bg-white/90 text-amber-900 border-amber-300/80 shadow-2xs' : 'bg-amber-50 text-amber-900 border-amber-200'} border font-black px-2 py-0.5 rounded-lg">
             <i class="fa-solid fa-location-dot mr-0.5"></i> ${/^\d/.test(item.room) ? 'ห้อง ' + safeRoom : safeRoom}
           </span>`
        : `<span class="${isNow ? 'bg-white/85 text-mstPurple/75 border border-purple-200/70' : 'bg-gray-100 text-gray-500'} font-bold px-2 py-0.5 rounded-lg">ไม่ระบุห้อง</span>`;

      let subLineHtml = '';
      if (item.canJump && item.jumpTarget) {
        subLineHtml = isTeacherMode
          ? `<button type="button" data-action="jump-class" data-target="${safeJumpTarget}" class="text-xs font-bold text-mstPurple hover:underline mt-0.5 flex items-center gap-1 text-left cursor-pointer">
               <i class="fa-solid fa-users"></i> ${safeSubTitle} <span class="text-[10px] text-gray-400 font-normal">(แตะดูตารางห้อง)</span>
             </button>`
          : `<button type="button" data-action="jump-teacher" data-target="${safeJumpTarget}" class="text-xs font-bold text-mstPurple hover:underline mt-0.5 flex items-center gap-1 text-left cursor-pointer">
               <i class="fa-solid fa-chalkboard-user"></i> ${safeSubTitle} <span class="text-[10px] text-gray-400 font-normal">(แตะดูตารางครู)</span>
             </button>`;
      } else if (safeSubTitle) {
        subLineHtml = `<p class="text-xs font-semibold text-gray-500 mt-0.5">${safeSubTitle}</p>`;
      }

      const periodBoxHtml = isMultiPeriod
        ? `<div class="w-14 shrink-0 rounded-2xl border px-2 py-2 flex flex-col items-center justify-between min-h-[6.5rem] ${dayTheme}">
             <span class="text-[9.5px] font-extrabold opacity-75 leading-none">คาบ</span>
             <div class="flex flex-col items-center justify-between flex-1 w-full mt-1">
               ${item.periods
                 .map(
                   (p, idx) => `
                 ${idx > 0 ? '<div class="w-4 border-t border-current opacity-20 my-0.5"></div>' : ''}
                 <span class="text-lg font-black leading-none">${p}</span>
               `
                 )
                 .join('')}
             </div>
           </div>`
        : `<div class="w-14 shrink-0 rounded-2xl border px-2 py-2 flex flex-col items-center justify-center min-h-[4.25rem] ${dayTheme}">
             <span class="text-[9.5px] font-extrabold opacity-75 leading-none">คาบ</span>
             <span class="text-lg font-black leading-tight mt-0.5">${firstP}</span>
           </div>`;

      const cardSurfaceClass = isNow
        ? 'bg-gradient-to-br from-purple-100/75 via-[#FAF6FF] to-amber-50/85 border-mstPurple/85 ring-2 ring-purple-200/75 shadow-[0_8px_22px_rgba(76,29,149,0.12)]'
        : 'bg-white border-gray-100 shadow-[0_2px_10px_rgba(0,0,0,0.04)]';

      html += `
        <div class="${cardSurfaceClass} p-3 rounded-[20px] border transition">
          <div class="flex items-stretch gap-3">
            ${periodBoxHtml}
            <div class="flex-1 min-w-0 flex flex-col justify-center space-y-1">
              <div class="flex items-center justify-between gap-2 text-[10px]">
                <div class="flex items-center gap-1.5">
                  <span class="${isNow ? 'bg-mstPurple text-white border-mstPurple shadow-2xs' : 'bg-purple-50 text-mstPurple border-purple-200'} font-black px-2 py-0.5 rounded-md border">
                    ${timeRangeStr}
                  </span>
                  ${isNow ? '<span class="bg-mstYellow text-mstDark font-black px-2 py-0.5 rounded-full animate-pulse">คาบปัจจุบัน</span>' : ''}
                </div>
                ${roomBadgeHtml}
              </div>

              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <h3 class="text-xs sm:text-sm font-black ${isNow ? 'text-mstDark' : 'text-gray-900'} break-words">${safeTitle}</h3>
                  ${subLineHtml}
                </div>
                <button type="button" data-action="open-note" data-title="${safeTitle}" class="w-8 h-8 rounded-xl ${noteText ? 'bg-mstYellow text-mstDark' : isNow ? 'bg-white/90 text-mstPurple border border-purple-200/70 shadow-2xs' : 'bg-slate-100 text-gray-500'} flex items-center justify-center text-xs shrink-0 cursor-pointer" title="จดโน้ตรายวิชา">
                  <i class="fa-solid fa-note-sticky"></i>
                </button>
              </div>

              ${
                noteText
                  ? `<div data-action="open-note" data-title="${safeTitle}" class="bg-amber-50 border border-amber-200 p-2 rounded-xl text-[11px] text-amber-900 font-semibold cursor-pointer">
                       <i class="fa-solid fa-thumbtack text-mstPurple mr-1"></i> <b>โน้ตช่วยจำ:</b> ${escapeHTML(noteText)}
                     </div>`
                  : ''
              }
            </div>
          </div>
        </div>
      `;
    });
  });

  container.innerHTML = html;
}

// =========================================================================
// 3. MOUNT NATIVE TIMETABLE VIEW
// =========================================================================
export function mountNativeTimetable() {
  const root = document.getElementById('view-timetable');
  if (!root) return;

  root.innerHTML = `
    <!-- 1. การ์ดแจ้งให้ผูกบัญชี MSTSC Connect (กึ่งกลางหน้าจอเป๊ะ ไร้ Scrollbar) -->
    <div id="tt_gateScreen" class="hidden flex-col items-center justify-center py-4">
      <div class="bg-white rounded-[28px] p-6 text-center w-full shadow-[0_10px_30px_rgba(76,29,149,0.08)] border border-purple-100 space-y-4">
        <div>
          <img src="/logo.webp" class="w-16 h-16 mx-auto mb-2.5 drop-shadow-xs object-contain" alt="MSTSC">
          <span class="inline-block bg-purple-50 text-mstPurple text-[9.5px] font-extrabold px-3 py-0.5 rounded-full border border-purple-100 uppercase tracking-widest">MSTSC Official</span>
          <h2 class="text-xl font-black text-mstDark mt-1">SMART TIMETABLE</h2>
          <p class="text-xs font-medium text-gray-500">ระบบตารางเรียนและตารางสอนอัจฉริยะ</p>
        </div>

        <div class="bg-gradient-to-br from-purple-50/90 to-white border border-purple-100 rounded-2xl p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-center gap-1.5">
            <span class="bg-mstPurple text-white text-[10px] font-black px-2.5 py-0.5 rounded-full">นักเรียน</span>
            <span class="bg-purple-100 text-mstPurple text-[10px] font-black px-2.5 py-0.5 rounded-full">ครู / บุคลากร</span>
            <span class="bg-amber-100 text-amber-900 text-[10px] font-black px-2.5 py-0.5 rounded-full">ศิษย์เก่า</span>
          </div>
          <p class="text-xs text-gray-600 font-medium leading-relaxed">
            เชื่อมต่อข้อมูลกับระบบกลาง <b>MSTSC Connect</b> ยืนยันตัวตนด้วยอีเมล <b>@mst.ac.th</b> เพียงครั้งเดียวเพื่อเข้าใช้งานทุกระบบของสภานักเรียน
          </p>
          <button type="button" id="tt_btnGoConnect" class="w-full bg-gradient-to-r from-mstPurple to-purple-800 text-white py-3.5 px-4 rounded-2xl font-black shadow-md flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-id-card text-mstYellow"></i> ยืนยันตัวตนด้วย MSTSC Connect
          </button>
        </div>

        <button type="button" id="tt_btnGoExternalFeedback" class="w-full bg-slate-50 hover:bg-amber-50/60 text-gray-700 border border-gray-200 py-3 px-4 rounded-2xl font-bold flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
          <i class="fa-solid fa-users text-mstPurple"></i> บุคคลทั่วไป / ผู้ปกครอง (ไปหน้าร้องเรียน)
        </button>
      </div>
    </div>

    <!-- 1.5 หน้าจอโหลดข้อมูลตารางเรียน (Glassmorphism Loader + Skeleton Preview) -->
    <div id="tt_loadingScreen" class="hidden flex-col space-y-3.5 py-2">
      <div class="bg-white/90 backdrop-blur-xl rounded-[26px] p-6 text-center border border-purple-100/90 shadow-[0_12px_32px_rgba(76,29,149,0.08)] space-y-3.5">
        <div class="mst-loader-mini !p-0 mx-auto">
          ${window.MstscLoader?.svgMarkup || '<div class="w-10 h-10 rounded-full border-2 border-purple-200 border-t-mstPurple animate-spin"></div>'}
        </div>
        <div class="space-y-1">
          <p id="tt_loadingTitle" class="text-sm font-black text-mstPurple">กำลังโหลดข้อมูลตารางเรียน...</p>
          <p id="tt_loadingSub" class="text-[11px] font-semibold text-gray-500">กำลังเชื่อมต่อและจัดเตรียมตารางเรียน-ตารางสอนล่าสุด</p>
        </div>
      </div>

      <!-- โครงตาราง Skeleton พรีวิวระหว่างรอ -->
      <div class="space-y-2.5 animate-pulse">
        <div class="bg-white/80 rounded-[22px] p-4 border border-purple-100/70 space-y-2.5">
          <div class="flex items-center justify-between gap-3">
            <div class="h-3.5 bg-purple-100 rounded-full w-2/5"></div>
            <div class="h-7 bg-purple-50 rounded-xl w-24"></div>
          </div>
          <div class="h-16 bg-gradient-to-r from-purple-100/60 via-purple-50/70 to-amber-100/50 rounded-2xl"></div>
        </div>
        <div class="bg-white/80 rounded-[20px] p-3.5 border border-purple-100/60 flex items-center gap-3">
          <div class="w-14 h-12 rounded-xl bg-purple-100/70 shrink-0"></div>
          <div class="flex-1 space-y-2">
            <div class="h-3.5 bg-purple-100/80 rounded-full w-3/5"></div>
            <div class="h-2.5 bg-slate-100 rounded-full w-2/5"></div>
          </div>
        </div>
        <div class="bg-white/80 rounded-[20px] p-3.5 border border-purple-100/60 flex items-center gap-3">
          <div class="w-14 h-12 rounded-xl bg-purple-100/70 shrink-0"></div>
          <div class="flex-1 space-y-2">
            <div class="h-3.5 bg-purple-100/80 rounded-full w-1/2"></div>
            <div class="h-2.5 bg-slate-100 rounded-full w-1/3"></div>
          </div>
        </div>
      </div>
    </div>

    <!-- 2. หน้าหลักระบบตารางเรียน -->
    <div id="tt_mainScreen" class="hidden flex-col space-y-3">

      <!-- แถบสลับโหมด 3 ปุ่มด้านบน (แทนแถบด้านล่างเดิม เพื่อไม่ให้ชนกับ Floating Pill Footer) -->
      <div id="tt_modeSwitchBar" class="grid grid-cols-3 gap-1.5 bg-white p-1.5 rounded-2xl border border-purple-100 shadow-2xs">
        <button type="button" data-tt-mode="student" id="tt_modeBtn_student" class="py-2 px-2 rounded-xl text-[11px] font-black bg-mstPurple text-white shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer">
          <i class="fa-solid fa-user-graduate"></i> <span>ตารางนักเรียน</span>
        </button>
        <button type="button" data-tt-mode="teacher" id="tt_modeBtn_teacher" class="py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer">
          <i class="fa-solid fa-chalkboard-user"></i> <span>ตารางสอนครู</span>
        </button>
        <button type="button" data-tt-mode="pdf" id="tt_modeBtn_pdf" class="py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer">
          <i class="fa-solid fa-file-pdf"></i> <span>PDF ต้นฉบับ</span>
        </button>
      </div>

      <!-- แบนเนอร์สถานะคาบเรียนปัจจุบัน -->
      <div class="bg-white rounded-[22px] p-3.5 space-y-2.5 border border-purple-100 shadow-2xs">
        <div class="flex items-center justify-between gap-2.5">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="w-2 h-2 rounded-full bg-mstPurple shrink-0"></span>
              <p id="tt_activeScheduleHeader" class="text-xs sm:text-sm font-black text-mstPurple truncate">-</p>
            </div>
            <p id="tt_semesterBadge" class="text-[10px] font-bold text-gray-400 pl-3.5 mt-0.5 truncate"></p>
          </div>
          <button type="button" id="tt_btnPinCurrentTarget" class="bg-purple-50 hover:bg-purple-100 border border-purple-200/80 text-mstPurple font-extrabold px-3 py-1.5 rounded-xl text-[10.5px] shrink-0 flex items-center gap-1.5 transition active:scale-95 cursor-pointer">
            <i class="fa-solid fa-thumbtack text-amber-500"></i> <span id="tt_pinBtnText">ปักหมุดตารางนี้</span>
          </button>
        </div>

        <div class="bg-gradient-to-r from-purple-100/85 via-purple-50/90 to-amber-100/75 rounded-2xl p-3 border border-purple-200 flex items-center justify-between gap-2.5">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span>
              <span class="text-[9.5px] font-black text-mstPurple uppercase tracking-wider" id="tt_livePeriodLabel">กำลังตรวจสอบเวลา...</span>
            </div>
            <p class="text-xs font-black text-mstDark mt-0.5 truncate" id="tt_liveSubjectTitle">-</p>
            <p class="text-[10.5px] text-purple-800/80 font-semibold truncate" id="tt_liveSubDetail">-</p>
          </div>
          <span class="bg-mstPurple text-mstYellow text-[10.5px] font-black px-2.5 py-1.5 rounded-xl shrink-0 shadow-2xs" id="tt_liveClockBadge">08:30</span>
        </div>
      </div>

      <!-- กล่องเลือกตารางและตัวกรอง -->
      <div class="bg-white rounded-[22px] p-3.5 flex flex-col gap-2.5 border border-gray-100 shadow-2xs">
        <div id="tt_studentSelectorBox" class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1"><i class="fa-solid fa-layer-group text-mstPurple mr-1"></i>ระดับชั้น</label>
            <select id="tt_selGradeFolder" class="glass-input py-2 px-2.5 text-xs"></select>
          </div>
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1"><i class="fa-solid fa-door-open text-mstPurple mr-1"></i>ห้องเรียน</label>
            <select id="tt_selClassFile" class="glass-input py-2 px-2.5 text-xs"></select>
          </div>
        </div>

        <div id="tt_teacherSelectorBox" class="hidden grid-cols-2 gap-2">
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1"><i class="fa-solid fa-book text-mstPurple mr-1"></i>กลุ่มสาระการเรียนรู้</label>
            <select id="tt_selDeptFolder" class="glass-input py-2 px-2.5 text-xs"></select>
          </div>
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1"><i class="fa-solid fa-chalkboard-user text-mstPurple mr-1"></i>ชื่อครูผู้สอน</label>
            <select id="tt_selTeacherFile" class="glass-input py-2 px-2.5 text-xs"></select>
          </div>
        </div>

        <div class="relative">
          <i class="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-xs"></i>
          <input type="text" id="tt_inpQuickFilter" class="glass-input pl-9 pr-8 py-2 text-xs" placeholder="ค้นหารหัสวิชา, กิจกรรม, ชื่อครูผู้สอน, ห้องเรียน...">
          <button type="button" id="tt_btnClearQuickFilter" class="hidden absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 text-xs cursor-pointer">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div id="tt_dayPillsBar" class="grid grid-cols-6 gap-1.5 pt-0.5">
          <button type="button" data-day="1" id="tt_dayBtn_1" class="py-2 rounded-xl text-[11px] font-black border border-gray-200 bg-white text-gray-600 transition cursor-pointer">จ.</button>
          <button type="button" data-day="2" id="tt_dayBtn_2" class="py-2 rounded-xl text-[11px] font-black border border-gray-200 bg-white text-gray-600 transition cursor-pointer">อ.</button>
          <button type="button" data-day="3" id="tt_dayBtn_3" class="py-2 rounded-xl text-[11px] font-black border border-gray-200 bg-white text-gray-600 transition cursor-pointer">พ.</button>
          <button type="button" data-day="4" id="tt_dayBtn_4" class="py-2 rounded-xl text-[11px] font-black border border-gray-200 bg-white text-gray-600 transition cursor-pointer">พฤ.</button>
          <button type="button" data-day="5" id="tt_dayBtn_5" class="py-2 rounded-xl text-[11px] font-black border border-gray-200 bg-white text-gray-600 transition cursor-pointer">ศ.</button>
          <button type="button" data-day="0" id="tt_dayBtn_0" class="py-2 rounded-xl text-[11px] font-black border border-gray-200 bg-white text-gray-600 transition cursor-pointer">รวม</button>
        </div>
      </div>

      <!-- มุมมองการ์ดตารางเรียนอัจฉริยะ -->
      <div id="tt_interactiveViewBox" class="space-y-2.5"></div>

      <!-- มุมมองไฟล์ PDF ต้นฉบับ -->
      <div id="tt_pdfOriginalViewBox" class="hidden flex-col space-y-3">
        <div class="bg-white p-3.5 rounded-[22px] space-y-3 border border-gray-100 shadow-2xs">
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0">
              <h3 class="text-xs font-black text-mstPurple truncate" id="tt_pdfViewerTitle">ไฟล์ PDF ต้นฉบับจากงานวิชาการ</h3>
              <p class="text-[10px] text-gray-500 font-bold truncate">เลื่อนซ้าย-ขวาเพื่อดูตารางขนาดเต็ม</p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <a id="tt_btnOpenDriveFolder" href="#" target="_blank" rel="noopener noreferrer" class="bg-purple-50 text-mstPurple border border-purple-200 text-[10px] font-black px-2.5 py-1.5 rounded-xl">
                <i class="fa-brands fa-google-drive"></i> โฟลเดอร์
              </a>
              <a id="tt_btnDownloadPdf" href="#" target="_blank" rel="noopener noreferrer" class="bg-mstYellow text-mstDark text-[10px] font-black px-2.5 py-1.5 rounded-xl shadow-2xs">
                <i class="fa-solid fa-download"></i> PDF
              </a>
            </div>
          </div>
          <div class="w-full overflow-x-auto no-scrollbar bg-slate-800 rounded-xl p-2 border border-gray-300">
            <canvas id="tt_pdfRenderCanvas" class="mx-auto rounded-lg shadow bg-white max-w-none"></canvas>
          </div>
        </div>
      </div>

    </div>
  `;

  document
    .getElementById('tt_btnGoConnect')
    ?.addEventListener('click', () => navigateToView('connect'));
  document
    .getElementById('tt_btnGoExternalFeedback')
    ?.addEventListener('click', () => navigateToView('feedback'));
  document
    .getElementById('tt_btnPinCurrentTarget')
    ?.addEventListener('click', pinCurrentTarget);

  document
    .getElementById('tt_selGradeFolder')
    ?.addEventListener('change', () => onGradeFolderChange());
  document
    .getElementById('tt_selClassFile')
    ?.addEventListener('change', () => onSelectScheduleFile());
  document
    .getElementById('tt_selDeptFolder')
    ?.addEventListener('change', () => onDeptFolderChange());
  document
    .getElementById('tt_selTeacherFile')
    ?.addEventListener('change', () => onSelectScheduleFile());

  const syncTtClearBtn = () => {
    const q = document.getElementById('tt_inpQuickFilter');
    const clearBtn = document.getElementById('tt_btnClearQuickFilter');
    if (clearBtn) clearBtn.classList.toggle('hidden', !(q?.value || '').trim());
  };
  document.getElementById('tt_inpQuickFilter')?.addEventListener('input', () => {
    syncTtClearBtn();
    renderInteractiveSchedule();
  });
  document.getElementById('tt_btnClearQuickFilter')?.addEventListener('click', () => {
    const q = document.getElementById('tt_inpQuickFilter');
    if (q) q.value = '';
    syncTtClearBtn();
    renderInteractiveSchedule();
  });

  document.getElementById('tt_dayPillsBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-day]');
    if (btn) selectDay(Number(btn.dataset.day));
  });

  document.getElementById('tt_modeSwitchBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tt-mode]');
    if (btn) switchModeTab(btn.dataset.ttMode);
  });

  document.getElementById('tt_interactiveViewBox')?.addEventListener('click', (e) => {
    const tSearchBtn = e.target.closest('button[data-action="jump-teacher-search"]');
    if (tSearchBtn) {
      const deptSel = document.getElementById('tt_selDeptFolder');
      if (deptSel) deptSel.value = String(tSearchBtn.dataset.deptIdx || 0);
      onDeptFolderChange(false);
      const tSel = document.getElementById('tt_selTeacherFile');
      if (tSel) tSel.value = tSearchBtn.dataset.fileName || '';
      switchModeTab('teacher');
      return;
    }

    const jClassBtn = e.target.closest('button[data-action="jump-class"]');
    if (jClassBtn) {
      jumpToClassByCode(jClassBtn.dataset.target || '');
      return;
    }

    const jTeacherBtn = e.target.closest('button[data-action="jump-teacher"]');
    if (jTeacherBtn) {
      jumpToTeacherByName(jTeacherBtn.dataset.target || '');
      return;
    }

    const noteTrigger = e.target.closest('[data-action="open-note"]');
    if (noteTrigger) {
      openNoteModal(noteTrigger.dataset.title || '');
    }
  });

  // รองรับการสลับภาษา TH / EN ในระบบตารางเรียนแบบเรียลไทม์
  const applyTimetableLang = () => {
    const { currentLang } = getAppState();
    const isEn = currentLang === 'en';

    const sBtn = document.querySelector('#tt_modeBtn_student span');
    const tBtn = document.querySelector('#tt_modeBtn_teacher span');
    const pBtn = document.querySelector('#tt_modeBtn_pdf span');
    if (sBtn) safeSetText(sBtn, isEn ? 'Student' : 'ตารางนักเรียน');
    if (tBtn) safeSetText(tBtn, isEn ? 'Teacher' : 'ตารางสอนครู');
    if (pBtn) safeSetText(pBtn, isEn ? 'Original PDF' : 'PDF ต้นฉบับ');

    const dayLabels = isEn
      ? { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 0: 'All' }
      : { 1: 'จ.', 2: 'อ.', 3: 'พ.', 4: 'พฤ.', 5: 'ศ.', 0: 'รวม' };
    Object.entries(dayLabels).forEach(([d, txt]) => {
      safeSetText(document.getElementById(`tt_dayBtn_${d}`), txt);
    });

    const filterInp = document.getElementById('tt_inpQuickFilter');
    if (filterInp) {
      filterInp.placeholder = isEn
        ? 'Search subject code, teacher, or room...'
        : 'ค้นหารหัสวิชา, กิจกรรม, ชื่อครูผู้สอน, ห้องเรียน...';
    }

    updatePinButtonUI();
    renderInteractiveSchedule();
    updateLiveBanner();
  };

  window.addEventListener('mstsc:lang-change', applyTimetableLang);

  // เปิดตารางเรียนได้ทันทีสำหรับทุกคน + หน้าโหลดระหว่างดึงข้อมูล + รองรับ Deep Link และ Auto-Select ห้องเรียน
  registerNativeViewController('timetable', async (opts = {}) => {
    const { currentUser, currentLang } = getAppState();
    const isEn = currentLang === 'en';
    const gateEl = document.getElementById('tt_gateScreen');

    gateEl?.classList.add('hidden');
    gateEl?.classList.remove('flex');

    const needInitialSync = !catalogSyncedOnce || Boolean(opts.forceRefresh);
    if (needInitialSync) {
      setTimetableInitialLoading(
        true,
        isEn ? 'Loading Timetable...' : 'กำลังโหลดข้อมูลตารางเรียน...',
        isEn
          ? 'Fetching latest classes & teacher schedules'
          : 'กำลังเชื่อมต่อและดึงรายชื่อตารางเรียนล่าสุด'
      );
    } else {
      setTimetableInitialLoading(false);
    }

    try {
      applyTimetableLang();
      selectDay(selectedDay);

      if (needInitialSync) {
        await syncDriveCatalog(false);
      }

      const urlMode = new URLSearchParams(window.location.search).get('mode');
      const requestedMode = String(opts.mode || urlMode || '').trim().toLowerCase();
      const isStaffUser =
        currentUser &&
        (currentUser.role === 'TEACHER' ||
          currentUser.role === 'STAFF' ||
          currentUser.level === 'ครู/บุคลากร');

      let pinned = null;
      try {
        pinned = JSON.parse(localStorage.getItem(PINNED_KEY) || 'null');
      } catch {
        pinned = null;
      }

      let hasLoadedTarget = false;

      if (requestedMode === 'teacher') {
        if (needInitialSync) {
          setTimetableInitialLoading(
            true,
            isEn ? 'Preparing Teacher Schedule...' : 'กำลังเตรียมตารางสอนครู...'
          );
        }
        await switchModeTab('teacher');
        hasLoadedTarget = true;
      } else if (requestedMode === 'student') {
        if (activeTab !== 'student') {
          await switchModeTab('student');
          hasLoadedTarget = true;
        }
      } else if (pinned && pinned.mode === 'teacher' && activeTab !== 'teacher') {
        await switchModeTab('teacher');
        hasLoadedTarget = true;
      } else if (isStaffUser && !pinned && !currentFileMeta && activeTab !== 'teacher') {
        await switchModeTab('teacher');
        hasLoadedTarget = true;
      }

      // หากอยู่ในโหมดตารางนักเรียน ยังไม่ได้เลือกไฟล์ตาราง (และไม่ได้ปักหมุดไว้) และเป็นนักเรียนปัจจุบัน ให้เลือกห้องให้อัตโนมัติ
      const classSelVal = document.getElementById('tt_selClassFile')?.value || '';
      if (
        !hasLoadedTarget &&
        activeTab === 'student' &&
        !classSelVal &&
        currentUser &&
        /^ม\.[1-6]$/.test(String(currentUser.level || '').trim()) &&
        currentUser.room &&
        currentUser.room !== '-'
      ) {
        if (needInitialSync) {
          setTimetableInitialLoading(
            true,
            isEn ? 'Loading Your Class Timetable...' : 'กำลังดึงตารางเรียนห้องของคุณ...',
            `${currentUser.level}/${currentUser.room}`
          );
        }
        const targetCode = `${String(currentUser.level).replace('ม.', '').trim()}-${String(currentUser.room).trim()}`;
        hasLoadedTarget = await jumpToClassByCode(targetCode);
      }

      if (!hasLoadedTarget && needInitialSync) {
        if (classSelVal || document.getElementById('tt_selTeacherFile')?.value) {
          setTimetableInitialLoading(
            true,
            isEn ? 'Loading Pinned Timetable...' : 'กำลังเปิดตารางที่ปักหมุดไว้...'
          );
        }
        await onSelectScheduleFile();
      } else {
        updateLiveBanner();
      }
    } finally {
      setTimetableInitialLoading(false);
    }

    if (!liveBannerTimer) {
      liveBannerTimer = setInterval(updateLiveBanner, 30000);
    }
  });
}