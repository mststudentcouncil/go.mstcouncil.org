/**
 * @file admission-scoring.main.js
 * @description Entry Point สำหรับหน้าให้คะแนนสัมภาษณ์ (/admission/scoring.html)
 * รองรับตารางสัมภาษณ์หลายวัน, ข้าม/สลับคิวได้อิสระ, แสดงรูปถ่าย+เวลาสัมภาษณ์, คำนวณคะแนนรวมสด
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { AdmissionService } from '../services/admission.service.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { escapeHTML, createSafeElement, clearElement, safeSetText } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  setBtnLoading,
  resetBtnLoading,
  isJwtExpired,
  initWebViewGuard
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const SCORING_CRITERIA = Object.freeze([
  { id: 's1', label: '1. การแต่งกาย', maxScore: 10, icon: 'fa-shirt' },
  { id: 's2', label: '2. บุคลิกภาพและการพูด', maxScore: 15, icon: 'fa-user-tie' },
  { id: 's3', label: '3. ทัศนคติ', maxScore: 20, icon: 'fa-lightbulb' },
  { id: 's4', label: '4. ภาวะผู้นำ', maxScore: 15, icon: 'fa-users' },
  { id: 's5', label: '5. การแก้ปัญหา', maxScore: 15, icon: 'fa-puzzle-piece' },
  { id: 's6', label: '6. ความรับผิดชอบ', maxScore: 15, icon: 'fa-clipboard-check' },
  { id: 's7', label: '7. การใช้คอมพิวเตอร์', maxScore: 10, icon: 'fa-laptop-code' }
]);

let allPendingQueue = [];
let activeDayFilter = 'all';
let selectedAppNumber = '';
let currentUserEmail = '';
let scoredCountVal = 0;
let defaultLocationText = '';

function updateClock() {
  const timeEl = document.getElementById('currentTime');
  if (!timeEl) return;
  safeSetText(
    timeEl,
    new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
}

function showLoginLoader() {
  document.getElementById('loginActions')?.classList.add('hidden');
  const loader = document.getElementById('loginLoader');
  if (loader) {
    loader.classList.remove('hidden');
    loader.classList.add('flex');
  }
  document.getElementById('loginError')?.classList.add('hidden');
}

function hideLoginLoader() {
  document.getElementById('loginActions')?.classList.remove('hidden');
  const loader = document.getElementById('loginLoader');
  if (loader) {
    loader.classList.add('hidden');
    loader.classList.remove('flex');
  }
}

function forceBounceToJudgeLogin(msg) {
  AdminSSO.clearSession();
  document.getElementById('scoringSection')?.classList.add('hidden');
  document.getElementById('guidelineSection')?.classList.add('hidden');
  document.getElementById('loginError')?.classList.add('hidden');
  document.getElementById('loginSection')?.classList.remove('hidden');
  hideLoginLoader();
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: msg || 'กรุณาเข้าสู่ระบบด้วยอีเมล @mst.ac.th ใหม่อีกครั้ง',
    confirmButtonColor: '#6A1B9A'
  });
}

function getFilteredQueue() {
  if (activeDayFilter === 'all') return allPendingQueue;
  return allPendingQueue.filter((q) => q.interviewSlot?.date === activeDayFilter);
}

function getActiveCandidateIndex() {
  const list = getFilteredQueue();
  if (list.length === 0) return -1;
  const foundIdx = list.findIndex((q) => q.appNumber === selectedAppNumber);
  if (foundIdx !== -1) return foundIdx;
  selectedAppNumber = list[0].appNumber;
  return 0;
}

function getActiveCandidate() {
  const list = getFilteredQueue();
  const idx = getActiveCandidateIndex();
  return idx >= 0 ? list[idx] : null;
}

function updateLiveScoreSummary() {
  let filled = 0;
  let total = 0;
  SCORING_CRITERIA.forEach((c) => {
    const raw = document.getElementById(c.id)?.value;
    if (raw !== undefined && raw !== '') {
      const n = Number.parseInt(raw, 10);
      if (!Number.isNaN(n)) {
        filled += 1;
        total += n;
      }
    }
  });
  safeSetText(document.getElementById('filledCriteriaCount'), String(filled));
  safeSetText(document.getElementById('liveTotalScore'), String(total));
}

function resetScoringSelects() {
  document.querySelectorAll('#scoringForm select').forEach((selectEl) => {
    selectEl.value = '';
    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
  });
  updateLiveScoreSummary();
}

function initScoringFormDOM() {
  const container = document.getElementById('formContainer');
  if (!container) return;
  clearElement(container);

  const fragment = document.createDocumentFragment();

  SCORING_CRITERIA.forEach((criterion) => {
    const box = createSafeElement('div', { classes: ['score-box'] });

    const labelEl = createSafeElement('label', {
      classes: ['block', 'text-sm', 'font-bold', 'text-gray-700', 'mb-3', 'flex', 'justify-between', 'items-center', 'gap-2'],
      attributes: { for: criterion.id }
    });

    const leftSpan = createSafeElement('span');
    const iconEl = createSafeElement('i', {
      classes: ['fa-solid', criterion.icon, 'text-[#4C1D95]', 'w-5']
    });
    leftSpan.appendChild(iconEl);
    leftSpan.appendChild(document.createTextNode(` ${criterion.label}`));

    const maxBadge = createSafeElement('span', {
      classes: ['text-[11px]', 'bg-zinc-100', 'text-zinc-800', 'px-2.5', 'py-0.5', 'rounded-full', 'border', 'border-zinc-200', 'shrink-0', 'font-bold'],
      text: `เต็ม ${criterion.maxScore}`
    });

    labelEl.append(leftSpan, maxBadge);

    const selectEl = createSafeElement('select', {
      classes: ['input-clean', 'cursor-pointer', 'bg-white', 'text-sm', 'py-2.5'],
      attributes: { id: criterion.id }
    });

    const defaultOpt = createSafeElement('option', {
      text: '-- เลือกคะแนน --',
      attributes: { value: '', disabled: 'disabled', selected: 'selected' }
    });
    selectEl.appendChild(defaultOpt);

    for (let score = criterion.maxScore; score >= 0; score--) {
      selectEl.appendChild(
        createSafeElement('option', {
          text: `${score} คะแนน`,
          attributes: { value: String(score) }
        })
      );
    }

    box.append(labelEl, selectEl);
    fragment.appendChild(box);
  });

  container.appendChild(fragment);
  updateLiveScoreSummary();
}

function renderDayFilterPills() {
  const uniqueDayMap = new Map();
  allPendingQueue.forEach((q) => {
    if (q.interviewSlot?.date && !q.interviewSlot.isOverflow) {
      if (!uniqueDayMap.has(q.interviewSlot.date)) {
        uniqueDayMap.set(q.interviewSlot.date, {
          date: q.interviewSlot.date,
          dayIndex: q.interviewSlot.dayIndex || uniqueDayMap.size + 1,
          dateThai: q.interviewSlot.dateThai || q.interviewSlot.date,
          count: 0
        });
      }
      uniqueDayMap.get(q.interviewSlot.date).count += 1;
    }
  });

  const days = Array.from(uniqueDayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  if (activeDayFilter !== 'all' && !uniqueDayMap.has(activeDayFilter)) {
    activeDayFilter = 'all';
  }

  const buildPillsHtml = () => {
    let html = `<button type="button" data-score-day="all" class="px-3 py-1 rounded-full text-xs font-bold border transition ${
      activeDayFilter === 'all'
        ? 'bg-zinc-950 text-white border-zinc-950'
        : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-950'
    }">ทุกวัน (${allPendingQueue.length})</button>`;

    days.forEach((d) => {
      const isAct = activeDayFilter === d.date;
      const shortLabel = d.dateThai.replace(/^วัน[^\s]+\s*/, '');
      html += `<button type="button" data-score-day="${escapeHTML(d.date)}" class="px-3 py-1 rounded-full text-xs font-bold border transition ${
        isAct
          ? 'bg-zinc-950 text-white border-zinc-950'
          : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-950'
      }">วันที่ ${d.dayIndex}: ${escapeHTML(shortLabel)} (${d.count})</button>`;
    });
    return html;
  };

  const wrap = document.getElementById('scoringDayFilterWrap');
  const mainPills = document.getElementById('scoringDayFilterPills');
  const queuePills = document.getElementById('queueViewDayPills');

  if (days.length > 0) {
    wrap?.classList.remove('hidden');
    wrap?.classList.add('flex');
    const pillsHtml = buildPillsHtml();
    if (mainPills) mainPills.innerHTML = pillsHtml;
    if (queuePills) queuePills.innerHTML = pillsHtml;
  } else {
    wrap?.classList.add('hidden');
    wrap?.classList.remove('flex');
    if (mainPills) mainPills.innerHTML = '';
    if (queuePills) queuePills.innerHTML = '';
  }
}

