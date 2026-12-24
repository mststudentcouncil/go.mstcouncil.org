/**
 * @file evoting-student.main.js
 * @description Entry Point สำหรับหน้าคูหาลงคะแนนอิเล็กทรอนิกส์ (/e-voting/student.html)
 * ทำงานผ่าน Cloud Run (/api/evoting) แบบ Zero-Trust + Secret Ballot และป้องกัน DOM XSS 100%
 */

import {
  auth,
  EVOTING_CONSTANTS
} from '../services/evoting-firebase.service.js';
import {
  onAuthStateChanged,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js';
import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText, stripThaiPrefix } from '../utils/sanitizer.js';
import { resolveDefaultAvatar } from '../utils/default-avatar.js';
import { printSecurityConsoleWarning } from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';
import { startBallotDropCeremony, mountThermalReceipt } from '../ui/ceremony-fx.ui.js';

const EVOTING_API_URL = ENV_CONFIG.ENDPOINTS.EVOTING || '/api/gateway?service=evoting';
const VOTER_SESSION_KEY = EVOTING_CONSTANTS.VOTER_SESSION_KEY;
const EVOTING_LOGIN_URL =
  window.location.hostname === 'vote.mstcouncil.org' ? '/' : '/e-voting/index.html';
const EVOTING_ADMIN_URL =
  window.location.hostname.endsWith('mstcouncil.org')
    ? 'https://admin.mstcouncil.org/vote'
    : '/e-voting/admin.html';

let activeAuthMode = ''; // 'google' | 'line'
let activeLineToken = '';
let studentData = null;
let allCampaigns = [];
let serverTimeOffsetMs = 0;
let countdownIntervals = [];
let currentBoothData = null;
let currentDisplayOptions = [];
let userSelectedOptions = [];

let voterAvatarUrl = '/logo.webp';
let voterStatusDisplay = '-';
let voterPlanDisplay = '';

function sanitizeImageUrl(url, fallback = '') {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) return s;
  return fallback;
}

async function callEvotingVoterApi(payload) {
  const sep = EVOTING_API_URL.includes('?') ? '&' : '?';
  const headers = { 'Content-Type': 'application/json' };
  const bodyObj = { ...payload };

  if (activeAuthMode === 'line') {
    bodyObj.lineAccessToken = activeLineToken;
  } else if (auth.currentUser) {
    const freshToken = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${freshToken}`;
  } else {
    return { status: 'error', isSessionExpired: true, message: 'เซสชันหมดอายุ' };
  }

  const res = await fetch(`${EVOTING_API_URL}${sep}t=${Date.now()}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(bodyObj)
  });
  const data = await res.json();
  if (res.status === 401 || data?.isSessionExpired) {
    return { ...data, status: 'error', isSessionExpired: true };
  }
  return data;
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

function triggerLogoutVoter() {
  window.Swal?.close();
  sessionStorage.removeItem(VOTER_SESSION_KEY);
  (ENV_CONFIG.STORAGE_KEYS.UNIFIED_CACHE_KEYS || []).forEach((k) => {
    try {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    } catch {
      // Ignore storage error
    }
  });
  signOut(auth)
    .catch(() => {})
    .finally(() => {
      window.location.href = EVOTING_LOGIN_URL;
    });
}

