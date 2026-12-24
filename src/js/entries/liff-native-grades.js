/**
 * @file liff-native-grades.js
 * @description ระบบวิเคราะห์ผลการเรียนและจำลอง GPAX (Client-side 100% ปลอดภัยตาม PDPA)
 * รองรับการนำเข้าตารางจากเว็บ SGS (คัดลอก-วาง / อัปโหลดไฟล์ PDF บนเครื่องผู้ใช้),
 * กราฟพัฒนาการ GPA รายเทอม, วิเคราะห์ GPA แยกกลุ่มสาระการเรียนรู้ และเครื่องมือจำลองเป้า TCAS
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  getAppState,
  registerNativeViewController,
  triggerHaptic
} from './liff-richmenu.main.js';

const SGS_OFFICIAL_URL =
  'https://sgs.bopp-obec.info/sgss/TblStudentsInfo/Show-TblStudentsInfo-Table.aspx';
const GRADES_STORAGE_KEY =
  ENV_CONFIG.STORAGE_KEYS.GRADES_LOCAL_DATA || 'mstsc_grades_local_v1';

const VALID_NUMERIC_GRADES = [4, 3.5, 3, 2.5, 2, 1.5, 1, 0];

const SUBJECT_GROUP_META = Object.freeze([
  { key: 'TH', prefix: /^ท/i, th: 'ภาษาไทย', en: 'Thai Language', color: '#DB2777', bg: '#FCE7F3' },
  { key: 'MA', prefix: /^ค/i, th: 'คณิตศาสตร์', en: 'Mathematics', color: '#2563EB', bg: '#DBEAFE' },
  { key: 'SC', prefix: /^ว/i, th: 'วิทยาศาสตร์และเทคโนโลยี', en: 'Science & Tech', color: '#059669', bg: '#D1FAE5' },
  { key: 'SO', prefix: /^ส/i, th: 'สังคมศึกษาฯ', en: 'Social Studies', color: '#D97706', bg: '#FEF3C7' },
  { key: 'PE', prefix: /^พ/i, th: 'สุขศึกษาและพลศึกษา', en: 'Health & PE', color: '#EA580C', bg: '#FFEDD5' },
  { key: 'AR', prefix: /^ศ/i, th: 'ศิลปะ', en: 'Arts', color: '#9333EA', bg: '#F3E8FF' },
  { key: 'OC', prefix: /^ง/i, th: 'การงานอาชีพ', en: 'Occupations', color: '#0D9488', bg: '#CCFBF1' },
  { key: 'FL', prefix: /^(อ|จ|ฝ|ญ|ย)/i, th: 'ภาษาต่างประเทศ', en: 'Foreign Languages', color: '#4F46E5', bg: '#E0E7FF' },
  { key: 'OT', prefix: /.*/, th: 'อื่นๆ / IS', en: 'Others / IS', color: '#475569', bg: '#F1F5F9' }
]);

let gradesState = { terms: [] };
let activeGradeTab = 'dashboard';
let activeTermId = null;
let parsedImportTerms = []; // [{ semester, year, label, subjects: [...] }]
let pendingScanSource = null; // { canvas, cropTopPct, fileName }
let simThreshold = 3.0;

// =========================================================================
// 1. จัดเก็บและคำนวณข้อมูลบนอุปกรณ์ผู้ใช้ (LocalStorage 100%)
// =========================================================================
function loadGradesFromLocal() {
  try {
    const raw = JSON.parse(localStorage.getItem(GRADES_STORAGE_KEY) || 'null');
    if (raw && Array.isArray(raw.terms)) {
      gradesState = { terms: raw.terms };
      return;
    }
  } catch {
    // Fallback to empty state
  }
  gradesState = { terms: [] };
}

function saveGradesToLocal() {
  try {
    localStorage.setItem(GRADES_STORAGE_KEY, JSON.stringify(gradesState));
  } catch {
    // Ignore storage quota error
  }
}

function normalizeThaiPdfText(rawStr) {
  if (!rawStr) return '';
  const puaMap = {
    '\uF700': '\u0E10', '\uF701': '\u0E34', '\uF702': '\u0E35', '\uF703': '\u0E36',
    '\uF704': '\u0E37', '\uF705': '\u0E48', '\uF706': '\u0E49', '\uF707': '\u0E4A',
    '\uF708': '\u0E4B', '\uF709': '\u0E4C', '\uF70A': '\u0E48', '\uF70B': '\u0E49',
    '\uF70C': '\u0E4A', '\uF70D': '\u0E4B', '\uF70E': '\u0E4C', '\uF70F': '\u0E0D',
    '\uF710': '\u0E31', '\uF711': '\u0E4D', '\uF712': '\u0E47', '\uF713': '\u0E48',
    '\uF714': '\u0E49', '\uF715': '\u0E4A', '\uF716': '\u0E4B', '\uF717': '\u0E4C',
    '\uF718': '\u0E38', '\uF719': '\u0E39', '\uF71A': '\u0E3A'
  };
  return String(rawStr)
    .replace(/[\uF700-\uF71A]/g, (ch) => puaMap[ch] || '')
    .replace(/[\uF71B-\uF8FF\uFFFD]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectSubjectGroup(code) {
  const clean = String(code || '').trim();
  for (let i = 0; i < SUBJECT_GROUP_META.length - 1; i++) {
    if (SUBJECT_GROUP_META[i].prefix.test(clean)) return SUBJECT_GROUP_META[i];
  }
  return SUBJECT_GROUP_META[SUBJECT_GROUP_META.length - 1];
}

function parseGradeValue(rawGrade) {
  const s = String(rawGrade ?? '').trim().toUpperCase();
  if (!s) return null;
  if (/^(ผ|มผ|ร|มส|ขร|ขส|P|NP|I|W)$/i.test(s)) return s;
  const num = Number.parseFloat(s);
  if (!Number.isNaN(num) && VALID_NUMERIC_GRADES.includes(num)) return num;
  return null;
}

function truncateGpa2(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor((n + 1e-9) * 100) / 100;
}

function computeSubjectsStats(subjects) {
  let creditSum = 0;
  let weightedSum = 0;
  let issueCount = 0;

  (subjects || []).forEach((s) => {
    const cr = Number.parseFloat(s.credit);
    const g = s.grade;
    if (g === 0 || g === '0' || /^(ร|มส|มผ)$/i.test(String(g))) {
      issueCount += 1;
    }
    if (!Number.isNaN(cr) && cr > 0 && typeof g === 'number' && !Number.isNaN(g)) {
      creditSum += cr;
      weightedSum += cr * g;
    }
  });

  const gpa = creditSum > 0 ? weightedSum / creditSum : 0;
  return {
    credits: Math.round(creditSum * 100) / 100,
    weighted: weightedSum,
    gpa: truncateGpa2(gpa), // จุดที่ 1 (เดิมคือ Math.round(gpa * 100) / 100)
    issueCount,
    subjectCount: (subjects || []).length
  };
}

function computeOverallStats() {
  let totalCredits = 0;
  let totalWeighted = 0;
  let totalIssues = 0;
  const groupBuckets = {};
  const termSummaries = [];

  const sortedTerms = [...(gradesState.terms || [])].sort((a, b) => {
    const keyA = `${String(a.year || '0000').padStart(4, '0')}-${String(a.semester || '0')}`;
    const keyB = `${String(b.year || '0000').padStart(4, '0')}-${String(b.semester || '0')}`;
    return keyA.localeCompare(keyB);
  });

  sortedTerms.forEach((term) => {
    const st = computeSubjectsStats(term.subjects);
    totalCredits += st.credits;
    totalWeighted += st.weighted;
    totalIssues += st.issueCount;
    termSummaries.push({
      id: term.id,
      label: term.label || `${term.semester || 1}/${term.year || '-'}`,
      gpa: st.gpa,
      credits: st.credits,
      subjectCount: st.subjectCount,
      issueCount: st.issueCount
    });

    (term.subjects || []).forEach((subj) => {
      const cr = Number.parseFloat(subj.credit);
      if (Number.isNaN(cr) || cr <= 0 || typeof subj.grade !== 'number') return;
      const grp = detectSubjectGroup(subj.code);
      if (!groupBuckets[grp.key]) {
        groupBuckets[grp.key] = { meta: grp, credits: 0, weighted: 0, count: 0 };
      }
      groupBuckets[grp.key].credits += cr;
      groupBuckets[grp.key].weighted += cr * subj.grade;
      groupBuckets[grp.key].count += 1;
    });
  });

  const gpax = totalCredits > 0 ? totalWeighted / totalCredits : 0;
  const groupList = Object.values(groupBuckets)
    .map((b) => ({
      ...b.meta,
      credits: Math.round(b.credits * 100) / 100,
      count: b.count,
      gpa: b.credits > 0 ? truncateGpa2(b.weighted / b.credits) : 0 // จุดที่ 2 (เดิมคือ Math.round((b.weighted / b.credits) * 100) / 100)
    }))
    .sort((a, b) => b.gpa - a.gpa);

  return {
    gpax: truncateGpa2(gpax), // จุดที่ 3 (เดิมคือ Math.round(gpax * 100) / 100)
    totalCredits: Math.round(totalCredits * 100) / 100,
    totalWeighted,
    totalIssues,
    termCount: sortedTerms.length,
    termSummaries,
    groupList,
    groupMap: Object.fromEntries(groupList.map((g) => [g.key, g]))
  };
}

// =========================================================================
// 2. ตัวแกะข้อมูลผลการเรียนจาก SGS (คัดลอก-วาง & ไฟล์ PDF บนเครื่อง)
// =========================================================================
// ฟื้นฟูชื่อวิชาภาษาไทยจากบั๊ก ToUnicode ของฟอนต์ THSarabunPSK ในใบ ปพ.6 ของ SGS
function restoreSgsCorruptedThai(rawName) {
  let s = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';

  // ตัดคำนำหน้าหมวดที่อาจติดมา
  s = s.replace(/\s+(พื้นฐาน|เพิ่มเติม|กิจกรรม)$/, '').trim();

  // ตารางกู้คืนคำศัพท์ชื่อรายวิชาหลักและวิชาเพิ่มเติมตามหลักสูตร สพฐ. (รองรับอักขระสระเพี้ยนทุกรูปแบบ)
  const wordRules = [
    [/คณ.?ตศาสตร.?(?:พ.{1,3}นฐาน)/g, 'คณิตศาสตร์พื้นฐาน'],
    [/คณ.?ตศาสตร.?(?:เพ.{1,3}มเต.?ม)/g, 'คณิตศาสตร์เพิ่มเติม'],
    [/เสร.?มท.?กษะคณ.?ตศาสตร.?/g, 'เสริมทักษะคณิตศาสตร์'],
    [/คณ.?ตศาสตร.?/g, 'คณิตศาสตร์'],
    [/ว.?ทยาศาสตร.?กายภาพ/g, 'วิทยาศาสตร์กายภาพ'],
    [/ว.?ทยาศาสตร.?/g, 'วิทยาศาสตร์'],
    [/ว.?ทยาการค.{1,2}านวณ/g, 'วิทยาการคำนวณ'],
    [/การออกแบบและเทคโนโลย.?/g, 'การออกแบบและเทคโนโลยี'],
    [/โครงงานเทคโนโลย.?/g, 'โครงงานเทคโนโลยี'],
    [/เทคโนโลย.?/g, 'เทคโนโลยี'],
    [/ฟ.{1,2}ส.?กส.?/g, 'ฟิสิกส์'],
    [/เคม.?(?=\s|\d|$|\))/g, 'เคมี'],
    [/ช.?วว.?ทยา/g, 'ชีววิทยา'],
    [/ส.?งคมศ.?กษา/g, 'สังคมศึกษา'],
    [/ประว.?ต.?ศาสตร.?/g, 'ประวัติศาสตร์'],
    [/หน.?าท.{1,2}พลเม.?อง/g, 'หน้าที่พลเมือง'],
    [/ต.?านท.?จร.?ตศ.?กษา/g, 'ต้านทุจริตศึกษา'],
    [/ส.?ขศ.?กษาและพลศ.?กษา/g, 'สุขศึกษาและพลศึกษา'],
    [/ส.?ขศ.?กษา/g, 'สุขศึกษา'],
    [/พลศ.?กษา/g, 'พลศึกษา'],
    [/ศ.?ลปศ.?กษา/g, 'ศิลปศึกษา'],
    [/นาฏศ.?ลป.?/g, 'นาฏศิลป์'],
    [/ท.?ศนศ.?ลป.?/g, 'ทัศนศิลป์'],
    [/ดนตร.?(?=\s|\)|$)/g, 'ดนตรี'],
    [/การงานอาช.?พ/g, 'การงานอาชีพ'],
    [/ภาษาอ.?งกฤษฟ.?ง\s*-?\s*พ.?ด/g, 'ภาษาอังกฤษฟัง-พูด'],
    [/ภาษาอ.?งกฤษ/g, 'ภาษาอังกฤษ'],
    [/ภาษาจ.?น/g, 'ภาษาจีน'],
    [/การศ.?กษาค.?นคว.?า\s*-?\s*สร.?างองค.?ความร.{0,2}/g, 'การศึกษาค้นคว้า-สร้างองค์ความรู้'],
    [/การส.{1,2}อสารและการน.{1,2}าเสนอ/g, 'การสื่อสารและการนำเสนอ'],
    [/การน.{1,2}าความร.{0,2}ไปใช.?บร.?การส.?งคม/g, 'การนำความรู้ไปใช้บริการสังคม'],
    [/จ.?ตสาธารณะ/g, 'จิตสาธารณะ'],
    [/อาสาพ.?ฒนา/g, 'อาสาพัฒนา'],
    [/บ.{1,2}าเพ.?ญประโยชน.?/g, 'บำเพ็ญประโยชน์'],
    [/ก.?จกรรมช.?มน.?ม/g, 'กิจกรรมชุมนุม'],
    [/สภาน.?กเร.?ยน/g, 'สภานักเรียน'],
    [/เพ.{1,3}มเต.?ม/g, 'เพิ่มเติม'],
    [/พ.{1,3}นฐาน/g, 'พื้นฐาน']
  ];

  wordRules.forEach(([pattern, replacement]) => {
    s = s.replace(pattern, replacement);
  });

  return s.replace(/\s+/g, ' ').trim();
}

