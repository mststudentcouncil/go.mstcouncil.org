/**
 * @file evoting-results.main.js
 * @description Entry Point สำหรับหน้ารายงานผลคะแนนสด (/e-voting/public-results.html)
 * ดึงผลผ่าน Backend Gateway (ซ่อนคะแนนจริงฝั่งเซิร์ฟเวอร์เมื่อปิดการแสดงผล + ประหยัดโควตา Firestore)
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { printSecurityConsoleWarning } from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const EVOTING_API_URL = ENV_CONFIG.ENDPOINTS.EVOTING || '/api/gateway?service=evoting';
const POLL_INTERVAL_MS = 15000;

let cachedCampaigns = [];
let selectedCampaignId = '';
let pollTimer = null;

function sanitizeImageUrl(url) {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) return s;
  return '';
}

function openImageModal(src) {
  const safeSrc = sanitizeImageUrl(src);
  if (!safeSrc) return;
  const modal = document.getElementById('imageModal');
  const modalImg = document.getElementById('modalImage');
  if (!modal || !modalImg) return;

  modalImg.src = safeSrc;
  modal.classList.remove('hidden');
  setTimeout(() => {
    modal.classList.remove('opacity-0');
    modalImg.classList.remove('scale-95');
    modalImg.classList.add('scale-100');
  }, 10);
}

function closeImageModal() {
  const modal = document.getElementById('imageModal');
  const modalImg = document.getElementById('modalImage');
  if (!modal || !modalImg) return;

  modal.classList.add('opacity-0');
  modalImg.classList.remove('scale-100');
  modalImg.classList.add('scale-95');
  setTimeout(() => {
    modal.classList.add('hidden');
    modalImg.src = '';
  }, 300);
}

async function fetchPublicResults() {
  const select = document.getElementById('campaignSelect');
  if (!select) return;

  try {
    const res = await fetch(`${EVOTING_API_URL}&t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'getPublicResults' })
    });
    const json = await res.json();
    if (!json || json.status !== 'success') {
      throw new Error(json?.message || 'load failed');
    }

    cachedCampaigns = Array.isArray(json.campaigns) ? json.campaigns : [];

    if (cachedCampaigns.length === 0) {
      select.innerHTML = '<option value="">ไม่มีรายการลงคะแนน</option>';
      safeSetText(document.getElementById('displayTitle'), 'ยังไม่มีรายการลงคะแนน');
      const resBox = document.getElementById('resultsContainer');
      if (resBox) resBox.innerHTML = '';
      return;
    }

    if (!selectedCampaignId || !cachedCampaigns.some((c) => c.id === selectedCampaignId)) {
      selectedCampaignId = cachedCampaigns[0].id;
    }

    // อัปเดต dropdown เฉพาะเมื่อรายการเปลี่ยน
    const prevKey = select.dataset.optionsKey || '';
    const nextKey = cachedCampaigns.map((c) => `${c.id}:${c.title}:${c.status}`).join('|');
    if (prevKey !== nextKey) {
      select.dataset.optionsKey = nextKey;
      select.innerHTML = '';
      cachedCampaigns.forEach((data) => {
        const option = document.createElement('option');
        option.value = data.id;
        const statusText = data.status === 'open' ? ' (กำลังเปิด)' : ' (ปิดระบบ)';
        option.text = (data.title || 'รายการลงคะแนน') + statusText;
        select.appendChild(option);
      });
      select.value = selectedCampaignId;
    }

    renderSelectedCampaign();
  } catch {
    if (cachedCampaigns.length === 0) {
      const container = document.getElementById('resultsContainer');
      if (container) {
        container.innerHTML =
          '<div class="glass text-center text-red-600 text-sm font-bold p-6 rounded-3xl max-w-md mx-auto">ไม่สามารถเชื่อมต่อระบบได้ กรุณาตรวจสอบอินเทอร์เน็ตและรีเฟรชหน้าเว็บ</div>';
      }
    }
  }
}

function renderSelectedCampaign() {
  const data = cachedCampaigns.find((c) => c.id === selectedCampaignId) || cachedCampaigns[0];
  if (!data) return;

  const isStatusOpen = data.status === 'open';
  const statusBadge = isStatusOpen
    ? '<span class="bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold px-3 py-1 rounded-full inline-flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span> กำลังเปิดโหวต</span>'
    : '<span class="bg-zinc-100 text-zinc-600 border border-zinc-200 text-xs font-bold px-3 py-1 rounded-full inline-flex items-center gap-1.5"><i class="fa-solid fa-lock text-[10px]"></i> ปิดโหวตแล้ว</span>';

  const titleEl = document.getElementById('displayTitle');
  if (titleEl) {
    titleEl.innerHTML = `<span>${escapeHTML(data.title)}</span> ${statusBadge}`;
  }

  const options = data.options || [];
  const votes = data.votes || {};
  const totalVotes = Number(data.totalVotes) || 0;
  const isHidden = data.isHidden === true || (data.hideScoresUntilClosed === true && isStatusOpen);

  const results = [];
  options.forEach((opt, index) => {
    const count = isHidden ? 0 : (Number(votes[opt.name]) || 0);
    results.push({
      candidateNumber: index + 1,
      name: opt.name,
      image: opt.image,
      count
    });
  });

  if (votes['ไม่ประสงค์ลงคะแนน'] !== undefined || totalVotes > 0) {
    results.push({
      name: 'ไม่ประสงค์ลงคะแนน',
      image: null,
      isNoVote: true,
      count: isHidden ? 0 : (Number(votes['ไม่ประสงค์ลงคะแนน']) || 0)
    });
  }

  safeSetText(document.getElementById('totalVotesDisplay'), totalVotes.toLocaleString());
  if (!isHidden) {
    results.sort((a, b) => b.count - a.count);
  }

  renderResults(results, totalVotes, isHidden);
}

function renderResults(results, totalVotes, isHidden = false) {
  const container = document.getElementById('resultsContainer');
  if (!container) return;
  container.innerHTML = '';

  if (isHidden) {
    container.insertAdjacentHTML(
      'beforeend',
      `
      <div class="bg-amber-50/80 border border-amber-200 p-4 rounded-2xl flex items-start gap-3 fade-in">
        <div class="w-9 h-9 bg-white text-amber-700 border border-amber-200 rounded-xl flex items-center justify-center shrink-0">
          <i class="fa-solid fa-eye-slash"></i>
        </div>
        <div>
          <h4 class="text-xs sm:text-sm font-extrabold text-amber-950">ซ่อนผลคะแนนชั่วคราวระหว่างเปิดลงคะแนน</h4>
          <p class="text-xs text-amber-800 mt-0.5 leading-relaxed">
            เพื่อป้องกันการลงคะแนนตามกระแส ระบบจะเปิดเผยผลคะแนนพร้อมกันทันทีเมื่อปิดหีบลงคะแนน
          </p>
        </div>
      </div>
    `
    );
  }

  let currentRank = 1;
  let prevCount = null;

  results.forEach((item) => {
    if (!item.isNoVote) {
      if (prevCount !== null && item.count < prevCount) currentRank++;
      item.rank = currentRank;
      prevCount = item.count;
    }
  });

  results.forEach((item, index) => {
    const percentVal = totalVotes === 0 ? 0 : ((item.count / totalVotes) * 100).toFixed(1);
    const displayCount = isHidden ? '?' : item.count.toLocaleString();
    const displayPercent = isHidden ? '?' : percentVal;
    const barWidthPercent = isHidden ? 0 : percentVal;

    let rankBadge = '';
    let cardStyle = 'bg-white border border-zinc-200';
    let barColor = 'bg-[#4C1D95]';
    let textNameColor = 'text-zinc-950 font-extrabold';
    let textScoreColor = 'text-zinc-950';

    if (!item.isNoVote) {
      if (item.rank === 1 && item.count > 0 && !isHidden) {
        rankBadge =
          '<div class="absolute -left-2 -top-2 w-9 h-9 sm:w-10 sm:h-10 bg-zinc-950 text-amber-300 rounded-2xl flex items-center justify-center font-extrabold text-sm sm:text-base border-2 border-white z-20"><i class="fa-solid fa-crown text-[10px] mr-0.5"></i>1</div>';
        cardStyle = 'bg-white border-2 border-zinc-950';
        barColor = 'bg-zinc-950';
        textScoreColor = 'text-[#4C1D95]';
      } else if (item.rank === 2 && item.count > 0 && !isHidden) {
        rankBadge =
          '<div class="absolute -left-2 -top-2 w-8 h-8 bg-zinc-200 text-zinc-800 rounded-xl flex items-center justify-center font-extrabold text-xs border-2 border-white z-20">2</div>';
        barColor = 'bg-zinc-600';
      } else if (item.rank === 3 && item.count > 0 && !isHidden) {
        rankBadge =
          '<div class="absolute -left-2 -top-2 w-8 h-8 bg-amber-100 text-amber-900 rounded-xl flex items-center justify-center font-extrabold text-xs border-2 border-white z-20">3</div>';
        barColor = 'bg-amber-500';
      } else if (isHidden) {
        barColor = 'bg-zinc-200';
        textScoreColor = 'text-zinc-400';
      }
    } else {
      barColor = isHidden ? 'bg-zinc-200' : 'bg-red-500';
      textNameColor = 'text-red-600 font-extrabold';
      textScoreColor = isHidden ? 'text-zinc-400' : 'text-red-600';
    }

    let avatarHtml = '';
    const safeImg = sanitizeImageUrl(item.image);
    if (item.isNoVote) {
      avatarHtml =
        '<div class="w-14 h-14 sm:w-20 sm:h-20 shrink-0 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center text-red-500 text-2xl"><i class="fa-solid fa-ban"></i></div>';
    } else if (safeImg) {
      avatarHtml = `
        <div class="relative cursor-pointer group shrink-0" data-action="open-image" data-src="${escapeHTML(safeImg)}" title="คลิกเพื่อดูรูปขยาย">
          <img src="${escapeHTML(safeImg)}" alt="${escapeHTML(item.name)}" class="w-14 h-14 sm:w-20 sm:h-20 rounded-2xl object-cover border border-zinc-200 bg-white transition-transform group-hover:scale-105">
        </div>`;
    } else {
      avatarHtml = `<div class="w-14 h-14 sm:w-20 sm:h-20 shrink-0 rounded-2xl bg-zinc-50 border border-zinc-200 flex items-center justify-center font-extrabold text-xl sm:text-3xl text-zinc-900">${Number(item.candidateNumber) || 1}</div>`;
    }

    const numTag = item.isNoVote
      ? ''
      : `<span class="text-[10px] font-bold bg-zinc-100 text-zinc-800 px-2.5 py-0.5 rounded-full border border-zinc-200 mr-1.5">เบอร์ ${Number(item.candidateNumber) || 1}</span>`;

    container.insertAdjacentHTML(
      'beforeend',
      `
      <div class="${cardStyle} p-4 sm:p-5 rounded-3xl relative transition-all flex items-center gap-3.5 sm:gap-5 fade-in" style="animation-delay: ${index * 0.04}s">
        ${rankBadge}
        ${avatarHtml}
        <div class="flex-1 min-w-0">
          <div class="flex justify-between items-baseline gap-2 mb-2">
            <div class="truncate">
              ${numTag}
              <span class="text-sm sm:text-xl ${textNameColor}">${escapeHTML(item.name)}</span>
            </div>
            <div class="text-right shrink-0">
              <span class="text-xl sm:text-3xl font-extrabold ${textScoreColor}">${displayCount}</span>
              <span class="text-[10px] font-semibold text-zinc-400 ml-0.5">คะแนน</span>
            </div>
          </div>
          <div class="flex items-center gap-3">
            <div class="w-full bg-zinc-100 rounded-full h-2.5 sm:h-3 overflow-hidden">
              <div class="${barColor} h-full rounded-full bar-animate" style="width: ${barWidthPercent}%"></div>
            </div>
            <div class="text-xs sm:text-sm font-extrabold ${textScoreColor} w-14 text-right shrink-0">${displayPercent}%</div>
          </div>
        </div>
      </div>
    `
    );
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

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initCustomDropdownEngine();

  document.getElementById('campaignSelect')?.addEventListener('change', (e) => {
    if (e.target.value) {
      selectedCampaignId = e.target.value;
      renderSelectedCampaign();
    }
  });

  document.getElementById('imageModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'imageModal') closeImageModal();
  });
  document
    .getElementById('btnCloseImageModal')
    ?.addEventListener('click', closeImageModal);

  document.getElementById('resultsContainer')?.addEventListener('click', (e) => {
    const imgTrigger = e.target.closest('[data-action="open-image"]');
    if (imgTrigger) {
      openImageModal(imgTrigger.dataset.src);
    }
  });

  fetchPublicResults();
  pollTimer = setInterval(() => {
    if (!document.hidden) fetchPublicResults();
  }, POLL_INTERVAL_MS);
});