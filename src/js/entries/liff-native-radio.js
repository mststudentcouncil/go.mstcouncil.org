/**
 * @file liff-native-radio.js
 * @description โมดูลขอเพลงเสียงตามสาย Smart Radio (Full-Featured Native View ใน MSTSC CONNECT)
 * แก้บั๊กขนาดรูปปกบน Tailwind v3 (w-13 -> w-14), คืนข้อความทางการครบทุกขั้นตอน และป้องกันกดส่ง/โหวตซ้ำ
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  getAppState,
  hideAppLoader,
  navigateToView,
  registerNativeViewController,
  saveUnifiedUser,
  showAppLoader,
  triggerHaptic
} from './liff-richmenu.main.js';

const API_BASE_URL = ENV_CONFIG.ENDPOINTS.RADIO;

let selectedTrack = null;
let searchedTracksCache = [];
let radioPollTimer = null;
let radioLoadedOnce = false;

function sanitizeAlbumArtUrl(url) {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) {
    return escapeHTML(s);
  }
  return '/logo.webp';
}

async function radioApiCall(payload) {
  const { lineAccessToken } = getAppState();
  const sep = API_BASE_URL.includes('?') ? '&' : '?';
  const res = await fetch(`${API_BASE_URL}${sep}t=${Date.now()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      lineAccessToken: lineAccessToken || ''
    })
  });
  return res.json();
}

function getPublicRequesterLabel(item) {
  if (!item) return 'ผู้ไม่ประสงค์ออกนาม';
  const isAnon =
    item.isAnonymous === true || String(item.isAnonymous).toLowerCase() === 'true';
  return isAnon ? 'ผู้ไม่ประสงค์ออกนาม' : item.requesterName || 'นักเรียน';
}

function showRadioSubScreen(subId) {
  ['rd_gateScreen', 'rd_loadingScreen', 'rd_homeScreen', 'rd_requestScreen'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const isAct = id === subId;
    el.classList.toggle('hidden', !isAct);
    el.classList.toggle('flex', isAct);
  });

  const scrollBox = document.getElementById('mainScrollContainer');
  if (scrollBox) scrollBox.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderStationStatus(st) {
  if (!st) return;
  const { currentUser } = getAppState();
  const badge = document.getElementById('rd_stationStatusBadge');
  const btn = document.getElementById('rd_btnOpenSongRequest');

  safeSetText(document.getElementById('rd_stationReasonText'), st.statusReason || '-');
  safeSetText(
    document.getElementById('rd_stationQuotaText'),
    `${st.currentCount || 0} / ${st.dailyQuota || 20} เพลง`
  );

  const pct = Math.min(
    100,
    Math.round(((st.currentCount || 0) / (st.dailyQuota || 20)) * 100)
  );
  const progBar = document.getElementById('rd_quotaProgressBar');
  if (progBar) progBar.style.width = `${pct}%`;

  const isAlumniRole = Boolean(
    currentUser &&
      (currentUser.canRequestSong === false ||
        /^(Alumni|ALUMNI|SC_Alumni)$/i.test(currentUser.role))
  );

  if (badge) {
    if (st.isOpen) {
      badge.className =
        'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-700 border border-emerald-200 shrink-0 flex items-center gap-1';
      badge.innerHTML =
        '<i class="fa-solid fa-circle text-[6px] animate-ping"></i> เปิดรับเพลง';
    } else {
      badge.className =
        'px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-600 border border-rose-200 shrink-0 flex items-center gap-1';
      badge.innerHTML = '<i class="fa-solid fa-lock text-[7px]"></i> ปิดรับเพลง';
    }
  }

  if (!btn) return;
  if (isAlumniRole) {
    btn.disabled = false;
    btn.className =
      'bg-purple-50 hover:bg-purple-100 text-mstPurple font-black px-3.5 py-3 rounded-2xl text-[11px] shrink-0 flex items-center gap-1.5 border border-purple-200 transition cursor-pointer';
    btn.innerHTML = '<i class="fa-solid fa-user-graduate text-amber-500"></i> โหมดศิษย์เก่า';
  } else if (st.isOpen) {
    btn.disabled = false;
    btn.className =
      'bg-mstYellow hover:bg-amber-400 text-mstDark font-black px-4 py-3 rounded-2xl text-xs shrink-0 flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer';
    btn.innerHTML = '<i class="fa-solid fa-plus-circle text-sm"></i> ขอเพลง';
  } else {
    btn.disabled = true;
    btn.className =
      'bg-gray-100 text-gray-400 border border-gray-200 font-black px-4 py-3 rounded-2xl text-xs shrink-0 flex items-center gap-1.5 opacity-60 cursor-not-allowed';
    btn.innerHTML = '<i class="fa-solid fa-plus-circle text-sm"></i> ขอเพลง';
  }
}

function renderTimeline(tl) {
  if (!tl) return;
  const npBox = document.getElementById('rd_nowPlayingBox');
  if (npBox) {
    if (tl.nowPlaying) {
      const np = tl.nowPlaying;
      const senderName = escapeHTML(getPublicRequesterLabel(np));
      const isAnon =
        np.isAnonymous === true || String(np.isAnonymous).toLowerCase() === 'true';
      const safeExtUrl = /^https?:\/\//i.test(String(np.externalUrl || '').trim())
        ? escapeHTML(String(np.externalUrl).trim())
        : '#';
      npBox.innerHTML = `
        <div class="flex items-start gap-3">
          <img src="${sanitizeAlbumArtUrl(np.albumArt)}" alt="Album Art" class="w-16 h-16 rounded-full object-cover border-2 border-mstPurple vinyl-spin shadow-md shrink-0 bg-white">
          <div class="min-w-0 flex-1 space-y-1">
            <p class="text-xs sm:text-sm font-black text-gray-900 leading-snug line-clamp-2 break-words">${escapeHTML(np.title)}</p>
            <p class="text-[11px] font-bold text-mstPurple truncate">${escapeHTML(np.artist)}</p>
            <div class="bg-purple-50/80 p-2.5 rounded-xl border border-purple-100 mt-1 text-xs">
              <p class="text-gray-700 font-semibold break-words leading-relaxed">
                <i class="fa-solid fa-quote-left text-mstPurple/40 mr-1"></i>${escapeHTML(np.message || '-')}
              </p>
              <div class="flex items-center justify-between gap-2 mt-1.5 pt-1.5 border-t border-purple-100/80 text-[10px] font-bold text-gray-500">
                <span class="truncate"><i class="fa-solid ${isAnon ? 'fa-user-secret text-mstPurple' : 'fa-user text-gray-400'} mr-1"></i>ขอโดย: ${senderName}</span>
                <a href="${safeExtUrl}" target="_blank" rel="noopener noreferrer" class="text-mstPurple font-black hover:underline shrink-0">
                  <i class="fa-brands fa-youtube mr-0.5"></i> ฟังเพลง
                </a>
              </div>
            </div>
          </div>
        </div>
      `;
    } else {
      npBox.innerHTML = `
        <div class="flex items-center gap-3 py-1">
          <div class="w-14 h-14 rounded-2xl bg-purple-50 border border-purple-100 flex items-center justify-center text-mstPurple shrink-0">
            <i class="fa-solid fa-compact-disc text-2xl"></i>
          </div>
          <div class="min-w-0 flex-1">
            <p class="text-xs font-black text-gray-800">ยังไม่มีเพลงที่กำลังเปิดในขณะนี้</p>
            <p class="text-[11px] font-medium text-gray-500 mt-0.5">สามารถกดขอเพลงหรือโหวตดันคิวเพลงด้านล่างได้เลย</p>
          </div>
        </div>
      `;
    }
  }

  const upList = tl.upNext || [];
  safeSetText(document.getElementById('rd_queueCountBadge'), String(upList.length));
  const qPanel = document.getElementById('rd_panelQueue');
  if (qPanel) {
    if (upList.length === 0) {
      qPanel.innerHTML = `
        <div class="bg-white p-8 rounded-[22px] text-center text-xs font-bold text-gray-400 border border-gray-100">
          <i class="fa-solid fa-music text-2xl mb-2 block opacity-40 text-mstPurple"></i>
          ยังไม่มีคิวเพลงที่รอเปิดในวันนี้
        </div>`;
    } else {
      qPanel.innerHTML = upList
        .map((item) => {
          const senderName = escapeHTML(getPublicRequesterLabel(item));
          const isAnon =
            item.isAnonymous === true || String(item.isAnonymous).toLowerCase() === 'true';
          const safeId = escapeHTML(item.id);
          return `
            <div class="bg-white p-3.5 rounded-[20px] shadow-[0_2px_10px_rgba(0,0,0,0.04)] border border-gray-100 space-y-2.5">
              <div class="flex items-start gap-2.5">
                <div class="w-8 h-8 rounded-xl bg-purple-100 text-mstPurple font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                  #${Number(item.queueOrder) || 0}
                </div>
                <img src="${sanitizeAlbumArtUrl(item.albumArt)}" alt="Art" class="w-14 h-12 rounded-xl object-cover shrink-0 border border-gray-100 bg-white">
                <div class="flex-1 min-w-0">
                  <p class="text-xs font-black text-gray-900 leading-snug line-clamp-2 break-words">${escapeHTML(item.title)}</p>
                  <p class="text-[11px] font-bold text-gray-500 truncate mt-0.5">
                    ${escapeHTML(item.artist)} • <span class="text-emerald-600">อีก ~${Number(item.estimatedWaitMin) || 0} นาที</span>
                  </p>
                </div>
                <button type="button" data-action="toggle-vote" data-id="${safeId}" class="px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 shrink-0 border transition active:scale-95 cursor-pointer ${
                  item.hasUpvoted
                    ? 'bg-pink-500 text-white border-pink-500 shadow-xs'
                    : 'bg-white text-gray-600 border-gray-200'
                }">
                  <i class="fa-solid fa-heart"></i> ${Number(item.upvotesCount) || 0}
                </button>
              </div>
              <div class="bg-slate-50 px-3 py-2 rounded-xl border border-gray-100 flex items-center justify-between gap-2 text-[11px]">
                <span class="text-gray-600 font-medium truncate min-w-0 flex-1">
                  <i class="fa-solid fa-comment-dots text-mstPurple/60 mr-1"></i>${escapeHTML(item.message || '-')}
                </span>
                <span class="text-[10px] font-bold text-gray-400 shrink-0 max-w-[45%] truncate">
                  <i class="fa-solid ${isAnon ? 'fa-user-secret text-mstPurple' : 'fa-user'} mr-1"></i>${senderName}
                </span>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  const pPanel = document.getElementById('rd_panelPlayed');
  if (pPanel) {
    if (!tl.playedList || tl.playedList.length === 0) {
      pPanel.innerHTML =
        '<div class="bg-white p-8 rounded-[22px] text-center text-xs font-bold text-gray-400 border border-gray-100">ยังไม่มีประวัติเพลงที่เปิดแล้วในวันนี้</div>';
    } else {
      pPanel.innerHTML = tl.playedList
        .map(
          (item) => `
          <div class="bg-white p-3 rounded-[20px] border border-gray-100 flex items-center justify-between gap-3 opacity-90">
            <div class="flex items-center gap-3 min-w-0 flex-1">
              <img src="${sanitizeAlbumArtUrl(item.albumArt)}" alt="Art" class="w-11 h-10 rounded-xl object-cover shrink-0 bg-white border border-gray-100">
              <div class="min-w-0 flex-1">
                <p class="text-xs font-bold text-gray-800 truncate">${escapeHTML(item.title)}</p>
                <p class="text-[10px] text-gray-500 truncate">${escapeHTML(item.artist)} • ${escapeHTML(getPublicRequesterLabel(item))}</p>
              </div>
            </div>
            <span class="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 shrink-0">
              <i class="fa-solid fa-circle-check mr-1"></i> เปิดแล้ว
            </span>
          </div>
        `
        )
        .join('');
    }
  }
}

function renderChart(list) {
  const cPanel = document.getElementById('rd_panelChart');
  if (!cPanel) return;
  if (!list || list.length === 0) {
    cPanel.innerHTML =
      '<div class="bg-white p-8 rounded-[22px] text-center text-xs font-bold text-gray-400 border border-gray-100">กำลังรวบรวมสถิติเพลงฮิตประจำสัปดาห์</div>';
    return;
  }
  cPanel.innerHTML = list
    .map(
      (item, idx) => `
      <div class="bg-white p-3.5 rounded-[20px] border border-gray-100 flex items-center gap-3">
        <div class="w-8 h-8 rounded-xl bg-mstYellow text-mstDark font-black text-xs flex items-center justify-center shrink-0">#${idx + 1}</div>
        <img src="${sanitizeAlbumArtUrl(item.albumArt)}" alt="Art" class="w-12 h-11 rounded-xl object-cover shrink-0 bg-white border border-gray-100">
        <div class="flex-1 min-w-0">
          <p class="text-xs font-black text-gray-800 truncate">${escapeHTML(item.title)}</p>
          <p class="text-[11px] text-gray-500 truncate">${escapeHTML(item.artist)}</p>
        </div>
        <span class="text-[11px] font-black text-mstPurple shrink-0"><i class="fa-solid fa-fire mr-1"></i>${Number(item.playCount) || 0} ครั้ง</span>
      </div>
    `
    )
    .join('');
}

function switchRadioTab(tab) {
  triggerHaptic('light');
  ['queue', 'played', 'chart'].forEach((t) => {
    const cap = t.charAt(0).toUpperCase() + t.slice(1);
    const btn = document.getElementById('rd_tabBtn' + cap);
    const panel = document.getElementById('rd_panel' + cap);
    if (btn) {
      btn.className =
        t === tab
          ? 'py-2 px-1 rounded-xl text-[11px] font-black bg-mstPurple text-white shadow-xs transition flex items-center justify-center gap-1 truncate cursor-pointer'
          : 'py-2 px-1 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1 truncate cursor-pointer';
    }
    if (panel) panel.classList.toggle('hidden', t !== tab);
  });
}

async function refreshRadioData(forceRefresh = false, showLoading = false) {
  const { currentUser, currentLang } = getAppState();
  if (!currentUser || !currentUser.std_id) {
    showRadioSubScreen('rd_gateScreen');
    return;
  }

  if (showLoading) {
    const isEn = currentLang === 'en';
    safeSetText(
      document.getElementById('rd_loadingTitle'),
      isEn ? 'Loading Smart Radio...' : 'กำลังโหลดคิวเพลงเสียงตามสาย...'
    );
    safeSetText(
      document.getElementById('rd_loadingSub'),
      isEn
        ? 'Checking broadcast status, queue & top chart'
        : 'กำลังตรวจสอบสถานะสถานี คิวเพลงวันนี้ และชาร์ตเพลงฮิต'
    );
    showRadioSubScreen('rd_loadingScreen');
  }

  try {
    const data = await radioApiCall({
      action: 'initRadio',
      isPcAdminLogin: false,
      forceRefresh
    });
    if (!data || data.status !== 'success' || !data.linkedUser?.std_id) {
      showRadioSubScreen('rd_gateScreen');
      return;
    }

    saveUnifiedUser(data.linkedUser);
    renderStationStatus(data.radioStatus);
    renderTimeline(data.timeline);
    renderChart(data.topChart);
    radioLoadedOnce = true;

    const loadingEl = document.getElementById('rd_loadingScreen');
    if (showLoading || (loadingEl && !loadingEl.classList.contains('hidden'))) {
      showRadioSubScreen('rd_homeScreen');
    }
  } catch {
    const loadingEl = document.getElementById('rd_loadingScreen');
    if (loadingEl && !loadingEl.classList.contains('hidden')) {
      showRadioSubScreen('rd_homeScreen');
    }
  }
}

function openRequestScreen() {
  const { currentUser } = getAppState();
  if (
    currentUser &&
    (currentUser.canRequestSong === false ||
      /^(Alumni|ALUMNI|SC_Alumni)$/i.test(String(currentUser.role || '')))
  ) {
    window.Swal?.fire({
      icon: 'info',
      title: 'โหมดรับชมสำหรับศิษย์เก่า',
      text: 'รุ่นพี่ศิษย์เก่าสามารถรับชมคิวเพลงและชาร์ตเพลงฮิตได้ แต่การส่งคำขอเพลงเสียงตามสายสงวนสิทธิ์เฉพาะนักเรียนปัจจุบัน',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  selectedTrack = null;
  document.getElementById('rd_selectedTrackBox')?.classList.add('hidden');
  const qInput = document.getElementById('rd_songQueryInput');
  const rList = document.getElementById('rd_trackResultsList');
  const dInput = document.getElementById('rd_dedicationInput');
  const aCheck = document.getElementById('rd_anonCheckInput');
  if (qInput) qInput.value = '';
  if (rList) rList.innerHTML = '';
  if (dInput) dInput.value = '';
  if (aCheck) aCheck.checked = false;

  showRadioSubScreen('rd_requestScreen');
}

function chooseTrackByIndex(idx) {
  const t = searchedTracksCache[idx];
  if (!t) return;
  triggerHaptic('light');
  selectedTrack = t;
  document.getElementById('rd_selectedTrackBox')?.classList.remove('hidden');
  const artEl = document.getElementById('rd_selTrackArt');
  if (artEl) artEl.src = t.albumArt || '/logo.webp';
  safeSetText(document.getElementById('rd_selTrackTitle'), t.title || '');
  safeSetText(document.getElementById('rd_selTrackArtist'), t.artist || '');
}

async function searchTracks() {
  const query = (document.getElementById('rd_songQueryInput')?.value || '').trim();
  if (!query) return;
  const listEl = document.getElementById('rd_trackResultsList');
  if (!listEl) return;

  listEl.innerHTML =
    '<p class="text-center text-xs font-bold text-mstPurple py-4"><i class="fas fa-circle-notch fa-spin mr-1.5"></i> กำลังค้นหาเวอร์ชันเพลง...</p>';
  const res = await radioApiCall({ action: 'searchTracks', query });
  if (!res?.tracks || res.tracks.length === 0) {
    searchedTracksCache = [];
    listEl.innerHTML =
      '<p class="text-center text-xs text-gray-400 py-4">ไม่พบเพลงที่ค้นหา ลองพิมพ์ชื่อเพลงใหม่ หรือวางลิงก์ YouTube โดยตรง</p>';
    return;
  }

  searchedTracksCache = res.tracks;
  listEl.innerHTML = searchedTracksCache
    .map((t, idx) => {
      const safeExtUrl = /^https?:\/\//i.test(String(t.externalUrl || '').trim())
        ? escapeHTML(String(t.externalUrl).trim())
        : '#';
      return `
        <div class="bg-white hover:bg-purple-50/70 p-2.5 rounded-2xl border border-gray-200 flex items-center gap-2.5 transition">
          <img src="${sanitizeAlbumArtUrl(t.albumArt)}" alt="Art" class="w-14 h-11 rounded-xl object-cover shrink-0 border border-gray-100 bg-gray-50">
          <div data-action="choose-track" data-idx="${idx}" class="flex-1 min-w-0 cursor-pointer">
            <p class="text-xs font-black text-gray-900 line-clamp-1 break-all">${escapeHTML(t.title)}</p>
            <p class="text-[11px] text-gray-500 truncate">${escapeHTML(t.artist)} • <span class="text-mstPurple font-bold">${escapeHTML(t.durationText || '')}</span></p>
          </div>
          <a href="${safeExtUrl}" target="_blank" rel="noopener noreferrer" title="เปิดฟังเช็คเวอร์ชัน" class="w-8 h-8 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-600 text-xs flex items-center justify-center shrink-0 transition">
            <i class="fa-solid fa-arrow-up-right-from-square"></i>
          </a>
          <button type="button" data-action="choose-track" data-idx="${idx}" class="text-xs font-black text-white bg-mstPurple hover:bg-purple-800 px-3.5 py-2 rounded-xl shrink-0 shadow-xs active:scale-95 transition cursor-pointer">
            เลือก
          </button>
        </div>
      `;
    })
    .join('');
}

async function submitSongRequest() {
  if (!selectedTrack) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรุณาค้นหาและแตะเลือกเพลงก่อน',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const submitBtn = document.getElementById('rd_btnSubmitSongRequest');
  if (submitBtn) submitBtn.disabled = true;
  showAppLoader('กำลังส่งคำขอเพลงเข้าสู่คิว...');
  try {
    const res = await radioApiCall({
      action: 'submitSong',
      ...selectedTrack,
      message: (document.getElementById('rd_dedicationInput')?.value || '').trim(),
      isAnonymous: Boolean(document.getElementById('rd_anonCheckInput')?.checked)
    });
    hideAppLoader();
    if (submitBtn) submitBtn.disabled = false;

    if (res && res.status === 'success') {
      showRadioSubScreen('rd_homeScreen');
      switchRadioTab('queue');
      await refreshRadioData(true);
      window.Swal?.fire({
        icon: 'success',
        title: 'ส่งเพลงเข้าคิวสำเร็จ',
        timer: 1600,
        showConfirmButton: false,
        customClass: { popup: 'swal-glass' }
      });
    } else {
      window.Swal?.fire({
        icon: 'error',
        title: 'ไม่สามารถขอเพลงได้',
        text: res?.message || 'เกิดข้อผิดพลาด',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  } catch {
    hideAppLoader();
    if (submitBtn) submitBtn.disabled = false;
  }
}

export function mountNativeRadio() {
  const root = document.getElementById('view-radio');
  if (!root) return;

  root.innerHTML = `
    <!-- 1. การ์ดแจ้งให้ผูกบัญชี MSTSC Connect -->
    <div id="rd_gateScreen" class="hidden flex-col items-center justify-center py-4">
      <div class="bg-white rounded-[28px] p-6 text-center w-full shadow-[0_10px_30px_rgba(76,29,149,0.08)] border border-purple-100 space-y-4">
        <div>
          <img src="/logo.webp" class="w-16 h-16 mx-auto mb-2.5 drop-shadow-xs object-contain" alt="MSTSC">
          <span class="inline-block bg-purple-50 text-mstPurple text-[9.5px] font-extrabold px-3 py-0.5 rounded-full border border-purple-100 uppercase tracking-widest">MSTSC Official</span>
          <h2 class="text-xl font-black text-mstDark mt-1">SMART RADIO</h2>
          <p class="text-xs font-medium text-gray-500">ระบบขอเพลงเสียงตามสายสภานักเรียน</p>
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
          <button type="button" id="rd_btnGoConnect" class="w-full bg-gradient-to-r from-mstPurple to-purple-800 text-white py-3.5 px-4 rounded-2xl font-black shadow-md flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-id-card text-mstYellow"></i> ยืนยันตัวตนด้วย MSTSC Connect
          </button>
        </div>

        <button type="button" id="rd_btnGoExternalFeedback" class="w-full bg-slate-50 hover:bg-amber-50/60 text-gray-700 border border-gray-200 py-3 px-4 rounded-2xl font-bold flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
          <i class="fa-solid fa-users text-mstPurple"></i> บุคคลทั่วไป / ผู้ปกครอง (ไปหน้าร้องเรียน)
        </button>
      </div>
    </div>

    <!-- 1.5 หน้าจอโหลดระบบขอเพลงเสียงตามสาย (Glassmorphism Loader + Skeleton Queue) -->
    <div id="rd_loadingScreen" class="hidden flex-col space-y-3.5 py-2">
      <div class="bg-white/90 backdrop-blur-xl rounded-[26px] p-6 text-center border border-purple-100/90 shadow-[0_12px_32px_rgba(76,29,149,0.08)] space-y-3.5">
        <div class="mst-loader-mini !p-0 mx-auto">
          ${window.MstscLoader?.svgMarkup || '<div class="w-10 h-10 rounded-full border-2 border-purple-200 border-t-mstPurple animate-spin"></div>'}
        </div>
        <div class="space-y-1">
          <p id="rd_loadingTitle" class="text-sm font-black text-mstPurple">กำลังโหลดคิวเพลงเสียงตามสาย...</p>
          <p id="rd_loadingSub" class="text-[11px] font-semibold text-gray-500">กำลังตรวจสอบสถานะสถานี คิวเพลงวันนี้ และชาร์ตเพลงฮิต</p>
        </div>
      </div>

      <div class="space-y-2.5 animate-pulse">
        <div class="bg-gradient-to-r from-purple-100/60 via-white to-amber-100/50 rounded-[24px] p-4 border border-purple-100/80 space-y-2.5">
          <div class="flex items-center justify-between gap-3">
            <div class="h-3.5 bg-purple-200/70 rounded-full w-2/5"></div>
            <div class="h-8 bg-mstPurple/20 rounded-xl w-20"></div>
          </div>
          <div class="h-2.5 bg-purple-100 rounded-full w-3/5"></div>
        </div>
        <div class="bg-white/80 rounded-[20px] p-3.5 border border-purple-100/60 flex items-center gap-3">
          <div class="w-12 h-12 rounded-xl bg-purple-100/70 shrink-0"></div>
          <div class="flex-1 space-y-2">
            <div class="h-3.5 bg-purple-100/80 rounded-full w-3/5"></div>
            <div class="h-2.5 bg-slate-100 rounded-full w-2/5"></div>
          </div>
          <div class="w-10 h-7 rounded-full bg-rose-100/60 shrink-0"></div>
        </div>
        <div class="bg-white/80 rounded-[20px] p-3.5 border border-purple-100/60 flex items-center gap-3">
          <div class="w-12 h-12 rounded-xl bg-purple-100/70 shrink-0"></div>
          <div class="flex-1 space-y-2">
            <div class="h-3.5 bg-purple-100/80 rounded-full w-1/2"></div>
            <div class="h-2.5 bg-slate-100 rounded-full w-1/3"></div>
          </div>
          <div class="w-10 h-7 rounded-full bg-rose-100/60 shrink-0"></div>
        </div>
      </div>
    </div>

    <!-- 2. หน้าหลักระบบขอเพลงเสียงตามสาย -->
    <div id="rd_homeScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-gradient-to-br from-purple-100/85 via-white to-amber-100/70 rounded-[24px] p-4 flex items-center justify-between gap-3 border border-purple-200/80 shadow-2xs">
        <div class="space-y-1 min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[10px] font-black text-mstPurple uppercase tracking-widest">ตารางออกอากาศวันนี้</span>
            <span id="rd_stationStatusBadge" class="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-700 border border-emerald-200 shrink-0 flex items-center gap-1">
              <i class="fa-solid fa-circle text-[6px]"></i> เปิดรับเพลง
            </span>
          </div>
          <p id="rd_stationReasonText" class="text-xs font-bold text-gray-800 leading-snug break-words">-</p>
          <div class="flex items-center gap-2 pt-1">
            <div class="w-24 bg-purple-100 h-2 rounded-full overflow-hidden shrink-0">
              <div id="rd_quotaProgressBar" class="bg-gradient-to-r from-mstPurple to-purple-500 h-full rounded-full transition-all duration-300 w-0"></div>
            </div>
            <span id="rd_stationQuotaText" class="text-[11px] font-extrabold text-mstPurple whitespace-nowrap">0 / 20 เพลง</span>
          </div>
        </div>
        <button type="button" id="rd_btnOpenSongRequest" class="bg-mstYellow hover:bg-amber-400 text-mstDark font-black px-4 py-3 rounded-2xl text-xs shrink-0 flex items-center gap-1.5 shadow-sm transition active:scale-95 cursor-pointer">
          <i class="fa-solid fa-plus-circle text-sm"></i> ขอเพลง
        </button>
      </div>

      <!-- NOW PLAYING CARD -->
      <div class="bg-white rounded-[24px] p-4 border border-purple-100 shadow-2xs">
        <div class="flex items-center justify-between gap-2 mb-2.5">
          <span class="text-[10px] font-black uppercase tracking-wider text-mstPurple bg-purple-50 px-3 py-1 rounded-full border border-purple-100 flex items-center gap-2 truncate">
            <span class="flex items-end gap-0.5 h-3 shrink-0">
              <span class="eq-bar"></span><span class="eq-bar"></span><span class="eq-bar"></span>
            </span>
            <span class="truncate">กำลังออกอากาศ (Now Playing)</span>
          </span>
          <span class="text-[10px] font-black text-red-500 flex items-center gap-1 shrink-0">
            <i class="fa-solid fa-circle text-[6px] animate-ping"></i> ON AIR
          </span>
        </div>
        <div id="rd_nowPlayingBox"></div>
      </div>

      <!-- แถบสลับหน้า คิวถัดไป / เปิดแล้ว / Top 5 -->
      <div id="rd_radioTabsBar" class="grid grid-cols-3 gap-1.5 bg-white p-1.5 rounded-2xl border border-gray-200/80 shadow-2xs">
        <button type="button" data-radio-tab="queue" id="rd_tabBtnQueue" class="py-2 px-1 rounded-xl text-[11px] font-black bg-mstPurple text-white shadow-xs transition flex items-center justify-center gap-1 truncate cursor-pointer">
          <i class="fa-solid fa-list-ol"></i> <span>คิวถัดไป</span> <span id="rd_queueCountBadge" class="text-[10px] bg-white/20 px-1.5 py-0.5 rounded-full">0</span>
        </button>
        <button type="button" data-radio-tab="played" id="rd_tabBtnPlayed" class="py-2 px-1 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1 truncate cursor-pointer">
          <i class="fa-solid fa-clock-rotate-left"></i> <span>เปิดแล้ว</span>
        </button>
        <button type="button" data-radio-tab="chart" id="rd_tabBtnChart" class="py-2 px-1 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1 truncate cursor-pointer">
          <i class="fa-solid fa-trophy"></i> <span>Top 5</span>
        </button>
      </div>

      <div id="rd_panelQueue" class="space-y-2.5"></div>
      <div id="rd_panelPlayed" class="hidden space-y-2.5"></div>
      <div id="rd_panelChart" class="hidden space-y-2.5"></div>
    </div>

    <!-- 3. หน้าค้นหาและส่งคำขอเพลง -->
    <div id="rd_requestScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-2xl p-3.5 flex items-center gap-3 border border-purple-100 shadow-2xs">
        <button type="button" id="rd_btnBackToRadioHome" class="w-9 h-9 bg-purple-50 hover:bg-purple-100 rounded-xl flex items-center justify-center text-mstPurple border border-purple-100 shrink-0 cursor-pointer">
          <i class="fa-solid fa-arrow-left text-xs"></i>
        </button>
        <div class="min-w-0">
          <h3 class="text-xs sm:text-sm font-black text-mstPurple leading-tight">ส่งคำขอเพลงเสียงตามสาย</h3>
          <p class="text-[11px] font-medium text-gray-500 truncate">จำกัดสิทธิ์ 1 คน ขอได้ 1 เพลงต่อวัน</p>
        </div>
      </div>

      <div class="bg-white p-4 rounded-[24px] space-y-3 border border-gray-100 shadow-2xs">
        <label for="rd_songQueryInput" class="block text-xs font-black text-gray-800 leading-relaxed">
          <span class="bg-mstPurple text-white w-5 h-5 inline-flex items-center justify-center rounded-full text-[10px] mr-1">1</span>
          ค้นหาชื่อเพลง (ระบุเวอร์ชัน เช่น Live, MV) หรือวางลิงก์ YouTube
        </label>
        <div class="flex gap-2">
          <input type="text" id="rd_songQueryInput" class="glass-input text-xs py-2.5 min-w-0 flex-1" placeholder="พิมพ์ชื่อเพลง ศิลปิน หรือวางลิงก์...">
          <button type="button" id="rd_btnSearchTracks" class="btn-main px-4 py-2.5 rounded-xl text-xs shrink-0">
            <i class="fa-solid fa-magnifying-glass"></i> ค้นหา
          </button>
        </div>

        <div id="rd_selectedTrackBox" class="hidden bg-purple-50 border-2 border-mstPurple rounded-2xl p-3 flex items-center gap-3">
          <img id="rd_selTrackArt" src="" alt="Track Art" class="w-14 h-12 rounded-xl object-cover shrink-0 border border-purple-200 bg-white">
          <div class="flex-1 min-w-0">
            <span class="text-[10px] font-black text-mstPurple uppercase tracking-wider block">เวอร์ชันเพลงที่เลือก</span>
            <p id="rd_selTrackTitle" class="text-xs font-black text-gray-900 line-clamp-1 break-all"></p>
            <p id="rd_selTrackArtist" class="text-[11px] font-bold text-gray-500 truncate"></p>
          </div>
          <button type="button" id="rd_btnClearSelectedTrack" class="text-xs font-bold text-red-500 hover:bg-red-50 bg-white px-2.5 py-1.5 rounded-lg border border-red-100 shrink-0 transition cursor-pointer">
            เปลี่ยน
          </button>
        </div>

        <div id="rd_trackResultsList" class="space-y-2 max-h-72 overflow-y-auto pr-1 custom-scroll"></div>
      </div>

      <div class="bg-white p-4 rounded-[24px] space-y-3 border border-gray-100 shadow-2xs">
        <label for="rd_dedicationInput" class="block text-xs font-black text-gray-800">
          <span class="bg-mstPurple text-white w-5 h-5 inline-flex items-center justify-center rounded-full text-[10px] mr-1">2</span>
          ข้อความฝากบอกและตั้งค่าความเป็นส่วนตัว
        </label>
        <input type="text" id="rd_dedicationInput" maxlength="100" class="glass-input text-xs" placeholder="ข้อความฝากบอก เช่น ส่งกำลังใจให้เพื่อนๆ ม.6/1 (ไม่บังคับ)">

        <label class="flex items-start gap-2.5 p-3.5 bg-purple-50/60 hover:bg-purple-50 rounded-2xl border border-purple-100 cursor-pointer transition">
          <input type="checkbox" id="rd_anonCheckInput" class="mt-0.5 w-4 h-4 accent-mstPurple rounded shrink-0">
          <div class="text-xs leading-relaxed min-w-0">
            <span class="font-black text-mstPurple block"><i class="fa-solid fa-user-secret mr-1"></i> ไม่ประสงค์ออกนามบนหน้าไทม์ไลน์สาธารณะ</span>
            <span class="text-[11px] text-gray-500 font-medium">หน้าเว็บของเพื่อนๆ จะแสดงชื่อผู้ขอเป็น <b>"ผู้ไม่ประสงค์ออกนาม"</b></span>
          </div>
        </label>

        <button type="button" id="rd_btnSubmitSongRequest" class="btn-main w-full py-3.5 text-xs">
          <i class="fa-solid fa-paper-plane"></i> ยืนยันส่งคำขอเพลงเข้าคิว
        </button>
      </div>
    </div>
  `;

  document
    .getElementById('rd_btnGoConnect')
    ?.addEventListener('click', () => navigateToView('connect'));
  document
    .getElementById('rd_btnGoExternalFeedback')
    ?.addEventListener('click', () => navigateToView('feedback'));
  document
    .getElementById('rd_btnOpenSongRequest')
    ?.addEventListener('click', openRequestScreen);
  document
    .getElementById('rd_btnBackToRadioHome')
    ?.addEventListener('click', () => showRadioSubScreen('rd_homeScreen'));

  document.getElementById('rd_radioTabsBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-radio-tab]');
    if (btn) switchRadioTab(btn.dataset.radioTab);
  });

  document.getElementById('rd_panelQueue')?.addEventListener('click', async (e) => {
    const voteBtn = e.target.closest('button[data-action="toggle-vote"]');
    if (!voteBtn || voteBtn.disabled) return;
    voteBtn.disabled = true;
    triggerHaptic('light');
    try {
      await radioApiCall({ action: 'toggleUpvote', queueId: voteBtn.dataset.id });
      await refreshRadioData(false);
    } finally {
      voteBtn.disabled = false;
    }
  });

  document.getElementById('rd_songQueryInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') searchTracks();
  });
  document
    .getElementById('rd_btnSearchTracks')
    ?.addEventListener('click', searchTracks);
  document
    .getElementById('rd_btnClearSelectedTrack')
    ?.addEventListener('click', () => {
      selectedTrack = null;
      document.getElementById('rd_selectedTrackBox')?.classList.add('hidden');
    });

  document.getElementById('rd_trackResultsList')?.addEventListener('click', (e) => {
    const chooseEl = e.target.closest('[data-action="choose-track"]');
    if (chooseEl) chooseTrackByIndex(Number(chooseEl.dataset.idx));
  });

  document
    .getElementById('rd_btnSubmitSongRequest')
    ?.addEventListener('click', submitSongRequest);

  registerNativeViewController('radio', async (opts = {}) => {
    const { currentUser } = getAppState();
    if (!currentUser || !currentUser.std_id) {
      showRadioSubScreen('rd_gateScreen');
      return;
    }

    const needInitialLoad = !radioLoadedOnce || Boolean(opts.forceRefresh);
    if (!needInitialLoad) {
      showRadioSubScreen('rd_homeScreen');
    }
    await refreshRadioData(Boolean(opts.forceRefresh), needInitialLoad);

    if (!radioPollTimer) {
      radioPollTimer = setInterval(() => {
        const viewEl = document.getElementById('view-radio');
        const reqEl = document.getElementById('rd_requestScreen');
        if (
          viewEl &&
          !viewEl.classList.contains('hidden') &&
          reqEl?.classList.contains('hidden') &&
          !document.hidden
        ) {
          refreshRadioData(false, false);
        }
      }, 12000);
    }
  });
}