function parseSgsRawText(rawText) {
  const text = String(rawText || '').replace(/\r/g, '');
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

  // รองรับทั้งข้อความปกติและข้อความจาก ปพ.6 ที่สระเพี้ยน เช่น "ภาคเรรยนทร ท 1 ปปการศศกษา 2567"
  let detectedSem = '';
  let detectedYear = '';
  const termP1 = text.match(/ภาคเร.?ยน.{0,8}\s+([12])\s+ป.?การศ.?กษา\s+(25\d{2})/);
  const termP2 = text.match(/ภาคเรียน(?:ที่)?\s*([12])\s*(?:\/|\s*ปีการศึกษา\s*)?(25\d{2})/);
  const termP3 = text.match(/(?:^|\s)([12])\/(25\d{2})(?:\s|$)/);
  if (termP1) {
    detectedSem = termP1[1];
    detectedYear = termP1[2];
  } else if (termP2) {
    detectedSem = termP2[1];
    detectedYear = termP2[2];
  } else if (termP3) {
    detectedSem = termP3[1];
    detectedYear = termP3[2];
  }

  const subjects = [];
  const seenCodes = new Set();

  // รองรับทั้งรหัสติดกัน (ท32101) และมีช่องว่างคั่นจากฟอนต์ PDF (ท 32101)
  const codeRegex = /(?:^|[\s,(])([ก-ฮA-Za-z])\s*(\d{5})(?=[\s,).]|$)/;

  lines.forEach((line) => {
    const codeMatch = line.match(codeRegex);
    if (!codeMatch) return;

    const code = `${codeMatch[1]}${codeMatch[2]}`.toUpperCase();
    const matchEnd = codeMatch.index + codeMatch[0].length;
    const afterCode = line.slice(matchEnd).trim();
    if (!afterCode) return;

    const tabCols = afterCode.split('\t').map((c) => c.trim()).filter(Boolean);
    const tokens = tabCols.length >= 3 ? tabCols : afterCode.split(/\s+/).filter(Boolean);

    // หาตำแหน่งหน่วยกิต (ทศนิยม 1 ตำแหน่ง เช่น 1.0, 1.5, 0.5 หรือ 20.0 ของวิชากิจกรรม)
    let cIdx = -1;
    let credit = null;
    for (let i = 0; i < tokens.length; i++) {
      if (/^\d+\.\d$/.test(tokens[i])) {
        const n = Number.parseFloat(tokens[i]);
        if ((n >= 0 && n <= 6 && (n * 2) % 1 === 0) || n === 20) {
          credit = n;
          cIdx = i;
          break;
        }
      }
    }
    if (cIdx === -1) {
      for (let i = 0; i < tokens.length - 1; i++) {
        if (/^\d+(\.\d+)?$/.test(tokens[i])) {
          const n = Number.parseFloat(tokens[i]);
          if (n >= 0.5 && n <= 6 && (n * 2) % 1 === 0) {
            credit = n;
            cIdx = i;
            break;
          }
        }
      }
    }
    if (cIdx === -1) return;

    const rawName = tokens.slice(0, cIdx).join(' ');
    const afterCredit = tokens.slice(cIdx + 1);

    // ข้ามคะแนนเต็ม (100 / -) และคะแนนที่ได้ (เช่น 78.0 / 83 / 0.0) แล้วหยิบ "ผลสัมฤทธิ์" ตัวแรก (ไม่เผลอไปหยิบคุณลักษณะ/คิดวิเคราะห์ท้ายแถว)
    let grade = null;
    let skipIdx = 0;
    if (afterCredit[skipIdx] === '100' || afterCredit[skipIdx] === '-') {
      skipIdx += 1;
      if (skipIdx < afterCredit.length && (/^\d{1,3}\.\d$/.test(afterCredit[skipIdx]) || /^\d{2,3}$/.test(afterCredit[skipIdx]) || afterCredit[skipIdx] === '-')) {
        skipIdx += 1;
      }
    } else if (skipIdx < afterCredit.length && (/^\d{2,3}(\.\d+)?$/.test(afterCredit[skipIdx]) || afterCredit[skipIdx] === '-')) {
      skipIdx += 1;
    }

    for (let j = skipIdx; j < afterCredit.length; j++) {
      const parsedG = parseGradeValue(afterCredit[j]);
      if (parsedG !== null) {
        grade = parsedG;
        break;
      }
    }

    if (grade === null) return;

    // วิชากิจกรรมที่ใบ ปพ.6 ใส่เป็น 20.0 ชั่วโมง ให้เก็บหน่วยกิตเป็น 0 เพื่อไม่ให้ปนกับหน่วยกิต GPA
    const normalizedCredit = typeof grade !== 'number' && credit >= 10 ? 0 : credit;
    const dedupKey = `${code}_${normalizedCredit}_${grade}`;
    if (!seenCodes.has(dedupKey)) {
      seenCodes.add(dedupKey);
      subjects.push({
        id: `s_${Date.now()}_${subjects.length}_${Math.random().toString(36).slice(2, 6)}`,
        code,
        name: restoreSgsCorruptedThai(rawName) || `วิชา ${code}`,
        credit: normalizedCredit,
        grade
      });
    }
  });

  return { semester: detectedSem, year: detectedYear, subjects };
}

// ต่อข้อความในคอลัมน์เดียวกันโดยดูระยะห่างแกน X จริง (ไม่แทรกช่องว่างระหว่างตัวอักษรไทยกับตัวเลขรหัสวิชา)
function joinPdfItemsSmart(items) {
  if (!items || items.length === 0) return '';
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let out = sorted[0].txt;
  let prevEnd = sorted[0].x + sorted[0].w;

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    const gap = curr.x - prevEnd;
    out += (gap > 2.2 ? ' ' : '') + curr.txt;
    prevEnd = Math.max(prevEnd, curr.x + curr.w);
  }
  return out.replace(/\s+/g, ' ').trim();
}

// แกะไฟล์ ปพ.1 แบบตัวอักษรจาก SGS (เลย์เอาต์ 3 คอลัมน์มาตรฐาน สพฐ. สูงสุด 6 เทอม)
function parseDigitalPp1PageItems(rawItems) {
  const PP1_COLS = [
    { minX: 0, subjMaxX: 169.4, credMaxX: 188.2, maxX: 208.15 },
    { minX: 208.15, subjMaxX: 347.85, credMaxX: 367.8, maxX: 384.55 },
    { minX: 384.55, subjMaxX: 527.3, credMaxX: 546.05, maxX: 596 }
  ];

  const termsMap = new Map();

  PP1_COLS.forEach((col) => {
    const colItems = rawItems
      .filter((it) => it.x >= col.minX && it.x < col.maxX && it.y < 605 && it.y > 22)
      .sort((a, b) => b.y - a.y || a.x - b.x);

    const rows = [];
    colItems.forEach((it) => {
      const target = rows.find((r) => Math.abs(r.y - it.y) <= 4.5);
      if (target) target.items.push(it);
      else rows.push({ y: it.y, items: [it] });
    });

    let curSem = '';
    let curYear = '';

    rows.forEach((row) => {
      const rowText = joinPdfItemsSmart(row.items);

      // ตรวจหัวข้อภาคเรียนในคอลัมน์ เช่น "ปีการศึกษา 2566 ภาคเรียนที่ 1" (รองรับสระเพี้ยนจากฟอนต์ SGS)
      const tMatch =
        rowText.match(/ป.?การศ.?กษา\s*(25\d{2})\s*ภาคเร.?ยน.{0,6}\s*([12])/) ||
        rowText.match(/ภาคเร.?ยน.{0,6}\s*([12])\s*ป.?การศ.?กษา\s*(25\d{2})/);
      if (tMatch) {
        if (/^25\d{2}$/.test(tMatch[1])) {
          curYear = tMatch[1];
          curSem = tMatch[2];
        } else {
          curSem = tMatch[1];
          curYear = tMatch[2];
        }
        return;
      }

      if (!curSem || !curYear) return;

      const subjItems = row.items.filter((it) => it.x < col.subjMaxX);
      const credItems = row.items.filter((it) => it.x >= col.subjMaxX && it.x < col.credMaxX);
      const gradeItems = row.items.filter((it) => it.x >= col.credMaxX);
      if (subjItems.length === 0 || credItems.length === 0 || gradeItems.length === 0) return;

      const subjText = joinPdfItemsSmart(subjItems);
      const codeMatch = subjText.match(/^([ก-ฮA-Za-z])\s*(\d{5})\s*(.*)$/);
      if (!codeMatch) return;

      const code = `${codeMatch[1]}${codeMatch[2]}`.toUpperCase();
      const rawName = codeMatch[3] || '';
      const creditNum = Number.parseFloat(joinPdfItemsSmart(credItems));
      const finalGrade = parseGradeValue(joinPdfItemsSmart(gradeItems));
      if (Number.isNaN(creditNum) || finalGrade === null) return;

      const normalizedCredit = typeof finalGrade !== 'number' && creditNum >= 10 ? 0 : creditNum;
      const label = `${curSem}/${curYear}`;
      if (!termsMap.has(label)) {
        termsMap.set(label, { semester: curSem, year: curYear, label, subjects: [], seen: new Set() });
      }
      const bucket = termsMap.get(label);
      const dedupKey = `${code}_${normalizedCredit}_${finalGrade}`;
      if (!bucket.seen.has(dedupKey)) {
        bucket.seen.add(dedupKey);
        bucket.subjects.push({
          id: `s_${Date.now()}_${bucket.subjects.length}_${Math.random().toString(36).slice(2, 6)}`,
          code,
          name: restoreSgsCorruptedThai(rawName) || `วิชา ${code}`,
          credit: normalizedCredit,
          grade: finalGrade
        });
      }
    });
  });

  return Array.from(termsMap.values())
    .filter((t) => t.subjects.length > 0)
    .map(({ semester, year, label, subjects }) => ({ semester, year, label, subjects }));
}