function loadCandidate() {
  renderDayFilterPills();

  const list = getFilteredQueue();
  const idx = getActiveCandidateIndex();
  const candidate = idx >= 0 ? list[idx] : null;

  safeSetText(document.getElementById('remainingQueue'), String(list.length));
  safeSetText(document.getElementById('scoredCountDisplay'), String(scoredCountVal));

  const queueIdxEl = document.getElementById('currentQueueIndex');
  const infoCardEl = document.getElementById('candidateInfoCard');
  const formEl = document.getElementById('scoringForm');
  const actionBtnsEl = document.getElementById('actionButtons');
  const noQueueEl = document.getElementById('noQueueMessage');
  const showAllBtn = document.getElementById('btnShowAllDaysFromEmpty');

  if (!candidate) {
    safeSetText(queueIdxEl, '-');
    infoCardEl?.classList.add('hidden');
    formEl?.classList.add('hidden');
    actionBtnsEl?.classList.add('hidden');
    noQueueEl?.classList.remove('hidden');
    if (activeDayFilter !== 'all' && allPendingQueue.length > 0) {
      safeSetText(document.getElementById('noQueueTitle'), 'ประเมินรอบวันนี้ครบแล้ว');
      safeSetText(
        document.getElementById('noQueueSub'),
        `ยังมีผู้สมัครรอประเมินในวันอื่นอีก ${allPendingQueue.length} คิว`
      );
      showAllBtn?.classList.remove('hidden');
    } else {
      safeSetText(document.getElementById('noQueueTitle'), 'ประเมินครบทุกคิวแล้ว');
      safeSetText(
        document.getElementById('noQueueSub'),
        'ขอขอบคุณคณะกรรมการที่ให้ความร่วมมือในการสัมภาษณ์ แอดมินสามารถกด "ประมวลผลคะแนน" ใน Step 5 ได้ทันที'
      );
      showAllBtn?.classList.add('hidden');
    }
    return;
  }

  infoCardEl?.classList.remove('hidden');
  formEl?.classList.remove('hidden');
  actionBtnsEl?.classList.remove('hidden');
  noQueueEl?.classList.add('hidden');

  const queueDisplay = candidate.queueNumber
    ? `Q-${String(candidate.queueNumber).padStart(3, '0')}`
    : `คนที่ ${idx + 1}`;

  safeSetText(queueIdxEl, queueDisplay);
  safeSetText(document.getElementById('candidateQueuePill'), queueDisplay);

  const posPill = document.getElementById('candidatePositionPill');
  if (posPill) {
    const isPres = candidate.position === 'ประธานนักเรียน';
    posPill.className = isPres
      ? 'inline-flex items-center gap-1.5 bg-amber-100 text-amber-900 text-xs font-black px-3 py-1 rounded-full border border-amber-300'
      : 'inline-flex items-center gap-1.5 bg-white text-purple-800 text-xs font-bold px-3 py-1 rounded-full border border-purple-200';
    posPill.innerHTML = `<i class="fa-solid ${isPres ? 'fa-crown text-mstPurple' : 'fa-microphone-lines text-purple-500'}"></i> ${escapeHTML(candidate.position || 'ผู้รับการสัมภาษณ์')}`;
  }

  const photoEl = document.getElementById('candidatePhoto');
  if (photoEl) {
    const safePhoto =
      candidate.photoUrl && (/^https?:\/\//i.test(candidate.photoUrl) || candidate.photoUrl.startsWith('/'))
        ? candidate.photoUrl
        : '/logo.webp';
    photoEl.src = safePhoto;
  }

  safeSetText(document.getElementById('candidateName'), candidate.name || '-');
  safeSetText(document.getElementById('candidateAppNumber'), candidate.appNumber || '-');
  safeSetText(document.getElementById('candidateRoom'), candidate.room || '-');

  const partyWrap = document.getElementById('candidatePartyWrap');
  const hasParty = Boolean(candidate.party && candidate.party !== '-');
  partyWrap?.classList.toggle('hidden', !hasParty);
  if (hasParty) safeSetText(document.getElementById('candidateParty'), candidate.party);

  const slotBanner = document.getElementById('candidateSlotBanner');
  const slot = candidate.interviewSlot;
  if (slotBanner) {
    if (slot && !slot.isOverflow) {
      safeSetText(document.getElementById('candidateSlotDate'), slot.dateThai || slot.date || '-');
      safeSetText(document.getElementById('candidateSlotTime'), slot.timeRange || '-');
      const loc = slot.location || defaultLocationText || '';
      const locWrap = document.getElementById('candidateSlotLocWrap');
      locWrap?.classList.toggle('hidden', !loc);
      if (loc) safeSetText(document.getElementById('candidateSlotLocation'), loc);
      slotBanner.classList.remove('hidden');
      slotBanner.classList.add('flex');
    } else {
      slotBanner.classList.add('hidden');
      slotBanner.classList.remove('flex');
    }
  }

  const prevBtn = document.getElementById('btnPrevCandidate');
  const nextBtn = document.getElementById('btnNextCandidate');
  if (prevBtn) prevBtn.disabled = list.length <= 1;
  if (nextBtn) nextBtn.disabled = list.length <= 1;

  resetScoringSelects();
}

function renderQueueFullView() {
  const container = document.getElementById('queueListContainer');
  if (!container) return;

  const kw = (document.getElementById('queueSearchInput')?.value || '').trim().toLowerCase();
  const baseList = getFilteredQueue();
  const filtered = baseList.filter((q) => {
    if (!kw) return true;
    const qNum = q.queueNumber ? `q-${String(q.queueNumber).padStart(3, '0')}` : '';
    return `${qNum} ${q.name || ''} ${q.room || ''} ${q.appNumber || ''} ${q.party || ''}`
      .toLowerCase()
      .includes(kw);
  });

  if (filtered.length === 0) {
    container.innerHTML =
      '<div class="glass-card rounded-2xl p-10 text-center text-gray-500 font-bold text-sm">ไม่พบรายชื่อคิวที่ตรงกับเงื่อนไข</div>';
    return;
  }

  container.innerHTML = filtered
    .map((q) => {
      const isCurrent = q.appNumber === selectedAppNumber;
      const qNumStr = q.queueNumber ? `Q-${String(q.queueNumber).padStart(3, '0')}` : '-';
      const slot = q.interviewSlot;
      const slotLine =
        slot && !slot.isOverflow
          ? `<p class="text-[11px] font-bold text-blue-700 mt-1"><i class="fa-regular fa-clock mr-1"></i>${escapeHTML(slot.dateThai)} • ${escapeHTML(slot.timeRange)}</p>`
          : '';
      const safeApp = escapeHTML(q.appNumber);

      return `
        <button type="button" data-select-app="${safeApp}"
          class="w-full text-left p-4 rounded-2xl border transition flex items-center justify-between gap-3 cursor-pointer ${
            isCurrent
              ? 'bg-zinc-50 border-zinc-950 ring-2 ring-zinc-950/10'
              : 'bg-white border-zinc-200 hover:border-zinc-950'
          }">
          <div class="flex items-center gap-3.5 min-w-0 flex-1">
            <div class="w-14 h-11 rounded-xl flex items-center justify-center font-extrabold font-mono text-xs shrink-0 ${
              isCurrent ? 'bg-zinc-950 text-white' : 'bg-zinc-100 text-zinc-900 border border-zinc-200'
            }">${escapeHTML(qNumStr)}</div>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-extrabold text-zinc-950 truncate">${escapeHTML(q.name || '-')}</p>
              <p class="text-xs text-zinc-500 truncate mt-0.5">
                ห้อง ${escapeHTML(q.room || '-')} · ${safeApp} ${q.position === 'ประธานนักเรียน' ? '· ประธานฯ' : ''}
              </p>
              ${slotLine}
            </div>
          </div>
          <span class="text-xs px-3.5 py-1.5 rounded-full font-bold shrink-0 ${
            isCurrent ? 'bg-zinc-950 text-white' : 'bg-zinc-100 text-zinc-700'
          }">
            ${isCurrent ? 'กำลังประเมิน' : 'เลือกคิวนี้'}
          </span>
        </button>`;
    })
    .join('');
}

function toggleQueueFullView(showQueue) {
  document.getElementById('scoringMainView')?.classList.toggle('hidden', showQueue);
  document.getElementById('queueFullView')?.classList.toggle('hidden', !showQueue);
  if (showQueue) {
    renderDayFilterPills();
    renderQueueFullView();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function fetchQueueData(showInitialFlow = false, refreshBtn = null) {
  if (showInitialFlow) showLoginLoader();
  if (refreshBtn) setBtnLoading(refreshBtn, '');

  try {
    const res = await AdmissionService.callJudgeApi({
      action: 'getInterviewQueue',
      email: currentUserEmail
    });

    if (res.isSessionExpired) {
      forceBounceToJudgeLogin(res.message);
      return;
    }

    if (res.status === 'error') {
      if (showInitialFlow) {
        sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_LOGIN);
        sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_TOKEN);
        hideLoginLoader();
        safeSetText(document.getElementById('loginErrorText'), res.message || 'บัญชีนี้ไม่มีสิทธิ์เข้าถึง');
        document.getElementById('loginError')?.classList.remove('hidden');
      } else {
        window.Swal?.fire('เกิดข้อผิดพลาด', res.message || 'ไม่สามารถโหลดคิวได้', 'error');
      }
      return;
    }

    safeSetText(document.getElementById('judgeNameDisplay'), res.judgeName || currentUserEmail);
    safeSetText(document.getElementById('judgeNameMobile'), `กรรมการ: ${res.judgeName || currentUserEmail}`);
    safeSetText(document.getElementById('scoringYearBadge'), `ปี ${res.academicYear || '2569'}`);

    scoredCountVal = Number(res.scoredCount) || 0;
    defaultLocationText = res.defaultLocation || '';
    allPendingQueue = Array.isArray(res.queue) ? res.queue : [];

    if (showInitialFlow) {
      document.getElementById('loginSection')?.classList.add('hidden');
      document.getElementById('guidelineSection')?.classList.remove('hidden');
      initScoringFormDOM();
    }

    loadCandidate();
    if (!document.getElementById('queueFullView')?.classList.contains('hidden')) {
      renderQueueFullView();
    }

    if (refreshBtn) {
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: `อัปเดตคิวล่าสุดแล้ว (${allPendingQueue.length} คิว)`,
        showConfirmButton: false,
        timer: 1400
      });
    }
  } catch {
    if (showInitialFlow) {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_LOGIN);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_TOKEN);
      hideLoginLoader();
      safeSetText(document.getElementById('loginErrorText'), 'ระบบเครือข่ายขัดข้อง กรุณาลองใหม่');
      document.getElementById('loginError')?.classList.remove('hidden');
    } else {
      window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
    }
  } finally {
    if (refreshBtn) resetBtnLoading(refreshBtn);
  }
}

