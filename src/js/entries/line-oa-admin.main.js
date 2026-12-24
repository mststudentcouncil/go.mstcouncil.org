/**
 * @file line-oa-admin.main.js
 * @description Entry Point สำหรับระบบตอบแชท LINE OA และตั้งค่าน้องคอนเนค AI (/line_oa/connect/admin/index.html)
 * ปราศจาก Inline Event Handlers รองรับ Strict CSP และ Dual Real-Time Push (WebSocket Port 443 + SSE) 100%
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  parseJwtPayload,
  isJwtExpired,
  initWebViewGuard
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const API_ENDPOINT =
  ENV_CONFIG.ENDPOINTS.LINE_OA_ADMIN_API ||
  'https://ai-line-oa.studentcouncil-f38.workers.dev/?admin_api=1';
const DEFAULT_REALTIME_TOPIC = '';
const SESSION_KEY =
  ENV_CONFIG.STORAGE_KEYS.LINE_OA_ADMIN_SESSION ||
  'mstsc_line_chat_admin_sso_v2';
const PORTAL_TOKEN_KEY = ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN;
const SOUND_PREF_KEY = 'mstsc_chat_sound_enabled';
const PINNED_THREADS_KEY = 'mstsc_pinned_threads_v1';
const DRAFTS_STORAGE_KEY = 'mstsc_chat_drafts_v1';
const FLEX_TEMPLATES_KEY = 'mstsc_flex_templates_v1';
const USER_NOTES_KEY = 'mstsc_user_notes_v1';
const RT_RECENT_CACHE_KEY = 'mstsc_rt_recent_threads_v4';

const initialTargetUid =
  new URLSearchParams(window.location.search).get('uid') || '';

let adminAuth = null;
let adminFullName = 'สภานักเรียน';
let isSuperAdmin = false;
let threads = [];
let currentUserId = initialTargetUid;
let currentThreadObj = null;
let botSettings = {};
let soundEnabled = localStorage.getItem(SOUND_PREF_KEY) !== 'false';
let lastKnownUnreadTotal = 0;
let lastKnownActiveStudentMsgId = '';
let currentInboxFilter = 'all';
let currentMainView = 'chat';
let mobileChatOpen = false;
let isUserScrolledUp = false;
let lastRenderedMsgSignature = '';
let deferredPwaPrompt = null;
let inChatSearchQuery = '';
let currentQuoteText = '';

// ตัวแปรควบคุม Dual Real-Time Push (WebSocket Port 443 + Compact SSE)
let currentServerVersion = 0;
let realtimeLoopRunning = false;
let activePollAbortCtrl = null;
let realtimeEventSource = null;
let mqttClients = [];
let activeRealtimeTopic = DEFAULT_REALTIME_TOPIC;
const processedEventSignatures = new Set();

function loadJsonFromStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonToStorage(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota error
  }
}

function loadJsonFromSession(key, fallback) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

const threadDetailCache = loadJsonFromSession(RT_RECENT_CACHE_KEY, {});
const pinnedUids = loadJsonFromStorage(PINNED_THREADS_KEY, []);
const chatDrafts = loadJsonFromStorage(DRAFTS_STORAGE_KEY, {});
let savedFlexTemplates = loadJsonFromStorage(FLEX_TEMPLATES_KEY, []);
const userAdminNotes = loadJsonFromStorage(USER_NOTES_KEY, {});

function persistRealtimeCacheToSession() {
  try {
    sessionStorage.setItem(
      RT_RECENT_CACHE_KEY,
      JSON.stringify(threadDetailCache)
    );
  } catch {
    // Ignore quota error
  }
}

function sanitizeImageUrl(url, fallback = '/logo.webp') {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || s.startsWith('/')) return s;
  return fallback;
}

function mergeClientMessages(msgsA = [], msgsB = []) {
  const map = new Map();
  const addList = (list) => {
    if (!Array.isArray(list)) return;
    for (const m of list) {
      if (!m || !m.text) continue;
      const key = m.id || `${m.sender}_${m.timestamp}_${m.text}`;
      map.set(key, m);
    }
  };
  addList(msgsA);
  addList(msgsB);
  const combined = Array.from(map.values());
  combined.sort((a, b) => {
    const ta = new Date(a.timestamp || 0).getTime();
    const tb = new Date(b.timestamp || 0).getTime();
    return ta - tb;
  });
  return combined.slice(-80);
}

function mergeThreadObjByTime(thA, thB) {
  if (!thA) return thB;
  if (!thB) return thA;
  const timeA = new Date(thA.updatedAt || 0).getTime();
  const timeB = new Date(thB.updatedAt || 0).getTime();
  const newer = timeB >= timeA ? thB : thA;
  const older = timeB >= timeA ? thA : thB;
  const mergedMsgs = mergeClientMessages(
    older.messages || [],
    newer.messages || []
  );
  const lastMsgObj = mergedMsgs[mergedMsgs.length - 1];

  const newerToken =
    (thB.replyTokenTimestamp || 0) >= (thA.replyTokenTimestamp || 0)
      ? thB.replyToken
      : thA.replyToken;

  return {
    ...older,
    ...newer,
    replyToken: newerToken || '',
    replyTokenTimestamp: Math.max(
      thA.replyTokenTimestamp || 0,
      thB.replyTokenTimestamp || 0
    ),
    messages: mergedMsgs,
    messageCount: mergedMsgs.length,
    lastMessage:
      newer.lastMessage ||
      (lastMsgObj ? lastMsgObj.text : older.lastMessage || '')
  };
}

function hydrateCacheFromThreads(threadList = []) {
  if (!Array.isArray(threadList)) return;
  threadList.forEach((item) => {
    if (!item || !item.userId) return;
    const existing = threadDetailCache[item.userId];
    threadDetailCache[item.userId] = mergeThreadObjByTime(existing, item);
  });
  persistRealtimeCacheToSession();
}

// =========================================================
// DUAL REAL-TIME PUSH ENGINE (WebSocket Port 443 + SSE)
// =========================================================
function connectRealtimePushStream(topic = DEFAULT_REALTIME_TOPIC) {
  if (!topic) return;
  activeRealtimeTopic = topic;

  mqttClients.forEach((c) => {
    try {
      c.end(true);
    } catch {
      // Ignore close error
    }
  });
  mqttClients = [];

  if (realtimeEventSource) {
    try {
      realtimeEventSource.close();
    } catch {
      // Ignore close error
    }
    realtimeEventSource = null;
  }

  try {
    const es = new EventSource(
      `https://ntfy.sh/${encodeURIComponent(topic)}/sse`
    );
    realtimeEventSource = es;

    es.onmessage = () => {
      // เมื่อได้รับสัญญาณแจ้งเตือน ให้ดึงข้อมูลจริงผ่าน API ที่มี Google ID Token เสมอ
      if (adminAuth) {
        loadThreads(true, true, 0);
      }
    };

    es.onerror = () => {
      try {
        es.close();
      } catch {
        // Ignore close error
      }
      realtimeEventSource = null;
      setTimeout(() => {
        if (adminAuth) connectRealtimePushStream(activeRealtimeTopic);
      }, 5000);
    };
  } catch {
    // Ignore EventSource init error
  }
}

function applyIncomingRealtimeEvent(ev) {
  if (!ev || !ev.userId) return;
  const uid = ev.userId;
  const msgKey = ev.message
    ? ev.message.id || `${ev.message.timestamp}_${ev.message.text}`
    : `${ev.type}_${ev.updatedAt}`;
  const sig = `${uid}_${msgKey}`;
  if (processedEventSignatures.has(sig)) return;
  processedEventSignatures.add(sig);

  const incomingMsgs = Array.isArray(ev.messages)
    ? ev.messages
    : ev.message
      ? [ev.message]
      : [];

  if (ev.v) {
    currentServerVersion = Math.max(currentServerVersion, Number(ev.v) || 0);
  }

  const existingTh = threadDetailCache[uid] ||
    threads.find((t) => t.userId === uid) || {
      userId: uid,
      displayName: ev.displayName || `ผู้ใช้งาน (${uid.slice(-6)})`,
      pictureUrl: ev.pictureUrl || '/logo.webp',
      status: ev.status || 'HUMAN_MODE',
      unreadCount: 0,
      replyToken: '',
      replyTokenTimestamp: 0,
      messages: []
    };

  const prevMsgsLen = (existingTh.messages || []).length;
  const mergedMsgs = mergeClientMessages(
    existingTh.messages || [],
    incomingMsgs
  );
  const isNewMessageAdded = mergedMsgs.length > prevMsgsLen;
  const lastMsgText =
    ev.lastMessage ||
    (mergedMsgs.length > 0
      ? mergedMsgs[mergedMsgs.length - 1].text
      : existingTh.lastMessage || '');
  const updatedIso = ev.updatedAt || new Date().toISOString();

  const isCurrentlyOpen = uid === currentUserId;
  let nextUnread = existingTh.unreadCount || 0;
  if (isCurrentlyOpen) {
    nextUnread = 0;
  } else if (ev.type === 'STUDENT_MSG' && isNewMessageAdded) {
    nextUnread += 1;
  } else if (typeof ev.unreadCount === 'number') {
    nextUnread = ev.unreadCount;
  }

  const updatedThreadObj = {
    ...existingTh,
    userId: uid,
    displayName: ev.displayName || existingTh.displayName || 'ผู้ใช้งาน LINE',
    pictureUrl: ev.pictureUrl || existingTh.pictureUrl || '/logo.webp',
    status: ev.status || existingTh.status || 'HUMAN_MODE',
    unreadCount: nextUnread,
    replyToken: ev.replyToken || existingTh.replyToken || '',
    replyTokenTimestamp: Math.max(
      ev.replyTokenTimestamp || 0,
      existingTh.replyTokenTimestamp || 0
    ),
    updatedAt: updatedIso,
    lastMessage: lastMsgText,
    messages: mergedMsgs,
    messageCount: mergedMsgs.length
  };

  threadDetailCache[uid] = updatedThreadObj;
  persistRealtimeCacheToSession();

  const existingIdx = threads.findIndex((t) => t.userId === uid);
  if (existingIdx >= 0) {
    threads.splice(existingIdx, 1);
  }
  threads.unshift({
    ...updatedThreadObj,
    messages: mergedMsgs.slice(-50)
  });

  if (isCurrentlyOpen) {
    currentThreadObj = updatedThreadObj;
    const picEl = document.getElementById('activeUserPic');
    if (picEl) picEl.src = sanitizeImageUrl(updatedThreadObj.pictureUrl);
    safeSetText(
      document.getElementById('activeUserName'),
      updatedThreadObj.displayName || 'ผู้ใช้งาน LINE'
    );
    updateRoomHeaderStatusUI(updatedThreadObj.status === 'HUMAN_MODE');
    renderMessagesStream(updatedThreadObj, false, true);

    if (ev.type === 'STUDENT_MSG' && isNewMessageAdded) {
      const lastStudent = [...mergedMsgs]
        .reverse()
        .find((m) => m.sender === 'user');
      if (lastStudent) {
        lastKnownActiveStudentMsgId =
          lastStudent.id || `${lastStudent.timestamp}_${lastStudent.text}`;
      }
      playNotificationSound();
    }
  } else if (ev.type === 'STUDENT_MSG' && isNewMessageAdded) {
    playNotificationSound();
  }

  updateUnreadCounters();
  renderThreadsList();
}

// =========================================================
// 1. STANDALONE / INSTALLED APP DETECTOR
// =========================================================
function isRunningStandaloneApp() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.navigator.standalone === true ||
    document.referrer.includes('android-app://')
  );
}

function applyStandaloneUIMode() {
  const isApp = isRunningStandaloneApp();
  document.body.classList.toggle('is-standalone-app', isApp);

  document.querySelectorAll('.pwa-install-trigger').forEach((el) => {
    if (isApp) {
      el.classList.add('hidden');
      el.style.display = 'none';
    } else {
      el.style.display = '';
    }
  });

  const mobGrid = document.getElementById('mobileBottomNavGrid');
  if (mobGrid) {
    if (isApp) {
      mobGrid.classList.remove('grid-cols-3');
      mobGrid.classList.add('grid-cols-2');
    } else {
      mobGrid.classList.remove('grid-cols-2');
      mobGrid.classList.add('grid-cols-3');
    }
  }
}

function openInstallAppModal() {
  if (isRunningStandaloneApp()) return;
  document.getElementById('installAppModal')?.classList.remove('hidden');
}

async function triggerNativePwaInstall() {
  if (!deferredPwaPrompt) return;
  deferredPwaPrompt.prompt();
  await deferredPwaPrompt.userChoice;
  deferredPwaPrompt = null;
  document.getElementById('nativeInstallPromptBox')?.classList.add('hidden');
  document.getElementById('installAppModal')?.classList.add('hidden');
}

// =========================================================
// 2. VISUAL VIEWPORT & KEYBOARD ENGINE
// =========================================================
let maxWindowHeight = window.innerHeight;
let viewportRafId = null;

function syncVisualViewportLayout() {
  if (viewportRafId) cancelAnimationFrame(viewportRafId);
  viewportRafId = requestAnimationFrame(() => {
    const vv = window.visualViewport;
    const fullHeight = Math.max(window.innerHeight, maxWindowHeight);
    if (window.innerHeight > maxWindowHeight) {
      maxWindowHeight = window.innerHeight;
    }

    const currentHeight = vv ? vv.height : window.innerHeight;
    const currentOffsetTop = vv ? Math.max(0, vv.offsetTop) : 0;

    if (window.scrollY !== 0 || window.scrollX !== 0) {
      window.scrollTo(0, 0);
    }

    document.documentElement.style.setProperty('--vvh', `${currentHeight}px`);
    document.documentElement.style.setProperty('--vvt', `${currentOffsetTop}px`);

    const keyboardDiff = fullHeight - currentHeight;
    const isKeyboardOpen = keyboardDiff > 115;
    const wasKeyboardOpen = document.body.classList.contains('is-keyboard-open');

    if (isKeyboardOpen !== wasKeyboardOpen) {
      document.body.classList.toggle('is-keyboard-open', isKeyboardOpen);
      if (isKeyboardOpen && !isUserScrolledUp) {
        setTimeout(() => scrollToBottom(false), 40);
      }
    }
  });
}

function toggleComposerTools(forceState) {
  const panel = document.getElementById('composerToolsPanel');
  const icon = document.getElementById('iconToggleComposerTools');
  if (!panel) return;
  const isHidden = panel.classList.contains('hidden');
  const shouldShow =
    typeof forceState === 'boolean' ? forceState : isHidden;
  panel.classList.toggle('hidden', !shouldShow);
  if (icon) {
    icon.style.transform = shouldShow ? 'rotate(45deg)' : 'rotate(0deg)';
  }
  if (!shouldShow) {
    toggleFlexStudioDrawer(false);
  }
}

function handleComposerFocus() {
  if (window.innerWidth < 768) {
    toggleComposerTools(false);
    toggleFlexStudioDrawer(false);
  }
  setTimeout(() => {
    syncVisualViewportLayout();
    if (!isUserScrolledUp) scrollToBottom(true);
  }, 120);
  setTimeout(syncVisualViewportLayout, 320);
}

function handleComposerBlur() {
  setTimeout(() => {
    window.scrollTo(0, 0);
    syncVisualViewportLayout();
  }, 100);
}

// =========================================================
// 3. SOUND NOTIFICATION & DISPLAY HELPERS
// =========================================================
function cleanSenderDisplayName(rawName) {
  if (!rawName) return 'สภานักเรียน';
  return String(rawName)
    .replace(/([^\s()]+)\s*\(\1[^)]*\)/g, '$1')
    .trim();
}

function playNotificationSound() {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {
    // Ignore audio context autoplay restriction
  }
}

function updateSoundButtonUI() {
  const btn = document.getElementById('btnSoundToggle');
  if (!btn) return;
  btn.innerHTML = soundEnabled
    ? '<i class="fa-solid fa-volume-high"></i>'
    : '<i class="fa-solid fa-volume-xmark text-gray-400"></i>';
}

function toggleSoundAlert() {
  soundEnabled = !soundEnabled;
  localStorage.setItem(SOUND_PREF_KEY, soundEnabled ? 'true' : 'false');
  updateSoundButtonUI();
  window.Swal?.fire({
    toast: true,
    position: 'top-end',
    icon: soundEnabled ? 'success' : 'info',
    title: soundEnabled
      ? 'เปิดเสียงแจ้งเตือนแชทแล้ว'
      : 'ปิดเสียงแจ้งเตือนชั่วคราว',
    showConfirmButton: false,
    timer: 1500
  });
}

// =========================================================
// 4. RESPONSIVE PANE MANAGEMENT
// =========================================================
function updateResponsivePanes() {
  const isMobile = window.innerWidth < 768;
  const inboxPane = document.getElementById('inboxPane');
  const chatRoomPane = document.getElementById('chatRoomPane');
  const topNav = document.getElementById('mainTopNavbar');
  const mobNav = document.getElementById('mobileBottomNav');
  const chatRoomHeader = document.getElementById('chatRoomHeader');

  if (!adminAuth) return;

  if (currentMainView === 'settings') {
    topNav?.classList.remove('hidden');
    if (isMobile) mobNav?.classList.remove('hidden');
    else mobNav?.classList.add('hidden');
    return;
  }

  if (isMobile) {
    if (mobileChatOpen && currentUserId) {
      inboxPane?.classList.add('hidden');
      chatRoomPane?.classList.remove('hidden');
      chatRoomPane?.classList.add('flex');
      topNav?.classList.add('hidden');
      mobNav?.classList.add('hidden');
      chatRoomHeader?.classList.add('safe-top-bar');
    } else {
      inboxPane?.classList.remove('hidden');
      chatRoomPane?.classList.add('hidden');
      chatRoomPane?.classList.remove('flex');
      topNav?.classList.remove('hidden');
      mobNav?.classList.remove('hidden');
      chatRoomHeader?.classList.remove('safe-top-bar');
    }
  } else {
    inboxPane?.classList.remove('hidden');
    chatRoomPane?.classList.remove('hidden');
    chatRoomPane?.classList.add('flex');
    topNav?.classList.remove('hidden');
    mobNav?.classList.add('hidden');
    chatRoomHeader?.classList.remove('safe-top-bar');
  }
}

function closeMobileChatPane() {
  const ta = document.getElementById('flexReplyText');
  if (ta) ta.blur();
  mobileChatOpen = false;
  updateResponsivePanes();
  syncVisualViewportLayout();
}

function switchMainView(view) {
  currentMainView = view;
  const isChat = view === 'chat';
  document.getElementById('chatWorkspace')?.classList.toggle('hidden', !isChat);
  document
    .getElementById('settingsWorkspace')
    ?.classList.toggle('hidden', isChat);

  const tabChat = document.getElementById('tabBtnChat');
  const tabSet = document.getElementById('tabBtnSettings');
  const mobChat = document.getElementById('mobNavChat');
  const mobSet = document.getElementById('mobNavSettings');

  if (tabChat) {
    tabChat.className = isChat
      ? 'px-3.5 py-1.5 rounded-lg bg-mstPurple text-white shadow-sm transition flex items-center gap-1.5'
      : 'px-3.5 py-1.5 rounded-lg text-gray-600 hover:text-mstPurple transition flex items-center gap-1.5';
  }
  if (tabSet) {
    tabSet.className = !isChat
      ? 'px-3.5 py-1.5 rounded-lg bg-mstPurple text-white shadow-sm transition flex items-center gap-1.5'
      : 'px-3.5 py-1.5 rounded-lg text-gray-600 hover:text-mstPurple transition flex items-center gap-1.5';
  }
  if (mobChat) {
    mobChat.className = isChat
      ? 'flex flex-col items-center justify-center gap-0.5 text-mstPurple font-black relative'
      : 'flex flex-col items-center justify-center gap-0.5 text-gray-400 font-bold relative';
  }
  if (mobSet) {
    mobSet.className = !isChat
      ? 'flex flex-col items-center justify-center gap-0.5 text-mstPurple font-black'
      : 'flex flex-col items-center justify-center gap-0.5 text-gray-400 font-bold';
  }

  if (isChat) mobileChatOpen = false;
  updateResponsivePanes();
}

// =========================================================
// 5. API & AUTHENTICATION + DUAL REAL-TIME ENGINE
// =========================================================
async function callAdminApi(payload, signal = null) {
  const syncDot = document.getElementById('liveSyncDot');
  const syncLbl = document.getElementById('syncStatusLabel');
  try {
    const reqHeaders = { 'Content-Type': 'application/json' };
    if (adminAuth?.idToken) {
      reqHeaders.Authorization = `Bearer ${adminAuth.idToken}`;
    }
    const fetchOpts = {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({ ...payload, ...(adminAuth || {}) }),
      cache: 'no-store'
    };
    if (signal) fetchOpts.signal = signal;

    const res = await fetch(API_ENDPOINT, fetchOpts);
    const data = await res.json();
    if (data && data.serverVersion) {
      currentServerVersion = Math.max(
        currentServerVersion,
        Number(data.serverVersion) || 0
      );
    }
    if (syncDot) {
      syncDot.className =
        'w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white absolute -bottom-0.5 -right-0.5';
    }
    if (syncLbl) {
      syncLbl.className =
        'text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/60 flex items-center gap-1';
      syncLbl.innerHTML =
        '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> เรียลไทม์';
    }
    return data;
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    if (syncDot) {
      syncDot.className =
        'w-2.5 h-2.5 rounded-full bg-rose-500 border-2 border-white absolute -bottom-0.5 -right-0.5';
    }
    if (syncLbl) {
      syncLbl.className =
        'text-[10px] font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200/60 flex items-center gap-1';
      syncLbl.innerHTML =
        '<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span> ออฟไลน์';
    }
    throw err;
  }
}

function buildAdminAuth(idToken) {
  const payload = parseJwtPayload(idToken);
  return {
    idToken,
    email: String(payload?.email || '').trim().toLowerCase()
  };
}

window.handleGoogleCredential = async (response) => {
  try {
    const session = AdminSSO.saveToken(response?.credential);
    sessionStorage.setItem(PORTAL_TOKEN_KEY, session.idToken);
    localStorage.removeItem(PORTAL_TOKEN_KEY);
    adminAuth = buildAdminAuth(session.idToken);
    await verifyAndOpenConsole();
  } catch (err) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ไม่สามารถเข้าสู่ระบบได้',
      text: err?.message || 'กรุณาเข้าสู่ระบบด้วยอีเมลโรงเรียน (@mst.ac.th) เท่านั้น',
      confirmButtonColor: '#4C1D95'
    });
  }
};

function setBootProgress(percent, statusText, stepText = '') {
  const bar = document.getElementById('bootProgressBar');
  const pct = document.getElementById('bootPercentText');
  const txt = document.getElementById('bootStatusText');
  const stp = document.getElementById('bootStepBadge');
  if (bar) bar.style.width = `${percent}%`;
  if (pct) safeSetText(pct, `${percent}%`);
  if (txt && statusText) safeSetText(txt, statusText);
  if (stp && stepText) safeSetText(stp, stepText);
}

function hideBootLoader() {
  const loader = document.getElementById('systemBootLoader');
  if (!loader) return;
  if (window.MstscLoader?.bloomHide) {
    window.MstscLoader.bloomHide(loader);
  } else {
    loader.classList.add('hidden');
  }
}

async function verifyAndOpenConsole() {
  const loader = document.getElementById('systemBootLoader');
  if (loader) {
    loader.classList.remove('hidden', 'opacity-0', 'pointer-events-none');
  }
  setBootProgress(
    45,
    'กำลังเชื่อมต่อฐานข้อมูลและตรวจสอบสิทธิ์...',
    'ขั้นตอนที่ 2/4'
  );

  try {
    const res = await callAdminApi({
      action: 'getThreads',
      activeUserId: currentUserId || '',
      clientVersion: 0,
      waitMs: 0
    });

    if (!res || res.status !== 'success') {
      adminAuth = null;
      AdminSSO.clearSession();
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(PORTAL_TOKEN_KEY);
      localStorage.removeItem(PORTAL_TOKEN_KEY);
      hideBootLoader();
      document.getElementById('loginModal')?.classList.remove('hidden');
      const isAlumni = res?.reason === 'ALUMNI_EXPIRED';
      window.Swal?.fire({
        icon: isAlumni ? 'warning' : 'error',
        title: isAlumni ? 'สิ้นสุดวาระการปฏิบัติหน้าที่' : 'ตรวจสอบสิทธิ์ไม่ผ่าน',
        text: res?.message || 'บัญชีนี้ไม่มีสิทธิ์ใช้งานระบบแชทแอดมิน',
        confirmButtonColor: '#4C1D95'
      });
      return;
    }

    setBootProgress(
      80,
      'กำลังเปิดท่อรับส่งข้อความแบบเรียลไทม์...',
      'ขั้นตอนที่ 3/4'
    );

    const authJson = JSON.stringify(adminAuth);
    sessionStorage.setItem(SESSION_KEY, authJson);
    localStorage.removeItem(SESSION_KEY);

    document.getElementById('loginModal')?.classList.add('hidden');
    document.getElementById('chatWorkspace')?.classList.remove('hidden');
    const navBox = document.getElementById('navAdminBox');
    if (navBox) {
      navBox.classList.remove('hidden');
      navBox.classList.add('flex');
    }

    const fullName = (res.adminName || '').trim();
    adminFullName = fullName || 'สภานักเรียน';
    isSuperAdmin = Boolean(res.isSuperAdmin);
    const rawNick = (res.adminNickname || '').trim();
    const isRedundantNick =
      !rawNick ||
      rawNick === fullName ||
      fullName.includes(rawNick) ||
      rawNick.includes(fullName);
    const cleanNick = isRedundantNick ? '' : rawNick;

    const shortFirstName = fullName
      .replace(/^(นาย|นางสาว|น\.ส\.|ด\.ช\.|ด\.ญ\.)\s*/, '')
      .split(' ')[0];
    const displaySender = cleanNick || shortFirstName || 'แอดมิน';

    safeSetText(
      document.getElementById('showLoggedInAdmin'),
      `ผู้ดูแล: ${fullName}${cleanNick ? ' (' + cleanNick + ')' : ''}`
    );
    const senderInp = document.getElementById('flexSenderLabel');
    if (senderInp) senderInp.value = `สภานักเรียน • ${displaySender}`;

    threads = res.threads || [];
    hydrateCacheFromThreads(threads);
    if (res.activeThread && res.activeThread.userId) {
      threadDetailCache[res.activeThread.userId] = mergeThreadObjByTime(
        threadDetailCache[res.activeThread.userId],
        res.activeThread
      );
    }
    botSettings = res.settings || {};

    applyStandaloneUIMode();
    updateSoundButtonUI();
    populateSettingsUI();
    renderCannedRepliesBar();
    renderSavedFlexTemplatesBar();
    updateUnreadCounters();
    renderThreadsList();
    updateStudioSummaryBadge();

    if (currentUserId) {
      await selectThread(currentUserId, true);
    } else {
      updateResponsivePanes();
    }

    setBootProgress(100, 'เชื่อมต่อระบบเรียลไทม์สำเร็จ!', 'ขั้นตอนที่ 4/4');
    setTimeout(hideBootLoader, 200);

    connectRealtimePushStream(res.realtimeTopic || DEFAULT_REALTIME_TOPIC);
    startRealtimeSyncLoop();
  } catch {
    hideBootLoader();
    document.getElementById('loginModal')?.classList.remove('hidden');
    window.Swal?.fire({
      icon: 'error',
      title: 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ',
      text: 'กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง',
      confirmButtonColor: '#4C1D95'
    });
  }
}