// อ่านไฟล์ PDF ทุกแบบอัตโนมัติ: ปพ.1 ตัวอักษร (3 คอลัมน์) / ปพ.6 ตัวอักษร / ปพ.1 ภาพสแกน (ส่งไปครอปบนเครื่อง)
async function parseLocalSgsPdfFile(file) {
  if (!window.pdfjsLib) {
    throw new Error('ไม่พบตัวอ่านไฟล์ PDF ในเบราว์เซอร์');
  }
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;

  let totalTextItems = 0;
  let isPp1Document = false;
  let detectedSem = '';
  let detectedYear = '';
  const pp1Terms = [];
  const pp6Subjects = [];
  const seenPp6 = new Set();
  const fallbackLines = [];

  for (let p = 1; p <= Math.min(pdf.numPages, 6); p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const xScale = 595.28 / (viewport.width || 595.28);
    const yScale = 841.89 / (viewport.height || 841.89);
    const content = await page.getTextContent();

    const rawItems = content.items
      .map((item) => {
        const txt = normalizeThaiPdfText(item.str);
        if (!txt) return null;
        return {
          x: item.transform[4] * xScale,
          y: item.transform[5] * yScale,
          w: (item.width || 0) * xScale,
          txt
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.y - a.y || a.x - b.x);

    totalTextItems += rawItems.length;
    const pageJoined = rawItems.map((i) => i.txt).join(' ');
    if (/ปพ\.?\s*1|ระเบ.?ยนแสดงผลการเร.?ยน|ผลการเร.?ยนรายว.?ชา/.test(pageJoined)) {
      isPp1Document = true;
    }

    // 1. ลองแกะแบบ ปพ.1 ตัวอักษร 3 คอลัมน์ก่อนหากเป็นใบ ปพ.1
    if (isPp1Document && p === 1 && rawItems.length > 0) {
      const extractedPp1 = parseDigitalPp1PageItems(rawItems);
      if (extractedPp1.length > 0) {
        pp1Terms.push(...extractedPp1);
        continue;
      }
    }

    // 2. แกะแบบ ปพ.6 มาตรฐาน สพฐ.
    const rows = [];
    rawItems.forEach((it) => {
      const targetRow = rows.find((r) => Math.abs(r.y - it.y) <= 4.5);
      if (targetRow) targetRow.items.push(it);
      else rows.push({ y: it.y, items: [it] });
    });

    rows.forEach((row) => {
      const rowText = joinPdfItemsSmart(row.items);
      fallbackLines.push(rowText);

      if (!detectedSem || !detectedYear) {
        const hdrMatch =
          rowText.match(/ภาคเร.?ยน.{0,8}\s+([12])\s+ป.?การศ.?กษา\s+(25\d{2})/) ||
          rowText.match(/ภาคเรียน(?:ที่)?\s*([12])\s*(?:\/|\s*ปีการศึกษา\s*)?(25\d{2})/);
        if (hdrMatch) {
          detectedSem = hdrMatch[1];
          detectedYear = hdrMatch[2];
        }
      }

      const leftItems = row.items.filter((it) => it.x < 242);
      const creditItems = row.items.filter((it) => it.x >= 242 && it.x < 270);
      const normalGradeItems = row.items.filter((it) => it.x >= 318 && it.x < 346);
      const remedialGradeItems = row.items.filter((it) => it.x >= 346 && it.x < 372);
      if (leftItems.length === 0 || creditItems.length === 0) return;

      const leftText = joinPdfItemsSmart(leftItems);
      const codeMatch = leftText.match(/^([ก-ฮA-Za-z])\s*(\d{5})\s*(.*)$/);
      if (!codeMatch) return;

      const code = `${codeMatch[1]}${codeMatch[2]}`.toUpperCase();
      const rawName = codeMatch[3] || '';
      const creditNum = Number.parseFloat(joinPdfItemsSmart(creditItems));
      if (Number.isNaN(creditNum)) return;

      const remedialGrade = parseGradeValue(joinPdfItemsSmart(remedialGradeItems));
      const normalGrade = parseGradeValue(joinPdfItemsSmart(normalGradeItems));
      const finalGrade = remedialGrade !== null ? remedialGrade : normalGrade;
      if (finalGrade === null) return;

      const normalizedCredit = typeof finalGrade !== 'number' && creditNum >= 10 ? 0 : creditNum;
      const dedupKey = `${code}_${normalizedCredit}_${finalGrade}`;
      if (!seenPp6.has(dedupKey)) {
        seenPp6.add(dedupKey);
        pp6Subjects.push({
          id: `s_${Date.now()}_${pp6Subjects.length}_${Math.random().toString(36).slice(2, 6)}`,
          code,
          name: restoreSgsCorruptedThai(rawName) || `วิชา ${code}`,
          credit: normalizedCredit,
          grade: finalGrade
        });
      }
    });
  }

  // กรณี 1: เป็นไฟล์ ปพ.1 ตัวอักษรและแกะได้หลายภาคเรียนสำเร็จ
  if (pp1Terms.length > 0) {
    return { mode: 'digital_pp1', terms: pp1Terms };
  }

  // กรณี 2: เป็นไฟล์ ปพ.6 ตัวอักษรและแกะได้สำเร็จ
  if (pp6Subjects.length > 0) {
    return {
      mode: 'digital_pp6',
      terms: [
        {
          semester: detectedSem,
          year: detectedYear,
          label: detectedSem && detectedYear ? `${detectedSem}/${detectedYear}` : '',
          subjects: pp6Subjects
        }
      ]
    };
  }

  // กรณี 3: เป็นไฟล์ภาพสแกน (ไม่มีชั้นข้อความเลย เช่น ปพ.1 ฉบับสแกน) -> เรนเดอร์หน้า 1 เพื่อครอปส่ง AI
  if (totalTextItems < 8) {
    const page1 = await pdf.getPage(1);
    const baseVp = page1.getViewport({ scale: 1 });
    const targetScale = Math.min(2.2, Math.max(1.2, 1600 / (baseVp.width || 800)));
    const vp = page1.getViewport({ scale: targetScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page1.render({ canvasContext: ctx, viewport: vp }).promise;
    return { mode: 'scanned_pdf', canvas };
  }

  // กรณี 4: เป็นแบบฟอร์ม ปพ.1 จาก SGS ที่ไม่มีรายวิชา (เช่น จบการศึกษาแล้วโรงเรียนลบข้อมูลออกจาก SGS)
  if (isPp1Document) {
    return { mode: 'empty_pp1_template', terms: [] };
  }

  // กรณี 5: PDF รูปแบบอื่น ลองใช้ตัวอ่านข้อความทั่วไป
  const fallbackParsed = parseSgsRawText(fallbackLines.join('\n'));
  return {
    mode: 'fallback_text',
    terms:
      fallbackParsed.subjects.length > 0
        ? [
            {
              semester: fallbackParsed.semester,
              year: fallbackParsed.year,
              label:
                fallbackParsed.semester && fallbackParsed.year
                  ? `${fallbackParsed.semester}/${fallbackParsed.year}`
                  : '',
              subjects: fallbackParsed.subjects
            }
          ]
        : []
  };
}

// โหลดไฟล์รูปภาพใบ ปพ.1 / ปพ.6 ลง Canvas บนเครื่องผู้ใช้
function loadImageFileToCanvas(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('อ่านไฟล์รูปภาพไม่สำเร็จ'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ไฟล์รูปภาพเสียหายหรือไม่รองรับ'));
      img.onload = () => {
        const maxW = 1650;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

// ครอปตัดส่วนหัวกระดาษที่มีข้อมูลส่วนบุคคลออกบนเครื่องผู้ใช้ (คืนค่า DataURL JPEG)
function buildCroppedTranscriptDataUrl(sourceCanvas, cropTopPct = 28) {
  const pct = Math.max(0, Math.min(55, Number(cropTopPct) || 0));
  const startY = Math.round((sourceCanvas.height * pct) / 100);
  const cropH = Math.max(120, sourceCanvas.height - startY);
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = cropH;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(sourceCanvas, 0, startY, sourceCanvas.width, cropH, 0, 0, out.width, cropH);
  return out.toDataURL('image/jpeg', 0.86);
}

// =========================================================================
// 3. สลับหน้าจอและเรนเดอร์ UI (Full Sub-Screens)
// =========================================================================
function showGradesSubScreen(screenId) {
  [
    'gr_dashboardScreen',
    'gr_importScreen',
    'gr_simulatorScreen',
    'gr_termDetailScreen'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const isAct = id === screenId;
    el.classList.toggle('hidden', !isAct);
    el.classList.toggle('flex', isAct);
  });

  const topTabs = document.getElementById('gr_topTabBar');
  if (topTabs) {
    const showTabs = screenId !== 'gr_termDetailScreen';
    topTabs.classList.toggle('hidden', !showTabs);
    topTabs.classList.toggle('grid', showTabs);
  }

  const scrollBox = document.getElementById('mainScrollContainer');
  if (scrollBox) scrollBox.scrollTo({ top: 0, behavior: 'smooth' });
}

function switchGradesTab(tabName) {
  triggerHaptic('light');
  activeGradeTab = tabName;

  ['dashboard', 'import', 'simulator'].forEach((t) => {
    const btn = document.getElementById(`gr_tabBtn_${t}`);
    if (!btn) return;
    btn.className =
      t === tabName
        ? 'py-2 px-2 rounded-xl text-[11px] font-black bg-mstPurple text-white shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer'
        : 'py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer';
  });

  if (tabName === 'dashboard') {
    renderGradesDashboard();
    showGradesSubScreen('gr_dashboardScreen');
  } else if (tabName === 'import') {
    renderImportPreviewList();
    showGradesSubScreen('gr_importScreen');
  } else if (tabName === 'simulator') {
    prefillSimulatorFromState();
    calculateSimulatorResults();
    showGradesSubScreen('gr_simulatorScreen');
  }
}

function buildGpaTrendSvg(termSummaries) {
  if (!termSummaries || termSummaries.length === 0) return '';

  const width = 340;
  const height = 148;
  const padL = 32;
  const padR = 20;
  const padT = 22;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minGpa = Math.max(0, Math.min(2.0, ...termSummaries.map((t) => t.gpa)) - 0.25);
  const maxGpa = 4.0;
  const rangeY = Math.max(0.5, maxGpa - minGpa);

  const points = termSummaries.map((t, idx) => {
    const x =
      termSummaries.length === 1
        ? padL + plotW / 2
        : padL + (idx / (termSummaries.length - 1)) * plotW;
    const norm = Math.max(0, Math.min(1, (t.gpa - minGpa) / rangeY));
    const y = padT + plotH * (1 - norm);
    return { x, y, ...t };
  });

  const gridLevels = [4.0, 3.0, 2.0].filter((lv) => lv >= minGpa);
  const gridSvg = gridLevels
    .map((lv) => {
      const y = padT + plotH * (1 - (lv - minGpa) / rangeY);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#E9D5FF" stroke-dasharray="3 3" stroke-width="1"/>
        <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" font-weight="700" fill="#94A3B8">${lv.toFixed(1)}</text>
      `;
    })
    .join('');

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${padT + plotH} L ${points[0].x.toFixed(1)} ${padT + plotH} Z`
      : '';

  const dotsSvg = points
    .map(
      (p) => `
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="#FFFFFF" stroke="#4C1D95" stroke-width="2.5"/>
      <text x="${p.x.toFixed(1)}" y="${(p.y - 9).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="#4C1D95">${p.gpa.toFixed(2)}</text>
      <text x="${p.x.toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="9" font-weight="700" fill="#64748B">${escapeHTML(p.label)}</text>
    `
    )
    .join('');

  return `
    <svg viewBox="0 0 ${width} ${height}" class="w-full h-auto block" role="img" aria-label="GPA Trend Chart">
      <defs>
        <linearGradient id="grAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#6D28D9" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#6D28D9" stop-opacity="0.01"/>
        </linearGradient>
      </defs>
      ${gridSvg}
      ${areaPath ? `<path d="${areaPath}" fill="url(#grAreaGrad)"/>` : ''}
      ${points.length > 1 ? `<path d="${linePath}" fill="none" stroke="#4C1D95" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
      ${dotsSvg}
    </svg>
  `;
}

function getGradeBadgeClass(grade) {
  if (typeof grade === 'number') {
    if (grade >= 3.5) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (grade >= 2.5) return 'bg-purple-50 text-mstPurple border-purple-200';
    if (grade >= 1.0) return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-red-50 text-red-600 border-red-200';
  }
  if (String(grade) === 'ผ') return 'bg-sky-50 text-sky-700 border-sky-200';
  return 'bg-red-50 text-red-600 border-red-200';
}

function renderGradesDashboard() {
  const { currentLang } = getAppState();
  const isEn = currentLang === 'en';
  const stats = computeOverallStats();

  safeSetText(
    document.getElementById('gr_heroGpaxValue'),
    stats.totalCredits > 0 ? stats.gpax.toFixed(2) : '-.--'
  );
  safeSetText(
    document.getElementById('gr_heroCreditsValue'),
    `${stats.totalCredits.toFixed(1)} ${isEn ? 'Credits' : 'หน่วยกิต'}`
  );
  safeSetText(
    document.getElementById('gr_heroTermsValue'),
    `${stats.termCount} ${isEn ? 'Terms' : 'ภาคเรียน'}`
  );

  const rankBadge = document.getElementById('gr_heroRankBadge');
  if (rankBadge) {
    if (stats.totalCredits === 0) {
      rankBadge.className =
        'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-slate-100 text-slate-600 border border-slate-200';
      rankBadge.textContent = isEn ? 'No Data Yet' : 'ยังไม่มีข้อมูลเกรด';
    } else if (stats.gpax >= 3.5) {
      rankBadge.className =
        'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200';
      rankBadge.textContent = isEn ? 'Honors (3.50+)' : 'ผลการเรียนดีเยี่ยม';
    } else if (stats.gpax >= 3.0) {
      rankBadge.className =
        'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-purple-50 text-mstPurple border border-purple-200';
      rankBadge.textContent = isEn ? 'Very Good (3.00+)' : 'ผลการเรียนดีมาก';
    } else if (stats.gpax >= 2.0) {
      rankBadge.className =
        'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-800 border border-amber-200';
      rankBadge.textContent = isEn ? 'Good Standing' : 'ผลการเรียนระดับดี';
    } else {
      rankBadge.className =
        'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-red-50 text-red-600 border border-red-200';
      rankBadge.textContent = isEn ? 'Needs Attention' : 'ควรวางแผนพัฒนาเกรด';
    }
  }

  const issueBanner = document.getElementById('gr_issueAlertBox');
  if (issueBanner) {
    issueBanner.classList.toggle('hidden', stats.totalIssues === 0);
    safeSetText(
      document.getElementById('gr_issueAlertText'),
      isEn
        ? `Found ${stats.totalIssues} subject(s) with 0 / ร / มส — check recovery status`
        : `พบรายวิชาที่มีผลการเรียน 0 / ร / มส จำนวน ${stats.totalIssues} วิชา กรุณาตรวจสอบการแก้ผลการเรียน`
    );
  }

  const emptyEl = document.getElementById('gr_emptyDashboardBox');
  const contentEl = document.getElementById('gr_analyticsContentBox');
  if (stats.termCount === 0) {
    emptyEl?.classList.remove('hidden');
    contentEl?.classList.add('hidden');
    return;
  }

  emptyEl?.classList.add('hidden');
  contentEl?.classList.remove('hidden');

  const chartBox = document.getElementById('gr_trendChartContainer');
  if (chartBox) {
    chartBox.innerHTML = buildGpaTrendSvg(stats.termSummaries);
  }

  const groupBox = document.getElementById('gr_subjectGroupsBox');
  if (groupBox) {
    if (stats.groupList.length === 0) {
      groupBox.innerHTML = `<p class="text-xs text-gray-400 text-center py-3">${isEn ? 'No subject group data' : 'ยังไม่มีข้อมูลรายวิชา'}</p>`;
    } else {
      groupBox.innerHTML = stats.groupList
        .map((g) => {
          const pct = Math.min(100, Math.max(0, (g.gpa / 4) * 100));
          return `
            <div class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-bold text-gray-700 truncate pr-2">
                  <span class="inline-block w-2 h-2 rounded-full mr-1.5" style="background:${g.color}"></span>
                  ${escapeHTML(isEn ? g.en : g.th)}
                  <span class="text-[10px] text-gray-400 font-semibold">(${g.credits.toFixed(1)} นก.)</span>
                </span>
                <span class="font-mono font-black text-mstDark shrink-0">${g.gpa.toFixed(2)}</span>
              </div>
              <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div class="h-full rounded-full transition-all duration-500" style="width:${pct.toFixed(1)}%;background:${g.color}"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  const termsBox = document.getElementById('gr_termsListContainer');
  if (termsBox) {
    termsBox.innerHTML = [...stats.termSummaries]
      .reverse()
      .map(
        (t) => `
        <button type="button" data-gr-action="open-term" data-term-id="${escapeHTML(t.id)}"
          class="w-full bg-white hover:bg-purple-50/40 rounded-[20px] p-3.5 border border-purple-100/90 shadow-2xs flex items-center justify-between gap-3 transition active:scale-99 text-left cursor-pointer">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-12 h-12 rounded-2xl bg-purple-50 border border-purple-100 flex flex-col items-center justify-center shrink-0">
              <span class="text-[9px] font-extrabold text-gray-400 uppercase">GPA</span>
              <span class="text-sm font-black font-mono text-mstPurple leading-none mt-0.5">${t.gpa.toFixed(2)}</span>
            </div>
            <div class="min-w-0">
              <p class="text-xs font-black text-gray-900 truncate">${isEn ? 'Term' : 'ภาคเรียน'} ${escapeHTML(t.label)}</p>
              <p class="text-[11px] font-semibold text-gray-500 mt-0.5">
                ${t.subjectCount} ${isEn ? 'subjects' : 'วิชา'} • ${t.credits.toFixed(1)} ${isEn ? 'credits' : 'หน่วยกิต'}
                ${t.issueCount > 0 ? `<span class="text-red-500 font-extrabold ml-1">• พบ ${t.issueCount} วิชาติด ร/0</span>` : ''}
              </p>
            </div>
          </div>
          <i class="fa-solid fa-chevron-right text-xs text-gray-300 shrink-0"></i>
        </button>
      `
      )
      .join('');
  }
}

// =========================================================================
// 4. หน้าจอรายละเอียดภาคเรียน + เพิ่ม/ลบรายวิชา
// =========================================================================
function openTermDetailScreen(termId) {
  const term = gradesState.terms.find((t) => t.id === termId);
  if (!term) return;
  activeTermId = termId;
  renderTermDetailScreen();
  showGradesSubScreen('gr_termDetailScreen');
}

function renderTermDetailScreen() {
  const { currentLang } = getAppState();
  const isEn = currentLang === 'en';
  const term = gradesState.terms.find((t) => t.id === activeTermId);
  if (!term) {
    switchGradesTab('dashboard');
    return;
  }

  const st = computeSubjectsStats(term.subjects);
  safeSetText(
    document.getElementById('gr_detailTermTitle'),
    `${isEn ? 'Term' : 'ภาคเรียน'} ${term.label}`
  );
  safeSetText(document.getElementById('gr_detailTermGpa'), st.gpa.toFixed(2));
  safeSetText(
    document.getElementById('gr_detailTermMeta'),
    `${st.subjectCount} ${isEn ? 'subjects' : 'รายวิชา'} • ${st.credits.toFixed(1)} ${isEn ? 'credits' : 'หน่วยกิต'}`
  );

  const listEl = document.getElementById('gr_detailSubjectsList');
  if (!listEl) return;

  if (!term.subjects || term.subjects.length === 0) {
    listEl.innerHTML = `<div class="bg-white rounded-2xl p-6 text-center text-xs font-bold text-gray-400 border border-gray-100">${isEn ? 'No subjects in this term yet' : 'ยังไม่มีรายวิชาในภาคเรียนนี้ เพิ่มวิชาด้านบนได้เลย'}</div>`;
    return;
  }

  listEl.innerHTML = term.subjects
    .map((s) => {
      const grp = detectSubjectGroup(s.code);
      const gradeLabel = typeof s.grade === 'number' ? s.grade.toFixed(1) : String(s.grade);
      return `
        <div class="bg-white rounded-2xl p-3 border border-gray-100 shadow-2xs flex items-center justify-between gap-2.5">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span class="font-mono text-[10px] font-black px-2 py-0.5 rounded-md" style="background:${grp.bg};color:${grp.color}">${escapeHTML(s.code)}</span>
              <span class="text-[10px] font-bold text-gray-400">${Number(s.credit).toFixed(1)} นก.</span>
            </div>
            <p class="text-xs font-bold text-gray-800 truncate mt-1">${escapeHTML(s.name)}</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span class="w-11 text-center py-1 rounded-xl border font-mono text-xs font-black ${getGradeBadgeClass(s.grade)}">${escapeHTML(gradeLabel)}</span>
            <button type="button" data-gr-action="delete-subject" data-subj-id="${escapeHTML(s.id)}"
              class="w-8 h-8 rounded-xl text-gray-400 hover:text-red-500 hover:bg-red-50 flex items-center justify-center transition cursor-pointer" title="ลบรายวิชา">
              <i class="fa-solid fa-trash-can text-xs"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

function addSubjectToActiveTerm() {
  const term = gradesState.terms.find((t) => t.id === activeTermId);
  if (!term) return;

  const code = String(document.getElementById('gr_addSubjCode')?.value || '').trim().toUpperCase();
  const name = String(document.getElementById('gr_addSubjName')?.value || '').trim();
  const credit = Number.parseFloat(document.getElementById('gr_addSubjCredit')?.value || '');
  const grade = parseGradeValue(document.getElementById('gr_addSubjGrade')?.value || '');

  if (!code || !name || Number.isNaN(credit) || credit < 0 || grade === null) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรอกข้อมูลไม่ครบ',
      text: 'กรุณาระบุรหัสวิชา ชื่อวิชา หน่วยกิต และผลการเรียนให้ครบถ้วน',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  term.subjects.push({
    id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    code,
    name: name.slice(0, 80),
    credit: Math.round(credit * 10) / 10,
    grade
  });
  saveGradesToLocal();

  ['gr_addSubjCode', 'gr_addSubjName'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  triggerHaptic('light');
  renderTermDetailScreen();
}

function deleteSubjectFromActiveTerm(subjId) {
  const term = gradesState.terms.find((t) => t.id === activeTermId);
  if (!term) return;
  term.subjects = term.subjects.filter((s) => s.id !== subjId);
  saveGradesToLocal();
  triggerHaptic('light');
  renderTermDetailScreen();
}

async function deleteActiveTerm() {
  const term = gradesState.terms.find((t) => t.id === activeTermId);
  if (!term) return;
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: `ลบภาคเรียน ${term.label}?`,
    text: 'ข้อมูลเกรดของภาคเรียนนี้จะถูกลบออกจากอุปกรณ์ของคุณ',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ลบภาคเรียน',
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'swal-glass' }
  });
  if (!cf?.isConfirmed) return;

  gradesState.terms = gradesState.terms.filter((t) => t.id !== activeTermId);
  saveGradesToLocal();
  activeTermId = null;
  switchGradesTab('dashboard');
}

// =========================================================================
// 5. หน้าจอนำเข้าข้อมูลจาก SGS (Copy-Paste / PDF ปพ.1-ปพ.6 / ภาพสแกน + AI)
// =========================================================================
function hideCropConfirmBox() {
  pendingScanSource = null;
  document.getElementById('gr_cropConfirmBox')?.classList.add('hidden');
}

function showCropConfirmPreview(canvas, fileName = '', cropTopPct = 28) {
  pendingScanSource = { canvas, fileName, cropTopPct };
  const box = document.getElementById('gr_cropConfirmBox');
  const imgEl = document.getElementById('gr_cropPreviewImg');
  if (!box || !imgEl) return;

  imgEl.src = buildCroppedTranscriptDataUrl(canvas, cropTopPct);
  box.classList.remove('hidden');

  document.querySelectorAll('#gr_cropPctPills button[data-crop-pct]').forEach((b) => {
    const act = Number(b.dataset.cropPct) === Number(cropTopPct);
    b.className = act
      ? 'px-2.5 py-1 rounded-lg text-[10px] font-black border transition cursor-pointer bg-mstPurple text-white border-mstPurple'
      : 'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer bg-white text-gray-600 border-gray-200 hover:bg-purple-50';
  });
}

async function handleRunAiTranscriptOcr() {
  if (!pendingScanSource?.canvas) return;
  const btn = document.getElementById('gr_btnConfirmAiScan');
  const statusEl = document.getElementById('gr_pdfStatusText');
  const origHtml = btn ? btn.innerHTML : '';

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin mr-1.5"></i> กำลังให้ AI แกะตารางเกรดทุกเทอม...';
  }
  if (statusEl) {
    statusEl.classList.remove('hidden');
    statusEl.textContent = 'กำลังวิเคราะห์ภาพตารางผลการเรียน (ใช้เวลาประมาณ 3-8 วินาที)...';
  }

  try {
    const croppedDataUrl = buildCroppedTranscriptDataUrl(
      pendingScanSource.canvas,
      pendingScanSource.cropTopPct
    );
    const { lineAccessToken } = getAppState();
    const sep = ENV_CONFIG.ENDPOINTS.CONNECT.includes('?') ? '&' : '?';
    const res = await fetch(`${ENV_CONFIG.ENDPOINTS.CONNECT}${sep}t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'parseTranscriptImage',
        imageBase64: croppedDataUrl,
        lineAccessToken: lineAccessToken || ''
      })
    });
    const data = await res.json();
    if (!data || data.status !== 'success' || !Array.isArray(data.terms) || data.terms.length === 0) {
      throw new Error(data?.message || 'ไม่พบตารางรายวิชาในภาพนี้ กรุณาลองปรับระยะครอปหรือใช้ภาพที่คมชัดขึ้น');
    }

    parsedImportTerms = data.terms.map((t, tIdx) => ({
      semester: String(t.semester || '1'),
      year: String(t.year || ''),
      label: t.label || `${t.semester || '1'}/${t.year || '-'}`,
      subjects: (t.subjects || []).map((s, sIdx) => ({
        id: `s_${Date.now()}_${tIdx}_${sIdx}_${Math.random().toString(36).slice(2, 6)}`,
        code: String(s.code || '').toUpperCase(),
        name: restoreSgsCorruptedThai(s.name) || `วิชา ${s.code}`,
        credit: Number(s.credit) || 0,
        grade: parseGradeValue(s.grade) ?? s.grade
      }))
    }));

    hideCropConfirmBox();
    renderImportPreviewList();
    triggerHaptic('medium');

    const totalSubj = parsedImportTerms.reduce((acc, t) => acc + t.subjects.length, 0);
    if (statusEl) {
      statusEl.textContent = `แกะตารางสำเร็จ พบ ${parsedImportTerms.length} ภาคเรียน (${totalSubj} รายวิชา) ตรวจสอบด้านล่างแล้วกดบันทึกได้เลย`;
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
    window.Swal?.fire({
      icon: 'warning',
      title: 'แกะตารางไม่สำเร็จ',
      text: err.message,
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

function renderImportPreviewList() {
  const box = document.getElementById('gr_importPreviewBox');
  const listEl = document.getElementById('gr_importPreviewList');
  const badgeEl = document.getElementById('gr_importPreviewStats');
  const saveBtn = document.getElementById('gr_btnSaveImportedTerm');
  if (!box || !listEl) return;

  const validTerms = parsedImportTerms.filter((t) => t.subjects && t.subjects.length > 0);
  parsedImportTerms = validTerms;

  if (validTerms.length === 0) {
    box.classList.add('hidden');
    return;
  }

  box.classList.remove('hidden');
  const allSubjects = validTerms.flatMap((t) => t.subjects);
  const overall = computeSubjectsStats(allSubjects);

  if (validTerms.length === 1) {
    safeSetText(
      badgeEl,
      `พบ ${overall.subjectCount} วิชา • ${overall.credits.toFixed(1)} นก. • GPA ${overall.gpa.toFixed(2)}`
    );
    if (saveBtn) {
      saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk mr-1.5"></i> บันทึกภาคเรียนนี้ลงเครื่อง';
    }
  } else {
    safeSetText(
      badgeEl,
      `${validTerms.length} ภาคเรียน • ${overall.subjectCount} วิชา • GPAX ${overall.gpa.toFixed(2)}`
    );
    if (saveBtn) {
      saveBtn.innerHTML = `<i class="fa-solid fa-floppy-disk mr-1.5"></i> บันทึกทั้ง ${validTerms.length} ภาคเรียนลงเครื่อง`;
    }
  }

  listEl.innerHTML = validTerms
    .map((term, tIdx) => {
      const st = computeSubjectsStats(term.subjects);
      const termHeaderHtml =
        validTerms.length > 1
          ? `
            <div class="flex items-center justify-between bg-purple-50/90 border border-purple-100 rounded-xl px-3 py-1.5 mt-2 first:mt-0">
              <span class="text-[11px] font-black text-mstPurple">ภาคเรียน ${escapeHTML(term.label || '-')}</span>
              <span class="text-[10px] font-extrabold text-gray-500">${st.subjectCount} วิชา • ${st.credits.toFixed(1)} นก. • GPA ${st.gpa.toFixed(2)}</span>
            </div>
          `
          : '';

      const rowsHtml = term.subjects
        .map(
          (s, sIdx) => `
          <div class="flex items-center justify-between gap-2 bg-slate-50/90 border border-gray-100 rounded-xl px-3 py-2 text-xs">
            <div class="min-w-0 flex-1">
              <span class="font-mono font-black text-mstPurple">${escapeHTML(s.code)}</span>
              <span class="font-semibold text-gray-700 ml-1.5">${escapeHTML(s.name)}</span>
              <span class="text-[10px] text-gray-400 ml-1">(${Number(s.credit).toFixed(1)} นก.)</span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="px-2 py-0.5 rounded-lg border font-mono text-[11px] font-black ${getGradeBadgeClass(s.grade)}">${typeof s.grade === 'number' ? s.grade.toFixed(1) : escapeHTML(s.grade)}</span>
              <button type="button" data-gr-action="remove-preview" data-term-idx="${tIdx}" data-subj-idx="${sIdx}" class="text-gray-400 hover:text-red-500 p-1 cursor-pointer">
                <i class="fa-solid fa-xmark"></i>
              </button>
            </div>
          </div>
        `
        )
        .join('');

      return `${termHeaderHtml}${rowsHtml}`;
    })
    .join('');
}

function handleAnalyzePastedSgs() {
  const raw = document.getElementById('gr_pasteArea')?.value || '';
  if (!raw.trim()) {
    window.Swal?.fire({
      icon: 'info',
      title: 'ยังไม่มีข้อความ',
      text: 'กรุณาคัดลอกตารางผลการเรียนจากเว็บ SGS แล้วนำมาวางในช่องก่อนกดวิเคราะห์',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  hideCropConfirmBox();
  const parsed = parseSgsRawText(raw);
  if (parsed.semester) {
    const semEl = document.getElementById('gr_importSem');
    if (semEl) semEl.value = parsed.semester;
  }
  if (parsed.year) {
    const yrEl = document.getElementById('gr_importYear');
    if (yrEl) yrEl.value = parsed.year;
  }

  parsedImportTerms =
    parsed.subjects.length > 0
      ? [
          {
            semester: parsed.semester,
            year: parsed.year,
            label: parsed.semester && parsed.year ? `${parsed.semester}/${parsed.year}` : '',
            subjects: parsed.subjects
          }
        ]
      : [];
  renderImportPreviewList();

  if (parsedImportTerms.length === 0) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ไม่พบรูปแบบตารางวิชา SGS',
      text: 'ตรวจสอบว่าได้คลุมดำตั้งแต่รหัสวิชา (เช่น ท31101, ค31101) หน่วยกิต และเกรดมาครบ หรือใช้ปุ่ม "สร้างเทอมกรอกเอง" ได้ทันที',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  } else {
    triggerHaptic('medium');
  }
}

async function handlePdfFileImport(e) {
  const file = e.target?.files?.[0];
  if (!file) return;
  const statusEl = document.getElementById('gr_pdfStatusText');
  hideCropConfirmBox();

  if (statusEl) {
    statusEl.classList.remove('hidden');
    statusEl.textContent = 'กำลังอ่านไฟล์บนเครื่องของคุณ...';
  }

  try {
    const isImageFile =
      /^image\/(jpeg|jpg|png|webp)$/i.test(file.type || '') ||
      /\.(jpe?g|png|webp)$/i.test(file.name || '');

    if (isImageFile) {
      const canvas = await loadImageFileToCanvas(file);
      parsedImportTerms = [];
      renderImportPreviewList();
      showCropConfirmPreview(canvas, file.name, 28);
      if (statusEl) {
        statusEl.textContent = 'ตัดส่วนหัวข้อมูลส่วนบุคคลออกแล้ว ตรวจสอบภาพด้านล่างแล้วกดยืนยันเพื่อให้ AI แกะตาราง';
      }
      return;
    }

    const parsed = await parseLocalSgsPdfFile(file);

    if (parsed.mode === 'scanned_pdf' && parsed.canvas) {
      parsedImportTerms = [];
      renderImportPreviewList();
      showCropConfirmPreview(parsed.canvas, file.name, 28);
      if (statusEl) {
        statusEl.textContent =
          'ตรวจพบไฟล์ PDF ภาพสแกน (ปพ.1) — ระบบตัดส่วนหัวข้อมูลส่วนบุคคลออกให้แล้ว ตรวจสอบภาพด้านล่างแล้วกดยืนยันเพื่อแกะเกรดทุกเทอม';
      }
      return;
    }

    if (parsed.mode === 'empty_pp1_template') {
      parsedImportTerms = [];
      renderImportPreviewList();
      if (statusEl) {
        statusEl.textContent =
          'ไฟล์ ปพ.1 นี้ไม่มีรายการเกรดในตาราง (ระบบ SGS อาจลบข้อมูลศิษย์เก่าออกแล้ว) แนะนำแนบใบ ปพ.1 ฉบับสแกน/รูปถ่าย หรือไฟล์ ปพ.6 แทน';
      }
      return;
    }

    const terms = parsed.terms || [];
    if (terms.length === 1) {
      if (terms[0].semester) {
        const semEl = document.getElementById('gr_importSem');
        if (semEl) semEl.value = terms[0].semester;
      }
      if (terms[0].year) {
        const yrEl = document.getElementById('gr_importYear');
        if (yrEl) yrEl.value = terms[0].year;
      }
    }

    parsedImportTerms = terms;
    renderImportPreviewList();

    const totalSubj = parsedImportTerms.reduce((acc, t) => acc + t.subjects.length, 0);
    if (statusEl) {
      statusEl.textContent =
        totalSubj > 0
          ? `อ่านไฟล์สำเร็จ พบ ${parsedImportTerms.length} ภาคเรียน (${totalSubj} รายวิชา) ตรวจสอบด้านล่างแล้วกดบันทึก`
          : 'ไม่พบข้อความตารางวิชาในไฟล์นี้ กรุณาลองใช้ภาพถ่ายใบเกรดหรือวิธีคัดลอก-วางจากเว็บ SGS';
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = `อ่านไฟล์ไม่สำเร็จ: ${err.message}`;
  } finally {
    e.target.value = '';
  }
}

function saveImportedTermToLocal(allowEmpty = false) {
  if (allowEmpty) {
    const sem = String(document.getElementById('gr_importSem')?.value || '1').trim();
    const year = String(document.getElementById('gr_importYear')?.value || '').replace(/\D/g, '').trim();
    if (!/^25\d{2}$/.test(year)) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'ระบุปีการศึกษาไม่ถูกต้อง',
        text: 'กรุณากรอกปีการศึกษา พ.ศ. 4 หลัก (เช่น 2568 หรือ 2569)',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }
    const label = `${sem}/${year}`;
    let existing = gradesState.terms.find((t) => t.label === label);
    if (!existing) {
      existing = { id: `term_${Date.now()}`, semester: sem, year, label, subjects: [] };
      gradesState.terms.push(existing);
      saveGradesToLocal();
    }
    openTermDetailScreen(existing.id);
    return;
  }

  const validTerms = parsedImportTerms.filter((t) => t.subjects && t.subjects.length > 0);
  if (validTerms.length === 0) {
    window.Swal?.fire({
      icon: 'info',
      title: 'ยังไม่มีรายวิชาที่วิเคราะห์ได้',
      text: 'แนบไฟล์ใบ ปพ.1 / ปพ.6 หรือวางตาราง SGS แล้วกดวิเคราะห์ก่อนบันทึก',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const fallbackSem = String(document.getElementById('gr_importSem')?.value || '1').trim();
  const fallbackYear = String(document.getElementById('gr_importYear')?.value || '').replace(/\D/g, '').trim();
  if (validTerms.length === 1 && !/^25\d{2}$/.test(fallbackYear)) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ระบุปีการศึกษาไม่ถูกต้อง',
      text: 'กรุณากรอกปีการศึกษา พ.ศ. 4 หลัก (เช่น 2568 หรือ 2569)',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const savedLabels = [];
  validTerms.forEach((termItem, idx) => {
    const sem = validTerms.length === 1 ? fallbackSem : (termItem.semester || '1');
    const year = validTerms.length === 1 ? fallbackYear : (termItem.year || fallbackYear || '2568');
    const label = `${sem}/${year}`;
    const existing = gradesState.terms.find((t) => t.label === label);
    if (existing) {
      existing.subjects = [...termItem.subjects];
    } else {
      gradesState.terms.push({
        id: `term_${Date.now()}_${idx}`,
        semester: sem,
        year,
        label,
        subjects: [...termItem.subjects]
      });
    }
    savedLabels.push(label);
  });

  saveGradesToLocal();
  parsedImportTerms = [];
  const pasteEl = document.getElementById('gr_pasteArea');
  if (pasteEl) pasteEl.value = '';
  renderImportPreviewList();
  triggerHaptic('medium');
  switchGradesTab('dashboard');

  window.Swal?.fire({
    icon: 'success',
    title:
      savedLabels.length > 1
        ? `บันทึกครบ ${savedLabels.length} ภาคเรียนแล้ว`
        : `บันทึกภาคเรียน ${savedLabels[0]} แล้ว`,
    text: 'ข้อมูลจัดเก็บไว้เฉพาะในอุปกรณ์ของคุณและอัปเดตกราฟ GPAX เรียบร้อย',
    timer: 2000,
    showConfirmButton: false,
    customClass: { popup: 'swal-glass' }
  });
}

// =========================================================================
// 6. เครื่องมือจำลอง GPAX และตรวจเกณฑ์ TCAS
// =========================================================================
function prefillSimulatorFromState() {
  const stats = computeOverallStats();
  const curGpaxEl = document.getElementById('gr_simCurrentGpax');
  const curCredEl = document.getElementById('gr_simCurrentCredits');
  if (stats.totalCredits > 0) {
    if (curGpaxEl) curGpaxEl.value = stats.gpax.toFixed(2);
    if (curCredEl) curCredEl.value = stats.totalCredits.toFixed(1);
  }
}

function calculateSimulatorResults() {
  const { currentLang } = getAppState();
  const isEn = currentLang === 'en';

  const curGpax = Math.max(0, Math.min(4, Number.parseFloat(document.getElementById('gr_simCurrentGpax')?.value) || 0));
  const curCredits = Math.max(0, Number.parseFloat(document.getElementById('gr_simCurrentCredits')?.value) || 0);
  const nextCredits = Math.max(0.5, Number.parseFloat(document.getElementById('gr_simNextCredits')?.value) || 15);
  const targetGpax = Math.max(0, Math.min(4, Number.parseFloat(document.getElementById('gr_simTargetGpax')?.value) || 3.5));
  const expectGpa = Math.max(0, Math.min(4, Number.parseFloat(document.getElementById('gr_simExpectGpa')?.value) || 3.5));

  const totalFutureCredits = curCredits + nextCredits;
  const requiredGpa = (targetGpax * totalFutureCredits - curGpax * curCredits) / nextCredits;
  const maxPossibleGpax = (curGpax * curCredits + 4.0 * nextCredits) / totalFutureCredits;

  const reqValEl = document.getElementById('gr_simRequiredGpaVal');
  const reqMsgEl = document.getElementById('gr_simRequiredGpaMsg');
  if (reqValEl && reqMsgEl) {
    if (requiredGpa <= 0) {
      reqValEl.textContent = '0.00';
      reqValEl.className = 'text-2xl font-black font-mono text-emerald-600';
      reqMsgEl.textContent = isEn
        ? 'Target already secured even with minimum pass!'
        : 'เกรดสะสมปัจจุบันสูงเกินเป้าแล้ว เพียงรักษามาตรฐานไว้ก็ผ่านเกณฑ์';
    } else if (requiredGpa <= 4.0) {
      reqValEl.textContent = requiredGpa.toFixed(2);
      reqValEl.className =
        requiredGpa >= 3.75
          ? 'text-2xl font-black font-mono text-mstPurple'
          : 'text-2xl font-black font-mono text-mstPurple';
      reqMsgEl.textContent = isEn
        ? `Achievable! Need at least ${requiredGpa.toFixed(2)} across the next ${nextCredits.toFixed(1)} credits`
        : `ทำได้จริง! ต้องทำเกรดเฉลี่ยไม่ต่ำกว่า ${requiredGpa.toFixed(2)} ในอีก ${nextCredits.toFixed(1)} หน่วยกิต`;
    } else {
      reqValEl.textContent = `${requiredGpa.toFixed(2)} (>4.00)`;
      reqValEl.className = 'text-xl font-black font-mono text-red-500';
      reqMsgEl.textContent = isEn
        ? `Exceeds 4.00 cap. Max possible GPAX is ${maxPossibleGpax.toFixed(2)}`
        : `เกินเพดาน 4.00 • หากได้ 4.00 ทุกวิชา GPAX สูงสุดที่เป็นไปได้คือ ${maxPossibleGpax.toFixed(2)}`;
    }
  }

  const projectedGpax = (curGpax * curCredits + expectGpa * nextCredits) / totalFutureCredits;
  const delta = projectedGpax - curGpax;
  safeSetText(document.getElementById('gr_simProjectedGpaxVal'), projectedGpax.toFixed(2));
  const deltaEl = document.getElementById('gr_simProjectedDelta');
  if (deltaEl) {
    const sign = delta >= 0 ? '+' : '';
    deltaEl.textContent = `${sign}${delta.toFixed(2)}`;
    deltaEl.className =
      delta >= 0
        ? 'text-xs font-black px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200'
        : 'text-xs font-black px-2.5 py-0.5 rounded-full bg-red-50 text-red-600 border border-red-200';
  }

  const stats = computeOverallStats();
  const checkBox = document.getElementById('gr_tcasCheckGrid');
  if (checkBox) {
    const checkItems = [
      {
        label: isEn ? 'Overall GPAX' : 'GPAX รวม',
        val: stats.totalCredits > 0 ? stats.gpax : curGpax,
        hasData: stats.totalCredits > 0 || curCredits > 0
      },
      {
        label: isEn ? 'Mathematics' : 'กลุ่มคณิตศาสตร์',
        val: stats.groupMap.MA?.gpa || 0,
        hasData: Boolean(stats.groupMap.MA)
      },
      {
        label: isEn ? 'Science & Tech' : 'กลุ่มวิทย์-เทคโนฯ',
        val: stats.groupMap.SC?.gpa || 0,
        hasData: Boolean(stats.groupMap.SC)
      },
      {
        label: isEn ? 'Foreign Lang' : 'กลุ่มภาษาต่างประเทศ',
        val: stats.groupMap.FL?.gpa || 0,
        hasData: Boolean(stats.groupMap.FL)
      }
    ];

    checkBox.innerHTML = checkItems
      .map((item) => {
        if (!item.hasData) {
          return `
            <div class="rounded-2xl bg-slate-50 border border-gray-100 p-3 flex items-center justify-between">
              <span class="text-[11px] font-bold text-gray-500">${escapeHTML(item.label)}</span>
              <span class="text-[11px] font-bold text-gray-400">รอข้อมูล</span>
            </div>
          `;
        }
        const pass = item.val >= simThreshold;
        return `
          <div class="rounded-2xl p-3 border flex items-center justify-between ${pass ? 'bg-emerald-50/70 border-emerald-200' : 'bg-amber-50/70 border-amber-200'}">
            <div>
              <p class="text-[10px] font-bold text-gray-500">${escapeHTML(item.label)}</p>
              <p class="font-mono text-sm font-black ${pass ? 'text-emerald-700' : 'text-amber-800'}">${item.val.toFixed(2)}</p>
            </div>
            <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${pass ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}">
              <i class="fa-solid ${pass ? 'fa-check' : 'fa-arrow-trend-up'}"></i>
            </span>
          </div>
        `;
      })
      .join('');
  }
}

// =========================================================================
// 7. MOUNT NATIVE GRADES VIEW
// =========================================================================
export function mountNativeGrades() {
  const root = document.getElementById('view-grades');
  if (!root) return;

  const currentYearBE = String(new Date().getFullYear() + 543);

  root.innerHTML = `
    <!-- แถบสลับโหมด 3 ปุ่มด้านบน -->
    <div id="gr_topTabBar" class="grid grid-cols-3 gap-1.5 bg-white p-1.5 rounded-2xl border border-purple-100 shadow-2xs">
      <button type="button" data-gr-tab="dashboard" id="gr_tabBtn_dashboard" class="py-2 px-2 rounded-xl text-[11px] font-black bg-mstPurple text-white shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer">
        <i class="fa-solid fa-chart-line"></i> <span>ภาพรวม</span>
      </button>
      <button type="button" data-gr-tab="import" id="gr_tabBtn_import" class="py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer">
        <i class="fa-solid fa-file-import"></i> <span>นำเข้า SGS</span>
      </button>
      <button type="button" data-gr-tab="simulator" id="gr_tabBtn_simulator" class="py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer">
        <i class="fa-solid fa-calculator"></i> <span>จำลอง TCAS</span>
      </button>
    </div>

    <!-- SUB-SCREEN 1: DASHBOARD วิเคราะห์ผลการเรียน -->
    <div id="gr_dashboardScreen" class="flex flex-col space-y-3">
      <div class="bg-white/90 backdrop-blur-xl rounded-[26px] p-5 border border-purple-100 shadow-[0_10px_28px_rgba(76,29,149,0.07)] space-y-3.5">
        <div class="flex items-start justify-between gap-2">
          <div>
            <p class="text-[10px] font-black text-mstPurple uppercase tracking-widest flex items-center gap-1.5">
              <i class="fa-solid fa-graduation-cap text-mstYellow"></i> ACADEMIC ANALYTICS
            </p>
            <div class="flex items-baseline gap-2.5 mt-1">
              <span id="gr_heroGpaxValue" class="text-4xl font-black font-mono text-mstDark tracking-tight">-.--</span>
              <span class="text-xs font-extrabold text-gray-400">GPAX</span>
            </div>
          </div>
          <span id="gr_heroRankBadge" class="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-slate-100 text-slate-600 border border-slate-200">ยังไม่มีข้อมูลเกรด</span>
        </div>

        <div class="flex items-center gap-2 text-[11px] font-bold text-gray-500">
          <span class="bg-purple-50/80 text-mstPurple px-2.5 py-1 rounded-xl border border-purple-100">
            <i class="fa-solid fa-layer-group mr-1"></i><span id="gr_heroTermsValue">0 ภาคเรียน</span>
          </span>
          <span class="bg-amber-50/80 text-amber-800 px-2.5 py-1 rounded-xl border border-amber-100">
            <i class="fa-solid fa-book-open mr-1"></i><span id="gr_heroCreditsValue">0.0 หน่วยกิต</span>
          </span>
        </div>

        <div class="grid grid-cols-2 gap-2 pt-0.5">
          <a href="${SGS_OFFICIAL_URL}" target="_blank" rel="noopener noreferrer"
            class="py-2.5 px-3 rounded-xl bg-mstPurple hover:bg-purple-900 text-white text-[11px] font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition">
            <i class="fa-solid fa-arrow-up-right-from-square text-mstYellow"></i> เปิดเว็บ SGS นักเรียน
          </a>
          <button type="button" id="gr_btnQuickImport"
            class="py-2.5 px-3 rounded-xl bg-purple-50 hover:bg-purple-100 text-mstPurple border border-purple-200 text-[11px] font-extrabold flex items-center justify-center gap-1.5 active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-plus"></i> นำเข้า / เพิ่มเกรด
          </button>
        </div>
      </div>

      <div id="gr_issueAlertBox" class="hidden bg-red-50/90 border border-red-200 rounded-2xl p-3 flex items-center gap-2.5 text-red-700">
        <i class="fa-solid fa-triangle-exclamation text-sm shrink-0"></i>
        <p id="gr_issueAlertText" class="text-[11px] font-bold leading-snug"></p>
      </div>

      <div id="gr_emptyDashboardBox" class="bg-white/90 rounded-[24px] p-6 text-center border border-purple-100 shadow-2xs space-y-3.5">
        <div class="w-14 h-14 mx-auto rounded-2xl bg-purple-50 text-mstPurple flex items-center justify-center text-2xl border border-purple-100">
          <i class="fa-solid fa-chart-simple"></i>
        </div>
        <div class="space-y-1">
          <h3 class="text-sm font-black text-mstDark">เริ่มต้นวิเคราะห์เกรดของคุณ</h3>
          <p class="text-xs text-gray-500 font-medium leading-relaxed">
            เปิดดูเกรดบนเว็บ <b>SGS สพฐ.</b> แล้วคัดลอกตารางมาวาง หรือแนบไฟล์ PDF เพื่อสร้างกราฟพัฒนาการและคำนวณเป้า TCAS อัตโนมัติ
          </p>
        </div>
        <div class="bg-emerald-50/80 border border-emerald-100 rounded-2xl p-3 text-left flex items-start gap-2.5">
          <i class="fa-solid fa-shield-halved text-emerald-600 mt-0.5 shrink-0"></i>
          <p class="text-[11px] font-semibold text-emerald-800 leading-relaxed">
            <b>ปลอดภัย 100% (PDPA):</b> ไม่ต้องกรอกเลขบัตรประชาชน 13 หลักในแอปนี้ ข้อมูลเกรดทั้งหมดคำนวณและจัดเก็บไว้เฉพาะในอุปกรณ์ของคุณเท่านั้น
          </p>
        </div>
        <button type="button" id="gr_btnEmptyGoImport" class="w-full py-3 rounded-2xl bg-mstPurple text-white text-xs font-black shadow-sm active:scale-95 transition cursor-pointer">
          <i class="fa-solid fa-file-import text-mstYellow mr-1.5"></i> เริ่มนำเข้าเกรดจาก SGS
        </button>
      </div>

      <div id="gr_analyticsContentBox" class="hidden space-y-3">
        <div class="bg-white rounded-[22px] p-4 border border-purple-100 shadow-2xs space-y-2">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-black text-mstDark flex items-center gap-1.5">
              <i class="fa-solid fa-wave-square text-mstPurple"></i> แนวโน้มเกรดเฉลี่ยรายเทอม
            </h3>
            <span class="text-[10px] font-bold text-gray-400">เต็ม 4.00</span>
          </div>
          <div id="gr_trendChartContainer" class="w-full pt-1"></div>
        </div>

        <div class="bg-white rounded-[22px] p-4 border border-purple-100 shadow-2xs space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-black text-mstDark flex items-center gap-1.5">
              <i class="fa-solid fa-layer-group text-mstPurple"></i> เกรดเฉลี่ยแยกกลุ่มสาระฯ
            </h3>
            <span class="text-[10px] font-bold text-gray-400">สำหรับเช็กเกณฑ์ TCAS</span>
          </div>
          <div id="gr_subjectGroupsBox" class="space-y-2.5"></div>
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between px-1">
            <h3 class="text-xs font-black text-mstDark">ผลการเรียนรายภาคเรียน</h3>
            <button type="button" id="gr_btnClearAllData" class="text-[11px] font-bold text-red-500 hover:underline cursor-pointer">
              <i class="fa-solid fa-trash-can mr-1"></i>ล้างข้อมูลในเครื่อง
            </button>
          </div>
          <div id="gr_termsListContainer" class="space-y-2"></div>
        </div>
      </div>
    </div>

    <!-- SUB-SCREEN 2: นำเข้าข้อมูลจาก SGS -->
    <div id="gr_importScreen" class="hidden flex-col space-y-3">
      <div class="bg-white rounded-[24px] p-4 border border-purple-100 shadow-2xs space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-black text-mstDark">นำเข้าผลการเรียนจาก SGS</h3>
            <p class="text-[11px] font-medium text-gray-500">เลือกคัดลอกตารางมาวาง หรือแนบไฟล์ PDF บนเครื่อง</p>
          </div>
          <a href="${SGS_OFFICIAL_URL}" target="_blank" rel="noopener noreferrer"
            class="px-3 py-1.5 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 text-[10.5px] font-black shrink-0">
            <i class="fa-solid fa-external-link-alt mr-1"></i>เปิด SGS
          </a>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1">ภาคเรียนที่</label>
            <select id="gr_importSem" class="glass-input py-2 px-3 text-xs font-bold">
              <option value="1">ภาคเรียนที่ 1</option>
              <option value="2">ภาคเรียนที่ 2</option>
            </select>
          </div>
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1">ปีการศึกษา (พ.ศ.)</label>
            <input id="gr_importYear" type="text" inputmode="numeric" maxlength="4" value="${currentYearBE}"
              class="glass-input py-2 px-3 text-xs font-mono font-bold" placeholder="เช่น 2568">
          </div>
        </div>

        <div class="space-y-2 pt-1">
          <label class="block text-[11px] font-extrabold text-mstPurple">
            <i class="fa-solid fa-paste mr-1"></i> วิธีที่ 1: วางข้อความที่คัดลอกจากตารางเว็บ SGS
          </label>
          <textarea id="gr_pasteArea" rows="5"
            class="glass-input w-full p-3 text-xs font-mono leading-relaxed"
            placeholder="ตัวอย่าง:&#10;ท31101 ภาษาไทย 1 1.0 85 4&#10;ค31101 คณิตศาสตร์ 1 1.0 78 3.5&#10;(คลุมดำตารางในเว็บ SGS แล้ววางลงช่องนี้ได้เลย)"></textarea>
          <button type="button" id="gr_btnAnalyzePaste"
            class="w-full py-2.5 rounded-xl bg-mstPurple text-white text-xs font-black shadow-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-wand-magic-sparkles text-mstYellow mr-1.5"></i> วิเคราะห์ตารางอัตโนมัติ
          </button>
        </div>

        <div class="relative flex items-center py-1">
          <div class="flex-1 border-t border-gray-100"></div>
          <span class="px-2.5 text-[10px] font-bold text-gray-400">หรือ</span>
          <div class="flex-1 border-t border-gray-100"></div>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <label class="py-2.5 px-3 rounded-xl bg-purple-50 hover:bg-purple-100 border border-purple-200 text-mstPurple text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition">
            <i class="fa-solid fa-file-arrow-up"></i> แนบ ปพ.1 / ปพ.6 / รูป
            <input type="file" id="gr_pdfFileInput" accept="application/pdf,image/jpeg,image/png,image/webp" class="hidden">
          </label>
          <button type="button" id="gr_btnCreateEmptyTerm"
            class="py-2.5 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-gray-200 text-gray-700 text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition">
            <i class="fa-solid fa-pen-to-square"></i> สร้างเทอมกรอกเอง
          </button>
        </div>
        <p id="gr_pdfStatusText" class="hidden text-[11px] font-bold text-mstPurple text-center leading-relaxed"></p>
      </div>

      <!-- กล่องยืนยันภาพครอปก่อนส่งให้ AI แกะตาราง (ตัดหัวกระดาษที่มีข้อมูลส่วนบุคคลออกแล้ว 100%) -->
      <div id="gr_cropConfirmBox" class="hidden bg-white rounded-[24px] p-4 border border-purple-200 shadow-2xs space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h4 class="text-xs font-black text-mstDark flex items-center gap-1.5">
            <i class="fa-solid fa-shield-halved text-emerald-600"></i> ตรวจภาพก่อนส่งแกะตาราง
          </h4>
          <button type="button" id="gr_btnCancelCropScan" class="text-[11px] font-bold text-gray-400 hover:text-gray-700 cursor-pointer">
            <i class="fa-solid fa-xmark mr-0.5"></i>ยกเลิก
          </button>
        </div>
        <p class="text-[11px] text-gray-500 font-medium leading-relaxed">
          ระบบตัดส่วนหัวกระดาษ (ชื่อ-สกุล / เลขประจำตัว) ออกบนเครื่องของคุณแล้ว เพื่อให้เหลือเฉพาะตารางเกรดก่อนส่งให้ AI อ่าน
        </p>
        <div class="flex items-center justify-between gap-1.5 flex-wrap">
          <span class="text-[10px] font-bold text-gray-500">ระยะตัดด้านบน:</span>
          <div id="gr_cropPctPills" class="flex items-center gap-1">
            <button type="button" data-crop-pct="28" class="px-2.5 py-1 rounded-lg text-[10px] font-black border bg-mstPurple text-white border-mstPurple cursor-pointer">28% (ปพ.1)</button>
            <button type="button" data-crop-pct="22" class="px-2.5 py-1 rounded-lg text-[10px] font-bold border bg-white text-gray-600 border-gray-200 cursor-pointer">22%</button>
            <button type="button" data-crop-pct="34" class="px-2.5 py-1 rounded-lg text-[10px] font-bold border bg-white text-gray-600 border-gray-200 cursor-pointer">34%</button>
            <button type="button" data-crop-pct="0" class="px-2.5 py-1 rounded-lg text-[10px] font-bold border bg-white text-gray-600 border-gray-200 cursor-pointer">0% (ครอปแล้ว)</button>
          </div>
        </div>
        <div class="rounded-2xl overflow-hidden border border-purple-100 bg-slate-50 max-h-64 overflow-y-auto">
          <img id="gr_cropPreviewImg" src="" alt="Cropped Grade Table" class="w-full h-auto block">
        </div>
        <button type="button" id="gr_btnConfirmAiScan"
          class="w-full py-3 rounded-2xl bg-mstPurple hover:bg-purple-900 text-white text-xs font-black shadow-sm active:scale-95 transition cursor-pointer">
          <i class="fa-solid fa-wand-magic-sparkles text-mstYellow mr-1.5"></i> ยืนยันส่งเฉพาะตารางให้ AI แกะเกรด
        </button>
      </div>

      <div id="gr_importPreviewBox" class="hidden bg-white rounded-[24px] p-4 border border-emerald-200 shadow-2xs space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h4 class="text-xs font-black text-emerald-700 flex items-center gap-1.5">
            <i class="fa-solid fa-circle-check"></i> ตรวจสอบรายวิชาก่อนบันทึก
          </h4>
          <span id="gr_importPreviewStats" class="text-[10.5px] font-black text-mstPurple bg-purple-50 px-2.5 py-0.5 rounded-full"></span>
        </div>
        <div id="gr_importPreviewList" class="space-y-1.5 max-h-64 overflow-y-auto pr-0.5"></div>
        <button type="button" id="gr_btnSaveImportedTerm"
          class="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-sm active:scale-95 transition cursor-pointer">
          <i class="fa-solid fa-floppy-disk mr-1.5"></i> บันทึกภาคเรียนนี้ลงเครื่อง
        </button>
      </div>

      <div class="bg-white/80 border border-emerald-100 rounded-2xl p-3 flex items-center gap-2.5 text-[11px] text-gray-600 font-semibold">
        <i class="fa-solid fa-lock text-emerald-600 shrink-0"></i>
        <span>ไฟล์และข้อมูลทั้งหมดประมวลผลภายในเครื่องของคุณ 100% ไม่มีการอัปโหลดขึ้นเซิร์ฟเวอร์</span>
      </div>
    </div>

    <!-- SUB-SCREEN 3: จำลอง GPAX & ตรวจเกณฑ์ TCAS -->
    <div id="gr_simulatorScreen" class="hidden flex-col space-y-3">
      <div class="bg-white rounded-[24px] p-4 border border-purple-100 shadow-2xs space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-black text-mstDark flex items-center gap-1.5">
            <i class="fa-solid fa-sliders text-mstPurple"></i> ข้อมูลตั้งต้นและหน่วยกิตเทอมถัดไป
          </h3>
          <button type="button" id="gr_btnSyncSimFromLocal" class="text-[10.5px] font-extrabold text-mstPurple hover:underline cursor-pointer">
            <i class="fa-solid fa-rotate mr-1"></i>ดึงจากเกรดที่บันทึก
          </button>
        </div>

        <div class="grid grid-cols-3 gap-2">
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1">GPAX ปัจจุบัน</label>
            <input id="gr_simCurrentGpax" type="number" inputmode="decimal" step="0.01" min="0" max="4" value="3.25"
              class="glass-input py-2 px-2.5 text-xs font-mono font-black text-center">
          </div>
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1">นก. สะสมเดิม</label>
            <input id="gr_simCurrentCredits" type="number" inputmode="decimal" step="0.5" min="0" max="200" value="45"
              class="glass-input py-2 px-2.5 text-xs font-mono font-black text-center">
          </div>
          <div>
            <label class="block text-[10px] font-bold text-gray-500 mb-1">นก. ที่เหลือ</label>
            <input id="gr_simNextCredits" type="number" inputmode="decimal" step="0.5" min="0.5" max="120" value="15"
              class="glass-input py-2 px-2.5 text-xs font-mono font-black text-center">
          </div>
        </div>
      </div>

      <div class="bg-white rounded-[24px] p-4 border border-purple-100 shadow-2xs space-y-3">
        <div class="flex items-center justify-between gap-2">
          <label class="text-xs font-black text-mstDark">
            <i class="fa-solid fa-bullseye text-amber-500 mr-1"></i> เป้าหมาย GPAX ที่ต้องการ
          </label>
          <input id="gr_simTargetGpax" type="number" inputmode="decimal" step="0.05" min="0" max="4" value="3.50"
            class="glass-input w-24 py-1.5 px-2.5 text-xs font-mono font-black text-center text-mstPurple">
        </div>
        <div class="bg-purple-50/70 border border-purple-100 rounded-2xl p-3.5 text-center space-y-1">
          <p class="text-[10px] font-extrabold text-gray-500 uppercase">เกรดเฉลี่ยขั้นต่ำที่ต้องทำได้</p>
          <p id="gr_simRequiredGpaVal" class="text-2xl font-black font-mono text-mstPurple">0.00</p>
          <p id="gr_simRequiredGpaMsg" class="text-[11px] font-semibold text-gray-600"></p>
        </div>
      </div>

      <div class="bg-white rounded-[24px] p-4 border border-purple-100 shadow-2xs space-y-3">
        <div class="flex items-center justify-between gap-2">
          <label class="text-xs font-black text-mstDark">
            <i class="fa-solid fa-flask text-mstPurple mr-1"></i> หากเทอมหน้าทำเกรดได้
          </label>
          <input id="gr_simExpectGpa" type="number" inputmode="decimal" step="0.05" min="0" max="4" value="3.75"
            class="glass-input w-24 py-1.5 px-2.5 text-xs font-mono font-black text-center text-emerald-700">
        </div>
        <div class="bg-slate-50 border border-gray-100 rounded-2xl p-3.5 flex items-center justify-between">
          <div>
            <p class="text-[10px] font-bold text-gray-500">GPAX ใหม่ที่คาดว่าจะได้</p>
            <p id="gr_simProjectedGpaxVal" class="text-2xl font-black font-mono text-mstDark">0.00</p>
          </div>
          <span id="gr_simProjectedDelta" class="text-xs font-black px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">+0.00</span>
        </div>
      </div>

      <div class="bg-white rounded-[24px] p-4 border border-purple-100 shadow-2xs space-y-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <h4 class="text-xs font-black text-mstDark">
            <i class="fa-solid fa-list-check text-mstPurple mr-1"></i> เช็กเกณฑ์ขั้นต่ำ TCAS
          </h4>
          <div id="gr_thresholdPills" class="flex items-center gap-1">
            ${[2.5, 2.75, 3.0, 3.25, 3.5]
              .map(
                (v) => `
              <button type="button" data-gr-threshold="${v}" class="px-2 py-1 rounded-lg text-[10px] font-mono font-black border transition cursor-pointer ${
                v === 3.0
                  ? 'bg-mstPurple text-white border-mstPurple'
                  : 'bg-white text-gray-600 border-gray-200 hover:bg-purple-50'
              }">${v.toFixed(2)}</button>
            `
              )
              .join('')}
          </div>
        </div>
        <div id="gr_tcasCheckGrid" class="grid grid-cols-2 gap-2"></div>
      </div>
    </div>

    <!-- SUB-SCREEN 4: รายละเอียดและแก้ไขรายวิชาของแต่ละภาคเรียน -->
    <div id="gr_termDetailScreen" class="hidden flex-col space-y-3">
      <div class="flex items-center justify-between gap-2">
        <button type="button" id="gr_btnBackToDashboard" class="px-3.5 py-2 rounded-full bg-white border border-purple-100 text-xs font-extrabold text-mstPurple shadow-2xs cursor-pointer">
          <i class="fa-solid fa-arrow-left mr-1"></i> กลับภาพรวม
        </button>
        <button type="button" id="gr_btnDeleteTerm" class="px-3 py-1.5 rounded-full bg-red-50 border border-red-200 text-[11px] font-extrabold text-red-600 cursor-pointer">
          <i class="fa-solid fa-trash-can mr-1"></i> ลบภาคเรียนนี้
        </button>
      </div>

      <div class="bg-white rounded-[22px] p-4 border border-purple-100 shadow-2xs flex items-center justify-between">
        <div>
          <h3 id="gr_detailTermTitle" class="text-sm font-black text-mstDark">ภาคเรียน -</h3>
          <p id="gr_detailTermMeta" class="text-[11px] font-semibold text-gray-500 mt-0.5">-</p>
        </div>
        <div class="text-right">
          <p class="text-[9.5px] font-extrabold text-gray-400 uppercase">TERM GPA</p>
          <p id="gr_detailTermGpa" class="text-2xl font-black font-mono text-mstPurple leading-none">0.00</p>
        </div>
      </div>

      <div class="bg-white rounded-[22px] p-3.5 border border-gray-100 shadow-2xs space-y-2.5">
        <p class="text-[11px] font-black text-mstPurple"><i class="fa-solid fa-plus-circle mr-1"></i> เพิ่มรายวิชา</p>
        <div class="grid grid-cols-12 gap-2">
          <input id="gr_addSubjCode" type="text" placeholder="รหัส (ค31101)" class="col-span-4 glass-input py-2 px-2.5 text-xs font-mono font-bold uppercase">
          <input id="gr_addSubjName" type="text" placeholder="ชื่อรายวิชา" class="col-span-8 glass-input py-2 px-2.5 text-xs font-semibold">
        </div>
        <div class="grid grid-cols-12 gap-2 items-center">
          <input id="gr_addSubjCredit" type="number" inputmode="decimal" step="0.5" min="0" max="6" value="1.0" placeholder="หน่วยกิต"
            class="col-span-4 glass-input py-2 px-2.5 text-xs font-mono font-bold text-center">
          <div class="col-span-4">
            <select id="gr_addSubjGrade" class="w-full glass-input py-2 px-2 text-xs font-mono font-bold">
              <option value="4">4.0</option>
              <option value="3.5">3.5</option>
              <option value="3">3.0</option>
              <option value="2.5">2.5</option>
              <option value="2">2.0</option>
              <option value="1.5">1.5</option>
              <option value="1">1.0</option>
              <option value="0">0</option>
              <option value="ผ">ผ</option>
              <option value="ร">ร</option>
              <option value="มส">มส</option>
            </select>
          </div>
          <button type="button" id="gr_btnAddSubject" class="col-span-4 py-2.5 rounded-xl bg-mstPurple text-white text-xs font-black active:scale-95 transition cursor-pointer">
            เพิ่มวิชา
          </button>
        </div>
      </div>

      <div id="gr_detailSubjectsList" class="space-y-2"></div>
    </div>
  `;

  document.getElementById('gr_topTabBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-gr-tab]');
    if (btn) switchGradesTab(btn.dataset.grTab);
  });

  document.getElementById('gr_btnQuickImport')?.addEventListener('click', () => switchGradesTab('import'));
  document.getElementById('gr_btnEmptyGoImport')?.addEventListener('click', () => switchGradesTab('import'));
  document.getElementById('gr_btnAnalyzePaste')?.addEventListener('click', handleAnalyzePastedSgs);
  document.getElementById('gr_pdfFileInput')?.addEventListener('change', handlePdfFileImport);
  document.getElementById('gr_btnSaveImportedTerm')?.addEventListener('click', () => saveImportedTermToLocal(false));
  document.getElementById('gr_btnCreateEmptyTerm')?.addEventListener('click', () => saveImportedTermToLocal(true));

  document.getElementById('gr_btnCancelCropScan')?.addEventListener('click', hideCropConfirmBox);
  document.getElementById('gr_btnConfirmAiScan')?.addEventListener('click', handleRunAiTranscriptOcr);
  document.getElementById('gr_cropPctPills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-crop-pct]');
    if (!btn || !pendingScanSource?.canvas) return;
    showCropConfirmPreview(
      pendingScanSource.canvas,
      pendingScanSource.fileName,
      Number(btn.dataset.cropPct)
    );
  });

  document.getElementById('gr_importPreviewList')?.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('button[data-gr-action="remove-preview"]');
    if (!rmBtn) return;
    const tIdx = Number.parseInt(rmBtn.dataset.termIdx, 10);
    const sIdx = Number.parseInt(rmBtn.dataset.subjIdx, 10);
    if (!Number.isNaN(tIdx) && !Number.isNaN(sIdx) && parsedImportTerms[tIdx]) {
      parsedImportTerms[tIdx].subjects.splice(sIdx, 1);
      renderImportPreviewList();
    }
  });

  document.getElementById('gr_termsListContainer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-gr-action="open-term"]');
    if (btn) openTermDetailScreen(btn.dataset.termId);
  });

  document.getElementById('gr_btnBackToDashboard')?.addEventListener('click', () => switchGradesTab('dashboard'));
  document.getElementById('gr_btnAddSubject')?.addEventListener('click', addSubjectToActiveTerm);
  document.getElementById('gr_btnDeleteTerm')?.addEventListener('click', deleteActiveTerm);

  document.getElementById('gr_detailSubjectsList')?.addEventListener('click', (e) => {
    const delBtn = e.target.closest('button[data-gr-action="delete-subject"]');
    if (delBtn) deleteSubjectFromActiveTerm(delBtn.dataset.subjId);
  });

  document.getElementById('gr_btnClearAllData')?.addEventListener('click', async () => {
    const cf = await window.Swal?.fire({
      icon: 'warning',
      title: 'ล้างข้อมูลเกรดทั้งหมดในเครื่อง?',
      text: 'ข้อมูลที่บันทึกไว้ในอุปกรณ์นี้จะถูกลบออกทั้งหมด (ไม่กระทบข้อมูลบนเว็บ SGS)',
      showCancelButton: true,
      confirmButtonColor: '#EF4444',
      cancelButtonColor: '#94A3B8',
      confirmButtonText: 'ยืนยันล้างข้อมูล',
      cancelButtonText: 'ยกเลิก',
      customClass: { popup: 'swal-glass' }
    });
    if (!cf?.isConfirmed) return;
    gradesState = { terms: [] };
    saveGradesToLocal();
    renderGradesDashboard();
  });

  [
    'gr_simCurrentGpax',
    'gr_simCurrentCredits',
    'gr_simNextCredits',
    'gr_simTargetGpax',
    'gr_simExpectGpa'
  ].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', calculateSimulatorResults);
  });

  document.getElementById('gr_btnSyncSimFromLocal')?.addEventListener('click', () => {
    prefillSimulatorFromState();
    calculateSimulatorResults();
    triggerHaptic('light');
  });

  document.getElementById('gr_thresholdPills')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-gr-threshold]');
    if (!btn) return;
    simThreshold = Number.parseFloat(btn.dataset.grThreshold) || 3.0;
    document.querySelectorAll('#gr_thresholdPills button[data-gr-threshold]').forEach((b) => {
      const act = Number.parseFloat(b.dataset.grThreshold) === simThreshold;
      b.className = act
        ? 'px-2 py-1 rounded-lg text-[10px] font-mono font-black border transition cursor-pointer bg-mstPurple text-white border-mstPurple'
        : 'px-2 py-1 rounded-lg text-[10px] font-mono font-black border transition cursor-pointer bg-white text-gray-600 border-gray-200 hover:bg-purple-50';
    });
    calculateSimulatorResults();
  });

  window.addEventListener('mstsc:lang-change', () => {
    const viewEl = document.getElementById('view-grades');
    if (viewEl && !viewEl.classList.contains('hidden')) {
      renderGradesDashboard();
      calculateSimulatorResults();
    }
  });

  registerNativeViewController('grades', () => {
    loadGradesFromLocal();
    switchGradesTab(activeGradeTab || 'dashboard');
  });
}