import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';
import { showConfirmDialog } from '../utils/ui-helpers.js';

const SHOP_API = ENV_CONFIG.ENDPOINTS.SHOP || '/api/gateway?service=shop';

const state = {
  admin: null,
  settings: null,
  products: [],
  variants: [],
  orders: [],
  staffRoles: [],
  auditLogs: [],
  parsedStatementRows: [],
  inspectedOrderId: '',
  pendingProdImageBase64: '',
  editingGallery: [],
  editingSizeChart: [],
  editingBanners: [],
  editingVariantByProduct: new Map(),
  slipUrlCache: new Map(),
  scannerInstance: null,
  cameraActive: false,
  loadingDashboard: false,
  confirmArmed: { key: '', expiresAt: 0 }
};

const STATUS_BADGE_MAP = {
  PENDING_PAYMENT: 'bg-amber-50 text-amber-800 border-amber-200',
  AI_PASSED: 'bg-blue-50 text-blue-800 border-blue-200',
  MANUAL_REVIEW: 'bg-purple-50 text-[#4C1D95] border-purple-200',
  BANK_VERIFIED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  COMPLETED: 'bg-zinc-100 text-zinc-700 border-zinc-200',
  CANCELLED: 'bg-red-50 text-red-700 border-red-200',
  EXPIRED: 'bg-zinc-50 text-zinc-500 border-zinc-200'
};

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function safeImageUrl(url) {
  const s = String(url || '').trim();
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^https:\/\//i.test(s)) return s;
  if (/^data:image\/(?:jpeg|png|webp);base64,/i.test(s)) return s;
  return '/logo.webp';
}

function formatThaiTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return (
    new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      day: '2-digit',
      month: 'short',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(d) + ' น.'
  );
}