function openAccountModal(evt) {
  if (evt) evt.stopPropagation();
  if (!studentData) return;

  const existing = document.getElementById('mstscProfilePopover');
  if (existing) {
    closeAccountPopover();
    return;
  }

  const shortPlan = formatShortPlan(voterPlanDisplay);
  const triggerEl =
    document.getElementById('headerProfileBtn') ||
    document.getElementById('headerProfileImg');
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
    'fixed z-[9999] w-72 bg-white rounded-3xl p-4 shadow-[0_20px_50px_-12px_rgba(17,24,39,0.18)] border border-zinc-200 font-sans text-left transition-all duration-150 ease-out opacity-0 scale-95 -translate-y-1 origin-top-right';

  pop.innerHTML = `
    <div class="flex items-center gap-3 px-1">
      <img src="${escapeHTML(voterAvatarUrl)}" referrerpolicy="no-referrer" alt="Avatar" class="w-11 h-11 rounded-full object-cover border border-zinc-200 bg-white shrink-0">
      <div class="min-w-0 flex-1">
        <h3 class="text-sm font-extrabold text-zinc-950 truncate leading-snug">${escapeHTML(studentData.name)}</h3>
        <p class="text-xs font-semibold text-zinc-400 font-mono mt-0.5">ID · ${escapeHTML(studentData.id)}</p>
      </div>
    </div>

    <div class="mt-3 bg-zinc-50 border border-zinc-200/80 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 shrink-0">
        <span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
        <span class="text-xs font-bold text-zinc-900">${escapeHTML(voterStatusDisplay)}</span>
      </div>
      ${
        shortPlan
          ? `<span class="text-[11px] font-semibold text-[#4C1D95] bg-white px-2.5 py-0.5 rounded-full border border-zinc-200 truncate min-w-0" title="${escapeHTML(voterPlanDisplay)}">${escapeHTML(shortPlan)}</span>`
          : ''
      }
    </div>

    <div class="border-t border-zinc-100 my-2.5"></div>

    <div class="space-y-1">
      <a href="https://liff.line.me/2008923798-xBa4D5Dv?view=connect" class="w-full px-3 py-2.5 rounded-xl hover:bg-zinc-50 text-zinc-700 hover:text-zinc-950 font-semibold text-xs flex items-center justify-between transition group">
        <div class="flex items-center gap-2.5">
          <i class="fa-regular fa-id-card text-sm w-4 text-center text-[#4C1D95]"></i>
          <span>ข้อมูลส่วนตัว</span>
        </div>
        <i class="fa-solid fa-chevron-right text-[10px] text-zinc-300 group-hover:text-zinc-950 transition"></i>
      </a>
      <a href="https://connect.mstcouncil.org/" class="w-full px-3 py-2.5 rounded-xl hover:bg-zinc-50 text-zinc-700 hover:text-zinc-950 font-semibold text-xs flex items-center justify-between transition group">
        <div class="flex items-center gap-2.5">
          <i class="fa-solid fa-grip text-sm w-4 text-center text-[#4C1D95]"></i>
          <span>เมนูหลักบริการนักเรียน</span>
        </div>
        <i class="fa-solid fa-chevron-right text-[10px] text-zinc-300 group-hover:text-zinc-950 transition"></i>
      </a>
      <button type="button" data-action="logout-voter" class="w-full px-3 py-2.5 rounded-xl hover:bg-red-50 text-red-600 font-semibold text-xs flex items-center gap-2.5 transition text-left">
        <i class="fa-solid fa-arrow-right-from-bracket text-sm w-4 text-center"></i>
        <span>ออกจากระบบ</span>
      </button>
    </div>
  `;

  pop.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('button[data-action="logout-voter"]')) {
      closeAccountPopover();
      triggerLogoutVoter();
    }
  });
  document.body.appendChild(pop);

  requestAnimationFrame(() => {
    pop.classList.remove('opacity-0', 'scale-95', '-translate-y-1');
  });
}

function getTargetGroupText(allowedVoters) {
  if (!allowedVoters || allowedVoters.type === 'all') {
    return 'นักเรียนและบุคลากรทุกคน';
  }
  const type = allowedVoters.type;
  const values = allowedVoters.values || [];

  if (type === 'junior') return 'เฉพาะ ม.ต้น (ม.1 - ม.3)';
  if (type === 'senior') return 'เฉพาะ ม.ปลาย (ม.4 - ม.6)';
  if (type === 'custom_level') return 'เฉพาะ ' + values.join(', ');
  if (type === 'custom_room') return 'เฉพาะ ' + values.join(', ');
  if (type === 'custom_dept') return 'เฉพาะกลุ่มสาระ/หน่วยงานที่กำหนด';

  return 'กลุ่มเฉพาะ';
}

function startCountdown(campaignId, targetTimeStr) {
  const end = new Date(targetTimeStr).getTime();
  const interval = setInterval(() => {
    const now = Date.now() + serverTimeOffsetMs;
    const distance = end - now;
    if (distance < 0) {
      clearInterval(interval);
      fetchCampaigns();
      return;
    }
    const el = document.getElementById(`timer-${campaignId}`);
    if (!el) return;
    const d = Math.floor(distance / (1000 * 60 * 60 * 24));
    const h = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const m = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
    const s = Math.floor((distance % (1000 * 60)) / 1000);
    let t = '';
    if (d > 0) t += `${d} วัน `;
    t += `${h} ชม. ${m} นาที ${s} วิ.`;
    safeSetText(el, t);
  }, 1000);
  countdownIntervals.push(interval);
}

async function fetchCampaigns() {
  try {
    const res = await callEvotingVoterApi({ action: 'getVoterDashboard' });
    if (res?.isSessionExpired) {
      triggerLogoutVoter();
      return false;
    }
    if (res?.status === 'is_admin') {
      window.location.href = EVOTING_ADMIN_URL;
      return false;
    }
    if (res?.status !== 'success' || !res.voter) {
      return false;
    }

    if (res.serverTime) {
      serverTimeOffsetMs = Number(res.serverTime) - Date.now();
    }

    allCampaigns = Array.isArray(res.campaigns) ? res.campaigns : [];
    renderCampaigns(allCampaigns);
    return res.voter;
  } catch {
    const listEl = document.getElementById('campaignList');
    if (listEl) {
      listEl.innerHTML =
        '<div class="glass text-center text-red-600 p-6 rounded-2xl font-bold text-xs">เกิดข้อผิดพลาดในการโหลดรายการลงคะแนน</div>';
    }
    return false;
  }
}

