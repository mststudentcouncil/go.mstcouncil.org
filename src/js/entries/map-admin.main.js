import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';
import { Campus3DViewer } from '../ui/campus-3d.ui.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  initWebViewGuard,
  showConfirmDialog
} from '../utils/ui-helpers.js';

const MAP_API = ENV_CONFIG.ENDPOINTS.MAP || '/api/gateway?service=map';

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
  WALKWAY: 'Cover way / ทางเชื่อม',
  SHRINE: 'ลานพระ / ศาลพระภูมิ',
  PLAZA: 'ลานกิจกรรม',
  GATE: 'ประตูทางเข้า–ออก'
});

const state = {
  admin: null,
  settings: {},
  buildings: [],
  rooms: [],
  sessions: [],
  staffRoles: [],
  activeTab: 'buildings',
  rmBuildingId: '',
  rmFloorNo: 1,
  editingRoomId: '',
  selectedSessionId: '',
  sessionAssignments: []
};

let admin3D = null;

// =========================================================================
// UTILITIES
// =========================================================================
function showAdminToast(message, type = 'info') {
  const box = document.getElementById('adminToast');
  const icon = document.getElementById('adminToastIcon');
  const text = document.getElementById('adminToastText');
  if (!box || !text) return;

  const palette = {
    success: { cls: 'bg-zinc-950 border-zinc-800 text-white', icon: 'fa-circle-check text-emerald-400' },
    error: { cls: 'bg-red-50 border-red-200 text-red-900', icon: 'fa-triangle-exclamation text-red-600' },
    info: { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info text-[#4C1D95]' }
  }[type] || { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info' };

  box.className = `fixed top-5 right-5 z-[80] max-w-sm px-4 py-3 rounded-2xl shadow-lg border text-xs font-semibold flex items-center gap-2.5 ${palette.cls}`;
  icon.className = `fa-solid ${palette.icon}`;
  text.textContent = message;
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.add('hidden'), 3400);
}

async function api(payload) {
  const token = AdminSSO.getToken();
  if (!token) {
    showLoginScreen();
    throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
  }
  const { data } = await ApiClient.postGateway(MAP_API, payload, { idToken: token });
  if (data?.isSessionExpired) {
    AdminSSO.clearSession();
    showLoginScreen();
  }
  return data;
}

function compressImageToBase64(file, maxWidth = 1800, quality = 0.86) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('อ่านไฟล์ภาพไม่สำเร็จ'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('ไฟล์ที่เลือกไม่ใช่รูปภาพที่ถูกต้อง'));
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({ base64: dataUrl.split(',')[1] || '', mimeType: 'image/jpeg' });
      };
      img.src = String(ev.target?.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function syncSelectUI(selectEl) {
  if (!selectEl) return;
  selectEl.dispatchEvent(new Event('change', { bubbles: true }));
}

// =========================================================================
// AUTH & NAVIGATION
// =========================================================================
function showLoginScreen() {
  document.getElementById('adminLoginScreen')?.classList.remove('hidden');
  document.getElementById('adminApp')?.classList.add('hidden');
  mountAdminGoogleButton();
}

function showAdminApp() {
  document.getElementById('adminLoginScreen')?.classList.add('hidden');
  document.getElementById('adminApp')?.classList.remove('hidden');
}

function mountAdminGoogleButton() {
  const container = document.getElementById('adminGoogleBtn');
  if (!container) return;
  const gis = window.google?.accounts?.id;
  if (!gis) {
    setTimeout(mountAdminGoogleButton, 350);
    return;
  }
  gis.initialize({
    client_id: ENV_CONFIG.GOOGLE_CLIENT_ID,
    hosted_domain: ENV_CONFIG.ALLOWED_EMAIL_DOMAIN,
    auto_select: false,
    callback: async (response) => {
      try {
        AdminSSO.saveToken(response?.credential);
        await loadDashboard();
      } catch (err) {
        showAdminToast(err?.message || 'เข้าสู่ระบบไม่สำเร็จ', 'error');
      }
    }
  });
  container.innerHTML = '';
  gis.renderButton(container, { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', width: 280 });
}

function switchAdminTab(tabName) {
  state.activeTab = tabName;
  ['buildings', 'rooms', 'sessions', 'settings'].forEach((t) => {
    document.getElementById(`tab-${t}`)?.classList.toggle('hidden', t !== tabName);
  });
  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.adminTab === tabName);
  });
  if (tabName === 'rooms') renderRoomTab();
  if (tabName === 'sessions') renderSessionsTab();
}

// =========================================================================
// DASHBOARD LOAD
// =========================================================================
async function loadDashboard() {
  try {
    const res = await api({ action: 'adminGetDashboard' });
    if (res.status !== 'success') {
      showAdminToast(res.message || 'ไม่มีสิทธิ์เข้าถึงระบบนี้', 'error');
      showLoginScreen();
      return;
    }

    state.admin = res.admin;
    state.settings = res.settings || {};
    state.buildings = res.buildings || [];
    state.rooms = res.rooms || [];
    state.sessions = res.sessions || [];
    state.staffRoles = res.staffRoles || [];

    showAdminApp();
    safeSetText(document.getElementById('adminRoleBadge'), state.admin?.role || 'MAP_EDITOR');
    document.getElementById('staffRbacCard')?.classList.toggle('hidden', state.admin?.role !== 'SUPER_ADMIN');

    renderKpis();
    renderSettingsTab();
    renderBuildingsTab();
    if (!state.rmBuildingId && state.buildings.length > 0) {
      state.rmBuildingId = state.buildings[0].id;
      state.rmFloorNo = 1;
    }
    renderRoomTab();
    renderSessionsTab();
  } catch (err) {
    showAdminToast(err?.message || 'โหลดข้อมูลไม่สำเร็จ', 'error');
  }
}

function renderKpis() {
  const usableRooms = state.rooms.filter((r) => !['STAIR', 'RESTROOM'].includes(r.category)).length;
  const totalAssignments = state.sessions.reduce((sum, s) => sum + (Number(s.assignment_count) || 0), 0);
  safeSetText(document.getElementById('kpiBuildings'), String(state.buildings.length));
  safeSetText(document.getElementById('kpiRooms'), String(usableRooms));
  safeSetText(document.getElementById('kpiSessions'), String(state.sessions.length));
  safeSetText(document.getElementById('kpiAssignments'), totalAssignments.toLocaleString());
}

// =========================================================================
// TAB 1: BUILDINGS & INTERACTIVE PIN EDITOR
// =========================================================================
function initAdmin3DEditor() {
  const canvas = document.getElementById('admin3DCanvas');
  if (!canvas || admin3D) return;
  admin3D = new Campus3DViewer(canvas, {
    editMode: true,
    onGroundClick: (pos) => {
      document.getElementById('bldPinX').value = pos.x.toFixed(1);
      document.getElementById('bldPinY').value = pos.y.toFixed(1);
      updateDraftPinVisual();
    }
  });
}

function updateDraftPinVisual() {
  const x = Math.min(100, Math.max(0, Number(document.getElementById('bldPinX')?.value || 50)));
  const y = Math.min(100, Math.max(0, Number(document.getElementById('bldPinY')?.value || 50)));
  safeSetText(document.getElementById('pinCoordBadge'), `X: ${x.toFixed(1)}% · Y: ${y.toFixed(1)}%`);

  initAdmin3DEditor();
  const editingId = document.getElementById('bldId')?.value.trim() || '';
  const draft = {
    id: editingId || '__DRAFT__',
    code: (document.getElementById('bldCode')?.value || 'NEW').trim().toUpperCase(),
    short_name: (document.getElementById('bldShortName')?.value || document.getElementById('bldCode')?.value || 'ตำแหน่งที่เลือก').trim(),
    object_type: document.getElementById('bldObjectType')?.value || 'BUILDING',
    floor_count: Number(document.getElementById('bldFloors')?.value) || 1,
    width_pct: Number(document.getElementById('bldWidth')?.value) || 10,
    depth_pct: Number(document.getElementById('bldDepth')?.value) || 5,
    rotation_deg: Number(document.getElementById('bldRot')?.value) || 0,
    pin_x: x,
    pin_y: y,
    pin_color: document.getElementById('bldPinColor')?.value || '#4C1D95'
  };

  admin3D?.setData(state.buildings, {
    selectedId: editingId || '__DRAFT__',
    draftItem: draft
  });
}

function renderBuildingsTab() {
  updateDraftPinVisual();

  const list = document.getElementById('adminBuildingsList');
  if (!list) return;
  if (state.buildings.length === 0) {
    list.innerHTML = '<p class="text-xs text-zinc-400 py-6 text-center">ยังไม่มีข้อมูลอาคาร กรอกฟอร์มด้านขวาเพื่อเพิ่มอาคารแรก</p>';
    return;
  }

  list.innerHTML = state.buildings
    .map((b) => {
      const isNoFloor = NO_FLOOR_TYPES.has(b.object_type);
      const rmCount = state.rooms.filter((r) => r.building_id === b.id && !['STAIR', 'RESTROOM'].includes(r.category)).length;
      const metaLine = isNoFloor
        ? `${b.object_type === 'WALKWAY' && b.floor_count >= 2 ? 'ทางเชื่อมลอยชั้น 2' : OBJECT_TYPE_LABELS[b.object_type] || 'พื้นที่ส่วนกลาง'} · (${b.pin_x}%, ${b.pin_y}%)`
        : `${b.floor_count} ชั้น · ${rmCount} ห้อง · ${b.corridor_style === 'DOUBLE' ? 'โถงกลาง 2 ฝั่ง' : 'ระเบียงเดี่ยว'} · (${b.pin_x}%, ${b.pin_y}%)`;

      return `
        <div class="rounded-2xl border border-zinc-200 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <span class="w-9 h-9 rounded-xl text-white font-code text-xs font-extrabold flex items-center justify-center shrink-0" style="background-color:${escapeHTML(b.pin_color || '#4C1D95')};">
              ${escapeHTML(b.code)}
            </span>
            <div class="min-w-0">
              <p class="text-xs font-extrabold text-zinc-950 truncate">${escapeHTML(b.name)}</p>
              <p class="text-[11px] text-zinc-500">${metaLine}</p>
            </div>
          </div>
          <div class="flex items-center gap-1.5">
            ${!isNoFloor || rmCount > 0 ? `<button type="button" data-open-bld-rooms="${escapeHTML(b.id)}" class="px-3 py-1.5 rounded-full bg-purple-50 text-[#4C1D95] text-[11px] font-bold hover:bg-[#4C1D95] hover:text-white transition">จัดผังชั้น</button>` : ''}
            <button type="button" data-edit-bld="${escapeHTML(b.id)}" class="w-8 h-8 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-600 text-xs flex items-center justify-center"><i class="fa-solid fa-pen"></i></button>
            <button type="button" data-del-bld="${escapeHTML(b.id)}" class="w-8 h-8 rounded-full border border-red-200 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white text-xs flex items-center justify-center"><i class="fa-solid fa-trash"></i></button>
          </div>
        </div>`;
    })
    .join('');
}

function resetBuildingForm() {
  document.getElementById('buildingForm')?.reset();
  document.getElementById('bldId').value = '';
  document.getElementById('bldPhotoUrl').value = '';
  document.getElementById('bldPinX').value = '50';
  document.getElementById('bldPinY').value = '50';
  document.getElementById('bldPinColor').value = '#4C1D95';
  document.getElementById('bldObjectType').value = 'BUILDING';
  document.getElementById('bldFloors').value = '4';
  document.getElementById('bldWidth').value = '12';
  document.getElementById('bldDepth').value = '5';
  document.getElementById('bldRot').value = '0';
  document.getElementById('bldSortOrder').value = String((state.buildings.length + 1) * 10);
  document.getElementById('bldPhotoPreviewWrap')?.classList.add('hidden');
  document.getElementById('btnCancelEditBld')?.classList.add('hidden');
  safeSetText(document.getElementById('bldFormTitle'), 'เพิ่มอาคารใหม่');
  syncBuildingFloorFieldsUI();
  syncSelectUI(document.getElementById('bldObjectType'));
  syncSelectUI(document.getElementById('bldCorridorStyle'));
  renderBuildingsTab();
}

function syncBuildingFloorFieldsUI() {
  const type = document.getElementById('bldObjectType')?.value || 'BUILDING';
  const row = document.getElementById('bldFloorSettingsRow');
  const floorsWrap = document.getElementById('bldFloorsWrap');
  const floorsLabel = document.getElementById('bldFloorsLabel');
  const corridorWrap = document.getElementById('bldCorridorWrap');
  if (!row) return;

  if (type === 'WALKWAY') {
    row.classList.remove('hidden');
    floorsWrap?.classList.remove('hidden');
    corridorWrap?.classList.add('hidden');
    safeSetText(floorsLabel, 'ระดับทางเชื่อม (1 = ชั้นล่าง, 2 = ลอยชั้น 2)');
  } else if (NO_FLOOR_TYPES.has(type)) {
    row.classList.add('hidden');
    const flInput = document.getElementById('bldFloors');
    if (flInput) flInput.value = '1';
  } else {
    row.classList.remove('hidden');
    floorsWrap?.classList.remove('hidden');
    corridorWrap?.classList.remove('hidden');
    safeSetText(floorsLabel, 'จำนวนชั้น');
  }
}

function startEditBuilding(bldId) {
  const b = state.buildings.find((item) => item.id === bldId);
  if (!b) return;
  document.getElementById('bldId').value = b.id;
  document.getElementById('bldCode').value = b.code;
  document.getElementById('bldShortName').value = b.short_name || b.name;
  document.getElementById('bldName').value = b.name;
  document.getElementById('bldObjectType').value = b.object_type || 'BUILDING';
  document.getElementById('bldFloors').value = String(b.floor_count || 1);
  document.getElementById('bldCorridorStyle').value = b.corridor_style || 'SINGLE';
  document.getElementById('bldWidth').value = String(b.width_pct ?? 10);
  document.getElementById('bldDepth').value = String(b.depth_pct ?? 5);
  document.getElementById('bldRot').value = String(b.rotation_deg ?? 0);
  document.getElementById('bldPinX').value = String(b.pin_x ?? 50);
  document.getElementById('bldPinY').value = String(b.pin_y ?? 50);
  syncBuildingFloorFieldsUI();
  syncSelectUI(document.getElementById('bldObjectType'));
  admin3D?.focusBuilding(b.id, 0);
  document.getElementById('bldPinColor').value = b.pin_color || '#4C1D95';
  document.getElementById('bldGoogleMaps').value = b.google_maps_url || '';
  document.getElementById('bldDesc').value = b.description || '';
  document.getElementById('bldPhotoUrl').value = b.photo_url || '';
  document.getElementById('bldSortOrder').value = String(b.sort_order ?? 10);

  const prevWrap = document.getElementById('bldPhotoPreviewWrap');
  const prevImg = document.getElementById('bldPhotoPreview');
  if (b.photo_url && prevImg) {
    prevImg.src = b.photo_url;
    prevWrap?.classList.remove('hidden');
  } else {
    prevWrap?.classList.add('hidden');
  }

  safeSetText(document.getElementById('bldFormTitle'), `แก้ไขอาคาร ${b.code}`);
  document.getElementById('btnCancelEditBld')?.classList.remove('hidden');
  syncSelectUI(document.getElementById('bldCorridorStyle'));
  renderBuildingsTab();
}

async function handleSaveBuilding(ev) {
  ev.preventDefault();
  const btn = document.getElementById('btnSaveBuilding');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';

  try {
    let photoUrl = document.getElementById('bldPhotoUrl').value.trim();
    const photoFile = document.getElementById('bldPhotoFile')?.files?.[0];
    if (photoFile) {
      const comp = await compressImageToBase64(photoFile, 1280, 0.85);
      const up = await api({ action: 'adminUploadMapImage', imageBase64: comp.base64, mimeType: comp.mimeType, prefix: 'Building' });
      if (up.status !== 'success') throw new Error(up.message || 'อัปโหลดรูปอาคารไม่สำเร็จ');
      photoUrl = up.rawUrl || up.url;
    }

    const res = await api({
      action: 'adminSaveBuilding',
      building: {
        id: document.getElementById('bldId').value.trim() || undefined,
        code: document.getElementById('bldCode').value.trim(),
        short_name: document.getElementById('bldShortName').value.trim(),
        name: document.getElementById('bldName').value.trim(),
        object_type: document.getElementById('bldObjectType').value || 'BUILDING',
        floor_count: Number(document.getElementById('bldFloors').value) || 1,
        corridor_style: document.getElementById('bldCorridorStyle').value,
        width_pct: Number(document.getElementById('bldWidth').value) || 10,
        depth_pct: Number(document.getElementById('bldDepth').value) || 5,
        rotation_deg: Number(document.getElementById('bldRot').value) || 0,
        pin_x: Number(document.getElementById('bldPinX').value) || 50,
        pin_y: Number(document.getElementById('bldPinY').value) || 50,
        pin_color: document.getElementById('bldPinColor').value,
        google_maps_url: document.getElementById('bldGoogleMaps').value.trim(),
        description: document.getElementById('bldDesc').value.trim(),
        photo_url: photoUrl,
        sort_order: Number(document.getElementById('bldSortOrder').value) || 0
      }
    });

    if (res.status !== 'success') {
      showAdminToast(res.message || 'บันทึกอาคารไม่สำเร็จ', 'error');
      return;
    }
    showAdminToast(res.message, 'success');
    await loadDashboard();
    resetBuildingForm();
  } catch (err) {
    showAdminToast(err?.message || 'เกิดข้อผิดพลาด', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'บันทึกข้อมูลอาคาร';
  }
}

// =========================================================================
// TAB 2: SCHEMATIC FLOOR PLAN & ROOM MANAGER
// =========================================================================
function renderRoomTab() {
  const bSel = document.getElementById('rmSelectBuilding');
  const fSel = document.getElementById('rmSelectFloor');
  if (!bSel || !fSel) return;

  if (state.buildings.length === 0) {
    bSel.innerHTML = '<option value="">ยังไม่มีอาคาร</option>';
    fSel.innerHTML = '<option value="1">ชั้น 1</option>';
    document.getElementById('adminFloorBlueprint').innerHTML =
      '<div class="py-8 text-center text-xs text-zinc-400">กรุณาเพิ่มอาคารในแท็บ "แผนผังรวม & อาคาร" ก่อน</div>';
    document.getElementById('adminFloorRoomsList').innerHTML = '';
    return;
  }

  const floorBuildings = state.buildings.filter(
    (b) => !NO_FLOOR_TYPES.has(b.object_type) || state.rooms.some((r) => r.building_id === b.id)
  );
  const selectableBuildings = floorBuildings.length > 0 ? floorBuildings : state.buildings;

  if (!state.rmBuildingId || !selectableBuildings.some((b) => b.id === state.rmBuildingId)) {
    state.rmBuildingId = selectableBuildings[0].id;
    state.rmFloorNo = 1;
  }

  bSel.innerHTML = selectableBuildings
    .map((b) => `<option value="${escapeHTML(b.id)}" ${b.id === state.rmBuildingId ? 'selected' : ''}>${escapeHTML(b.code)} · ${escapeHTML(b.name)}</option>`)
    .join('');

  const curBld = state.buildings.find((b) => b.id === state.rmBuildingId);
  const maxFl = curBld?.floor_count || 1;
  if (state.rmFloorNo > maxFl) state.rmFloorNo = 1;

  const floorOpts = [];
  for (let i = 1; i <= maxFl; i++) {
    floorOpts.push(`<option value="${i}" ${i === state.rmFloorNo ? 'selected' : ''}>ชั้น ${i}</option>`);
  }
  fSel.innerHTML = floorOpts.join('');

  const floorRooms = state.rooms
    .filter((r) => r.building_id === state.rmBuildingId && r.floor_no === state.rmFloorNo)
    .sort((a, b) => (a.sort_order - b.sort_order) || a.room_code.localeCompare(b.room_code, 'th'));

  safeSetText(
    document.getElementById('adminFloorPreviewTitle'),
    `พรีวิวผัง ${curBld.name} · ชั้น ${state.rmFloorNo} (${curBld.corridor_style === 'DOUBLE' ? 'โถงกลาง 2 ฝั่ง' : 'ระเบียงเดี่ยว'})`
  );

  // Blueprint Preview
  const bp = document.getElementById('adminFloorBlueprint');
  if (floorRooms.length === 0) {
    bp.innerHTML = `<div class="py-8 text-center text-xs text-zinc-400">ยังไม่มีห้องบนชั้น ${state.rmFloorNo} — เพิ่มห้องจากฟอร์มด้านซ้ายล่าง หรือกด + บันได / นำเข้า Excel ได้เลย</div>`;
  } else {
    const top = floorRooms.filter((r) => r.floor_row !== 'BOTTOM');
    const bottom = floorRooms.filter((r) => r.floor_row === 'BOTTOM');
    const isDouble = curBld.corridor_style === 'DOUBLE' || bottom.length > 0;
    const renderTile = (r) => {
      const cat = CATEGORY_META[r.category] || CATEGORY_META.CLASSROOM;
      const isSel = r.id === state.editingRoomId;
      const spanCls = `span-${Math.min(3, Math.max(1, Number(r.col_span) || 1))}`;
      if (r.category === 'STAIR' || r.category === 'RESTROOM') {
        return `
          <button type="button" data-admin-pick-room="${escapeHTML(r.id)}" class="room-tile cat-${escapeHTML(r.category)} ${isSel ? 'selected' : ''}">
            <i class="fa-solid ${cat.icon} text-base"></i>
            <span class="text-[11px] font-extrabold">${escapeHTML(r.room_name)}</span>
          </button>`;
      }
      return `
        <button type="button" data-admin-pick-room="${escapeHTML(r.id)}" class="room-tile cat-${escapeHTML(r.category)} ${spanCls} ${isSel ? 'selected' : ''}">
          <div class="flex items-center justify-between gap-1 w-full">
            <span class="font-code text-xs font-extrabold">${escapeHTML(r.room_code)}</span>
            <span class="text-[9px] opacity-60">#${r.sort_order}</span>
          </div>
          <p class="text-[11px] font-bold leading-snug line-clamp-2">${escapeHTML(r.room_name)}</p>
          <span class="text-[10px] font-bold room-tile-muted text-[#4C1D95] truncate">${escapeHTML(r.homeroom_class || cat.label)}</span>
        </button>`;
    };

    const bar = `<div class="floor-corridor-bar"><span>${isDouble ? 'ทางเดินโถงกลาง' : 'ระเบียงทางเดินหน้าห้อง'}</span><span>ชั้น ${state.rmFloorNo}</span></div>`;
    bp.innerHTML = isDouble
      ? `<div class="floor-row-track">${top.map(renderTile).join('') || '<span class="text-xs text-zinc-400 p-4">แถวบนว่าง</span>'}</div>${bar}<div class="floor-row-track">${bottom.map(renderTile).join('') || '<span class="text-xs text-zinc-400 p-4">แถวล่างว่าง</span>'}</div>`
      : `<div class="floor-row-track">${top.map(renderTile).join('')}</div>${bar}`;
  }

  // Reorder Controls
  const reorderWrap = document.getElementById('adminReorderControls');
  const editingRm = floorRooms.find((r) => r.id === state.editingRoomId);
  if (editingRm) {
    reorderWrap?.classList.remove('hidden');
    safeSetText(document.getElementById('reorderRoomLabel'), `เลือกอยู่: ${editingRm.room_code}`);
  } else {
    reorderWrap?.classList.add('hidden');
  }

  // List Table
  const listEl = document.getElementById('adminFloorRoomsList');
  if (floorRooms.length === 0) {
    listEl.innerHTML = '<p class="text-xs text-zinc-400 py-6 text-center">ยังไม่มีรายการห้องบนชั้นนี้</p>';
  } else {
    listEl.innerHTML = floorRooms
      .map((r) => {
        const cat = CATEGORY_META[r.category] || CATEGORY_META.CLASSROOM;
        return `
          <div class="rounded-2xl border ${r.id === state.editingRoomId ? 'border-[#4C1D95] bg-purple-50/30' : 'border-zinc-200'} px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="font-code font-extrabold text-zinc-950">${escapeHTML(r.room_code)}</span>
                <span class="font-bold text-zinc-800 truncate">${escapeHTML(r.room_name)}</span>
                ${r.homeroom_class ? `<span class="px-2 py-0.5 rounded-full bg-purple-100 text-[#4C1D95] text-[10px] font-extrabold">${escapeHTML(r.homeroom_class)}</span>` : ''}
              </div>
              <p class="text-[11px] text-zinc-400">${cat.label} · แถว${r.floor_row === 'BOTTOM' ? 'ล่าง' : 'บน'} · กว้าง ${r.col_span} ช่อง · ลำดับ ${r.sort_order}</p>
            </div>
            <button type="button" data-admin-pick-room="${escapeHTML(r.id)}" class="px-3 py-1 rounded-full border border-zinc-200 hover:border-zinc-950 text-[11px] font-bold shrink-0">แก้ไข</button>
          </div>`;
      })
      .join('');
  }
}

function resetRoomForm() {
  state.editingRoomId = '';
  document.getElementById('roomForm')?.reset();
  document.getElementById('rmId').value = '';
  const floorRooms = state.rooms.filter((r) => r.building_id === state.rmBuildingId && r.floor_no === state.rmFloorNo);
  const maxOrder = floorRooms.reduce((m, r) => Math.max(m, Number(r.sort_order) || 0), 0);
  document.getElementById('rmSortOrder').value = String(maxOrder + 10);
  document.getElementById('btnCancelEditRm')?.classList.add('hidden');
  document.getElementById('btnDeleteRoom')?.classList.add('hidden');
  safeSetText(document.getElementById('rmFormTitle'), 'เพิ่มห้องบนชั้นนี้');
  syncSelectUI(document.getElementById('rmCategory'));
  syncSelectUI(document.getElementById('rmFloorRow'));
  syncSelectUI(document.getElementById('rmColSpan'));
  renderRoomTab();
}

function startEditRoom(roomId) {
  const r = state.rooms.find((item) => item.id === roomId);
  if (!r) return;
  state.editingRoomId = r.id;
  document.getElementById('rmId').value = r.id;
  document.getElementById('rmCode').value = r.room_code;
  document.getElementById('rmCategory').value = r.category || 'CLASSROOM';
  document.getElementById('rmName').value = r.room_name;
  document.getElementById('rmHomeroom').value = r.homeroom_class || '';
  document.getElementById('rmFloorRow').value = r.floor_row || 'TOP';
  document.getElementById('rmColSpan').value = String(r.col_span || 1);
  document.getElementById('rmLandmark').value = r.landmark || '';
  document.getElementById('rmSortOrder').value = String(r.sort_order ?? 10);
  safeSetText(document.getElementById('rmFormTitle'), `แก้ไขห้อง ${r.room_code}`);
  document.getElementById('btnCancelEditRm')?.classList.remove('hidden');
  document.getElementById('btnDeleteRoom')?.classList.remove('hidden');
  syncSelectUI(document.getElementById('rmCategory'));
  syncSelectUI(document.getElementById('rmFloorRow'));
  syncSelectUI(document.getElementById('rmColSpan'));
  renderRoomTab();
}

async function handleSaveRoom(ev) {
  ev.preventDefault();
  if (!state.rmBuildingId) {
    showAdminToast('กรุณาเลือกอาคารก่อน', 'error');
    return;
  }
  const btn = document.getElementById('btnSaveRoom');
  btn.disabled = true;
  try {
    const res = await api({
      action: 'adminSaveRoom',
      room: {
        id: document.getElementById('rmId').value.trim() || undefined,
        building_id: state.rmBuildingId,
        floor_no: state.rmFloorNo,
        room_code: document.getElementById('rmCode').value.trim(),
        category: document.getElementById('rmCategory').value,
        room_name: document.getElementById('rmName').value.trim(),
        homeroom_class: document.getElementById('rmHomeroom').value.trim(),
        floor_row: document.getElementById('rmFloorRow').value,
        col_span: Number(document.getElementById('rmColSpan').value) || 1,
        landmark: document.getElementById('rmLandmark').value.trim(),
        sort_order: Number(document.getElementById('rmSortOrder').value) || 0
      }
    });
    if (res.status !== 'success') {
      showAdminToast(res.message || 'บันทึกห้องไม่สำเร็จ', 'error');
      return;
    }
    showAdminToast(res.message, 'success');
    await loadDashboard();
    resetRoomForm();
  } finally {
    btn.disabled = false;
  }
}

async function quickAddBlock(category, codePrefix, label) {
  if (!state.rmBuildingId) return;
  const floorRooms = state.rooms.filter((r) => r.building_id === state.rmBuildingId && r.floor_no === state.rmFloorNo);
  const count = floorRooms.filter((r) => r.category === category).length + 1;
  const maxOrder = floorRooms.reduce((m, r) => Math.max(m, Number(r.sort_order) || 0), 0);
  const res = await api({
    action: 'adminSaveRoom',
    room: {
      building_id: state.rmBuildingId,
      floor_no: state.rmFloorNo,
      room_code: `${codePrefix}${state.rmFloorNo}-${count}`,
      room_name: label,
      category,
      floor_row: 'TOP',
      col_span: 1,
      sort_order: maxOrder + 10
    }
  });
  if (res.status === 'success') {
    showAdminToast(`เพิ่ม${label}บนชั้น ${state.rmFloorNo} แล้ว`, 'success');
    await loadDashboard();
  } else {
    showAdminToast(res.message || 'เพิ่มไม่สำเร็จ', 'error');
  }
}

async function moveSelectedRoom(direction) {
  const target = state.rooms.find((r) => r.id === state.editingRoomId);
  if (!target) return;
  const rowRooms = state.rooms
    .filter((r) => r.building_id === target.building_id && r.floor_no === target.floor_no && r.floor_row === target.floor_row)
    .sort((a, b) => (a.sort_order - b.sort_order) || a.room_code.localeCompare(b.room_code, 'th'));
  const idx = rowRooms.findIndex((r) => r.id === target.id);
  const swapIdx = idx + direction;
  if (idx < 0 || swapIdx < 0 || swapIdx >= rowRooms.length) return;

  const copy = [...rowRooms];
  [copy[idx], copy[swapIdx]] = [copy[swapIdx], copy[idx]];
  const items = copy.map((r, i) => ({ id: r.id, sort_order: (i + 1) * 10 }));

  const res = await api({ action: 'adminSwapRoomOrder', items });
  if (res.status === 'success') {
    await loadDashboard();
    startEditRoom(target.id);
  }
}

// Excel Import & Template for Rooms
function downloadRoomTemplate() {
  if (!window.XLSX) return showAdminToast('กำลังโหลดตัวสร้าง Excel กรุณาลองใหม่', 'error');
  const sampleBldCode = state.buildings[0]?.code || 'B2';
  const sample = [
    {
      building_code: sampleBldCode,
      floor_no: 2,
      room_code: '221',
      room_name: 'ห้องเรียน 221',
      category: 'CLASSROOM',
      homeroom_class: 'ม.4/1',
      floor_row: 'TOP',
      col_span: 1,
      landmark: 'ติดบันไดซ้าย',
      sort_order: 10
    },
    {
      building_code: sampleBldCode,
      floor_no: 2,
      room_code: 'STAIR2-1',
      room_name: 'บันไดกลาง',
      category: 'STAIR',
      homeroom_class: '',
      floor_row: 'TOP',
      col_span: 1,
      landmark: '',
      sort_order: 20
    },
    {
      building_code: sampleBldCode,
      floor_no: 2,
      room_code: '222',
      room_name: 'ห้องเรียน 222',
      category: 'CLASSROOM',
      homeroom_class: 'ม.4/2',
      floor_row: 'TOP',
      col_span: 1,
      landmark: 'ถัดจากบันไดกลาง',
      sort_order: 30
    }
  ];
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(sample), 'Rooms');
  window.XLSX.writeFile(wb, 'MSTSC_Rooms_Template.xlsx');
}

async function handleRoomExcelImport(file) {
  if (!file || !window.XLSX) return;
  try {
    const buf = await file.arrayBuffer();
    const wb = window.XLSX.read(buf, { type: 'array' });
    const rawRows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    if (rawRows.length === 0) return showAdminToast('ไม่พบข้อมูลในไฟล์ Excel', 'error');

    const rows = rawRows.map((r, i) => ({
      building_code: r.building_code || r['รหัสอาคาร'] || '',
      floor_no: r.floor_no || r['ชั้น'] || 1,
      room_code: r.room_code || r['รหัสห้อง'] || r['เลขห้อง'] || '',
      room_name: r.room_name || r['ชื่อห้อง'] || '',
      category: r.category || r['หมวดหมู่'] || 'CLASSROOM',
      homeroom_class: r.homeroom_class || r['ห้องประจำชั้น'] || '',
      floor_row: r.floor_row || r['แถว'] || 'TOP',
      col_span: r.col_span || r['ความกว้าง'] || 1,
      landmark: r.landmark || r['จุดสังเกต'] || '',
      sort_order: r.sort_order || r['ลำดับ'] || (i + 1) * 10
    }));

    showAdminToast(`กำลังนำเข้า ${rows.length} ห้อง...`, 'info');
    const res = await api({ action: 'adminBulkImportRooms', rows });
    if (res.status !== 'success') {
      showAdminToast(res.message || 'นำเข้าห้องไม่สำเร็จ', 'error');
      return;
    }
    showAdminToast(res.message, 'success');
    await loadDashboard();
  } catch (err) {
    showAdminToast(err?.message || 'อ่านไฟล์ Excel ไม่สำเร็จ', 'error');
  }
}

// =========================================================================
// TAB 3: EXAM / HOMEROOM SESSIONS & ASSIGNMENTS
// =========================================================================
function renderSessionsTab() {
  const list = document.getElementById('adminSessionsList');
  if (!list) return;

  if (state.sessions.length === 0) {
    list.innerHTML = '<p class="text-xs text-zinc-400 py-6 text-center">ยังไม่มีรอบประกาศห้องเรียนหรือห้องสอบ</p>';
    document.getElementById('sessionAssignWorkspace')?.classList.add('hidden');
    return;
  }

  list.innerHTML = state.sessions
    .map((s) => `
      <div class="rounded-2xl border ${s.id === state.selectedSessionId ? 'border-[#4C1D95] bg-purple-50/30' : 'border-zinc-200'} p-3.5 space-y-2 text-xs">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-full ${s.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-500'} text-[10px] font-bold">${s.is_active ? 'เปิดใช้งาน' : 'ปิดอยู่'}</span>
              <span class="px-2 py-0.5 rounded-full bg-purple-50 text-[#4C1D95] text-[10px] font-bold">${s.session_type === 'HOMEROOM' ? 'ประกาศห้องเรียน' : 'ห้องสอบ'}</span>
              ${s.allow_public_lookup ? '<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 text-[10px] font-bold">ค้นหาสาธารณะได้</span>' : ''}
            </div>
            <p class="font-extrabold text-zinc-950 mt-1">${escapeHTML(s.title)}</p>
            <p class="text-[11px] text-zinc-500">จัดห้องแล้ว ${(s.assignment_count || 0).toLocaleString()} คน</p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-select-session="${escapeHTML(s.id)}" class="px-2.5 py-1 rounded-full bg-zinc-950 text-white text-[10px] font-bold">จัดการรายชื่อ</button>
            <button type="button" data-edit-session="${escapeHTML(s.id)}" class="w-7 h-7 rounded-full border border-zinc-200 text-zinc-600 text-[11px] flex items-center justify-center"><i class="fa-solid fa-pen"></i></button>
            <button type="button" data-del-session="${escapeHTML(s.id)}" class="w-7 h-7 rounded-full border border-red-200 bg-red-50 text-red-600 text-[11px] flex items-center justify-center"><i class="fa-solid fa-trash"></i></button>
          </div>
        </div>
      </div>`)
    .join('');

  if (state.selectedSessionId) {
    const cur = state.sessions.find((s) => s.id === state.selectedSessionId);
    if (cur) {
      safeSetText(document.getElementById('selectedSessionHeading'), `รายชื่อจัดห้อง: ${cur.title}`);
      document.getElementById('sessionAssignWorkspace')?.classList.remove('hidden');
      renderAssignmentsTable();
    }
  }
}

async function selectSession(sessionId) {
  state.selectedSessionId = sessionId;
  renderSessionsTab();
  const tb = document.getElementById('adminAssignmentsTable');
  if (tb) tb.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-zinc-400">กำลังโหลดรายชื่อ...</td></tr>';
  const res = await api({ action: 'adminGetSessionAssignments', sessionId });
  state.sessionAssignments = res.status === 'success' ? res.assignments || [] : [];
  renderAssignmentsTable();
}

function renderAssignmentsTable() {
  const tb = document.getElementById('adminAssignmentsTable');
  if (!tb) return;
  if (state.sessionAssignments.length === 0) {
    tb.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-zinc-400">ยังไม่มีรายชื่อในรอบนี้ กดปุ่ม "เลือกไฟล์ Excel / CSV" เพื่อนำเข้า</td></tr>';
    return;
  }
  tb.innerHTML = state.sessionAssignments
    .map((a) => `
      <tr class="hover:bg-zinc-50">
        <td class="p-3 font-code font-bold text-zinc-900">${escapeHTML(a.lookup_code)}</td>
        <td class="p-3 text-zinc-700">${escapeHTML(a.full_name || '-')}</td>
        <td class="p-3 text-zinc-500">${escapeHTML(a.class_label || '-')}</td>
        <td class="p-3 font-code font-extrabold text-[#4C1D95]">${escapeHTML(a.room_code)}</td>
        <td class="p-3 font-bold text-zinc-700">${escapeHTML(a.seat_no || '-')}</td>
      </tr>`)
    .join('');
}

function downloadAssignTemplate() {
  if (!window.XLSX) return showAdminToast('กำลังโหลดตัวสร้าง Excel กรุณาลองใหม่', 'error');
  const sample = [
    { lookup_code: '29903', full_name: 'นายสมชาย ใจดี', class_label: 'ม.4/1', room_code: '221', seat_no: 'A-01', note: 'เข้าห้องก่อนเวลา 15 นาที' },
    { lookup_code: '29904', full_name: 'นางสาวใจดี มีสุข', class_label: 'ม.4/1', room_code: '221', seat_no: 'A-02', note: '' }
  ];
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(sample), 'Assignments');
  window.XLSX.writeFile(wb, 'MSTSC_Exam_Room_Template.xlsx');
}