async function sendScoreToBackend(scores, actionType, btn) {
  const candidate = getActiveCandidate();
  if (!candidate) return;

  setBtnLoading(btn, actionType === 'submitScore' ? 'กำลังบันทึก...' : 'กำลังดำเนินการ...');
  try {
    const payload = {
      action: actionType,
      email: currentUserEmail,
      appNumber: candidate.appNumber,
      ...(actionType === 'submitScore' ? { scores } : {})
    };

    const res = await AdmissionService.callJudgeApi(payload);
    if (res.isSessionExpired) {
      forceBounceToJudgeLogin(res.message);
      return;
    }

    if (res.status === 'success') {
      const listBefore = getFilteredQueue();
      const prevIdx = listBefore.findIndex((q) => q.appNumber === candidate.appNumber);

      allPendingQueue = allPendingQueue.filter((q) => q.appNumber !== candidate.appNumber);
      if (actionType === 'submitScore') scoredCountVal += 1;

      const listAfter = getFilteredQueue();
      if (listAfter.length > 0) {
        const nextCandidate = listAfter[Math.min(Math.max(prevIdx, 0), listAfter.length - 1)];
        selectedAppNumber = nextCandidate.appNumber;
      } else {
        selectedAppNumber = '';
      }

      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: actionType === 'markAbsent' ? 'บันทึกสถานะขาดสอบแล้ว' : `บันทึกสำเร็จ (รวม ${res.total} คะแนน)`,
        showConfirmButton: false,
        timer: 1600
      });

      loadCandidate();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.Swal?.fire('เกิดข้อผิดพลาด', res.message || 'ไม่สามารถบันทึกได้', 'error');
    }
  } catch {
    window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  } finally {
    resetBtnLoading(btn);
  }
}