function showAdminToast(message, type = 'info') {
  const box = document.getElementById('adminToast');
  const icon = document.getElementById('adminToastIcon');
  const text = document.getElementById('adminToastText');
  const styles = {
    success: { cls: 'bg-zinc-950 border-zinc-800 text-white', icon: 'fa-circle-check text-emerald-400' },
    error: { cls: 'bg-red-50 border-red-200 text-red-900', icon: 'fa-triangle-exclamation text-red-600' },
    info: { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info text-[#4C1D95]' }
  }[type] || { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info' };

  box.className = `fixed top-5 right-5 z-50 max-w-sm px-4 py-3 rounded-2xl shadow-lg border text-xs font-semibold flex items-center gap-2.5 ${styles.cls}`;
  icon.className = `fa-solid ${styles.icon}`;
  text.textContent = message;
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.add('hidden'), 3800);
}

// ล็อกปุ่มเฉพาะช่วงทำงานและคืนสถานะเสมอ (ป้องกันปุ่มค้างและกดซ้ำ)
async function withBtnLock(btn, fn, loadingText = 'กำลังดำเนินการ...') {
  if (!btn || btn.dataset.busy === '1') return;
  btn.dataset.busy = '1';
  const origHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin mr-1"></i><span>${escapeHtml(loadingText)}</span>`;
  try {
    return await fn();
  } finally {
    delete btn.dataset.busy;
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
}

// ยืนยันการลบ/ปฏิเสธ 2 จังหวะบนปุ่มเดียว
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
    const origHtml = btnEl.dataset.origHtml || btnEl.innerHTML;
    btnEl.dataset.origHtml = origHtml;
    btnEl.textContent = confirmText;
    btnEl.classList.add('!bg-red-600', '!text-white', '!border-red-600');
    setTimeout(() => {
      if (state.confirmArmed.key === key && Date.now() >= state.confirmArmed.expiresAt) {
        btnEl.innerHTML = origHtml;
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
  const { data } = await ApiClient.postGateway(SHOP_API, payload, { idToken });
  if (data.isSessionExpired) {
    AdminSSO.clearSession();
    showLoginScreen(data.message || 'เซสชันหมดอายุ');
    throw new Error('Session expired');
  }
  return data;
}

function showLoginScreen(errMsg = '') {
  document.getElementById('adminApp').classList.add('hidden');
  document.getElementById('adminLoginScreen').classList.remove('hidden');
  const errEl = document.getElementById('adminLoginError');
  if (errMsg) {
    errEl.textContent = errMsg;
    errEl.classList.remove('hidden');
  } else {
    errEl.classList.add('hidden');
  }
  mountGoogleLogin();
}

function mountGoogleLogin() {
  const container = document.getElementById('adminGoogleBtn');
  const rendered = AdminSSO.renderGoogleButton(container, {
    onSuccess: () => loadDashboard(),
    onError: (err) => showLoginScreen(err?.message || 'เข้าสู่ระบบไม่สำเร็จ')
  });
  if (!rendered) setTimeout(mountGoogleLogin, 350);
}

function switchTab(tabName) {
  ['kiosk', 'orders', 'reconcile', 'products', 'settings'].forEach((t) => {
    document.getElementById(`tab-${t}`)?.classList.toggle('hidden', t !== tabName);
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  if (tabName === 'kiosk') {
    document.getElementById('inputKioskSearch')?.focus();
  } else {
    stopCameraScanner();
  }
}

async function loadDashboard(silentToast = false) {
  if (state.loadingDashboard) return;
  state.loadingDashboard = true;
  const refBtn = document.getElementById('btnAdminRefresh');
  const refIcon = refBtn?.querySelector('i');
  if (refIcon) refIcon.classList.add('fa-spin');

  try {
    const data = await callAdminApi({ action: 'adminGetDashboard' });
    if (data.status !== 'success') {
      showLoginScreen(data.message || 'บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลร้านค้า');
      return;
    }

    state.admin = data.admin;
    state.settings = data.settings || {};
    state.products = data.products || [];
    state.variants = data.variants || [];
    state.orders = data.orders || [];
    state.staffRoles = data.staffRoles || [];
    state.auditLogs = data.auditLogs || [];

    document.getElementById('adminLoginScreen').classList.add('hidden');
    document.getElementById('adminApp').classList.remove('hidden');
    document.getElementById('adminRoleBadge').textContent = state.admin.role;
    document.getElementById('adminEmailLabel').textContent = state.admin.email;

    const role = state.admin.role;
    document.querySelectorAll('[data-tab][data-role]').forEach((btn) => {
      const req = btn.dataset.role;
      const allowed = role === 'SUPER_ADMIN' || (req === 'FINANCE' && role === 'FINANCE');
      btn.classList.toggle('hidden', !allowed);
    });

    renderOrderStats();
    renderOrdersTable();
    renderAdminProducts();
    renderSettingsForm();
    renderStaffList();
    renderAuditLogs();

    const defaultTab = role === 'PICKUP' ? 'kiosk' : 'orders';
    const anyActive = document.querySelector('[data-tab].active:not(.hidden)');
    switchTab(anyActive ? anyActive.dataset.tab : defaultTab);
    if (silentToast) showAdminToast('อัปเดตข้อมูลล่าสุดแล้ว', 'success');
  } catch (err) {
    if (err.message !== 'Session expired') {
      showAdminToast('โหลดข้อมูลแดชบอร์ดไม่สำเร็จ กรุณาลองใหม่', 'error');
    }
  } finally {
    state.loadingDashboard = false;
    if (refIcon) refIcon.classList.remove('fa-spin');
  }
}

// =========================================================================
// ORDERS & ON-DEMAND SLIP INSPECTOR
// =========================================================================
function renderOrderStats() {
  const box = document.getElementById('orderStatsCards');
  const orders = state.orders;
  const verifiedRevenue = orders
    .filter((o) => ['BANK_VERIFIED', 'COMPLETED'].includes(o.status))
    .reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
  const pendingReview = orders.filter((o) => ['MANUAL_REVIEW', 'AI_PASSED'].includes(o.status)).length;
  const readyPickup = orders.filter((o) => o.status === 'BANK_VERIFIED').length;
  const completed = orders.filter((o) => o.status === 'COMPLETED').length;

  const badge = document.getElementById('pendingOrdersTabBadge');
  if (badge) {
    badge.textContent = String(pendingReview);
    badge.classList.toggle('hidden', pendingReview === 0);
  }

  const cards = [
    { label: 'ยอดเงินเข้าจริง (Verified)', val: `${verifiedRevenue.toLocaleString()} บาท`, color: 'text-emerald-700' },
    { label: 'รอตรวจสลิป / กระทบยอด', val: `${pendingReview} ออเดอร์`, color: 'text-amber-700' },
    { label: 'พร้อมจ่ายสินค้า', val: `${readyPickup} ออเดอร์`, color: 'text-[#4C1D95]' },
    { label: 'ส่งมอบแล้ว', val: `${completed} ออเดอร์`, color: 'text-zinc-900' }
  ];
  box.innerHTML = cards
    .map(
      (c) => `
      <div class="mst-card p-4">
        <p class="text-[11px] font-semibold text-zinc-500">${c.label}</p>
        <p class="text-xl font-extrabold mt-1 ${c.color}">${c.val}</p>
      </div>`
    )
    .join('');
}

function renderOrdersTable() {
  const tbody = document.getElementById('ordersTableBody');
  const statusFilter = document.getElementById('filterOrderStatus').value;
  const q = document.getElementById('searchOrderInput').value.trim().toLowerCase();

  const filtered = state.orders.filter((o) => {
    if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
    if (q) {
      const hay = `${o.id} ${o.buyer_std_id} ${o.buyer_name} ${o.buyer_class}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById('ordersCountBadge').textContent = `แสดง ${filtered.length} / ${state.orders.length} รายการ`;

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="py-10 text-center text-zinc-400">ไม่พบรายการคำสั่งซื้อ</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((o) => {
      const itemsText = (o.items || []).map((i) => `${i.product_name} (${i.variant_label}) ×${i.qty}`).join(', ');
      const badgeCls = STATUS_BADGE_MAP[o.status] || 'bg-zinc-100 text-zinc-700 border-zinc-200';
      return `
        <tr class="hover:bg-zinc-50/80 transition">
          <td class="py-3 px-2 align-top">
            <p class="font-extrabold text-zinc-950">${escapeHtml(o.id)}</p>
            <p class="text-[11px] text-zinc-400">${escapeHtml(formatThaiTime(o.created_at))}</p>
          </td>
          <td class="py-3 px-2 align-top">
            <p class="font-bold text-zinc-800">${escapeHtml(o.buyer_name)}</p>
            <p class="text-[11px] text-zinc-500">รหัส ${escapeHtml(o.buyer_std_id)} · ${escapeHtml(o.buyer_class || '-')}</p>
          </td>
          <td class="py-3 px-2 align-top max-w-xs text-zinc-600">${escapeHtml(itemsText)}</td>
          <td class="py-3 px-2 align-top text-right">
            <p class="font-extrabold text-zinc-950">${Number(o.total_amount).toLocaleString()} ฿</p>
            ${Number(o.shipping_fee || 0) > 0 ? `<p class="text-[10px] text-zinc-400">รวมค่าส่ง ${Number(o.shipping_fee).toLocaleString()} ฿</p>` : ''}
          </td>
          <td class="py-3 px-2 align-top">
            <span class="inline-block px-2.5 py-0.5 rounded-full border font-bold text-[10px] ${badgeCls}">${escapeHtml(o.status)}</span>
            <p class="text-[11px] text-zinc-500 mt-1 max-w-[220px]">${escapeHtml(o.ai_note || '-')}</p>
          </td>
          <td class="py-3 px-2 align-top text-right">
            <button type="button" data-inspect-order="${escapeHtml(o.id)}" class="px-3 py-1.5 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-800 font-semibold transition">
              <i class="fa-solid ${o.has_slip ? 'fa-receipt text-[#4C1D95]' : 'fa-eye text-zinc-400'} mr-1"></i>${o.has_slip ? 'ตรวจสลิป' : 'รายละเอียด'}
            </button>
          </td>
        </tr>`;
    })
    .join('');
}

async function openSlipInspector(orderId) {
  const o = state.orders.find((item) => item.id === orderId);
  if (!o) return;
  state.inspectedOrderId = orderId;

  const panel = document.getElementById('slipInspectorPanel');
  const imgEl = document.getElementById('inspectorSlipImg');
  const loaderEl = document.getElementById('inspectorSlipLoader');
  const noSlipEl = document.getElementById('inspectorNoSlip');

  document.getElementById('inspectorTitle').textContent = `ออเดอร์ ${o.id} · ยอด ${Number(o.total_amount).toLocaleString()} บาท`;
  document.getElementById('inspectorNote').value = '';
  const itemsList = (o.items || []).map((i) => `${i.product_name} (${i.variant_label}) ×${i.qty}`).join(' · ');
  document.getElementById('inspectorMeta').innerHTML = `
    <p><strong>ผู้ซื้อ:</strong> ${escapeHtml(o.buyer_name)} (รหัส ${escapeHtml(o.buyer_std_id)} · ${escapeHtml(o.buyer_class || '-')}) ${o.buyer_phone ? `· โทร ${escapeHtml(o.buyer_phone)}` : ''}</p>
    <p><strong>รายการ:</strong> ${escapeHtml(itemsList || '-')}</p>
    ${o.delivery_method === 'SHIPPING' ? `<p><strong>จัดส่งพัสดุ (ค่าส่ง ${Number(o.shipping_fee || 0).toLocaleString()} บาท):</strong> ${escapeHtml(o.shipping_address || '-')}</p>` : '<p><strong>วิธีรับสินค้า:</strong> รับที่ห้องสภานักเรียน</p>'}
    <p><strong>เวลาโอนบนสลิป:</strong> ${escapeHtml(o.slip_transfer_at || '-')} · <strong>ผู้โอน:</strong> ${escapeHtml(o.slip_sender_name || '-')}</p>
    <p><strong>Ref:</strong> ${escapeHtml(o.slip_bank_code || '-')} / ${escapeHtml(o.slip_trans_ref || '-')}</p>
    <p><strong>ผลตรวจ AI:</strong> ${escapeHtml(o.ai_note || '-')}</p>`;

  const canApprove = ['AI_PASSED', 'MANUAL_REVIEW'].includes(o.status);
  const canReject = ['AI_PASSED', 'MANUAL_REVIEW', 'PENDING_PAYMENT'].includes(o.status);
  document.getElementById('btnApproveOrder').classList.toggle('hidden', !canApprove);
  document.getElementById('btnRejectOrder').classList.toggle('hidden', !canReject);

  panel.classList.remove('hidden');
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  // ดึงภาพสลิป On-Demand เฉพาะเมื่อมีสลิปและแคชในหน่วยความจำ 15 นาที
  imgEl.classList.add('hidden');
  noSlipEl.classList.add('hidden');

  if (!o.has_slip) {
    loaderEl.classList.add('hidden');
    noSlipEl.classList.remove('hidden');
    return;
  }

  const cached = state.slipUrlCache.get(orderId);
  if (cached && Date.now() < cached.expiresAt) {
    loaderEl.classList.add('hidden');
    imgEl.src = cached.url;
    imgEl.classList.remove('hidden');
    return;
  }

  loaderEl.classList.remove('hidden');
  try {
    const res = await callAdminApi({ action: 'adminGetOrderSlip', orderId });
    if (state.inspectedOrderId !== orderId) return;
    loaderEl.classList.add('hidden');
    if (res.status === 'success' && res.slipUrl) {
      state.slipUrlCache.set(orderId, { url: res.slipUrl, expiresAt: Date.now() + 15 * 60 * 1000 });
      imgEl.src = res.slipUrl;
      imgEl.classList.remove('hidden');
    } else {
      noSlipEl.classList.remove('hidden');
    }
  } catch {
    loaderEl.classList.add('hidden');
    noSlipEl.classList.remove('hidden');
  }
}

// =========================================================================
// STATEMENT PARSER
// =========================================================================
function normalizeBankDateTime(rawDate, rawTime = '') {
  const combined = `${String(rawDate || '').trim()} ${String(rawTime || '').trim()}`.trim();
  const dmy = combined.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\s+(\d{1,2}):(\d{2})/);
  if (dmy) {
    let year = Number(dmy[3]);
    if (year < 100) year += 2500;
    if (year > 2400) year -= 543;
    return `${year}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')} ${dmy[4].padStart(2, '0')}:${dmy[5]}`;
  }
  const ymd = combined.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})[ T](\d{1,2}):(\d{2})/);
  if (ymd) {
    let year = Number(ymd[1]);
    if (year > 2400) year -= 543;
    return `${year}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')} ${ymd[4].padStart(2, '0')}:${ymd[5]}`;
  }
  return '';
}

async function handleStatementFile(file) {
  if (!window.XLSX) {
    showAdminToast('กำลังโหลดตัวอ่านไฟล์ Excel กรุณาลองอีกครั้ง', 'error');
    return;
  }
  const buf = await file.arrayBuffer();
  const wb = window.XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = window.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false });

  const parsed = [];
  let headerIdx = -1;
  let colDate = -1;
  let colTime = -1;
  let colCredit = -1;
  let colDesc = -1;

  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const r = (rows[i] || []).map((c) => String(c || '').trim().toLowerCase());
    const dIdx = r.findIndex((c) => c.includes('วันที่') || c.includes('date'));
    const cIdx = r.findIndex((c) => c.includes('เงินเข้า') || c.includes('ฝาก') || c.includes('deposit') || c.includes('credit') || c.includes('amount'));
    if (dIdx !== -1 && cIdx !== -1) {
      headerIdx = i;
      colDate = dIdx;
      colTime = r.findIndex((c) => c.includes('เวลา') || c === 'time');
      colCredit = cIdx;
      colDesc = r.findIndex((c) => c.includes('รายละเอียด') || c.includes('description') || c.includes('ผู้โอน') || c.includes('detail'));
      break;
    }
  }

  if (headerIdx === -1) {
    showAdminToast('ไม่พบหัวตารางวันที่/ยอดเงินเข้าในไฟล์ Statement นี้', 'error');
    return;
  }

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const amountNum = Number(String(r[colCredit] || '').replace(/[^0-9.-]/g, ''));
    const dt = normalizeBankDateTime(r[colDate], colTime !== -1 ? r[colTime] : '');
    if (dt && amountNum > 0) {
      parsed.push({
        datetime: dt,
        amount: amountNum,
        sender: colDesc !== -1 ? String(r[colDesc] || '').trim().slice(0, 120) : ''
      });
    }
  }

  state.parsedStatementRows = parsed;
  document.getElementById('statementSummaryText').textContent = `อ่านไฟล์สำเร็จ: พบรายการเงินเข้า ${parsed.length} รายการ พร้อมกระทบยอด`;
  document.getElementById('statementPreviewBox').classList.remove('hidden');
  document.getElementById('reconcileResultBox').classList.add('hidden');
}

// =========================================================================
// PICKUP KIOSK
// =========================================================================
async function lookupPickup(keyword) {
  const clean = String(keyword || '').trim();
  if (!clean) return;
  const container = document.getElementById('kioskResults');
  container.innerHTML = '<div class="py-8 text-center text-xs text-zinc-400"><i class="fa-solid fa-circle-notch fa-spin mr-2 text-[#4C1D95]"></i>กำลังค้นหาคำสั่งซื้อ...</div>';

  try {
    const data = await callAdminApi({ action: 'adminPickupLookup', stdId: clean });
    const orders = data.orders || [];
    if (orders.length === 0) {
      container.innerHTML = '<div class="mst-card p-8 text-center text-xs text-zinc-400">ไม่พบออเดอร์ที่รอรับสินค้าสำหรับรหัสนี้</div>';
      return;
    }

    container.innerHTML = orders
      .map((o) => {
        const isReady = o.status === 'BANK_VERIFIED';
        const isDone = o.status === 'COMPLETED';
        const itemsHtml = (o.items || [])
          .map((i) => `<li class="text-sm font-bold text-zinc-950 flex justify-between"><span>${escapeHtml(i.product_name)} (${escapeHtml(i.variant_label)})</span><span class="px-2.5 py-0.5 rounded-full bg-zinc-950 text-white text-xs">×${Number(i.qty)}</span></li>`)
          .join('');
        return `
          <div class="mst-card border-2 ${isReady ? 'border-emerald-400' : 'border-zinc-200'} p-5 space-y-3" data-kiosk-card="${escapeHtml(o.id)}">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p class="text-base font-extrabold text-zinc-950">${escapeHtml(o.buyer_name)} (${escapeHtml(o.buyer_class || '-')})</p>
                <p class="text-xs text-zinc-500">รหัส ${escapeHtml(o.buyer_std_id)} · ออเดอร์ ${escapeHtml(o.id)} · ยอด ${Number(o.total_amount).toLocaleString()} บาท</p>
              </div>
              <span class="px-3 py-1 rounded-full border text-xs font-bold ${STATUS_BADGE_MAP[o.status] || 'bg-zinc-100 text-zinc-700'}">${escapeHtml(o.status)}</span>
            </div>
            <ul class="space-y-1.5 bg-zinc-50 rounded-2xl p-4 border border-zinc-200/60">${itemsHtml}</ul>
            ${isDone
              ? `<p class="text-xs font-semibold text-zinc-500"><i class="fa-solid fa-check-double text-emerald-600 mr-1.5"></i>รับสินค้าไปแล้วเมื่อ ${escapeHtml(formatThaiTime(o.picked_up_at))}</p>`
              : `<button type="button" data-confirm-pickup="${escapeHtml(o.id)}" class="w-full py-3 rounded-full ${isReady ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-amber-600 hover:bg-amber-700'} text-white font-bold text-xs transition"><i class="fa-solid fa-box-open mr-2"></i>ยืนยันส่งมอบสินค้าออเดอร์นี้</button>`}
          </div>`;
      })
      .join('');
  } catch {
    container.innerHTML = '<div class="text-center text-red-600 text-xs">ค้นหาไม่สำเร็จ กรุณาลองใหม่</div>';
  }
}

async function toggleCameraScanner() {
  if (state.cameraActive) {
    await stopCameraScanner();
    return;
  }
  if (!window.Html5Qrcode) {
    showAdminToast('ไม่พบไลบรารีสแกนกล้อง', 'error');
    return;
  }
  const wrap = document.getElementById('cameraReaderWrap');
  wrap.classList.remove('hidden');
  state.scannerInstance = new window.Html5Qrcode('kioskQrReader');
  try {
    await state.scannerInstance.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 250, height: 140 } },
      async (decodedText) => {
        const clean = String(decodedText || '').trim();
        document.getElementById('inputKioskSearch').value = clean;
        await stopCameraScanner();
        lookupPickup(clean);
      }
    );
    state.cameraActive = true;
    document.getElementById('btnToggleCameraScan').innerHTML = '<i class="fa-solid fa-video-slash"></i><span>ปิดกล้อง</span>';
  } catch {
    wrap.classList.add('hidden');
    showAdminToast('ไม่สามารถเปิดกล้องได้ (กรุณาอนุญาตสิทธิ์กล้องในเบราว์เซอร์)', 'error');
  }
}

