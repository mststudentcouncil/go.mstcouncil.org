import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';
import { Campus3DViewer } from '../ui/campus-3d.ui.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  initWebViewGuard,
  parseJwtPayload,
  showConfirmDialog
} from '../utils/ui-helpers.js';

const MAP_API = ENV_CONFIG.ENDPOINTS.MAP || '/api/gateway?service=map';
const VIEWER_SESSION_KEY = 'mstsc_map_viewer_session_v1';

const CATEGORY_META = Object.freeze({
  CLASSROOM: { label: 'ห้องเรียน', icon: 'fa-chalkboard-user' },
  LAB: { label: 'ห้องปฏิบัติการ', icon: 'fa-flask' },
  OFFICE: { label: 'ห้องพักครู / ฝ่ายงาน', icon: 'fa-briefcase' },
  SERVICE: { label: 'จุดบริการ', icon: 'fa-kit-medical' },
  FACILITY: { label: 'หอประชุม / สถานที่', icon: 'fa-building-columns' },
  STAIR: { label: 'บันได', icon: 'fa-stairs' },
  RESTROOM: { label: 'ห้องน้ำ', icon: 'fa-restroom' }
});

const NO_FLOOR_TYPES = new Set(['GATE', 'SHRINE', 'PLAZA', 'FIELD', 'COURT', 'WALKWAY', 'DOME']);
const OBJECT_TYPE_LABELS = Object.freeze({
  BUILDING: 'อาคารเรียน',
  HALL: 'หอประชุม',
  DOME: 'โดมเอนกประสงค์',
  FIELD: 'สนามฟุตบอล',
  COURT: 'สนามกีฬา',
  WALKWAY: 'ทางเดินมีหลังคา / Cover way',
  SHRINE: 'ลานพระ / ศาลพระภูมิ',
  PLAZA: 'ลานกิจกรรม',
  GATE: 'ประตูทางเข้า–ออก'
});

const state = {
  auth: { idToken: '', lineAccessToken: '', email: '', name: '' },
  settings: {},
  buildings: [],
  rooms: [],
  activeSessions: [],
  viewer: null,
  myHomeroom: null,
  myAssignments: [],
  selectedBuildingId: '',
  selectedFloorNo: 1,
  selectedRoomId: '',
  filterCategory: 'ALL',
  searchQuery: '',
  currentView: 'explore'
};

let liffInitPromise = null;
let campus3D = null;

// =========================================================================
// UTILITIES
// =========================================================================
function safeImageUrl(url) {
  const s = String(url || '').trim();
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^https:\/\//i.test(s)) return s;
  return '';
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

  box.className = `fixed top-20 left-1/2 -translate-x-1/2 z-[70] w-[92%] max-w-md px-4 py-3 rounded-2xl shadow-lg border text-xs font-semibold flex items-center gap-2.5 ${palette.cls}`;
  icon.className = `fa-solid ${palette.icon} text-sm shrink-0`;
  text.textContent = message;
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.add('hidden'), 3400);
}

async function callApi(payload) {
  const { data } = await ApiClient.postGateway(MAP_API, payload, {
    idToken: state.auth.idToken,
    lineAccessToken: state.auth.lineAccessToken
  });
  return data;
}

function isLoggedIn() {
  return Boolean(state.auth.idToken || state.auth.lineAccessToken);
}

// =========================================================================
// AUTH (Google @mst.ac.th + LINE LIFF)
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
    if (window.liff && window.liff.isLoggedIn()) window.liff.logout();
  } catch {
    // ignore
  }
  state.auth = { idToken: '', lineAccessToken: '', email: '', name: '' };
  state.viewer = null;
  state.myHomeroom = null;
  state.myAssignments = [];
  updateAuthUI();
  renderMyRoomView();
  if (toast) showToast('ออกจากระบบเรียบร้อยแล้ว', 'info');
}

