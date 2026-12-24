/**
 * @file system-admin-radio.main.js
 * @description Entry Point สำหรับระบบควบคุมเพลงเสียงตามสาย (/system/for/club/pr/admin_radio.html)
 * ปราศจาก Inline Event Handlers และป้องกัน DOM XSS 100%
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

let djEmail = '';
let currentPlayingVideoId = '';
let refreshTimer = null;
let djEmailsList = [];
let djStdIdsList = [];

function setLoader(text) {
  safeSetText(document.getElementById('loaderText'), text || 'กำลังตรวจสอบข้อมูล...');
  document.getElementById('globalLoader')?.classList.remove('hidden');
}

function hideLoader() {
  const el = document.getElementById('globalLoader');
  if (!el) return;
  if (window.MstscLoader?.bloomHide) window.MstscLoader.bloomHide(el);
  else el.classList.add('hidden');
}

function sanitizeUrl(url) {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) {
    return escapeHTML(s);
  }
  return '#';
}

function forceBounceToDjLogin(msg) {
  AdminSSO.clearSession();
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
  hideLoader();
  document.getElementById('consoleSection')?.classList.add('hidden');
  const authBox = document.getElementById('authUserBox');
  if (authBox) {
    authBox.classList.add('hidden');
    authBox.classList.remove('flex');
  }
  document.getElementById('loginOverlay')?.classList.remove('hidden');
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: msg || 'กรุณาเข้าสู่ระบบด้วยอีเมล @mst.ac.th ใหม่อีกครั้ง',
    confirmButtonColor: '#4C1D95'
  });
}

async function callRadioApi(payload) {
  const idToken = AdminSSO.getToken() || sessionStorage.getItem(ADMIN_TOKEN_KEY) || '';

  if (isJwtExpired(idToken)) {
    forceBounceToDjLogin();
    return { status: 'error', isSessionExpired: true };
  }

  const { httpStatus, data } = await ApiClient.postGateway(
    ENV_CONFIG.ENDPOINTS.RADIO,
    { ...payload, email: djEmail },
    { idToken }
  );

  if (
    httpStatus === 401 ||
    data?.isSessionExpired ||
    (data?.message && String(data.message).includes('เซสชันหมดอายุ'))
  ) {
    forceBounceToDjLogin(data?.message);
    return { ...data, isSessionExpired: true };
  }
  return data;
}

function openPopupMiniPlayer(url) {
  const cleanUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(cleanUrl)) return;
  const popup = window.open(
    cleanUrl,
    'MSTSC_Radio_Player',
    'width=960,height=580,menubar=no,toolbar=no,location=no,status=no,noopener,noreferrer'
  );
  if (popup) popup.opener = null;
}

function updateDayLabelStyle(chk) {
  const label = chk.closest('.day-check-label');
  if (!label) return;
  if (chk.checked) {
    label.className =
      'day-check-label flex items-center gap-2 p-2.5 rounded-xl border-2 border-mstPurple bg-purple-50 text-xs font-black text-mstPurple shadow-sm';
  } else {
    label.className =
      'day-check-label flex items-center gap-2 p-2.5 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-500';
  }
}

function setDaysCheckboxes(openDaysStr) {
  const arr = String(openDaysStr || '1,2,3,4,5')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  document.querySelectorAll('.day-chk').forEach((chk) => {
    chk.checked = arr.includes(chk.value);
    updateDayLabelStyle(chk);
  });
}

function selectPresetDays(dayNums) {
  const strList = dayNums.map(String);
  document.querySelectorAll('.day-chk').forEach((chk) => {
    chk.checked = strList.includes(chk.value);
    updateDayLabelStyle(chk);
  });
}

function getSelectedOpenDaysString() {
  const checked = [];
  document.querySelectorAll('.day-chk:checked').forEach((chk) => checked.push(chk.value));
  return checked.length > 0 ? checked.join(',') : '1,2,3,4,5';
}

function parseMultiLineItems(rawStr) {
  return [
    ...new Set(
      String(rawStr || '')
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  ];
}

function getMyStdIdFromEmail(emailStr) {
  const prefix = String(emailStr || '').split('@')[0].trim();
  if (/^\d{5,7}$/.test(prefix)) return prefix.slice(-5);
  return '';
}

function renderEmailTags() {
  const box = document.getElementById('emailTagsContainer');
  if (!box) return;
  const currentLoginEmail = String(djEmail || '').trim().toLowerCase();
  box.innerHTML = djEmailsList
    .map((email) => {
      const normEmail = String(email || '').trim().toLowerCase();
      const isSelf = currentLoginEmail && normEmail === currentLoginEmail;
      const safeEmail = escapeHTML(email);
      return `
        <span class="inline-flex items-center gap-1.5 ${
          isSelf
            ? 'bg-purple-100 text-mstPurple border-purple-300'
            : 'bg-white text-mstPurple border-purple-200'
        } border px-3 py-1 rounded-full text-xs font-bold shadow-xs">
          <i class="fa-regular fa-envelope text-[10px]"></i> ${safeEmail}
          ${
            isSelf
              ? '<span class="text-[10px] bg-mstPurple text-white px-1.5 py-0.2 rounded-full ml-0.5" title="ไม่สามารถลบบัญชีของตนเองได้">คุณ</span>'
              : `<button type="button" data-action="remove-email" data-email="${safeEmail}" class="text-gray-400 hover:text-red-500 ml-0.5" title="ลบสิทธิ์อีเมลนี้"><i class="fa-solid fa-circle-xmark"></i></button>`
          }
        </span>`;
    })
    .join('');
}

function addEmailTag() {
  const input = document.getElementById('addEmailInput');
  if (!input) return;
  const val = input.value.trim().toLowerCase();
  if (!val || !val.endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`)) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'เฉพาะอีเมลโรงเรียน',
      text: `กรุณาระบุอีเมล @${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN} เท่านั้น`,
      confirmButtonColor: '#4C1D95'
    });
    return;
  }
  if (!djEmailsList.includes(val)) djEmailsList.push(val);
  input.value = '';
  renderEmailTags();
}

async function removeEmailTag(targetEmail) {
  const normTarget = String(targetEmail || '').trim().toLowerCase();
  const currentLoginEmail = String(djEmail || '').trim().toLowerCase();
  if (currentLoginEmail && normTarget === currentLoginEmail) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ไม่สามารถลบบัญชีตนเองได้',
      text: 'เพื่อป้องกันการล็อกตัวเองออกจากระบบ คุณไม่สามารถลบอีเมลของตนเองได้',
      confirmButtonColor: '#4C1D95'
    });
    return;
  }
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: 'ยืนยันการลบสิทธิ์อีเมล?',
    html: `ต้องการลบสิทธิ์ดีเจของอีเมล <b>${escapeHTML(targetEmail)}</b> ใช่หรือไม่?<br><span class="text-xs text-gray-500">(อย่าลืมกดปุ่ม "บันทึกการตั้งค่าสถานี" ด้านล่างเพื่อยืนยันผล)</span>`,
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ใช่, ลบออก',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;
  djEmailsList = djEmailsList.filter((e) => String(e).toLowerCase() !== normTarget);
  renderEmailTags();
}

function renderStdIdTags() {
  const box = document.getElementById('stdIdTagsContainer');
  if (!box) return;
  const myStdId = getMyStdIdFromEmail(djEmail);
  box.innerHTML = djStdIdsList
    .map((id) => {
      const normId = String(id || '').trim();
      const isSelf = myStdId && normId === myStdId;
      const safeId = escapeHTML(normId);
      return `
        <span class="inline-flex items-center gap-1.5 ${
          isSelf
            ? 'bg-amber-100 text-amber-900 border-amber-400'
            : 'bg-white text-amber-800 border-amber-300'
        } border px-3 py-1 rounded-full text-xs font-bold shadow-xs">
          <i class="fa-solid fa-user-tag text-[10px]"></i> ${safeId}
          ${
            isSelf
              ? '<span class="text-[10px] bg-amber-600 text-white px-1.5 py-0.2 rounded-full ml-0.5" title="ไม่สามารถลบรหัสของตนเองได้">คุณ</span>'
              : `<button type="button" data-action="remove-stdid" data-stdid="${safeId}" class="text-gray-400 hover:text-red-500 ml-0.5" title="ลบสิทธิ์รหัสนี้"><i class="fa-solid fa-circle-xmark"></i></button>`
          }
        </span>`;
    })
    .join('');
}

function addStdIdTag() {
  const input = document.getElementById('addStdIdInput');
  if (!input) return;
  const val = input.value.replace(/\D/g, '').trim();
  if (val.length !== 5) return;
  if (!djStdIdsList.includes(val)) djStdIdsList.push(val);
  input.value = '';
  renderStdIdTags();
}

async function removeStdIdTag(targetId) {
  const normTarget = String(targetId || '').trim();
  const myStdId = getMyStdIdFromEmail(djEmail);
  if (myStdId && normTarget === myStdId) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ไม่สามารถลบบัญชีตนเองได้',
      text: 'คุณไม่สามารถลบรหัสประจำตัวนักเรียนของตนเองออกจากรายการดีเจได้',
      confirmButtonColor: '#4C1D95'
    });
    return;
  }
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: 'ยืนยันการลบรหัสดีเจ?',
    html: `ต้องการลบสิทธิ์ดีเจของรหัสนักเรียน <b>${escapeHTML(normTarget)}</b> ใช่หรือไม่?<br><span class="text-xs text-gray-500">(อย่าลืมกดปุ่ม "บันทึกการตั้งค่าสถานี" ด้านล่างเพื่อยืนยันผล)</span>`,
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ใช่, ลบออก',
    cancelButtonText: 'ยกเลิก'
  });
  if (!cf?.isConfirmed) return;
  djStdIdsList = djStdIdsList.filter((id) => String(id).trim() !== normTarget);
  renderStdIdTags();
}

window.handleDjGoogleLogin = async (response) => {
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
    await verifyAndLoadConsole(session.email, session.name, session.picture, true);
  } catch (err) {
    window.Swal?.fire('ผิดพลาด', err?.message || 'ไม่สามารถเข้าสู่ระบบด้วย Google ได้', 'error');
  }
};

function logoutDj() {
  window.Swal?.fire({
    title: 'ออกจากระบบควบคุม?',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#ef4444',
    confirmButtonText: 'ออกจากระบบ',
    cancelButtonText: 'ยกเลิก'
  }).then((r) => {
    if (r.isConfirmed) {
      AdminSSO.clearSession();
      if (refreshTimer) clearInterval(refreshTimer);
      window.location.reload();
    }
  });
}

async function verifyAndLoadConsole(email, name, picture, isFirstLoad = false) {
  djEmail = String(email || '').trim().toLowerCase();
  if (isFirstLoad) {
    setLoader('กำลังตรวจสอบสิทธิ์แอดมิน/ดีเจ...');
  }
  try {
    const data = await callRadioApi({ action: 'initRadio', isPcAdminLogin: true });
    if (isFirstLoad) hideLoader();

    if (!data || data.isSessionExpired) return;

    if (data.status !== 'success') {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      sessionStorage.removeItem(ADMIN_INFO_KEY);
      if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
      }
      document.getElementById('consoleSection')?.classList.add('hidden');
      document.getElementById('loginOverlay')?.classList.remove('hidden');
      window.Swal?.fire(
        'ไม่มีสิทธิ์เข้าถึง',
        data.message || 'บัญชีนี้ไม่ได้รับอนุญาตให้ควบคุมระบบวิทยุ',
        'error'
      );
      return;
    }

    document.getElementById('loginOverlay')?.classList.add('hidden');
    document.getElementById('consoleSection')?.classList.remove('hidden');
    const authBox = document.getElementById('authUserBox');
    if (authBox) {
      authBox.classList.remove('hidden');
      authBox.classList.add('flex');
    }

    safeSetText(document.getElementById('djUserName'), name || djEmail.split('@')[0]);
    safeSetText(document.getElementById('djEmailBadge'), djEmail);
    const photoEl = document.getElementById('djUserPhoto');
    if (photoEl) {
      const fallbackAvatar = resolveDefaultAvatar({
        prefix: data.prefix || data.linkedUser?.prefix,
        fullName: name
      });
      const officialPic = String(data.officialPhotoUrl || data.linkedUser?.officialPhotoUrl || '').trim();
      photoEl.onerror = () => {
        photoEl.onerror = null;
        photoEl.src = fallbackAvatar;
      };
      photoEl.src =
        /^https?:\/\//i.test(officialPic) || officialPic.startsWith('/api/media')
          ? officialPic
          : fallbackAvatar;
    }

    if (isFirstLoad && data.adminSettings) {
      const s = data.adminSettings;
      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
      };
      setVal('cfgOverride', s.manualOverride || 'auto');
      setVal('cfgOpenTime', s.openTime || '07:30');
      setVal('cfgCloseTime', s.closeTime || '12:30');
      setVal('cfgQuota', s.dailyQuota || 20);
      setDaysCheckboxes(s.openDays || '1,2,3,4,5');

      djEmailsList = parseMultiLineItems(s.djEmails || 'tassanee@mst.ac.th');
      renderEmailTags();

      djStdIdsList = parseMultiLineItems(s.djStdIds || '');
      renderStdIdTags();

      if (!refreshTimer) {
        refreshTimer = setInterval(() => {
          if (!document.hidden) {
            verifyAndLoadConsole(djEmail, name, picture, false);
          }
        }, 10000);
      }
    }

    renderDashboard(data);
  } catch {
    if (isFirstLoad) hideLoader();
  }
}

function fetchConsoleData() {
  let savedInfo = null;
  try {
    savedInfo = JSON.parse(sessionStorage.getItem(ADMIN_INFO_KEY) || 'null');
  } catch {
    savedInfo = null;
  }
  if (savedInfo && savedInfo.email) {
    verifyAndLoadConsole(savedInfo.email, savedInfo.name, savedInfo.picture, false);
  }
}

function renderDashboard(data) {
  const st = data.radioStatus || {};
  const stateEl = document.getElementById('statStationState');
  if (stateEl) {
    stateEl.innerHTML = st.isOpen
      ? `<span class="text-emerald-600"><i class="fa-solid fa-circle-check mr-1"></i> เปิดรับเพลง (${escapeHTML(st.openTime)}-${escapeHTML(st.closeTime)})</span>`
      : '<span class="text-rose-600"><i class="fa-solid fa-lock mr-1"></i> ปิดรับคำขอ</span>';
  }
  safeSetText(
    document.getElementById('statQueueQuota'),
    `${st.currentCount || 0} / ${st.dailyQuota || 20} เพลง`
  );
  safeSetText(
    document.getElementById('statStudentDbCount'),
    `${(data.studentsCountInDb || 0).toLocaleString()} คน`
  );

  const np = data.timeline?.nowPlaying;
  const npDetail = document.getElementById('nowPlayingDetailBox');
  const playerBox = document.getElementById('playerEmbedContainer');
  if (np && npDetail && playerBox) {
    const safeVid = /^[a-zA-Z0-9_-]{11}$/.test(String(np.videoId || '')) ? np.videoId : '';
    const safeExtUrl = sanitizeUrl(np.externalUrl);
    if (safeVid && currentPlayingVideoId !== safeVid) {
      currentPlayingVideoId = safeVid;
      const originParam = encodeURIComponent(window.location.origin);
      playerBox.innerHTML = `<iframe class="w-full h-full border-0" referrerpolicy="strict-origin-when-cross-origin" src="https://www.youtube.com/embed/${safeVid}?autoplay=1&rel=0&enablejsapi=1&origin=${originParam}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`;
    } else if (!safeVid) {
      currentPlayingVideoId = '';
      playerBox.innerHTML = `
        <div class="p-6 text-center space-y-3">
          <p class="text-white font-bold text-xs">เพลงจากลิงก์ภายนอก (Spotify / YouTube)</p>
          <button type="button" data-action="popup-player" data-url="${safeExtUrl}" class="inline-flex items-center gap-2 bg-mstYellow hover:bg-amber-400 text-mstDark px-4 py-2.5 rounded-xl text-xs font-black shadow-md transition">
            <i class="fa-solid fa-window-restore"></i> เปิดหน้าต่างเล่นเพลง
          </button>
        </div>`;
    }
    npDetail.innerHTML = `
      <div class="bg-purple-50/90 p-4 rounded-2xl border border-purple-200 space-y-2.5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <h4 class="font-black text-base text-gray-900 leading-snug break-words">${escapeHTML(np.title)}</h4>
            <p class="text-xs font-bold text-mstPurple mt-0.5">${escapeHTML(np.artist)}</p>
          </div>
          <div class="flex gap-1.5 shrink-0">
            <button type="button" data-action="popup-player" data-url="${safeExtUrl}" class="bg-mstPurple hover:bg-purple-800 text-white font-bold px-3 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-xs transition">
              <i class="fa-solid fa-window-restore"></i> ป๊อปอัป
            </button>
            <a href="${safeExtUrl}" target="_blank" rel="noopener noreferrer" class="bg-red-600 hover:bg-red-700 text-white font-bold px-3 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-xs transition">
              <i class="fa-solid fa-arrow-up-right-from-square"></i> เปิดลิงก์
            </a>
          </div>
        </div>
        <div class="bg-white p-3 rounded-xl border border-purple-100 text-xs">
          <p class="font-semibold text-gray-700 break-words"><i class="fa-solid fa-comment-dots text-mstPurple mr-1"></i> ข้อความ: "${escapeHTML(np.message)}"</p>
          <p class="text-[11px] font-bold text-gray-500 mt-1"><i class="fa-solid fa-id-badge mr-1"></i> ผู้ขอ: ${escapeHTML(np.requesterName)}</p>
        </div>
        <button type="button" data-action="mark-played" data-id="${escapeHTML(np.id)}" class="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl text-xs shadow-sm transition">
          <i class="fa-solid fa-circle-check mr-1"></i> เปิดจบแล้ว
        </button>
      </div>
    `;
  } else if (npDetail && playerBox) {
    currentPlayingVideoId = '';
    playerBox.innerHTML = '<span>ยังไม่มีเพลงที่กำลังเล่น</span>';
    npDetail.innerHTML =
      '<p class="text-xs font-bold text-gray-400 text-center py-2">กดปุ่มเปิดเพลงจากรายการคิวด้านขวา</p>';
  }

  const upList = data.timeline?.upNext || [];
  const upContainer = document.getElementById('djUpNextList');
  if (upContainer) {
    if (upList.length === 0) {
      upContainer.innerHTML =
        '<div class="p-10 text-center text-gray-400 font-bold text-sm border-2 border-dashed border-gray-200 rounded-2xl"><i class="fa-solid fa-inbox text-2xl mb-2 block"></i>ยังไม่มีคิวเพลงรอเปิด</div>';
    } else {
      upContainer.innerHTML = upList
        .map((item) => {
          const safeId = escapeHTML(item.id);
          return `
            <div class="bg-white p-4 rounded-2xl border border-gray-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 hover:border-mstPurple transition">
              <div class="flex items-center gap-3.5 min-w-0 flex-1">
                <div class="w-10 h-10 rounded-xl bg-mstPurpleLight text-mstPurple font-black text-sm flex items-center justify-center shrink-0">
                  #${Number(item.queueOrder) || 0}
                </div>
                <img src="${sanitizeUrl(item.albumArt || '/logo.webp')}" alt="Art" class="w-14 h-14 rounded-xl object-cover border border-gray-200 shrink-0 bg-gray-50">
                <div class="min-w-0 flex-1">
                  <h4 class="font-extrabold text-sm text-gray-900 truncate">${escapeHTML(item.title)}</h4>
                  <p class="text-xs font-bold text-mstPurple truncate">${escapeHTML(item.artist)} • <span class="text-pink-600"><i class="fa-solid fa-heart mr-0.5"></i> ${Number(item.upvotesCount) || 0} โหวต</span></p>
                  <p class="text-xs text-gray-600 mt-1 break-words"><i class="fa-solid fa-quote-left text-gray-400 mr-1"></i>${escapeHTML(item.message)}</p>
                  <p class="text-[11px] font-bold text-gray-400 mt-0.5"><i class="fa-solid fa-user mr-1"></i>ผู้ขอ: ${escapeHTML(item.requesterName)}</p>
                </div>
              </div>
              <div class="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0 w-full sm:w-auto">
                <button type="button" data-action="play-now" data-id="${safeId}" class="flex-1 sm:flex-initial bg-mstPurple hover:bg-purple-800 text-white font-bold px-3.5 py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-sm transition">
                  <i class="fa-solid fa-play"></i> เปิดเพลง
                </button>
                <a href="${sanitizeUrl(item.externalUrl)}" target="_blank" rel="noopener noreferrer" class="bg-mstYellow hover:bg-amber-400 text-mstDark font-bold px-3 py-2.5 rounded-xl text-xs flex items-center gap-1 transition">
                  <i class="fa-solid fa-arrow-up-right-from-square"></i> ลิงก์
                </a>
                <button type="button" data-action="reject-song" data-id="${safeId}" class="bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 font-bold px-3 py-2.5 rounded-xl text-xs transition">
                  <i class="fa-solid fa-ban"></i>
                </button>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  const played = data.timeline?.playedList || [];
  const playedBox = document.getElementById('djPlayedList');
  if (playedBox) {
    if (played.length === 0) {
      playedBox.innerHTML =
        '<p class="text-xs text-gray-400 font-bold text-center py-4">ยังไม่มีประวัติการเปิดเพลงในวันนี้</p>';
    } else {
      playedBox.innerHTML = played
        .map(
          (item) => `
          <div class="bg-gray-50 p-3 rounded-xl border border-gray-200 flex items-center justify-between text-xs">
            <div class="flex items-center gap-3 min-w-0">
              <img src="${sanitizeUrl(item.albumArt || '/logo.webp')}" alt="Art" class="w-10 h-10 rounded-lg object-cover bg-white">
              <div class="min-w-0">
                <p class="font-bold text-gray-800 truncate">${escapeHTML(item.title)}</p>
                <p class="text-gray-500 truncate">${escapeHTML(item.artist)} • ${escapeHTML(item.requesterName)}</p>
              </div>
            </div>
            <a href="${sanitizeUrl(item.externalUrl)}" target="_blank" rel="noopener noreferrer" class="text-mstPurple font-bold hover:underline shrink-0 ml-2">
              <i class="fa-solid fa-arrow-up-right-from-square mr-1"></i>ลิงก์
            </a>
          </div>
        `
        )
        .join('');
    }
  }
}

async function djPlayNow(queueId) {
  setLoader('กำลังสลับเพลงออกอากาศ...');
  await callRadioApi({ action: 'djUpdateQueueStatus', queueId, newStatus: 'PLAYING' });
  hideLoader();
  fetchConsoleData();
}

async function djUpdateStatus(queueId, newStatus) {
  setLoader('กำลังอัปเดตสถานะคิวเพลง...');
  await callRadioApi({ action: 'djUpdateQueueStatus', queueId, newStatus });
  hideLoader();
  fetchConsoleData();
}

async function djRejectSong(queueId) {
  const { value: reason } = await window.Swal.fire({
    title: 'ระบุเหตุผลที่ปฏิเสธเพลง',
    input: 'text',
    inputPlaceholder: 'เช่น เนื้อหาไม่เหมาะสม หรือเป็นเพลงนอกระเบียบเสียงตามสาย',
    showCancelButton: true,
    confirmButtonText: 'ยืนยันปฏิเสธเพลง',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#EF4444'
  });
  if (reason !== undefined) {
    setLoader('กำลังบันทึกและส่งแจ้งเตือน...');
    await callRadioApi({
      action: 'djUpdateQueueStatus',
      queueId,
      newStatus: 'REJECTED',
      rejectReason: reason
    });
    hideLoader();
    fetchConsoleData();
  }
}

async function saveStationConfig() {
  const openDays = getSelectedOpenDaysString();
  const djEmails = djEmailsList.join(',');
  const djStdIds = djStdIdsList.join(',');

  setLoader('กำลังบันทึกการตั้งค่าสถานี...');
  const res = await callRadioApi({
    action: 'saveRadioSettings',
    manualOverride: document.getElementById('cfgOverride')?.value || 'auto',
    openTime: document.getElementById('cfgOpenTime')?.value || '07:30',
    closeTime: document.getElementById('cfgCloseTime')?.value || '12:30',
    dailyQuota: document.getElementById('cfgQuota')?.value || 20,
    openDays,
    djEmails,
    djStdIds
  });
  hideLoader();
  if (res && res.status === 'success') {
    window.Swal?.fire({
      icon: 'success',
      title: 'บันทึกการตั้งค่าเรียบร้อย',
      timer: 1500,
      showConfirmButton: false
    });
    fetchConsoleData();
  }
}

async function clearTodayQueue() {
  const cf = await window.Swal?.fire({
    icon: 'warning',
    title: 'ล้างคิวเพลงวันนี้ทั้งหมด?',
    text: 'ข้อมูลสถิติเพลงฮิตประจำสัปดาห์จะยังคงถูกเก็บไว้ตามปกติ',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    confirmButtonText: 'ยืนยันล้างคิว',
    cancelButtonText: 'ยกเลิก'
  });
  if (cf?.isConfirmed) {
    setLoader('กำลังล้างคิวเพลง...');
    await callRadioApi({ action: 'manualClearQueue' });
    hideLoader();
    fetchConsoleData();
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

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();
  setDaysCheckboxes('1,2,3,4,5');

  document.getElementById('daysCheckboxContainer')?.addEventListener('change', (e) => {
    const chk = e.target.closest('.day-chk');
    if (chk) updateDayLabelStyle(chk);
  });

  document.getElementById('btnPresetWeekdays')?.addEventListener('click', () => {
    selectPresetDays([1, 2, 3, 4, 5]);
  });
  document.getElementById('btnPresetEveryday')?.addEventListener('click', () => {
    selectPresetDays([1, 2, 3, 4, 5, 6, 0]);
  });

  document.getElementById('btnLogoutDj')?.addEventListener('click', logoutDj);
  document.getElementById('btnRefreshConsole')?.addEventListener('click', fetchConsoleData);

  const addEmailInput = document.getElementById('addEmailInput');
  addEmailInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addEmailTag();
    }
  });
  document.getElementById('btnAddEmailTag')?.addEventListener('click', addEmailTag);
  document.getElementById('emailTagsContainer')?.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('button[data-action="remove-email"]');
    if (rmBtn) removeEmailTag(rmBtn.dataset.email);
  });

  const addStdIdInput = document.getElementById('addStdIdInput');
  addStdIdInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addStdIdTag();
    }
  });
  document.getElementById('btnAddStdIdTag')?.addEventListener('click', addStdIdTag);
  document.getElementById('stdIdTagsContainer')?.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('button[data-action="remove-stdid"]');
    if (rmBtn) removeStdIdTag(rmBtn.dataset.stdid);
  });

  document.getElementById('btnSaveStationConfig')?.addEventListener('click', saveStationConfig);
  document.getElementById('btnClearTodayQueue')?.addEventListener('click', clearTodayQueue);

  document.getElementById('playerEmbedContainer')?.addEventListener('click', (e) => {
    const popBtn = e.target.closest('button[data-action="popup-player"]');
    if (popBtn) openPopupMiniPlayer(popBtn.dataset.url);
  });

  document.getElementById('nowPlayingDetailBox')?.addEventListener('click', (e) => {
    const popBtn = e.target.closest('button[data-action="popup-player"]');
    if (popBtn) {
      openPopupMiniPlayer(popBtn.dataset.url);
      return;
    }
    const playedBtn = e.target.closest('button[data-action="mark-played"]');
    if (playedBtn) {
      djUpdateStatus(playedBtn.dataset.id, 'PLAYED');
    }
  });

  document.getElementById('djUpNextList')?.addEventListener('click', (e) => {
    const playBtn = e.target.closest('button[data-action="play-now"]');
    if (playBtn) {
      djPlayNow(playBtn.dataset.id);
      return;
    }
    const rejBtn = e.target.closest('button[data-action="reject-song"]');
    if (rejBtn) {
      djRejectSong(rejBtn.dataset.id);
    }
  });

  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    sessionStorage.setItem(ADMIN_TOKEN_KEY, ssoSession.idToken);
    sessionStorage.setItem(
      ADMIN_INFO_KEY,
      JSON.stringify({
        email: ssoSession.email,
        name: ssoSession.name,
        picture: ssoSession.picture
      })
    );
    verifyAndLoadConsole(ssoSession.email, ssoSession.name, ssoSession.picture, true);
    return;
  }

  const savedToken = sessionStorage.getItem(ADMIN_TOKEN_KEY);
  let savedInfo = null;
  try {
    savedInfo = JSON.parse(sessionStorage.getItem(ADMIN_INFO_KEY) || 'null');
  } catch {
    savedInfo = null;
  }

  if (savedToken && !isJwtExpired(savedToken) && savedInfo && savedInfo.email) {
    sessionStorage.setItem(ADMIN_TOKEN_KEY, savedToken);
    verifyAndLoadConsole(savedInfo.email, savedInfo.name, savedInfo.picture, true);
  }
});