async function stopCameraScanner() {
  if (state.scannerInstance && state.cameraActive) {
    await state.scannerInstance.stop().catch(() => {});
    state.scannerInstance.clear();
  }
  state.cameraActive = false;
  document.getElementById('cameraReaderWrap')?.classList.add('hidden');
  const btn = document.getElementById('btnToggleCameraScan');
  if (btn) btn.innerHTML = '<i class="fa-solid fa-camera"></i><span>เปิดกล้องสแกนบัตร</span>';
}

// =========================================================================
// PRODUCTS & VARIANTS (FULL CRUD + INSTANT STATE UPDATE + IMAGE COMPRESSION)
// =========================================================================
async function compressProductImage(file) {
  const img = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const maxDim = 1200;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function renderProductGalleryEditor() {
  const box = document.getElementById('prodGalleryList');
  if (!box) return;
  if (state.editingGallery.length === 0) {
    box.innerHTML = '<p class="text-[11px] text-zinc-400">ยังไม่มีรูปเพิ่มเติม</p>';
    return;
  }
  box.innerHTML = state.editingGallery
    .map(
      (u, idx) => `
      <div class="relative w-16 h-16 rounded-xl overflow-hidden border border-zinc-200 bg-zinc-50">
        <img src="${escapeHtml(safeImageUrl(u))}" alt="" class="w-full h-full object-cover">
        <button type="button" data-del-gallery="${idx}" class="absolute top-1 right-1 w-5 h-5 rounded-full bg-zinc-950/80 text-white text-[10px] flex items-center justify-center hover:bg-red-600">×</button>
      </div>`
    )
    .join('');
}

function renderSizeChartEditor() {
  const box = document.getElementById('sizeChartRowsBox');
  if (!box) return;
  if (state.editingSizeChart.length === 0) {
    box.innerHTML = '<p class="text-[11px] text-zinc-400">ไม่แสดงตารางไซส์สำหรับสินค้านี้</p>';
    return;
  }
  box.innerHTML = state.editingSizeChart
    .map(
      (row, idx) => `
      <div class="grid grid-cols-12 gap-1.5 items-center">
        <input data-sc-idx="${idx}" data-sc-field="size" value="${escapeHtml(row.size)}" placeholder="ไซส์ (M)" class="col-span-3 rounded-lg border border-zinc-200 px-2 py-1.5 text-xs">
        <input data-sc-idx="${idx}" data-sc-field="chest" value="${escapeHtml(row.chest)}" placeholder="รอบอก (40)" class="col-span-4 rounded-lg border border-zinc-200 px-2 py-1.5 text-xs">
        <input data-sc-idx="${idx}" data-sc-field="length" value="${escapeHtml(row.length)}" placeholder="ความยาว (27)" class="col-span-4 rounded-lg border border-zinc-200 px-2 py-1.5 text-xs">
        <button type="button" data-del-sc="${idx}" class="col-span-1 h-7 rounded-lg text-zinc-400 hover:text-red-600 text-xs">×</button>
      </div>`
    )
    .join('');
}

function renderBannerManager() {
  const sel = document.getElementById('bannerProductSelect');
  if (sel) {
    sel.innerHTML = `<option value="">คลิกแล้วไม่ลิงก์สินค้า</option>` +
      state.products.map((p) => `<option value="${escapeHtml(p.id)}">ลิงก์ไป: ${escapeHtml(p.name)}</option>`).join('');
  }
  const box = document.getElementById('adminBannersList');
  if (!box) return;
  if (state.editingBanners.length === 0) {
    box.innerHTML = '<p class="text-xs text-zinc-400 col-span-full">ยังไม่มีแบนเนอร์หน้าร้าน</p>';
    return;
  }
  box.innerHTML = state.editingBanners
    .map((b, idx) => {
      const linked = state.products.find((p) => p.id === b.product_id);
      return `
        <div class="rounded-2xl border border-zinc-200 overflow-hidden bg-zinc-50 flex flex-col">
          <div class="aspect-[16/7] relative">
            <img src="${escapeHtml(safeImageUrl(b.image_url))}" alt="" class="w-full h-full object-cover">
            <button type="button" data-del-banner="${idx}" class="absolute top-2 right-2 w-7 h-7 rounded-full bg-zinc-950/80 text-white text-xs flex items-center justify-center hover:bg-red-600">×</button>
          </div>
          <div class="px-3 py-2 text-[11px] text-zinc-600 truncate">
            ${escapeHtml(b.title || 'ไม่มีข้อความ')}${linked ? ` · ลิงก์: ${escapeHtml(linked.name)}` : ''}
          </div>
        </div>`;
    })
    .join('');
}

function resetProductForm() {
  document.getElementById('productForm').reset();
  document.getElementById('prodId').value = '';
  document.getElementById('prodFormHeading').textContent = 'เพิ่มสินค้าใหม่';
  document.getElementById('prodIsActive').checked = true;
  state.pendingProdImageBase64 = '';
  state.editingGallery = [];
  state.editingSizeChart = [];
  document.getElementById('prodImagePreviewWrap').classList.add('hidden');
  document.getElementById('prodImagePreview').src = '';
  renderProductGalleryEditor();
  renderSizeChartEditor();
}

function renderAdminProducts() {
  const box = document.getElementById('adminProductsList');
  if (state.products.length === 0) {
    box.innerHTML = '<div class="rounded-3xl border border-dashed border-zinc-200 py-14 text-center text-xs text-zinc-400">ยังไม่มีสินค้าในระบบ เริ่มเพิ่มสินค้าจากฟอร์มด้านซ้ายได้เลย</div>';
    return;
  }

  box.innerHTML = state.products
    .map((p) => {
      const vars = state.variants.filter((v) => v.product_id === p.id);
      const editVar = state.editingVariantByProduct.get(p.id) || null;
      const isActive = Number(p.is_active) === 1;

      const varRows = vars
        .map((v) => {
          const avail = Math.max(0, Number(v.stock_total) - Number(v.stock_reserved) - Number(v.stock_sold));
          return `
            <div class="flex flex-wrap items-center justify-between gap-2 py-2.5 border-b border-zinc-100 last:border-0 text-xs">
              <div>
                <span class="font-bold text-zinc-900">${escapeHtml(v.label)}</span>
                <span class="mx-1.5 text-zinc-300">·</span>
                <span class="font-extrabold text-zinc-950">${Number(v.price).toLocaleString()} ฿</span>
                ${Number(v.compare_price || 0) > Number(v.price) ? `<span class="text-[11px] text-zinc-400 line-through ml-1">${Number(v.compare_price).toLocaleString()} ฿</span>` : ''}
                <p class="text-[11px] text-zinc-400 mt-0.5">คงเหลือ <b class="text-zinc-700">${avail}</b> / ทั้งหมด ${v.stock_total} (จอง ${v.stock_reserved} · ขายแล้ว ${v.stock_sold})</p>
              </div>
              <div class="flex items-center gap-1.5">
                <button type="button" data-edit-var="${escapeHtml(v.id)}" data-prod-id="${escapeHtml(p.id)}" class="px-2.5 py-1 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-700 font-semibold text-[11px] transition">แก้</button>
                <button type="button" data-del-var="${escapeHtml(v.id)}" class="px-2.5 py-1 rounded-full border border-red-200 bg-red-50 hover:bg-red-600 hover:text-white text-red-700 font-semibold text-[11px] transition">ลบ</button>
              </div>
            </div>`;
        })
        .join('');

      return `
        <article class="mst-card p-5 space-y-4">
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3.5 min-w-0">
              <img src="${escapeHtml(safeImageUrl(p.image_url))}" alt="${escapeHtml(p.name)}" class="w-14 h-14 rounded-2xl object-cover border border-zinc-200 bg-zinc-50 shrink-0">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h3 class="font-extrabold text-zinc-950 text-sm truncate">${escapeHtml(p.name)}</h3>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isActive ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-zinc-100 text-zinc-500'}">${isActive ? 'เปิดขาย' : 'ปิดขาย'}</span>
                </div>
                <p class="text-[11px] text-zinc-500 mt-0.5">${escapeHtml(p.category || 'ทั่วไป')} · ${p.sale_mode === 'PREORDER' ? 'พรีออเดอร์' : 'พร้อมส่ง'} · จำกัด ${p.max_per_user} ชิ้น/คน</p>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              <button type="button" data-toggle-prod="${escapeHtml(p.id)}" data-next-active="${isActive ? '0' : '1'}" class="px-3 py-1.5 rounded-full border border-zinc-200 hover:border-zinc-950 text-[11px] font-semibold text-zinc-700 transition">
                ${isActive ? 'ปิดชั่วคราว' : 'เปิดขาย'}
              </button>
              <button type="button" data-edit-prod="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-full border border-zinc-200 hover:border-zinc-950 text-[11px] font-semibold text-zinc-800 transition">แก้ไข</button>
              <button type="button" data-del-prod="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-full border border-red-200 bg-red-50 hover:bg-red-600 hover:text-white text-[11px] font-semibold text-red-700 transition">ลบ</button>
            </div>
          </div>

          <div class="bg-zinc-50 rounded-2xl px-4 py-2 border border-zinc-200/70">
            ${varRows || '<p class="py-2 text-xs text-zinc-400">ยังไม่มีตัวเลือก/ราคา (เพิ่มด้านล่างเพื่อให้สินค้าแสดงหน้าร้าน)</p>'}
          </div>

          <form data-save-var-form="${escapeHtml(p.id)}" class="space-y-2 pt-1">
            ${editVar ? `<div class="flex items-center justify-between text-[11px] font-bold text-[#4C1D95]"><span>กำลังแก้ไขตัวเลือก: ${escapeHtml(editVar.label)}</span><button type="button" data-cancel-var-edit="${escapeHtml(p.id)}" class="text-zinc-400 hover:text-zinc-900">ยกเลิก</button></div>` : ''}
            <input type="hidden" name="id" value="${escapeHtml(editVar?.id || '')}">
            <div class="grid grid-cols-12 gap-1.5">
              <input name="label" required value="${escapeHtml(editVar?.label || '')}" placeholder="ไซส์/ตัวเลือก" class="col-span-4 rounded-xl border border-zinc-200 px-2.5 py-2 text-xs focus:outline-none focus:border-zinc-950">
              <input name="price" type="number" required min="0" value="${editVar ? Number(editVar.price) : ''}" placeholder="ราคาขาย" class="col-span-2 rounded-xl border border-zinc-200 px-2 py-2 text-xs focus:outline-none focus:border-zinc-950">
              <input name="compare_price" type="number" min="0" value="${editVar && Number(editVar.compare_price) > 0 ? Number(editVar.compare_price) : ''}" placeholder="ราคาเดิม" class="col-span-2 rounded-xl border border-zinc-200 px-2 py-2 text-xs focus:outline-none focus:border-zinc-950">
              <input name="stock_total" type="number" required min="0" value="${editVar ? Number(editVar.stock_total) : ''}" placeholder="สต็อก" class="col-span-2 rounded-xl border border-zinc-200 px-2 py-2 text-xs focus:outline-none focus:border-zinc-950">
              <button type="submit" class="col-span-2 rounded-full bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold transition">${editVar ? 'บันทึก' : '+ เพิ่ม'}</button>
            </div>
          </form>
        </article>`;
    })
    .join('');
}

function renderSettingsForm() {
  const s = state.settings || {};
  document.getElementById('setStoreName').value = s.store_name || '';
  document.getElementById('setReserveMin').value = s.reserve_minutes || 15;
  document.getElementById('setOpenAt').value = s.open_at || '';
  document.getElementById('setCloseAt').value = s.close_at || '';
  document.getElementById('setAnnouncement').value = s.announcement || '';
  document.getElementById('setPromptPay').value = s.promptpay_id || '';
  document.getElementById('setBankName').value = s.bank_name || '';
  document.getElementById('setAccTh').value = s.account_name_th || '';
  document.getElementById('setAccEn').value = s.account_name_en || '';
  document.getElementById('setPdpaDays').value = s.pdpa_retention_days || 180;
  document.getElementById('setIsOpen').checked = Number(s.is_open) === 1;
  document.getElementById('setEnableAi').checked = Number(s.enable_ai_check) === 1;
  document.getElementById('setRequireBank').checked = Number(s.require_bank_verify) === 1;
  document.getElementById('setDeliveryMode').value = s.delivery_mode || 'PICKUP_ONLY';
  document.getElementById('setShippingFee').value = Number(s.shipping_fee || 0);
  document.getElementById('setFreeShippingMin').value = Number(s.free_shipping_min || 0);
  syncShippingFeeFieldsVisibility();
  state.editingBanners = Array.isArray(s.banners) ? s.banners.map((b) => ({ ...b })) : [];
  renderBannerManager();
}

function syncShippingFeeFieldsVisibility() {
  const isPickupOnly = document.getElementById('setDeliveryMode')?.value === 'PICKUP_ONLY';
  document.getElementById('shippingFeeSettingWrap')?.classList.toggle('opacity-50', isPickupOnly);
  document.getElementById('freeShippingMinSettingWrap')?.classList.toggle('opacity-50', isPickupOnly);
  document.getElementById('setShippingFee').disabled = isPickupOnly;
  document.getElementById('setFreeShippingMin').disabled = isPickupOnly;
}

function renderStaffList() {
  const box = document.getElementById('staffListBox');
  if (state.staffRoles.length === 0) {
    box.innerHTML = '<p class="py-3 text-zinc-400">ยังไม่มีรายชื่อกรรมการเพิ่มเติม</p>';
    return;
  }
  box.innerHTML = state.staffRoles
    .map(
      (st) => `
      <div class="py-2.5 flex items-center justify-between gap-2">
        <div>
          <p class="font-bold text-zinc-900">${escapeHtml(st.email)}</p>
          <p class="text-[11px] text-zinc-500">สิทธิ์: ${escapeHtml(st.role)} · เพิ่มโดย ${escapeHtml(st.added_by)}</p>
        </div>
        <button type="button" data-remove-staff="${escapeHtml(st.email)}" class="px-3 py-1 rounded-full border border-red-200 bg-red-50 hover:bg-red-600 hover:text-white text-red-700 font-semibold transition">ลบ</button>
      </div>`
    )
    .join('');
}

function renderAuditLogs() {
  const box = document.getElementById('auditLogList');
  if (state.auditLogs.length === 0) {
    box.innerHTML = '<p class="py-3 text-zinc-400">ยังไม่มีประวัติการทำรายการ</p>';
    return;
  }
  box.innerHTML = state.auditLogs
    .map(
      (log) => `
      <div class="py-2.5 flex flex-wrap justify-between gap-2">
        <div>
          <span class="font-bold text-[#4C1D95]">${escapeHtml(log.action)}</span>
          <span class="text-zinc-600 ml-1">${escapeHtml(log.target_id)} — ${escapeHtml(log.detail)}</span>
        </div>
        <span class="text-[11px] text-zinc-400">${escapeHtml(log.actor_email)} · ${escapeHtml(formatThaiTime(log.created_at))}</span>
      </div>`
    )
    .join('');
}

function exportProductionExcel() {
  if (!window.XLSX) return;
  const summary = new Map();
  state.orders
    .filter((o) => ['BANK_VERIFIED', 'COMPLETED'].includes(o.status))
    .forEach((o) => {
      (o.items || []).forEach((it) => {
        const key = `${it.product_name}|||${it.variant_label}`;
        const prev = summary.get(key) || { สินค้า: it.product_name, ตัวเลือก: it.variant_label, จำนวนรวม: 0, ยอดขายรวม: 0 };
        prev.จำนวนรวม += Number(it.qty);
        prev.ยอดขายรวม += Number(it.qty) * Number(it.unit_price);
        summary.set(key, prev);
      });
    });
  if (summary.size === 0) {
    showAdminToast('ยังไม่มีออเดอร์ที่ยืนยันยอดเข้าแล้วสำหรับส่งออก', 'info');
    return;
  }
  const ws = window.XLSX.utils.json_to_sheet(Array.from(summary.values()));
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'ProductionSummary');
  window.XLSX.writeFile(wb, `MSTSC_Shop_Production_${Date.now()}.xlsx`);
}