async function handlePrepareScoreSubmit(btn) {
  const candidate = getActiveCandidate();
  if (!candidate) return;

  const scores = {};
  let totalScore = 0;
  for (const item of SCORING_CRITERIA) {
    const val = Number.parseInt(document.getElementById(item.id)?.value || '', 10);
    if (Number.isNaN(val) || val < 0 || val > item.maxScore) {
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'warning',
        title: `กรุณาให้คะแนนข้อ ${item.label} ให้ครบถ้วน`,
        showConfirmButton: false,
        timer: 2000
      });
      return;
    }
    scores[item.id] = val;
    totalScore += val;
  }

  const qLabel = candidate.queueNumber ? `Q-${String(candidate.queueNumber).padStart(3, '0')}` : '';
  const cf = await window.Swal?.fire({
    title: 'ยืนยันบันทึกคะแนน?',
    html: `<div class="text-sm text-gray-700 space-y-1.5 mt-1">
      <p class="font-black text-purple-900">${escapeHTML(qLabel)} • ${escapeHTML(candidate.name)}</p>
      <p class="text-xs text-gray-500">ห้อง ${escapeHTML(candidate.room || '-')} (${escapeHTML(candidate.appNumber)})</p>
      <div class="mt-2 bg-purple-50 border border-purple-200 rounded-xl py-2 px-4 inline-block font-mono text-xl font-black text-purple-800">${totalScore} / 100 คะแนน</div>
    </div>`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#6D28D9',
    cancelButtonColor: '#94a3b8',
    confirmButtonText: 'ยืนยันบันทึก',
    cancelButtonText: 'ตรวจสอบอีกครั้ง',
    customClass: { confirmButton: 'rounded-xl font-bold', cancelButton: 'rounded-xl font-bold' }
  });

  if (cf?.isConfirmed) {
    await sendScoreToBackend(scores, 'submitScore', btn);
  }
}

