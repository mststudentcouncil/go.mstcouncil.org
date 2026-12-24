import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  initWebViewGuard,
  showConfirmDialog
} from '../utils/ui-helpers.js';

const ACTIVITY_API = ENV_CONFIG.ENDPOINTS.ACTIVITY || '/api/gateway?service=activity';

const ROLE_WEIGHT = { CHECKIN_STAFF: 1, EVENT_MANAGER: 2, SUPER_ADMIN: 3 };

const CATEGORY_LABELS = Object.freeze({
  CLUB: 'ชมรม',
  ACADEMIC: 'วิชาการ',
  SPORT_ESPORT: 'กีฬา / อีสปอร์ต',
  PAGEANT_CONTEST: 'ประกวด / ห้องเรียน',
  VOLUNTEER_STAFF: 'จิตอาสา / สตาฟ',
  COUNCIL_EVENT: 'กิจกรรมสภาฯ',
  GENERAL: 'กิจกรรมทั่วไป'
});

const STATUS_BADGE = Object.freeze({
  DRAFT: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  PUBLISHED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CLOSED: 'bg-amber-50 text-amber-800 border-amber-200',
  ARCHIVED: 'bg-zinc-100 text-zinc-400 border-zinc-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  PENDING_REVIEW: 'bg-blue-50 text-blue-800 border-blue-200',
  WAITLIST: 'bg-amber-50 text-amber-800 border-amber-200',
  REVISION_REQUIRED: 'bg-orange-50 text-orange-800 border-orange-200',
  REJECTED: 'bg-red-50 text-red-700 border-red-200',
  CANCELLED: 'bg-zinc-100 text-zinc-500 border-zinc-200'
});

const state = {
  admin: null,
  activities: [],
  staffRoles: [],
  auditLogs: [],
  activeTab: 'events',
  wizardStep: 1,
  wizardRounds: [{ round: 1, label: 'ลงทะเบียนเข้าร่วมกิจกรรม' }],
  wizardFields: [],
  selectedApplicantEventId: '',
  applicantData: null, // { activity, kpi, registrations, teams }
  applicantViewMode: 'INDIVIDUAL', // INDIVIDUAL | TEAM
  selectedRegIds: new Set(),
  inspectedReg: null,
  inspectedTeam: null,
  kioskEventId: '',
  kioskRecentScans: [],
  scannerInstance: null,
  cameraActive: false,
  confirmArmed: { key: '', expiresAt: 0 }
};

// =========================================================================
// UTILITIES
// =========================================================================
function safeImageUrl(url) {
  const s = String(url || '').trim();
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^https:\/\//i.test(s)) return s;
  if (/^data:image\/(?:jpeg|png|webp);base64,/i.test(s)) return s;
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
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: 'numeric',
    month: 'short',
    year: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {})
  }).format(d) + (withTime ? ' น.' : '');
}

