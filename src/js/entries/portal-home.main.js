/**
 * @file portal-home.main.js
 * @description Entry Point สำหรับหน้าเว็บไซต์หลักสภานักเรียน (/index.html)
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { printSecurityConsoleWarning } from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

let newsDataList = [];
let allBoardMembers = [];
let calendarEventsList = [];
let calViewYear = new Date().getFullYear();
let calViewMonth = new Date().getMonth();
let calSelectedIso = getTodayBangkokIso();
let calActiveFilter = 'all';
let activeSplashPosters = [];
let splashPosterIdx = 0;
let splashPosterInitializedKey = '';

const CAL_MONTHS_TH = Object.freeze([
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
]);
const CAL_MONTHS_SHORT_TH = Object.freeze([
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
]);
const CAL_CATEGORY_META = Object.freeze({
  holiday: {
    label: 'วันหยุด / วันสำคัญ',
    pillBg: 'bg-rose-600 text-white',
    dotBg: 'bg-rose-600',
    barBg: 'bg-rose-600'
  },
  academic: {
    label: 'วิชาการ / สอบ',
    pillBg: 'bg-amber-500 text-white',
    dotBg: 'bg-amber-500',
    barBg: 'bg-amber-500'
  },
  activity: {
    label: 'กิจกรรม',
    pillBg: 'bg-emerald-600 text-white',
    dotBg: 'bg-emerald-600',
    barBg: 'bg-emerald-600'
  }
});

function getTodayBangkokIso() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear());
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function formatIsoToThaiShort(iso, shortYear = true) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return String(iso || '-');
  const yBe = Number(m[1]) + 543;
  const mon = CAL_MONTHS_SHORT_TH[Number(m[2]) - 1] || '';
  const day = Number(m[3]);
  return `${day} ${mon} ${shortYear ? String(yBe).slice(-2) : yBe}`;
}

function formatIsoRangeThai(startIso, endIso) {
  const s = formatIsoToThaiShort(startIso, true);
  if (!endIso || endIso === startIso) return s;
  return `${s} – ${formatIsoToThaiShort(endIso, true)}`;
}

export function extractDriveFileId(url) {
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

export function resolveImageUrl(url, fallback = '/logo.webp') {
  if (!url) return fallback;
  const str = String(url).trim();
  const fileId = extractDriveFileId(str);
  if (fileId) return `/api/media?id=${fileId}`;
  if (/^\.?\/?member\//i.test(str)) {
    return '/' + str.replace(/^\.?\/+/, '');
  }
  if (/^(67|68|69)\//.test(str)) {
    return `/member/${str}`;
  }
  if (/^https?:\/\//i.test(str) || (str.startsWith('/') && !str.startsWith('//'))) {
    return str;
  }
  return fallback;
}

export function sanitizeRichHtml(dirtyHtml) {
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
    if (el && el.tagName === 'IMG' && !el.dataset.triedFallback) {
      el.dataset.triedFallback = 'true';
      el.src = el.dataset.fallback || '/logo.webp';
    }
  },
  true
);

// =========================================================================
// Adaptive Minimal Navbar (โปร่งใสบน Hero -> ขาวคลีน + ปุ่มดำเมื่อเลื่อน)
// =========================================================================
function updateNavbarAppearance() {
  const nav = document.getElementById('navbar');
  const menu = document.getElementById('mobileMenu');
  const brandText = document.getElementById('navBrandText');
  const navLinks = document.getElementById('navLinks');
  const adminBtn = document.getElementById('navAdminBtn');
  const mobileBtn = document.getElementById('mobileMenuBtn');

  if (!nav || !brandText) return;
  const isScrolledOrOpen = window.scrollY > 24 || (menu && !menu.classList.contains('hidden'));

  if (isScrolledOrOpen) {
    nav.className = 'fixed inset-x-0 top-0 z-50 transition-all duration-300 bg-white/90 backdrop-blur-xl border-b border-zinc-200/70 pt-[env(safe-area-inset-top)]';
    brandText.className = 'text-sm font-bold tracking-tight transition-colors text-zinc-900';
    if (navLinks) navLinks.className = 'hidden lg:flex items-center gap-7 text-[13px] font-medium text-zinc-600 transition-colors';
    if (adminBtn) {
      adminBtn.className = 'inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all bg-zinc-900 text-white hover:bg-mstPurple shadow-xs';
      adminBtn.innerHTML = '<i class="fa-solid fa-shield-halved text-[11px] text-mstYellow"></i><span>ผู้ดูแลระบบ</span>';
    }
    if (mobileBtn) mobileBtn.className = 'lg:hidden flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-800 transition-colors';
  } else {
    nav.className = 'fixed inset-x-0 top-0 z-50 transition-all duration-300 bg-transparent pt-[env(safe-area-inset-top)]';
    brandText.className = 'text-sm font-bold tracking-tight transition-colors text-white drop-shadow-sm';
    if (navLinks) navLinks.className = 'hidden lg:flex items-center gap-7 text-[13px] font-medium text-white/90 transition-colors';
    if (adminBtn) {
      adminBtn.className = 'inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all bg-white text-zinc-900 shadow-sm hover:bg-zinc-100';
      adminBtn.innerHTML = '<i class="fa-solid fa-shield-halved text-[11px] text-mstPurple"></i><span>ผู้ดูแลระบบ</span>';
    }
    if (mobileBtn) mobileBtn.className = 'lg:hidden flex h-9 w-9 items-center justify-center rounded-full border border-white/30 bg-black/25 text-white backdrop-blur-md transition-colors';
  }
}

function toggleMobileMenu() {
  const menu = document.getElementById('mobileMenu');
  if (!menu) return;
  menu.classList.toggle('hidden');
  updateNavbarAppearance();
}

// =========================================================================
// News Reader & Image Lightbox
// =========================================================================
function openNewsModal(index) {
  const data = newsDataList[index];
  if (!data) return;

  if (data.externalUrl && /^https?:\/\//i.test(String(data.externalUrl).trim())) {
    window.open(String(data.externalUrl).trim(), '_blank', 'noopener,noreferrer');
    return;
  }

  const modalImg = document.getElementById('modalImg');
  if (modalImg) {
    delete modalImg.dataset.triedFallback;
    modalImg.src = resolveImageUrl(data.image, '/logo.webp');
    modalImg.dataset.fallback = '/logo.webp';
  }

  safeSetText(document.getElementById('modalTitle'), data.title || '');
  const contentEl = document.getElementById('modalContent');
  if (contentEl) {
    contentEl.innerHTML = sanitizeRichHtml(data.content);
  }

  const dObj = new Date(data.date);
  const dateText = !Number.isNaN(dObj.getTime())
    ? dObj.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })
    : escapeHTML(data.date);
  const dateEl = document.getElementById('modalDate');
  if (dateEl) {
    dateEl.innerHTML = `<i class="fa-regular fa-calendar mr-1.5"></i>${dateText}`;
  }

  const catBadge = document.getElementById('modalCat');
  if (catBadge) {
    safeSetText(catBadge, data.category || 'ข่าวสาร');
    catBadge.className = 'absolute top-4 left-4 bg-black/55 backdrop-blur-md text-white text-[11px] font-semibold px-3 py-1 rounded-full';
  }

  document.getElementById('newsModal')?.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeNewsModal() {
  document.getElementById('newsModal')?.classList.remove('active');
  document.body.style.overflow = '';
}

function openImageLightbox(src) {
  const box = document.getElementById('newsImageLightbox');
  const fullImg = document.getElementById('lightboxFullImg');
  if (!box || !fullImg || !src) return;
  fullImg.src = src;
  box.classList.remove('hidden');
  box.classList.add('flex');
}

function closeImageLightbox() {
  const box = document.getElementById('newsImageLightbox');
  if (!box) return;
  box.classList.add('hidden');
  box.classList.remove('flex');
}

// =========================================================================
// Academic Calendar Renderer
// =========================================================================
function getFilteredCalendarEvents() {
  if (calActiveFilter === 'all') return calendarEventsList;
  return calendarEventsList.filter((ev) => ev.category === calActiveFilter);
}

function renderAcademicCalendar() {
  const titleEl = document.getElementById('calMonthTitle');
  const gridEl = document.getElementById('calGridDays');
  const selLabelEl = document.getElementById('calSelectedDateLabel');
  const selListEl = document.getElementById('calSelectedDayList');
  if (!gridEl) return;

  safeSetText(titleEl, `${CAL_MONTHS_TH[calViewMonth]} ${calViewYear + 543}`);

  const todayIso = getTodayBangkokIso();
  const filtered = getFilteredCalendarEvents();
  const firstDow = new Date(calViewYear, calViewMonth, 1).getDay();
  const daysInMonth = new Date(calViewYear, calViewMonth + 1, 0).getDate();

  const cells = [];
  for (let i = 0; i < firstDow; i++) {
    cells.push('<div class="min-h-[64px] sm:min-h-[76px]"></div>');
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const mm = String(calViewMonth + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    const dayIso = `${calViewYear}-${mm}-${dd}`;
    const dayEvents = filtered.filter((ev) => dayIso >= ev.startDate && dayIso <= ev.endDate);
    const isToday = dayIso === todayIso;
    const isSelected = dayIso === calSelectedIso;

    const borderClass = isSelected
      ? 'border-mstPurple bg-purple-50/40'
      : isToday
        ? 'border-zinc-900 bg-zinc-50'
        : 'border-transparent hover:bg-zinc-50 hover:border-zinc-200';

    const pillsHtml = dayEvents
      .slice(0, 2)
      .map((ev) => {
        const meta = CAL_CATEGORY_META[ev.category] || CAL_CATEGORY_META.activity;
        return `<span class="block w-full truncate rounded-full px-1.5 py-0.5 text-[9.5px] sm:text-[10px] font-semibold leading-tight ${meta.pillBg}">${escapeHTML(ev.title)}</span>`;
      })
      .join('');
    const moreHtml =
      dayEvents.length > 2
        ? `<span class="block text-[9px] font-semibold text-zinc-400 text-center">+${dayEvents.length - 2}</span>`
        : '';

    cells.push(`
      <button type="button" data-cal-day="${dayIso}"
        class="min-h-[64px] sm:min-h-[76px] rounded-2xl border p-1.5 flex flex-col items-start gap-1 text-left transition cursor-pointer ${borderClass}">
        <span class="text-xs font-semibold leading-none ${
          isSelected ? 'text-mstPurple font-bold' : isToday ? 'text-zinc-900 font-bold' : 'text-zinc-700'
        }">${day}</span>
        <div class="w-full space-y-0.5 overflow-hidden">${pillsHtml}${moreHtml}</div>
      </button>
    `);
  }
  gridEl.innerHTML = cells.join('');

  const selectedEvents = filtered.filter(
    (ev) => calSelectedIso >= ev.startDate && calSelectedIso <= ev.endDate
  );
  safeSetText(selLabelEl, `กำหนดการวันที่ ${formatIsoToThaiShort(calSelectedIso, false)}`);

  if (selListEl) {
    if (selectedEvents.length === 0) {
      selListEl.innerHTML =
        '<div class="rounded-2xl bg-zinc-50 border border-zinc-100 px-4 py-3 text-xs text-zinc-400 text-center">ไม่มีกำหนดการในวันที่เลือก</div>';
    } else {
      selListEl.innerHTML = selectedEvents
        .map((ev) => {
          const meta = CAL_CATEGORY_META[ev.category] || CAL_CATEGORY_META.activity;
          return `
            <div class="rounded-2xl bg-zinc-50 border border-zinc-200/60 px-4 py-3 flex items-start gap-3">
              <span class="mt-1.5 h-2.5 w-2.5 rounded-full shrink-0 ${meta.dotBg}"></span>
              <div class="min-w-0 flex-1">
                <p class="text-sm font-semibold text-zinc-900 leading-snug">${escapeHTML(ev.title)}</p>
                <p class="text-[11px] text-zinc-500 mt-0.5">${escapeHTML(formatIsoRangeThai(ev.startDate, ev.endDate))} · ${escapeHTML(meta.label)}</p>
                ${ev.note ? `<p class="text-xs text-zinc-500 mt-1">${escapeHTML(ev.note)}</p>` : ''}
              </div>
            </div>`;
        })
        .join('');
    }
  }
}

function renderUpcomingCalendarEvents() {
  const container = document.getElementById('calUpcomingList');
  if (!container) return;

  const todayIso = getTodayBangkokIso();
  const filtered = getFilteredCalendarEvents();
  const upcoming = filtered
    .filter((ev) => ev.endDate >= todayIso)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, 12);

  if (upcoming.length === 0) {
    container.innerHTML =
      '<div class="rounded-2xl border border-dashed border-zinc-200 p-8 text-center text-xs text-zinc-400">ยังไม่มีกำหนดการที่จะมาถึงในขณะนี้</div>';
    return;
  }

  container.innerHTML = upcoming
    .map((ev) => {
      const meta = CAL_CATEGORY_META[ev.category] || CAL_CATEGORY_META.activity;
      return `
        <button type="button" data-upcoming-date="${escapeHTML(ev.startDate)}" class="w-full text-left flex items-stretch gap-3.5 group cursor-pointer rounded-xl p-1.5 -mx-1.5 hover:bg-zinc-50 transition">
          <div class="w-1 rounded-full shrink-0 ${meta.barBg}"></div>
          <div class="min-w-0 flex-1 py-0.5">
            <h4 class="text-sm font-semibold text-zinc-900 leading-snug group-hover:text-mstPurple transition-colors">${escapeHTML(ev.title)}</h4>
            <p class="mt-1.5 text-xs text-zinc-500 flex items-center gap-1.5">
              <i class="fa-regular fa-calendar text-zinc-400 text-[11px]"></i>
              <span>${escapeHTML(formatIsoRangeThai(ev.startDate, ev.endDate))}</span>
            </p>
            <p class="mt-1 text-[11px] text-zinc-400 flex items-center gap-1.5">
              <i class="fa-solid fa-tag text-[10px]"></i>
              <span>${escapeHTML(meta.label)}</span>
            </p>
          </div>
        </button>`;
    })
    .join('');
}

// =========================================================================
// Board Directory Renderer
// =========================================================================
function renderBoard(targetYear) {
  const container = document.getElementById('boardContainer');
  const titleEl = document.getElementById('boardTitle');
  if (!container) return;
  safeSetText(titleEl, 'ทำเนียบคณะกรรมการ');

  let members = allBoardMembers.filter((m) => String(m.year) === String(targetYear));

  if (members.length === 0) {
    container.innerHTML = `<div class="rounded-3xl border border-dashed border-zinc-200 p-12 text-center text-sm text-zinc-400">ไม่พบข้อมูลปีการศึกษา ${escapeHTML(targetYear)}</div>`;
    return;
  }

  members = members.map((m) => {
    const dept = m.department || 'คณะกรรมการทั่วไป';
    const role = m.role || '';
    if (dept.includes('รองประธาน')) {
      const actualDept = role.replace('ฝ่าย', '').trim();
      return { ...m, department: actualDept, role: dept };
    }
    return m;
  });

  const getWeight = (deptName) => {
    if (!deptName) return 99;
    if (deptName.includes('บริหาร') && !deptName.includes('ทั่วไป')) return 1;
    if (deptName.includes('วิชาการ')) return 2;
    if (deptName.includes('งบประมาณ')) return 3;
    if (deptName.includes('กิจการ')) return 4;
    if (deptName.includes('บริหารทั่วไป')) return 5;
    if (deptName.includes('อำนวยการ')) return 6;
    return 99;
  };

  const presidents = members.filter((m) => m.role.includes('ประธาน') && !m.role.includes('รอง'));
  const vicePresidents = members.filter((m) => m.role.includes('รองประธาน'));

  vicePresidents.sort((a, b) => {
    const wA = getWeight(a.department);
    const wB = getWeight(b.department);
    if (wA !== wB) return wA - wB;
    return a.name.localeCompare(b.name, 'th');
  });

  let presHtml = '';
  let vicePresHtml = '';

  presidents.forEach((m) => {
    const defaultImg = `https://ui-avatars.com/api/?name=${encodeURIComponent(m.name)}&background=18181B&color=fff&size=150`;
    const imgSrc = escapeHTML(resolveImageUrl(m.image, defaultImg));
    presHtml += `
      <div class="rounded-[28px] border border-zinc-200/90 bg-white p-8 sm:p-10 w-full max-w-md text-center group mx-auto mb-10 shadow-[0_2px_16px_rgba(0,0,0,0.03)]">
        <div class="w-28 h-28 sm:w-32 sm:h-32 mx-auto mb-5 rounded-full overflow-hidden border border-zinc-200 bg-zinc-50">
          <img src="${imgSrc}" data-fallback="${defaultImg}" alt="${escapeHTML(m.name)}" class="w-full h-full object-cover group-hover:scale-105 transition duration-500">
        </div>
        <span class="inline-flex items-center rounded-full bg-zinc-900 px-3.5 py-1 text-[11px] font-semibold text-white mb-2.5">${escapeHTML(m.role)}</span>
        <h4 class="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900">${escapeHTML(m.name)}</h4>
      </div>`;
  });

  if (vicePresidents.length > 0) {
    vicePresHtml = `
      <div class="mb-10">
        <div class="flex items-center gap-3 mb-5">
          <h4 class="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500">รองประธานนักเรียน</h4>
          <div class="h-px flex-1 bg-zinc-200/70"></div>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">`;
    vicePresidents.forEach((m) => {
      const defaultImg = `https://ui-avatars.com/api/?name=${encodeURIComponent(m.name)}&background=4C1D95&color=fff&size=150`;
      const imgSrc = escapeHTML(resolveImageUrl(m.image, defaultImg));
      const displayDept = m.department.includes('ฝ่าย') ? m.department : 'ฝ่าย' + m.department;
      vicePresHtml += `
        <div class="rounded-3xl border border-zinc-200/80 bg-white p-5 text-center group hover:border-zinc-300 transition">
          <img src="${imgSrc}" data-fallback="${defaultImg}" alt="${escapeHTML(m.name)}" class="w-20 h-20 object-cover rounded-full mx-auto mb-3.5 border border-zinc-200 group-hover:scale-105 transition duration-300">
          <h4 class="text-sm font-semibold text-zinc-900 leading-snug">${escapeHTML(m.name)}</h4>
          <p class="text-xs font-medium text-mstPurple mt-1">${escapeHTML(displayDept)}</p>
        </div>`;
    });
    vicePresHtml += '</div></div>';
  }

  let departmentHtml = '';
  const otherMembers = members.filter((m) => !m.role.includes('ประธาน'));
  const grouped = otherMembers.reduce((acc, obj) => {
    const key = obj.department || 'คณะกรรมการทั่วไป';
    if (!acc[key]) acc[key] = [];
    acc[key].push(obj);
    return acc;
  }, {});

  const sortedDepts = Object.keys(grouped).sort((a, b) => getWeight(a) - getWeight(b));
  for (const dept of sortedDepts) {
    const mems = grouped[dept];
    const isExecutiveDept = dept.includes('บริหาร') && !dept.includes('ทั่วไป');

    mems.sort((a, b) => {
      if (isExecutiveDept) {
        const getExecWeight = (role) => {
          if (role.includes('เลขานุการ') && !role.includes('ผู้ช่วย')) return 1;
          if (role.includes('ผู้ช่วยเลขานุการ')) return 2;
          return 3;
        };
        const wA = getExecWeight(a.role);
        const wB = getExecWeight(b.role);
        if (wA !== wB) return wA - wB;
        return a.role.localeCompare(b.role, 'th');
      }
      const wA = a.role.startsWith('หัวหน้า') ? 1 : 2;
      const wB = b.role.startsWith('หัวหน้า') ? 1 : 2;
      if (wA !== wB) return wA - wB;
      return a.role.localeCompare(b.role, 'th');
    });

    let deptHtml = `
      <div class="mb-10">
        <div class="flex items-center gap-3 mb-5">
          <h4 class="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500">${escapeHTML(dept)}</h4>
          <div class="h-px flex-1 bg-zinc-200/70"></div>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">`;
    mems.forEach((m) => {
      const defaultImg = `https://ui-avatars.com/api/?name=${encodeURIComponent(m.name)}&background=4C1D95&color=fff&size=150`;
      const imgSrc = escapeHTML(resolveImageUrl(m.image, defaultImg));
      deptHtml += `
        <div class="rounded-3xl border border-zinc-200/80 bg-white p-5 text-center group hover:border-zinc-300 transition">
          <img src="${imgSrc}" data-fallback="${defaultImg}" alt="${escapeHTML(m.name)}" class="w-20 h-20 object-cover rounded-full mx-auto mb-3.5 border border-zinc-200 group-hover:scale-105 transition duration-300">
          <h4 class="text-sm font-semibold text-zinc-900 leading-snug">${escapeHTML(m.name)}</h4>
          <p class="text-xs text-zinc-500 mt-1">${escapeHTML(m.role)}</p>
        </div>`;
    });
    deptHtml += '</div></div>';
    departmentHtml += deptHtml;
  }

  container.innerHTML = `<div class="flex flex-col justify-center w-full">${presHtml}${vicePresHtml}</div>${departmentHtml}`;
}

// =========================================================================
// Splash Poster Overlay
// =========================================================================
function updateSplashPosterSlide() {
  const track = document.getElementById('splashPosterTrack');
  const dotsEl = document.getElementById('splashPosterDots');
  const linkBtn = document.getElementById('btnSplashPosterLink');
  if (!track || activeSplashPosters.length === 0) return;

  track.style.transform = `translateX(-${splashPosterIdx * 100}%)`;

  if (dotsEl) {
    dotsEl.querySelectorAll('button[data-poster-dot]').forEach((dot, idx) => {
      dot.className =
        idx === splashPosterIdx
          ? 'h-2 w-6 rounded-full bg-mstYellow transition-all cursor-pointer'
          : 'h-2 w-2 rounded-full bg-white/40 hover:bg-white/70 transition-all cursor-pointer';
    });
  }

  const current = activeSplashPosters[splashPosterIdx];
  if (linkBtn) {
    if (current?.linkUrl && /^https?:\/\//i.test(current.linkUrl)) {
      linkBtn.href = current.linkUrl;
      linkBtn.classList.remove('hidden');
      linkBtn.classList.add('inline-flex');
    } else {
      linkBtn.classList.add('hidden');
      linkBtn.classList.remove('inline-flex');
    }
  }
}

function closeSplashPoster() {
  const overlay = document.getElementById('splashPosterOverlay');
  if (!overlay) return;
  overlay.classList.add('opacity-0');
  document.body.style.overflow = '';
  if (splashPosterInitializedKey) {
    sessionStorage.setItem('mstsc_poster_dismissed', splashPosterInitializedKey);
  }
  setTimeout(() => {
    overlay.classList.add('hidden');
    overlay.classList.remove('flex');
  }, 250);
}

function initSplashPosterOverlay(postersList) {
  const activeList = (Array.isArray(postersList) ? postersList : []).filter(
    (p) => p && p.active === true && p.image
  );
  if (activeList.length === 0) return;

  const listKey = activeList.map((p) => `${p.id}:${p.image}`).join('|');
  if (
    splashPosterInitializedKey === listKey ||
    sessionStorage.getItem('mstsc_poster_dismissed') === listKey
  ) {
    return;
  }

  splashPosterInitializedKey = listKey;
  activeSplashPosters = activeList;
  splashPosterIdx = 0;

  const overlay = document.getElementById('splashPosterOverlay');
  const track = document.getElementById('splashPosterTrack');
  const dotsEl = document.getElementById('splashPosterDots');
  const prevBtn = document.getElementById('btnSplashPosterPrev');
  const nextBtn = document.getElementById('btnSplashPosterNext');
  if (!overlay || !track) return;

  track.innerHTML = activeSplashPosters
    .map((p) => {
      const imgSrc = escapeHTML(resolveImageUrl(p.image, '/logo.webp'));
      const altTxt = escapeHTML(p.title || 'ประกาศสภานักเรียน');
      const hasLink = p.linkUrl && /^https?:\/\//i.test(p.linkUrl);
      const imgTag = `<img src="${imgSrc}" data-fallback="/logo.webp" referrerpolicy="no-referrer" alt="${altTxt}" class="w-full max-h-[72vh] object-contain mx-auto block select-none">`;
      return `
        <div class="w-full shrink-0 flex items-center justify-center bg-zinc-950">
          ${hasLink ? `<a href="${escapeHTML(p.linkUrl)}" target="_blank" rel="noopener noreferrer" class="block w-full">${imgTag}</a>` : imgTag}
        </div>`;
    })
    .join('');

  const hasMulti = activeSplashPosters.length > 1;
  prevBtn?.classList.toggle('hidden', !hasMulti);
  nextBtn?.classList.toggle('hidden', !hasMulti);

  if (dotsEl) {
    if (hasMulti) {
      dotsEl.innerHTML = activeSplashPosters
        .map((_, idx) => `<button type="button" data-poster-dot="${idx}" aria-label="หน้า ${idx + 1}"></button>`)
        .join('');
      dotsEl.classList.remove('hidden');
      dotsEl.classList.add('flex');
    } else {
      dotsEl.classList.add('hidden');
      dotsEl.classList.remove('flex');
    }
  }

  updateSplashPosterSlide();
  overlay.classList.remove('hidden');
  overlay.classList.add('flex');
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => overlay.classList.remove('opacity-0'));
}

// =========================================================================
// Render All Sections
// =========================================================================
function renderAllPortalSections(bundle) {
  if (!bundle) return;

  // 1. ผู้อำนวยการ & ครูที่ปรึกษา
  const personnelEl = document.getElementById('schoolPersonnelContainer');
  if (personnelEl) {
    const set = bundle.settings || { directorName: '-', advisorName: '-' };
    const advisors = String(set.advisorName || '-')
      .split(/,|\n/)
      .map((n) => n.trim())
      .filter(Boolean);
    const advisorsHtml = advisors
      .map((adv) => `<p class="font-semibold text-base sm:text-lg text-white whitespace-nowrap">${escapeHTML(adv)}</p>`)
      .join('');
    personnelEl.innerHTML = `
      <div class="text-center relative z-10">
        <p class="text-[11px] uppercase tracking-[0.2em] text-zinc-400 mb-2">ผู้อำนวยการโรงเรียน</p>
        <p class="font-bold text-lg sm:text-xl text-white whitespace-nowrap">${escapeHTML(set.directorName || '-')}</p>
      </div>
      <div class="hidden md:block w-px h-14 bg-white/15 relative z-10"></div>
      <div class="text-center relative z-10">
        <p class="text-[11px] uppercase tracking-[0.2em] text-zinc-400 mb-2">ครูที่ปรึกษาสภานักเรียน</p>
        <div class="flex flex-col sm:flex-row flex-wrap justify-center items-center gap-x-6 gap-y-1">
          ${advisorsHtml || '<p class="font-semibold text-lg text-white">-</p>'}
        </div>
      </div>
    `;
  }

  // 2. ทำเนียบสภานักเรียน
  allBoardMembers = bundle.board || [];
  const boardContainer = document.getElementById('boardContainer');
  const selectorContainer = document.getElementById('yearSelectorContainer');
  const selector = document.getElementById('boardYearSelect');
  if (boardContainer && selector) {
    if (allBoardMembers.length === 0) {
      boardContainer.innerHTML =
        '<div class="rounded-3xl border border-dashed border-zinc-200 p-12 text-center text-sm text-zinc-400">ยังไม่มีข้อมูลทำเนียบคณะกรรมการ</div>';
    } else {
      const uniqueYears = [...new Set(allBoardMembers.map((m) => m.year))].sort((a, b) => b - a);
      selector.innerHTML = uniqueYears
        .map((y) => `<option value="${escapeHTML(y)}">${escapeHTML(y)}</option>`)
        .join('');
      selectorContainer?.classList.remove('hidden');
      renderBoard(uniqueYears[0]);
    }
  }

  // 3. โครงการ PDCA
  const projGrid = document.getElementById('projectGrid');
  const projects = bundle.projects || [];
  if (projGrid) {
    if (projects.length === 0) {
      projGrid.innerHTML =
        '<div class="col-span-full rounded-3xl border border-dashed border-zinc-200 p-12 text-center text-sm text-zinc-400">ยังไม่มีข้อมูลโครงการ</div>';
    } else {
      projGrid.innerHTML = projects
        .map((p) => {
          const badgeStyle =
            p.step === 'Plan'
              ? 'bg-zinc-100 text-zinc-600'
              : p.step === 'Do'
                ? 'bg-sky-50 text-sky-700'
                : p.step === 'Check'
                  ? 'bg-amber-50 text-amber-700'
                  : 'bg-emerald-50 text-emerald-700';
          const progressVal = Math.min(100, Math.max(0, Number(p.progress) || 0));
          return `
            <div class="rounded-[26px] border border-zinc-200/80 bg-white p-6 flex flex-col justify-between transition hover:border-zinc-300">
              <div class="flex justify-between items-start gap-4 mb-6">
                <h4 class="font-semibold text-zinc-900 text-[15px] leading-snug">${escapeHTML(p.title)}</h4>
                <span class="${badgeStyle} text-[11px] font-semibold px-2.5 py-0.5 rounded-full shrink-0">${escapeHTML(p.step)}</span>
              </div>
              <div>
                <div class="w-full bg-zinc-100 rounded-full h-1.5 overflow-hidden">
                  <div class="bg-mstPurple h-full rounded-full transition-all duration-500" style="width: ${progressVal}%"></div>
                </div>
                <div class="flex justify-between items-center text-xs text-zinc-400 mt-2.5">
                  <span>ความคืบหน้า</span>
                  <span class="text-zinc-900 font-bold tabular-nums">${progressVal}%</span>
                </div>
              </div>
            </div>`;
        })
        .join('');
    }
  }

  // 4. ข่าวสารและประกาศ (Magazine Cover Full-Bleed Cards)
  const newsGrid = document.getElementById('publicNewsGrid');
  newsDataList = (bundle.news || []).slice(0, 6);
  if (newsGrid) {
    if (newsDataList.length === 0) {
      newsGrid.innerHTML =
        '<div class="col-span-full rounded-3xl border border-dashed border-zinc-200 p-12 text-center text-sm text-zinc-400">ยังไม่มีข่าวประชาสัมพันธ์ในขณะนี้</div>';
    } else {
      newsGrid.innerHTML = newsDataList
        .map((n, index) => {
          const dObj = new Date(n.date);
          const thDate = !Number.isNaN(dObj.getTime())
            ? dObj.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })
            : escapeHTML(n.date);
          const catIcon =
            n.category === 'Instagram'
              ? 'fa-brands fa-instagram'
              : n.category === 'ประกาศ'
                ? 'fa-solid fa-bullhorn'
                : n.category === 'กิจกรรม'
                  ? 'fa-regular fa-calendar-check'
                  : 'fa-regular fa-newspaper';
          const previewText = escapeHTML(
            String(n.content || '')
              .replace(/<[^>]+>/g, ' ')
              .replace(/https?:\/\/[^\s]+/gi, '')
              .trim()
          );
          const imgSrc = escapeHTML(resolveImageUrl(n.image, '/logo.webp'));

          return `
            <article data-news-index="${index}" class="relative aspect-[4/4.3] rounded-[28px] overflow-hidden bg-zinc-900 group cursor-pointer shadow-sm">
              <img src="${imgSrc}" data-fallback="/logo.webp" alt="" class="absolute inset-0 w-full h-full object-cover transition duration-700 ease-out group-hover:scale-105">
              <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/10"></div>

              <div class="absolute top-4 left-4 inline-flex items-center gap-1.5 rounded-full bg-black/45 backdrop-blur-md border border-white/15 px-3 py-1 text-[11px] font-medium text-white">
                <i class="${catIcon} text-[10px]"></i>
                <span>${escapeHTML(n.category || 'ข่าวสาร')}</span>
              </div>

              <div class="absolute inset-x-0 bottom-0 p-5 sm:p-6 flex flex-col justify-end">
                <p class="text-[11px] font-medium text-white/80 mb-1.5 flex items-center gap-1.5">
                  <i class="fa-regular fa-calendar text-[10px]"></i>
                  <span>${thDate}</span>
                </p>
                <h4 class="text-base sm:text-lg font-bold tracking-tight text-white leading-snug line-clamp-2">${escapeHTML(n.title)}</h4>
                <p class="mt-1.5 text-xs text-white/75 line-clamp-2 leading-relaxed">${previewText}</p>
              </div>
            </article>`;
        })
        .join('');
    }
  }

  // 5. เครือข่าย MOU
  const mouGrid = document.getElementById('mouGrid');
  const mouList = bundle.mou || [];
  if (mouGrid) {
    if (mouList.length === 0) {
      mouGrid.innerHTML = '<p class="text-zinc-400 text-center text-sm py-4">ยังไม่มีข้อมูลเครือข่ายโรงเรียน</p>';
    } else {
      const itemsHtml = mouList
        .map((m) => {
          const logoSrc = escapeHTML(resolveImageUrl(m.logo, '/logo.webp'));
          const safeName = escapeHTML(m.name);
          return `
            <div class="flex-shrink-0 flex flex-col items-center group cursor-pointer bg-white p-4 rounded-2xl border border-zinc-200/70 hover:border-zinc-300 transition w-32 sm:w-36 mx-2.5 sm:mx-3.5">
              <img src="${logoSrc}" data-fallback="/logo.webp" alt="${safeName}" title="${safeName}" class="w-14 h-14 object-contain transition duration-300 group-hover:scale-105">
              <p class="text-[11px] font-medium text-zinc-600 mt-2.5 group-hover:text-zinc-900 transition max-w-[120px] text-center truncate">${safeName}</p>
            </div>`;
        })
        .join('');
      mouGrid.innerHTML = `<div class="marquee-content">${itemsHtml.repeat(4)}</div>`;
    }
  }

  // 6. ปฏิทินการศึกษา (Academic Calendar)
  calendarEventsList = (Array.isArray(bundle.calendar) ? bundle.calendar : [])
    .filter((ev) => ev && ev.title && ev.startDate)
    .map((ev) => ({
      id: String(ev.id || ''),
      title: String(ev.title).trim(),
      startDate: String(ev.startDate).trim().slice(0, 10),
      endDate: String(ev.endDate || ev.startDate).trim().slice(0, 10),
      category: CAL_CATEGORY_META[ev.category] ? ev.category : 'activity',
      note: String(ev.note || '').trim()
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  renderAcademicCalendar();
  renderUpcomingCalendarEvents();

  // 7. โปสเตอร์หน้าแรก
  if (Array.isArray(bundle.posters)) {
    initSplashPosterOverlay(bundle.posters);
  }
}

async function initPortalPage() {
  const cachedRaw = localStorage.getItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_PUBLIC_CACHE);
  if (cachedRaw) {
    try {
      renderAllPortalSections(JSON.parse(cachedRaw));
    } catch {
      // Ignore invalid cache
    }
  }

  try {
    const res = await fetch(`${ENV_CONFIG.ENDPOINTS.PORTAL}&t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'getPortalPublicData' })
    });
    const json = await res.json().catch(() => null);

    if (json?.status === 'success' && json.data) {
      renderAllPortalSections(json.data);
      localStorage.setItem(
        ENV_CONFIG.STORAGE_KEYS.PORTAL_PUBLIC_CACHE,
        JSON.stringify(json.data)
      );
    }
  } catch {
    // Fallback to cached view
  }
}

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initCustomDropdownEngine();

  const yearEl = document.getElementById('currentYear');
  if (yearEl) safeSetText(yearEl, String(new Date().getFullYear()));

  document.getElementById('brandLogoLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('mobileMenuBtn')?.addEventListener('click', toggleMobileMenu);
  document.querySelectorAll('.mobile-nav-link').forEach((link) => {
    link.addEventListener('click', toggleMobileMenu);
  });

  document.getElementById('boardYearSelect')?.addEventListener('change', (e) => {
    renderBoard(e.target.value);
  });

  // ควบคุมปฏิทินการศึกษา
  document.getElementById('btnCalPrev')?.addEventListener('click', () => {
    calViewMonth -= 1;
    if (calViewMonth < 0) {
      calViewMonth = 11;
      calViewYear -= 1;
    }
    renderAcademicCalendar();
  });

  document.getElementById('btnCalNext')?.addEventListener('click', () => {
    calViewMonth += 1;
    if (calViewMonth > 11) {
      calViewMonth = 0;
      calViewYear += 1;
    }
    renderAcademicCalendar();
  });

  document.getElementById('btnCalToday')?.addEventListener('click', () => {
    const todayIso = getTodayBangkokIso();
    const [y, m] = todayIso.split('-').map(Number);
    calViewYear = y;
    calViewMonth = m - 1;
    calSelectedIso = todayIso;
    renderAcademicCalendar();
  });

  document.getElementById('calGridDays')?.addEventListener('click', (e) => {
    const dayBtn = e.target.closest('button[data-cal-day]');
    if (!dayBtn) return;
    calSelectedIso = dayBtn.dataset.calDay || calSelectedIso;
    renderAcademicCalendar();
  });

  document.getElementById('calCategoryLegend')?.addEventListener('click', (e) => {
    const pill = e.target.closest('button[data-cal-filter]');
    if (!pill) return;
    calActiveFilter = pill.dataset.calFilter || 'all';
    document.querySelectorAll('#calCategoryLegend .cal-filter-pill').forEach((btn) => {
      const isAct = btn.dataset.calFilter === calActiveFilter;
      btn.className = isAct
        ? 'cal-filter-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold bg-zinc-900 text-white transition cursor-pointer'
        : 'cal-filter-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium text-zinc-600 hover:bg-zinc-100 transition cursor-pointer';
    });
    renderAcademicCalendar();
    renderUpcomingCalendarEvents();
  });

  document.getElementById('calUpcomingList')?.addEventListener('click', (e) => {
    const itemBtn = e.target.closest('button[data-upcoming-date]');
    if (!itemBtn) return;
    const iso = itemBtn.dataset.upcomingDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return;
    const [y, m] = iso.split('-').map(Number);
    calViewYear = y;
    calViewMonth = m - 1;
    calSelectedIso = iso;
    renderAcademicCalendar();
  });

  // ข่าวสาร & Lightbox ขยายรูป
  document.getElementById('publicNewsGrid')?.addEventListener('click', (e) => {
    const article = e.target.closest('article[data-news-index]');
    if (article) openNewsModal(Number(article.dataset.newsIndex));
  });

  const newsModal = document.getElementById('newsModal');
  newsModal?.addEventListener('click', (e) => {
    if (e.target === newsModal) closeNewsModal();
  });
  document.getElementById('closeNewsModalBtn')?.addEventListener('click', closeNewsModal);

  document.getElementById('modalImgTrigger')?.addEventListener('click', () => {
    const src = document.getElementById('modalImg')?.getAttribute('src');
    if (src) openImageLightbox(src);
  });
  document.getElementById('btnCloseLightbox')?.addEventListener('click', closeImageLightbox);
  document.getElementById('newsImageLightbox')?.addEventListener('click', (e) => {
    if (e.target.id === 'newsImageLightbox') closeImageLightbox();
  });

  // โปสเตอร์หน้าแรก
  document.getElementById('btnCloseSplashPosterX')?.addEventListener('click', closeSplashPoster);
  document.getElementById('btnEnterWebsite')?.addEventListener('click', closeSplashPoster);
  document.getElementById('splashPosterOverlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'splashPosterOverlay') closeSplashPoster();
  });

  document.getElementById('btnSplashPosterPrev')?.addEventListener('click', () => {
    if (activeSplashPosters.length <= 1) return;
    splashPosterIdx = (splashPosterIdx - 1 + activeSplashPosters.length) % activeSplashPosters.length;
    updateSplashPosterSlide();
  });
  document.getElementById('btnSplashPosterNext')?.addEventListener('click', () => {
    if (activeSplashPosters.length <= 1) return;
    splashPosterIdx = (splashPosterIdx + 1) % activeSplashPosters.length;
    updateSplashPosterSlide();
  });
  document.getElementById('splashPosterDots')?.addEventListener('click', (e) => {
    const dot = e.target.closest('button[data-poster-dot]');
    if (dot) {
      splashPosterIdx = Number(dot.dataset.posterDot);
      updateSplashPosterSlide();
    }
  });

  let posterTouchStartX = 0;
  const posterVp = document.getElementById('splashPosterViewport');
  posterVp?.addEventListener(
    'touchstart',
    (e) => {
      posterTouchStartX = e.touches[0].clientX;
    },
    { passive: true }
  );
  posterVp?.addEventListener(
    'touchend',
    (e) => {
      if (activeSplashPosters.length <= 1) return;
      const dx = e.changedTouches[0].clientX - posterTouchStartX;
      if (Math.abs(dx) > 40) {
        splashPosterIdx =
          dx < 0
            ? (splashPosterIdx + 1) % activeSplashPosters.length
            : (splashPosterIdx - 1 + activeSplashPosters.length) % activeSplashPosters.length;
        updateSplashPosterSlide();
      }
    },
    { passive: true }
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const lb = document.getElementById('newsImageLightbox');
      if (lb && !lb.classList.contains('hidden')) {
        closeImageLightbox();
        return;
      }
      if (document.getElementById('newsModal')?.classList.contains('active')) {
        closeNewsModal();
        return;
      }
    }
    const overlay = document.getElementById('splashPosterOverlay');
    if (!overlay || overlay.classList.contains('hidden')) return;
    if (e.key === 'Escape') closeSplashPoster();
    if (e.key === 'ArrowRight' && activeSplashPosters.length > 1) {
      splashPosterIdx = (splashPosterIdx + 1) % activeSplashPosters.length;
      updateSplashPosterSlide();
    }
    if (e.key === 'ArrowLeft' && activeSplashPosters.length > 1) {
      splashPosterIdx = (splashPosterIdx - 1 + activeSplashPosters.length) % activeSplashPosters.length;
      updateSplashPosterSlide();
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

  updateNavbarAppearance();
  initPortalPage();
});

window.addEventListener('scroll', updateNavbarAppearance, { passive: true });