function exportByClassExcel() {
  if (!window.XLSX) return;
  const rows = state.orders
    .filter((o) => ['BANK_VERIFIED', 'COMPLETED'].includes(o.status))
    .sort((a, b) => String(a.buyer_class || '').localeCompare(String(b.buyer_class || ''), 'th'))
    .map((o) => ({
      ห้องเรียน: o.buyer_class || '-',
      รหัสนักเรียน: o.buyer_std_id,
      ชื่อผู้ซื้อ: o.buyer_name,
      เลขออเดอร์: o.id,
      รายการสินค้า: (o.items || []).map((i) => `${i.product_name} (${i.variant_label}) x${i.qty}`).join(', '),
      วิธีรับสินค้า: o.delivery_method === 'SHIPPING' ? 'จัดส่งพัสดุ' : 'รับที่ห้องสภาฯ',
      ที่อยู่จัดส่ง: o.delivery_method === 'SHIPPING' ? (o.shipping_address || '-') : '-',
      ค่าส่ง: Number(o.shipping_fee || 0),
      ยอดรวมสุทธิ: o.total_amount,
      สถานะ: o.status
    }));
  if (rows.length === 0) {
    showAdminToast('ยังไม่มีออเดอร์ที่ยืนยันยอดเข้าแล้วสำหรับส่งออก', 'info');
    return;
  }
  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'OrdersByClass');
  window.XLSX.writeFile(wb, `MSTSC_Shop_ByClass_${Date.now()}.xlsx`);
}