function updateAuthUI() {
  const loggedIn = isLoggedIn();
  const pill = document.getElementById('btnHeaderUserPill');
  const loginBtn = document.getElementById('btnHeaderLogin');
  const dot = document.getElementById('mobileAuthDot');

  if (loggedIn) {
    pill?.classList.remove('hidden');
    pill?.classList.add('flex');
    safeSetText(document.getElementById('headerUserName'), state.viewer?.displayName || state.auth.name || state.auth.email);
    loginBtn?.classList.add('hidden');
    dot?.classList.remove('hidden');
  } else {
    pill?.classList.add('hidden');
    pill?.classList.remove('flex');
    loginBtn?.classList.remove('hidden');
    dot?.classList.add('hidden');
  }

  const badgeCnt = (state.myHomeroom ? 1 : 0) + (state.myAssignments?.length || 0);
  ['desktopMyRoomBadge', 'mobileMyRoomBadge'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = String(badgeCnt);
    el.classList.toggle('hidden', badgeCnt === 0);
  });

  document.getElementById('authLoggedOutBox')?.classList.toggle('hidden', loggedIn);
  document.getElementById('authLoggedInBox')?.classList.toggle('hidden', !loggedIn);
  if (loggedIn) {
    safeSetText(document.getElementById('authAccountName'), state.viewer?.fullName || state.auth.name || state.auth.email);
    const meta = [
      state.viewer?.userId ? `รหัส ${state.viewer.userId}` : '',
      state.viewer?.homeroomKey || state.viewer?.level || '',
      state.viewer?.plan || ''
    ].filter(Boolean).join(' · ');
    safeSetText(document.getElementById('authAccountMeta'), meta);
  }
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
      const sess = { idToken: response.credential, email, name: payload.name || email, exp: Number(payload.exp) || 0 };
      sessionStorage.setItem(VIEWER_SESSION_KEY, JSON.stringify(sess));
      state.auth = { idToken: sess.idToken, lineAccessToken: '', email: sess.email, name: sess.name };
      showToast('เข้าสู่ระบบสำเร็จ กำลังดึงข้อมูลห้องของคุณ...', 'success');
      await loadPublicMap(true);
      switchView('my-room');
    }
  });
  container.innerHTML = '';
  gis.renderButton(container, { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', width: 280 });
}

function getCleanRedirectUri() {
  const u = new URL(window.location.href);
  ['code', 'state', 'liffClientId', 'liffRedirectUri', 'error', 'error_description'].forEach((k) => u.searchParams.delete(k));
  return u.toString();
}

async function ensureMapLiffReady() {
  const liffId = String(ENV_CONFIG.LIFF_IDS?.MAP || '').trim();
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

async function initLineLiffAuto() {
  if (state.auth.idToken) return;
  try {
    const ready = await ensureMapLiffReady();
    if (!ready || !window.liff.isLoggedIn()) return;
    const token = window.liff.getAccessToken();
    if (!token) return;
    const prof = await window.liff.getProfile().catch(() => null);
    state.auth = { idToken: '', lineAccessToken: token, email: '', name: prof?.displayName || 'สมาชิก LINE Connect' };
  } catch {
    // ignore outside LIFF
  }
}

async function triggerLineLogin() {
  const liffId = String(ENV_CONFIG.LIFF_IDS?.MAP || '').trim();
  if (!liffId) {
    showToast('ยังไม่ได้ตั้งค่า LINE LIFF ID สำหรับระบบแผนผัง กรุณาใช้ Google @mst.ac.th', 'error');
    return;
  }
  try {
    await ensureMapLiffReady();
    if (!window.liff.isLoggedIn()) {
      window.liff.login({ redirectUri: getCleanRedirectUri() });
      return;
    }
    const token = window.liff.getAccessToken() || '';
    if (!token) {
      window.liff.logout();
      window.liff.login({ redirectUri: getCleanRedirectUri() });
      return;
    }
    const prof = await window.liff.getProfile().catch(() => null);
    state.auth = { idToken: '', lineAccessToken: token, email: '', name: prof?.displayName || 'สมาชิก LINE Connect' };
    await loadPublicMap(true);
    switchView('my-room');
  } catch {
    showToast('ไม่สามารถเชื่อมต่อ LINE ได้ กรุณาใช้ Google @mst.ac.th', 'error');
  }
}

// =========================================================================
// VIEW ROUTING
// =========================================================================
function switchView(viewName) {
  const safeView = viewName === 'my-room' ? 'my-room' : 'explore';
  state.currentView = safeView;
  ['explore', 'my-room'].forEach((name) => {
    document.getElementById(`view-${name}`)?.classList.toggle('hidden', name !== safeView);
  });
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === safeView);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// =========================================================================
// DATA LOADING & CAMPUS MAP RENDERING
// =========================================================================
async function loadPublicMap(silent = false) {
  const skel = document.getElementById('mapSkeleton');
  const mainWrap = document.getElementById('mapMainWorkspace');
  const empty = document.getElementById('mapEmptyState');

  if (!silent) {
    skel?.classList.remove('hidden');
    mainWrap?.classList.add('hidden');
    empty?.classList.add('hidden');
  }

  try {
    const res = await callApi({ action: 'getPublicMapData' });
    skel?.classList.add('hidden');
    if (res.status !== 'success') {
      showToast(res.message || 'ไม่สามารถโหลดข้อมูลแผนผังได้', 'error');
      empty?.classList.remove('hidden');
      return;
    }

    state.settings = res.settings || {};
    state.buildings = res.buildings || [];
    state.rooms = res.rooms || [];
    state.activeSessions = res.activeSessions || [];
    state.viewer = res.viewer || null;
    state.myHomeroom = res.myHomeroom || null;
    state.myAssignments = res.myAssignments || [];

    updateAuthUI();
    renderHeaderAndSettings();
    populatePublicSessionSelect();
    renderMyRoomView();

    if (state.buildings.length === 0) {
      mainWrap?.classList.add('hidden');
      empty?.classList.remove('hidden');
      return;
    }

    empty?.classList.add('hidden');
    mainWrap?.classList.remove('hidden');

    if (!state.selectedBuildingId || !state.buildings.some((b) => b.id === state.selectedBuildingId)) {
      state.selectedBuildingId = state.buildings[0].id;
      state.selectedFloorNo = 1;
    }

    renderCampusMapPins();
    renderSelectedBuildingAndFloor();
  } catch {
    skel?.classList.add('hidden');
    empty?.classList.remove('hidden');
    showToast('เชื่อมต่อระบบแผนผังไม่สำเร็จ', 'error');
  }
}

function renderHeaderAndSettings() {
  const s = state.settings || {};
  safeSetText(document.getElementById('mapSchoolHeading'), `แผนผังและค้นหาห้องเรียน · ${s.school_name || 'โรงเรียนเมืองสุราษฎร์ธานี'}`);

  const annBox = document.getElementById('mapAnnouncementBox');
  if (s.announcement) {
    safeSetText(document.getElementById('mapAnnouncementText'), s.announcement);
    annBox?.classList.remove('hidden');
  } else {
    annBox?.classList.add('hidden');
  }

  const gMapsBtn = document.getElementById('btnCampusGoogleMaps');
  if (gMapsBtn) {
    if (s.campus_google_maps_url) {
      gMapsBtn.href = s.campus_google_maps_url;
      gMapsBtn.classList.remove('hidden');
    } else {
      gMapsBtn.classList.add('hidden');
    }
  }

  }

function initCampus3DEngine() {
  const canvas = document.getElementById('campus3DCanvas');
  if (!canvas || campus3D) return;
  campus3D = new Campus3DViewer(canvas, {
    editMode: false,
    onSelectBuilding: (buildingId) => {
      selectBuilding(buildingId, 1, false);
    }
  });
}

function renderCampusMapPins() {
  const pills = document.getElementById('buildingQuickPills');
  safeSetText(document.getElementById('buildingCountBadge'), `${state.buildings.length} จุดบนแผนผัง`);

  initCampus3DEngine();
  const selRoom = state.selectedRoomId ? state.rooms.find((r) => r.id === state.selectedRoomId) : null;
  campus3D?.setData(state.buildings, {
    selectedId: state.selectedBuildingId,
    highlightFloorNo: selRoom ? selRoom.floor_no : 0
  });

  if (pills) {
    pills.innerHTML = state.buildings
      .map((b) => {
        const isAct = b.id === state.selectedBuildingId;
        return `
          <button type="button" data-select-building="${escapeHTML(b.id)}" class="px-3.5 py-1.5 rounded-full border text-xs font-bold shrink-0 transition ${
            isAct ? 'bg-zinc-950 border-zinc-950 text-white' : 'bg-white border-zinc-200 text-zinc-700 hover:border-zinc-400'
          }">
            <span class="font-code opacity-75 mr-1">${escapeHTML(b.code)}</span>${escapeHTML(b.short_name || b.name)}
          </button>`;
      })
      .join('');
  }
}

function selectBuilding(buildingId, floorNo = 1, keepSelectedRoom = false) {
  const b = state.buildings.find((item) => item.id === buildingId);
  if (!b) return;
  state.selectedBuildingId = b.id;
  state.selectedFloorNo = Math.min(b.floor_count || 1, Math.max(1, Number(floorNo) || 1));
  if (!keepSelectedRoom) state.selectedRoomId = '';
  renderCampusMapPins();
  campus3D?.focusBuilding(b.id, keepSelectedRoom ? state.selectedFloorNo : 0);
  renderSelectedBuildingAndFloor();
}

function focusRoomById(roomId, scrollToPlan = true) {
  const rm = state.rooms.find((r) => r.id === roomId);
  if (!rm) return;
  state.selectedRoomId = rm.id;
  selectBuilding(rm.building_id, rm.floor_no, true);
  if (scrollToPlan) {
    document.getElementById('selectedRoomCard')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function renderSelectedBuildingAndFloor() {
  const b = state.buildings.find((item) => item.id === state.selectedBuildingId);
  if (!b) return;

  // Building Info Card
  const isNoFloor = NO_FLOOR_TYPES.has(b.object_type) || b.code === 'HOUSE_TEACHER' || b.code === 'WC_B7';
  safeSetText(document.getElementById('selBuildingCodeBadge'), b.code);
  const roomsInBuilding = state.rooms.filter((r) => r.building_id === b.id);
  const usableRoomCount = roomsInBuilding.filter((r) => !['STAIR', 'RESTROOM'].includes(r.category)).length;

  let metaBadgeText;
  if (isNoFloor) {
    const typeLbl =
      b.object_type === 'WALKWAY' && b.floor_count >= 2
        ? 'ทางเชื่อมลอยชั้น 2'
        : OBJECT_TYPE_LABELS[b.object_type] || 'พื้นที่ภายในโรงเรียน';
    metaBadgeText = usableRoomCount > 0 ? `${typeLbl} · ${usableRoomCount} จุด` : typeLbl;
  } else {
    metaBadgeText = `${b.floor_count} ชั้น · ${usableRoomCount} ห้อง`;
  }

  safeSetText(document.getElementById('selBuildingMetaBadge'), metaBadgeText);
  safeSetText(document.getElementById('selBuildingName'), b.name);
  safeSetText(
    document.getElementById('selBuildingDesc'),
    b.description || (isNoFloor ? 'พื้นที่และจุดสำคัญภายในโรงเรียน' : 'แตะเลือกชั้นด้านล่างเพื่อดูผังห้องในอาคารนี้')
  );

  const photoWrap = document.getElementById('selBuildingPhotoWrap');
  const photoImg = document.getElementById('selBuildingPhoto');
  const cleanPhoto = safeImageUrl(b.photo_url);
  if (cleanPhoto && photoImg) {
    photoImg.src = cleanPhoto;
    photoWrap?.classList.remove('hidden');
  } else {
    photoWrap?.classList.add('hidden');
  }

  const mapsBtn = document.getElementById('btnSelBuildingMaps');
  if (mapsBtn) {
    if (b.google_maps_url) {
      mapsBtn.href = b.google_maps_url;
      mapsBtn.classList.remove('hidden');
    } else {
      mapsBtn.classList.add('hidden');
    }
  }

  // Selected Room Inspector Card
  const rm = state.selectedRoomId ? state.rooms.find((r) => r.id === state.selectedRoomId) : null;
  const rmCard = document.getElementById('selectedRoomCard');
  if (rm && rmCard) {
    const rmBld = state.buildings.find((item) => item.id === rm.building_id) || b;
    const catMeta = CATEGORY_META[rm.category] || CATEGORY_META.CLASSROOM;
    rmCard.classList.remove('hidden');
    safeSetText(document.getElementById('selRoomCodeBadge'), rm.room_code);
    safeSetText(document.getElementById('selRoomCatBadge'), catMeta.label);
    const hrBadge = document.getElementById('selRoomHomeroomBadge');
    if (hrBadge) {
      hrBadge.textContent = rm.homeroom_class ? `ห้องประจำชั้น ${rm.homeroom_class}` : '';
      hrBadge.classList.toggle('hidden', !rm.homeroom_class);
    }
    safeSetText(document.getElementById('selRoomName'), rm.room_name);
    safeSetText(document.getElementById('selRoomLocationText'), `${rmBld.name} · ชั้น ${rm.floor_no}`);

    const detailLines = [
      rm.landmark ? `<p><i class="fa-solid fa-compass text-[#4C1D95] w-4"></i><strong>จุดสังเกต:</strong> ${escapeHTML(rm.landmark)}</p>` : '',
      rm.note ? `<p><i class="fa-solid fa-circle-info text-zinc-400 w-4"></i>${escapeHTML(rm.note)}</p>` : '',
      `<p><i class="fa-solid fa-layer-group text-zinc-400 w-4"></i>ตำแหน่งบนผังชั้น: แถว${rm.floor_row === 'BOTTOM' ? 'ล่าง' : 'บน'} (ชั้น ${rm.floor_no})</p>`
    ].filter(Boolean);
    document.getElementById('selRoomDetailsList').innerHTML = detailLines.join('');

    const dirBtn = document.getElementById('btnSelRoomGoogleMaps');
    if (dirBtn) {
      if (rmBld.google_maps_url) {
        dirBtn.href = rmBld.google_maps_url;
        dirBtn.classList.remove('hidden');
      } else {
        dirBtn.classList.add('hidden');
      }
    }
  } else {
    rmCard?.classList.add('hidden');
  }

  // Floor Plan Tabs & Schematic Blueprint (ซ่อนทั้งกล่องถ้าเป็นจุดที่ไม่มีชั้นและไม่มีห้องผูกอยู่)
  const floorPlanSection = document.getElementById('floorPlanSection');
  if (isNoFloor && roomsInBuilding.length === 0) {
    floorPlanSection?.classList.add('hidden');
    return;
  }
  floorPlanSection?.classList.remove('hidden');

  safeSetText(
    document.getElementById('floorPlanHeading'),
    isNoFloor
      ? `ผังพื้นที่ ${b.name}`
      : `ผัง${b.name} · ชั้น ${state.selectedFloorNo} (${b.corridor_style === 'DOUBLE' ? 'โถงกลาง 2 ฝั่ง' : 'ระเบียงทางเดินเดี่ยว'})`
  );

  const tabsBar = document.getElementById('floorTabsBar');
  if (tabsBar) {
    const floorBtns = [];
    for (let fl = 1; fl <= (b.floor_count || 1); fl++) {
      const cnt = roomsInBuilding.filter((r) => r.floor_no === fl && !['STAIR', 'RESTROOM'].includes(r.category)).length;
      floorBtns.push(
        `<button type="button" data-select-floor="${fl}" class="floor-tab-btn ${fl === state.selectedFloorNo ? 'active' : ''}">ชั้น ${fl} <span class="opacity-70">(${cnt})</span></button>`
      );
    }
    tabsBar.innerHTML = floorBtns.join('');
  }

  renderSchematicFloorPlan(b, roomsInBuilding.filter((r) => r.floor_no === state.selectedFloorNo));
}

function renderRoomTileHtml(r) {
  const isSel = r.id === state.selectedRoomId;
  const catMeta = CATEGORY_META[r.category] || CATEGORY_META.CLASSROOM;
  const spanCls = `span-${Math.min(3, Math.max(1, Number(r.col_span) || 1))}`;

  if (r.category === 'STAIR' || r.category === 'RESTROOM') {
    return `
      <button type="button" data-pick-room="${escapeHTML(r.id)}" class="room-tile cat-${escapeHTML(r.category)} ${isSel ? 'selected' : ''}">
        <i class="fa-solid ${catMeta.icon} text-base ${isSel ? 'text-amber-300' : r.category === 'RESTROOM' ? 'text-cyan-700' : 'text-zinc-500'}"></i>
        <span class="text-[11px] font-extrabold leading-tight">${escapeHTML(r.room_name || catMeta.label)}</span>
      </button>`;
  }

  return `
    <button type="button" data-pick-room="${escapeHTML(r.id)}" class="room-tile cat-${escapeHTML(r.category)} ${spanCls} ${isSel ? 'selected' : ''}">
      <div class="flex items-center justify-between gap-1.5 w-full">
        <span class="font-code text-xs font-extrabold">${escapeHTML(r.room_code)}</span>
        <i class="fa-solid ${catMeta.icon} text-[10px] room-tile-muted text-zinc-400"></i>
      </div>
      <p class="text-[11px] font-bold leading-snug line-clamp-2">${escapeHTML(r.room_name)}</p>
      <div class="flex flex-wrap items-center gap-1 mt-auto">
        ${r.homeroom_class ? `<span class="room-tile-pill px-2 py-0.5 rounded-full bg-purple-50 text-[#4C1D95] border border-purple-200/80 text-[10px] font-extrabold">${escapeHTML(r.homeroom_class)}</span>` : `<span class="room-tile-muted text-[10px] text-zinc-400 truncate">${escapeHTML(catMeta.label)}</span>`}
      </div>
    </button>`;
}

function renderSchematicFloorPlan(building, floorRooms) {
  const canvas = document.getElementById('floorBlueprintCanvas');
  if (!canvas) return;

  if (floorRooms.length === 0) {
    canvas.innerHTML = `<div class="py-10 text-center text-xs text-zinc-400 font-semibold">ยังไม่มีข้อมูลห้องบนชั้น ${state.selectedFloorNo} ของอาคารนี้</div>`;
    return;
  }

  const sortFn = (a, b) => (a.sort_order - b.sort_order) || a.room_code.localeCompare(b.room_code, 'th');
  const topRooms = floorRooms.filter((r) => r.floor_row !== 'BOTTOM').sort(sortFn);
  const bottomRooms = floorRooms.filter((r) => r.floor_row === 'BOTTOM').sort(sortFn);

  const isDouble = building.corridor_style === 'DOUBLE' || bottomRooms.length > 0;
  const corridorBar = `
    <div class="floor-corridor-bar">
      <span><i class="fa-solid fa-arrows-left-right mr-1.5 text-[#4C1D95]"></i>${isDouble ? 'ทางเดินโถงกลาง (Central Corridor)' : 'ระเบียงทางเดินหน้าห้อง (Balcony Walkway)'}</span>
      <span>ชั้น ${state.selectedFloorNo} · ${escapeHTML(building.code)}</span>
    </div>`;

  if (isDouble) {
    canvas.innerHTML = `
      <div class="floor-row-track">${topRooms.map(renderRoomTileHtml).join('') || '<span class="text-xs text-zinc-400 px-3 py-6">ไม่มีห้องแถวบน</span>'}</div>
      ${corridorBar}
      <div class="floor-row-track">${bottomRooms.map(renderRoomTileHtml).join('') || '<span class="text-xs text-zinc-400 px-3 py-6">ไม่มีห้องแถวล่าง</span>'}</div>`;
  } else {
    canvas.innerHTML = `
      <div class="floor-row-track">${topRooms.map(renderRoomTileHtml).join('')}</div>
      ${corridorBar}`;
  }
}

// =========================================================================
// INSTANT SEARCH & CATEGORY FILTER
// =========================================================================
function renderSearchResults() {
  const sec = document.getElementById('searchResultsSection');
  const grid = document.getElementById('searchResultsGrid');
  const clearBtn = document.getElementById('btnClearRoomSearch');
  const q = state.searchQuery.trim().toLowerCase();
  const hasFilter = Boolean(q || state.filterCategory !== 'ALL');

  clearBtn?.classList.toggle('hidden', !q);
  if (!hasFilter) {
    sec?.classList.add('hidden');
    return;
  }

  const bldMap = new Map(state.buildings.map((b) => [b.id, b]));

  // 1. ค้นหาอาคาร / กลุ่มสาระฯ / สถานที่สำคัญ (เมื่อมีคำค้นหา หรือกรองหมวดจุดบริการ/หอประชุม)
  const matchedBuildings = q
    ? state.buildings.filter((b) => {
        const hay = `${b.code} ${b.short_name} ${b.name} ${b.description || ''}`.toLowerCase();
        return hay.includes(q);
      })
    : [];

  // 2. ค้นหารายห้องเรียน
  const matchedRooms = state.rooms.filter((r) => {
    if (['STAIR', 'RESTROOM'].includes(r.category) && state.filterCategory === 'ALL' && !q) return false;
    if (state.filterCategory !== 'ALL' && r.category !== state.filterCategory) return false;
    if (q) {
      const b = bldMap.get(r.building_id);
      const hay = `${r.room_code} ${r.room_name} ${r.homeroom_class} ${r.landmark} ${b?.name || ''} ${b?.code || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalHits = matchedBuildings.length + matchedRooms.length;
  sec?.classList.remove('hidden');
  safeSetText(document.getElementById('searchResultsCount'), `พบ ${totalHits} รายการที่ตรงกัน`);

  if (totalHits === 0) {
    grid.innerHTML = '<div class="sm:col-span-2 lg:col-span-3 rounded-2xl border border-dashed border-zinc-200 py-8 text-center text-xs text-zinc-400">ไม่พบห้องเรียน กลุ่มสาระฯ หรือสถานที่ที่ตรงกับคำค้นหา</div>';
    return;
  }

  const bldCards = matchedBuildings.slice(0, 12).map((b) => {
    const isNoFl = NO_FLOOR_TYPES.has(b.object_type) || b.code === 'HOUSE_TEACHER' || b.code === 'WC_B7';
    const subTag = isNoFl ? (OBJECT_TYPE_LABELS[b.object_type] || 'สถานที่สำคัญ') : `${b.floor_count} ชั้น`;
    return `
      <button type="button" data-jump-building="${escapeHTML(b.id)}" class="mst-card mst-card-hover p-4 text-left space-y-2 cursor-pointer border-purple-200/80 bg-purple-50/15">
        <div class="flex items-center justify-between gap-2">
          <span class="font-code px-2.5 py-0.5 rounded-full bg-[#4C1D95] text-white text-xs font-extrabold">${escapeHTML(b.code)}</span>
          <span class="px-2 py-0.5 rounded-full bg-white border border-purple-200 text-[#4C1D95] text-[10px] font-bold">${escapeHTML(subTag)}</span>
        </div>
        <p class="text-sm font-extrabold text-zinc-950 truncate">${escapeHTML(b.name)}</p>
        <p class="text-[11px] text-zinc-600 line-clamp-2 leading-relaxed">${escapeHTML(b.description || 'แตะเพื่อซูมดูตำแหน่งบนแผนที่ 3D')}</p>
      </button>`;
  });

  const roomCards = matchedRooms.slice(0, 18).map((r) => {
    const b = bldMap.get(r.building_id);
    const catMeta = CATEGORY_META[r.category] || CATEGORY_META.CLASSROOM;
    return `
      <button type="button" data-jump-room="${escapeHTML(r.id)}" class="mst-card mst-card-hover p-4 text-left space-y-2 cursor-pointer">
        <div class="flex items-center justify-between gap-2">
          <span class="font-code px-2.5 py-0.5 rounded-full bg-zinc-950 text-white text-xs font-extrabold">${escapeHTML(r.room_code)}</span>
          ${r.homeroom_class ? `<span class="px-2 py-0.5 rounded-full bg-purple-50 text-[#4C1D95] text-[10px] font-bold">${escapeHTML(r.homeroom_class)}</span>` : `<span class="text-[10px] font-semibold text-zinc-400">${escapeHTML(catMeta.label)}</span>`}
        </div>
        <p class="text-sm font-extrabold text-zinc-950 truncate">${escapeHTML(r.room_name)}</p>
        <p class="text-[11px] text-zinc-500 truncate">
          <i class="fa-solid fa-building text-[#4C1D95] mr-1"></i>${escapeHTML(b?.name || '-')} · ชั้น ${r.floor_no}
        </p>
      </button>`;
  });

  grid.innerHTML = [...bldCards, ...roomCards].join('');
}

// =========================================================================
// VIEW 2: MY HOMEROOM & PUBLIC EXAM ROOM LOOKUP (โหมด B)
// =========================================================================
function populatePublicSessionSelect() {
  const sel = document.getElementById('selectLookupSession');
  if (!sel) return;
  const publicSessions = state.activeSessions.filter((s) => s.allow_public_lookup || isLoggedIn());
  sel.innerHTML =
    '<option value="">ทุกรอบประกาศที่เปิดค้นหา</option>' +
    publicSessions
      .map((s) => `<option value="${escapeHTML(s.id)}">${escapeHTML(s.title)}</option>`)
      .join('');
}

function renderAssignmentCardHtml(item) {
  const mr = item.matched_room;
  return `
    <div class="rounded-2xl border border-zinc-200 bg-white p-4 space-y-3">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <span class="px-2.5 py-0.5 rounded-full bg-purple-50 text-[#4C1D95] text-[10px] font-bold">${item.session_type === 'HOMEROOM' ? 'ประกาศห้องเรียน' : 'ห้องสอบ'}</span>
          <h4 class="font-extrabold text-sm text-zinc-950 mt-1">${escapeHTML(item.session_title)}</h4>
          ${item.schedule_text ? `<p class="text-[11px] text-zinc-500">${escapeHTML(item.schedule_text)}</p>` : ''}
        </div>
        <span class="font-code px-3 py-1 rounded-full bg-zinc-950 text-white text-xs font-extrabold">ห้อง ${escapeHTML(item.room_code)}</span>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-zinc-50 rounded-xl p-3 text-xs">
        <div><p class="text-[10px] text-zinc-400 font-bold">รหัส / ชื่อ</p><p class="font-bold text-zinc-900 truncate">${escapeHTML(item.display_name || item.full_name || item.lookup_code)}</p></div>
        <div><p class="text-[10px] text-zinc-400 font-bold">เลขที่นั่ง / กลุ่ม</p><p class="font-bold text-[#4C1D95]">${escapeHTML(item.seat_no || item.class_label || '-')}</p></div>
        <div><p class="text-[10px] text-zinc-400 font-bold">ตำแหน่งอาคาร</p><p class="font-bold text-zinc-900 truncate">${mr ? `${escapeHTML(mr.building_short_name)} ชั้น ${mr.floor_no}` : 'ตรวจสอบป้ายอาคาร'}</p></div>
      </div>

      ${item.note ? `<p class="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">${escapeHTML(item.note)}</p>` : ''}

      <div class="flex flex-wrap gap-2">
        ${mr ? `
          <button type="button" data-jump-room="${escapeHTML(mr.id)}" class="flex-1 py-2.5 px-4 rounded-full bg-[#4C1D95] hover:bg-purple-800 text-white text-xs font-bold transition">
            <i class="fa-solid fa-map-pin mr-1.5"></i>ชี้ตำแหน่งห้องบนแผนผัง
          </button>` : ''}
        ${mr?.google_maps_url ? `
          <a href="${escapeHTML(mr.google_maps_url)}" target="_blank" rel="noopener noreferrer" class="py-2.5 px-4 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-800 text-xs font-bold transition inline-flex items-center gap-1.5">
            <i class="fa-solid fa-diamond-turn-right"></i>Google Maps
          </a>` : ''}
      </div>
    </div>`;
}

function renderMyRoomView() {
  const box = document.getElementById('myPersonalRoomSection');
  if (!box) return;

  if (!isLoggedIn()) {
    box.innerHTML = `
      <div class="mst-card p-6 bg-zinc-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="space-y-1">
          <p class="text-sm font-extrabold text-zinc-950">เข้าสู่ระบบเพื่อดูห้องประจำชั้นและห้องสอบอัตโนมัติ</p>
          <p class="text-xs text-zinc-500">ล็อกอินด้วย @mst.ac.th หรือ LINE Connect โดยไม่ต้องพิมพ์รหัสค้นหาเอง</p>
        </div>
        <button type="button" data-nav="auth" class="px-5 py-2.5 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs font-bold shrink-0 transition">
          เข้าสู่ระบบ
        </button>
      </div>`;
    return;
  }

  const v = state.viewer || {};
  const hr = state.myHomeroom;
  const homeroomHtml = hr
    ? `
      <div class="mst-card p-5 border-purple-200 bg-purple-50/30 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p class="text-[10px] font-bold uppercase tracking-wider text-[#4C1D95]">MY HOMEROOM</p>
            <h3 class="text-base font-extrabold text-zinc-950">ห้องประจำชั้น ${escapeHTML(hr.homeroomKey)} · ห้อง ${escapeHTML(hr.room.room_code)}</h3>
            <p class="text-xs text-zinc-600">${escapeHTML(hr.building?.name || '')} ชั้น ${hr.room.floor_no}${hr.room.landmark ? ` (${escapeHTML(hr.room.landmark)})` : ''}</p>
          </div>
          <button type="button" data-jump-room="${escapeHTML(hr.room.id)}" class="px-4 py-2 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs font-bold transition">
            <i class="fa-solid fa-map-pin mr-1"></i>เปิดบนแผนผัง
          </button>
        </div>
      </div>`
    : `
      <div class="mst-card p-4 text-xs text-zinc-500 flex items-center justify-between gap-2">
        <span><strong>${escapeHTML(v.fullName || '')}</strong> (${escapeHTML(v.homeroomKey || v.level || '-')}) · ยังไม่ได้ผูกเลขห้องประจำชั้นนี้ไว้บนแผนผัง</span>
      </div>`;

  const assignHtml =
    state.myAssignments.length > 0
      ? `<div class="space-y-3"><h3 class="text-xs font-extrabold uppercase tracking-wider text-zinc-500">ห้องสอบ / ประกาศห้องของฉัน</h3>${state.myAssignments.map(renderAssignmentCardHtml).join('')}</div>`
      : '';

  box.innerHTML = homeroomHtml + assignHtml;
}

async function handlePublicLookupSubmit(ev) {
  ev.preventDefault();
  const code = (document.getElementById('inputPublicLookupCode')?.value || '').trim();
  const sessionId = document.getElementById('selectLookupSession')?.value || '';
  const box = document.getElementById('publicLookupResultsBox');
  const btn = document.getElementById('btnPublicLookupSubmit');
  if (!code || !box) return;

  btn.disabled = true;
  btn.textContent = '...';
  box.innerHTML = '<p class="text-xs text-zinc-400 py-4 text-center"><i class="fa-solid fa-circle-notch fa-spin mr-1.5 text-[#4C1D95]"></i>กำลังค้นหา...</p>';

  try {
    const res = await callApi({ action: 'publicLookupAssignment', lookupCode: code, sessionId });
    if (res.status !== 'success') {
      box.innerHTML = `<p class="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl p-3">${escapeHTML(res.message || 'ค้นหาไม่สำเร็จ')}</p>`;
      return;
    }
    const items = res.results || [];
    if (items.length === 0) {
      box.innerHTML = `<p class="text-xs font-semibold text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-xl p-4 text-center">${escapeHTML(res.message || 'ไม่พบข้อมูลห้องสำหรับรหัสนี้')}</p>`;
      return;
    }
    box.innerHTML = items.map(renderAssignmentCardHtml).join('');
  } finally {
    btn.disabled = false;
    btn.textContent = 'ค้นหา';
  }
}

// =========================================================================
// EVENTS & BOOTSTRAP
// =========================================================================
document.addEventListener('click', (e) => {
  const navBtn = e.target.closest('[data-nav]');
  if (navBtn) {
    switchView(navBtn.dataset.nav);
    return;
  }

  const bldBtn = e.target.closest('[data-select-building]');
  if (bldBtn) {
    selectBuilding(bldBtn.dataset.selectBuilding, 1, false);
    return;
  }

  const flBtn = e.target.closest('[data-select-floor]');
  if (flBtn) {
    state.selectedFloorNo = Number(flBtn.dataset.selectFloor) || 1;
    renderSelectedBuildingAndFloor();
    return;
  }

  const pickRm = e.target.closest('[data-pick-room]');
  if (pickRm) {
    state.selectedRoomId = pickRm.dataset.pickRoom;
    renderSelectedBuildingAndFloor();
    document.getElementById('selectedRoomCard')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }

  const jumpBld = e.target.closest('[data-jump-building]');
  if (jumpBld) {
    switchView('explore');
    selectBuilding(jumpBld.dataset.jumpBuilding, 1, false);
    document.getElementById('campusMapStage')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  const jumpRm = e.target.closest('[data-jump-room]');
  if (jumpRm) {
    switchView('explore');
    focusRoomById(jumpRm.dataset.jumpRoom, true);
    return;
  }

  const catBtn = e.target.closest('[data-room-cat]');
  if (catBtn) {
    state.filterCategory = catBtn.dataset.roomCat;
    document.querySelectorAll('.room-cat-pill').forEach((p) => {
      const act = p.dataset.roomCat === state.filterCategory;
      p.className = `room-cat-pill px-3.5 py-1.5 rounded-full border text-xs font-semibold shrink-0 transition ${
        act ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400'
      }`;
    });
    renderSearchResults();
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  printSecurityConsoleWarning();
  initCustomDropdownEngine();

  document.getElementById('roomSearchInput')?.addEventListener('input', (ev) => {
    state.searchQuery = ev.target.value || '';
    renderSearchResults();
  });

  const resetSearch = () => {
    state.searchQuery = '';
    state.filterCategory = 'ALL';
    const inp = document.getElementById('roomSearchInput');
    if (inp) inp.value = '';
    document.querySelectorAll('.room-cat-pill').forEach((p) => {
      const act = p.dataset.roomCat === 'ALL';
      p.className = `room-cat-pill px-3.5 py-1.5 rounded-full border text-xs font-semibold shrink-0 transition ${
        act ? 'border-zinc-950 bg-zinc-950 text-white' : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400'
      }`;
    });
    renderSearchResults();
  };
  document.getElementById('btnClearRoomSearch')?.addEventListener('click', resetSearch);
  document.getElementById('btnResetSearchFilter')?.addEventListener('click', resetSearch);

  document.getElementById('btnCloseSelectedRoom')?.addEventListener('click', () => {
    state.selectedRoomId = '';
    renderSelectedBuildingAndFloor();
  });

  document.getElementById('btnCopyRoomLink')?.addEventListener('click', () => {
    const rm = state.rooms.find((r) => r.id === state.selectedRoomId);
    if (!rm) return;
    const url = `${window.location.origin}/?room=${encodeURIComponent(rm.room_code)}`;
    navigator.clipboard?.writeText(url);
    showToast(`คัดลอกลิงก์ห้อง ${rm.room_code} แล้ว`, 'success');
  });

  document.getElementById('publicLookupForm')?.addEventListener('submit', handlePublicLookupSubmit);

  document.getElementById('btn3DZoomIn')?.addEventListener('click', () => campus3D?.zoomBy(1.22));
  document.getElementById('btn3DZoomOut')?.addEventListener('click', () => campus3D?.zoomBy(0.82));
  document.getElementById('btn3DRotLeft')?.addEventListener('click', () => campus3D?.rotateBy(-0.45));
  document.getElementById('btn3DRotRight')?.addEventListener('click', () => campus3D?.rotateBy(0.45));
  document.getElementById('btn3DReset')?.addEventListener('click', () => campus3D?.resetView());
  document.getElementById('btn3DToggleDim')?.addEventListener('click', (ev) => {
    const isNow2D = campus3D?.toggle2D3D();
    ev.currentTarget.textContent = isNow2D ? '2D' : '3D';
  });

  await loadPublicMap(false);

  // รองรับ Deep Link (?room=231, ?class=ม.4/1, ?building=B2, ?lookup=12345)
  const params = new URLSearchParams(window.location.search);
  const roomParam = (params.get('room') || '').trim().toUpperCase();
  const classParam = (params.get('class') || '').trim();
  const bldParam = (params.get('building') || '').trim().toUpperCase();
  const lookupParam = (params.get('lookup') || '').trim();

  if (roomParam) {
    const hit = state.rooms.find((r) => String(r.room_code).toUpperCase() === roomParam);
    if (hit) focusRoomById(hit.id, true);
  } else if (classParam) {
    const norm = classParam.replace(/\s+/g, '').replace(/^[mM]\./, 'ม.');
    const hit = state.rooms.find((r) => String(r.homeroom_class || '').replace(/\s+/g, '') === norm);
    if (hit) focusRoomById(hit.id, true);
  } else if (bldParam) {
    const hit = state.buildings.find((b) => String(b.code).toUpperCase() === bldParam || b.id === bldParam);
    if (hit) selectBuilding(hit.id, 1, false);
  } else if (lookupParam) {
    switchView('my-room');
    const inp = document.getElementById('inputPublicLookupCode');
    if (inp) inp.value = lookupParam;
    document.getElementById('publicLookupForm')?.requestSubmit();
  }
});