function renderCampaigns(campaignsToRender) {
  const list = document.getElementById('campaignList');
  if (!list) return;
  list.innerHTML = '';
  countdownIntervals.forEach(clearInterval);
  countdownIntervals = [];

  if (campaignsToRender.length === 0) {
    list.innerHTML = `
      <div class="bg-white p-10 rounded-3xl text-center space-y-2.5 border border-dashed border-zinc-200">
        <div class="w-12 h-12 bg-zinc-50 text-zinc-400 rounded-2xl flex items-center justify-center mx-auto text-xl border border-zinc-200">
          <i class="fa-solid fa-inbox"></i>
        </div>
        <p class="text-sm font-bold text-zinc-900 pt-1">ขณะนี้ไม่มีรายการลงคะแนนสำหรับคุณ</p>
        <p class="text-xs text-zinc-400">หากมีรายการเปิดโหวตใหม่ ระบบจะแสดงผลที่นี่</p>
      </div>`;
    return;
  }

  const now = Date.now() + serverTimeOffsetMs;

  for (const data of campaignsToRender) {
    const campaignId = data.id;
    const safeCampaignId = escapeHTML(campaignId);

    const startTimestamp = data.startTime ? new Date(data.startTime).getTime() : 0;
    const endTimestamp = data.endTime
      ? new Date(data.endTime).getTime()
      : Number.POSITIVE_INFINITY;

    const isExpired = now >= endTimestamp;
    const isNotStarted = startTimestamp > 0 && now < startTimestamp;
    const hasVoted = data.hasVoted === true;

    let timeBadge = '';
    if (isNotStarted) {
      timeBadge = `<div class="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl mt-2"><span class="w-2 h-2 rounded-full bg-blue-500 animate-ping"></span> เปิดโหวตในอีก: <span id="timer-${safeCampaignId}">กำลังคำนวณ...</span></div>`;
      startCountdown(campaignId, data.startTime);
    } else if (!isExpired && !hasVoted && data.endTime && data.status === 'open') {
      timeBadge = `<div class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl mt-2"><span class="w-2 h-2 rounded-full bg-rose-500 animate-ping"></span> ปิดรับโหวตใน: <span id="timer-${safeCampaignId}">กำลังคำนวณ...</span></div>`;
      startCountdown(campaignId, data.endTime);
    }

    const isClosed = data.status === 'closed' || isExpired;
    let buttonHtml = '';
    if (hasVoted) {
      const voteTime = data.votedAt
        ? new Date(data.votedAt).toLocaleString('th-TH')
        : 'ไม่ระบุเวลา';
      buttonHtml = `
        <div class="mt-4 space-y-2">
          <div class="bg-emerald-50 border border-emerald-200 p-3.5 rounded-2xl flex items-center justify-between gap-3">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 bg-emerald-500 text-white rounded-xl flex items-center justify-center shrink-0 text-sm shadow-xs">
                <i class="fa-solid fa-check"></i>
              </div>
              <div>
                <p class="text-xs font-black text-emerald-900">คุณใช้สิทธิ์ลงคะแนนเรียบร้อยแล้ว</p>
                <p class="text-[10px] font-bold text-emerald-700">เมื่อ: ${escapeHTML(voteTime)}</p>
              </div>
            </div>
          </div>
          ${
            isClosed
              ? '<div class="pt-1 text-xs font-bold text-gray-400 flex items-center gap-1.5"><i class="fa-solid fa-lock"></i> การลงคะแนนสิ้นสุดลงแล้ว</div>'
              : ''
          }
        </div>`;
    } else if (isClosed) {
      buttonHtml = `
        <div class="mt-4 pt-3 border-t border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-2.5">
          <span class="text-xs font-bold text-gray-400 flex items-center gap-1.5">
            <i class="fa-solid fa-lock"></i> การลงคะแนนสิ้นสุดลงแล้ว
          </span>
        </div>`;
    } else if (isNotStarted) {
      buttonHtml =
        '<div class="mt-4 bg-blue-50 text-blue-600 border border-blue-200 font-bold py-3 px-4 rounded-xl text-center text-xs">ยังไม่ถึงเวลาเปิดลงคะแนน</div>';
    } else {
      buttonHtml = `
        <button type="button" data-action="enter-booth" data-campaign-id="${safeCampaignId}" class="btn-main w-full mt-4 py-3 text-xs sm:text-sm">
          <i class="fa-solid fa-person-booth"></i> เข้าคูหาลงคะแนน <i class="fa-solid fa-arrow-right text-[11px] ml-0.5"></i>
        </button>`;
    }

    let avatars = '<div class="flex -space-x-2 mt-3.5">';
    (data.options || []).forEach((o, i) => {
      if (i < 5) {
        const safeImg = sanitizeImageUrl(o.image);
        if (safeImg) {
          avatars += `<img src="${escapeHTML(safeImg)}" alt="" class="w-9 h-9 rounded-full border-2 border-white object-cover ring-1 ring-zinc-200 bg-white">`;
        } else {
          avatars += `<div class="w-9 h-9 rounded-full border-2 border-white ring-1 ring-zinc-200 bg-zinc-100 text-zinc-800 font-extrabold text-xs flex items-center justify-center relative">${i + 1}</div>`;
        }
      }
    });
    if ((data.options || []).length > 5) {
      avatars += `<div class="w-9 h-9 rounded-full border-2 border-white ring-1 ring-zinc-200 bg-zinc-50 text-zinc-600 flex items-center justify-center text-[10px] font-bold relative">+${data.options.length - 5}</div>`;
    }
    avatars += '</div>';

    const targetText = escapeHTML(getTargetGroupText(data.allowed_voters));
    const maxVotesNum = Number(data.maxVotes) || 1;
    const maxVotesBadge =
      maxVotesNum > 1
        ? `<span class="bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold px-2.5 py-0.5 rounded-full">เลือกได้สูงสุด ${maxVotesNum} หมายเลข</span>`
        : '<span class="bg-zinc-100 text-zinc-700 border border-zinc-200 text-[10px] font-bold px-2.5 py-0.5 rounded-full">เลือกได้ 1 หมายเลข</span>';

    const card = document.createElement('div');
    card.className = 'bg-white p-5 sm:p-6 rounded-3xl border border-zinc-200 transition fade-in';
    card.innerHTML = `
      <div class="flex flex-wrap items-center gap-1.5 mb-2.5">
        <span class="text-[10px] font-bold text-[#4C1D95] bg-purple-50 px-2.5 py-0.5 rounded-full border border-purple-200/70">
          <i class="fa-solid fa-users mr-1"></i> ${targetText}
        </span>
        ${maxVotesBadge}
      </div>
      <h3 class="text-base sm:text-lg font-extrabold text-zinc-950 leading-snug">${escapeHTML(data.title)}</h3>
      ${
        data.description
          ? `<p class="text-xs text-zinc-500 mt-1 leading-relaxed">${escapeHTML(data.description)}</p>`
          : ''
      }
      <div>${timeBadge}</div>
      ${!hasVoted && !isExpired ? avatars : ''}
      ${buttonHtml}
    `;
    list.appendChild(card);
  }
}