function handleMarkAbsent(btn) {
  const candidate = getActiveCandidate();
  if (!candidate) return;

  window.Swal?.fire({
    title: 'ยืนยันขาดสอบ?',
    html: `<p class="text-sm text-gray-600">ระบบจะตัดคิว <b>${escapeHTML(candidate.name)}</b> (${escapeHTML(candidate.appNumber)}) ออกจากรอบสัมภาษณ์ทันที</p>`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#94a3b8',
    confirmButtonText: 'ยืนยันขาดสอบ',
    cancelButtonText: 'ยกเลิก',
    customClass: { confirmButton: 'rounded-xl font-bold', cancelButton: 'rounded-xl font-bold' }
  }).then((result) => {
    if (result.isConfirmed) {
      sendScoreToBackend({}, 'markAbsent', btn);
    }
  });
}

function showJudgeGuideModal() {
  window.Swal?.fire({
    title: '<strong class="text-blue-700 text-lg">คู่มือการใช้งานสำหรับกรรมการ</strong>',
    html: `
      <div class="text-left text-xs text-gray-700 space-y-3 mt-2 max-h-[60vh] overflow-y-auto custom-scrollbar pr-1 leading-relaxed">
        <div class="bg-gray-50 p-3 rounded-xl border border-gray-200">
          <h4 class="font-bold text-gray-800 mb-1"><i class="fa-solid fa-right-to-bracket text-blue-500 w-5"></i> 1. การเข้าสู่ระบบ</h4>
          <p>ล็อกอินด้วยบัญชี @mst.ac.th ที่แอดมินเพิ่มสิทธิ์ไว้ในระบบรับสมัคร (Step 4)</p>
        </div>
        <div class="bg-gray-50 p-3 rounded-xl border border-gray-200">
          <h4 class="font-bold text-gray-800 mb-1"><i class="fa-solid fa-calendar-days text-purple-500 w-5"></i> 2. กรองวันและสลับคิว</h4>
          <p>สามารถเลือกกรองคิวตามวันสัมภาษณ์ หรือกดปุ่ม <b>"เช็ค / สลับคิวทั้งหมด"</b> เพื่อแตะข้ามไปให้คะแนนผู้สมัครคนอื่นก่อนได้ทันทีหากคิวก่อนหน้ายังมาไม่ถึง</p>
        </div>
        <div class="bg-gray-50 p-3 rounded-xl border border-gray-200">
          <h4 class="font-bold text-gray-800 mb-1"><i class="fa-solid fa-star text-amber-500 w-5"></i> 3. การให้คะแนน 7 ด้าน (100 คะแนน)</h4>
          <p>เลือกคะแนนให้ครบทุกด้าน ระบบจะรวมคะแนนสดให้ตรวจสอบก่อนกดยืนยันบันทึก</p>
        </div>
        <div class="bg-red-50 p-3 rounded-xl border border-red-200">
          <h4 class="font-bold text-red-700 mb-1"><i class="fa-solid fa-user-xmark text-red-500 w-5"></i> 4. กรณีผู้สมัครขาดสอบ</h4>
          <p class="text-red-600">หากผู้สมัครไม่ปรากฏตัวตามนัด ให้กดปุ่ม <b>"ขาดสอบ"</b> ระบบจะปรับสถานะเป็นขาดสอบและเลื่อนไปยังคิวถัดไปทันที</p>
        </div>
      </div>`,
    confirmButtonColor: '#1d4ed8',
    confirmButtonText: 'ปิดหน้าต่าง',
    width: '500px'
  });
}