async function handleAssignExcelImport(file) {
  if (!file || !state.selectedSessionId || !window.XLSX) return;
  try {
    const buf = await file.arrayBuffer();
    const wb = window.XLSX.read(buf, { type: 'array' });
    const rawRows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    if (rawRows.length === 0) return showAdminToast('ไม่พบรายชื่อในไฟล์ Excel', 'error');

    const rows = rawRows.map((r) => ({
      lookup_code: r.lookup_code || r['รหัสนักเรียน'] || r['เลขประจำตัว'] || r['รหัส'] || '',
      full_name: r.full_name || r['ชื่อ-สกุล'] || r['ชื่อ'] || '',
      class_label: r.class_label || r['ชั้น'] || r['ห้องเดิม'] || '',
      room_code: r.room_code || r['ห้องสอบ'] || r['เลขห้อง'] || r['ห้อง'] || '',
      seat_no: r.seat_no || r['เลขที่นั่ง'] || r['ที่นั่ง'] || '',
      note: r.note || r['หมายเหตุ'] || ''
    }));

    const replaceExisting = Boolean(document.getElementById('chkReplaceAssignments')?.checked);
    showAdminToast(`กำลังนำเข้ารายชื่อ ${rows.length} คน...`, 'info');
    const res = await api({
      action: 'adminImportExamAssignments',
      sessionId: state.selectedSessionId,
      rows,
      replaceExisting
    });
    if (res.status !== 'success') {
      showAdminToast(res.message || 'นำเข้าไม่สำเร็จ', 'error');
      return;
    }
    showAdminToast(res.message, 'success');
    await loadDashboard();
    await selectSession(state.selectedSessionId);
  } catch (err) {
    showAdminToast(err?.message || 'อ่านไฟล์ Excel ไม่สำเร็จ', 'error');
  }
}