async function startRealtimeSyncLoop() {
  if (realtimeLoopRunning) return;
  realtimeLoopRunning = true;

  while (realtimeLoopRunning && adminAuth) {
    if (document.hidden) {
      await new Promise((r) => setTimeout(r, 2500));
      continue;
    }
    try {
      await loadThreads(true, false, 2000);
      await new Promise((r) => setTimeout(r, 2500));
    } catch {
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
}

function logoutChatAdmin() {
  window.Swal?.fire({
    title: 'ออกจากระบบแอดมิน?',
    text: 'คุณต้องการออกจากระบบจัดการแชทสภานักเรียนใช่หรือไม่',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#E11D48',
    cancelButtonColor: '#64748B',
    confirmButtonText: 'ออกจากระบบ',
    cancelButtonText: 'ยกเลิก'
  }).then((result) => {
    if (result.isConfirmed) {
      realtimeLoopRunning = false;
      mqttClients.forEach((c) => {
        try {
          c.end(true);
        } catch {
          // Ignore close error
        }
      });
      if (realtimeEventSource) {
        try {
          realtimeEventSource.close();
        } catch {
          // Ignore close error
        }
      }
      AdminSSO.clearSession();
      window.location.reload();
    }
  });
}

// =========================================================
// 6. THREADS INBOX & UNREAD COUNTERS
// =========================================================
function updateUnreadCounters() {
  const totalUnread = threads.reduce((sum, t) => sum + (t.unreadCount || 0), 0);
  const humanCount = threads.filter((t) => t.status === 'HUMAN_MODE').length;
  const unreadThreadsCount = threads.filter(
    (t) => (t.unreadCount || 0) > 0
  ).length;

  if (totalUnread > lastKnownUnreadTotal && lastKnownUnreadTotal !== 0) {
    playNotificationSound();
  }
  lastKnownUnreadTotal = totalUnread;

  document.title =
    totalUnread > 0
      ? `(${totalUnread}) MSTSC Connect Admin`
      : 'MSTSC Connect Admin - ระบบจัดการแชทและบอทสภานักเรียน';

  if ('setAppBadge' in navigator) {
    if (totalUnread > 0) navigator.setAppBadge(totalUnread).catch(() => {});
    else navigator.clearAppBadge().catch(() => {});
  }

  const navBadge = document.getElementById('navUnreadBadge');
  const mobBadge = document.getElementById('mobNavUnreadBadge');
  const mobBackDot = document.getElementById('mobileBackUnreadDot');

  [navBadge, mobBadge].forEach((el) => {
    if (!el) return;
    if (totalUnread > 0) {
      safeSetText(el, String(totalUnread));
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });

  if (mobBackDot) {
    mobBackDot.classList.toggle('hidden', totalUnread === 0);
  }

  safeSetText(document.getElementById('count_all'), `(${threads.length})`);

  const countHumanEl = document.getElementById('count_human');
  if (countHumanEl) {
    if (humanCount > 0) {
      safeSetText(countHumanEl, String(humanCount));
      countHumanEl.classList.remove('hidden');
    } else {
      countHumanEl.classList.add('hidden');
    }
  }

  const countUnreadEl = document.getElementById('count_unread');
  if (countUnreadEl) {
    if (unreadThreadsCount > 0) {
      safeSetText(countUnreadEl, String(unreadThreadsCount));
      countUnreadEl.classList.remove('hidden');
    } else {
      countUnreadEl.classList.add('hidden');
    }
  }
}

let isRefreshingThreads = false;
let isSwitchingModeBusy = false;
let isSavingConfigBusy = false;

function setTopBusyBar(show) {
  const bar = document.getElementById('topBusyBar');
  if (bar) bar.classList.toggle('hidden', !show);
}

async function loadThreads(silent = false, force = false, waitMs = 0) {
  if (isRefreshingThreads && !force) return;
  if (force && activePollAbortCtrl) {
    try {
      activePollAbortCtrl.abort();
    } catch {
      // Ignore abort error
    }
  }

  isRefreshingThreads = true;
  const pollCtrl = new AbortController();
  activePollAbortCtrl = pollCtrl;

  const refreshBtn = document.getElementById('btnRefreshThreads');
  if (!silent && refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.innerHTML = '<i class="fa-solid fa-rotate-right fa-spin"></i>';
    setTopBusyBar(true);
  }

  try {
    const res = await callAdminApi(
      {
        action: 'getThreads',
        activeUserId: currentUserId || '',
        clientVersion: force ? 0 : currentServerVersion,
        waitMs: force ? 0 : waitMs
      },
      pollCtrl.signal
    );

    if (res && res.status === 'success') {
      const incomingList = res.threads || [];
      hydrateCacheFromThreads(incomingList);

      const mergedMap = new Map();
      incomingList.forEach((item) => {
        const cached = threadDetailCache[item.userId];
        const merged = mergeThreadObjByTime(item, cached);
        mergedMap.set(item.userId, {
          ...merged,
          unreadCount: item.userId === currentUserId ? 0 : merged.unreadCount,
          messages: (merged.messages || []).slice(-50)
        });
      });
      Object.values(threadDetailCache).forEach((cached) => {
        if (cached && cached.userId && !mergedMap.has(cached.userId)) {
          mergedMap.set(cached.userId, {
            ...cached,
            unreadCount:
              cached.userId === currentUserId ? 0 : cached.unreadCount || 0,
            messages: (cached.messages || []).slice(-50)
          });
        }
      });

      threads = Array.from(mergedMap.values()).sort(
        (a, b) =>
          new Date(b.updatedAt || 0).getTime() -
          new Date(a.updatedAt || 0).getTime()
      );

      updateUnreadCounters();
      renderThreadsList();

      if (currentUserId) {
        const serverActive =
          res.activeThread && res.activeThread.userId === currentUserId
            ? res.activeThread
            : null;
        const existingCached = threadDetailCache[currentUserId];
        const activeTh = mergeThreadObjByTime(serverActive, existingCached);

        if (activeTh) {
          activeTh.unreadCount = 0;
          const mergedMsgs = activeTh.messages || [];

          const lastStudentMsg = [...mergedMsgs]
            .reverse()
            .find((m) => m.sender === 'user');
          const latestStudentKey = lastStudentMsg
            ? lastStudentMsg.id ||
              `${lastStudentMsg.timestamp}_${lastStudentMsg.text}`
            : '';
          if (
            latestStudentKey &&
            lastKnownActiveStudentMsgId &&
            latestStudentKey !== lastKnownActiveStudentMsgId
          ) {
            playNotificationSound();
          }
          if (latestStudentKey) {
            lastKnownActiveStudentMsgId = latestStudentKey;
          }

          threadDetailCache[currentUserId] = activeTh;
          persistRealtimeCacheToSession();
          currentThreadObj = activeTh;
          const picEl = document.getElementById('activeUserPic');
          if (picEl) picEl.src = sanitizeImageUrl(activeTh.pictureUrl);
          safeSetText(
            document.getElementById('activeUserName'),
            activeTh.displayName || 'ผู้ใช้งาน LINE'
          );
          updateRoomHeaderStatusUI(activeTh.status === 'HUMAN_MODE');
          renderMessagesStream(activeTh, false, false);
        }
      }
    }
  } catch {
    // Ignore abort or background sync warning
  } finally {
    if (activePollAbortCtrl === pollCtrl) {
      activePollAbortCtrl = null;
      isRefreshingThreads = false;
    }
    if (refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.innerHTML = '<i class="fa-solid fa-rotate-right"></i>';
    }
    if (!silent) setTopBusyBar(false);
  }
}

function setInboxFilter(filter) {
  currentInboxFilter = filter;
  ['all', 'human', 'unread', 'ai'].forEach((f) => {
    const btn = document.getElementById('filterBtn_' + f);
    if (!btn) return;
    if (f === filter) {
      btn.className =
        'py-1.5 rounded-lg bg-white text-mstPurple shadow-sm transition truncate flex items-center justify-center gap-1';
    } else {
      btn.className =
        'py-1.5 rounded-lg text-gray-600 hover:text-mstPurple transition truncate flex items-center justify-center gap-1';
    }
  });
  renderThreadsList();
}

function clearThreadSearch() {
  const inp = document.getElementById('searchThreadInput');
  if (!inp) return;
  inp.value = '';
  renderThreadsList();
  inp.focus();
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return d.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit'
    });
  }
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
}