function showAdminToast(message, type = 'info') {
  const box = document.getElementById('adminToast');
  const icon = document.getElementById('adminToastIcon');
  const text = document.getElementById('adminToastText');
  if (!box || !text) return;

  const styles = {
    success: { cls: 'bg-zinc-950 border-zinc-800 text-white', icon: 'fa-circle-check text-emerald-400' },
    error: { cls: 'bg-red-50 border-red-200 text-red-900', icon: 'fa-triangle-exclamation text-red-600' },
    info: { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info text-[#4C1D95]' }
  }[type] || { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info' };

  box.className = `fixed top-5 right-5 z-50 max-w-sm px-4 py-3 rounded-2xl shadow-lg border text-xs font-semibold flex items-center gap-2.5 no-print ${styles.cls}`;
  icon.className = `fa-solid ${styles.icon}`;
  text.textContent = message;
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.add('hidden'), 3800);
}

async function withBtnLock(btn, fn, loadingText = 'กำลังดำเนินการ...') {
  if (!btn || btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin mr-1"></i><span>${escapeHTML(loadingText)}</span>`;
  try {
    return await fn();
  } finally {
    delete btn.dataset.busy;
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

function checkTwoStepConfirm(key, btnEl, confirmText = 'กดซ้ำเพื่อยืนยัน') {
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

async function callAdminApi(payload) {
  const idToken = AdminSSO.getToken();
  if (!idToken) {
    showLoginScreen('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
    throw new Error('Session expired');
  }
  const { data } = await ApiClient.postGateway(ACTIVITY_API, payload, { idToken });
  if (data?.isSessionExpired) {
    AdminSSO.clearSession();
    showLoginScreen(data.message || 'เซสชันหมดอายุ');
    throw new Error('Session expired');
  }
  return data;
}

function showLoginScreen(errMsg = '') {
  document.getElementById('adminApp')?.classList.add('hidden');
  document.getElementById('adminLoginScreen')?.classList.remove('hidden');
  const errEl = document.getElementById('adminLoginError');
  if (errEl) {
    errEl.textContent = errMsg;
    errEl.classList.toggle('hidden', !errMsg);
  }
  mountGoogleLogin();
}

function mountGoogleLogin() {
  const container = document.getElementById('adminGoogleBtn');
  if (!container) return;
  const rendered = AdminSSO.renderGoogleButton(container, {
    onSuccess: () => loadDashboard(),
    onError: (err) => showLoginScreen(err?.message || 'เข้าสู่ระบบไม่สำเร็จ')
  });
  if (!rendered) setTimeout(mountGoogleLogin, 350);
}

// =========================================================================
// NAVIGATION & DASHBOARD
// =========================================================================
function switchTab(tabName) {
  state.activeTab = tabName;
  ['events', 'wizard', 'applicants', 'kiosk', 'settings'].forEach((t) => {
    document.getElementById(`tab-${t}`)?.classList.toggle('hidden', t !== tabName);
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === tabName || (tabName === 'wizard' && btn.dataset.tab === 'events');
    btn.classList.toggle('active', active);
  });

  if (tabName === 'kiosk') {
    document.getElementById('inputKioskCode')?.focus();
  } else {
    stopKioskCamera();
  }
  if (tabName === 'applicants' && state.selectedApplicantEventId) {
    loadApplicantsForEvent(state.selectedApplicantEventId);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function loadDashboard(showSuccessToast = false) {
  const icon = document.querySelector('#btnAdminRefresh i');
  icon?.classList.add('fa-spin');
  try {
    const res = await callAdminApi({ action: 'adminGetDashboard' });
    if (res.status !== 'success') {
      showLoginScreen(res.message || 'บัญชีนี้ไม่มีสิทธิ์จัดการกิจกรรมและชมรม');
      return;
    }

    state.admin = res.admin;
    state.activities = res.activities || [];
    state.staffRoles = res.staffRoles || [];
    state.auditLogs = res.recentAuditLogs || [];

    document.getElementById('adminLoginScreen')?.classList.add('hidden');
    document.getElementById('adminApp')?.classList.remove('hidden');
    safeSetText(document.getElementById('adminRoleBadge'), state.admin.role);
    safeSetText(document.getElementById('adminEmailLabel'), state.admin.email);

    const myWeight = ROLE_WEIGHT[state.admin.role] || 0;
    document.querySelectorAll('[data-tab][data-min-role]').forEach((btn) => {
      const reqW = ROLE_WEIGHT[btn.dataset.minRole] || 99;
      btn.classList.toggle('hidden', myWeight < reqW);
    });

    const totalPending = state.activities.reduce((sum, a) => sum + Number(a.stats?.pending || 0), 0);
    const pBadge = document.getElementById('pendingApplicantsBadge');
    if (pBadge) {
      pBadge.textContent = String(totalPending);
      pBadge.classList.toggle('hidden', totalPending === 0);
    }

    renderEventsOverview();
    populateEventSelectors();
    renderStaffRolesList();
    renderAuditLogsList();

    const defaultTab = state.admin.role === 'CHECKIN_STAFF' ? 'kiosk' : 'events';
    const visibleActive = document.querySelector('[data-tab].active:not(.hidden)');
    if (state.activeTab !== 'wizard') {
      switchTab(visibleActive ? visibleActive.dataset.tab : defaultTab);
    }
    if (showSuccessToast) showAdminToast('อัปเดตข้อมูลล่าสุดเรียบร้อยแล้ว', 'success');
  } catch (err) {
    if (err.message !== 'Session expired') {
      showAdminToast('โหลดข้อมูลแดชบอร์ดไม่สำเร็จ', 'error');
    }
  } finally {
    icon?.classList.remove('fa-spin');
  }
}

function renderEventsOverview() {
  const kpiEl = document.getElementById('eventsOverviewKpi');
  const listEl = document.getElementById('adminEventsList');
  if (!kpiEl || !listEl) return;

  const acts = state.activities;
  const published = acts.filter((a) => a.status === 'PUBLISHED').length;
  const totalRegs = acts.reduce((s, a) => s + Number(a.stats?.total || 0), 0);
  const totalPending = acts.reduce((s, a) => s + Number(a.stats?.pending || 0), 0);
  const totalChecked = acts.reduce((s, a) => s + Number(a.stats?.checkedIn || 0), 0);

  kpiEl.innerHTML = [
    ['กิจกรรมทั้งหมด', `${acts.length} รายการ`, 'text-zinc-950'],
    ['กำลังเปิดรับสมัคร', `${published} รายการ`, 'text-emerald-700'],
    ['ผู้สมัครรวม / รอตรวจ', `${totalRegs} / ${totalPending} คน`, 'text-[#4C1D95]'],
    ['เช็กชื่อหน้างานแล้ว', `${totalChecked} คน`, 'text-zinc-900']
  ]
    .map(
      ([lbl, val, cls]) => `
      <div class="mst-card p-4">
        <p class="text-[11px] font-semibold text-zinc-500">${lbl}</p>
        <p class="text-xl font-extrabold mt-1 ${cls}">${val}</p>
      </div>`
    )
    .join('');

  if (acts.length === 0) {
    listEl.innerHTML = '<div class="md:col-span-2 rounded-3xl border border-dashed border-zinc-200 py-14 text-center text-xs text-zinc-400">ยังไม่มีกิจกรรมในระบบ กดปุ่ม "+ สร้างกิจกรรม / ชมรมใหม่" เพื่อเริ่มต้นได้เลย</div>';
    return;
  }

  listEl.innerHTML = acts
    .map((a) => {
      const stCls = STATUS_BADGE[a.status] || STATUS_BADGE.DRAFT;
      const unit = a.reg_mode === 'TEAM' ? 'ทีม' : 'คน';
      const isSuper = state.admin?.role === 'SUPER_ADMIN';

      return `
        <article class="mst-card p-5 flex flex-col gap-4">
          <div class="flex items-start gap-3.5">
            <img src="${escapeHTML(safeImageUrl(a.cover_url))}" alt="" class="w-16 h-16 rounded-2xl object-cover border border-zinc-200 bg-zinc-50 shrink-0">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="px-2 py-0.5 rounded-full border text-[10px] font-bold ${stCls}">${escapeHTML(a.status)}</span>
                <span class="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700 text-[10px] font-bold">${escapeHTML(CATEGORY_LABELS[a.category] || a.category)}</span>
                <span class="px-2 py-0.5 rounded-full bg-purple-50 text-[#4C1D95] text-[10px] font-bold">${escapeHTML(a.reg_mode)}</span>
              </div>
              <h3 class="font-extrabold text-sm text-zinc-950 leading-snug line-clamp-2">${escapeHTML(a.title)}</h3>
              <p class="text-[11px] text-zinc-500">
                ${a.seat_limit > 0 ? `โควตา ${a.seats_taken}/${a.seat_limit} ${unit}` : `สมัครแล้ว ${a.seats_taken} ${unit}`}
                · รอตรวจ <strong>${a.stats?.pending || 0}</strong> · เช็กชื่อ <strong>${a.stats?.checkedIn || 0}</strong>
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-100 text-xs">
            <span class="text-[11px] text-zinc-400">ปิดรับ: ${escapeHTML(formatThaiDate(a.reg_close_at, true))}</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" data-open-applicants="${escapeHTML(a.id)}" class="px-3 py-1.5 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-[11px] font-bold transition">รายชื่อ (${a.stats?.total || 0})</button>
              <button type="button" data-open-kiosk="${escapeHTML(a.id)}" class="px-3 py-1.5 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-700 text-[11px] font-semibold transition">Kiosk</button>
              ${a.canManage ? `
                <button type="button" data-edit-event="${escapeHTML(a.id)}" class="px-3 py-1.5 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-700 text-[11px] font-semibold transition">แก้ไข</button>
                <button type="button" data-clone-event="${escapeHTML(a.id)}" title="โคลนกิจกรรม" class="px-2.5 py-1.5 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-600 text-[11px] transition"><i class="fa-regular fa-clone"></i></button>` : ''}
              ${isSuper ? `<button type="button" data-del-event="${escapeHTML(a.id)}" class="px-2.5 py-1.5 rounded-full border border-red-200 bg-red-50 hover:bg-red-600 hover:text-white text-red-700 text-[11px] font-semibold transition">ลบ</button>` : ''}
            </div>
          </div>
        </article>`;
    })
    .join('');
}

function populateEventSelectors() {
  const opts = state.activities
    .map((a) => `<option value="${escapeHTML(a.id)}">${escapeHTML(a.title)} (${escapeHTML(a.status)})</option>`)
    .join('');

  const appSel = document.getElementById('selectApplicantEvent');
  if (appSel) {
    const prev = state.selectedApplicantEventId || state.activities[0]?.id || '';
    appSel.innerHTML = opts || '<option value="">ยังไม่มีกิจกรรม</option>';
    if (prev && state.activities.some((a) => a.id === prev)) {
      appSel.value = prev;
      state.selectedApplicantEventId = prev;
    }
  }

  const kioskSel = document.getElementById('selectKioskEvent');
  if (kioskSel) {
    const prev = state.kioskEventId || state.activities[0]?.id || '';
    kioskSel.innerHTML = opts || '<option value="">ยังไม่มีกิจกรรม</option>';
    if (prev && state.activities.some((a) => a.id === prev)) {
      kioskSel.value = prev;
      state.kioskEventId = prev;
    }
    syncKioskRoundOptions();
  }

  const staffScopeSel = document.getElementById('staffScopeSelect');
  if (staffScopeSel) {
    staffScopeSel.innerHTML = `<option value="*">ทุกกิจกรรม (*)</option>${opts}`;
  }
}

// =========================================================================
// 4-STEP EVENT CREATOR WIZARD
// =========================================================================
function setWizardStep(step) {
  state.wizardStep = Math.max(1, Math.min(4, step));
  for (let i = 1; i <= 4; i++) {
    document.getElementById(`wizStep${i}`)?.classList.toggle('hidden', i !== state.wizardStep);
  }
  document.querySelectorAll('[data-wiz-jump]').forEach((el) => {
    const n = Number(el.dataset.wizJump);
    el.classList.remove('active', 'done');
    if (n === state.wizardStep) el.classList.add('active');
    else if (n < state.wizardStep) el.classList.add('done');
  });

  document.getElementById('btnWizPrev')?.classList.toggle('hidden', state.wizardStep === 1);
  document.getElementById('btnWizNext')?.classList.toggle('hidden', state.wizardStep === 4);
  document.getElementById('btnWizSave')?.classList.toggle('hidden', state.wizardStep !== 4);

  if (state.wizardStep === 4) {
    renderDynFieldsEditor();
    renderDynFieldsPreview();
  }
}

function openEventWizard(eventObj = null) {
  document.getElementById('eventWizardForm')?.reset();
  const isEdit = Boolean(eventObj);

  safeSetText(document.getElementById('wizardHeading'), isEdit ? `แก้ไขกิจกรรม: ${eventObj.title}` : 'สร้างกิจกรรม / ชมรมใหม่');
  const idBadge = document.getElementById('wizardEditIdBadge');
  if (idBadge) {
    idBadge.textContent = isEdit ? eventObj.id : '';
    idBadge.classList.toggle('hidden', !isEdit);
  }

  document.getElementById('wizId').value = eventObj?.id || '';
  document.getElementById('wizTitle').value = eventObj?.title || '';
  document.getElementById('wizCategory').value = eventObj?.category || 'CLUB';
  document.getElementById('wizSlug').value = eventObj?.slug || '';
  document.getElementById('wizAcademicYear').value = eventObj?.academic_year || String(new Date().getFullYear() + 543);
  document.getElementById('wizStatus').value = eventObj?.status || 'PUBLISHED';
  document.getElementById('wizDescription').value = eventObj?.description || '';
  document.getElementById('wizLocation').value = eventObj?.location || '';
  document.getElementById('wizEventTimeText').value = eventObj?.event_time_text || '';
  document.getElementById('wizScheduleDetail').value = eventObj?.schedule_detail || '';
  document.getElementById('wizEventStart').value = eventObj?.event_start_date || '';
  document.getElementById('wizEventEnd').value = eventObj?.event_end_date || '';
  document.getElementById('wizRegOpen').value = eventObj?.reg_open_at || '';
  document.getElementById('wizRegClose').value = eventObj?.reg_close_at || '';
  document.getElementById('wizWithdrawLock').value = eventObj?.withdraw_lock_at || '';
  document.getElementById('wizCoverUrl').value = eventObj?.cover_url || '';
  document.getElementById('wizSyncCalendar').checked = Boolean(eventObj?.sync_calendar);

  const prevWrap = document.getElementById('wizCoverPreviewWrap');
  const prevImg = document.getElementById('wizCoverPreview');
  if (eventObj?.cover_url) {
    prevImg.src = safeImageUrl(eventObj.cover_url);
    prevWrap?.classList.remove('hidden');
  } else {
    prevWrap?.classList.add('hidden');
  }

  document.getElementById('wizRegMode').value = eventObj?.reg_mode || 'INDIVIDUAL';
  document.getElementById('wizApprovalMode').value = eventObj?.approval_mode || 'AUTO';
  document.getElementById('wizSeatLimit').value = Number(eventObj?.seat_limit || 0);
  document.getElementById('wizMaxPerRoom').value = Number(eventObj?.max_per_room || 0);
  document.getElementById('wizExclusivityGroup').value = eventObj?.exclusivity_group || '';
  document.getElementById('wizTeamMin').value = Number(eventObj?.team_min_size || 2);
  document.getElementById('wizTeamMax').value = Number(eventObj?.team_max_size || 5);
  document.getElementById('wizTeamReserve').value = Number(eventObj?.team_reserve_max || 0);
  document.getElementById('wizTeamRequireConfirm').checked = Boolean(eventObj?.team_require_member_confirm);
  document.getElementById('wizTeamAllowLogo').checked = Boolean(eventObj?.team_allow_logo);
  document.getElementById('wizTeamSameRoom').checked = Boolean(eventObj?.team_same_room_only);
  document.getElementById('wizTeamMixedGender').checked = Boolean(eventObj?.team_mixed_gender);
  document.getElementById('wizWaitlistEnabled').checked = Boolean(eventObj?.waitlist_enabled);
  document.getElementById('wizWaitlistAuto').checked = eventObj ? Boolean(eventObj.waitlist_auto_promote) : true;
  document.getElementById('wizWaitlistLimit').value = Number(eventObj?.waitlist_limit || 0);
  document.getElementById('wizHours').value = Number(eventObj?.activity_hours || 0);
  document.getElementById('wizPdpaDays').value = Number(eventObj?.pdpa_retention_days || 180);
  document.getElementById('wizSortOrder').value = Number(eventObj?.sort_order || 0);
  syncWizardTeamBox();

  // Check-in Rounds
  state.wizardRounds =
    Array.isArray(eventObj?.checkin_rounds) && eventObj.checkin_rounds.length > 0
      ? eventObj.checkin_rounds.map((r) => ({ ...r }))
      : [{ round: 1, label: 'ลงทะเบียนเข้าร่วมกิจกรรม' }];
  renderWizardRounds();

  // Eligibility
  const elig = eventObj?.eligibility || { type: 'all', gender: 'ALL', sc_only: false };
  document.getElementById('wizEligType').value = elig.type || 'all';
  document.getElementById('wizEligGender').value = elig.gender || 'ALL';
  document.getElementById('wizEligScOnly').checked = Boolean(elig.sc_only);
  const chosenLevels = new Set(Array.isArray(elig.levels) ? elig.levels : []);
  document.querySelectorAll('input[name="wizEligLevel"]').forEach((chk) => {
    chk.checked = chosenLevels.has(chk.value);
  });
  document.getElementById('wizEligRoomsInput').value = (elig.rooms || []).join(', ');
  document.getElementById('wizEligPlansInput').value = (elig.plans || []).join(', ');
  syncWizardEligBoxes();

  // Dynamic Form Schema
  state.wizardFields = Array.isArray(eventObj?.form_schema)
    ? eventObj.form_schema.map((f) => ({ ...f, options: Array.isArray(f.options) ? [...f.options] : [] }))
    : [];

  setWizardStep(1);
  switchTab('wizard');
}

function syncWizardTeamBox() {
  const isTeam = document.getElementById('wizRegMode')?.value === 'TEAM';
  document.getElementById('wizTeamSettingsBox')?.classList.toggle('hidden', !isTeam);
}

function syncWizardEligBoxes() {
  const t = document.getElementById('wizEligType')?.value || 'all';
  document.getElementById('wizEligLevelsWrap')?.classList.toggle('hidden', t !== 'custom_level');
  document.getElementById('wizEligRoomsWrap')?.classList.toggle('hidden', t !== 'custom_room');
  document.getElementById('wizEligPlansWrap')?.classList.toggle('hidden', t !== 'custom_plan');
}

function renderWizardRounds() {
  const box = document.getElementById('wizCheckinRoundsBox');
  if (!box) return;
  box.innerHTML = state.wizardRounds
    .map(
      (r, idx) => `
      <div class="flex items-center gap-2">
        <span class="w-14 text-[11px] font-bold text-zinc-500 shrink-0">รอบที่ ${idx + 1}</span>
        <input type="text" data-round-idx="${idx}" value="${escapeHTML(r.label)}" placeholder="เช่น ลงทะเบียนรอบเช้า" class="act-input flex-1 !py-2">
        ${state.wizardRounds.length > 1 ? `<button type="button" data-del-round="${idx}" class="w-8 h-8 rounded-full text-zinc-400 hover:text-red-600"><i class="fa-solid fa-trash text-xs"></i></button>` : ''}
      </div>`
    )
    .join('');
}

function renderDynFieldsEditor() {
  const box = document.getElementById('wizFormFieldsEditor');
  if (!box) return;

  if (state.wizardFields.length === 0) {
    box.innerHTML = '<div class="rounded-2xl border border-dashed border-zinc-200 p-8 text-center text-xs text-zinc-400">ยังไม่มีคำถามเสริม (กดปุ่ม "+ เพิ่มคำถาม" ด้านบน เช่น ไซส์เสื้อ, ถนัดเครื่องดนตรี, ใบอนุญาตผู้ปกครอง)</div>';
    return;
  }

  box.innerHTML = state.wizardFields
    .map((f, idx) => {
      const needsOpts = ['select', 'radio', 'checkbox'].includes(f.type);
      const isFile = f.type === 'file';
      return `
        <div class="rounded-2xl border border-zinc-200 bg-white p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-extrabold text-[#4C1D95]">คำถามที่ ${idx + 1}</span>
            <div class="flex items-center gap-1">
              <button type="button" data-move-field="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} class="w-7 h-7 rounded-full border border-zinc-200 text-zinc-500 disabled:opacity-30 text-[10px]"><i class="fa-solid fa-arrow-up"></i></button>
              <button type="button" data-move-field="${idx}" data-dir="1" ${idx === state.wizardFields.length - 1 ? 'disabled' : ''} class="w-7 h-7 rounded-full border border-zinc-200 text-zinc-500 disabled:opacity-30 text-[10px]"><i class="fa-solid fa-arrow-down"></i></button>
              <button type="button" data-del-field="${idx}" class="w-7 h-7 rounded-full border border-red-200 bg-red-50 text-red-600 text-[10px]"><i class="fa-solid fa-trash"></i></button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input type="text" data-fld-idx="${idx}" data-fld-key="label" value="${escapeHTML(f.label)}" placeholder="หัวข้อคำถาม *" class="sm:col-span-6 act-input !py-2">
            <select data-fld-idx="${idx}" data-fld-key="type" class="sm:col-span-4 act-input !py-2">
              <option value="text" ${f.type === 'text' ? 'selected' : ''}>ข้อความสั้น (text)</option>
              <option value="textarea" ${f.type === 'textarea' ? 'selected' : ''}>ข้อความยาว (textarea)</option>
              <option value="select" ${f.type === 'select' ? 'selected' : ''}>ตัวเลือก Dropdown</option>
              <option value="radio" ${f.type === 'radio' ? 'selected' : ''}>เลือกตอบ 1 ข้อ (radio)</option>
              <option value="checkbox" ${f.type === 'checkbox' ? 'selected' : ''}>เลือกได้หลายข้อ (checkbox)</option>
              <option value="number" ${f.type === 'number' ? 'selected' : ''}>ตัวเลข (number)</option>
              <option value="date" ${f.type === 'date' ? 'selected' : ''}>วันที่ (date)</option>
              <option value="url" ${f.type === 'url' ? 'selected' : ''}>ลิงก์ URL (คลิป/ผลงาน)</option>
              <option value="file" ${f.type === 'file' ? 'selected' : ''}>อัปโหลดไฟล์ (รูป/PDF)</option>
            </select>
            <label class="sm:col-span-2 flex items-center justify-center gap-1.5 text-xs font-bold text-zinc-700 cursor-pointer">
              <input type="checkbox" data-fld-idx="${idx}" data-fld-key="required" ${f.required ? 'checked' : ''} class="accent-[#4C1D95]"><span>บังคับ</span>
            </label>
          </div>

          ${needsOpts ? `
            <div>
              <label class="block text-[10px] font-bold text-zinc-500 mb-1">รายการตัวเลือก (คั่นด้วยเครื่องหมายจุลภาค ,)</label>
              <input type="text" data-fld-idx="${idx}" data-fld-key="options" value="${escapeHTML((f.options || []).join(', '))}" placeholder="เช่น S, M, L, XL, 2XL" class="act-input !py-2">
            </div>` : ''}

          ${isFile ? `
            <div class="max-w-[200px]">
              <label class="block text-[10px] font-bold text-zinc-500 mb-1">ขนาดไฟล์สูงสุด (MB · ไม่เกิน 10)</label>
              <input type="number" min="1" max="10" data-fld-idx="${idx}" data-fld-key="maxSizeMb" value="${Number(f.maxSizeMb) || 5}" class="act-input !py-2">
            </div>` : `
            <input type="text" data-fld-idx="${idx}" data-fld-key="placeholder" value="${escapeHTML(f.placeholder || '')}" placeholder="ข้อความตัวอย่างในช่อง (Placeholder · เว้นว่างได้)" class="act-input !py-2">`}
        </div>`;
    })
    .join('');
}

function renderDynFieldsPreview() {
  const box = document.getElementById('wizFormLivePreview');
  if (!box) return;
  if (state.wizardFields.length === 0) {
    box.innerHTML = '<p class="text-zinc-400 text-center py-6">ไม่มีคำถามเสริม (ผู้สมัครจะกรอกเฉพาะเบอร์โทรและกดยืนยัน)</p>';
    return;
  }
  box.innerHTML = state.wizardFields
    .map((f) => {
      const req = f.required ? '<span class="text-red-500 ml-0.5">*</span>' : '';
      let mock = `<div class="h-9 rounded-xl border border-zinc-200 bg-zinc-50 px-3 flex items-center text-zinc-400">${escapeHTML(f.placeholder || 'ช่องกรอกข้อมูล')}</div>`;
      if (f.type === 'textarea') mock = '<div class="h-16 rounded-xl border border-zinc-200 bg-zinc-50 p-2 text-zinc-400">ข้อความหลายบรรทัด...</div>';
      if (f.type === 'file') mock = `<div class="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-3 text-center text-zinc-500"><i class="fa-solid fa-cloud-arrow-up mr-1"></i>อัปโหลดไฟล์ (ไม่เกิน ${Number(f.maxSizeMb) || 5} MB)</div>`;
      if (['radio', 'checkbox'].includes(f.type)) {
        mock = `<div class="space-y-1">${(f.options || ['ตัวเลือก 1', 'ตัวเลือก 2'])
          .map((o) => `<div class="flex items-center gap-2 text-zinc-600"><i class="fa-regular ${f.type === 'radio' ? 'fa-circle' : 'fa-square'}"></i><span>${escapeHTML(o)}</span></div>`)
          .join('')}</div>`;
      }
      return `<div class="space-y-1"><p class="font-bold text-zinc-800">${escapeHTML(f.label || '(ยังไม่ตั้งชื่อคำถาม)')}${req}</p>${mock}</div>`;
    })
    .join('');
}

async function handleSaveWizard(ev) {
  ev.preventDefault();
  const titleCheck = document.getElementById('wizTitle').value.trim();
  const regOpenCheck = document.getElementById('wizRegOpen').value.trim();
  const regCloseCheck = document.getElementById('wizRegClose').value.trim();
  if (titleCheck.length < 2 || !regOpenCheck || !regCloseCheck) {
    setWizardStep(1);
    showAdminToast('กรุณากรอกชื่อกิจกรรม และวัน-เวลาเปิด-ปิดรับสมัครในขั้นตอนที่ 1 ให้ครบถ้วน', 'error');
    return;
  }
  const btn = document.getElementById('btnWizSave');
  const eligType = document.getElementById('wizEligType').value;
  const levels = Array.from(document.querySelectorAll('input[name="wizEligLevel"]:checked')).map((c) => c.value);
  const rooms = document.getElementById('wizEligRoomsInput').value.split(',').map((s) => s.trim()).filter(Boolean);
  const plans = document.getElementById('wizEligPlansInput').value.split(',').map((s) => s.trim()).filter(Boolean);

  const payload = {
    action: 'adminSaveActivity',
    activity: {
      id: document.getElementById('wizId').value.trim(),
      title: document.getElementById('wizTitle').value.trim(),
      category: document.getElementById('wizCategory').value,
      slug: document.getElementById('wizSlug').value.trim(),
      academic_year: document.getElementById('wizAcademicYear').value.trim(),
      status: document.getElementById('wizStatus').value,
      description: document.getElementById('wizDescription').value.trim(),
      location: document.getElementById('wizLocation').value.trim(),
      event_time_text: document.getElementById('wizEventTimeText').value.trim(),
      schedule_detail: document.getElementById('wizScheduleDetail').value.trim(),
      event_start_date: document.getElementById('wizEventStart').value.trim(),
      event_end_date: document.getElementById('wizEventEnd').value.trim(),
      reg_open_at: document.getElementById('wizRegOpen').value.trim(),
      reg_close_at: document.getElementById('wizRegClose').value.trim(),
      withdraw_lock_at: document.getElementById('wizWithdrawLock').value.trim(),
      cover_url: document.getElementById('wizCoverUrl').value.trim(),
      sync_calendar: document.getElementById('wizSyncCalendar').checked,
      reg_mode: document.getElementById('wizRegMode').value,
      approval_mode: document.getElementById('wizApprovalMode').value,
      seat_limit: Number(document.getElementById('wizSeatLimit').value) || 0,
      max_per_room: Number(document.getElementById('wizMaxPerRoom').value) || 0,
      exclusivity_group: document.getElementById('wizExclusivityGroup').value.trim(),
      team_min_size: Number(document.getElementById('wizTeamMin').value) || 1,
      team_max_size: Number(document.getElementById('wizTeamMax').value) || 1,
      team_reserve_max: Number(document.getElementById('wizTeamReserve').value) || 0,
      team_require_member_confirm: document.getElementById('wizTeamRequireConfirm').checked,
      team_allow_logo: document.getElementById('wizTeamAllowLogo').checked,
      team_same_room_only: document.getElementById('wizTeamSameRoom').checked,
      team_mixed_gender: document.getElementById('wizTeamMixedGender').checked,
      waitlist_enabled: document.getElementById('wizWaitlistEnabled').checked,
      waitlist_auto_promote: document.getElementById('wizWaitlistAuto').checked,
      waitlist_limit: Number(document.getElementById('wizWaitlistLimit').value) || 0,
      activity_hours: Number(document.getElementById('wizHours').value) || 0,
      pdpa_retention_days: Number(document.getElementById('wizPdpaDays').value) || 180,
      sort_order: Number(document.getElementById('wizSortOrder').value) || 0,
      checkin_rounds: state.wizardRounds.map((r, i) => ({ round: i + 1, label: r.label.trim() || `รอบที่ ${i + 1}` })),
      eligibility: {
        type: eligType,
        levels,
        rooms,
        plans,
        gender: document.getElementById('wizEligGender').value,
        sc_only: document.getElementById('wizEligScOnly').checked
      },
      form_schema: state.wizardFields
    }
  };

  await withBtnLock(
    btn,
    async () => {
      const res = await callAdminApi(payload);
      showAdminToast(res.message || 'บันทึกกิจกรรมแล้ว', res.status === 'success' ? 'success' : 'error');
      if (res.status === 'success') {
        state.activeTab = 'events';
        await loadDashboard();
        switchTab('events');
      }
    },
    'กำลังบันทึก...'
  );
}

// =========================================================================
// TAB 2: APPLICANTS, TEAMS, PRIVATE ATTACHMENTS, EXCEL & A4 PRINT
// =========================================================================
async function loadApplicantsForEvent(activityId) {
  if (!activityId) return;
  state.selectedApplicantEventId = activityId;
  state.selectedRegIds.clear();
  document.getElementById('applicantInspectorPanel')?.classList.add('hidden');
  updateBulkBar();

  const tbody = document.getElementById('applicantsTableBody');
  if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="py-10 text-center text-zinc-400"><i class="fa-solid fa-circle-notch fa-spin mr-2 text-[#4C1D95]"></i>กำลังโหลดรายชื่อ...</td></tr>';

  const res = await callAdminApi({ action: 'adminGetApplicants', activityId });
  if (res.status !== 'success') {
    showAdminToast(res.message || 'โหลดรายชื่อไม่สำเร็จ', 'error');
    return;
  }

  state.applicantData = res;
  const isTeam = res.activity.reg_mode === 'TEAM';
  document.getElementById('btnModeViewTeams')?.classList.toggle('hidden', !isTeam);
  if (!isTeam) state.applicantViewMode = 'INDIVIDUAL';

  renderApplicantKpis();
  renderApplicantsView();
}

function renderApplicantKpis() {
  const k = state.applicantData?.kpi;
  if (!k) return;
  document.getElementById('applicantKpiGrid').innerHTML = [
    ['ยอดสมัครใช้งาน', k.total, 'text-zinc-950'],
    ['อนุมัติแล้ว', k.approved, 'text-emerald-700'],
    ['รอตรวจสอบ', k.pending, 'text-blue-700'],
    ['รายชื่อสำรอง', k.waitlist, 'text-amber-700'],
    ['เช็กชื่อเข้างานจริง', k.checkedIn, 'text-[#4C1D95]']
  ]
    .map(
      ([lbl, val, cls]) => `
      <div class="mst-card p-4">
        <p class="text-[11px] font-semibold text-zinc-500">${lbl}</p>
        <p class="text-xl font-extrabold mt-0.5 ${cls}">${val}</p>
      </div>`
    )
    .join('');

  const byLevel = k.byLevel || {};
  const entries = Object.entries(byLevel).sort((a, b) => a[0].localeCompare(b[0], 'th'));
  const box = document.getElementById('applicantByLevelBox');
  const bars = document.getElementById('applicantByLevelBars');
  if (entries.length > 0 && box && bars) {
    box.classList.remove('hidden');
    const maxVal = Math.max(1, ...entries.map(([, v]) => v));
    bars.innerHTML = entries
      .map(([lv, cnt]) => {
        const pct = Math.round((cnt / maxVal) * 100);
        return `
          <div class="rounded-xl bg-zinc-50 border border-zinc-200/70 p-3 space-y-1.5">
            <div class="flex justify-between text-xs font-bold"><span>${escapeHTML(lv)}</span><span class="text-[#4C1D95]">${cnt}</span></div>
            <div class="h-1.5 rounded-full bg-zinc-200 overflow-hidden"><div class="h-full rounded-full bg-[#4C1D95]" style="width:${pct}%"></div></div>
          </div>`;
      })
      .join('');
  } else {
    box?.classList.add('hidden');
  }
}

function renderApplicantsView() {
  const isTeamView = state.applicantViewMode === 'TEAM';
  document.getElementById('applicantsTableWrap')?.classList.toggle('hidden', isTeamView);
  document.getElementById('teamsListWrap')?.classList.toggle('hidden', !isTeamView);

  const btnInd = document.getElementById('btnModeViewIndividuals');
  const btnTm = document.getElementById('btnModeViewTeams');
  if (btnInd && btnTm) {
    btnInd.className = `px-3.5 py-1.5 rounded-full text-xs font-bold ${!isTeamView ? 'bg-zinc-950 text-white' : 'border border-zinc-200 text-zinc-600'}`;
    btnTm.className = `${state.applicantData?.activity?.reg_mode === 'TEAM' ? '' : 'hidden '}px-3.5 py-1.5 rounded-full text-xs font-bold ${isTeamView ? 'bg-zinc-950 text-white' : 'border border-zinc-200 text-zinc-600'}`;
  }

  if (isTeamView) renderTeamsCards();
  else renderApplicantsTable();
}

function renderApplicantsTable() {
  const tbody = document.getElementById('applicantsTableBody');
  const regs = state.applicantData?.registrations || [];
  const totalRounds = (state.applicantData?.activity?.checkin_rounds || []).length || 1;
  const stFilter = document.getElementById('filterAppStatus')?.value || 'ALL';
  const lvFilter = document.getElementById('filterAppLevel')?.value || 'ALL';
  const q = (document.getElementById('searchApplicantInput')?.value || '').trim().toLowerCase();

  const filtered = regs.filter((r) => {
    if (stFilter !== 'ALL' && r.status !== stFilter) return false;
    if (lvFilter !== 'ALL' && r.level !== lvFilter) return false;
    if (q && !`${r.id} ${r.user_id} ${r.full_name} ${r.room_key} ${r.team_name}`.toLowerCase().includes(q)) return false;
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="py-10 text-center text-zinc-400">ไม่พบรายชื่อผู้สมัครตามเงื่อนไข</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((r) => {
      const checked = state.selectedRegIds.has(r.id) ? 'checked' : '';
      return `
        <tr class="hover:bg-zinc-50/80 transition">
          <td class="py-3 px-2"><input type="checkbox" data-select-reg="${escapeHTML(r.id)}" ${checked} class="accent-[#4C1D95]"></td>
          <td class="py-3 px-2 align-top">
            <p class="font-code font-extrabold text-zinc-950">${escapeHTML(r.id)}</p>
            <p class="text-[11px] text-zinc-400">${escapeHTML(formatThaiDate(r.created_at, true))}</p>
          </td>
          <td class="py-3 px-2 align-top">
            <p class="font-bold text-zinc-900">${escapeHTML(r.full_name)}</p>
            <p class="text-[11px] text-zinc-500 font-code">${escapeHTML(r.user_id)}${r.phone ? ` · ${escapeHTML(r.phone)}` : ''}</p>
          </td>
          <td class="py-3 px-2 align-top">
            <p class="font-semibold text-zinc-800">${escapeHTML(r.room_key || r.level || '-')}</p>
            ${r.team_name ? `<p class="text-[11px] text-[#4C1D95] font-bold">ทีม ${escapeHTML(r.team_name)}</p>` : ''}
          </td>
          <td class="py-3 px-2 align-top">
            <span class="inline-block px-2.5 py-0.5 rounded-full border font-bold text-[10px] ${STATUS_BADGE[r.status] || ''}">${escapeHTML(r.status)}</span>
            ${r.has_attachments ? '<span class="ml-1 text-[10px] text-[#4C1D95]" title="มีไฟล์แนบ"><i class="fa-solid fa-paperclip"></i></span>' : ''}
          </td>
          <td class="py-3 px-2 text-center align-top font-bold text-zinc-700">${r.checkin_count}/${totalRounds}</td>
          <td class="py-3 px-2 text-right align-top">
            <button type="button" data-inspect-reg="${escapeHTML(r.id)}" class="px-3 py-1.5 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-800 font-semibold transition">ตรวจรายละเอียด</button>
          </td>
        </tr>`;
    })
    .join('');
}

function renderTeamsCards() {
  const wrap = document.getElementById('teamsListWrap');
  const teams = state.applicantData?.teams || [];
  if (teams.length === 0) {
    wrap.innerHTML = '<p class="py-10 text-center text-xs text-zinc-400">ยังไม่มีทีมในกิจกรรมนี้</p>';
    return;
  }

  wrap.innerHTML = teams
    .map((t) => {
      const membersHtml = (t.members || [])
        .map(
          (m) => `<span class="px-2.5 py-1 rounded-xl bg-zinc-50 border border-zinc-200 text-[11px] font-semibold">${escapeHTML(m.full_name)} (${escapeHTML(m.room_key || m.user_id)})${m.member_role === 'RESERVE' ? ' [สำรอง]' : ''}</span>`
        )
        .join('');
      return `
        <div class="rounded-2xl border border-zinc-200 p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div class="flex items-center gap-2">
                <h4 class="font-extrabold text-sm text-zinc-950">${escapeHTML(t.team_name)}</h4>
                <span class="font-code text-[11px] text-[#4C1D95] font-bold">${escapeHTML(t.invite_code)}</span>
                <span class="px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${STATUS_BADGE[t.status] || ''}">${escapeHTML(t.status)}</span>
              </div>
              <p class="text-[11px] text-zinc-500">หัวหน้าทีม: ${escapeHTML(t.leader_name)} · สมาชิก ${(t.members || []).length} คน</p>
            </div>
            <button type="button" data-inspect-team="${escapeHTML(t.id)}" class="px-3.5 py-1.5 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs font-bold transition">ตรวจ/พิจารณาทั้งทีม</button>
          </div>
          <div class="flex flex-wrap gap-1.5">${membersHtml}</div>
        </div>`;
    })
    .join('');
}

function openApplicantInspector(reg, team = null) {
  state.inspectedReg = reg;
  state.inspectedTeam = team;
  const act = state.applicantData?.activity;
  const schema = act?.form_schema || [];
  const panel = document.getElementById('applicantInspectorPanel');
  const detailsEl = document.getElementById('inspApplicantDetails');

  document.getElementById('inspAttachmentViewer')?.classList.add('hidden');
  document.getElementById('inspAdminNoteInput').value = (team ? team.admin_note : reg?.admin_note) || '';

  const targetStatus = team ? team.status : reg?.status;
  document.getElementById('btnInspPromote')?.classList.toggle('hidden', targetStatus !== 'WAITLIST');
  document
    .querySelector('[data-insp-decision="APPROVE"]')
    ?.classList.toggle('hidden', !['PENDING_REVIEW', 'REVISION_REQUIRED'].includes(targetStatus));

  safeSetText(
    document.getElementById('inspApplicantTitle'),
    team
      ? `ทีม "${team.team_name}" (${team.invite_code}) · ${team.status}`
      : `${reg.full_name} (${reg.id}) · ${reg.status}`
  );

  const answers = (team ? team.answers : reg?.answers) || {};
  const answersHtml = schema.length > 0
    ? schema
        .map((f) => {
          const val = answers[f.id];
          if (f.type === 'file') {
            if (val && val.hasFile && reg) {
              return `<div class="flex items-center justify-between gap-2 py-1.5 border-b border-zinc-100">
                <span class="text-zinc-500 font-semibold">${escapeHTML(f.label)}</span>
                <button type="button" data-view-attach-reg="${escapeHTML(reg.id)}" data-view-attach-field="${escapeHTML(f.id)}" class="px-3 py-1 rounded-full bg-purple-50 text-[#4C1D95] border border-purple-200 font-bold text-[11px] hover:bg-[#4C1D95] hover:text-white transition">
                  <i class="fa-solid fa-eye mr-1"></i>เปิดดู (${escapeHTML(val.fileName)})
                </button>
              </div>`;
            }
            return `<div class="flex justify-between py-1.5 border-b border-zinc-100"><span class="text-zinc-500">${escapeHTML(f.label)}</span><span class="text-zinc-400">ไม่มีไฟล์ / ถูกล้างแล้ว</span></div>`;
          }
          const display = Array.isArray(val) ? val.join(', ') : String(val ?? '-');
          return `<div class="flex justify-between gap-3 py-1.5 border-b border-zinc-100"><span class="text-zinc-500 font-semibold">${escapeHTML(f.label)}</span><span class="font-bold text-zinc-900 text-right">${escapeHTML(display || '-')}</span></div>`;
        })
        .join('')
    : '<p class="text-zinc-400">ไม่มีคำถามเสริมในกิจกรรมนี้</p>';

  const profileHtml = team
    ? `<div class="bg-white rounded-2xl border border-zinc-200 p-4 space-y-2">
         <p class="font-extrabold text-zinc-900">รายชื่อสมาชิกในทีม (${(team.members || []).length} คน)</p>
         ${(team.members || [])
           .map((m) => `<p class="text-zinc-700">${escapeHTML(m.full_name)} (<span class="font-code">${escapeHTML(m.user_id)}</span> · ${escapeHTML(m.room_key || m.level)}) — <strong>${escapeHTML(m.member_role)}</strong></p>`)
           .join('')}
       </div>`
    : `<div class="bg-white rounded-2xl border border-zinc-200 p-4 space-y-1.5">
         <p><strong>รหัสประจำตัว:</strong> <span class="font-code">${escapeHTML(reg.user_id)}</span></p>
         <p><strong>ชั้น / ห้อง / แผน:</strong> ${escapeHTML(reg.room_key || reg.level)} · ${escapeHTML(reg.plan || '-')}</p>
         <p><strong>เบอร์ติดต่อ:</strong> ${escapeHTML(reg.phone || '-')}</p>
         <p><strong>อีเมล:</strong> ${escapeHTML(reg.user_email || '-')}</p>
         ${reg.team_name ? `<p><strong>ทีม:</strong> ${escapeHTML(reg.team_name)}</p>` : ''}
         <p><strong>เวลาสมัคร:</strong> ${escapeHTML(formatThaiDate(reg.created_at, true))}</p>
       </div>`;

  detailsEl.innerHTML = `${profileHtml}<div class="bg-white rounded-2xl border border-zinc-200 p-4 space-y-1">${answersHtml}</div>`;
  panel?.classList.remove('hidden');
  panel?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function openPrivateAttachment(regId, fieldId) {
  const viewer = document.getElementById('inspAttachmentViewer');
  const mediaBox = document.getElementById('inspAttachmentMediaBox');
  const labelEl = document.getElementById('inspAttachmentLabel');
  const openTab = document.getElementById('inspAttachmentOpenTab');

  viewer?.classList.remove('hidden');
  mediaBox.innerHTML = '<p class="py-6 text-xs text-zinc-400"><i class="fa-solid fa-circle-notch fa-spin mr-2 text-[#4C1D95]"></i>กำลังถอดรหัสลิงก์ส่วนตัว (หมดอายุใน 30 นาที)...</p>';

  const res = await callAdminApi({ action: 'adminGetAttachmentUrl', registrationId: regId, fieldId });
  if (res.status !== 'success' || !res.url) {
    mediaBox.innerHTML = `<p class="py-4 text-xs text-red-600">${escapeHTML(res.message || 'ไม่สามารถเปิดไฟล์แนบได้')}</p>`;
    return;
  }

  safeSetText(labelEl, `ไฟล์แนบ: ${res.fileName}`);
  openTab.href = res.url;

  if (String(res.mimeType).includes('pdf')) {
    mediaBox.innerHTML = `<iframe src="${escapeHTML(res.url)}" title="PDF Preview" class="w-full h-[460px] rounded-xl border border-zinc-200"></iframe>`;
  } else {
    mediaBox.innerHTML = `<img src="${escapeHTML(res.url)}" alt="${escapeHTML(res.fileName)}" class="max-h-96 rounded-xl border border-zinc-200 object-contain">`;
  }
}

function updateBulkBar() {
  const cnt = state.selectedRegIds.size;
  const bar = document.getElementById('bulkActionBar');
  bar?.classList.toggle('hidden', cnt === 0);
  safeSetText(document.getElementById('bulkSelectedCount'), `เลือก ${cnt} คน`);
}

async function exportFullExcel(btn) {
  if (!window.XLSX || !state.selectedApplicantEventId) return;
  await withBtnLock(
    btn,
    async () => {
      const res = await callAdminApi({ action: 'adminExportData', activityId: state.selectedApplicantEventId });
      if (res.status !== 'success') {
        showAdminToast(res.message || 'ส่งออกไม่สำเร็จ', 'error');
        return;
      }
      const wb = window.XLSX.utils.book_new();
      const summary = [
        { หัวข้อ: 'ชื่อกิจกรรม', ข้อมูล: res.activity.title },
        { หัวข้อ: 'ปีการศึกษา', ข้อมูล: res.activity.academic_year },
        { หัวข้อ: 'ผู้สมัครทั้งหมด', ข้อมูล: res.applicantRows.length },
        { หัวข้อ: 'จำนวนเช็กชื่อรวม (ครั้ง)', ข้อมูล: res.checkinRows.length },
        { หัวข้อ: 'ผู้ผ่านครบทุกรอบ (พร้อมออกเกียรติบัตร)', ข้อมูล: res.vaultReadyRows.length }
      ];
      window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(summary), 'สรุปภาพรวม');
      window.XLSX.utils.book_append_sheet(
        wb,
        window.XLSX.utils.json_to_sheet(res.applicantRows.length > 0 ? res.applicantRows : [{ หมายเหตุ: 'ไม่มีข้อมูล' }]),
        'รายชื่อผู้สมัคร'
      );
      if (res.teams.length > 0) {
        const teamSheet = res.teams.map((t, i) => ({
          ลำดับ: i + 1,
          ชื่อทีม: t.team_name,
          รหัสเชิญ: t.invite_code,
          หัวหน้าทีม: t.leader_name,
          สถานะ: t.status
        }));
        window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(teamSheet), 'รายชื่อทีม');
      }
      window.XLSX.utils.book_append_sheet(
        wb,
        window.XLSX.utils.json_to_sheet(res.checkinRows.length > 0 ? res.checkinRows : [{ หมายเหตุ: 'ยังไม่มีการเช็กชื่อ' }]),
        'ประวัติเช็กชื่อ'
      );
      window.XLSX.writeFile(wb, `MSTSC_Activity_${res.activity.id}_${Date.now()}.xlsx`);
      showAdminToast('ดาวน์โหลดไฟล์ Excel เรียบร้อยแล้ว', 'success');
    },
    'กำลังสร้าง Excel...'
  );
}

async function exportVaultReadyExcel(btn) {
  if (!window.XLSX || !state.selectedApplicantEventId) return;
  await withBtnLock(
    btn,
    async () => {
      const res = await callAdminApi({ action: 'adminExportData', activityId: state.selectedApplicantEventId });
      if (res.status !== 'success') return;
      if (!res.vaultReadyRows || res.vaultReadyRows.length === 0) {
        showAdminToast('ยังไม่มีผู้เข้าร่วมที่อนุมัติและเช็กชื่อครบทุกรอบ', 'info');
        return;
      }
      const wb = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(res.vaultReadyRows), 'SC_Vault_Import');
      window.XLSX.writeFile(wb, `SC_Vault_Ready_${res.activity.id}.xlsx`);
      showAdminToast(`ส่งออกรายชื่อพร้อมเข้า SC Vault จำนวน ${res.vaultReadyRows.length} คนแล้ว`, 'success');
    },
    'กำลังสร้างไฟล์...'
  );
}

async function printOfficialSignInA4(btn) {
  if (!state.selectedApplicantEventId) return;
  await withBtnLock(
    btn,
    async () => {
      const res = await callAdminApi({ action: 'adminExportData', activityId: state.selectedApplicantEventId });
      if (res.status !== 'success') return;
      const act = res.activity;
      const approved = (res.rawRegistrations || []).filter((r) => r.status === 'APPROVED');
      if (approved.length === 0) {
        showAdminToast('ยังไม่มีรายชื่อผู้สมัครที่อนุมัติแล้วสำหรับพิมพ์ใบเซ็นชื่อ', 'info');
        return;
      }

      const groupByTeam = act.reg_mode === 'TEAM';
      const groups = new Map();
      approved.forEach((r) => {
        const key = groupByTeam ? (r.team_name || 'ไม่ระบุทีม') : (r.room_key || r.level || 'อื่นๆ');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
      });

      const sectionsHtml = Array.from(groups.entries())
        .map(([grpName, items]) => {
          const rowsHtml = items
            .map(
              (r, i) => `
              <tr>
                <td style="text-align:center;">${i + 1}</td>
                <td style="text-align:center;font-family:'Fira Code',monospace;font-size:12px;">${escapeHTML(r.id)}</td>
                <td style="text-align:center;">${escapeHTML(r.user_id)}</td>
                <td>${escapeHTML(r.full_name)}</td>
                <td style="text-align:center;">${escapeHTML(r.room_key || r.level)}</td>
                <td></td>
                <td></td>
              </tr>`
            )
            .join('');
          return `
            <section class="page-block">
              <div class="doc-hdr">
                <img src="/logo.webp" alt="MSTSC" style="width:48px;height:48px;object-fit:contain;">
                <div>
                  <h1>ใบลงทะเบียนเข้าร่วมกิจกรรม — คณะกรรมการสภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี</h1>
                  <p>กิจกรรม: <strong>${escapeHTML(act.title)}</strong> · ปีการศึกษา ${escapeHTML(act.academic_year)} · กลุ่ม: <strong>${escapeHTML(grpName)}</strong> (${items.length} คน)</p>
                  <p>วันที่จัดงาน: ${escapeHTML(formatThaiDate(act.event_start_date))} · สถานที่: ${escapeHTML(act.location || '-')}</p>
                </div>
              </div>
              <table>
                <thead>
                  <tr>
                    <th style="width:6%;">ที่</th>
                    <th style="width:14%;">รหัสบัตร</th>
                    <th style="width:10%;">รหัส</th>
                    <th style="width:28%;">ชื่อ - นามสกุล</th>
                    <th style="width:10%;">ชั้น/ห้อง</th>
                    <th style="width:18%;">ลายมือชื่อ</th>
                    <th style="width:14%;">หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </section>`;
        })
        .join('');

      const printWin = window.open('', '_blank');
      if (!printWin) {
        showAdminToast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต Pop-up', 'error');
        return;
      }
      printWin.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"><title>ใบเซ็นชื่อ ${escapeHTML(act.title)}</title>
        <link rel="stylesheet" href="/fonts/fonts.css">
        <style>
          @page { size: A4 portrait; margin: 14mm; }
          body { font-family: 'TH Sarabun New', 'Sarabun', 'Anuphan', sans-serif; color: #111; margin: 0; font-size: 16px; }
          .page-block { page-break-after: always; }
          .page-block:last-child { page-break-after: auto; }
          .doc-hdr { display: flex; align-items: center; gap: 14px; border-bottom: 1.5px solid #222; padding-bottom: 10px; margin-bottom: 12px; }
          .doc-hdr h1 { margin: 0; font-size: 20px; line-height: 1.2; }
          .doc-hdr p { margin: 2px 0 0; font-size: 15px; }
          table { width: 100%; border-collapse: collapse; font-size: 15px; }
          th, td { border: 1px solid #333; padding: 5px 6px; }
          th { background: #F4F4F5; font-weight: 700; }
        </style></head><body>${sectionsHtml}</body></html>`);
      printWin.document.close();
      setTimeout(() => {
        printWin.focus();
        printWin.print();
      }, 450);
    },
    'กำลังเตรียมหน้าพิมพ์...'
  );
}

// =========================================================================
// TAB 3: ON-SITE CHECK-IN KIOSK (QR + BARCODE + USB + MANUAL)
// =========================================================================
function syncKioskRoundOptions() {
  const act = state.activities.find((a) => a.id === state.kioskEventId);
  const sel = document.getElementById('selectKioskRound');
  if (!sel) return;
  const rounds = act?.checkin_rounds?.length > 0 ? act.checkin_rounds : [{ round: 1, label: 'ลงทะเบียนเข้าร่วมกิจกรรม' }];
  sel.innerHTML = rounds.map((r) => `<option value="${Number(r.round)}">รอบที่ ${Number(r.round)}: ${escapeHTML(r.label)}</option>`).join('');
}

async function performKioskCheckIn(code, scanMethod = 'QR_TICKET') {
  const clean = String(code || '').trim();
  if (!clean || !state.kioskEventId) return;
  const roundNo = Number(document.getElementById('selectKioskRound')?.value) || 1;
  const banner = document.getElementById('kioskResultBanner');

  const res = await callAdminApi({
    action: 'kioskCheckIn',
    activityId: state.kioskEventId,
    code: clean,
    roundNo,
    scanMethod
  });

  if (!banner) return;
  banner.classList.remove('hidden');

  if (res.status === 'success') {
    banner.className = 'rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-5 space-y-1 text-emerald-950';
    banner.innerHTML = `
      <p class="text-sm font-extrabold flex items-center gap-2"><i class="fa-solid fa-circle-check text-emerald-600 text-lg"></i>${escapeHTML(res.message)}</p>
      <p class="text-xs">รหัส <span class="font-code font-bold">${escapeHTML(res.participant.user_id)}</span> · ${escapeHTML(res.participant.room_key || res.participant.level)}${res.participant.team_name ? ` · ทีม ${escapeHTML(res.participant.team_name)}` : ''} · เช็กชื่อครบ ${res.checkinCount}/${res.totalRounds} รอบ</p>`;
    state.kioskRecentScans.unshift({ ...res.checkin, participant: res.participant });
    renderKioskRecentList();
  } else if (res.status === 'already_checked_in') {
    banner.className = 'rounded-2xl border-2 border-amber-400 bg-amber-50 p-5 space-y-1 text-amber-950';
    banner.innerHTML = `<p class="text-sm font-extrabold flex items-center gap-2"><i class="fa-solid fa-triangle-exclamation text-amber-600 text-lg"></i>เช็กชื่อซ้ำในรอบเดิม</p><p class="text-xs">${escapeHTML(res.message)}</p>`;
  } else {
    banner.className = 'rounded-2xl border-2 border-red-300 bg-red-50 p-5 space-y-1 text-red-900';
    banner.innerHTML = `<p class="text-sm font-extrabold flex items-center gap-2"><i class="fa-solid fa-circle-xmark text-red-600 text-lg"></i>ไม่สามารถเช็กชื่อได้</p><p class="text-xs">${escapeHTML(res.message || 'ไม่พบข้อมูล')}</p>`;
  }

  const input = document.getElementById('inputKioskCode');
  if (input) {
    input.value = '';
    input.focus();
  }
}

async function performKioskManualLookup() {
  const kw = (document.getElementById('inputKioskCode')?.value || '').trim();
  const box = document.getElementById('kioskLookupResults');
  if (!kw || !state.kioskEventId || !box) return;

  const res = await callAdminApi({ action: 'kioskLookup', activityId: state.kioskEventId, keyword: kw });
  const matches = res.matches || [];
  if (matches.length === 0) {
    box.innerHTML = '<div class="mst-card p-6 text-center text-xs text-zinc-400">ไม่พบผู้สมัครที่ตรงกับคำค้นหานี้</div>';
    return;
  }

  box.innerHTML = matches
    .map(
      (m) => `
      <div class="mst-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="font-extrabold text-sm text-zinc-950">${escapeHTML(m.full_name)} <span class="font-code text-xs text-[#4C1D95]">${escapeHTML(m.id)}</span></p>
          <p class="text-xs text-zinc-500">รหัส ${escapeHTML(m.user_id)} · ${escapeHTML(m.room_key || m.level)} · สถานะ ${escapeHTML(m.status)}</p>
        </div>
        <button type="button" data-kiosk-checkin-code="${escapeHTML(m.id)}" class="px-5 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">เช็กชื่อคนนี้</button>
      </div>`
    )
    .join('');
}

function renderKioskRecentList() {
  const box = document.getElementById('kioskRecentList');
  safeSetText(document.getElementById('kioskSessionCount'), `${state.kioskRecentScans.length} รายการ`);
  if (!box || state.kioskRecentScans.length === 0) return;
  const canUndo = (ROLE_WEIGHT[state.admin?.role] || 0) >= ROLE_WEIGHT.EVENT_MANAGER;

  box.innerHTML = state.kioskRecentScans
    .slice(0, 30)
    .map(
      (item) => `
      <div class="py-2.5 flex items-center justify-between gap-2">
        <div>
          <p class="font-bold text-zinc-900">${escapeHTML(item.participant.full_name)} <span class="font-code text-zinc-400">(${escapeHTML(item.participant.user_id)})</span></p>
          <p class="text-[11px] text-zinc-500">${escapeHTML(item.round_label)} · ${escapeHTML(item.checked_in_at)}</p>
        </div>
        ${canUndo ? `<button type="button" data-undo-checkin="${escapeHTML(item.id)}" class="px-2.5 py-1 rounded-full border border-red-200 bg-red-50 text-red-700 text-[10px] font-bold">ยกเลิก</button>` : ''}
      </div>`
    )
    .join('');
}

async function toggleKioskCamera() {
  if (state.cameraActive) {
    await stopKioskCamera();
    return;
  }
  if (!window.Html5Qrcode) {
    showAdminToast('กำลังโหลดโมดูลกล้อง กรุณาลองอีกครั้ง', 'error');
    return;
  }
  const wrap = document.getElementById('kioskCameraWrap');
  wrap?.classList.remove('hidden');
  state.scannerInstance = new window.Html5Qrcode('kioskQrReader');
  try {
    await state.scannerInstance.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 250, height: 150 } },
      async (decodedText) => {
        const clean = String(decodedText || '').trim();
        await stopKioskCamera();
        const method = /^ACT-/i.test(clean) ? 'QR_TICKET' : 'BARCODE_ID';
        await performKioskCheckIn(clean, method);
      }
    );
    state.cameraActive = true;
    document.getElementById('btnToggleKioskCamera').innerHTML = '<i class="fa-solid fa-video-slash"></i><span>ปิดกล้อง</span>';
  } catch {
    wrap?.classList.add('hidden');
    showAdminToast('ไม่สามารถเปิดกล้องได้ กรุณาอนุญาตสิทธิ์กล้องในเบราว์เซอร์', 'error');
  }
}

async function stopKioskCamera() {
  if (state.scannerInstance && state.cameraActive) {
    await state.scannerInstance.stop().catch(() => {});
    state.scannerInstance.clear();
  }
  state.cameraActive = false;
  document.getElementById('kioskCameraWrap')?.classList.add('hidden');
  const btn = document.getElementById('btnToggleKioskCamera');
  if (btn) btn.innerHTML = '<i class="fa-solid fa-camera"></i><span>เปิดกล้องสแกน QR / บาร์โค้ด</span>';
}

// =========================================================================
// TAB 4: RBAC STAFF & AUDIT LOGS
// =========================================================================
function renderStaffRolesList() {
  const box = document.getElementById('staffRolesListBox');
  if (!box) return;
  if (state.staffRoles.length === 0) {
    box.innerHTML = '<p class="py-3 text-zinc-400">ยังไม่มีรายชื่อทีมงานเพิ่มเติม (ผู้ดูแลหลักจากระบบกลางเข้าได้อัตโนมัติ)</p>';
    return;
  }
  const actMap = new Map(state.activities.map((a) => [a.id, a.title]));
  box.innerHTML = state.staffRoles
    .map(
      (st) => `
      <div class="py-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="font-bold text-zinc-900">${escapeHTML(st.email)}</p>
          <p class="text-[11px] text-zinc-500">สิทธิ์: <strong>${escapeHTML(st.role)}</strong> · ขอบเขต: ${escapeHTML(st.activity_id === '*' ? 'ทุกกิจกรรม (*)' : actMap.get(st.activity_id) || st.activity_id)}</p>
        </div>
        <button type="button" data-rm-staff-email="${escapeHTML(st.email)}" data-rm-staff-scope="${escapeHTML(st.activity_id)}" class="px-3 py-1 rounded-full border border-red-200 bg-red-50 hover:bg-red-600 hover:text-white text-red-700 font-semibold transition">ลบ</button>
      </div>`
    )
    .join('');
}

function renderAuditLogsList() {
  const box = document.getElementById('auditLogsContainer');
  if (!box) return;
  if (state.auditLogs.length === 0) {
    box.innerHTML = '<p class="py-4 text-zinc-400">ยังไม่มีบันทึกประวัติการทำงาน</p>';
    return;
  }
  box.innerHTML = state.auditLogs
    .map(
      (l) => `
      <div class="py-2.5 flex flex-wrap justify-between gap-2">
        <div>
          <span class="font-code font-bold text-[#4C1D95]">${escapeHTML(l.action)}</span>
          <span class="text-zinc-600 ml-1">${escapeHTML(l.target_id)} ${l.detail ? `— ${escapeHTML(l.detail)}` : ''}</span>
        </div>
        <span class="text-[11px] text-zinc-400">${escapeHTML(l.actor_email)} · ${escapeHTML(l.created_at)}</span>
      </div>`
    )
    .join('');
}

// =========================================================================
// EVENT DELEGATION & BOOTSTRAP
// =========================================================================
document.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) {
    switchTab(tabBtn.dataset.tab);
    return;
  }

  const wizJump = e.target.closest('[data-wiz-jump]');
  if (wizJump) {
    setWizardStep(Number(wizJump.dataset.wizJump));
    return;
  }

  const openApps = e.target.closest('[data-open-applicants]');
  if (openApps) {
    state.selectedApplicantEventId = openApps.dataset.openApplicants;
    document.getElementById('selectApplicantEvent').value = state.selectedApplicantEventId;
    switchTab('applicants');
    return;
  }

  const openKiosk = e.target.closest('[data-open-kiosk]');
  if (openKiosk) {
    state.kioskEventId = openKiosk.dataset.openKiosk;
    document.getElementById('selectKioskEvent').value = state.kioskEventId;
    syncKioskRoundOptions();
    switchTab('kiosk');
    return;
  }

  const editEv = e.target.closest('[data-edit-event]');
  if (editEv) {
    const found = state.activities.find((a) => a.id === editEv.dataset.editEvent);
    if (found) openEventWizard(found);
    return;
  }

  const cloneEv = e.target.closest('[data-clone-event]');
  if (cloneEv) {
    await withBtnLock(
      cloneEv,
      async () => {
        const res = await callAdminApi({ action: 'adminCloneActivity', sourceActivityId: cloneEv.dataset.cloneEvent });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') await loadDashboard();
      },
      '...'
    );
    return;
  }

  const delEv = e.target.closest('[data-del-event]');
  if (delEv) {
    const id = delEv.dataset.delEvent;
    if (!checkTwoStepConfirm(`del_ev_${id}`, delEv, 'ยืนยันลบ?')) return;
    await withBtnLock(
      delEv,
      async () => {
        const res = await callAdminApi({ action: 'adminDeleteActivity', activityId: id });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') await loadDashboard();
      },
      '...'
    );
    return;
  }

  // Wizard Rounds & Dynamic Fields
  const delRound = e.target.closest('[data-del-round]');
  if (delRound) {
    state.wizardRounds.splice(Number(delRound.dataset.delRound), 1);
    renderWizardRounds();
    return;
  }

  const delFld = e.target.closest('[data-del-field]');
  if (delFld) {
    state.wizardFields.splice(Number(delFld.dataset.delField), 1);
    renderDynFieldsEditor();
    renderDynFieldsPreview();
    return;
  }

  const mvFld = e.target.closest('[data-move-field]');
  if (mvFld) {
    const idx = Number(mvFld.dataset.moveField);
    const dir = Number(mvFld.dataset.dir);
    const target = idx + dir;
    if (target >= 0 && target < state.wizardFields.length) {
      [state.wizardFields[idx], state.wizardFields[target]] = [state.wizardFields[target], state.wizardFields[idx]];
      renderDynFieldsEditor();
      renderDynFieldsPreview();
    }
    return;
  }

  // Applicant Inspector & Reviews
  const inspRegBtn = e.target.closest('[data-inspect-reg]');
  if (inspRegBtn) {
    const reg = (state.applicantData?.registrations || []).find((r) => r.id === inspRegBtn.dataset.inspectReg);
    if (reg) openApplicantInspector(reg, null);
    return;
  }

  const inspTeamBtn = e.target.closest('[data-inspect-team]');
  if (inspTeamBtn) {
    const tm = (state.applicantData?.teams || []).find((t) => t.id === inspTeamBtn.dataset.inspectTeam);
    const leaderReg = (state.applicantData?.registrations || []).find((r) => r.team_id === tm?.id);
    if (tm) openApplicantInspector(leaderReg || null, tm);
    return;
  }

  const attachBtn = e.target.closest('[data-view-attach-reg]');
  if (attachBtn) {
    await openPrivateAttachment(attachBtn.dataset.viewAttachReg, attachBtn.dataset.viewAttachField);
    return;
  }

  const inspDecBtn = e.target.closest('[data-insp-decision]');
  if (inspDecBtn) {
    const decision = inspDecBtn.dataset.inspDecision;
    const note = document.getElementById('inspAdminNoteInput').value.trim();
    if (decision === 'REVISION' && !note) {
      showAdminToast('กรุณาระบุเหตุผลในช่องหมายเหตุเพื่อให้ผู้สมัครทราบว่าต้องแก้จุดใด', 'error');
      return;
    }
    if (decision === 'REJECT' && !checkTwoStepConfirm('insp_reject', inspDecBtn, 'กดซ้ำเพื่อปฏิเสธ')) return;
    await withBtnLock(
      inspDecBtn,
      async () => {
        const res = await callAdminApi({
          action: 'adminReviewRegistration',
          ...(state.inspectedTeam
            ? { teamId: state.inspectedTeam.id }
            : { registrationIds: [state.inspectedReg.id] }),
          decision,
          note
        });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          await loadApplicantsForEvent(state.selectedApplicantEventId);
        }
      },
      '...'
    );
    return;
  }

  const bulkDecBtn = e.target.closest('[data-bulk-decision]');
  if (bulkDecBtn) {
    const decision = bulkDecBtn.dataset.bulkDecision;
    if (decision === 'REJECT' && !checkTwoStepConfirm('bulk_reject', bulkDecBtn, 'กดซ้ำเพื่อปฏิเสธทั้งหมด')) return;
    await withBtnLock(
      bulkDecBtn,
      async () => {
        const res = await callAdminApi({
          action: 'adminReviewRegistration',
          registrationIds: Array.from(state.selectedRegIds),
          decision,
          note: ''
        });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          await loadApplicantsForEvent(state.selectedApplicantEventId);
        }
      },
      'กำลังบันทึก...'
    );
    return;
  }

  // Kiosk manual check-in & undo
  const kioskQuickBtn = e.target.closest('[data-kiosk-checkin-code]');
  if (kioskQuickBtn) {
    await performKioskCheckIn(kioskQuickBtn.dataset.kioskCheckinCode, 'MANUAL_SEARCH');
    return;
  }

  const undoCkBtn = e.target.closest('[data-undo-checkin]');
  if (undoCkBtn) {
    const id = undoCkBtn.dataset.undoCheckin;
    if (!checkTwoStepConfirm(`undo_ck_${id}`, undoCkBtn, 'ยืนยัน?')) return;
    const res = await callAdminApi({ action: 'kioskUndoCheckIn', checkinId: id });
    showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
    if (res.status === 'success') {
      state.kioskRecentScans = state.kioskRecentScans.filter((x) => x.id !== id);
      renderKioskRecentList();
    }
    return;
  }

  // Staff remove
  const rmStaff = e.target.closest('[data-rm-staff-email]');
  if (rmStaff) {
    const email = rmStaff.dataset.rmStaffEmail;
    const scope = rmStaff.dataset.rmStaffScope;
    if (!checkTwoStepConfirm(`rm_st_${email}_${scope}`, rmStaff, 'ยืนยันลบ?')) return;
    const res = await callAdminApi({ action: 'adminManageStaff', subAction: 'remove', email, activityId: scope });
    showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
    if (res.status === 'success') {
      state.staffRoles = res.staffRoles || [];
      renderStaffRolesList();
    }
  }
});

document.addEventListener('input', (e) => {
  if (e.target.dataset.roundIdx !== undefined) {
    state.wizardRounds[Number(e.target.dataset.roundIdx)].label = e.target.value;
    return;
  }
  if (e.target.dataset.fldIdx !== undefined) {
    const idx = Number(e.target.dataset.fldIdx);
    const key = e.target.dataset.fldKey;
    const f = state.wizardFields[idx];
    if (!f) return;
    if (key === 'options') {
      f.options = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (key === 'maxSizeMb') {
      f.maxSizeMb = Number(e.target.value) || 5;
    } else if (key !== 'required') {
      f[key] = e.target.value;
    }
    renderDynFieldsPreview();
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.dataset.fldIdx !== undefined) {
    const idx = Number(e.target.dataset.fldIdx);
    const key = e.target.dataset.fldKey;
    const f = state.wizardFields[idx];
    if (!f) return;
    if (key === 'required') f.required = e.target.checked;
    else if (key === 'type') {
      f.type = e.target.value;
      renderDynFieldsEditor();
    }
    renderDynFieldsPreview();
    return;
  }

  if (e.target.dataset.selectReg !== undefined) {
    const id = e.target.dataset.selectReg;
    if (e.target.checked) state.selectedRegIds.add(id);
    else state.selectedRegIds.delete(id);
    updateBulkBar();
    return;
  }

  if (e.target.id === 'wizCoverFile') {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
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
      const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const b64 = c.toDataURL('image/jpeg', 0.85);
      showAdminToast('กำลังอัปโหลดรูปหน้าปก...', 'info');
      const res = await callAdminApi({ action: 'adminUploadCover', imageBase64: b64, mimeType: 'image/jpeg' });
      if (res.status === 'success' && res.url) {
        document.getElementById('wizCoverUrl').value = res.rawUrl || res.url;
        document.getElementById('wizCoverPreview').src = res.url;
        document.getElementById('wizCoverPreviewWrap').classList.remove('hidden');
        showAdminToast('อัปโหลดรูปหน้าปกเรียบร้อยแล้ว', 'success');
      } else {
        showAdminToast(res.message || 'อัปโหลดไม่สำเร็จ', 'error');
      }
    } catch {
      showAdminToast('ไม่สามารถอ่านไฟล์ภาพได้', 'error');
    }
  }
});

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();

  document.getElementById('btnAdminRefresh')?.addEventListener('click', () => loadDashboard(true));
  document.getElementById('btnAdminLogout')?.addEventListener('click', async () => {
    const confirmed = await showConfirmDialog({
      title: 'ยืนยันการออกจากระบบ',
      message: 'คุณต้องการออกจากระบบจัดการกิจกรรมและชมรมใช่หรือไม่?'
    });
    if (!confirmed) return;
    AdminSSO.clearSession();
    showLoginScreen();
  });

  // Wizard Controls
  document.getElementById('btnOpenNewWizard')?.addEventListener('click', () => openEventWizard(null));
  document.getElementById('btnWizardBackToEvents')?.addEventListener('click', () => switchTab('events'));
  document.getElementById('btnWizPrev')?.addEventListener('click', () => setWizardStep(state.wizardStep - 1));
  document.getElementById('btnWizNext')?.addEventListener('click', () => setWizardStep(state.wizardStep + 1));
  document.getElementById('wizRegMode')?.addEventListener('change', syncWizardTeamBox);
  document.getElementById('wizEligType')?.addEventListener('change', syncWizardEligBoxes);
  document.getElementById('btnClearWizCover')?.addEventListener('click', () => {
    document.getElementById('wizCoverUrl').value = '';
    document.getElementById('wizCoverFile').value = '';
    document.getElementById('wizCoverPreviewWrap')?.classList.add('hidden');
  });
  document.getElementById('btnAddCheckinRound')?.addEventListener('click', () => {
    state.wizardRounds.push({ round: state.wizardRounds.length + 1, label: '' });
    renderWizardRounds();
  });
  document.getElementById('btnAddDynField')?.addEventListener('click', () => {
    state.wizardFields.push({
      id: `f_${Date.now().toString(36)}`,
      label: '',
      type: 'text',
      required: false,
      placeholder: '',
      options: [],
      maxSizeMb: 5
    });
    renderDynFieldsEditor();
    renderDynFieldsPreview();
  });
  document.getElementById('eventWizardForm')?.addEventListener('submit', handleSaveWizard);

  // Applicant Controls
  document.getElementById('selectApplicantEvent')?.addEventListener('change', (ev) => loadApplicantsForEvent(ev.target.value));
  document.getElementById('btnModeViewIndividuals')?.addEventListener('click', () => {
    state.applicantViewMode = 'INDIVIDUAL';
    renderApplicantsView();
  });
  document.getElementById('btnModeViewTeams')?.addEventListener('click', () => {
    state.applicantViewMode = 'TEAM';
    renderApplicantsView();
  });
  document.getElementById('filterAppStatus')?.addEventListener('change', renderApplicantsTable);
  document.getElementById('filterAppLevel')?.addEventListener('change', renderApplicantsTable);
  document.getElementById('searchApplicantInput')?.addEventListener('input', renderApplicantsTable);
  document.getElementById('btnCloseApplicantInspector')?.addEventListener('click', () => {
    document.getElementById('applicantInspectorPanel')?.classList.add('hidden');
  });
  document.getElementById('chkSelectAllApplicants')?.addEventListener('change', (ev) => {
    document.querySelectorAll('[data-select-reg]').forEach((chk) => {
      chk.checked = ev.target.checked;
      if (ev.target.checked) state.selectedRegIds.add(chk.dataset.selectReg);
      else state.selectedRegIds.delete(chk.dataset.selectReg);
    });
    updateBulkBar();
  });

  document.getElementById('btnExportExcelFull')?.addEventListener('click', (ev) => exportFullExcel(ev.currentTarget));
  document.getElementById('btnExportVault')?.addEventListener('click', (ev) => exportVaultReadyExcel(ev.currentTarget));
  document.getElementById('btnPrintSignInA4')?.addEventListener('click', (ev) => printOfficialSignInA4(ev.currentTarget));

  // Kiosk Controls
  document.getElementById('selectKioskEvent')?.addEventListener('change', (ev) => {
    state.kioskEventId = ev.target.value;
    syncKioskRoundOptions();
  });
  document.getElementById('btnToggleKioskCamera')?.addEventListener('click', toggleKioskCamera);
  document.getElementById('kioskScanForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const code = (document.getElementById('inputKioskCode')?.value || '').trim();
    const method = /^ACT-/i.test(code) ? 'QR_TICKET' : /^\d{5,}$/.test(code) ? 'BARCODE_ID' : 'MANUAL_SEARCH';
    await performKioskCheckIn(code, method);
  });
  document.getElementById('btnKioskManualLookup')?.addEventListener('click', performKioskManualLookup);

  // Settings, RBAC & PDPA Controls
  document.getElementById('staffRoleForm')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await withBtnLock(
      document.getElementById('btnAddStaffRole'),
      async () => {
        const res = await callAdminApi({
          action: 'adminManageStaff',
          subAction: 'upsert',
          email: document.getElementById('staffEmailInput').value.trim().toLowerCase(),
          role: document.getElementById('staffRoleSelect').value,
          activityId: document.getElementById('staffScopeSelect').value
        });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          state.staffRoles = res.staffRoles || [];
          document.getElementById('staffEmailInput').value = '';
          renderStaffRolesList();
        }
      },
      '...'
    );
  });

  document.getElementById('btnRunPdpaPurge')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (!checkTwoStepConfirm('pdpa_purge_act', btn, 'กดซ้ำเพื่อล้างเอกสาร PDPA')) return;
    await withBtnLock(
      btn,
      async () => {
        const res = await callAdminApi({ action: 'adminPurgeExpiredPdpa' });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
      },
      'กำลังล้างข้อมูล...'
    );
  });

  document.getElementById('btnReloadAudit')?.addEventListener('click', async () => {
    const res = await callAdminApi({ action: 'adminGetAuditLogs', limit: 80 });
    if (res.status === 'success') {
      state.auditLogs = res.logs || [];
      renderAuditLogsList();
      showAdminToast('รีโหลด Audit Log แล้ว', 'success');
    }
  });

  if (AdminSSO.getSession()) {
    loadDashboard();
  } else {
    showLoginScreen();
  }
});