// =========================================================================
// TAB 4: SETTINGS & STAFF RBAC
// =========================================================================
function renderSettingsTab() {
  const s = state.settings || {};
  document.getElementById('setSchoolName').value = s.school_name || 'โรงเรียนเมืองสุราษฎร์ธานี';
  document.getElementById('setCampusMapsUrl').value = s.campus_google_maps_url || '';
  document.getElementById('setAnnouncement').value = s.announcement || '';
  document.getElementById('setCampusMapUrl').value = s.campus_map_url || '';

  const wrap = document.getElementById('setCampusPreviewWrap');
  const img = document.getElementById('setCampusPreviewImg');
  if (s.campus_map_url && img) {
    img.src = s.campus_map_url;
    wrap?.classList.remove('hidden');
  } else {
    wrap?.classList.add('hidden');
  }

  const list = document.getElementById('staffRolesList');
  if (list && state.admin?.role === 'SUPER_ADMIN') {
    list.innerHTML =
      state.staffRoles.length === 0
        ? '<p class="text-xs text-zinc-400">ยังไม่มีรายชื่อทีมงานเพิ่มเติม (Super Admin หลักเข้าใช้งานได้อัตโนมัติ)</p>'
        : state.staffRoles
            .map((st) => `
              <div class="rounded-xl border border-zinc-200 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div class="min-w-0">
                  <p class="font-bold text-zinc-900 truncate">${escapeHTML(st.email)}</p>
                  <p class="text-[10px] font-bold text-[#4C1D95]">${escapeHTML(st.role)}</p>
                </div>
                <button type="button" data-remove-staff="${escapeHTML(st.email)}" class="text-red-600 hover:underline font-bold shrink-0">ลบ</button>
              </div>`)
            .join('');
  }
}

