import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';
import { escapeHTML, safeSetText, stripThaiPrefix } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  initWebViewGuard,
  parseJwtPayload,
  showConfirmDialog
} from '../utils/ui-helpers.js';

const ACTIVITY_API = ENV_CONFIG.ENDPOINTS.ACTIVITY || '/api/gateway?service=activity';
const VIEWER_SESSION_KEY = 'mstsc_activity_viewer_session_v1';

const CATEGORY_LABELS = Object.freeze({
  CLUB: 'ชมรม',
  ACADEMIC: 'วิชาการ',
  SPORT_ESPORT: 'กีฬา / อีสปอร์ต',
  PAGEANT_CONTEST: 'ประกวด / ห้องเรียน',
  VOLUNTEER_STAFF: 'จิตอาสา / สตาฟ',
  COUNCIL_EVENT: 'กิจกรรมสภาฯ',
  GENERAL: 'กิจกรรมทั่วไป'
});

const MODE_LABELS = Object.freeze({
  INDIVIDUAL: 'สมัครเดี่ยว',
  TEAM: 'สมัครแบบทีม',
  CLUB: 'สมัครชมรม'
});

const REG_STATUS_META = Object.freeze({
  APPROVED: { label: 'อนุมัติแล้ว', dot: 'bg-emerald-500', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  PENDING_REVIEW: { label: 'รอตรวจสอบ', dot: 'bg-blue-500', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  WAITLIST: { label: 'รายชื่อสำรอง', dot: 'bg-amber-500', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  REVISION_REQUIRED: { label: 'ต้องแก้ไขข้อมูล', dot: 'bg-orange-500', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  REJECTED: { label: 'ไม่ผ่านการคัดเลือก', dot: 'bg-red-500', cls: 'bg-red-50 text-red-700 border-red-200' },
  CANCELLED: { label: 'ยกเลิกแล้ว', dot: 'bg-zinc-400', cls: 'bg-zinc-100 text-zinc-500 border-zinc-200' }
});

const state = {
  auth: { idToken: '', lineAccessToken: '', email: '', name: '' },
  viewer: null,
  activities: [],
  myRegMap: {},
  eligibilityMap: {},
  filterCategory: 'ALL',
  filterStatus: 'ALL',
  searchQuery: '',
  currentView: 'hub',
  postLoginAction: null,
  detailBundle: null, // { activity, eligibility, myRegistration, myTeam, waitlistCount }
  registerContext: null, // { mode: 'NEW' | 'REVISION', activity, existingReg, team }
  pendingFiles: new Map(), // fieldId -> { fieldId, fileName, mimeType, base64 }
  pendingTeamLogo: { base64: '', mimeType: '' },
  teamLookupResult: null,
  myRegistrations: [],
  myDraftTeams: [],
  activeTicket: null,
  countdownTimer: null,
  confirmArmed: { key: '', expiresAt: 0 }
};

// =========================================================================
// UTILITIES
// =========================================================================
function safeImageUrl(url) {
  const s = String(url || '').trim();
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^https:\/\//i.test(s)) return s;
  return '/logo.webp';
}

function formatThaiDate(isoStr, withTime = false) {
  if (!isoStr) return '-';
  const raw = String(isoStr).trim();
  const norm = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(raw) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(raw)
    ? `${raw.replace(' ', 'T')}+07:00`
    : /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? `${raw}T12:00:00+07:00`
      : raw;
  const d = new Date(norm);
  if (Number.isNaN(d.getTime())) return raw;
  const opts = {
    timeZone: 'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {})
  };
  return new Intl.DateTimeFormat('th-TH', opts).format(d) + (withTime ? ' น.' : '');
}

function formatCountdown(targetIso) {
  if (!targetIso) return '';
  const norm = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(targetIso) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(targetIso)
    ? `${targetIso.replace(' ', 'T')}+07:00`
    : targetIso;
  const diffSec = Math.floor((Date.parse(norm) - Date.now()) / 1000);
  if (Number.isNaN(diffSec) || diffSec <= 0) return 'ปิดรับแล้ว';
  const days = Math.floor(diffSec / 86400);
  const hrs = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `เหลือ ${days} วัน ${hrs} ชม.`;
  if (hrs > 0) return `เหลือ ${hrs} ชม. ${mins} นาที`;
  return `เหลือ ${Math.max(1, mins)} นาที`;
}

function showToast(message, type = 'info') {
  const box = document.getElementById('toastBanner');
  const icon = document.getElementById('toastIcon');
  const text = document.getElementById('toastText');
  if (!box || !text) return;

  const palette = {
    success: { cls: 'bg-zinc-950 border-zinc-800 text-white', icon: 'fa-circle-check text-emerald-400' },
    error: { cls: 'bg-red-50 border-red-200 text-red-900', icon: 'fa-triangle-exclamation text-red-600' },
    info: { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info text-[#4C1D95]' }
  }[type] || { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info' };

  box.className = `fixed top-20 left-1/2 -translate-x-1/2 z-[70] w-[92%] max-w-md px-4 py-3 rounded-2xl shadow-lg border text-xs font-semibold flex items-center gap-2.5 no-print ${palette.cls}`;
  icon.className = `fa-solid ${palette.icon} text-sm shrink-0`;
  text.textContent = message;
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.add('hidden'), 3800);
}

function checkTwoStepConfirm(key, btnEl, confirmText = 'กดอีกครั้งเพื่อยืนยัน') {
  const now = Date.now();
  if (state.confirmArmed.key === key && now < state.confirmArmed.expiresAt) {
    state.confirmArmed = { key: '', expiresAt: 0 };
    if (btnEl && btnEl.dataset.origHtml) {
      btnEl.innerHTML = btnEl.dataset.origHtml;
      btnEl.classList.remove('!bg-red-600', '!text-white', '!border-red-600');
    }
    return true;
  }
  state.confirmArmed = { key, expiresAt: now + 3500 };
  if (btnEl) {
    const orig = btnEl.dataset.origHtml || btnEl.innerHTML;
    btnEl.dataset.origHtml = orig;
    btnEl.textContent = confirmText;
    btnEl.classList.add('!bg-red-600', '!text-white', '!border-red-600');
    setTimeout(() => {
      if (state.confirmArmed.key === key && Date.now() >= state.confirmArmed.expiresAt) {
        btnEl.innerHTML = orig;
        btnEl.classList.remove('!bg-red-600', '!text-white', '!border-red-600');
      }
    }, 3600);
  }
  return false;
}

async function withBtnLock(btn, fn, loadingText = 'กำลังดำเนินการ...') {
  if (!btn || btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin mr-1.5"></i><span>${escapeHTML(loadingText)}</span>`;
  try {
    return await fn();
  } finally {
    delete btn.dataset.busy;
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

async function callApi(payload) {
  const { data } = await ApiClient.postGateway(ACTIVITY_API, payload, {
    idToken: state.auth.idToken,
    lineAccessToken: state.auth.lineAccessToken
  });
  if (data?.isSessionExpired) {
    clearAuthSession(false);
    showToast(data.message || 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่', 'error');
    switchView('auth');
  }
  return data;
}

function isLoggedIn() {
  return Boolean(state.auth.idToken || state.auth.lineAccessToken);
}

// =========================================================================
// AUTHENTICATION (Google @mst.ac.th + LINE LIFF)
// =========================================================================
function restoreAuthSession() {
  try {
    const raw = sessionStorage.getItem(VIEWER_SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.idToken && parsed.exp && Date.now() < (parsed.exp - 60) * 1000) {
      state.auth = { idToken: parsed.idToken, lineAccessToken: '', email: parsed.email, name: parsed.name };
    } else {
      sessionStorage.removeItem(VIEWER_SESSION_KEY);
    }
  } catch {
    sessionStorage.removeItem(VIEWER_SESSION_KEY);
  }
}

function clearAuthSession(toast = true) {
  sessionStorage.removeItem(VIEWER_SESSION_KEY);
  try {
    if (window.liff && window.liff.isLoggedIn()) {
      window.liff.logout();
    }
  } catch {
    // ignore liff logout error
  }
  state.auth = { idToken: '', lineAccessToken: '', email: '', name: '' };
  state.viewer = null;
  state.myRegMap = {};
  state.eligibilityMap = {};
  state.myRegistrations = [];
  state.myDraftTeams = [];
  updateAuthHeaderUI();
  if (toast) showToast('ออกจากระบบเรียบร้อยแล้ว', 'info');
}

function updateAuthHeaderUI() {
  const loggedIn = isLoggedIn();
  const pill = document.getElementById('btnHeaderUserPill');
  const loginBtn = document.getElementById('btnHeaderLogin');
  const profileStrip = document.getElementById('myProfileStrip');

  if (loggedIn) {
    pill?.classList.remove('hidden');
    pill?.classList.add('flex');
    const cleanViewerName =
      stripThaiPrefix(state.viewer?.displayName || state.viewer?.fullName || state.auth.name) ||
      state.auth.email ||
      'ผู้ใช้งาน';
    safeSetText(document.getElementById('headerUserName'), cleanViewerName);
    loginBtn?.classList.add('hidden');

    profileStrip?.classList.remove('hidden');
    profileStrip?.classList.add('flex');
    safeSetText(document.getElementById('myProfileName'), cleanViewerName);
    const meta = [
      state.viewer?.userId ? `รหัส ${state.viewer.userId}` : '',
      state.viewer?.roomKey || state.viewer?.level || '',
      state.viewer?.plan || '',
      state.viewer?.email || state.auth.email
    ].filter(Boolean).join(' · ');
    safeSetText(document.getElementById('myProfileMeta'), meta);
  } else {
    pill?.classList.add('hidden');
    pill?.classList.remove('flex');
    loginBtn?.classList.remove('hidden');
    profileStrip?.classList.add('hidden');
    profileStrip?.classList.remove('flex');
  }

  const activeCount = Object.keys(state.myRegMap || {}).length;
  ['desktopMyCountBadge', 'mobileMyCountBadge'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = String(activeCount);
    el.classList.toggle('hidden', activeCount === 0);
  });
}

function mountGoogleButton() {
  const container = document.getElementById('googleSignInContainer');
  if (!container) return;
  const gis = window.google?.accounts?.id;
  if (!gis) {
    setTimeout(mountGoogleButton, 350);
    return;
  }
  gis.initialize({
    client_id: ENV_CONFIG.GOOGLE_CLIENT_ID,
    hosted_domain: ENV_CONFIG.ALLOWED_EMAIL_DOMAIN,
    auto_select: false,
    callback: async (response) => {
      const payload = parseJwtPayload(response?.credential);
      const email = String(payload?.email || '').trim().toLowerCase();
      const hd = String(payload?.hd || '').trim().toLowerCase();
      if (!payload || !email.endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`) || hd !== ENV_CONFIG.ALLOWED_EMAIL_DOMAIN) {
        showToast('กรุณาเข้าสู่ระบบด้วยอีเมลโรงเรียน (@mst.ac.th) เท่านั้น', 'error');
        return;
      }
      const sess = {
        idToken: response.credential,
        email,
        name: payload.name || email,
        exp: Number(payload.exp) || 0
      };
      sessionStorage.setItem(VIEWER_SESSION_KEY, JSON.stringify(sess));
      state.auth = { idToken: sess.idToken, lineAccessToken: '', email: sess.email, name: sess.name };
      await onAuthSuccess();
    }
  });
  container.innerHTML = '';
  gis.renderButton(container, { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', width: 280 });
}

let liffInitPromise = null;

function getActivityLiffId() {
  return String(ENV_CONFIG.LIFF_IDS?.ACTIVITY || '').trim();
}

function getCleanLiffRedirectUri() {
  const u = new URL(window.location.href);
  ['code', 'state', 'liffClientId', 'liffRedirectUri', 'error', 'error_description'].forEach((k) =>
    u.searchParams.delete(k)
  );
  return u.toString();
}

async function ensureLiffReady() {
  const liffId = getActivityLiffId();
  if (!window.liff || !liffId) return false;
  if (!liffInitPromise) {
    liffInitPromise = window.liff.init({ liffId }).catch((err) => {
      liffInitPromise = null;
      throw err;
    });
  }
  await liffInitPromise;
  return true;
}

async function verifyLineViewerWithServer(token, fallbackName = '') {
  state.auth = { idToken: '', lineAccessToken: token, email: '', name: fallbackName || 'สมาชิก LINE Connect' };
  const profRes = await callApi({ action: 'getViewerProfile' });
  if (profRes?.status === 'success' && profRes.viewer) {
    state.viewer = profRes.viewer;
    return { ok: true };
  }
  clearAuthSession(false);
  return {
    ok: false,
    message: profRes?.message || 'กรุณายืนยันตัวตนและผูกบัญชีในระบบ MSTSC Connect ก่อนใช้งาน'
  };
}

async function initLineLiffAuto() {
  if (state.auth.idToken) return;
  try {
    const ready = await ensureLiffReady();
    if (!ready || !window.liff.isLoggedIn()) return;
    const token = window.liff.getAccessToken();
    if (!token) return;
    const prof = await window.liff.getProfile().catch(() => null);
    const check = await verifyLineViewerWithServer(token, prof?.displayName || '');
    if (!check.ok) {
      showToast(check.message, 'error');
    }
  } catch (err) {
    console.warn('LIFF init skipped:', err?.message || err);
  }
}

async function triggerLineLogin() {
  const liffId = getActivityLiffId();
  if (!liffId) {
    showToast('ยังไม่ได้ตั้งค่า LINE LIFF ID สำหรับระบบกิจกรรม กรุณาใช้ Google @mst.ac.th', 'error');
    return;
  }
  if (!window.liff) {
    showToast('กำลังโหลด LINE SDK กรุณาลองกดใหม่อีกครั้ง', 'error');
    return;
  }
  try {
    await ensureLiffReady();
    if (!window.liff.isLoggedIn()) {
      window.liff.login({ redirectUri: getCleanLiffRedirectUri() });
      return;
    }
    const token = window.liff.getAccessToken() || '';
    if (!token) {
      window.liff.logout();
      window.liff.login({ redirectUri: getCleanLiffRedirectUri() });
      return;
    }
    const prof = await window.liff.getProfile().catch(() => null);
    const check = await verifyLineViewerWithServer(token, prof?.displayName || '');
    if (!check.ok) {
      showToast(check.message, 'error');
      return;
    }
    await onAuthSuccess();
  } catch (err) {
    console.error('LINE Login Error:', err);
    showToast('ไม่สามารถเชื่อมต่อ LINE ได้ กรุณาเปิดผ่านเบราว์เซอร์ปกติหรือตรวจสอบ LIFF Endpoint', 'error');
  }
}

async function onAuthSuccess() {
  showToast('เข้าสู่ระบบสำเร็จ กำลังดึงข้อมูลโปรไฟล์...', 'success');
  await loadPublicHub(true);
  if (typeof state.postLoginAction === 'function') {
    const fn = state.postLoginAction;
    state.postLoginAction = null;
    await fn();
  } else {
    switchView('hub');
  }
}

// =========================================================================
// VIEW ROUTING
// =========================================================================
function switchView(viewName) {
  if (viewName === 'auth' && isLoggedIn()) {
    viewName = 'my-activities';
  }
  state.currentView = viewName;
  ['hub', 'detail', 'register', 'my-activities', 'ticket', 'auth'].forEach((name) => {
    document.getElementById(`view-${name}`)?.classList.toggle('hidden', name !== viewName);
  });

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    const active =
      btn.dataset.nav === viewName ||
      (['detail', 'register'].includes(viewName) && btn.dataset.nav === 'hub') ||
      (viewName === 'ticket' && btn.dataset.nav === 'my-activities');
    btn.classList.toggle('active', active);
  });

  if (viewName === 'auth') {
    updateAuthHeaderUI();
    if (!isLoggedIn()) mountGoogleButton();
  }
  if (viewName === 'my-activities') {
    loadMyActivities();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// =========================================================================
// VIEW 1: ACTIVITY HUB
// =========================================================================
async function loadPublicHub(silent = false) {
  const skel = document.getElementById('hubSkeleton');
  const grid = document.getElementById('activitiesGrid');
  const empty = document.getElementById('hubEmptyState');
  const retry = document.getElementById('btnRetryHub');

  if (!silent) {
    skel?.classList.remove('hidden');
    grid?.classList.add('hidden');
    empty?.classList.add('hidden');
  }

  try {
    const res = await callApi({ action: 'getPublicActivities' });
    skel?.classList.add('hidden');
    if (res.status !== 'success') {
      safeSetText(document.getElementById('hubEmptyTitle'), 'ไม่สามารถโหลดรายการกิจกรรมได้');
      safeSetText(document.getElementById('hubEmptySub'), res.message || 'กรุณาลองใหม่อีกครั้ง');
      retry?.classList.remove('hidden');
      empty?.classList.remove('hidden');
      return;
    }

    state.viewer = res.viewer || state.viewer;
    state.activities = res.activities || [];
    state.myRegMap = res.myRegMap || {};
    state.eligibilityMap = res.eligibilityMap || {};

    updateAuthHeaderUI();
    renderActivitiesGrid();
    startCountdownTicker();
  } catch {
    skel?.classList.add('hidden');
    safeSetText(document.getElementById('hubEmptyTitle'), 'เชื่อมต่อระบบไม่สำเร็จ');
    safeSetText(document.getElementById('hubEmptySub'), 'กรุณาตรวจสอบสัญญาณอินเทอร์เน็ตแล้วลองใหม่');
    retry?.classList.remove('hidden');
    empty?.classList.remove('hidden');
  }
}

function startCountdownTicker() {
  clearInterval(state.countdownTimer);
  state.countdownTimer = setInterval(() => {
    document.querySelectorAll('[data-countdown-iso]').forEach((el) => {
      el.textContent = formatCountdown(el.dataset.countdownIso);
    });
  }, 30000);
}

function renderActivitiesGrid() {
  const grid = document.getElementById('activitiesGrid');
  const empty = document.getElementById('hubEmptyState');
  const retry = document.getElementById('btnRetryHub');
  if (!grid) return;

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.activities.filter((a) => {
    if (state.filterCategory !== 'ALL' && a.category !== state.filterCategory) return false;
    if (state.filterStatus === 'OPEN' && (!a.window_open || a.is_full)) return false;
    if (state.filterStatus === 'ALMOST_FULL') {
      if (!a.window_open || a.seat_limit <= 0 || a.is_full) return false;
      if (a.seats_taken / a.seat_limit < 0.75) return false;
    }
    if (state.filterStatus === 'WAITLIST' && !(a.window_open && a.is_full && a.waitlist_enabled)) return false;
    if (state.filterStatus === 'CLOSED' && a.window_open) return false;
    if (q) {
      const hay = `${a.title} ${a.description} ${a.location} ${CATEGORY_LABELS[a.category] || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    grid.classList.add('hidden');
    safeSetText(document.getElementById('hubEmptyTitle'), q ? `ไม่พบกิจกรรมที่ตรงกับ "${state.searchQuery}"` : 'ไม่พบกิจกรรมตามตัวกรองที่เลือก');
    safeSetText(document.getElementById('hubEmptySub'), 'ลองเลือกหมวดหมู่ "ทั้งหมด" หรือล้างคำค้นหา');
    retry?.classList.add('hidden');
    empty?.classList.remove('hidden');
    return;
  }

  empty?.classList.add('hidden');
  grid.classList.remove('hidden');

  grid.innerHTML = filtered
    .map((a) => {
      const myReg = state.myRegMap[a.id];
      const elig = state.eligibilityMap[a.id];
      const seatLimit = Number(a.seat_limit) || 0;
      const seatsTaken = Number(a.seats_taken) || 0;
      const pct = seatLimit > 0 ? Math.min(100, Math.round((seatsTaken / seatLimit) * 100)) : 0;
      const unitLabel = a.reg_mode === 'TEAM' ? 'ทีม' : 'คน';

      let ribbon = '';
      if (!a.window_open) ribbon = a.window_state === 'UPCOMING' ? 'เร็วๆ นี้' : 'ปิดรับแล้ว';
      else if (a.is_full) ribbon = a.waitlist_enabled ? 'เปิดรับสำรอง' : 'เต็มแล้ว';

      let eligBadge = '';
      if (myReg) {
        const meta = REG_STATUS_META[myReg.status] || { label: 'กำลังจัดทีม', cls: 'bg-purple-50 text-[#4C1D95] border-purple-200' };
        eligBadge = `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${meta.cls}"><i class="fa-solid fa-check"></i>${escapeHTML(meta.label)}</span>`;
      } else if (state.viewer && elig) {
        eligBadge = elig.eligible
          ? '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold"><i class="fa-solid fa-circle-check"></i>มีสิทธิ์สมัคร</span>'
          : `<span title="${escapeHTML(elig.reason)}" class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-zinc-100 text-zinc-500 border border-zinc-200 text-[10px] font-bold"><i class="fa-solid fa-ban"></i>ไม่ตรงเงื่อนไข</span>`;
      }

      const barColor = pct >= 95 ? 'bg-red-500' : pct >= 75 ? 'bg-amber-500' : 'bg-[#4C1D95]';

      return `
        <article data-open-activity="${escapeHTML(a.id)}" role="button" tabindex="0" class="mst-card mst-card-hover overflow-hidden flex flex-col cursor-pointer group">
          <div class="aspect-[16/10] bg-zinc-100 relative overflow-hidden">
            <img src="${escapeHTML(safeImageUrl(a.cover_url))}" alt="${escapeHTML(a.title)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ${!a.window_open ? 'grayscale opacity-75' : ''}">
            <div class="absolute top-3 left-3 flex flex-wrap gap-1.5">
              <span class="px-2.5 py-1 rounded-full bg-white/95 backdrop-blur text-zinc-900 text-[10px] font-bold shadow-xs">${escapeHTML(CATEGORY_LABELS[a.category] || a.category)}</span>
              <span class="px-2.5 py-1 rounded-full bg-zinc-950/85 text-white text-[10px] font-bold">${escapeHTML(MODE_LABELS[a.reg_mode] || a.reg_mode)}</span>
            </div>
            ${ribbon ? `<span class="act-ribbon">${escapeHTML(ribbon)}</span>` : ''}
          </div>

          <div class="p-5 flex-1 flex flex-col gap-3">
            <div class="flex items-start justify-between gap-2">
              <h3 class="text-sm sm:text-base font-extrabold text-zinc-950 leading-snug line-clamp-2">${escapeHTML(a.title)}</h3>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              ${eligBadge}
              ${a.max_per_room > 0 ? `<span class="px-2 py-0.5 rounded-full bg-purple-50 text-[#4C1D95] text-[10px] font-bold">จำกัดห้องละ ${a.max_per_room}</span>` : ''}
              ${a.exclusivity_group ? `<span class="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[10px] font-semibold">ห้ามลงซ้อนในกลุ่ม</span>` : ''}
            </div>

            ${state.viewer && elig && !elig.eligible && !myReg ? `<p class="text-[11px] text-red-600 bg-red-50/70 rounded-xl px-2.5 py-1.5 leading-snug">${escapeHTML(elig.reason)}</p>` : ''}

            <div class="text-[11px] text-zinc-500 space-y-1">
              ${a.event_start_date ? `<p class="truncate"><i class="fa-regular fa-calendar w-4 text-zinc-400"></i>${escapeHTML(formatThaiDate(a.event_start_date))}${a.event_time_text ? ` · ${escapeHTML(a.event_time_text)}` : ''}</p>` : ''}
              ${a.location ? `<p class="truncate"><i class="fa-solid fa-location-dot w-4 text-zinc-400"></i>${escapeHTML(a.location)}</p>` : ''}
            </div>

            <!-- Real-time Seat Progress -->
            <div class="mt-auto pt-3 border-t border-zinc-100 space-y-2">
              <div class="flex items-center justify-between text-[11px] font-semibold">
                <span class="text-zinc-500">${seatLimit > 0 ? `สมัครแล้ว ${seatsTaken} / ${seatLimit} ${unitLabel}` : `ผู้สมัครแล้ว ${seatsTaken} ${unitLabel} (ไม่จำกัด)`}</span>
                <span class="text-zinc-900 font-bold" data-countdown-iso="${escapeHTML(a.reg_close_at)}">${escapeHTML(a.window_open ? formatCountdown(a.reg_close_at) : a.window_reason)}</span>
              </div>
              ${seatLimit > 0 ? `<div class="h-1.5 w-full rounded-full bg-zinc-100 overflow-hidden"><div class="h-full rounded-full ${barColor} transition-all" style="width:${pct}%"></div></div>` : ''}
              <p class="text-[10px] text-zinc-400">ปิดรับสมัคร: ${escapeHTML(formatThaiDate(a.reg_close_at, true))}</p>
            </div>
          </div>
        </article>`;
    })
    .join('');
}

// =========================================================================
// VIEW 2: ACTIVITY DETAIL
// =========================================================================
async function openActivityDetail(activityIdOrSlug, isSlug = false) {
  const wrap = document.getElementById('detailContentWrap');
  if (wrap) {
    wrap.innerHTML = '<div class="lg:col-span-12 mst-card p-10 text-center text-xs text-zinc-400"><i class="fa-solid fa-circle-notch fa-spin text-[#4C1D95] mr-2"></i>กำลังโหลดรายละเอียดกิจกรรม...</div>';
  }
  switchView('detail');

  const res = await callApi({
    action: 'getActivityDetail',
    ...(isSlug ? { slug: activityIdOrSlug } : { activityId: activityIdOrSlug })
  });

  if (res.status !== 'success' || !res.activity) {
    showToast(res.message || 'ไม่พบข้อมูลกิจกรรม', 'error');
    switchView('hub');
    return;
  }

  if (res.viewer) {
    state.viewer = res.viewer;
    updateAuthHeaderUI();
  }
  state.detailBundle = res;
  renderActivityDetail();
}

function describeEligibility(rules) {
  const r = rules || { type: 'all' };
  const parts = [];
  const typeMap = {
    all: 'เปิดรับทุกกลุ่ม (นักเรียน / ครู / ศิษย์เก่า)',
    students_only: 'นักเรียนปัจจุบัน (ม.1–ม.6)',
    junior: 'นักเรียน ม.ต้น (ม.1–ม.3)',
    senior: 'นักเรียน ม.ปลาย (ม.4–ม.6)',
    custom_level: `เฉพาะกลุ่ม: ${(r.levels || []).join(', ') || '-'}`,
    custom_room: `เฉพาะห้องเรียน: ${(r.rooms || []).join(', ') || '-'}`,
    custom_plan: `เฉพาะแผนการเรียน: ${(r.plans || []).join(', ') || '-'}`
  };
  parts.push(typeMap[r.type] || typeMap.all);
  if (r.gender === 'M') parts.push('เฉพาะนักเรียนชาย');
  if (r.gender === 'F') parts.push('เฉพาะนักเรียนหญิง');
  if (r.sc_only) parts.push('เฉพาะกรรมการสภานักเรียนวาระปัจจุบัน');
  return parts.join(' · ');
}

function renderActivityDetail() {
  const wrap = document.getElementById('detailContentWrap');
  const { activity: a, eligibility, myRegistration, myTeam, waitlistCount } = state.detailBundle || {};
  if (!wrap || !a) return;

  const unitLabel = a.reg_mode === 'TEAM' ? 'ทีม' : 'คน';
  const pct = a.seat_limit > 0 ? Math.min(100, Math.round((a.seats_taken / a.seat_limit) * 100)) : 0;

  let ctaHtml = '';
  if (myRegistration) {
    const meta = REG_STATUS_META[myRegistration.status] || REG_STATUS_META.PENDING_REVIEW;
    ctaHtml = `
      <div class="rounded-2xl border p-4 space-y-3 ${meta.cls}">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-extrabold">สถานะของคุณ: ${escapeHTML(meta.label)}</span>
          <span class="font-code text-xs font-bold">${escapeHTML(myRegistration.id)}</span>
        </div>
        ${myRegistration.status === 'WAITLIST' && myRegistration.waitlist_position ? `<p class="text-xs">ลำดับคิวสำรองของคุณ: <strong>คิวที่ ${myRegistration.waitlist_position}</strong></p>` : ''}
        ${myRegistration.admin_note ? `<p class="text-xs">หมายเหตุ: ${escapeHTML(myRegistration.admin_note)}</p>` : ''}
        <div class="flex flex-wrap gap-2">
          <button type="button" data-open-ticket="${escapeHTML(myRegistration.id)}" class="flex-1 py-2.5 px-4 rounded-full bg-zinc-950 text-white text-xs font-bold">
            <i class="fa-solid fa-qrcode mr-1"></i> เปิดบัตร E-Ticket
          </button>
          ${myRegistration.status === 'REVISION_REQUIRED' ? `<button type="button" id="btnStartRevise" class="flex-1 py-2.5 px-4 rounded-full bg-amber-600 text-white text-xs font-bold"><i class="fa-solid fa-pen mr-1"></i> แก้ไขใบสมัคร</button>` : ''}
        </div>
      </div>`;
  } else if (myTeam && myTeam.status === 'DRAFT') {
    ctaHtml = `
      <div class="rounded-2xl bg-purple-50 border border-purple-200 p-4 space-y-3">
        <p class="text-xs font-extrabold text-[#4C1D95]">คุณอยู่ในทีม "${escapeHTML(myTeam.team_name)}" (ยังไม่ส่งใบสมัคร)</p>
        <button type="button" id="btnContinueRegister" class="w-full py-3 rounded-full bg-[#4C1D95] text-white text-xs font-bold">
          จัดการทีมและส่งใบสมัคร <i class="fa-solid fa-arrow-right ml-1"></i>
        </button>
      </div>`;
  } else if (!a.window_open) {
    ctaHtml = `<div class="rounded-2xl bg-zinc-100 p-4 text-center text-xs font-bold text-zinc-500"><i class="fa-solid fa-lock mr-1.5"></i>${escapeHTML(a.window_reason)}</div>`;
  } else if (a.is_full && !a.waitlist_enabled) {
    ctaHtml = '<div class="rounded-2xl bg-red-50 border border-red-200 p-4 text-center text-xs font-bold text-red-700"><i class="fa-solid fa-circle-xmark mr-1.5"></i>ที่นั่งเต็มแล้ว</div>';
  } else if (isLoggedIn() && eligibility && !eligibility.eligible) {
    ctaHtml = `<div class="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs font-semibold text-red-800 space-y-1"><p class="font-extrabold"><i class="fa-solid fa-ban mr-1"></i>บัญชีของคุณไม่ตรงตามเงื่อนไข</p><p>${escapeHTML(eligibility.reason)}</p></div>`;
  } else {
    const label = !isLoggedIn()
      ? 'เข้าสู่ระบบเพื่อสมัครเข้าร่วม'
      : a.is_full && a.waitlist_enabled
        ? 'ลงชื่อสำรอง (Waitlist)'
        : a.reg_mode === 'TEAM'
          ? 'สร้างทีม / เข้าร่วมทีมด้วยรหัส'
          : 'สมัครเข้าร่วมกิจกรรมนี้';
    ctaHtml = `
      <button type="button" id="btnStartRegister" class="w-full py-3.5 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs sm:text-sm font-bold transition flex items-center justify-center gap-2">
        <span>${escapeHTML(label)}</span>
        <i class="fa-solid fa-arrow-right text-[11px]"></i>
      </button>`;
  }

  const rulePills = [];
  if (a.reg_mode === 'TEAM') {
    rulePills.push(`สมาชิกหลัก ${a.team_min_size}–${a.team_max_size} คน`);
    if (a.team_reserve_max > 0) rulePills.push(`ตัวสำรองสูงสุด ${a.team_reserve_max} คน`);
    if (a.team_same_room_only) rulePills.push('สมาชิกต้องอยู่ห้องเดียวกัน');
    if (a.team_mixed_gender) rulePills.push('ทีมคู่ผสม (ชาย-หญิง)');
    if (a.team_require_member_confirm) rulePills.push('สมาชิกต้องกดยืนยันก่อนส่ง');
  }
  if (a.max_per_room > 0) rulePills.push(`จำกัดห้องละ ${a.max_per_room} ${unitLabel}`);
  if (a.exclusivity_group) rulePills.push(`กลุ่มห้ามสมัครซ้อน: ${a.exclusivity_group}`);
  if (a.activity_hours > 0) rulePills.push(`รับชั่วโมงกิจกรรม ${a.activity_hours} ชม.`);

  wrap.innerHTML = `
    <div class="lg:col-span-7 space-y-5">
      <div class="rounded-3xl overflow-hidden border border-zinc-200/80 bg-zinc-50 aspect-[16/10]">
        <img src="${escapeHTML(safeImageUrl(a.cover_url))}" alt="${escapeHTML(a.title)}" class="w-full h-full object-cover">
      </div>

      <div class="mst-card p-6 sm:p-7 space-y-5">
        <div class="space-y-2.5">
          <div class="flex flex-wrap gap-1.5">
            <span class="px-3 py-1 rounded-full bg-purple-50 text-[#4C1D95] text-[11px] font-bold">${escapeHTML(CATEGORY_LABELS[a.category] || a.category)}</span>
            <span class="px-3 py-1 rounded-full bg-zinc-950 text-white text-[11px] font-bold">${escapeHTML(MODE_LABELS[a.reg_mode] || a.reg_mode)}</span>
            <span class="px-3 py-1 rounded-full border border-zinc-200 text-zinc-600 text-[11px] font-semibold">${a.approval_mode === 'AUTO' ? 'อนุมัติอัตโนมัติ' : 'รอตรวจสอบใบสมัคร'}</span>
          </div>
          <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-950 leading-tight">${escapeHTML(a.title)}</h1>
        </div>

        <div class="space-y-2 pt-3 border-t border-zinc-100">
          <h3 class="text-xs font-extrabold uppercase tracking-wider text-zinc-500">รายละเอียดกิจกรรม</h3>
          <p class="text-xs sm:text-sm text-zinc-600 leading-relaxed whitespace-pre-line">${escapeHTML(a.description || 'ไม่มีรายละเอียดเพิ่มเติม')}</p>
        </div>

        ${a.schedule_detail ? `
          <div class="space-y-2 pt-3 border-t border-zinc-100">
            <h3 class="text-xs font-extrabold uppercase tracking-wider text-zinc-500">กำหนดการ</h3>
            <p class="text-xs sm:text-sm text-zinc-600 leading-relaxed whitespace-pre-line">${escapeHTML(a.schedule_detail)}</p>
          </div>` : ''}

        ${rulePills.length > 0 ? `
          <div class="space-y-2 pt-3 border-t border-zinc-100">
            <h3 class="text-xs font-extrabold uppercase tracking-wider text-zinc-500">กติกาและเงื่อนไข</h3>
            <div class="flex flex-wrap gap-2">
              ${rulePills.map((t) => `<span class="px-3 py-1.5 rounded-xl bg-zinc-50 border border-zinc-200 text-xs font-semibold text-zinc-700">${escapeHTML(t)}</span>`).join('')}
            </div>
          </div>` : ''}
      </div>
    </div>

    <div class="lg:col-span-5 lg:sticky lg:top-24 space-y-4">
      <div class="mst-card p-6 space-y-5">
        <div class="space-y-3 text-xs">
          <div class="flex items-start gap-3">
            <i class="fa-regular fa-calendar text-[#4C1D95] mt-0.5 w-4 text-center"></i>
            <div>
              <p class="font-bold text-zinc-900">วันและเวลาจัดกิจกรรม</p>
              <p class="text-zinc-500">${escapeHTML(formatThaiDate(a.event_start_date))}${a.event_end_date && a.event_end_date !== a.event_start_date ? ` – ${escapeHTML(formatThaiDate(a.event_end_date))}` : ''}${a.event_time_text ? ` (${escapeHTML(a.event_time_text)})` : ''}</p>
            </div>
          </div>
          <div class="flex items-start gap-3">
            <i class="fa-solid fa-location-dot text-[#4C1D95] mt-0.5 w-4 text-center"></i>
            <div>
              <p class="font-bold text-zinc-900">สถานที่</p>
              <p class="text-zinc-500">${escapeHTML(a.location || '-')}</p>
            </div>
          </div>
          <div class="flex items-start gap-3">
            <i class="fa-solid fa-user-check text-[#4C1D95] mt-0.5 w-4 text-center"></i>
            <div>
              <p class="font-bold text-zinc-900">คุณสมบัติผู้สมัคร</p>
              <p class="text-zinc-500">${escapeHTML(describeEligibility(a.eligibility))}</p>
            </div>
          </div>
          <div class="flex items-start gap-3">
            <i class="fa-regular fa-clock text-[#4C1D95] mt-0.5 w-4 text-center"></i>
            <div>
              <p class="font-bold text-zinc-900">ช่วงเวลารับสมัคร</p>
              <p class="text-zinc-500">${escapeHTML(formatThaiDate(a.reg_open_at, true))} – ${escapeHTML(formatThaiDate(a.reg_close_at, true))}</p>
            </div>
          </div>
        </div>

        <div class="rounded-2xl bg-zinc-50 border border-zinc-200/70 p-4 space-y-2">
          <div class="flex items-center justify-between text-xs font-bold">
            <span class="text-zinc-600">จำนวนที่รับสมัคร</span>
            <span class="text-zinc-950">${a.seat_limit > 0 ? `${a.seats_taken} / ${a.seat_limit} ${unitLabel}` : `${a.seats_taken} ${unitLabel} (ไม่จำกัด)`}</span>
          </div>
          ${a.seat_limit > 0 ? `<div class="h-2 w-full rounded-full bg-zinc-200 overflow-hidden"><div class="h-full rounded-full ${a.is_full ? 'bg-red-500' : 'bg-[#4C1D95]'}" style="width:${pct}%"></div></div>` : ''}
          ${a.waitlist_enabled ? `<p class="text-[11px] text-zinc-500">รายชื่อสำรอง (Waitlist): ${Number(waitlistCount || 0)}${a.waitlist_limit > 0 ? ` / ${a.waitlist_limit}` : ''} ${unitLabel}</p>` : ''}
        </div>

        ${ctaHtml}
      </div>
    </div>`;
}

// =========================================================================
// VIEW 3: FULL-SCREEN REGISTRATION & TEAM BUILDER
// =========================================================================
function openRegisterView(mode = 'NEW', existingReg = null) {
  if (!isLoggedIn()) {
    state.postLoginAction = () => openActivityDetail(state.detailBundle.activity.id);
    switchView('auth');
    return;
  }
  const { activity, myTeam } = state.detailBundle || {};
  if (!activity) return;

  state.registerContext = { mode, activity, existingReg, team: myTeam || null };
  state.pendingFiles.clear();
  state.pendingTeamLogo = { base64: '', mimeType: '' };
  state.teamLookupResult = null;

  safeSetText(document.getElementById('registerModePill'), mode === 'REVISION' ? 'แก้ไขใบสมัคร' : MODE_LABELS[activity.reg_mode] || activity.reg_mode);
  safeSetText(document.getElementById('registerEyebrow'), mode === 'REVISION' ? 'REVISE APPLICATION' : 'REGISTRATION FORM');
  safeSetText(document.getElementById('registerActivityTitle'), activity.title);
  safeSetText(document.getElementById('registerActivityMeta'), `${CATEGORY_LABELS[activity.category] || activity.category} · ${activity.location || '-'}`);

  // Revision Banner
  const revBox = document.getElementById('revisionNoticeBox');
  if (mode === 'REVISION' && existingReg) {
    revBox?.classList.remove('hidden');
    safeSetText(document.getElementById('revisionAdminNote'), existingReg.admin_note || 'กรุณาตรวจสอบและแก้ไขข้อมูลให้ครบถ้วน');
  } else {
    revBox?.classList.add('hidden');
  }

  // Read-only Auto-Fill Profile
  const v = state.viewer || {};
  const roomText = v.roomKey || v.level || '-';
  const planText = v.plan && v.plan !== '-' ? ` · ${escapeHTML(v.plan)}` : '';
  document.getElementById('regProfileGrid').innerHTML = `
    <div class="space-y-1">
      <p class="text-sm font-extrabold text-zinc-950">${escapeHTML(stripThaiPrefix(v.fullName) || '-')}</p>
      <p class="text-xs font-semibold text-zinc-500">
        รหัส <span class="font-mono font-bold text-zinc-900">${escapeHTML(v.userId || '-')}</span> · <span class="font-bold text-[#4C1D95]">${escapeHTML(roomText)}</span>${planText}
      </p>
    </div>`;

  const phoneInput = document.getElementById('regPhoneInput');
  if (phoneInput) phoneInput.value = existingReg?.phone || '';
  const pdpaChk = document.getElementById('chkRegPdpa');
  if (pdpaChk) pdpaChk.checked = mode === 'REVISION';

  renderDynamicFormFields(activity.form_schema || [], existingReg?.answers || {});
  renderTeamBuilderIfNeeded();

  switchView('register');
}

function renderDynamicFormFields(schema, existingAnswers = {}) {
  const box = document.getElementById('dynamicFieldsContainer');
  if (!box) return;
  if (!Array.isArray(schema) || schema.length === 0) {
    box.innerHTML = '';
    return;
  }

  box.innerHTML = schema
    .map((f) => {
      const fid = escapeHTML(f.id);
      const reqMark = f.required ? '<span class="text-red-500 ml-0.5">*</span>' : '';
      const reqAttr = f.required ? 'required' : '';
      const val = existingAnswers[f.id];
      const helpHtml = f.helpText ? `<p class="text-[11px] text-zinc-400 mt-1">${escapeHTML(f.helpText)}</p>` : '';

      let inputHtml = '';
      if (f.type === 'textarea') {
        inputHtml = `<textarea data-dyn-field="${fid}" rows="3" ${reqAttr} placeholder="${escapeHTML(f.placeholder || '')}" class="act-input">${escapeHTML(val || '')}</textarea>`;
      } else if (f.type === 'select') {
        const opts = (f.options || [])
          .map((o) => `<option value="${escapeHTML(o)}" ${val === o ? 'selected' : ''}>${escapeHTML(o)}</option>`)
          .join('');
        inputHtml = `<select data-dyn-field="${fid}" ${reqAttr} class="act-input"><option value="">-- เลือกตัวเลือก --</option>${opts}</select>`;
      } else if (f.type === 'radio') {
        inputHtml = `<div class="space-y-1.5">${(f.options || [])
          .map(
            (o) => `
            <label class="flex items-center gap-2.5 p-2.5 rounded-xl border border-zinc-200 hover:border-zinc-400 cursor-pointer text-xs font-medium">
              <input type="radio" name="dyn_radio_${fid}" data-dyn-radio="${fid}" value="${escapeHTML(o)}" ${val === o ? 'checked' : ''} ${reqAttr} class="accent-[#4C1D95]">
              <span>${escapeHTML(o)}</span>
            </label>`
          )
          .join('')}</div>`;
      } else if (f.type === 'checkbox') {
        const arr = Array.isArray(val) ? val : [];
        inputHtml = `<div class="space-y-1.5">${(f.options || [])
          .map(
            (o) => `
            <label class="flex items-center gap-2.5 p-2.5 rounded-xl border border-zinc-200 hover:border-zinc-400 cursor-pointer text-xs font-medium">
              <input type="checkbox" data-dyn-check="${fid}" value="${escapeHTML(o)}" ${arr.includes(o) ? 'checked' : ''} class="accent-[#4C1D95] rounded">
              <span>${escapeHTML(o)}</span>
            </label>`
          )
          .join('')}</div>`;
      } else if (f.type === 'file') {
        const hasPrev = Boolean(val && val.hasFile);
        inputHtml = `
          <div class="rounded-2xl border border-dashed border-zinc-300 bg-zinc-50/70 p-4 space-y-2">
            <input type="file" data-dyn-file="${fid}" data-max-mb="${Number(f.maxSizeMb) || 5}" accept="image/jpeg,image/png,image/webp,application/pdf" class="block w-full text-xs text-zinc-500 file:mr-3 file:py-1.5 file:px-3.5 file:rounded-full file:border file:border-zinc-200 file:bg-white file:text-xs file:font-semibold file:text-zinc-800">
            <p id="fileStatus_${fid}" class="text-[11px] font-semibold ${hasPrev ? 'text-emerald-700' : 'text-zinc-400'}">
              ${hasPrev ? `แนบไฟล์เดิมไว้แล้ว: ${escapeHTML(val.fileName)} (อัปโหลดใหม่เพื่อแทนที่ได้)` : `รองรับ JPG, PNG, WEBP, PDF ขนาดไม่เกิน ${Number(f.maxSizeMb) || 5} MB`}
            </p>
          </div>`;
      } else {
        const htmlType = ['number', 'date', 'url'].includes(f.type) ? f.type : 'text';
        inputHtml = `<input type="${htmlType}" data-dyn-field="${fid}" value="${escapeHTML(val || '')}" ${reqAttr} placeholder="${escapeHTML(f.placeholder || '')}" class="act-input">`;
      }

      return `
        <div>
          <label class="block text-xs font-bold text-zinc-700 mb-1.5">${escapeHTML(f.label)}${reqMark}</label>
          ${inputHtml}
          ${helpHtml}
        </div>`;
    })
    .join('');
}

function renderTeamBuilderIfNeeded() {
  const container = document.getElementById('teamBuilderContainer');
  const formEl = document.getElementById('registrationForm');
  const submitLabel = document.getElementById('btnSubmitRegistrationLabel');
  const ctx = state.registerContext;
  if (!container || !formEl || !ctx) return;

  const { activity: a, mode, team } = ctx;
  if (a.reg_mode !== 'TEAM' || mode === 'REVISION') {
    container.classList.add('hidden');
    formEl.classList.remove('hidden');
    if (submitLabel) submitLabel.textContent = mode === 'REVISION' ? 'บันทึกและส่งข้อมูลแก้ไข' : 'ยืนยันส่งใบสมัคร';
    return;
  }

  container.classList.remove('hidden');

  // กรณียังไม่มีทีม -> แสดงฟอร์มสร้างทีมใหม่ หรือ กรอกโค้ดเข้าทีมเพื่อน
  if (!team) {
    formEl.classList.add('hidden');
    container.innerHTML = `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="rounded-2xl border border-zinc-200 p-5 space-y-3.5">
          <div>
            <p class="text-xs font-extrabold text-zinc-950"><i class="fa-solid fa-plus-circle text-[#4C1D95] mr-1.5"></i>สร้างทีมใหม่ (เป็นหัวหน้าทีม)</p>
            <p class="text-[11px] text-zinc-500 mt-0.5">รับสมาชิกหลัก ${a.team_min_size}–${a.team_max_size} คน${a.team_reserve_max > 0 ? ` · ตัวสำรอง ${a.team_reserve_max} คน` : ''}</p>
          </div>
          <input type="text" id="inputCreateTeamName" maxlength="80" placeholder="ตั้งชื่อทีมของคุณ..." class="act-input">
          ${a.team_allow_logo ? `
            <div>
              <label class="block text-[11px] font-bold text-zinc-500 mb-1">โลโก้ทีม (ไม่บังคับ)</label>
              <input type="file" id="inputTeamLogoFile" accept="image/jpeg,image/png,image/webp" class="text-xs w-full text-zinc-500 file:mr-2 file:py-1 file:px-3 file:rounded-full file:border file:border-zinc-200 file:bg-zinc-50 file:text-xs file:font-semibold">
            </div>` : ''}
          <button type="button" id="btnCreateTeam" class="w-full py-2.5 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs font-bold transition">
            สร้างทีมและรับรหัสเชิญเพื่อน
          </button>
        </div>

        <div class="rounded-2xl border border-zinc-200 p-5 space-y-3.5 flex flex-col justify-between">
          <div class="space-y-2">
            <p class="text-xs font-extrabold text-zinc-950"><i class="fa-solid fa-key text-[#4C1D95] mr-1.5"></i>เข้าร่วมทีมด้วยรหัสเชิญ</p>
            <p class="text-[11px] text-zinc-500">กรอกรหัส <span class="font-code font-bold">TEAM-XXXXXX</span> ที่ได้รับจากหัวหน้าทีม</p>
            <input type="text" id="inputJoinTeamCode" maxlength="16" placeholder="TEAM-XXXXXX" class="act-input font-code uppercase font-bold">
          </div>
          <button type="button" id="btnJoinTeamCode" class="w-full py-2.5 rounded-full border border-zinc-950 text-zinc-950 hover:bg-zinc-950 hover:text-white text-xs font-bold transition">
            เข้าร่วมทีมนี้
          </button>
        </div>
      </div>`;
    return;
  }

  // มีทีมแล้ว -> แสดงหน้าจัดการสมาชิกทีม
  const isLeader = team.leader_user_id === state.viewer?.userId;
  const members = team.members || [];
  const mainMembers = members.filter((m) => m.member_role !== 'RESERVE');
  const reserveMembers = members.filter((m) => m.member_role === 'RESERVE');
  const myMemberRec = members.find((m) => m.user_id === state.viewer?.userId);

  const memberRowsHtml = members
    .map((m) => {
      const roleTag =
        m.member_role === 'LEADER'
          ? '<span class="px-2 py-0.5 rounded-full bg-[#4C1D95] text-white text-[10px] font-bold">หัวหน้าทีม</span>'
          : m.member_role === 'RESERVE'
            ? '<span class="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[10px] font-bold">ตัวสำรอง</span>'
            : '<span class="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-800 text-[10px] font-bold">สมาชิก</span>';
      const confTag =
        m.confirm_status === 'CONFIRMED'
          ? '<span class="text-[10px] font-bold text-emerald-700"><i class="fa-solid fa-circle-check mr-0.5"></i>ยืนยันแล้ว</span>'
          : '<span class="text-[10px] font-bold text-amber-700"><i class="fa-regular fa-clock mr-0.5"></i>รอยืนยัน</span>';

      return `
        <div class="flex items-center justify-between gap-2 py-2.5 border-b border-zinc-100 last:border-0 text-xs">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="font-bold text-zinc-950">${escapeHTML(m.full_name)}</span>
              ${roleTag}
              ${confTag}
            </div>
            <p class="text-[11px] text-zinc-500 mt-0.5">รหัส <span class="font-code">${escapeHTML(m.user_id)}</span> · ${escapeHTML(m.room_key || m.level || '-')}</p>
          </div>
          ${isLeader && m.member_role !== 'LEADER' && team.status === 'DRAFT' ? `
            <button type="button" data-remove-member="${escapeHTML(m.user_id)}" class="px-2.5 py-1 rounded-full border border-red-200 bg-red-50 hover:bg-red-600 hover:text-white text-red-700 text-[11px] font-semibold shrink-0 transition">ลบ</button>` : ''}
        </div>`;
    })
    .join('');

  container.innerHTML = `
    <div class="rounded-2xl border border-purple-200 bg-purple-50/40 p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="text-[10px] font-bold uppercase tracking-wider text-[#4C1D95]">TEAM WORKSPACE</p>
          <h3 class="text-lg font-extrabold text-zinc-950">${escapeHTML(team.team_name)}</h3>
          <p class="text-[11px] text-zinc-500">สมาชิกหลัก ${mainMembers.length}/${a.team_max_size} คน (ขั้นต่ำ ${a.team_min_size} คน)${a.team_reserve_max > 0 ? ` · ตัวสำรอง ${reserveMembers.length}/${a.team_reserve_max} คน` : ''}</p>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="px-3 py-1.5 rounded-full bg-white border border-purple-200 font-code text-xs font-extrabold text-[#4C1D95]">${escapeHTML(team.invite_code)}</span>
          <button type="button" data-copy-invite="${escapeHTML(team.invite_code)}" class="px-3 py-1.5 rounded-full bg-zinc-950 text-white text-[11px] font-semibold">
            <i class="fa-regular fa-copy mr-1"></i>คัดลอกโค้ด
          </button>
          <button type="button" data-copy-invite-link="${escapeHTML(team.invite_code)}" class="px-3 py-1.5 rounded-full border border-zinc-200 bg-white text-zinc-700 text-[11px] font-semibold">
            <i class="fa-solid fa-share-nodes mr-1"></i>ลิงก์เชิญ
          </button>
        </div>
      </div>

      <div class="bg-white rounded-2xl border border-zinc-200/80 px-4 py-1">${memberRowsHtml}</div>

      ${myMemberRec && myMemberRec.confirm_status === 'INVITED' ? `
        <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 flex flex-wrap items-center justify-between gap-2">
          <span class="text-xs font-bold text-amber-900">คุณได้รับเชิญเข้าร่วมทีมนี้ กรุณากดยืนยันสิทธิ์</span>
          <div class="flex gap-2">
            <button type="button" data-respond-invite="CONFIRMED" class="px-4 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-bold">ยืนยันเข้าทีม</button>
            <button type="button" data-respond-invite="DECLINED" class="px-4 py-1.5 rounded-full border border-red-200 bg-white text-red-600 text-xs font-bold">ปฏิเสธ</button>
          </div>
        </div>` : ''}

      ${isLeader && team.status === 'DRAFT' ? `
        <div class="bg-white rounded-2xl border border-zinc-200/80 p-4 space-y-3">
          <p class="text-xs font-bold text-zinc-800"><i class="fa-solid fa-user-plus text-[#4C1D95] mr-1.5"></i>เพิ่มเพื่อนด้วยรหัสนักเรียน 5 หลัก</p>
          <div class="flex flex-wrap gap-2">
            <input type="tel" id="inputLookupStdId" maxlength="5" inputmode="numeric" placeholder="รหัสนักเรียน 5 หลัก" class="flex-1 min-w-[140px] rounded-full border border-zinc-200 px-4 py-2 text-xs font-code font-bold focus:outline-none focus:border-zinc-950">
            ${a.team_reserve_max > 0 ? `
              <select id="selectLookupRole" class="rounded-full border border-zinc-200 px-3 py-2 text-xs font-semibold">
                <option value="MEMBER">สมาชิกหลัก</option>
                <option value="RESERVE">ตัวสำรอง</option>
              </select>` : ''}
            <button type="button" id="btnLookupStudent" class="px-4 py-2 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs font-bold transition">ค้นหา</button>
          </div>
          <div id="lookupStudentResultBox" class="hidden"></div>
        </div>` : ''}

      <div class="flex justify-end">
        <button type="button" id="btnLeaveOrDisbandTeam" class="px-4 py-2 rounded-full border border-red-200 bg-white hover:bg-red-600 hover:text-white text-red-600 text-xs font-semibold transition">
          <i class="fa-solid fa-right-from-bracket mr-1"></i>${isLeader ? 'ยุบทีมนี้' : 'ออกจากทีม'}
        </button>
      </div>
    </div>`;

  // เฉพาะหัวหน้าทีมเท่านั้นที่เห็นฟอร์มกรอกคำถามเสริมและกดส่งใบสมัครทั้งทีม
  if (isLeader && team.status === 'DRAFT') {
    formEl.classList.remove('hidden');
    if (submitLabel) submitLabel.textContent = `ยืนยันส่งใบสมัครทีม "${team.team_name}"`;
  } else {
    formEl.classList.add('hidden');
  }
}

async function handleLookupStudent() {
  const ctx = state.registerContext;
  if (!ctx?.activity) return;
  const stdId = (document.getElementById('inputLookupStdId')?.value || '').replace(/\D/g, '').trim();
  const box = document.getElementById('lookupStudentResultBox');
  if (stdId.length !== 5) {
    showToast('กรุณากรอกรหัสนักเรียนให้ครบ 5 หลัก', 'error');
    return;
  }

  const res = await callApi({ action: 'lookupStudentForTeam', activityId: ctx.activity.id, stdId });
  if (!box) return;
  box.classList.remove('hidden');

  if (res.status !== 'success' || !res.student) {
    box.innerHTML = `<p class="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">${escapeHTML(res.message || 'ไม่พบข้อมูลนักเรียน')}</p>`;
    return;
  }

  const s = res.student;
  const cleanMemberName = stripThaiPrefix(s.fullName) || s.fullName;
  if (!res.eligible) {
    box.innerHTML = `
      <div class="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs space-y-0.5">
        <p class="font-bold text-zinc-900">${escapeHTML(cleanMemberName)} (${escapeHTML(s.roomKey || s.level)})</p>
        <p class="text-amber-800 font-semibold">${escapeHTML(res.reason)}</p>
      </div>`;
    return;
  }

  box.innerHTML = `
    <div class="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
      <div>
        <p class="font-bold text-zinc-950">${escapeHTML(cleanMemberName)}</p>
        <p class="text-[11px] text-emerald-800">รหัส ${escapeHTML(s.std_id)} · ${escapeHTML(s.roomKey || s.level)} · มีสิทธิ์เข้าร่วม</p>
      </div>
      <button type="button" data-confirm-add-member="${escapeHTML(s.std_id)}" class="px-4 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0">
        + เพิ่มเข้าทีม
      </button>
    </div>`;
}

async function compressFileToPayload(file, maxMb = 5) {
  if (file.size > maxMb * 1024 * 1024) {
    throw new Error(`ขนาดไฟล์เกิน ${maxMb} MB`);
  }
  if (file.type === 'application/pdf') {
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = reject;
      r.readAsDataURL(file);
    });
    return { base64: dataUrl, mimeType: 'application/pdf', fileName: file.name };
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('รองรับเฉพาะไฟล์ JPG, PNG, WEBP หรือ PDF เท่านั้น');
  }
  const img = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = r.result;
    };
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  const maxDim = 1500;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return { base64: canvas.toDataURL('image/jpeg', 0.85), mimeType: 'image/jpeg', fileName: file.name };
}

function collectDynamicAnswers() {
  const answers = {};
  document.querySelectorAll('[data-dyn-field]').forEach((el) => {
    answers[el.dataset.dynField] = el.value.trim();
  });
  const radioGroups = new Set(Array.from(document.querySelectorAll('[data-dyn-radio]')).map((el) => el.dataset.dynRadio));
  radioGroups.forEach((fid) => {
    const checked = document.querySelector(`[data-dyn-radio="${CSS.escape(fid)}"]:checked`);
    answers[fid] = checked ? checked.value : '';
  });
  const checkGroups = new Set(Array.from(document.querySelectorAll('[data-dyn-check]')).map((el) => el.dataset.dynCheck));
  checkGroups.forEach((fid) => {
    answers[fid] = Array.from(document.querySelectorAll(`[data-dyn-check="${CSS.escape(fid)}"]:checked`)).map((el) => el.value);
  });
  return answers;
}

async function handleRegistrationFormSubmit(ev) {
  ev.preventDefault();
  const ctx = state.registerContext;
  if (!ctx?.activity) return;

  if (!document.getElementById('chkRegPdpa')?.checked) {
    showToast('กรุณากดยอมรับนโยบายคุ้มครองข้อมูลส่วนบุคคล (PDPA)', 'error');
    return;
  }

  const btn = document.getElementById('btnSubmitRegistration');
  const phone = (document.getElementById('regPhoneInput')?.value || '').trim();
  const answers = collectDynamicAnswers();
  const files = Array.from(state.pendingFiles.values());

  await withBtnLock(
    btn,
    async () => {
      let res;
      if (ctx.mode === 'REVISION' && ctx.existingReg) {
        res = await callApi({
          action: 'reviseRegistration',
          registrationId: ctx.existingReg.id,
          phone,
          answers,
          files
        });
      } else if (ctx.activity.reg_mode === 'TEAM' && ctx.team) {
        res = await callApi({
          action: 'submitTeamRegistration',
          teamId: ctx.team.id,
          phone,
          answers,
          files,
          pdpaAccepted: true
        });
      } else {
        res = await callApi({
          action: 'registerIndividual',
          activityId: ctx.activity.id,
          phone,
          answers,
          files,
          pdpaAccepted: true
        });
      }

      if (res.status !== 'success') {
        showToast(res.message || 'ส่งใบสมัครไม่สำเร็จ', 'error');
        return;
      }

      showToast(res.message || 'บันทึกใบสมัครสำเร็จ', 'success');
      await loadPublicHub(true);
      switchView('my-activities');
    },
    'กำลังส่งใบสมัคร...'
  );
}

// =========================================================================
// VIEW 4: MY ACTIVITIES
// =========================================================================
async function loadMyActivities() {
  const listEl = document.getElementById('myRegistrationsList');
  const draftSec = document.getElementById('myDraftTeamsSection');
  const draftList = document.getElementById('myDraftTeamsList');
  if (!listEl) return;

  if (!isLoggedIn()) {
    draftSec?.classList.add('hidden');
    listEl.innerHTML = `
      <div class="rounded-3xl border border-dashed border-zinc-200 py-14 px-6 text-center space-y-3">
        <p class="text-sm font-bold text-zinc-800">กรุณาเข้าสู่ระบบเพื่อดูกิจกรรมและบัตร E-Ticket ของคุณ</p>
        <button type="button" data-nav="auth" class="px-6 py-2.5 rounded-full bg-zinc-950 text-white text-xs font-bold">เข้าสู่ระบบ</button>
      </div>`;
    return;
  }

  listEl.innerHTML = '<div class="mst-card p-6 space-y-3"><div class="h-4 w-48 rounded-full skeleton"></div><div class="h-3 w-full rounded-full skeleton"></div></div>';

  const res = await callApi({ action: 'getMyRegistrations' });
  if (res.status !== 'success') {
    listEl.innerHTML = `<div class="mst-card p-6 text-center text-xs text-red-600">${escapeHTML(res.message || 'โหลดข้อมูลไม่สำเร็จ')}</div>`;
    return;
  }

  state.myRegistrations = res.registrations || [];
  state.myDraftTeams = res.draftTeams || [];

  // Draft / Invited Teams
  if (state.myDraftTeams.length > 0 && draftSec && draftList) {
    draftSec.classList.remove('hidden');
    draftList.innerHTML = state.myDraftTeams
      .map(
        (t) => `
        <div class="mst-card p-5 border-purple-200 bg-purple-50/30 flex flex-wrap items-center justify-between gap-3">
          <div class="space-y-0.5">
            <div class="flex items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full bg-[#4C1D95] text-white text-[10px] font-bold">${t.confirm_status === 'INVITED' ? 'เชิญเข้าร่วมทีม' : 'ร่างทีม'}</span>
              <span class="font-code text-xs font-bold text-[#4C1D95]">${escapeHTML(t.invite_code)}</span>
            </div>
            <p class="font-extrabold text-sm text-zinc-950">ทีม "${escapeHTML(t.team_name)}" · ${escapeHTML(t.act_title)}</p>
          </div>
          <button type="button" data-open-activity="${escapeHTML(t.activity_id)}" class="px-4 py-2 rounded-full bg-zinc-950 text-white text-xs font-bold">
            เปิดจัดการทีม <i class="fa-solid fa-arrow-right ml-1"></i>
          </button>
        </div>`
      )
      .join('');
  } else {
    draftSec?.classList.add('hidden');
  }

  if (state.myRegistrations.length === 0) {
    listEl.innerHTML = `
      <div class="rounded-3xl border border-dashed border-zinc-200 py-14 px-6 text-center space-y-3">
        <p class="text-sm font-bold text-zinc-700">คุณยังไม่ได้สมัครเข้าร่วมกิจกรรมใดๆ</p>
        <button type="button" data-nav="hub" class="px-5 py-2.5 rounded-full bg-zinc-950 text-white text-xs font-bold">เลือกดูกิจกรรมที่เปิดรับสมัคร</button>
      </div>`;
    return;
  }

  listEl.innerHTML = state.myRegistrations
    .map((r) => {
      const meta = REG_STATUS_META[r.status] || REG_STATUS_META.PENDING_REVIEW;
      const totalRounds = (r.activity.checkin_rounds || []).length || 1;
      const canShowTicket = ['APPROVED', 'PENDING_REVIEW', 'WAITLIST'].includes(r.status);

      return `
        <article class="mst-card p-5 space-y-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex items-start gap-3.5 min-w-0">
              <img src="${escapeHTML(safeImageUrl(r.activity.cover_url))}" alt="" class="w-14 h-14 rounded-2xl object-cover border border-zinc-200 bg-zinc-50 shrink-0">
              <div class="min-w-0">
                <p class="font-code text-[11px] font-bold text-[#4C1D95]">${escapeHTML(r.id)}${r.team_name ? ` · ทีม ${escapeHTML(r.team_name)}` : ''}</p>
                <h3 class="font-extrabold text-sm sm:text-base text-zinc-950 leading-snug">${escapeHTML(r.activity.title)}</h3>
                <p class="text-[11px] text-zinc-500 mt-0.5">${escapeHTML(formatThaiDate(r.activity.event_start_date))}${r.activity.location ? ` · ${escapeHTML(r.activity.location)}` : ''}</p>
              </div>
            </div>
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold shrink-0 ${meta.cls}">
              <span class="w-1.5 h-1.5 rounded-full ${meta.dot}"></span>
              <span>${escapeHTML(meta.label)}${r.status === 'WAITLIST' && r.waitlist_position ? ` (คิว #${r.waitlist_position})` : ''}</span>
            </span>
          </div>

          ${r.admin_note ? `
            <div class="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
              <strong>หมายเหตุจากผู้ดูแล:</strong> ${escapeHTML(r.admin_note)}
            </div>` : ''}

          <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-100 text-xs">
            <span class="text-zinc-500">
              <i class="fa-solid fa-clipboard-check text-[#4C1D95] mr-1"></i>
              เช็กชื่อหน้างาน: <strong>${r.checkin_count}/${totalRounds} รอบ</strong>
              ${r.completed_all_rounds && r.activity.activity_hours > 0 ? `<span class="ml-1.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold text-[10px]">ครบถ้วน +${r.activity.activity_hours} ชม.</span>` : ''}
            </span>

            <div class="flex flex-wrap items-center gap-2">
              ${canShowTicket ? `
                <button type="button" data-open-ticket="${escapeHTML(r.id)}" class="px-4 py-2 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs font-bold transition">
                  <i class="fa-solid fa-qrcode mr-1"></i>บัตร E-Ticket
                </button>` : ''}
              ${r.status === 'REVISION_REQUIRED' && (!r.team_id || r.is_team_leader) ? `
                <button type="button" data-revise-reg="${escapeHTML(r.id)}" class="px-4 py-2 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition">
                  <i class="fa-solid fa-pen mr-1"></i>แก้ไขข้อมูล
                </button>` : ''}
              ${r.can_withdraw ? `
                <button type="button" data-withdraw-reg="${escapeHTML(r.id)}" data-team-id="${escapeHTML(r.team_id || '')}" class="px-4 py-2 rounded-full border border-zinc-200 hover:border-red-500 hover:text-red-600 text-zinc-600 text-xs font-semibold transition">
                  ${r.team_id ? 'ถอนตัวทั้งทีม' : 'ถอนตัว / สละสิทธิ์'}
                </button>` : ''}
            </div>
          </div>
        </article>`;
    })
    .join('');
}

// =========================================================================
// VIEW 5: DIGITAL E-TICKET & DOWNLOAD PNG
// =========================================================================
async function openTicketView(registrationId) {
  const res = await callApi({ action: 'getMyTicket', registrationId });
  if (res.status !== 'success' || !res.ticket) {
    showToast(res.message || 'ไม่สามารถโหลดบัตร E-Ticket ได้', 'error');
    return;
  }

  const t = res.ticket;
  state.activeTicket = t;

  safeSetText(document.getElementById('ticketActivityTitle'), t.activityTitle);
  safeSetText(document.getElementById('ticketCodeDisplay'), t.id);

  const meta = REG_STATUS_META[t.status] || REG_STATUS_META.PENDING_REVIEW;
  const pill = document.getElementById('ticketStatusPill');
  if (pill) {
    pill.textContent = meta.label;
    pill.className = `px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 border ${meta.cls}`;
  }

  const canvas = document.getElementById('ticketQrCanvas');
  if (window.QRCode && canvas) {
    window.QRCode.toCanvas(canvas, t.qrPayload, { width: 200, margin: 2, color: { dark: '#18181B', light: '#FFFFFF' } });
  }

  const rows = [
    ['ผู้เข้าร่วม', stripThaiPrefix(t.fullName) || t.fullName || '-'],
    ['รหัสนักเรียน / ชั้นห้อง', `${t.barcodeStdId || '-'} · ${t.roomKey || t.level || '-'}`],
    ...(t.teamName ? [['ชื่อทีม', t.teamName]] : []),
    ['วันจัดงาน', `${formatThaiDate(t.eventStartDate)}${t.eventTimeText ? ` (${t.eventTimeText})` : ''}`],
    ['สถานที่', t.location || '-']
  ];
  document.getElementById('ticketMetaRows').innerHTML = rows
    .map(
      ([k, v]) => `
      <div class="flex items-start justify-between gap-4">
        <span class="text-zinc-400 font-semibold shrink-0">${escapeHTML(k)}</span>
        <span class="font-bold text-zinc-900 text-right">${escapeHTML(v)}</span>
      </div>`
    )
    .join('');

  const ckMap = new Map((t.checkins || []).map((c) => [Number(c.round_no), c]));
  const rounds = t.rounds && t.rounds.length > 0 ? t.rounds : [{ round: 1, label: 'ลงทะเบียนเข้าร่วมกิจกรรม' }];
  document.getElementById('ticketCheckinsBox').innerHTML = `
    <p class="text-[11px] font-bold text-zinc-500">สถานะการเช็กชื่อหน้างาน</p>
    <div class="space-y-1.5">
      ${rounds
        .map((rd) => {
          const hit = ckMap.get(Number(rd.round));
          return `
            <div class="flex items-center justify-between text-xs px-3 py-2 rounded-xl ${hit ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-zinc-50 text-zinc-500 border border-zinc-200/70'}">
              <span class="font-semibold"><i class="fa-solid ${hit ? 'fa-circle-check text-emerald-600' : 'fa-regular fa-circle text-zinc-300'} mr-1.5"></i>${escapeHTML(rd.label)}</span>
              <span class="text-[11px] font-bold">${hit ? escapeHTML(hit.checked_in_at.slice(11, 16) + ' น.') : 'รอเช็กชื่อ'}</span>
            </div>`;
        })
        .join('')}
    </div>`;

  switchView('ticket');
}

function downloadTicketImage() {
  const t = state.activeTicket;
  const qrCanvas = document.getElementById('ticketQrCanvas');
  if (!t || !qrCanvas) return;

  const w = 720;
  const h = 1040;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);

  // Header
  ctx.fillStyle = '#18181B';
  ctx.fillRect(0, 0, w, 170);
  ctx.fillStyle = '#FBBF24';
  ctx.font = 'bold 20px Anuphan, sans-serif';
  ctx.fillText('MSTSC ACTIVITY E-TICKET PASS', 48, 66);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 30px Anuphan, sans-serif';
  ctx.fillText(String(t.activityTitle || '').slice(0, 38), 48, 118);

  // Ticket Code
  ctx.fillStyle = '#4C1D95';
  ctx.font = 'bold 46px "Fira Code", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(t.id, w / 2, 248);

  // QR
  ctx.drawImage(qrCanvas, (w - 320) / 2, 280, 320, 320);

  // Info
  ctx.textAlign = 'left';
  const lines = [
    ['ผู้เข้าร่วม', stripThaiPrefix(t.fullName) || t.fullName || '-'],
    ['รหัส / ชั้นห้อง', `${t.barcodeStdId || '-'} · ${t.roomKey || t.level || '-'}`],
    ...(t.teamName ? [['ทีม', t.teamName]] : []),
    ['วันจัดงาน', `${formatThaiDate(t.eventStartDate)} ${t.eventTimeText || ''}`.trim()],
    ['สถานที่', t.location || '-']
  ];
  let y = 660;
  lines.forEach(([k, v]) => {
    ctx.fillStyle = '#71717A';
    ctx.font = '600 22px Anuphan, sans-serif';
    ctx.fillText(k, 56, y);
    ctx.fillStyle = '#18181B';
    ctx.font = 'bold 24px Anuphan, sans-serif';
    ctx.fillText(String(v || '-').slice(0, 36), 240, y);
    y += 56;
  });

  ctx.fillStyle = '#71717A';
  ctx.font = '500 18px Anuphan, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ใช้สแกนเช็กชื่อหน้างานคู่กับบาร์โค้ดบัตร MSTSC Connect', w / 2, h - 42);

  const link = document.createElement('a');
  link.download = `${t.id}.png`;
  link.href = c.toDataURL('image/png');
  link.click();
}

// =========================================================================
// EVENT DELEGATION & INIT
// =========================================================================
async function handleQuickJoinCode(inviteCode) {
  const cleanCode = String(inviteCode || '').trim().toUpperCase();
  if (!cleanCode) return;
  if (!isLoggedIn()) {
    state.postLoginAction = () => handleQuickJoinCode(cleanCode);
    showToast('กรุณาเข้าสู่ระบบก่อนเข้าร่วมทีม', 'info');
    switchView('auth');
    return;
  }

  const res = await callApi({ action: 'joinTeamByCode', inviteCode: cleanCode });
  if (res.status !== 'success') {
    showToast(res.message || 'ไม่สามารถเข้าร่วมทีมด้วยรหัสนี้ได้', 'error');
    return;
  }
  showToast(res.message || 'เข้าร่วมทีมสำเร็จ', 'success');
  await loadPublicHub(true);
  if (res.team?.activity_id) {
    await openActivityDetail(res.team.activity_id);
  }
}

document.addEventListener('click', async (e) => {
  const navBtn = e.target.closest('[data-nav]');
  if (navBtn) {
    switchView(navBtn.dataset.nav);
    return;
  }

  const catBtn = e.target.closest('[data-cat]');
  if (catBtn) {
    state.filterCategory = catBtn.dataset.cat;
    document.querySelectorAll('.cat-pill').forEach((p) => {
      const act = p.dataset.cat === state.filterCategory;
      p.className = `cat-pill px-4 py-1.5 rounded-full border text-xs font-semibold shrink-0 transition ${
        act ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400'
      }`;
    });
    renderActivitiesGrid();
    return;
  }

  const openAct = e.target.closest('[data-open-activity]');
  if (openAct) {
    await openActivityDetail(openAct.dataset.openActivity);
    return;
  }

  if (e.target.closest('#btnStartRegister') || e.target.closest('#btnContinueRegister')) {
    openRegisterView('NEW', null);
    return;
  }

  if (e.target.closest('#btnStartRevise')) {
    openRegisterView('REVISION', state.detailBundle?.myRegistration || null);
    return;
  }

  const reviseBtn = e.target.closest('[data-revise-reg]');
  if (reviseBtn) {
    const reg = state.myRegistrations.find((r) => r.id === reviseBtn.dataset.reviseReg);
    if (reg) {
      await openActivityDetail(reg.activity_id);
      openRegisterView('REVISION', state.detailBundle?.myRegistration || reg);
    }
    return;
  }

  const ticketBtn = e.target.closest('[data-open-ticket]');
  if (ticketBtn) {
    await openTicketView(ticketBtn.dataset.openTicket);
    return;
  }

  const withdrawBtn = e.target.closest('[data-withdraw-reg]');
  if (withdrawBtn) {
    const regId = withdrawBtn.dataset.withdrawReg;
    const teamId = withdrawBtn.dataset.teamId;
    if (!checkTwoStepConfirm(`withdraw_${regId}`, withdrawBtn, 'กดซ้ำเพื่อยืนยันถอนตัว')) return;
    await withBtnLock(
      withdrawBtn,
      async () => {
        const res = teamId
          ? await callApi({ action: 'leaveOrDisbandTeam', teamId })
          : await callApi({ action: 'withdrawRegistration', registrationId: regId });
        showToast(res.message || 'ดำเนินการแล้ว', res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          await Promise.all([loadPublicHub(true), loadMyActivities()]);
        }
      },
      'กำลังถอนตัว...'
    );
    return;
  }

  // Team Actions inside view-register
  if (e.target.closest('#btnCreateTeam')) {
    const btn = e.target.closest('#btnCreateTeam');
    const teamName = (document.getElementById('inputCreateTeamName')?.value || '').trim();
    if (teamName.length < 2) {
      showToast('กรุณาตั้งชื่อทีมอย่างน้อย 2 ตัวอักษร', 'error');
      return;
    }
    await withBtnLock(
      btn,
      async () => {
        const res = await callApi({
          action: 'createTeam',
          activityId: state.registerContext.activity.id,
          teamName,
          logoBase64: state.pendingTeamLogo.base64,
          logoMimeType: state.pendingTeamLogo.mimeType
        });
        if (res.status !== 'success') {
          showToast(res.message || 'สร้างทีมไม่สำเร็จ', 'error');
          return;
        }
        state.registerContext.team = res.team;
        showToast(res.message, 'success');
        renderTeamBuilderIfNeeded();
      },
      'กำลังสร้างทีม...'
    );
    return;
  }

  if (e.target.closest('#btnJoinTeamCode')) {
    const code = (document.getElementById('inputJoinTeamCode')?.value || '').trim();
    await handleQuickJoinCode(code);
    return;
  }

  if (e.target.closest('#btnLookupStudent')) {
    await withBtnLock(e.target.closest('#btnLookupStudent'), handleLookupStudent, 'ค้นหา...');
    return;
  }

  const addMemBtn = e.target.closest('[data-confirm-add-member]');
  if (addMemBtn) {
    const stdId = addMemBtn.dataset.confirmAddMember;
    const role = document.getElementById('selectLookupRole')?.value || 'MEMBER';
    await withBtnLock(
      addMemBtn,
      async () => {
        const res = await callApi({
          action: 'addTeamMemberById',
          teamId: state.registerContext.team.id,
          stdId,
          memberRole: role
        });
        showToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success' && res.team) {
          state.registerContext.team = res.team;
          renderTeamBuilderIfNeeded();
        }
      },
      'กำลังเพิ่ม...'
    );
    return;
  }

  const rmMemBtn = e.target.closest('[data-remove-member]');
  if (rmMemBtn) {
    const uid = rmMemBtn.dataset.removeMember;
    if (!checkTwoStepConfirm(`rm_mem_${uid}`, rmMemBtn, 'ยืนยันลบ?')) return;
    const res = await callApi({
      action: 'removeTeamMember',
      teamId: state.registerContext.team.id,
      targetUserId: uid
    });
    if (res.status === 'success' && res.team) {
      state.registerContext.team = res.team;
      renderTeamBuilderIfNeeded();
      showToast(res.message, 'info');
    }
    return;
  }

  const respInvite = e.target.closest('[data-respond-invite]');
  if (respInvite) {
    const decision = respInvite.dataset.respondInvite;
    const res = await callApi({
      action: 'respondTeamInvite',
      teamId: state.registerContext.team.id,
      decision
    });
    showToast(res.message, res.status === 'success' ? 'success' : 'error');
    if (res.status === 'success') {
      await openActivityDetail(state.registerContext.activity.id);
      if (decision === 'CONFIRMED') openRegisterView('NEW');
    }
    return;
  }

  if (e.target.closest('#btnLeaveOrDisbandTeam')) {
    const btn = e.target.closest('#btnLeaveOrDisbandTeam');
    if (!checkTwoStepConfirm('disband_team', btn, 'กดซ้ำเพื่อยืนยัน')) return;
    const res = await callApi({ action: 'leaveOrDisbandTeam', teamId: state.registerContext.team.id });
    showToast(res.message, res.status === 'success' ? 'success' : 'error');
    if (res.status === 'success') {
      await loadPublicHub(true);
      await openActivityDetail(state.registerContext.activity.id);
    }
    return;
  }

  const copyCode = e.target.closest('[data-copy-invite]');
  if (copyCode) {
    navigator.clipboard?.writeText(copyCode.dataset.copyInvite);
    showToast(`คัดลอกรหัส ${copyCode.dataset.copyInvite} แล้ว`, 'success');
    return;
  }

  const copyLink = e.target.closest('[data-copy-invite-link]');
  if (copyLink) {
    const link = `${window.location.origin}/?join=${encodeURIComponent(copyLink.dataset.copyInviteLink)}`;
    navigator.clipboard?.writeText(link);
    showToast('คัดลอกลิงก์เชิญเข้าทีมเรียบร้อยแล้ว', 'success');
  }
});

document.addEventListener('change', async (e) => {
  const dynFile = e.target.closest('[data-dyn-file]');
  if (dynFile) {
    const fid = dynFile.dataset.dynFile;
    const maxMb = Number(dynFile.dataset.maxMb) || 5;
    const file = dynFile.files?.[0];
    const statusEl = document.getElementById(`fileStatus_${fid}`);
    if (!file) {
      state.pendingFiles.delete(fid);
      return;
    }
    try {
      const processed = await compressFileToPayload(file, maxMb);
      state.pendingFiles.set(fid, { fieldId: fid, ...processed });
      if (statusEl) {
        statusEl.textContent = `พร้อมอัปโหลด: ${processed.fileName}`;
        statusEl.className = 'text-[11px] font-semibold text-emerald-700';
      }
    } catch (err) {
      dynFile.value = '';
      state.pendingFiles.delete(fid);
      showToast(err.message || 'ไม่สามารถอ่านไฟล์นี้ได้', 'error');
    }
    return;
  }

  if (e.target.id === 'inputTeamLogoFile') {
    const file = e.target.files?.[0];
    if (!file) {
      state.pendingTeamLogo = { base64: '', mimeType: '' };
      return;
    }
    try {
      const processed = await compressFileToPayload(file, 3);
      state.pendingTeamLogo = { base64: processed.base64, mimeType: processed.mimeType };
      showToast('เตรียมโลโก้ทีมเรียบร้อยแล้ว', 'success');
    } catch (err) {
      e.target.value = '';
      showToast(err.message, 'error');
    }
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();
  restoreAuthSession();

  document.getElementById('btnHeaderLogin')?.addEventListener('click', () => switchView('auth'));
  const handleViewerLogout = async () => {
    const confirmed = await showConfirmDialog({
      title: 'ยืนยันการออกจากระบบ',
      message: 'คุณต้องการออกจากระบบศูนย์รับสมัครกิจกรรมใช่หรือไม่?'
    });
    if (!confirmed) return;
    clearAuthSession(true);
    switchView('hub');
    loadPublicHub(true);
  };
  document.getElementById('btnHeaderLogout')?.addEventListener('click', handleViewerLogout);
  document.getElementById('btnLogoutViewer')?.addEventListener('click', handleViewerLogout);
  document.getElementById('btnLineLogin')?.addEventListener('click', triggerLineLogin);
  document.getElementById('btnRetryHub')?.addEventListener('click', () => loadPublicHub(false));
  document.getElementById('btnRefreshMyActivities')?.addEventListener('click', loadMyActivities);
  document.getElementById('btnDownloadTicketPng')?.addEventListener('click', downloadTicketImage);

  document.getElementById('btnBackFromRegister')?.addEventListener('click', () => {
    if (state.detailBundle?.activity) switchView('detail');
    else switchView('hub');
  });

  document.getElementById('btnCopyEventLink')?.addEventListener('click', () => {
    const a = state.detailBundle?.activity;
    if (!a) return;
    const shareUrl = `${window.location.origin}/?event=${encodeURIComponent(a.slug || a.id)}`;
    navigator.clipboard?.writeText(shareUrl);
    showToast('คัดลอกลิงก์กิจกรรมแล้ว', 'success');
  });

  document.getElementById('hubStatusFilter')?.addEventListener('change', (ev) => {
    state.filterStatus = ev.target.value;
    renderActivitiesGrid();
  });
  document.getElementById('hubSearchInput')?.addEventListener('input', (ev) => {
    state.searchQuery = ev.target.value || '';
    renderActivitiesGrid();
  });

  document.getElementById('quickJoinCodeForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const code = (document.getElementById('inputQuickJoinCode')?.value || '').trim();
    if (!code) return;
    await withBtnLock(document.getElementById('btnQuickJoinCode'), () => handleQuickJoinCode(code), '...');
  });

  document.getElementById('registrationForm')?.addEventListener('submit', handleRegistrationFormSubmit);

  await initLineLiffAuto();
  updateAuthHeaderUI();
  await loadPublicHub(false);

  // รองรับ Deep Link (?event=<slug> หรือ ?join=TEAM-XXXXXX)
  const params = new URLSearchParams(window.location.search);
  const joinParam = params.get('join');
  const eventParam = params.get('event');
  if (joinParam) {
    await handleQuickJoinCode(joinParam);
  } else if (eventParam) {
    await openActivityDetail(eventParam, true);
  }
});