function togglePinCurrentThread() {
  if (!currentUserId) return;
  const idx = pinnedUids.indexOf(currentUserId);
  if (idx >= 0) {
    pinnedUids.splice(idx, 1);
  } else {
    pinnedUids.unshift(currentUserId);
  }
  saveJsonToStorage(PINNED_THREADS_KEY, pinnedUids);
  updatePinButtonUI();
  renderThreadsList();
  window.Swal?.fire({
    toast: true,
    position: 'top-end',
    icon: 'success',
    title: idx >= 0 ? 'เลิกปักหมุดแชทนี้แล้ว' : 'ปักหมุดแชทไว้ด้านบนสุดแล้ว',
    showConfirmButton: false,
    timer: 1300
  });
}

function updatePinButtonUI() {
  const btn = document.getElementById('btnPinThread');
  if (!btn) return;
  const isPinned = pinnedUids.includes(currentUserId);
  btn.className = isPinned
    ? 'w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-100 text-amber-700 border border-amber-300 flex items-center justify-center text-xs transition'
    : 'w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gray-100 hover:bg-amber-50 text-gray-500 hover:text-mstPurple flex items-center justify-center text-xs transition';
}

function renderThreadsList() {
  const searchInput = document.getElementById('searchThreadInput');
  const kw = (searchInput?.value || '').toLowerCase().trim();
  const clearBtn = document.getElementById('btnClearSearch');
  if (clearBtn) {
    clearBtn.classList.toggle('hidden', !kw);
    clearBtn.classList.toggle('flex', Boolean(kw));
  }

  const filtered = threads.filter((t) => {
    const matchKw =
      !kw ||
      (t.displayName || '').toLowerCase().includes(kw) ||
      (t.lastMessage || '').toLowerCase().includes(kw) ||
      (t.userId || '').toLowerCase().includes(kw);
    if (!matchKw) return false;

    if (currentInboxFilter === 'human') return t.status === 'HUMAN_MODE';
    if (currentInboxFilter === 'unread') return (t.unreadCount || 0) > 0;
    if (currentInboxFilter === 'ai') return t.status !== 'HUMAN_MODE';
    return true;
  });

  filtered.sort((a, b) => {
    const pinA = pinnedUids.includes(a.userId) ? 1 : 0;
    const pinB = pinnedUids.includes(b.userId) ? 1 : 0;
    if (pinA !== pinB) return pinB - pinA;
    return (
      new Date(b.updatedAt || 0).getTime() -
      new Date(a.updatedAt || 0).getTime()
    );
  });

  safeSetText(
    document.getElementById('threadCountBadge'),
    String(filtered.length)
  );
  const box = document.getElementById('threadsListBox');
  if (!box) return;

  if (filtered.length === 0) {
    box.innerHTML = `
      <div class="text-center py-12 px-4 space-y-2">
        <div class="w-12 h-12 rounded-2xl bg-gray-100 text-gray-400 flex items-center justify-center mx-auto text-lg">
          <i class="fa-regular fa-folder-open"></i>
        </div>
        <p class="text-xs text-gray-400 font-bold">ไม่พบรายการสนทนาในหมวดนี้</p>
      </div>
    `;
    return;
  }

  box.innerHTML = filtered
    .map((t) => {
      const safeUid = escapeHTML(t.userId);
      const isActive = t.userId === currentUserId;
      const isHuman = t.status === 'HUMAN_MODE';
      const hasUnread = (t.unreadCount || 0) > 0;
      const isPinned = pinnedUids.includes(t.userId);
      const hasDraft = Boolean((chatDrafts[t.userId] || '').trim());
      const timeLabel = formatRelativeTime(t.updatedAt || t.lastTimestamp);
      const safePic = escapeHTML(sanitizeImageUrl(t.pictureUrl));

      return `
        <div data-action="select-thread" data-uid="${safeUid}" class="p-3 rounded-2xl border cursor-pointer transition-all flex items-center gap-3 select-none active:scale-[0.99] ${
          isActive
            ? 'bg-purple-50/95 border-mstPurple shadow-sm ring-1 ring-mstPurple/20'
            : hasUnread
              ? 'bg-white border-purple-200 shadow-sm'
              : 'bg-white/90 border-gray-100 hover:bg-white hover:border-purple-200'
        }">
          <div class="relative shrink-0">
            <img src="${safePic}" alt="" class="w-11 h-11 rounded-full object-cover border ${
              isHuman ? 'border-amber-400' : 'border-gray-200'
            } bg-white">
            <span class="w-3 h-3 rounded-full border-2 border-white absolute -bottom-0.5 -right-0.5 ${
              isHuman ? 'bg-amber-500' : 'bg-emerald-500'
            }" title="${isHuman ? 'รอสภานักเรียนตอบ' : 'AI ดูแล'}"></span>
          </div>

          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-1">
              <div class="flex items-center gap-1 min-w-0">
                ${
                  isPinned
                    ? '<i class="fa-solid fa-thumbtack text-[10px] text-amber-500 shrink-0 -rotate-45"></i>'
                    : ''
                }
                <p class="text-xs ${
                  hasUnread
                    ? 'font-black text-mstDark'
                    : 'font-extrabold text-gray-800'
                } truncate">${escapeHTML(t.displayName || 'ผู้ใช้งาน LINE')}</p>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                ${
                  timeLabel
                    ? `<span class="text-[10px] font-semibold text-gray-400">${escapeHTML(timeLabel)}</span>`
                    : ''
                }
                <span class="text-[9px] font-black px-2 py-0.5 rounded-full ${
                  isHuman
                    ? 'bg-amber-100 text-amber-800 border border-amber-200/60'
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200/60'
                }">${isHuman ? 'รอสภาฯ' : 'AI'}</span>
              </div>
            </div>
            <div class="flex items-center justify-between gap-2 mt-1">
              <p class="text-[11px] ${
                hasUnread ? 'font-bold text-gray-900' : 'text-gray-500'
              } truncate">
                ${
                  hasDraft
                    ? `<span class="text-rose-600 font-extrabold">[ร่าง] </span>${escapeHTML(chatDrafts[t.userId])}`
                    : escapeHTML(t.lastMessage || 'เริ่มการสนทนา...')
                }
              </p>
              ${
                hasUnread
                  ? `<span class="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center shrink-0 badge-pulse shadow-sm">${Number(t.unreadCount) || 0}</span>`
                  : ''
              }
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

// =========================================================
// 7. CHAT STREAM, IN-CHAT SEARCH & MESSAGE ACTIONS
// =========================================================
function highlightRawTextSafely(rawText) {
  if (!inChatSearchQuery) return escapeHTML(rawText);
  const qEscaped = inChatSearchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!qEscaped) return escapeHTML(rawText);
  const parts = String(rawText || '').split(new RegExp(`(${qEscaped})`, 'gi'));
  return parts
    .map((part, idx) =>
      idx % 2 === 1
        ? `<mark class="chat-highlight">${escapeHTML(part)}</mark>`
        : escapeHTML(part)
    )
    .join('');
}

function toggleInChatSearch(forceState) {
  const bar = document.getElementById('inChatSearchBar');
  const inp = document.getElementById('inChatSearchInput');
  if (!bar || !inp) return;
  const isHidden = bar.classList.contains('hidden');
  const shouldShow =
    typeof forceState === 'boolean' ? forceState : isHidden;

  bar.classList.toggle('hidden', !shouldShow);
  if (shouldShow) {
    inp.focus();
  } else {
    inp.value = '';
    inChatSearchQuery = '';
    safeSetText(document.getElementById('inChatSearchCount'), '');
    if (currentThreadObj) renderMessagesStream(currentThreadObj, false, true);
  }
}

function handleInChatSearch(val) {
  inChatSearchQuery = (val || '').trim();
  if (currentThreadObj) {
    renderMessagesStream(currentThreadObj, false, true);
  }
}

function handleMessagesScroll() {
  const msgBox = document.getElementById('messagesContainer');
  if (!msgBox) return;
  const distanceFromBottom =
    msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight;
  isUserScrolledUp = distanceFromBottom > 110;
  const btn = document.getElementById('btnScrollBottom');
  if (btn) {
    btn.classList.toggle('hidden', !isUserScrolledUp);
    btn.classList.toggle('flex', isUserScrolledUp);
  }
}

function scrollToBottom(smooth = false) {
  const msgBox = document.getElementById('messagesContainer');
  if (!msgBox) return;
  msgBox.scrollTo({
    top: msgBox.scrollHeight,
    behavior: smooth ? 'smooth' : 'auto'
  });
  isUserScrolledUp = false;
  const btn = document.getElementById('btnScrollBottom');
  if (btn) {
    btn.classList.add('hidden');
    btn.classList.remove('flex');
  }
}

async function selectThread(userId, silent = false) {
  const isSwitchingUser = currentUserId !== userId;
  currentUserId = userId;

  if (!silent) {
    mobileChatOpen = true;
    isUserScrolledUp = false;
  }

  const previewInList = threads.find((item) => item.userId === userId);
  if (
    previewInList &&
    !threadDetailCache[userId] &&
    Array.isArray(previewInList.messages)
  ) {
    threadDetailCache[userId] = {
      ...previewInList,
      messages: [...previewInList.messages]
    };
  }

  document.getElementById('emptyChatState')?.classList.add('hidden');
  const chatBox = document.getElementById('activeChatBox');
  if (chatBox) {
    chatBox.classList.remove('hidden');
    chatBox.classList.add('flex');
  }

  if (isSwitchingUser) {
    clearQuoteReply();
    lastRenderedMsgSignature = '';
    const ta = document.getElementById('flexReplyText');
    if (ta) {
      ta.value = chatDrafts[userId] || '';
      autoResizeChatInput(ta);
    }

    if (previewInList) {
      const picEl = document.getElementById('activeUserPic');
      if (picEl) picEl.src = sanitizeImageUrl(previewInList.pictureUrl);
      safeSetText(
        document.getElementById('activeUserName'),
        previewInList.displayName || 'ผู้ใช้งาน LINE'
      );
      updateRoomHeaderStatusUI(previewInList.status === 'HUMAN_MODE');
    }

    if (threadDetailCache[userId]) {
      currentThreadObj = threadDetailCache[userId];
      const lastStudentMsg = [...(currentThreadObj.messages || [])]
        .reverse()
        .find((m) => m.sender === 'user');
      lastKnownActiveStudentMsgId = lastStudentMsg
        ? lastStudentMsg.id ||
          `${lastStudentMsg.timestamp}_${lastStudentMsg.text}`
        : '';
      renderMessagesStream(currentThreadObj, true, true);
    } else {
      const msgContainer = document.getElementById('messagesContainer');
      if (msgContainer) {
        msgContainer.innerHTML = `
          <div class="flex flex-col items-center justify-center h-full py-16 text-mstPurple space-y-2">
            <i class="fa-solid fa-circle-notch fa-spin text-2xl"></i>
            <p class="text-xs font-extrabold text-gray-500">กำลังดึงประวัติการสนทนาล่าสุด...</p>
          </div>
        `;
      }
    }
  }

  if (previewInList && previewInList.unreadCount > 0) {
    previewInList.unreadCount = 0;
    updateUnreadCounters();
  }

  updatePinButtonUI();
  renderThreadsList();
  updateResponsivePanes();

  try {
    const res = await callAdminApi({ action: 'getThreadDetail', userId });
    if (!res || res.status !== 'success' || !res.thread) return;

    const existingCached = threadDetailCache[userId];
    const mergedTh = mergeThreadObjByTime(res.thread, existingCached);
    mergedTh.unreadCount = 0;

    threadDetailCache[userId] = mergedTh;
    persistRealtimeCacheToSession();
    if (currentUserId !== userId) return;

    currentThreadObj = mergedTh;

    const lastStudentMsg = [...(mergedTh.messages || [])]
      .reverse()
      .find((m) => m.sender === 'user');
    if (lastStudentMsg) {
      lastKnownActiveStudentMsgId =
        lastStudentMsg.id ||
        `${lastStudentMsg.timestamp}_${lastStudentMsg.text}`;
    }

    const picEl = document.getElementById('activeUserPic');
    if (picEl) picEl.src = sanitizeImageUrl(mergedTh.pictureUrl);
    safeSetText(
      document.getElementById('activeUserName'),
      mergedTh.displayName || 'ผู้ใช้งาน LINE'
    );
    updateRoomHeaderStatusUI(mergedTh.status === 'HUMAN_MODE');

    renderMessagesStream(mergedTh, isSwitchingUser || !silent, false);
  } catch {
    // Ignore detail fetch error
  }
}

function updateRoomHeaderStatusUI(isHuman) {
  const modeDot = document.getElementById('activeModeDot');
  if (modeDot) {
    modeDot.className = `w-3 h-3 rounded-full border-2 border-white absolute bottom-0 right-0 ${
      isHuman ? 'bg-amber-500' : 'bg-emerald-500'
    }`;
  }
  const statusEl = document.getElementById('activeUserStatus');
  if (statusEl) {
    statusEl.innerHTML = isHuman
      ? '<span class="text-amber-700"><i class="fa-solid fa-user-clock mr-1"></i>คุยกับสภานักเรียนอยู่ (AI พักชั่วคราว)</span>'
      : '<span class="text-emerald-700"><i class="fa-solid fa-robot mr-1"></i>AI ดูแลอยู่</span>';
  }

  const modeBtn = document.getElementById('btnToggleThreadMode');
  if (!modeBtn) return;
  if (isHuman) {
    modeBtn.className =
      'px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition whitespace-nowrap disabled:opacity-50';
    modeBtn.innerHTML =
      '<i class="fa-solid fa-robot mr-1"></i> <span class="hidden sm:inline">สลับให้</span> AI ดูแล';
  } else {
    modeBtn.className =
      'px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] font-black bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition whitespace-nowrap disabled:opacity-50';
    modeBtn.innerHTML =
      '<i class="fa-solid fa-user-shield mr-1"></i> ดึงมาคุยเอง';
  }
}

async function toggleThreadMode() {
  if (!currentThreadObj || isSwitchingModeBusy) return;
  isSwitchingModeBusy = true;

  const modeBtn = document.getElementById('btnToggleThreadMode');
  const prevStatus = currentThreadObj.status;
  const nextMode = prevStatus === 'HUMAN_MODE' ? 'AI_MODE' : 'HUMAN_MODE';
  const nowIso = new Date().toISOString();

  currentThreadObj.status = nextMode;
  currentThreadObj.updatedAt = nowIso;
  if (threadDetailCache[currentUserId]) {
    threadDetailCache[currentUserId].status = nextMode;
    threadDetailCache[currentUserId].updatedAt = nowIso;
    persistRealtimeCacheToSession();
  }
  const targetInList = threads.find((t) => t.userId === currentUserId);
  if (targetInList) {
    targetInList.status = nextMode;
    targetInList.updatedAt = nowIso;
  }
  updateRoomHeaderStatusUI(nextMode === 'HUMAN_MODE');
  renderThreadsList();
  updateUnreadCounters();

  if (modeBtn) {
    modeBtn.disabled = true;
    modeBtn.innerHTML =
      '<i class="fa-solid fa-spinner fa-spin mr-1"></i> กำลังสลับ...';
  }

  try {
    await callAdminApi({
      action: 'toggleUserMode',
      userId: currentUserId,
      mode: nextMode
    });
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title:
        nextMode === 'HUMAN_MODE'
          ? 'ดึงแชทมาคุยกับสภาฯ แล้ว'
          : 'สลับให้น้องคอนเนค AI ดูแลต่อแล้ว',
      showConfirmButton: false,
      timer: 1400
    });
  } catch {
    currentThreadObj.status = prevStatus;
    if (targetInList) targetInList.status = prevStatus;
  } finally {
    isSwitchingModeBusy = false;
    if (modeBtn) modeBtn.disabled = false;
    updateRoomHeaderStatusUI(currentThreadObj.status === 'HUMAN_MODE');
  }
}

function formatDateHeader(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return 'วันนี้';
  if (d.toDateString() === yesterday.toDateString()) return 'เมื่อวานนี้';
  return d.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: '2-digit'
  });
}

function renderMessagesStream(th, forceScrollBottom = false, forceReRender = false) {
  const msgBox = document.getElementById('messagesContainer');
  if (!msgBox) return;
  const messages = th.messages || [];
  const lastMsg = messages[messages.length - 1];
  const signature = `${th.userId}_${messages.length}_${
    lastMsg ? lastMsg.id || lastMsg.timestamp : ''
  }_${lastMsg ? lastMsg.deliveryMethod : ''}_${inChatSearchQuery}`;

  if (
    !forceReRender &&
    !forceScrollBottom &&
    signature === lastRenderedMsgSignature
  ) {
    return;
  }
  const hasNewMessage = signature !== lastRenderedMsgSignature;
  lastRenderedMsgSignature = signature;

  if (messages.length === 0) {
    msgBox.innerHTML = `
      <div class="text-center py-12 text-xs text-gray-400 font-bold">
        ยังไม่มีประวัติข้อความในห้องสนทนานี้
      </div>
    `;
    return;
  }

  let lastDateLabel = '';
  let matchCounter = 0;
  const htmlParts = [];
  const safeUserPic = escapeHTML(sanitizeImageUrl(th.pictureUrl));

  messages.forEach((m, idx) => {
    const rawText = String(m.text || '');
    if (
      inChatSearchQuery &&
      rawText.toLowerCase().includes(inChatSearchQuery.toLowerCase())
    ) {
      matchCounter++;
    }

    const dateLabel = formatDateHeader(m.timestamp);
    if (dateLabel && dateLabel !== lastDateLabel) {
      lastDateLabel = dateLabel;
      htmlParts.push(`
        <div class="flex justify-center my-2">
          <span class="bg-white/95 text-gray-500 text-[10px] font-extrabold px-3 py-1 rounded-full border border-purple-100 shadow-sm">
            ${escapeHTML(dateLabel)}
          </span>
        </div>
      `);
    }

    const isAdmin = m.sender === 'admin' || m.sender === 'bot';
    const isAiBot =
      (m.name || '').includes('AI') || (m.name || '').includes('คอนเนค');
    const isSendingPending = m.deliveryMethod === 'sending_optimistic';
    const timeStr = m.timestamp
      ? new Date(m.timestamp).toLocaleTimeString('th-TH', {
          hour: '2-digit',
          minute: '2-digit'
        })
      : '';
    const senderDisplay = cleanSenderDisplayName(
      m.name || (isAdmin ? 'สภานักเรียน' : th.displayName)
    );

    const btnsHtml =
      m.buttons && m.buttons.length > 0
        ? '<div class="mt-2.5 pt-2.5 border-t border-white/20 flex flex-wrap gap-1.5 whitespace-normal">' +
          m.buttons
            .map((b) => {
              const safeUrl = /^https?:\/\//i.test(String(b.url || '').trim())
                ? escapeHTML(String(b.url).trim())
                : '#';
              return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="text-[11px] font-black bg-mstYellow text-mstDark hover:brightness-105 px-3 py-1.5 rounded-full inline-flex items-center justify-center gap-1.5 shadow-sm transition whitespace-nowrap leading-none"><i class="fa-solid fa-arrow-up-right-from-square text-[9px] shrink-0"></i><span>${escapeHTML(b.label)}</span></a>`;
            })
            .join('') +
          '</div>'
        : '';

    const safeText = highlightRawTextSafely(rawText);

    if (isAdmin) {
      htmlParts.push(`
        <div class="flex flex-col items-end group ${
          isSendingPending ? 'opacity-85' : ''
        }">
          <div class="flex items-center gap-1.5 mb-1 px-1">
            <button type="button" data-action="copy-msg" data-idx="${idx}" class="text-[10px] text-gray-400 hover:text-mstPurple transition" title="คัดลอกข้อความ">
              <i class="fa-regular fa-copy"></i>
            </button>
            <span class="text-[10px] font-bold text-gray-400">
              ${escapeHTML(senderDisplay)} • ${escapeHTML(timeStr)}
              ${
                isSendingPending
                  ? '<i class="fa-solid fa-circle-notch fa-spin text-mstPurple ml-1" title="กำลังส่งเข้า LINE..."></i>'
                  : '<i class="fa-solid fa-check-double text-emerald-500 ml-0.5" title="ส่งแล้ว"></i>'
              }
            </span>
          </div>
          <div class="max-w-[86%] sm:max-w-[75%] p-3.5 rounded-2xl rounded-tr-sm text-xs sm:text-[13px] shadow-sm ${
            isAiBot
              ? 'bg-gradient-to-br from-indigo-700 to-purple-800 text-white'
              : 'bg-gradient-to-br from-mstPurple to-purple-900 text-white'
          }">
            <div class="whitespace-pre-wrap break-words leading-relaxed">${safeText}</div>${btnsHtml}
          </div>
        </div>
      `);
    } else {
      htmlParts.push(`
        <div class="flex items-end gap-2 group">
          <img src="${safeUserPic}" alt="" class="w-7 h-7 rounded-full object-cover border border-gray-200 shrink-0 mb-0.5 bg-white">
          <div class="flex flex-col items-start max-w-[82%] sm:max-w-[72%]">
            <div class="flex items-center gap-1.5 mb-1 px-1">
              <span class="text-[10px] font-bold text-gray-500">${escapeHTML(senderDisplay)} • ${escapeHTML(timeStr)}</span>
              <button type="button" data-action="quote-msg" data-idx="${idx}" class="text-[10px] text-gray-400 hover:text-mstPurple transition" title="อ้างอิงข้อความนี้ในการตอบกลับ">
                <i class="fa-solid fa-reply"></i>
              </button>
              <button type="button" data-action="copy-msg" data-idx="${idx}" class="text-[10px] text-gray-400 hover:text-mstPurple transition" title="คัดลอกข้อความ">
                <i class="fa-regular fa-copy"></i>
              </button>
            </div>
            <div class="p-3.5 rounded-2xl rounded-tl-sm bg-white border border-gray-200/90 text-gray-800 text-xs sm:text-[13px] shadow-sm">
              <div class="whitespace-pre-wrap break-words leading-relaxed">${safeText}</div>
            </div>
          </div>
        </div>
      `);
    }
  });

  safeSetText(
    document.getElementById('inChatSearchCount'),
    inChatSearchQuery ? `พบ ${matchCounter} ข้อความ` : ''
  );

  msgBox.innerHTML = htmlParts.join('');

  if (forceScrollBottom || (!isUserScrolledUp && hasNewMessage)) {
    scrollToBottom(false);
  }
}