function enterBooth(campaignId) {
  currentBoothData = allCampaigns.find((c) => String(c.id) === String(campaignId));
  if (!currentBoothData) return;
  userSelectedOptions = [];

  document.getElementById('view-home')?.classList.add('hidden');
  document.getElementById('view-booth')?.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });

  const maxVotes = Number(currentBoothData.maxVotes) || 1;
  safeSetText(document.getElementById('boothCampaignTitle'), currentBoothData.title);

  if (maxVotes > 1) {
    safeSetText(
      document.getElementById('boothCampaignDesc'),
      currentBoothData.description ||
        `สามารถเลือกผู้สมัครได้สูงสุดไม่เกิน ${maxVotes} หมายเลข`
    );
  } else {
    safeSetText(
      document.getElementById('boothCampaignDesc'),
      currentBoothData.description || 'โปรดเลือกหมายเลขที่คุณต้องการเพียง 1 หมายเลข'
    );
  }

  document.getElementById('stickySubmitBar')?.classList.add('translate-y-full', 'opacity-0');
  safeSetText(document.getElementById('selectedCandidateName'), '-');

  const grid = document.getElementById('candidatesGrid');
  if (!grid) return;
  grid.innerHTML = '';

  currentDisplayOptions = [
    ...(currentBoothData.options || []),
    { name: 'ไม่ประสงค์ลงคะแนน', image: null, isNoVote: true }
  ];

  currentDisplayOptions.forEach((opt, index) => {
    const isNoVote = opt.isNoVote === true;
    const safeName = escapeHTML(opt.name);
    const safeImg = sanitizeImageUrl(opt.image);

    const numberLabel = isNoVote
      ? '<span class="bg-red-50 text-red-700 border border-red-200 font-bold px-3 py-1 rounded-full text-[11px]">ตัวเลือกพิเศษ</span>'
      : `<span class="bg-zinc-950 text-white font-bold px-3 py-1 rounded-full text-[11px]">หมายเลข ${index + 1}</span>`;

    let visualContent = '';
    if (isNoVote) {
      visualContent = `
        <div class="w-24 h-24 rounded-full bg-red-50 text-red-500 border border-red-200 flex items-center justify-center text-3xl">
          <i class="fa-solid fa-ban"></i>
        </div>`;
    } else if (safeImg) {
      visualContent = `
        <div class="w-24 h-24 sm:w-28 sm:h-28 rounded-full border border-zinc-200 overflow-hidden relative bg-zinc-50 flex items-center justify-center text-zinc-900 font-extrabold text-3xl">
          <span>${index + 1}</span>
          <img src="${escapeHTML(safeImg)}" alt="${safeName}" class="w-full h-full object-cover absolute inset-0 z-10">
        </div>`;
    } else {
      visualContent = `
        <div class="w-24 h-24 sm:w-28 sm:h-28 rounded-full border border-zinc-200 overflow-hidden bg-zinc-100 flex items-center justify-center text-zinc-900 font-extrabold text-4xl">
          ${index + 1}
        </div>`;
    }

    const policyBtn =
      isNoVote || !safeImg
        ? ''
        : `<button type="button" data-action="show-policy" data-opt-index="${index}" class="w-full mt-3 bg-white hover:border-zinc-950 text-zinc-700 text-xs font-semibold py-2 px-3 rounded-full transition flex justify-center items-center gap-1.5 border border-zinc-200">
             <i class="fa-solid fa-magnifying-glass-plus text-[#4C1D95]"></i> ดูโปสเตอร์ / รายละเอียด
           </button>`;

    const titleClass = isNoVote
      ? 'text-red-600 font-extrabold'
      : 'text-zinc-950 font-extrabold';

    grid.insertAdjacentHTML(
      'beforeend',
      `
      <div class="candidate-card rounded-3xl p-5 relative cursor-pointer flex flex-col items-center text-center fade-in"
           data-action="select-candidate" data-opt-index="${index}" style="animation-delay: ${index * 0.04}s">
        <div class="w-full flex items-center justify-between mb-3">
          ${numberLabel}
          <div class="w-6 h-6 rounded-full border-2 border-zinc-300 flex items-center justify-center check-circle transition-colors bg-white text-xs text-transparent">
            <i class="fa-solid fa-check"></i>
          </div>
        </div>
        <div class="my-1">${visualContent}</div>
        <div class="mt-3 w-full flex-1 flex flex-col justify-between">
          <h3 class="text-sm sm:text-base leading-snug break-words ${titleClass}">${safeName}</h3>
          ${policyBtn}
        </div>
      </div>
    `
    );
  });
}