// =========================================================================
// EVENT DELEGATION (ปราศจาก inline onclick + อัปเดต State ทันที)
// =========================================================================
document.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) {
    switchTab(tabBtn.dataset.tab);
    return;
  }

  const inspBtn = e.target.closest('[data-inspect-order]');
  if (inspBtn) {
    openSlipInspector(inspBtn.dataset.inspectOrder);
    return;
  }

  const pickupBtn = e.target.closest('[data-confirm-pickup]');
  if (pickupBtn) {
    const orderId = pickupBtn.dataset.confirmPickup;
    await withBtnLock(
      pickupBtn,
      async () => {
        const res = await callAdminApi({ action: 'adminConfirmPickup', orderId });
        showAdminToast(res.message || 'อัปเดตสำเร็จ', res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          const localOrd = state.orders.find((o) => o.id === orderId);
          if (localOrd) {
            localOrd.status = 'COMPLETED';
            renderOrderStats();
            renderOrdersTable();
          }
          await lookupPickup(document.getElementById('inputKioskSearch').value);
        }
      },
      'กำลังบันทึก...'
    );
    return;
  }

  const toggleProdBtn = e.target.closest('[data-toggle-prod]');
  if (toggleProdBtn) {
    const productId = toggleProdBtn.dataset.toggleProd;
    const nextActive = Number(toggleProdBtn.dataset.nextActive);
    await withBtnLock(
      toggleProdBtn,
      async () => {
        const res = await callAdminApi({ action: 'adminToggleProduct', productId, is_active: nextActive });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          const prod = state.products.find((p) => p.id === productId);
          if (prod) prod.is_active = nextActive;
          renderAdminProducts();
        }
      },
      '...'
    );
    return;
  }

  const editProdBtn = e.target.closest('[data-edit-prod]');
  if (editProdBtn) {
    const p = state.products.find((item) => item.id === editProdBtn.dataset.editProd);
    if (!p) return;
    document.getElementById('prodId').value = p.id;
    document.getElementById('prodFormHeading').textContent = `แก้ไขสินค้า: ${p.name}`;
    document.getElementById('prodName').value = p.name;
    document.getElementById('prodCategory').value = p.category || '';
    document.getElementById('prodSaleMode').value = p.sale_mode || 'READY';
    document.getElementById('prodMaxPerUser').value = p.max_per_user || 5;
    document.getElementById('prodSortOrder').value = p.sort_order || 0;
    document.getElementById('prodDesc').value = p.description || '';
    document.getElementById('prodIsActive').checked = Number(p.is_active) === 1;
    state.pendingProdImageBase64 = '';
    document.getElementById('prodImageFile').value = '';
    if (p.image_url) {
      document.getElementById('prodImagePreview').src = safeImageUrl(p.image_url);
      document.getElementById('prodImagePreviewWrap').classList.remove('hidden');
    } else {
      document.getElementById('prodImagePreviewWrap').classList.add('hidden');
    }
    state.editingGallery = Array.isArray(p.gallery) ? [...p.gallery] : [];
    state.editingSizeChart = Array.isArray(p.size_chart) ? p.size_chart.map((r) => ({ ...r })) : [];
    renderProductGalleryEditor();
    renderSizeChartEditor();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  const delProdBtn = e.target.closest('[data-del-prod]');
  if (delProdBtn) {
    const productId = delProdBtn.dataset.delProd;
    if (!checkTwoStepConfirm(`del_prod_${productId}`, delProdBtn, 'ยืนยันลบ?')) return;
    await withBtnLock(
      delProdBtn,
      async () => {
        const res = await callAdminApi({ action: 'adminDeleteProduct', productId });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          state.products = state.products.filter((p) => p.id !== productId);
          state.variants = state.variants.filter((v) => v.product_id !== productId);
          if (document.getElementById('prodId').value === productId) resetProductForm();
          renderAdminProducts();
          renderBannerManager();
        }
      },
      'กำลังลบ...'
    );
    return;
  }

  const editVarBtn = e.target.closest('[data-edit-var]');
  if (editVarBtn) {
    const v = state.variants.find((item) => item.id === editVarBtn.dataset.editVar);
    if (v) {
      state.editingVariantByProduct.set(editVarBtn.dataset.prodId, v);
      renderAdminProducts();
    }
    return;
  }

  const cancelVarBtn = e.target.closest('[data-cancel-var-edit]');
  if (cancelVarBtn) {
    state.editingVariantByProduct.delete(cancelVarBtn.dataset.cancelVarEdit);
    renderAdminProducts();
    return;
  }

  const delVarBtn = e.target.closest('[data-del-var]');
  if (delVarBtn) {
    const variantId = delVarBtn.dataset.delVar;
    if (!checkTwoStepConfirm(`del_var_${variantId}`, delVarBtn, 'ยืนยัน?')) return;
    await withBtnLock(
      delVarBtn,
      async () => {
        const res = await callAdminApi({ action: 'adminDeleteVariant', variantId });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          state.variants = state.variants.filter((v) => v.id !== variantId);
          renderAdminProducts();
        }
      },
      '...'
    );
    return;
  }

  const rmStaffBtn = e.target.closest('[data-remove-staff]');
  if (rmStaffBtn) {
    const email = rmStaffBtn.dataset.removeStaff;
    if (!checkTwoStepConfirm(`rm_staff_${email}`, rmStaffBtn, 'ยืนยันลบ?')) return;
    await withBtnLock(
      rmStaffBtn,
      async () => {
        const res = await callAdminApi({ action: 'adminManageStaff', subAction: 'remove', email });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          state.staffRoles = state.staffRoles.filter((s) => s.email !== email);
          renderStaffList();
        }
      },
      '...'
    );
    return;
  }

  const delGalBtn = e.target.closest('[data-del-gallery]');
  if (delGalBtn) {
    state.editingGallery.splice(Number(delGalBtn.dataset.delGallery), 1);
    renderProductGalleryEditor();
    return;
  }

  const delScBtn = e.target.closest('[data-del-sc]');
  if (delScBtn) {
    state.editingSizeChart.splice(Number(delScBtn.dataset.delSc), 1);
    renderSizeChartEditor();
    return;
  }

  const delBannerBtn = e.target.closest('[data-del-banner]');
  if (delBannerBtn) {
    state.editingBanners.splice(Number(delBannerBtn.dataset.delBanner), 1);
    renderBannerManager();
    return;
  }
  
});