async function handleSaveSettings(ev) {
  ev.preventDefault();
  const btn = document.getElementById('btnSaveMapSettings');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';
  try {
    let campusMapUrl = document.getElementById('setCampusMapUrl').value.trim();
    const mapFile = document.getElementById('setCampusMapFile')?.files?.[0];
    if (mapFile) {
      const comp = await compressImageToBase64(mapFile, 2000, 0.88);
      const up = await api({ action: 'adminUploadMapImage', imageBase64: comp.base64, mimeType: comp.mimeType, prefix: 'CampusMap' });
      if (up.status !== 'success') throw new Error(up.message || 'อัปโหลดภาพแผนผังไม่สำเร็จ');
      campusMapUrl = up.rawUrl || up.url;
    }

    const res = await api({
      action: 'adminSaveSettings',
      settings: {
        school_name: document.getElementById('setSchoolName').value.trim(),
        campus_google_maps_url: document.getElementById('setCampusMapsUrl').value.trim(),
        announcement: document.getElementById('setAnnouncement').value.trim(),
        campus_map_url: campusMapUrl
      }
    });
    if (res.status !== 'success') return showAdminToast(res.message || 'บันทึกไม่สำเร็จ', 'error');
    showAdminToast(res.message, 'success');
    document.getElementById('setCampusMapFile').value = '';
    await loadDashboard();
  } catch (err) {
    showAdminToast(err?.message || 'เกิดข้อผิดพลาด', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'บันทึกการตั้งค่าแผนผัง';
  }
}

// =========================================================================
// EVENTS & BOOTSTRAP
// =========================================================================
document.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('[data-admin-tab]');
  if (tabBtn) return switchAdminTab(tabBtn.dataset.adminTab);

  const openBldRooms = e.target.closest('[data-open-bld-rooms]');
  if (openBldRooms) {
    state.rmBuildingId = openBldRooms.dataset.openBldRooms;
    state.rmFloorNo = 1;
    resetRoomForm();
    switchAdminTab('rooms');
    return;
  }

  const editBld = e.target.closest('[data-edit-bld]');
  if (editBld) return startEditBuilding(editBld.dataset.editBld);

  const delBld = e.target.closest('[data-del-bld]');
  if (delBld) {
    const ok = await showConfirmDialog({
      title: 'ยืนยันการลบอาคาร',
      message: 'ห้องทั้งหมดภายในอาคารนี้จะถูกลบไปด้วย ต้องการดำเนินการต่อหรือไม่?',
      confirmText: 'ลบอาคาร'
    });
    if (!ok) return;
    const res = await api({ action: 'adminDeleteBuilding', buildingId: delBld.dataset.delBld });
    if (res.status === 'success') {
      showAdminToast(res.message, 'success');
      await loadDashboard();
      resetBuildingForm();
    }
    return;
  }

  const pickRm = e.target.closest('[data-admin-pick-room]');
  if (pickRm) return startEditRoom(pickRm.dataset.adminPickRoom);

  const selSess = e.target.closest('[data-select-session]');
  if (selSess) return selectSession(selSess.dataset.selectSession);

  const editSess = e.target.closest('[data-edit-session]');
  if (editSess) {
    const s = state.sessions.find((item) => item.id === editSess.dataset.editSession);
    if (!s) return;
    document.getElementById('sessId').value = s.id;
    document.getElementById('sessTitle').value = s.title;
    document.getElementById('sessType').value = s.session_type;
    document.getElementById('sessYear').value = s.academic_year;
    document.getElementById('sessSchedule').value = s.schedule_text || '';
    document.getElementById('sessAllowPublic').checked = Boolean(s.allow_public_lookup);
    document.getElementById('sessActive').checked = Boolean(s.is_active);
    safeSetText(document.getElementById('sessFormTitle'), 'แก้ไขรอบประกาศ');
    document.getElementById('btnCancelEditSess')?.classList.remove('hidden');
    syncSelectUI(document.getElementById('sessType'));
    return;
  }

  const delSess = e.target.closest('[data-del-session]');
  if (delSess) {
    const ok = await showConfirmDialog({
      title: 'ยืนยันการลบรอบประกาศ',
      message: 'รายชื่อจัดห้องทั้งหมดในรอบนี้จะถูกลบออก ต้องการลบหรือไม่?',
      confirmText: 'ลบรอบประกาศ'
    });
    if (!ok) return;
    const res = await api({ action: 'adminDeleteExamSession', sessionId: delSess.dataset.delSession });
    if (res.status === 'success') {
      if (state.selectedSessionId === delSess.dataset.delSession) state.selectedSessionId = '';
      showAdminToast(res.message, 'success');
      await loadDashboard();
    }
    return;
  }

  const rmStaff = e.target.closest('[data-remove-staff]');
  if (rmStaff) {
    const ok = await showConfirmDialog({
      title: 'ถอดสิทธิ์ผู้ดูแล',
      message: `ต้องการถอดสิทธิ์ของ ${rmStaff.dataset.removeStaff} ใช่หรือไม่?`,
      confirmText: 'ถอดสิทธิ์'
    });
    if (!ok) return;
    const res = await api({ action: 'adminManageStaff', subAction: 'remove', email: rmStaff.dataset.removeStaff });
    if (res.status === 'success') {
      state.staffRoles = res.staffRoles || [];
      renderSettingsTab();
      showAdminToast(res.message, 'success');
    }
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();

  // Header controls
  document.getElementById('btnRefreshAdmin')?.addEventListener('click', loadDashboard);
  document.getElementById('btnAdminLogout')?.addEventListener('click', async () => {
    const ok = await showConfirmDialog({
      title: 'ยืนยันการออกจากระบบ',
      message: 'คุณต้องการออกจากระบบจัดการแผนผังและห้องเรียนใช่หรือไม่?'
    });
    if (!ok) return;
    AdminSSO.clearSession();
    showLoginScreen();
  });

  ['bldPinX', 'bldPinY', 'bldShortName', 'bldCode', 'bldPinColor', 'bldFloors', 'bldWidth', 'bldDepth', 'bldRot'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateDraftPinVisual);
  });
  document.getElementById('bldObjectType')?.addEventListener('change', () => {
    syncBuildingFloorFieldsUI();
    updateDraftPinVisual();
  });

  document.getElementById('btnAdmin3DZoomIn')?.addEventListener('click', () => admin3D?.zoomBy(1.2));
  document.getElementById('btnAdmin3DZoomOut')?.addEventListener('click', () => admin3D?.zoomBy(0.83));
  document.getElementById('btnAdmin3DRotL')?.addEventListener('click', () => admin3D?.rotateBy(-0.45));
  document.getElementById('btnAdmin3DRotR')?.addEventListener('click', () => admin3D?.rotateBy(0.45));
  document.getElementById('btnAdmin3DReset')?.addEventListener('click', () => admin3D?.resetView());
  document.getElementById('btnAdmin3DDim')?.addEventListener('click', (ev) => {
    const is2D = admin3D?.toggle2D3D();
    ev.currentTarget.textContent = is2D ? '2D' : '3D';
  });

  document.getElementById('btnSeedMstPreset')?.addEventListener('click', async () => {
    const ok = await showConfirmDialog({
      title: 'โหลดโครงแผนผัง 3D ม.ส.ธ. เริ่มต้น',
      message: 'ระบบจะเพิ่มโครงอาคาร สนามฟุตบอล สนามกีฬา ทางเชื่อม ลานพระ และศาลพระภูมิ (ไม่เขียนทับอาคารที่มีรหัสซ้ำอยู่แล้ว)',
      confirmText: 'โหลดโครงเริ่มต้น',
      icon: 'fa-wand-magic-sparkles',
      danger: false
    });
    if (!ok) return;
    const res = await api({ action: 'adminSeedMstPreset' });
    if (res.status !== 'success') return showAdminToast(res.message || 'โหลดโครงไม่สำเร็จ', 'error');
    showAdminToast(res.message, 'success');
    await loadDashboard();
    admin3D?.resetView();
  });

  document.getElementById('btnNewBuilding')?.addEventListener('click', resetBuildingForm);
  document.getElementById('btnCancelEditBld')?.addEventListener('click', resetBuildingForm);
  document.getElementById('btnRemoveBldPhoto')?.addEventListener('click', () => {
    document.getElementById('bldPhotoUrl').value = '';
    document.getElementById('bldPhotoFile').value = '';
    document.getElementById('bldPhotoPreviewWrap')?.classList.add('hidden');
  });
  document.getElementById('buildingForm')?.addEventListener('submit', handleSaveBuilding);

  // Rooms Tab controls
  document.getElementById('rmSelectBuilding')?.addEventListener('change', (ev) => {
    state.rmBuildingId = ev.target.value;
    state.rmFloorNo = 1;
    resetRoomForm();
  });
  document.getElementById('rmSelectFloor')?.addEventListener('change', (ev) => {
    state.rmFloorNo = Number(ev.target.value) || 1;
    resetRoomForm();
  });
  document.getElementById('btnCancelEditRm')?.addEventListener('click', resetRoomForm);
  document.getElementById('roomForm')?.addEventListener('submit', handleSaveRoom);
  document.getElementById('btnDeleteRoom')?.addEventListener('click', async () => {
    if (!state.editingRoomId) return;
    const ok = await showConfirmDialog({
      title: 'ยืนยันการลบห้อง',
      message: 'ต้องการลบห้องนี้ออกจากแผนผังชั้นใช่หรือไม่?',
      confirmText: 'ลบห้อง'
    });
    if (!ok) return;
    const res = await api({ action: 'adminDeleteRoom', roomId: state.editingRoomId });
    if (res.status === 'success') {
      showAdminToast(res.message, 'success');
      await loadDashboard();
      resetRoomForm();
    }
  });
  document.getElementById('btnQuickAddStair')?.addEventListener('click', () => quickAddBlock('STAIR', 'STAIR', 'บันได'));
  document.getElementById('btnQuickAddRestroom')?.addEventListener('click', () => quickAddBlock('RESTROOM', 'WC', 'ห้องน้ำ'));
  document.getElementById('btnMoveRoomLeft')?.addEventListener('click', () => moveSelectedRoom(-1));
  document.getElementById('btnMoveRoomRight')?.addEventListener('click', () => moveSelectedRoom(1));
  document.getElementById('btnDownloadRoomTemplate')?.addEventListener('click', downloadRoomTemplate);
  document.getElementById('roomExcelImportInput')?.addEventListener('change', (ev) => {
    const f = ev.target.files?.[0];
    ev.target.value = '';
    if (f) handleRoomExcelImport(f);
  });

  // Sessions Tab controls
  const resetSessForm = () => {
    document.getElementById('sessionForm')?.reset();
    document.getElementById('sessId').value = '';
    document.getElementById('sessActive').checked = true;
    safeSetText(document.getElementById('sessFormTitle'), 'สร้างรอบประกาศห้องเรียน / ห้องสอบ');
    document.getElementById('btnCancelEditSess')?.classList.add('hidden');
    syncSelectUI(document.getElementById('sessType'));
  };
  document.getElementById('btnCancelEditSess')?.addEventListener('click', resetSessForm);
  document.getElementById('sessionForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const res = await api({
      action: 'adminSaveExamSession',
      session: {
        id: document.getElementById('sessId').value.trim() || undefined,
        title: document.getElementById('sessTitle').value.trim(),
        session_type: document.getElementById('sessType').value,
        academic_year: document.getElementById('sessYear').value.trim(),
        schedule_text: document.getElementById('sessSchedule').value.trim(),
        allow_public_lookup: document.getElementById('sessAllowPublic').checked,
        is_active: document.getElementById('sessActive').checked
      }
    });
    if (res.status !== 'success') return showAdminToast(res.message || 'บันทึกไม่สำเร็จ', 'error');
    showAdminToast(res.message, 'success');
    resetSessForm();
    await loadDashboard();
    if (res.sessionId) selectSession(res.sessionId);
  });
  document.getElementById('btnDownloadAssignTemplate')?.addEventListener('click', downloadAssignTemplate);
  document.getElementById('assignExcelImportInput')?.addEventListener('change', (ev) => {
    const f = ev.target.files?.[0];
    ev.target.value = '';
    if (f) handleAssignExcelImport(f);
  });

  // Settings & RBAC controls
  document.getElementById('btnRemoveCampusImg')?.addEventListener('click', () => {
    document.getElementById('setCampusMapUrl').value = '';
    document.getElementById('setCampusMapFile').value = '';
    document.getElementById('setCampusPreviewWrap')?.classList.add('hidden');
  });
  document.getElementById('mapSettingsForm')?.addEventListener('submit', handleSaveSettings);
  document.getElementById('staffRoleForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const res = await api({
      action: 'adminManageStaff',
      subAction: 'upsert',
      email: document.getElementById('staffEmailInput').value.trim(),
      role: document.getElementById('staffRoleSelect').value
    });
    if (res.status !== 'success') return showAdminToast(res.message || 'เพิ่มสิทธิ์ไม่สำเร็จ', 'error');
    state.staffRoles = res.staffRoles || [];
    document.getElementById('staffEmailInput').value = '';
    renderSettingsTab();
    showAdminToast(res.message, 'success');
  });

  if (AdminSSO.getSession()) {
    await loadDashboard();
  } else {
    showLoginScreen();
  }
});