function quoteStudentMessage(idx) {
  const msg = currentThreadObj?.messages?.[idx];
  if (!msg) return;
  currentQuoteText = (msg.text || '').trim();
  const banner = document.getElementById('quoteReplyBanner');
  const preview = document.getElementById('quoteReplyPreviewText');
  if (banner && preview && currentQuoteText) {
    safeSetText(preview, `"${currentQuoteText}"`);
    banner.classList.remove('hidden');
    banner.classList.add('flex');
    document.getElementById('flexReplyText')?.focus();
  }
}

function clearQuoteReply() {
  currentQuoteText = '';
  const banner = document.getElementById('quoteReplyBanner');
  if (banner) {
    banner.classList.add('hidden');
    banner.classList.remove('flex');
  }
}

function copyMessageText(idx) {
  const msg = currentThreadObj?.messages?.[idx];
  if (!msg) return;
  navigator.clipboard.writeText(msg.text || '');
  window.Swal?.fire({
    toast: true,
    position: 'top-end',
    icon: 'success',
    title: 'คัดลอกข้อความแล้ว',
    showConfirmButton: false,
    timer: 1200
  });
}

function copyDirectChatLink() {
  if (!currentUserId) return;
  const url = `${window.location.origin}${window.location.pathname}?uid=${encodeURIComponent(currentUserId)}`;
  navigator.clipboard.writeText(url);
  window.Swal?.fire({
    toast: true,
    position: 'top-end',
    icon: 'success',
    title: 'คัดลอกลิงก์ห้องแชทนี้แล้ว',
    showConfirmButton: false,
    timer: 1800
  });
}