document.addEventListener('submit', async (e) => {
  const varForm = e.target.closest('[data-save-var-form]');
  if (varForm) {
    e.preventDefault();
    const productId = varForm.dataset.saveVarForm;
    const submitBtn = varForm.querySelector('button[type="submit"]');
    const fd = new FormData(varForm);
    await withBtnLock(
      submitBtn,
      async () => {
        const res = await callAdminApi({
          action: 'adminSaveVariant',
          variant: {
            id: String(fd.get('id') || '').trim(),
            product_id: productId,
            label: String(fd.get('label') || '').trim(),
            price: Number(fd.get('price')),
            stock_total: Number(fd.get('stock_total')),
            compare_price: Number(fd.get('compare_price')) || 0,
            is_active: 1
          }
        });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success' && res.variant) {
          const idx = state.variants.findIndex((v) => v.id === res.variant.id);
          if (idx !== -1) state.variants[idx] = res.variant;
          else state.variants.push(res.variant);
          state.editingVariantByProduct.delete(productId);
          renderAdminProducts();
        }
      },
      '...'
    );
  }
});

document.addEventListener('DOMContentLoaded', () => {
  initCustomDropdownEngine();
  document.getElementById('btnAdminRefresh').addEventListener('click', () => loadDashboard(true));
  document.getElementById('btnAdminLogout').addEventListener('click', async () => {
    const confirmed = await showConfirmDialog({
      title: 'ยืนยันการออกจากระบบ',
      message: 'คุณต้องการออกจากระบบจัดการร้านค้าสภานักเรียนใช่หรือไม่?'
    });
    if (!confirmed) return;
    AdminSSO.clearSession();
    showLoginScreen();
  });

  document.getElementById('filterOrderStatus').addEventListener('change', renderOrdersTable);
  document.getElementById('searchOrderInput').addEventListener('input', renderOrdersTable);
  document.getElementById('btnCloseInspector').addEventListener('click', () => {
    state.inspectedOrderId = '';
    document.getElementById('slipInspectorPanel').classList.add('hidden');
  });

  const decideOrder = async (decision, btn) => {
    if (!state.inspectedOrderId) return;
    if (decision === 'REJECT' && !checkTwoStepConfirm(`reject_${state.inspectedOrderId}`, btn, 'กดซ้ำเพื่อปฏิเสธ')) {
      return;
    }
    const orderId = state.inspectedOrderId;
    const note = document.getElementById('inspectorNote').value.trim();
    await withBtnLock(
      btn,
      async () => {
        const res = await callAdminApi({ action: 'adminManualVerifyOrder', orderId, decision, note });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success') {
          const ord = state.orders.find((o) => o.id === orderId);
          if (ord) {
            ord.status = res.newStatus || (decision === 'APPROVE' ? 'BANK_VERIFIED' : 'CANCELLED');
            if (note) ord.ai_note = note;
          }
          document.getElementById('slipInspectorPanel').classList.add('hidden');
          state.inspectedOrderId = '';
          renderOrderStats();
          renderOrdersTable();
        }
      },
      'กำลังบันทึก...'
    );
  };
  document.getElementById('btnApproveOrder').addEventListener('click', (ev) => decideOrder('APPROVE', ev.currentTarget));
  document.getElementById('btnRejectOrder').addEventListener('click', (ev) => decideOrder('REJECT', ev.currentTarget));

  document.getElementById('inputStatementFile').addEventListener('change', (ev) => {
    if (ev.target.files?.[0]) handleStatementFile(ev.target.files[0]);
  });

  document.getElementById('setDeliveryMode').addEventListener('change', syncShippingFeeFieldsVisibility);

  document.getElementById('btnRunReconcile').addEventListener('click', async (ev) => {
    await withBtnLock(
      ev.currentTarget,
      async () => {
        const res = await callAdminApi({ action: 'adminReconcileStatement', rows: state.parsedStatementRows });
        const box = document.getElementById('reconcileResultBox');
        box.classList.remove('hidden');
        if (res.status === 'success') {
          box.className = 'rounded-2xl p-4 text-xs font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900';
          box.textContent = `กระทบยอดสำเร็จ ${res.matchedCount} ออเดอร์ | ต้องตรวจมือ (ยอด/นาทีชนกัน) ${(res.ambiguousOrderIds || []).length} ออเดอร์ | คงเหลือรอตรวจสอบ ${res.unmatchedPendingCount} ออเดอร์`;
          await loadDashboard();
        } else {
          box.className = 'rounded-2xl p-4 text-xs font-semibold bg-red-50 border border-red-200 text-red-800';
          box.textContent = res.message || 'กระทบยอดไม่สำเร็จ';
        }
      },
      'กำลังกระทบยอด...'
    );
  });

  document.getElementById('kioskSearchForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await withBtnLock(
      document.getElementById('btnKioskSearch'),
      () => lookupPickup(document.getElementById('inputKioskSearch').value),
      'ค้นหา...'
    );
  });
  document.getElementById('btnToggleCameraScan').addEventListener('click', toggleCameraScanner);

  document.getElementById('prodImageFile').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressProductImage(file);
      state.pendingProdImageBase64 = compressed;
      document.getElementById('prodImagePreview').src = compressed;
      document.getElementById('prodImagePreviewWrap').classList.remove('hidden');
    } catch {
      showAdminToast('ไม่สามารถอ่านไฟล์ภาพนี้ได้', 'error');
    }
  });

  document.getElementById('btnClearProdImage').addEventListener('click', () => {
    state.pendingProdImageBase64 = '';
    document.getElementById('prodImageFile').value = '';
    document.getElementById('prodImagePreviewWrap').classList.add('hidden');
  });

  renderProductGalleryEditor();
  renderSizeChartEditor();

  document.getElementById('prodGalleryFile').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (state.editingGallery.length >= 8) {
      showAdminToast('เพิ่มรูปแกลเลอรีได้สูงสุด 8 รูปต่อสินค้า', 'error');
      return;
    }
    try {
      showAdminToast('กำลังอัปโหลดรูปแกลเลอรี...', 'info');
      const b64 = await compressProductImage(file);
      const res = await callAdminApi({ action: 'adminUploadShopImage', imageBase64: b64, prefix: 'ShopGallery' });
      if (res.status === 'success' && res.url) {
        state.editingGallery.push(res.url);
        renderProductGalleryEditor();
        showAdminToast('เพิ่มรูปลงแกลเลอรีแล้ว (อย่าลืมกดบันทึกสินค้า)', 'success');
      } else {
        showAdminToast(res.message || 'อัปโหลดรูปไม่สำเร็จ', 'error');
      }
    } catch {
      showAdminToast('อัปโหลดรูปไม่สำเร็จ', 'error');
    }
  });

  document.getElementById('btnAddSizeRow').addEventListener('click', () => {
    state.editingSizeChart.push({ size: '', chest: '', length: '' });
    renderSizeChartEditor();
  });

  document.getElementById('btnPrefillSizeChart').addEventListener('click', () => {
    state.editingSizeChart = [
      { size: 'S', chest: '36', length: '26' },
      { size: 'M', chest: '38', length: '27' },
      { size: 'L', chest: '40', length: '28' },
      { size: 'XL', chest: '42', length: '29' },
      { size: '2XL', chest: '44', length: '30' },
      { size: '3XL', chest: '46', length: '31' },
      { size: '4XL', chest: '48', length: '32' },
      { size: '5XL', chest: '50', length: '33' }
    ];
    renderSizeChartEditor();
  });

  document.getElementById('sizeChartRowsBox').addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.dataset.scIdx === undefined) return;
    const row = state.editingSizeChart[Number(el.dataset.scIdx)];
    if (row) row[el.dataset.scField] = el.value;
  });

  document.getElementById('btnAddBanner').addEventListener('click', async (ev) => {
    const fileInput = document.getElementById('bannerImageFile');
    const file = fileInput.files?.[0];
    if (!file) {
      showAdminToast('กรุณาเลือกรูปภาพแบนเนอร์ก่อน', 'error');
      return;
    }
    await withBtnLock(
      ev.currentTarget,
      async () => {
        const b64 = await compressProductImage(file);
        const res = await callAdminApi({ action: 'adminUploadShopImage', imageBase64: b64, prefix: 'ShopBanner' });
        if (res.status === 'success' && res.url) {
          state.editingBanners.push({
            image_url: res.url,
            title: document.getElementById('bannerTitleInput').value.trim(),
            product_id: document.getElementById('bannerProductSelect').value.trim()
          });
          fileInput.value = '';
          document.getElementById('bannerTitleInput').value = '';
          document.getElementById('bannerProductSelect').value = '';
          renderBannerManager();
          showAdminToast('เพิ่มสไลด์แบนเนอร์แล้ว กด "บันทึกการตั้งค่าทั้งหมด" เพื่อเผยแพร่', 'success');
        } else {
          showAdminToast(res.message || 'อัปโหลดแบนเนอร์ไม่สำเร็จ', 'error');
        }
      },
      'กำลังอัปโหลด...'
    );
  });

  document.getElementById('productForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await withBtnLock(
      document.getElementById('btnSaveProduct'),
      async () => {
        const res = await callAdminApi({
          action: 'adminSaveProduct',
          product: {
            id: document.getElementById('prodId').value.trim(),
            name: document.getElementById('prodName').value.trim(),
            category: document.getElementById('prodCategory').value.trim(),
            sale_mode: document.getElementById('prodSaleMode').value,
            max_per_user: Number(document.getElementById('prodMaxPerUser').value),
            sort_order: Number(document.getElementById('prodSortOrder').value) || 0,
            description: document.getElementById('prodDesc').value.trim(),
            is_active: document.getElementById('prodIsActive').checked ? 1 : 0,
            gallery: state.editingGallery, size_chart: state.editingSizeChart,
            imageBase64: state.pendingProdImageBase64
          }
        });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success' && res.product) {
          const idx = state.products.findIndex((p) => p.id === res.product.id);
          if (idx !== -1) state.products[idx] = res.product;
          else state.products.unshift(res.product);
          resetProductForm();
          renderAdminProducts();
          renderBannerManager();
        }
      },
      'กำลังบันทึกสินค้า...'
    );
  });

  document.getElementById('btnResetProdForm').addEventListener('click', resetProductForm);

  document.getElementById('settingsForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await withBtnLock(
      document.getElementById('btnSaveSettings'),
      async () => {
        const res = await callAdminApi({
          action: 'adminUpdateSettings',
          settings: {
            store_name: document.getElementById('setStoreName').value.trim(),
            reserve_minutes: Number(document.getElementById('setReserveMin').value),
            open_at: document.getElementById('setOpenAt').value.trim(),
            close_at: document.getElementById('setCloseAt').value.trim(),
            announcement: document.getElementById('setAnnouncement').value.trim(),
            promptpay_id: document.getElementById('setPromptPay').value.trim(),
            bank_name: document.getElementById('setBankName').value.trim(),
            account_name_th: document.getElementById('setAccTh').value.trim(),
            account_name_en: document.getElementById('setAccEn').value.trim(),
            pdpa_retention_days: Number(document.getElementById('setPdpaDays').value),
            is_open: document.getElementById('setIsOpen').checked,
            enable_ai_check: document.getElementById('setEnableAi').checked,
            require_bank_verify: document.getElementById('setRequireBank').checked,
            delivery_mode: document.getElementById('setDeliveryMode').value,
            shipping_fee: Number(document.getElementById('setShippingFee').value) || 0,
            free_shipping_min: Number(document.getElementById('setFreeShippingMin').value) || 0,
            banners: state.editingBanners
          }
        });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success' && res.settings) {
          state.settings = { ...state.settings, ...res.settings };
        }
      },
      'กำลังบันทึก...'
    );
  });

  document.getElementById('staffForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await withBtnLock(
      document.getElementById('btnAddStaff'),
      async () => {
        const email = document.getElementById('staffEmailInput').value.trim().toLowerCase();
        const role = document.getElementById('staffRoleSelect').value;
        const res = await callAdminApi({ action: 'adminManageStaff', subAction: 'upsert', email, role });
        showAdminToast(res.message, res.status === 'success' ? 'success' : 'error');
        if (res.status === 'success' && res.staff) {
          const idx = state.staffRoles.findIndex((s) => s.email === res.staff.email);
          if (idx !== -1) state.staffRoles[idx] = res.staff;
          else state.staffRoles.unshift(res.staff);
          document.getElementById('staffEmailInput').value = '';
          renderStaffList();
        }
      },
      'กำลังเพิ่ม...'
    );
  });

  document.getElementById('btnRunPdpaPurge').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    if (!checkTwoStepConfirm('pdpa_purge', btn, 'กดซ้ำเพื่อล้างข้อมูล PDPA')) return;
    await withBtnLock(
      btn,
      async () => {
        const res = await callAdminApi({ action: 'adminPurgeExpiredPdpa' });
        showAdminToast(
          res.status === 'success' ? `ล้างข้อมูลเกินกำหนด PDPA สำเร็จ ${res.purgedCount} รายการ` : res.message,
          res.status === 'success' ? 'success' : 'error'
        );
      },
      'กำลังล้างข้อมูล...'
    );
  });

  document.getElementById('btnExportProduction').addEventListener('click', exportProductionExcel);
  document.getElementById('btnExportByClass').addEventListener('click', exportByClassExcel);

  if (AdminSSO.getSession()) {
    loadDashboard();
  } else {
    showLoginScreen();
  }
});