function exitBooth() {
  document.getElementById('view-booth')?.classList.add('hidden');
  document.getElementById('view-home')?.classList.remove('hidden');
  document.getElementById('stickySubmitBar')?.classList.add('translate-y-full', 'opacity-0');
  currentBoothData = null;
  currentDisplayOptions = [];
  userSelectedOptions = [];
}

function selectOptionByIndex(element, index) {
  const opt = currentDisplayOptions[index];
  if (!opt || !currentBoothData) return;

  const optName = opt.name;
  const isNoVote = opt.isNoVote === true || optName === 'ไม่ประสงค์ลงคะแนน';
  const maxVotesAllowed = Number(currentBoothData.maxVotes) || 1;

  if (isNoVote) {
    document
      .querySelectorAll('.candidate-card')
      .forEach((el) => el.classList.remove('selected'));
    userSelectedOptions = ['ไม่ประสงค์ลงคะแนน'];
    element.classList.add('selected');
  } else {
    const noVoteIdx = currentDisplayOptions.findIndex((o) => o.isNoVote);
    if (noVoteIdx !== -1) {
      document
        .querySelector(`.candidate-card[data-opt-index="${noVoteIdx}"]`)
        ?.classList.remove('selected');
    }

    const noVotePos = userSelectedOptions.indexOf('ไม่ประสงค์ลงคะแนน');
    if (noVotePos > -1) userSelectedOptions.splice(noVotePos, 1);

    if (maxVotesAllowed === 1) {
      document
        .querySelectorAll('.candidate-card')
        .forEach((el) => el.classList.remove('selected'));
      userSelectedOptions = [optName];
      element.classList.add('selected');
    } else if (userSelectedOptions.includes(optName)) {
      userSelectedOptions = userSelectedOptions.filter((name) => name !== optName);
      element.classList.remove('selected');
    } else {
      if (userSelectedOptions.length >= maxVotesAllowed) {
        window.Swal?.fire({
          icon: 'warning',
          title: 'เลือกครบจำนวนแล้ว',
          text: `รายการนี้สามารถเลือกได้สูงสุด ${maxVotesAllowed} หมายเลขเท่านั้น`,
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        return;
      }
      userSelectedOptions.push(optName);
      element.classList.add('selected');
    }
  }

  safeSetText(
    document.getElementById('selectedCandidateName'),
    userSelectedOptions.length > 0 ? userSelectedOptions.join(', ') : '-'
  );

  const bar = document.getElementById('stickySubmitBar');
  if (userSelectedOptions.length > 0) {
    bar?.classList.remove('translate-y-full', 'opacity-0');
  } else {
    bar?.classList.add('translate-y-full', 'opacity-0');
  }
}

function showPolicyByIndex(index) {
  const opt = currentDisplayOptions[index];
  if (!opt) return;
  window.Swal?.fire({
    title: escapeHTML(opt.name),
    imageUrl: sanitizeImageUrl(opt.image) || null,
    imageAlt: escapeHTML(opt.name),
    showCloseButton: true,
    showConfirmButton: false,
    customClass: {
      image: 'rounded-2xl object-contain max-h-[65vh] mx-auto border border-gray-100',
      popup: 'swal-glass'
    }
  });
}

function confirmVote() {
  if (userSelectedOptions.length === 0 || !currentBoothData) return;

  const isNoVote = userSelectedOptions.includes('ไม่ประสงค์ลงคะแนน');
  const safeSelectedHtml = userSelectedOptions.map((s) => escapeHTML(s)).join('<br>');
  const titleHtml = isNoVote
    ? '<div class="bg-red-50 text-red-700 font-extrabold text-base py-3 px-4 rounded-2xl border border-red-200 mt-2">ไม่ประสงค์ลงคะแนน</div>'
    : `<div class="bg-zinc-50 text-zinc-950 font-extrabold text-base sm:text-lg py-3 px-4 rounded-2xl border border-zinc-200 mt-2">${safeSelectedHtml}</div>`;

  window.Swal?.fire({
    title: 'ยืนยันการลงคะแนน?',
    html: `
      <p class="text-xs text-gray-500 font-bold">คุณกำลังจะบันทึกคะแนนให้:</p>
      ${titleHtml}
      <div class="bg-amber-50 text-amber-800 p-3 rounded-xl text-[11px] font-bold border border-amber-200 mt-4">
        <i class="fa-solid fa-triangle-exclamation mr-1"></i> เมื่อกดยืนยันแล้วจะไม่สามารถเปลี่ยนแปลงคะแนนได้อีก
      </div>
    `,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#4C1D95',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ยืนยันลงคะแนน',
    cancelButtonText: 'ตรวจสอบอีกครั้ง',
    customClass: { popup: 'swal-glass' }
  }).then(async (result) => {
    if (result.isConfirmed) {
      await submitFinalVote();
    }
  });
}

async function submitFinalVote() {
  const campaignId = currentBoothData.id;
  const ballotCeremony = startBallotDropCeremony({
    campaignTitle: currentBoothData?.title || '',
    isEn: false
  });

  try {
    const res = await callEvotingVoterApi({
      action: 'castVote',
      campaignId,
      selectedOptions: userSelectedOptions
    });

    if (res?.isSessionExpired) {
      ballotCeremony.cancel();
      triggerLogoutVoter();
      return;
    }

    if (res?.status !== 'success' || !res.receipt) {
      ballotCeremony.cancel();
      window.Swal?.fire({
        icon: 'error',
        title: 'ไม่สามารถลงคะแนนได้',
        text: res?.message || 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง',
        confirmButtonColor: '#18181B',
        customClass: { popup: 'swal-glass' }
      });
      exitBooth();
      await fetchCampaigns();
      return;
    }

    await ballotCeremony.complete();
    showReceipt(res.receipt);
  } catch {
    ballotCeremony.cancel();
    window.Swal?.fire({
      icon: 'error',
      title: 'เกิดข้อผิดพลาด',
      text: 'ไม่สามารถเชื่อมต่อระบบเพื่อบันทึกคะแนนได้ กรุณาลองใหม่อีกครั้ง',
      confirmButtonColor: '#18181B',
      customClass: { popup: 'swal-glass' }
    });
  }
}

function showReceipt(receipt) {
  document.getElementById('view-booth')?.classList.add('hidden');
  const receiptView = document.getElementById('view-receipt');
  receiptView?.classList.remove('hidden');
  document.getElementById('stickySubmitBar')?.classList.add('translate-y-full', 'opacity-0');

  setTimeout(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, 150);

  const d = receipt.timestamp ? new Date(receipt.timestamp) : new Date();
  const timeStr = `${d.toLocaleDateString('th-TH')} ${d.toLocaleTimeString('th-TH')} น.`;
  const shortDate = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
  const refId = receipt.refId || '-';

  mountThermalReceipt(receiptView, {
    brandTitle: 'MSTSC E-VOTING',
    brandSubtitle: 'DIGITAL BALLOT RECEIPT',
    clientLabel: 'ผู้ลงคะแนน',
    clientValue: stripThaiPrefix(receipt.voterName || studentData?.name) || '-',
    clientRight: 'SECRET BALLOT',
    metaRows: [
      { label: 'รหัสอ้างอิง (Ref)', value: refId, mono: true },
      { label: 'วันที่ / เวลา', value: timeStr },
      { label: 'รายการลงคะแนน', value: receipt.campaignTitle || currentBoothData?.title || '-' }
    ],
    footerNote: 'THANK YOU FOR PARTICIPATING',
    refCode: refId,
    stampText: 'RECORDED',
    stampSub: shortDate,
    stampTone: 'emerald',
    statusTitlePrinting: 'กำลังพิมพ์ใบเสร็จลงคะแนน...',
    statusSubPrinting: 'ระบบกำลังออกหลักฐานยืนยันการใช้สิทธิ์ของคุณ',
    statusTitleDone: 'บันทึกคะแนนสำเร็จ',
    statusSubDone: 'ขอบคุณที่ร่วมใช้สิทธิ์ลงคะแนน',
    onSaveImage: typeof window.html2canvas === 'function'
      ? (paperEl) => {
          if (!paperEl) return;
          window.Swal?.fire({
            title: 'กำลังสร้างรูปภาพใบเสร็จ...',
            allowOutsideClick: false,
            customClass: { popup: 'swal-glass' },
            didOpen: () => window.Swal.showLoading()
          });
          window.html2canvas(paperEl, { scale: 2, useCORS: true, backgroundColor: '#ffffff' })
            .then((canvas) => {
              const link = document.createElement('a');
              link.download = `EVoting_Receipt_${refId}.png`;
              link.href = canvas.toDataURL('image/png');
              link.click();
              window.Swal?.close();
            })
            .catch(() => window.Swal?.close());
        }
      : null,
    primaryAction: {
      label: 'กลับสู่หน้ารายการลงคะแนน',
      icon: 'fa-solid fa-house',
      onClick: () => window.location.reload()
    }
  });
}

function saveReceiptImage() {
  const receiptCard = document.getElementById('receiptCard');
  if (!receiptCard || typeof window.html2canvas !== 'function') return;

  window.Swal?.fire({
    title: 'กำลังสร้างรูปภาพใบเสร็จ...',
    allowOutsideClick: false,
    customClass: { popup: 'swal-glass' },
    didOpen: () => window.Swal.showLoading()
  });

  window
    .html2canvas(receiptCard, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff'
    })
    .then((canvas) => {
      const link = document.createElement('a');
      const refText = document.getElementById('receiptRef')?.textContent || 'Receipt';
      link.download = `EVoting_Receipt_${refText}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      window.Swal?.close();
      window.Swal?.fire({
        icon: 'success',
        title: 'บันทึกสำเร็จ',
        text: 'บันทึกรูปภาพใบเสร็จลงในอุปกรณ์เรียบร้อยแล้ว',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    })
    .catch(() => {
      window.Swal?.fire({
        icon: 'error',
        title: 'ผิดพลาด',
        text: 'ไม่สามารถบันทึกภาพได้',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    });
}

async function bootstrapVerifiedVoter(ssoData, firebaseUser = null) {
  const blocker = document.getElementById('auth-blocker');
  const verifiedVoter = await fetchCampaigns();
  if (!verifiedVoter) {
    triggerLogoutVoter();
    return;
  }

  let cachedConnect = null;
  try {
    cachedConnect = JSON.parse(localStorage.getItem('mstsc_unified_user') || 'null');
  } catch {
    cachedConnect = null;
  }

  const displayFullName = stripThaiPrefix(
    cachedConnect &&
      String(cachedConnect.std_id) === String(verifiedVoter.id) &&
      cachedConnect.fullName
      ? cachedConnect.fullName
      : verifiedVoter.name
  );

  studentData = {
    id: verifiedVoter.id,
    name: displayFullName || verifiedVoter.id,
    level: verifiedVoter.level,
    room: verifiedVoter.room
  };

  voterStatusDisplay = verifiedVoter.isStaff
    ? 'ครู/บุคลากร'
    : cachedConnect &&
        String(cachedConnect.std_id) === String(verifiedVoter.id) &&
        cachedConnect.level &&
        /^SC\d+/i.test(cachedConnect.level)
      ? cachedConnect.level
      : verifiedVoter.room;

  voterPlanDisplay = verifiedVoter.isStaff
    ? verifiedVoter.room
    : cachedConnect && String(cachedConnect.std_id) === String(verifiedVoter.id)
      ? cachedConnect.plan || ''
      : '';

  let localAvatarUrl =
    verifiedVoter.officialPhotoUrl ||
    ssoData.officialPhotoUrl ||
    (cachedConnect && cachedConnect.officialPhotoUrl) ||
    '';
  const fallbackAvatar = resolveDefaultAvatar({
    prefix: verifiedVoter.prefix || cachedConnect?.prefix,
    fullName: cachedConnect?.fullName || studentData.name,
    level: verifiedVoter.level,
    role: verifiedVoter.isStaff ? 'STAFF' : 'STUDENT'
  });
  if (!localAvatarUrl) {
    localAvatarUrl = fallbackAvatar;
  }
  voterAvatarUrl = sanitizeImageUrl(localAvatarUrl, fallbackAvatar);

  const headerImg = document.getElementById('headerProfileImg');
  if (headerImg) {
    headerImg.onerror = () => {
      headerImg.onerror = null;
      headerImg.src = fallbackAvatar;
    };
    headerImg.src = voterAvatarUrl;
  }

  if (blocker) {
    if (window.MstscLoader?.bloomHide) {
      window.MstscLoader.bloomHide(blocker);
    } else {
      blocker.classList.add('hidden');
      blocker.classList.remove('flex');
    }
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
  initCustomDropdownEngine();

  document.getElementById('headerBrandArea')?.addEventListener('click', exitBooth);
  document.getElementById('headerProfileBtn')?.addEventListener('click', openAccountModal);
  document.getElementById('btnExitBooth')?.addEventListener('click', exitBooth);
  document.getElementById('btnConfirmVote')?.addEventListener('click', confirmVote);
  document
    .getElementById('btnSaveReceiptImage')
    ?.addEventListener('click', saveReceiptImage);
  document
    .getElementById('btnReloadReceiptHome')
    ?.addEventListener('click', () => window.location.reload());

  document.getElementById('searchInput')?.addEventListener('input', (e) => {
    const kw = String(e.target.value || '').toLowerCase();
    renderCampaigns(
      allCampaigns.filter(
        (c) =>
          String(c.title || '').toLowerCase().includes(kw) ||
          (c.description && String(c.description).toLowerCase().includes(kw))
      )
    );
  });

  document.getElementById('campaignList')?.addEventListener('click', (e) => {
    const enterBtn = e.target.closest('button[data-action="enter-booth"]');
    if (enterBtn) {
      enterBooth(enterBtn.dataset.campaignId);
    }
  });

  document.getElementById('candidatesGrid')?.addEventListener('click', (e) => {
    const policyBtn = e.target.closest('button[data-action="show-policy"]');
    if (policyBtn) {
      e.stopPropagation();
      showPolicyByIndex(Number(policyBtn.dataset.optIndex));
      return;
    }
    const card = e.target.closest('[data-action="select-candidate"]');
    if (card) {
      selectOptionByIndex(card, Number(card.dataset.optIndex));
    }
  });

  // ตรวจสอบเซสชันที่บันทึกไว้จากหน้า /e-voting/index.html
  let ssoData = null;
  try {
    ssoData = JSON.parse(sessionStorage.getItem(VOTER_SESSION_KEY) || 'null');
  } catch {
    ssoData = null;
  }

  if (!ssoData || !ssoData.id) {
    triggerLogoutVoter();
    return;
  }

  // เส้นทางที่ 1: ผู้ใช้ล็อกอินด้วย LINE (ใช้ lineAccessToken ยืนยันกับ Cloud Run โดยตรง)
  if ((ssoData.loginMethod === 'line' || ssoData.loginMethod === 'connect_sso') && ssoData.lineAccessToken) {
    activeAuthMode = 'line';
    activeLineToken = ssoData.lineAccessToken;
    bootstrapVerifiedVoter(ssoData, null);
    return;
  }

  // เส้นทางที่ 2: ผู้ใช้ล็อกอินด้วย Google (@mst.ac.th) ผ่าน Firebase Auth
  activeAuthMode = 'google';
  let booted = false;
  onAuthStateChanged(auth, async (user) => {
    if (booted) return;
    if (!user) {
      triggerLogoutVoter();
      return;
    }

    const adminList = EVOTING_CONSTANTS.ADMIN_EMAILS || [EVOTING_CONSTANTS.ADMIN_EMAIL];
    if (adminList.includes(String(user.email || '').trim().toLowerCase())) {
      window.location.href = EVOTING_ADMIN_URL;
      return;
    }

    booted = true;
    await bootstrapVerifiedVoter(ssoData, user);
  });
});