function exportCurrentChatHistory() {
  if (!currentThreadObj || !currentThreadObj.messages) return;
  const lines = [
    '=== ประวัติการสนทนา MSTSC Connect OA ===',
    `ผู้ติดต่อ: ${currentThreadObj.displayName || 'ผู้ใช้งาน LINE'} (${currentThreadObj.userId})`,
    `ส่งออกข้อมูลเมื่อ: ${new Date().toLocaleString('th-TH')}`,
    '==========================================\n'
  ];
  currentThreadObj.messages.forEach((m) => {
    const time = m.timestamp
      ? new Date(m.timestamp).toLocaleString('th-TH')
      : '-';
    const sender = cleanSenderDisplayName(m.name || m.sender);
    lines.push(`[${time}] ${sender}:\n${m.text || ''}\n`);
  });
  const blob = new Blob([lines.join('\n')], {
    type: 'text/plain;charset=utf-8'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `chat-${currentThreadObj.displayName || currentThreadObj.userId}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

function openUserInfoModal() {
  if (!currentThreadObj) return;
  const isHuman = currentThreadObj.status === 'HUMAN_MODE';
  const existingNote = userAdminNotes[currentThreadObj.userId] || '';
  const safePic = escapeHTML(sanitizeImageUrl(currentThreadObj.pictureUrl));

  window.Swal?.fire({
    title: escapeHTML(currentThreadObj.displayName || 'ผู้ใช้งาน LINE'),
    html: `
      <div class="space-y-3 text-center pt-1">
        <img src="${safePic}" alt="" class="w-20 h-20 rounded-full mx-auto object-cover border-4 border-mstYellow shadow-md bg-white">
        <div>
          <span class="text-[11px] font-black px-3 py-1 rounded-full ${
            isHuman
              ? 'bg-amber-100 text-amber-800'
              : 'bg-emerald-100 text-emerald-700'
          }">
            ${
              isHuman
                ? 'สถานะ: รอสภานักเรียนตอบกลับ'
                : 'สถานะ: น้องคอนเนค AI ดูแล'
            }
          </span>
        </div>
        <div class="bg-gray-50 p-2.5 rounded-xl border border-gray-200 text-left">
          <p class="text-[10px] font-bold text-gray-400 uppercase">LINE User ID</p>
          <p class="text-[11px] font-mono font-bold text-gray-700 break-all mt-0.5">${escapeHTML(currentThreadObj.userId)}</p>
        </div>
        <div class="text-left">
          <label class="block text-[11px] font-black text-mstPurple mb-1"><i class="fa-regular fa-note-sticky mr-1"></i>บันทึกช่วยจำสำหรับแอดมิน (เห็นเฉพาะแอดมิน)</label>
          <textarea id="swalUserNoteInput" rows="3" class="form-input text-xs" placeholder="เช่น นักเรียนชั้น ม.5/2 ติดตามเรื่องขอใช้ห้องประชุม...">${escapeHTML(existingNote)}</textarea>
        </div>
        <button type="button" id="btnSwalExportChat" class="w-full py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-mstPurple border border-purple-200 text-xs font-extrabold flex items-center justify-center gap-1.5 transition">
          <i class="fa-solid fa-file-arrow-down"></i> ดาวน์โหลดประวัติแชท (.txt)
        </button>
      </div>
    `,
    didOpen: (popup) => {
      popup
        .querySelector('#btnSwalExportChat')
        ?.addEventListener('click', exportCurrentChatHistory);
    },
    showCancelButton: true,
    confirmButtonText: 'บันทึกโน้ต',
    cancelButtonText: 'ปิดหน้าต่าง',
    confirmButtonColor: '#4C1D95',
    preConfirm: () => {
      const noteEl = document.getElementById('swalUserNoteInput');
      return noteEl ? noteEl.value.trim() : '';
    }
  }).then((res) => {
    if (res.isConfirmed && currentThreadObj) {
      userAdminNotes[currentThreadObj.userId] = res.value;
      saveJsonToStorage(USER_NOTES_KEY, userAdminNotes);
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: 'บันทึกโน้ตประจำตัวผู้ติดต่อแล้ว',
        showConfirmButton: false,
        timer: 1300
      });
    }
  });
}

// =========================================================
// 8. FLEX CARD STUDIO, TEMPLATES & DRAFT COMPOSER
// =========================================================
function getCustomButtonsFromUI() {
  const list = [];
  document.querySelectorAll('.btn-row-item').forEach((row) => {
    const label = row.querySelector('.btn-label-inp')?.value.trim() || '';
    const url = row.querySelector('.btn-url-inp')?.value.trim() || '';
    if (label && /^https:\/\//i.test(url)) list.push({ label, url });
  });
  return list;
}

function updateStudioSummaryBadge() {
  const title = (
    document.getElementById('flexCardTitle')?.value || 'ข้อความจากสภา'
  ).trim();
  const btns = getCustomButtonsFromUI();
  safeSetText(document.getElementById('studioSummaryText'), title);
  safeSetText(
    document.getElementById('studioBtnCountBadge'),
    `${btns.length} ปุ่ม`
  );
}

function toggleFlexStudioDrawer(forceState) {
  const drawer = document.getElementById('flexStudioDrawer');
  if (!drawer) return;
  const isHidden = drawer.classList.contains('hidden');
  const shouldOpen =
    typeof forceState === 'boolean' ? forceState : isHidden;
  drawer.classList.toggle('hidden', !shouldOpen);
  drawer.querySelectorAll('input, select, button').forEach((el) => {
    el.disabled = !shouldOpen;
  });

  const btn = document.getElementById('btnToggleStudio');
  if (btn) {
    if (shouldOpen) {
      btn.classList.add('ring-2', 'ring-mstPurple/30', 'bg-purple-100');
    } else {
      btn.classList.remove('ring-2', 'ring-mstPurple/30', 'bg-purple-100');
    }
  }
  updateStudioSummaryBadge();
}

function applyCardPreset(preset) {
  if (!preset) return;
  const serviceInp = document.getElementById('flexServiceLabel');
  const titleInp = document.getElementById('flexCardTitle');
  const badgeInp = document.getElementById('flexBadgeText');
  if (!serviceInp || !titleInp || !badgeInp) return;

  if (preset === 'official') {
    serviceInp.value = 'STUDENT COUNCIL • LIVE CHAT';
    titleInp.value = 'ข้อความจากสภา';
    badgeInp.value = 'ADMIN';
  } else if (preset === 'progress') {
    serviceInp.value = 'MSTSC CARE • UPDATE';
    titleInp.value = 'แจ้งความคืบหน้า';
    badgeInp.value = 'FOLLOW UP';
  } else if (preset === 'event') {
    serviceInp.value = 'MSTSC ACTIVITY • PR';
    titleInp.value = 'ประชาสัมพันธ์กิจกรรม';
    badgeInp.value = 'EVENT';
  } else if (preset === 'verify') {
    serviceInp.value = 'STUDENT COUNCIL • VERIFIED';
    titleInp.value = 'ยืนยันข้อมูลสำเร็จ';
    badgeInp.value = 'VERIFIED';
  } else if (preset === 'urgent') {
    serviceInp.value = 'MSTSC ALERT • URGENT';
    titleInp.value = 'ประกาศสำคัญจากสภาฯ';
    badgeInp.value = 'URGENT';
  }
  updateStudioSummaryBadge();
}

function addButtonRow(label = '', url = '') {
  const container = document.getElementById('customButtonsContainer');
  if (!container) return;
  if (container.children.length >= 4) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'เพิ่มปุ่มได้สูงสุด 4 ปุ่มต่อการ์ด',
      confirmButtonColor: '#4C1D95'
    });
    return;
  }
  const div = document.createElement('div');
  div.className = 'flex items-center gap-1.5 btn-row-item';
  div.innerHTML = `
    <input type="text" placeholder="ชื่อปุ่ม (ไม่เกิน 20 ตัวอักษร)" maxlength="20" value="${escapeHTML(label)}" class="btn-label-inp form-input !py-1.5 !px-2.5 text-[11px] w-2/5">
    <input type="url" placeholder="ลิงก์ https://..." value="${escapeHTML(url)}" class="btn-url-inp form-input !py-1.5 !px-2.5 text-[11px] flex-1">
    <button type="button" data-action="remove-btn-row" class="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 flex items-center justify-center shrink-0 text-xs transition"><i class="fa-solid fa-trash-can"></i></button>
  `;
  container.appendChild(div);
  updateStudioSummaryBadge();
}

function saveCurrentFlexTemplate() {
  const tpl = {
    id: Date.now(),
    serviceLabel:
      document.getElementById('flexServiceLabel')?.value.trim() ||
      'STUDENT COUNCIL • LIVE CHAT',
    cardTitle:
      document.getElementById('flexCardTitle')?.value.trim() ||
      'ข้อความจากสภา',
    badgeText:
      document.getElementById('flexBadgeText')?.value.trim() || 'ADMIN',
    buttons: getCustomButtonsFromUI()
  };
  savedFlexTemplates.unshift(tpl);
  if (savedFlexTemplates.length > 10) {
    savedFlexTemplates = savedFlexTemplates.slice(0, 10);
  }
  saveJsonToStorage(FLEX_TEMPLATES_KEY, savedFlexTemplates);
  renderSavedFlexTemplatesBar();
  window.Swal?.fire({
    toast: true,
    position: 'top-end',
    icon: 'success',
    title: `บันทึกแม่แบบ "${tpl.cardTitle}" แล้ว`,
    showConfirmButton: false,
    timer: 1400
  });
}

function applySavedFlexTemplate(idx) {
  const tpl = savedFlexTemplates[idx];
  if (!tpl) return;
  const sEl = document.getElementById('flexServiceLabel');
  const tEl = document.getElementById('flexCardTitle');
  const bEl = document.getElementById('flexBadgeText');
  if (sEl) sEl.value = tpl.serviceLabel;
  if (tEl) tEl.value = tpl.cardTitle;
  if (bEl) bEl.value = tpl.badgeText;

  const container = document.getElementById('customButtonsContainer');
  if (container) container.innerHTML = '';
  (tpl.buttons || []).forEach((b) => addButtonRow(b.label, b.url));
  updateStudioSummaryBadge();
}

function deleteSavedFlexTemplate(idx) {
  savedFlexTemplates.splice(idx, 1);
  saveJsonToStorage(FLEX_TEMPLATES_KEY, savedFlexTemplates);
  renderSavedFlexTemplatesBar();
}

function renderSavedFlexTemplatesBar() {
  const row = document.getElementById('savedTemplatesRow');
  if (!row) return;
  if (savedFlexTemplates.length === 0) {
    row.classList.add('hidden');
    row.classList.remove('flex');
    return;
  }
  row.classList.remove('hidden');
  row.classList.add('flex');
  row.innerHTML =
    '<span class="text-[10px] font-black text-mstPurple shrink-0">แม่แบบที่บันทึก:</span>' +
    savedFlexTemplates
      .map(
        (t, idx) => `
      <div data-action="apply-template" data-idx="${idx}" class="px-2 py-0.5 rounded-lg bg-white border border-purple-200 text-[10px] font-bold text-mstPurple flex items-center gap-1.5 cursor-pointer hover:bg-purple-100 shrink-0 shadow-sm">
        <span>${escapeHTML(t.cardTitle)} (${(t.buttons || []).length})</span>
        <button type="button" data-action="delete-template" data-idx="${idx}" class="text-gray-400 hover:text-rose-600"><i class="fa-solid fa-xmark"></i></button>
      </div>
    `
      )
      .join('');
}

function autoResizeChatInput(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 112) + 'px';
}

function handleComposerInput(el) {
  autoResizeChatInput(el);
  if (currentUserId) {
    const val = el.value;
    if (val.trim()) {
      chatDrafts[currentUserId] = val;
    } else {
      delete chatDrafts[currentUserId];
    }
    saveJsonToStorage(DRAFTS_STORAGE_KEY, chatDrafts);
  }
}

function handleChatInputKeydown(e) {
  if (e.isComposing || e.keyCode === 229) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    document.getElementById('btnSendFlex')?.click();
  }
}

function insertTextFormat(prefix) {
  const ta = document.getElementById('flexReplyText');
  if (!ta) return;
  const start = ta.selectionStart;
  const val = ta.value;
  const needNewline = start > 0 && val[start - 1] !== '\n';
  const insertStr = (needNewline ? '\n' : '') + prefix;
  ta.value = val.slice(0, start) + insertStr + val.slice(ta.selectionEnd);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = start + insertStr.length;
  handleComposerInput(ta);
}

function openFlexPreviewModal() {
  const serviceLabel =
    document.getElementById('flexServiceLabel')?.value.trim() ||
    'STUDENT COUNCIL • LIVE CHAT';
  const cardTitle =
    document.getElementById('flexCardTitle')?.value.trim() ||
    'ข้อความจากสภา';
  const sender =
    document.getElementById('flexSenderLabel')?.value.trim() ||
    'สภานักเรียน';
  const badge =
    document.getElementById('flexBadgeText')?.value.trim() || 'ADMIN';
  const rawBody =
    document.getElementById('flexReplyText')?.value.trim() ||
    'ตัวอย่างข้อความตอบกลับจากคณะกรรมการสภานักเรียน...';
  const finalBody = currentQuoteText
    ? `💬 อ้างอิง: "${currentQuoteText}"\n──────────────\n${rawBody}`
    : rawBody;
  const btns = getCustomButtonsFromUI();

  const btnsPreviewHtml =
    btns.length > 0
      ? '<div class="mt-4 space-y-2">' +
        btns
          .map(
            (b, i) => `
          <div class="py-2.5 px-4 rounded-full text-center text-xs font-black ${
            i === 0
              ? 'bg-mstYellow text-mstDark shadow-sm'
              : 'bg-purple-50 text-mstPurple border border-purple-200'
          }">${escapeHTML(b.label)}</div>
        `
          )
          .join('') +
        '</div>'
      : '';

  const previewBody = document.getElementById('previewFlexCardBody');
  if (previewBody) {
    previewBody.innerHTML = `
      <div class="flex items-center justify-between gap-3">
        <div>
          <p class="text-[10px] font-black text-purple-700">${escapeHTML(serviceLabel)}</p>
          <h3 class="text-lg font-black text-mstPurple leading-tight mt-0.5">${escapeHTML(cardTitle)}</h3>
          <div class="w-9 h-1 bg-mstYellow rounded-full mt-1.5"></div>
        </div>
        <img src="/logo.webp" alt="" class="w-14 h-14 rounded-full bg-white p-1 border-2 border-purple-200 object-contain shrink-0">
      </div>
      <div class="bg-white rounded-3xl p-4 mt-4 shadow-sm">
        <div class="flex items-center justify-between pb-2.5 border-b border-gray-100">
          <div class="flex items-center gap-2">
            <span class="w-2 h-2 rounded-full bg-mstYellow"></span>
            <span class="text-xs font-black text-mstPurple">${escapeHTML(sender)}</span>
          </div>
          <span class="text-[10px] font-black bg-purple-100 text-mstPurple px-2.5 py-0.5 rounded-full">${escapeHTML(badge)}</span>
        </div>
        <p class="text-xs text-gray-700 leading-relaxed whitespace-pre-wrap break-words mt-3">${escapeHTML(finalBody)}</p>
        ${btnsPreviewHtml}
      </div>
      <p class="text-[10px] font-bold text-center text-purple-800/60 mt-3">คณะกรรมการสภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี</p>
    `;
  }
  document.getElementById('previewFlexModal')?.classList.remove('hidden');
}

// =========================================================
// 9. CANNED REPLIES
// =========================================================
function renderCannedRepliesBar() {
  const list = botSettings.cannedReplies || [];
  const bar = document.getElementById('cannedRepliesBar');
  const settingsList = document.getElementById('settingsCannedList');

  if (bar) {
    bar.innerHTML = list
      .map(
        (item, idx) => `
      <button type="button" data-action="insert-canned" data-idx="${idx}" class="text-[10px] font-bold bg-white hover:bg-purple-50 text-gray-700 hover:text-mstPurple border border-gray-200 px-2.5 py-1 rounded-lg shrink-0 transition shadow-sm whitespace-nowrap">
        ${escapeHTML(item.title)}
      </button>
    `
      )
      .join('');
  }

  if (settingsList) {
    if (list.length === 0) {
      settingsList.innerHTML =
        '<p class="text-xs text-gray-400 font-bold col-span-full py-4 text-center">ยังไม่มีข้อความตอบกลับด่วน กดปุ่ม "+ เพิ่มข้อความใหม่" ด้านบนเพื่อสร้าง</p>';
    } else {
      settingsList.innerHTML = list
        .map(
          (item, idx) => `
        <div class="p-3.5 rounded-2xl bg-white border border-purple-100 flex items-start justify-between gap-2 shadow-sm">
          <div class="min-w-0 flex-1">
            <p class="text-xs font-black text-mstPurple truncate">${escapeHTML(item.title)}</p>
            <p class="text-[11px] text-gray-600 line-clamp-2 mt-1 whitespace-pre-wrap">${escapeHTML(item.text)}</p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-action="edit-canned" data-idx="${idx}" class="w-7 h-7 rounded-lg bg-purple-50 hover:bg-purple-100 text-mstPurple flex items-center justify-center text-xs" title="แก้ไขข้อความนี้">
              <i class="fa-solid fa-pen"></i>
            </button>
            <button type="button" data-action="delete-canned" data-idx="${idx}" class="w-7 h-7 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center text-xs" title="ลบข้อความนี้">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </div>
      `
        )
        .join('');
    }
  }
}

function insertCannedReply(idx) {
  const item = (botSettings.cannedReplies || [])[idx];
  const ta = document.getElementById('flexReplyText');
  if (!item || !ta) return;
  ta.value = item.text;
  handleComposerInput(ta);
  ta.focus();
}

async function addCannedReplyPrompt() {
  const { value: formValues } = await window.Swal.fire({
    title: 'เพิ่มข้อความตอบกลับด่วน',
    html:
      '<input id="swal-canned-title" class="swal2-input text-xs" placeholder="ชื่อปุ่มสั้นๆ (เช่น รับเรื่องประสานงาน)">' +
      '<textarea id="swal-canned-text" class="swal2-textarea text-xs" placeholder="ข้อความเต็มที่จะส่งให้นักเรียน..."></textarea>',
    focusConfirm: false,
    showCancelButton: true,
    confirmButtonText: 'บันทึก',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#4C1D95',
    preConfirm: () => ({
      title: document.getElementById('swal-canned-title')?.value.trim() || '',
      text: document.getElementById('swal-canned-text')?.value.trim() || ''
    })
  });

  if (formValues && formValues.title && formValues.text) {
    const nextList = [...(botSettings.cannedReplies || []), formValues];
    const res = await callAdminApi({
      action: 'saveBotConfig',
      config: { cannedReplies: nextList }
    });
    if (res && res.status === 'success') {
      botSettings.cannedReplies = res.settings?.cannedReplies || nextList;
      renderCannedRepliesBar();
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: 'บันทึกคำตอบด่วนแล้ว',
        showConfirmButton: false,
        timer: 1400
      });
    } else {
      window.Swal?.fire({
        icon: 'warning',
        title: 'ไม่มีสิทธิ์แก้ไขคำตอบด่วน',
        text: res?.message || 'สงวนสิทธิ์เฉพาะ Super Admin เท่านั้น',
        confirmButtonColor: '#4C1D95'
      });
    }
  }
}

async function editCannedReplyPrompt(idx) {
  const list = botSettings.cannedReplies || [];
  const target = list[idx];
  if (!target) return;

  const { value: formValues } = await window.Swal.fire({
    title: 'แก้ไขข้อความตอบกลับด่วน',
    html:
      `<input id="swal-canned-title" class="swal2-input text-xs" value="${escapeHTML(target.title)}" placeholder="ชื่อปุ่มสั้นๆ">` +
      `<textarea id="swal-canned-text" class="swal2-textarea text-xs" placeholder="ข้อความเต็ม...">${escapeHTML(target.text)}</textarea>`,
    focusConfirm: false,
    showCancelButton: true,
    confirmButtonText: 'บันทึกการแก้ไข',
    cancelButtonText: 'ยกเลิก',
    confirmButtonColor: '#4C1D95',
    preConfirm: () => ({
      title: document.getElementById('swal-canned-title')?.value.trim() || '',
      text: document.getElementById('swal-canned-text')?.value.trim() || ''
    })
  });

  if (formValues && formValues.title && formValues.text) {
    const nextList = [...list];
    nextList[idx] = formValues;
    const res = await callAdminApi({
      action: 'saveBotConfig',
      config: { cannedReplies: nextList }
    });
    if (res && res.status === 'success') {
      botSettings.cannedReplies = res.settings?.cannedReplies || nextList;
      renderCannedRepliesBar();
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: 'อัปเดตคำตอบด่วนเรียบร้อย',
        showConfirmButton: false,
        timer: 1400
      });
    } else {
      window.Swal?.fire({
        icon: 'warning',
        title: 'ไม่มีสิทธิ์แก้ไขคำตอบด่วน',
        text: res?.message || 'สงวนสิทธิ์เฉพาะ Super Admin เท่านั้น',
        confirmButtonColor: '#4C1D95'
      });
    }
  }
}

async function deleteCannedReply(idx) {
  const list = botSettings.cannedReplies || [];
  if (!list[idx]) return;
  const nextList = list.filter((_, i) => i !== idx);
  const res = await callAdminApi({
    action: 'saveBotConfig',
    config: { cannedReplies: nextList }
  });
  if (res && res.status === 'success') {
    botSettings.cannedReplies = res.settings?.cannedReplies || nextList;
    renderCannedRepliesBar();
  } else {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ไม่มีสิทธิ์ลบคำตอบด่วน',
      text: res?.message || 'สงวนสิทธิ์เฉพาะ Super Admin เท่านั้น',
      confirmButtonColor: '#4C1D95'
    });
  }
}

// =========================================================
// 10. BOT SETTINGS & 0ms OPTIMISTIC SEND FLEX REPLY
// =========================================================
function insertKnowledgeTemplate() {
  const ta = document.getElementById('cfgCustomKnowledge');
  if (!ta) return;
  const snippet =
    '\n[ประกาศสภานักเรียน อัปเดตล่าสุด]\n- กิจกรรม: \n- วันเวลา/สถานที่: \n- ช่องทางติดต่อเพิ่มเติม: ห้องสภานักเรียน โรงเรียนเมืองสุราษฎร์ธานี';
  ta.value = (ta.value ? ta.value.trim() + '\n' : '') + snippet.trim();
  ta.focus();
}

function populateSettingsUI() {
  const aiChk = document.getElementById('cfgAiEnabled');
  const tgChk = document.getElementById('cfgTgEnabled');
  const kwTa = document.getElementById('cfgCustomKnowledge');
  const welTa = document.getElementById('cfgWelcomeMsg');
  const handTa = document.getElementById('cfgHandoffMsg');

  if (aiChk) aiChk.checked = botSettings.aiEnabled !== false;
  if (tgChk) tgChk.checked = botSettings.tgNotifyEnabled !== false;
  if (kwTa) kwTa.value = botSettings.customKnowledge || '';
  if (welTa) welTa.value = botSettings.welcomeMessage || '';
  if (handTa) handTa.value = botSettings.handoffMessage || '';
}

async function saveBotSettingsFromUI() {
  if (isSavingConfigBusy) return;
  isSavingConfigBusy = true;
  setTopBusyBar(true);
  const newCfg = {
    aiEnabled: Boolean(document.getElementById('cfgAiEnabled')?.checked),
    tgNotifyEnabled: Boolean(document.getElementById('cfgTgEnabled')?.checked),
    customKnowledge: (
      document.getElementById('cfgCustomKnowledge')?.value || ''
    ).trim(),
    welcomeMessage: (
      document.getElementById('cfgWelcomeMsg')?.value || ''
    ).trim(),
    handoffMessage: (
      document.getElementById('cfgHandoffMsg')?.value || ''
    ).trim()
  };
  try {
    const res = await callAdminApi({
      action: 'saveBotConfig',
      config: newCfg
    });
    if (res && res.status === 'success') {
      botSettings = res.settings || botSettings;
      window.Swal?.fire({
        icon: 'success',
        title: 'บันทึกการตั้งค่าบอทเรียบร้อย',
        confirmButtonColor: '#4C1D95',
        timer: 1500,
        showConfirmButton: false
      });
    } else {
      window.Swal?.fire({
        icon: 'warning',
        title: 'ไม่สามารถบันทึกได้',
        text: res?.message || 'สงวนสิทธิ์เฉพาะ Super Admin เท่านั้น',
        confirmButtonColor: '#4C1D95'
      });
    }
  } finally {
    isSavingConfigBusy = false;
    setTopBusyBar(false);
  }
}

async function testTelegramAlert() {
  const res = await callAdminApi({ action: 'testTelegramNotify' });
  if (res && res.status === 'success') {
    window.Swal?.fire({
      icon: 'success',
      title: 'ส่งแจ้งเตือนเข้ากลุ่ม Telegram แล้ว',
      confirmButtonColor: '#4C1D95',
      timer: 1500,
      showConfirmButton: false
    });
  } else {
    window.Swal?.fire({
      icon: 'error',
      title: 'ส่งแจ้งเตือน Telegram ไม่สำเร็จ',
      text: res?.message || 'กรุณาตรวจสอบ Bot Token และ Chat ID',
      confirmButtonColor: '#4C1D95'
    });
  }
}

async function sendFlexReply(e) {
  e.preventDefault();
  if (!currentUserId) return;
  const ta = document.getElementById('flexReplyText');
  const rawReplyText = (ta?.value || '').trim();
  if (!rawReplyText) return;

  const targetUid = currentUserId;
  const serviceLabel = (
    document.getElementById('flexServiceLabel')?.value || ''
  ).trim();
  const cardTitle = (
    document.getElementById('flexCardTitle')?.value || ''
  ).trim();
  const senderLabel = (
    document.getElementById('flexSenderLabel')?.value || ''
  ).trim();
  const badgeText = (
    document.getElementById('flexBadgeText')?.value || ''
  ).trim();
  const closeHumanMode = Boolean(
    document.getElementById('chkCloseHumanMode')?.checked
  );
  const customButtons = getCustomButtonsFromUI();

  const replyText = currentQuoteText
    ? `💬 อ้างอิง: "${currentQuoteText}"\n──────────────\n${rawReplyText}`
    : rawReplyText;

  const clientMsgId = `msg_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  if (ta) {
    ta.value = '';
    ta.style.height = 'auto';
  }
  delete chatDrafts[targetUid];
  saveJsonToStorage(DRAFTS_STORAGE_KEY, chatDrafts);
  clearQuoteReply();
  const closeChk = document.getElementById('chkCloseHumanMode');
  if (closeChk) closeChk.checked = false;
  toggleFlexStudioDrawer(false);

  const optimisticMsg = {
    id: clientMsgId,
    sender: 'admin',
    name: `${senderLabel} (${adminFullName})`,
    text: replyText,
    cardTitle,
    buttons: customButtons,
    deliveryMethod: 'sending_optimistic',
    timestamp: nowIso
  };

  if (!currentThreadObj || currentThreadObj.userId !== targetUid) {
    currentThreadObj = threadDetailCache[targetUid] || {
      userId: targetUid,
      displayName: 'ผู้ใช้งาน',
      pictureUrl: '/logo.webp',
      status: closeHumanMode ? 'AI_MODE' : 'HUMAN_MODE',
      replyToken: '',
      replyTokenTimestamp: 0,
      messages: []
    };
  }

  const cachedReplyToken = currentThreadObj.replyToken || '';
  const cachedReplyTokenTs = currentThreadObj.replyTokenTimestamp || 0;

  currentThreadObj.messages = mergeClientMessages(
    currentThreadObj.messages || [],
    [optimisticMsg]
  );
  currentThreadObj.status = closeHumanMode ? 'AI_MODE' : 'HUMAN_MODE';
  currentThreadObj.updatedAt = nowIso;
  currentThreadObj.lastMessage = `[ตอบแล้ว] ${replyText}`;
  threadDetailCache[targetUid] = currentThreadObj;
  persistRealtimeCacheToSession();

  const idxInList = threads.findIndex((t) => t.userId === targetUid);
  if (idxInList >= 0) {
    const updatedItem = {
      ...threads[idxInList],
      lastMessage: `[ตอบแล้ว] ${replyText}`,
      status: currentThreadObj.status,
      unreadCount: 0,
      updatedAt: nowIso,
      messages: currentThreadObj.messages.slice(-50)
    };
    threads.splice(idxInList, 1);
    threads.unshift(updatedItem);
  }

  isUserScrolledUp = false;
  updateRoomHeaderStatusUI(currentThreadObj.status === 'HUMAN_MODE');
  renderMessagesStream(currentThreadObj, true, true);
  renderThreadsList();

  try {
    const res = await callAdminApi({
      action: 'sendAdminFlexReply',
      userId: targetUid,
      clientMsgId,
      clientReplyToken: cachedReplyToken,
      clientReplyTokenTs: cachedReplyTokenTs,
      clientRecentMessages: (currentThreadObj.messages || []).slice(-12),
      serviceLabel,
      cardTitle,
      senderLabel,
      badgeText,
      replyText,
      closeHumanMode,
      buttons: customButtons
    });

    if (res && res.status === 'success') {
      if (res.thread) {
        const mergedAfterSend = mergeThreadObjByTime(
          threadDetailCache[targetUid],
          res.thread
        );
        mergedAfterSend.messages = (mergedAfterSend.messages || []).map((m) =>
          m.id === clientMsgId
            ? { ...m, deliveryMethod: res.deliveryMethod }
            : m
        );
        if (res.deliveryMethod === 'reply_token_free') {
          mergedAfterSend.replyToken = '';
          mergedAfterSend.replyTokenTimestamp = 0;
        }
        threadDetailCache[targetUid] = mergedAfterSend;
        persistRealtimeCacheToSession();
        if (currentUserId === targetUid) {
          currentThreadObj = mergedAfterSend;
          renderMessagesStream(currentThreadObj, false, true);
        }
      }
      if (Array.isArray(res.threads)) {
        hydrateCacheFromThreads(res.threads);
        renderThreadsList();
      }

      const methodLabel =
        res.deliveryMethod === 'reply_token_free'
          ? 'ส่งสำเร็จด้วย Reply Token (ฟรี 0 โควตา)'
          : res.deliveryMethod === 'push_realtime'
            ? 'ส่งการ์ด Flex เข้าแชททันทีแล้ว'
            : 'บันทึกเข้าคิวส่งอัตโนมัติ (0 โควตา)';
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: methodLabel,
        showConfirmButton: false,
        timer: 1600
      });
    } else {
      window.Swal?.fire({
        icon: 'error',
        title: 'ส่งไม่สำเร็จ',
        text: res?.message || 'ไม่สามารถส่งข้อความได้',
        confirmButtonColor: '#4C1D95'
      });
    }
  } catch (err) {
    window.Swal?.fire({
      icon: 'error',
      title: 'เกิดข้อผิดพลาดในการส่ง',
      text: err?.message || 'ไม่สามารถส่งข้อความได้',
      confirmButtonColor: '#4C1D95'
    });
  }
}