window.handleJudgeLogin = (response) => {
  try {
    const session = AdminSSO.saveToken(response?.credential);
    currentUserEmail = session.email;
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_LOGIN, session.email);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_TOKEN, session.idToken);
    fetchQueueData(true);
  } catch (err) {
    safeSetText(document.getElementById('loginErrorText'), err?.message || 'กรุณาใช้อีเมล @mst.ac.th เท่านั้น');
    document.getElementById('loginError')?.classList.remove('hidden');
  }
};

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();

  updateClock();
  setInterval(updateClock, 1000);

  // ป้องกันรูปถ่ายเสียโดยไม่ใช้ inline onerror
  document.getElementById('candidatePhoto')?.addEventListener('error', function () {
    if (!this.src.endsWith('/logo.webp')) this.src = '/logo.webp';
  });

  document.getElementById('btnShowJudgeGuide')?.addEventListener('click', showJudgeGuideModal);

  document.getElementById('btnStartScoring')?.addEventListener('click', function () {
    setBtnLoading(this, 'กำลังเข้าสู่ห้องให้คะแนน...');
    setTimeout(() => {
      resetBtnLoading(this);
      document.getElementById('guidelineSection')?.classList.add('hidden');
      document.getElementById('scoringSection')?.classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 220);
  });

  document.getElementById('btnRefreshQueue')?.addEventListener('click', function () {
    fetchQueueData(false, this);
  });

  document.getElementById('btnLogoutJudge')?.addEventListener('click', () => {
    window.Swal?.fire({
      title: 'ยืนยันการออกจากระบบ',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#dc2626',
      confirmButtonText: 'ออกจากระบบ',
      cancelButtonText: 'ยกเลิก'
    }).then((r) => {
      if (r.isConfirmed) {
        AdminSSO.clearSession();
        window.location.reload();
      }
    });
  });

  // เลื่อนคิวก่อนหน้า / ข้ามคิว
  document.getElementById('btnPrevCandidate')?.addEventListener('click', () => {
    const list = getFilteredQueue();
    if (list.length <= 1) return;
    const idx = getActiveCandidateIndex();
    selectedAppNumber = list[(idx - 1 + list.length) % list.length].appNumber;
    loadCandidate();
  });

  document.getElementById('btnNextCandidate')?.addEventListener('click', () => {
    const list = getFilteredQueue();
    if (list.length <= 1) return;
    const idx = getActiveCandidateIndex();
    selectedAppNumber = list[(idx + 1) % list.length].appNumber;
    loadCandidate();
  });

  // กรองตามวันสัมภาษณ์ (ใช้ได้ทั้งหน้าหลักและหน้าเช็คคิว)
  const handleDayFilterClick = (e) => {
    const btn = e.target.closest('button[data-score-day]');
    if (!btn) return;
    activeDayFilter = btn.dataset.scoreDay || 'all';
    selectedAppNumber = '';
    loadCandidate();
    if (!document.getElementById('queueFullView')?.classList.contains('hidden')) {
      renderQueueFullView();
    }
  };
  document.getElementById('scoringDayFilterPills')?.addEventListener('click', handleDayFilterClick);
  document.getElementById('queueViewDayPills')?.addEventListener('click', handleDayFilterClick);

  document.getElementById('btnShowAllDaysFromEmpty')?.addEventListener('click', () => {
    activeDayFilter = 'all';
    selectedAppNumber = '';
    loadCandidate();
  });

  // หน้าเช็คคิวเต็มจอ (สลับคิวได้ทันที)
  document.getElementById('btnShowQueueView')?.addEventListener('click', () => toggleQueueFullView(true));
  document.getElementById('btnBackToScoring')?.addEventListener('click', () => toggleQueueFullView(false));
  document.getElementById('queueSearchInput')?.addEventListener('input', renderQueueFullView);

  document.getElementById('queueListContainer')?.addEventListener('click', (e) => {
    const rowBtn = e.target.closest('button[data-select-app]');
    if (!rowBtn) return;
    selectedAppNumber = rowBtn.dataset.selectApp || '';
    toggleQueueFullView(false);
    loadCandidate();
  });

  // คำนวณคะแนนรวมสดเมื่อเปลี่ยนค่า Dropdown
  document.getElementById('scoringForm')?.addEventListener('change', (e) => {
    if (e.target.tagName === 'SELECT') updateLiveScoreSummary();
  });

  document.getElementById('btnAbsent')?.addEventListener('click', function () {
    handleMarkAbsent(this);
  });
  document.getElementById('btnSubmit')?.addEventListener('click', function () {
    handlePrepareScoreSubmit(this);
  });

  // ซิงค์เซสชัน SSO อัตโนมัติ
  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_LOGIN, ssoSession.email);
    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_TOKEN, ssoSession.idToken);
  }

  const savedJudge = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_LOGIN);
  const savedToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_TOKEN);

  if (savedJudge && savedToken && !isJwtExpired(savedToken)) {
    currentUserEmail = savedJudge;
    fetchQueueData(true);
  } else {
    const hadToken = Boolean(savedToken);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_LOGIN);
    sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.JUDGE_TOKEN);
    if (hadToken) forceBounceToJudgeLogin();
  }
});