// =========================================================
// GLOBAL EVENT LISTENERS & INITIALIZATION
// =========================================================
try {
  window
    .matchMedia('(display-mode: standalone)')
    .addEventListener('change', applyStandaloneUIMode);
} catch {
  // Ignore media query listener fallback
}

window.addEventListener('appinstalled', () => {
  deferredPwaPrompt = null;
  document.getElementById('installAppModal')?.classList.add('hidden');
  document.body.classList.add('is-standalone-app');
  applyStandaloneUIMode();
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  if (isRunningStandaloneApp()) return;
  deferredPwaPrompt = e;
  document.getElementById('nativeInstallPromptBox')?.classList.remove('hidden');
});

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncVisualViewportLayout);
  window.visualViewport.addEventListener('scroll', syncVisualViewportLayout);
}
window.addEventListener('resize', () => {
  syncVisualViewportLayout();
  updateResponsivePanes();
});
window.addEventListener('orientationchange', () => {
  setTimeout(() => {
    maxWindowHeight = window.innerHeight;
    syncVisualViewportLayout();
    updateResponsivePanes();
  }, 150);
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && adminAuth) {
    loadThreads(true, true, 0);
  }
});
window.addEventListener('focus', () => {
  if (adminAuth) {
    loadThreads(true, true, 0);
  }
});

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

  applyStandaloneUIMode();
  syncVisualViewportLayout();
  updateStudioSummaryBadge();
  toggleFlexStudioDrawer(false);
  updateSoundButtonUI();

  // ผูกปุ่มบน Top Navbar & Mobile Bottom Nav
  document
    .getElementById('tabBtnChat')
    ?.addEventListener('click', () => switchMainView('chat'));
  document
    .getElementById('tabBtnSettings')
    ?.addEventListener('click', () => switchMainView('settings'));
  document
    .getElementById('mobNavChat')
    ?.addEventListener('click', () => switchMainView('chat'));
  document
    .getElementById('mobNavSettings')
    ?.addEventListener('click', () => switchMainView('settings'));
  document
    .getElementById('mobNavInstall')
    ?.addEventListener('click', openInstallAppModal);

  document
    .getElementById('btnInstallPwaTop')
    ?.addEventListener('click', openInstallAppModal);
  document
    .getElementById('btnEmptyInstallPwa')
    ?.addEventListener('click', openInstallAppModal);
  document
    .getElementById('btnSoundToggle')
    ?.addEventListener('click', toggleSoundAlert);
  document
    .getElementById('btnLogoutChatAdmin')
    ?.addEventListener('click', logoutChatAdmin);

  // ผูกปุ่มใน Left Inbox Pane
  document
    .getElementById('btnRefreshThreads')
    ?.addEventListener('click', () => loadThreads(false, true, 0));
  document
    .getElementById('searchThreadInput')
    ?.addEventListener('input', renderThreadsList);
  document
    .getElementById('btnClearSearch')
    ?.addEventListener('click', clearThreadSearch);

  document.getElementById('inboxFilterBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-filter]');
    if (btn) setInboxFilter(btn.dataset.filter);
  });

  document.getElementById('threadsListBox')?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-action="select-thread"]');
    if (item && item.dataset.uid) {
      selectThread(item.dataset.uid, false);
    }
  });

  // ผูกปุ่มใน Active Chat Room Header
  document
    .getElementById('btnCloseMobileChatPane')
    ?.addEventListener('click', closeMobileChatPane);
  document
    .getElementById('activeUserAvatarTrigger')
    ?.addEventListener('click', openUserInfoModal);
  document
    .getElementById('activeUserTitleTrigger')
    ?.addEventListener('click', openUserInfoModal);
  document
    .getElementById('btnToggleThreadMode')
    ?.addEventListener('click', toggleThreadMode);
  document
    .getElementById('btnToggleInChatSearch')
    ?.addEventListener('click', () => toggleInChatSearch());
  document
    .getElementById('btnPinThread')
    ?.addEventListener('click', togglePinCurrentThread);
  document
    .getElementById('btnCopyDirectChatLink')
    ?.addEventListener('click', copyDirectChatLink);

  document
    .getElementById('inChatSearchInput')
    ?.addEventListener('input', function () {
      handleInChatSearch(this.value);
    });
  document
    .getElementById('btnCloseInChatSearch')
    ?.addEventListener('click', () => toggleInChatSearch(false));

  // ผูกปุ่มใน Messages Stream
  const msgContainer = document.getElementById('messagesContainer');
  msgContainer?.addEventListener('scroll', handleMessagesScroll, {
    passive: true
  });
  msgContainer?.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('button[data-action="copy-msg"]');
    if (copyBtn) {
      copyMessageText(Number(copyBtn.dataset.idx));
      return;
    }
    const quoteBtn = e.target.closest('button[data-action="quote-msg"]');
    if (quoteBtn) {
      quoteStudentMessage(Number(quoteBtn.dataset.idx));
    }
  });
  document
    .getElementById('btnScrollBottom')
    ?.addEventListener('click', () => scrollToBottom(true));

  // ผูกปุ่มใน Composer & Flex Studio Drawer
  document
    .getElementById('chatComposerForm')
    ?.addEventListener('submit', sendFlexReply);
  document
    .getElementById('btnClearQuoteReply')
    ?.addEventListener('click', clearQuoteReply);

  document
    .getElementById('selCardPreset')
    ?.addEventListener('change', function () {
      applyCardPreset(this.value);
      this.value = '';
    });
  document
    .getElementById('btnSaveFlexTemplate')
    ?.addEventListener('click', saveCurrentFlexTemplate);
  document
    .getElementById('btnCloseFlexStudioDrawer')
    ?.addEventListener('click', () => toggleFlexStudioDrawer(false));

  document
    .getElementById('savedTemplatesRow')
    ?.addEventListener('click', (e) => {
      const delBtn = e.target.closest('button[data-action="delete-template"]');
      if (delBtn) {
        e.stopPropagation();
        deleteSavedFlexTemplate(Number(delBtn.dataset.idx));
        return;
      }
      const applyEl = e.target.closest('[data-action="apply-template"]');
      if (applyEl) {
        applySavedFlexTemplate(Number(applyEl.dataset.idx));
      }
    });

  document
    .getElementById('flexCardTitle')
    ?.addEventListener('input', updateStudioSummaryBadge);

  document
    .getElementById('presetButtonsToolbar')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-btn-label]');
      if (btn) {
        addButtonRow(btn.dataset.btnLabel || '', btn.dataset.btnUrl || '');
      }
    });

  const customBtnsContainer = document.getElementById('customButtonsContainer');
  customBtnsContainer?.addEventListener('input', updateStudioSummaryBadge);
  customBtnsContainer?.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('button[data-action="remove-btn-row"]');
    if (rmBtn) {
      rmBtn.closest('.btn-row-item')?.remove();
      updateStudioSummaryBadge();
    }
  });

  document
    .getElementById('btnAddCannedReplyQuick')
    ?.addEventListener('click', addCannedReplyPrompt);
  document
    .getElementById('cannedRepliesBar')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="insert-canned"]');
      if (btn) insertCannedReply(Number(btn.dataset.idx));
    });

  document
    .getElementById('btnToggleStudio')
    ?.addEventListener('click', () => toggleFlexStudioDrawer());
  document
    .getElementById('btnInsertBullet')
    ?.addEventListener('click', () => insertTextFormat('- '));
  document
    .getElementById('btnInsertNumbered')
    ?.addEventListener('click', () => insertTextFormat('1. '));
  document
    .getElementById('btnOpenFlexPreview')
    ?.addEventListener('click', openFlexPreviewModal);
  document
    .getElementById('btnToggleComposerTools')
    ?.addEventListener('click', () => toggleComposerTools());

  const replyTa = document.getElementById('flexReplyText');
  replyTa?.addEventListener('focus', handleComposerFocus);
  replyTa?.addEventListener('blur', handleComposerBlur);
  replyTa?.addEventListener('input', function () {
    handleComposerInput(this);
  });
  replyTa?.addEventListener('keydown', handleChatInputKeydown);

  // ผูกปุ่มในหน้า Settings
  document
    .getElementById('btnTestTelegramAlert')
    ?.addEventListener('click', testTelegramAlert);
  document
    .getElementById('btnInsertKnowledgeTemplate')
    ?.addEventListener('click', insertKnowledgeTemplate);
  document
    .getElementById('btnSaveBotSettings')
    ?.addEventListener('click', saveBotSettingsFromUI);
  document
    .getElementById('btnAddCannedReplySettings')
    ?.addEventListener('click', addCannedReplyPrompt);

  document
    .getElementById('settingsCannedList')
    ?.addEventListener('click', (e) => {
      const editBtn = e.target.closest('button[data-action="edit-canned"]');
      if (editBtn) {
        editCannedReplyPrompt(Number(editBtn.dataset.idx));
        return;
      }
      const delBtn = e.target.closest('button[data-action="delete-canned"]');
      if (delBtn) {
        deleteCannedReply(Number(delBtn.dataset.idx));
      }
    });

  // ผูกปุ่มปิด Modal
  document
    .getElementById('previewFlexModal')
    ?.addEventListener('click', (e) => {
      if (e.target.id === 'previewFlexModal') {
        e.currentTarget.classList.add('hidden');
      }
    });
  document
    .getElementById('btnClosePreviewFlexModal')
    ?.addEventListener('click', () => {
      document.getElementById('previewFlexModal')?.classList.add('hidden');
    });

  document.getElementById('installAppModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'installAppModal') {
      e.currentTarget.classList.add('hidden');
    }
  });
  document
    .getElementById('btnCloseInstallAppModal')
    ?.addEventListener('click', () => {
      document.getElementById('installAppModal')?.classList.add('hidden');
    });
  document
    .getElementById('btnTriggerNativePwaInstall')
    ?.addEventListener('click', triggerNativePwaInstall);

  // เริ่มต้นตรวจสอบสิทธิ์จาก SSO กลางก่อน
  setBootProgress(20, 'กำลังตรวจสอบเซสชันผู้ดูแลระบบ...', 'ขั้นตอนที่ 1/4');

  const ssoToken = AdminSSO.getToken();
  if (ssoToken && !isJwtExpired(ssoToken)) {
    adminAuth = buildAdminAuth(ssoToken);
    verifyAndOpenConsole();
    return;
  }

  const saved =
    sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.idToken && !isJwtExpired(parsed.idToken)) {
        adminAuth = buildAdminAuth(parsed.idToken);
        verifyAndOpenConsole();
        return;
      }
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
    }
  }

  const portalToken =
    sessionStorage.getItem(PORTAL_TOKEN_KEY) ||
    localStorage.getItem(PORTAL_TOKEN_KEY);
  if (portalToken && !isJwtExpired(portalToken)) {
    adminAuth = buildAdminAuth(portalToken);
    verifyAndOpenConsole();
    return;
  }

  hideBootLoader();
  document.getElementById('loginModal')?.classList.remove('hidden');
});