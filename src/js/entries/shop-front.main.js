import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { showConfirmDialog, bumpBadge, showUndoToast, initPullToRefresh } from '../utils/ui-helpers.js';
import { stripThaiPrefix } from '../utils/sanitizer.js';
import { openThermalReceiptModal } from '../ui/ceremony-fx.ui.js';

const SHOP_API = ENV_CONFIG.ENDPOINTS.SHOP || '/api/gateway?service=shop';
const BUYER_SESSION_KEY = 'mstsc_shop_buyer_session_v1';
const CART_STORAGE_KEY = 'mstsc_shop_cart_v1';
const FORM_DRAFT_KEY = 'mstsc_shop_checkout_draft_v1';

const state = {
  settings: null,
  products: [],
  variants: [],
  selectedCategory: 'ทั้งหมด',
  searchQuery: '',
  bannerIdx: 0,
  bannerTimer: null,
  activeProductId: '',
  detailVariantId: '',
  detailGalleryIdx: 0,
  detailQty: 1,
  cart: [],
  deliveryMethod: 'PICKUP',
  buyerAuth: { idToken: '', lineAccessToken: '', name: '', email: '', stdId: '', className: '' },
  postLoginTarget: '',
  activeOrder: null,
  slipProcessed: { base64: '', qrPayload: '' },
  countdownTimer: null,
  busy: { order: false, slip: false, orders: false },
  confirmArmed: { key: '', expiresAt: 0 }
};

const ORDER_STATUS_META = {
  PENDING_PAYMENT: { label: 'รอชำระเงิน', dot: 'bg-amber-500', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  AI_PASSED: { label: 'สลิปผ่านเกณฑ์ (รอกระทบยอด)', dot: 'bg-blue-500', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  MANUAL_REVIEW: { label: 'รอฝ่ายการเงินตรวจสอบ', dot: 'bg-zinc-700', cls: 'bg-zinc-100 text-zinc-800 border-zinc-300' },
  BANK_VERIFIED: { label: 'ยืนยันยอดเงินเข้าแล้ว (พร้อมรับของ)', dot: 'bg-emerald-500', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  COMPLETED: { label: 'รับสินค้าเรียบร้อยแล้ว', dot: 'bg-zinc-500', cls: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
  CANCELLED: { label: 'ยกเลิกคำสั่งซื้อ', dot: 'bg-red-500', cls: 'bg-red-50 text-red-700 border-red-200' },
  EXPIRED: { label: 'หมดเวลาชำระเงิน', dot: 'bg-zinc-400', cls: 'bg-zinc-50 text-zinc-500 border-zinc-200' }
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
  return '/logo.webp';
}

function formatThaiTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(d) + ' น.';
}

function showToast(message, type = 'info') {
  const box = document.getElementById('toastBanner');
  const icon = document.getElementById('toastIcon');
  const text = document.getElementById('toastText');
  if (!box || !text) return;

  const palette = {
    success: { cls: 'bg-zinc-950 border-zinc-800 text-white', icon: 'fa-circle-check text-emerald-400' },
    error: { cls: 'bg-red-50 border-red-200 text-red-900', icon: 'fa-triangle-exclamation text-red-600' },
    info: { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info text-zinc-900' }
  }[type] || { cls: 'bg-white border-zinc-200 text-zinc-900', icon: 'fa-circle-info' };

  box.className = `fixed top-20 left-1/2 -translate-x-1/2 z-[70] w-[92%] max-w-md px-4 py-3 rounded-2xl shadow-lg border text-xs font-semibold flex items-center gap-2.5 ${palette.cls}`;
  icon.className = `fa-solid ${palette.icon} text-sm shrink-0`;
  text.textContent = message;
  clearTimeout(box._hideTimer);
  box._hideTimer = setTimeout(() => box.classList.add('hidden'), 3600);
}

function checkTwoStepConfirm(key, btnEl, confirmLabel = 'กดอีกครั้งเพื่อยืนยัน') {
  const now = Date.now();
  if (state.confirmArmed.key === key && now < state.confirmArmed.expiresAt) {
    state.confirmArmed = { key: '', expiresAt: 0 };
    if (btnEl && btnEl.dataset.origLabel) {
      btnEl.textContent = btnEl.dataset.origLabel;
      btnEl.classList.remove('bg-red-600', 'text-white', 'border-red-600');
    }
    return true;
  }
  state.confirmArmed = { key, expiresAt: now + 3500 };
  if (btnEl) {
    const orig = btnEl.dataset.origLabel || btnEl.textContent.trim();
    btnEl.dataset.origLabel = orig;
    btnEl.textContent = confirmLabel;
    btnEl.classList.add('bg-red-600', 'text-white', 'border-red-600');
    setTimeout(() => {
      if (state.confirmArmed.key === key && Date.now() >= state.confirmArmed.expiresAt) {
        btnEl.textContent = orig;
        btnEl.classList.remove('bg-red-600', 'text-white', 'border-red-600');
      }
    }, 3600);
  }
  return false;
}

function decodeJwtPayload(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bytes = Uint8Array.from(atob(b64 + pad), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    return null;
  }
}

function isStoreCurrentlyOpen() {
  if (!state.settings || Number(state.settings.is_open) !== 1) return false;
  const now = Date.now();
  const parseTs = (s) => {
    const t = String(s || '').trim();
    if (!t) return null;
    const norm = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(t) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(t)
      ? `${t.replace(' ', 'T')}+07:00`
      : t;
    const ms = Date.parse(norm);
    return Number.isNaN(ms) ? null : ms;
  };
  const openMs = parseTs(state.settings.open_at);
  const closeMs = parseTs(state.settings.close_at);
  if (openMs && now < openMs) return false;
  if (closeMs && now > closeMs) return false;
  return true;
}

// =========================================================================
// SESSION, DRAFT & MODALS
// =========================================================================
function restoreBuyerSession() {
  try {
    const raw = sessionStorage.getItem(BUYER_SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.idToken && parsed.exp && Date.now() < (parsed.exp - 60) * 1000) {
      state.buyerAuth = {
        idToken: parsed.idToken,
        lineAccessToken: '',
        name: parsed.name || parsed.email,
        email: parsed.email,
        stdId: '',
        className: ''
      };
    } else {
      sessionStorage.removeItem(BUYER_SESSION_KEY);
    }
  } catch {
    sessionStorage.removeItem(BUYER_SESSION_KEY);
  }
}

function saveDraft() {
  try {
    sessionStorage.setItem(
      FORM_DRAFT_KEY,
      JSON.stringify({
        buyerClass: document.getElementById('inputBuyerClass')?.value || '',
        phone: document.getElementById('inputBuyerPhone')?.value || '',
        deliveryMethod: state.deliveryMethod
      })
    );
  } catch {
    // ignore
  }
}

function restoreDraft() {
  try {
    const d = JSON.parse(sessionStorage.getItem(FORM_DRAFT_KEY) || 'null');
    if (!d) return;
    if (d.buyerClass) document.getElementById('inputBuyerClass').value = d.buyerClass;
    if (d.phone) document.getElementById('inputBuyerPhone').value = d.phone;
    if (d.deliveryMethod === 'SHIPPING') state.deliveryMethod = 'SHIPPING';
  } catch {
    // ignore
  }
}

function updateAuthUI() {
  const isLoggedIn = Boolean(state.buyerAuth.idToken || state.buyerAuth.lineAccessToken);
  const badgeBox = document.getElementById('userBadgeBox');
  const badgeName = document.getElementById('userBadgeName');
  const btnAuth = document.getElementById('btnOpenAuth');
  const ordersStrip = document.getElementById('ordersProfileStrip');

  if (isLoggedIn) {
    badgeBox?.classList.remove('hidden');
    badgeBox?.classList.add('flex');
    const cleanBuyerName = stripThaiPrefix(state.buyerAuth.name) || state.buyerAuth.email || 'ยืนยันตัวตนแล้ว';
    if (badgeName) badgeName.textContent = cleanBuyerName;
    btnAuth?.classList.add('hidden');

    ordersStrip?.classList.remove('hidden');
    ordersStrip?.classList.add('flex');
    const nameEl = document.getElementById('ordersProfileName');
    const metaEl = document.getElementById('ordersProfileMeta');
    if (nameEl) nameEl.textContent = cleanBuyerName;
    if (metaEl) {
      metaEl.textContent = [
        state.buyerAuth.stdId ? `รหัส ${state.buyerAuth.stdId}` : '',
        state.buyerAuth.className,
        state.buyerAuth.email
      ].filter(Boolean).join(' · ');
    }
  } else {
    badgeBox?.classList.add('hidden');
    badgeBox?.classList.remove('flex');
    btnAuth?.classList.remove('hidden');
    ordersStrip?.classList.add('hidden');
    ordersStrip?.classList.remove('flex');
  }
}

function openAuthModal(postLoginTarget = '') {
  const isLoggedIn = Boolean(state.buyerAuth.idToken || state.buyerAuth.lineAccessToken);
  if (isLoggedIn) {
    switchView(postLoginTarget || 'orders');
    return;
  }
  state.postLoginTarget = postLoginTarget;
  const titleEl = document.getElementById('authModalStoreTitle');
  if (titleEl) titleEl.textContent = state.settings?.store_name || 'MSTSC Official Shop';
  const isWebView = /Line|Instagram|FBAN|FBAV/i.test(navigator.userAgent);
  document.getElementById('shopWebviewWarning')?.classList.toggle('hidden', !isWebView);
  document.getElementById('shopGoogleWrap')?.classList.toggle('hidden', isWebView);
  if (!isWebView) renderGoogleSignInButton();
  openSmoothModal('authModal');
}

function openSmoothModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  clearTimeout(el._closeTimer);
  el.classList.remove('hidden');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => el.classList.add('is-open'));
  });
}

function closeSmoothModal(id) {
  const el = document.getElementById(id);
  if (!el || el.classList.contains('hidden')) return;
  el.classList.remove('is-open');
  clearTimeout(el._closeTimer);
  el._closeTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, 240);
}

function closeAuthModal() {
  closeSmoothModal('authModal');
}

function openCartModal() {
  renderCartModal();
  openSmoothModal('cartModal');
}

function closeCartModal() {
  closeSmoothModal('cartModal');
}

function logoutBuyer(silent = false) {
  sessionStorage.removeItem(BUYER_SESSION_KEY);
  sessionStorage.removeItem(FORM_DRAFT_KEY);
  sessionStorage.removeItem('mstsc_shop_post_login_v1');
  try {
    if (window.liff && window.liff.isLoggedIn()) {
      window.liff.logout();
    }
  } catch {
    // ignore liff logout error
  }
  state.buyerAuth = { idToken: '', lineAccessToken: '', name: '', email: '', stdId: '', className: '' };
  document.getElementById('buyerAutoInfoCard')?.classList.add('hidden');
  const classEl = document.getElementById('inputBuyerClass');
  if (classEl) {
    classEl.value = '';
    classEl.readOnly = false;
    classEl.classList.remove('bg-zinc-50');
  }
  const phoneEl = document.getElementById('inputBuyerPhone');
  if (phoneEl) phoneEl.value = '';
  const addrEl = document.getElementById('inputShippingAddress');
  if (addrEl) addrEl.value = '';
  closeAuthModal();
  updateAuthUI();
  if (!silent) {
    showToast('ออกจากระบบเรียบร้อยแล้ว', 'info');
    switchView('catalog');
  }
}

function renderGoogleSignInButton() {
  const container = document.getElementById('googleSignInContainer');
  if (!container) return;
  const gis = window.google?.accounts?.id;
  if (!gis) {
    setTimeout(renderGoogleSignInButton, 350);
    return;
  }
  gis.initialize({
    client_id: ENV_CONFIG.GOOGLE_CLIENT_ID,
    hosted_domain: ENV_CONFIG.ALLOWED_EMAIL_DOMAIN,
    auto_select: false,
    callback: (response) => {
      const payload = decodeJwtPayload(response?.credential);
      const email = String(payload?.email || '').trim().toLowerCase();
      const hd = String(payload?.hd || '').trim().toLowerCase();
      if (!payload || !email.endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`) || hd !== ENV_CONFIG.ALLOWED_EMAIL_DOMAIN) {
        showToast('กรุณาเข้าสู่ระบบด้วยอีเมลองค์กร (@mst.ac.th) เท่านั้น', 'error');
        return;
      }
      const sess = {
        idToken: response.credential,
        email,
        name: payload.name || email,
        exp: Number(payload.exp) || 0
      };
      sessionStorage.setItem(BUYER_SESSION_KEY, JSON.stringify(sess));
      state.buyerAuth = { idToken: sess.idToken, lineAccessToken: '', name: sess.name, email: sess.email, stdId: '', className: '' };
      updateAuthUI();
      closeAuthModal();
      syncBuyerProfileFromServer();
      showToast(`เข้าสู่ระบบสำเร็จ: ${sess.name}`, 'success');
      if (state.postLoginTarget) {
        const target = state.postLoginTarget;
        state.postLoginTarget = '';
        switchView(target);
      }
    }
  });
  container.innerHTML = '';
  gis.renderButton(container, { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', width: 280 });
}

let shopLiffInitPromise = null;
const SHOP_POST_LOGIN_KEY = 'mstsc_shop_post_login_v1';

function getShopLiffId() {
  return String(ENV_CONFIG.LIFF_IDS?.SHOP || '').trim();
}

function getCleanShopRedirectUri() {
  const u = new URL(window.location.href);
  ['code', 'state', 'liffClientId', 'liffRedirectUri', 'error', 'error_description'].forEach((k) =>
    u.searchParams.delete(k)
  );
  return u.toString();
}

async function ensureShopLiffReady() {
  const liffId = getShopLiffId();
  if (!window.liff || !liffId) return false;
  if (!shopLiffInitPromise) {
    shopLiffInitPromise = window.liff.init({ liffId }).catch((err) => {
      shopLiffInitPromise = null;
      throw err;
    });
  }
  await shopLiffInitPromise;
  return true;
}

async function syncBuyerProfileFromServer() {
  if (!state.buyerAuth.idToken && !state.buyerAuth.lineAccessToken) {
    return { ok: false, message: 'ยังไม่ได้เข้าสู่ระบบ' };
  }
  try {
    const { data } = await ApiClient.postGateway(
      SHOP_API,
      { action: 'getBuyerProfile' },
      { idToken: state.buyerAuth.idToken, lineAccessToken: state.buyerAuth.lineAccessToken }
    );
    if (data.status !== 'success' || !data.buyer) {
      return { ok: false, message: data.message || 'ไม่สามารถดึงข้อมูลผู้ซื้อได้', isSessionExpired: Boolean(data.isSessionExpired) };
    }
    const b = data.buyer;
    if (b.name) state.buyerAuth.name = stripThaiPrefix(b.name);
    state.buyerAuth.stdId = b.stdId || '';
    state.buyerAuth.className = b.className || '';
    updateAuthUI();

    const card = document.getElementById('buyerAutoInfoCard');
    if (card) {
      document.getElementById('buyerAutoName').textContent = stripThaiPrefix(b.name) || b.stdId;
      document.getElementById('buyerAutoMeta').textContent = `รหัส ${b.stdId}${b.className ? ` · ${b.className}` : ''}`;
      card.classList.remove('hidden');
    }

    const classEl = document.getElementById('inputBuyerClass');
    if (classEl && b.className) {
      classEl.value = b.className;
      classEl.readOnly = Boolean(b.fromCoreDb);
      classEl.classList.toggle('bg-zinc-50', Boolean(b.fromCoreDb));
    }
    const phoneEl = document.getElementById('inputBuyerPhone');
    if (phoneEl && !phoneEl.value.trim() && b.phone) phoneEl.value = b.phone;
    const addrEl = document.getElementById('inputShippingAddress');
    if (addrEl && !addrEl.value.trim() && b.shippingAddress) addrEl.value = b.shippingAddress;
    saveDraft();
    return { ok: true, buyer: b };
  } catch {
    return { ok: false, message: 'ไม่สามารถเชื่อมต่อระบบยืนยันตัวตนได้' };
  }
}

async function tryInitLineLiff() {
  if (state.buyerAuth.idToken) return;
  try {
    const ready = await ensureShopLiffReady();
    if (!ready || !window.liff.isLoggedIn()) return;
    const token = window.liff.getAccessToken();
    if (!token) return;
    const prof = await window.liff.getProfile().catch(() => null);
    state.buyerAuth = {
      idToken: '',
      lineAccessToken: token,
      name: prof?.displayName || 'สมาชิก LINE Connect',
      email: '',
      stdId: '',
      className: ''
    };
    const res = await syncBuyerProfileFromServer();
    if (!res.ok) {
      logoutBuyer(true);
      showToast(res.message || 'กรุณาผูกบัญชีในระบบ MSTSC Connect ก่อนใช้งาน', 'error');
      return;
    }
    updateAuthUI();
    const savedTarget = sessionStorage.getItem(SHOP_POST_LOGIN_KEY) || '';
    if (savedTarget) {
      sessionStorage.removeItem(SHOP_POST_LOGIN_KEY);
      switchView(savedTarget);
    }
  } catch (err) {
    console.warn('Shop LIFF init skipped:', err?.message || err);
  }
}

async function triggerShopLineLogin() {
  const liffId = getShopLiffId();
  if (!liffId) {
    showToast('ยังไม่ได้ตั้งค่า LINE LIFF ID สำหรับร้านค้า กรุณาใช้ Google @mst.ac.th', 'error');
    return;
  }
  if (!window.liff) {
    showToast('กำลังโหลด LINE SDK กรุณาลองกดใหม่อีกครั้ง', 'error');
    return;
  }
  try {
    if (state.postLoginTarget) {
      sessionStorage.setItem(SHOP_POST_LOGIN_KEY, state.postLoginTarget);
    }
    await ensureShopLiffReady();
    if (!window.liff.isLoggedIn()) {
      window.liff.login({ redirectUri: getCleanShopRedirectUri() });
      return;
    }
    const token = window.liff.getAccessToken() || '';
    if (!token) {
      window.liff.logout();
      window.liff.login({ redirectUri: getCleanShopRedirectUri() });
      return;
    }
    const prof = await window.liff.getProfile().catch(() => null);
    state.buyerAuth = {
      idToken: '',
      lineAccessToken: token,
      name: prof?.displayName || 'สมาชิก LINE Connect',
      email: '',
      stdId: '',
      className: ''
    };
    const res = await syncBuyerProfileFromServer();
    if (!res.ok) {
      logoutBuyer(true);
      showToast(res.message || 'กรุณายืนยันตัวตนและผูกบัญชีในระบบ MSTSC Connect ก่อนใช้งาน', 'error');
      return;
    }
    closeAuthModal();
    showToast(`เข้าสู่ระบบสำเร็จ: ${state.buyerAuth.name}`, 'success');
    const target = state.postLoginTarget || sessionStorage.getItem(SHOP_POST_LOGIN_KEY) || '';
    state.postLoginTarget = '';
    sessionStorage.removeItem(SHOP_POST_LOGIN_KEY);
    if (target) switchView(target);
  } catch (err) {
    console.error('Shop LINE Login Error:', err);
    showToast('ไม่สามารถเชื่อมต่อ LINE ได้ กรุณาตรวจสอบ LIFF Endpoint หรือใช้ Google @mst.ac.th', 'error');
  }
}

// =========================================================================
// NAVIGATION, HERO BANNER & CATALOG
// =========================================================================
function switchView(viewName) {
  ['catalog', 'detail', 'checkout', 'payment', 'orders'].forEach((name) => {
    document.getElementById(`view-${name}`)?.classList.toggle('hidden', name !== viewName);
  });
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    const isActive = btn.dataset.nav === viewName || (viewName === 'detail' && btn.dataset.nav === 'catalog');
    btn.classList.toggle('active', isActive);
  });

  if (viewName === 'checkout') renderCheckoutView();
  if (viewName === 'orders') loadMyOrders();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderHeroBanners() {
  const banners = Array.isArray(state.settings?.banners) ? state.settings.banners : [];
  const section = document.getElementById('heroBannerSection');
  const track = document.getElementById('heroBannerTrack');
  const dots = document.getElementById('heroBannerDots');
  const prev = document.getElementById('heroBannerPrev');
  const next = document.getElementById('heroBannerNext');

  clearInterval(state.bannerTimer);
  if (banners.length === 0) {
    section.classList.add('hidden');
    return;
  }

  section.classList.remove('hidden');
  state.bannerIdx = 0;

  track.innerHTML = banners
    .map((b) => {
      const clickable = b.product_id ? `data-open-product="${escapeHtml(b.product_id)}" role="button"` : '';
      const cursor = b.product_id ? 'cursor-pointer' : '';
      return `
        <div ${clickable} class="w-full shrink-0 aspect-[16/7] sm:aspect-[21/7] relative ${cursor} bg-zinc-100">
          <img src="${escapeHtml(safeImageUrl(b.image_url))}" alt="${escapeHtml(b.title || 'MSTSC Banner')}" class="w-full h-full object-cover">
          ${b.title ? `<div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 via-black/20 to-transparent px-5 py-4"><p class="text-white text-sm sm:text-base font-bold drop-shadow">${escapeHtml(b.title)}</p></div>` : ''}
        </div>`;
    })
    .join('');

  const multi = banners.length > 1;
  prev.classList.toggle('hidden', !multi);
  next.classList.toggle('hidden', !multi);
  dots.innerHTML = multi
    ? banners.map((_, i) => `<button type="button" data-banner-dot="${i}" class="carousel-dot ${i === 0 ? 'active' : ''}" aria-label="สไลด์ ${i + 1}"></button>`).join('')
    : '';

  updateHeroSlide(0);
  if (multi) {
    state.bannerTimer = setInterval(() => updateHeroSlide((state.bannerIdx + 1) % banners.length), 5500);
  }
}

function updateHeroSlide(idx) {
  const banners = state.settings?.banners || [];
  if (banners.length === 0) return;
  state.bannerIdx = ((idx % banners.length) + banners.length) % banners.length;
  document.getElementById('heroBannerTrack').style.transform = `translateX(-${state.bannerIdx * 100}%)`;
  document.querySelectorAll('[data-banner-dot]').forEach((d, i) => d.classList.toggle('active', i === state.bannerIdx));
}

async function loadStorefront() {
  const skeleton = document.getElementById('catalogSkeleton');
  const grid = document.getElementById('productGrid');
  const empty = document.getElementById('catalogEmpty');
  const retryBtn = document.getElementById('btnRetryStorefront');

  skeleton.classList.remove('hidden');
  grid.classList.add('hidden');
  empty.classList.add('hidden');

  try {
    const { data } = await ApiClient.postGateway(SHOP_API, { action: 'getStorefront' });
    skeleton.classList.add('hidden');

    if (data.status !== 'success') {
      document.getElementById('catalogEmptyTitle').textContent = 'ไม่สามารถโหลดรายการสินค้าได้ในขณะนี้';
      document.getElementById('catalogEmptySub').textContent = data.message || 'กรุณาลองรีเฟรชใหม่อีกครั้ง';
      retryBtn.classList.remove('hidden');
      empty.classList.remove('hidden');
      return;
    }

    state.settings = data.settings || {};
    state.products = data.products || [];
    state.variants = data.variants || [];

    // ซิงค์ราคาในตะกร้าให้ตรงฐานข้อมูลล่าสุด
    state.cart = state.cart
      .map((item) => {
        const latestVar = state.variants.find((v) => v.id === item.variantId);
        const latestProd = latestVar ? state.products.find((p) => p.id === latestVar.product_id) : null;
        if (!latestVar || !latestProd) return null;
        return {
          ...item,
          productName: latestProd.name,
          variantLabel: latestVar.label,
          imageUrl: latestProd.image_url || '',
          price: Number(latestVar.price)
        };
      })
      .filter(Boolean);
    saveCart();

    document.getElementById('storeNameHeading').textContent = state.settings.store_name || 'Official Shop';
    document.getElementById('reserveMinutesLabel').textContent = String(state.settings.reserve_minutes || 15);

    const storeOpen = isStoreCurrentlyOpen();
    const statusPill = document.getElementById('storeStatusPill');
    document.getElementById('storeStatusDot').className = `w-2 h-2 rounded-full ${storeOpen ? 'bg-emerald-500' : 'bg-zinc-400'}`;
    document.getElementById('storeStatusText').textContent = storeOpen ? 'เปิดรับคำสั่งซื้อ' : 'สิ้นสุดการรับสั่งซื้อ';
    statusPill.classList.remove('hidden');

    if (state.settings.announcement) {
      document.getElementById('announcementText').textContent = state.settings.announcement;
      document.getElementById('announcementBox').classList.remove('hidden');
    } else {
      document.getElementById('announcementBox').classList.add('hidden');
    }

    renderHeroBanners();
    renderCategories();
    renderProducts();
    applyStoreDeliveryMode();
  } catch {
    skeleton.classList.add('hidden');
    document.getElementById('catalogEmptyTitle').textContent = 'เชื่อมต่อระบบร้านค้าไม่สำเร็จ';
    document.getElementById('catalogEmptySub').textContent = 'กรุณาตรวจสอบอินเทอร์เน็ตแล้วกดลองใหม่อีกครั้ง';
    retryBtn.classList.remove('hidden');
    empty.classList.remove('hidden');
  }
}

function renderCategories() {
  const bar = document.getElementById('categoryFilterBar');
  const cats = ['ทั้งหมด', ...new Set(state.products.map((p) => p.category || 'ทั่วไป'))];
  if (cats.length <= 2) {
    bar.innerHTML = '';
    return;
  }
  bar.innerHTML = cats
    .map((cat) => {
      const active = cat === state.selectedCategory;
      const cls = active
        ? 'bg-zinc-950 text-white border-zinc-950'
        : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400';
      return `<button type="button" data-cat="${escapeHtml(cat)}" class="px-4 py-1.5 rounded-full border text-xs font-semibold shrink-0 transition ${cls}">${escapeHtml(cat)}</button>`;
    })
    .join('');
}

function renderProducts() {
  const grid = document.getElementById('productGrid');
  const empty = document.getElementById('catalogEmpty');
  const retryBtn = document.getElementById('btnRetryStorefront');

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.products.filter((p) => {
    if (state.selectedCategory !== 'ทั้งหมด' && (p.category || 'ทั่วไป') !== state.selectedCategory) return false;
    if (q) {
      const hay = `${p.name} ${p.description || ''} ${p.category || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return state.variants.some((v) => v.product_id === p.id);
  });

  if (filtered.length === 0) {
    grid.classList.add('hidden');
    document.getElementById('catalogEmptyTitle').textContent = q
      ? `ไม่พบสินค้าที่ตรงกับ "${state.searchQuery}"`
      : 'ยังไม่มีสินค้าที่เปิดจำหน่ายในขณะนี้';
    document.getElementById('catalogEmptySub').textContent = q
      ? 'ลองค้นหาด้วยคำอื่นหรือเลือกหมวดหมู่ทั้งหมด'
      : 'โปรดติดตามประกาศรอบเปิดจำหน่ายสินค้าจากสภานักเรียน ม.ส.ธ.';
    retryBtn.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  grid.classList.remove('hidden');

  const storeOpen = isStoreCurrentlyOpen();

  grid.innerHTML = filtered
    .map((p) => {
      const pVariants = state.variants.filter((v) => v.product_id === p.id);
      const minVar = pVariants.reduce((best, cur) => (Number(cur.price) < Number(best.price) ? cur : best), pVariants[0]);
      const isReady = p.sale_mode === 'READY';
      const totalAvail = pVariants.reduce((sum, v) => sum + Math.max(0, Number(v.available_stock || 0)), 0);
      const allOut = isReady && totalAvail <= 0;
      const isClosedOrOut = !storeOpen || allOut;
      const ribbonText = !storeOpen ? 'สิ้นสุดการสั่งซื้อ' : allOut ? 'สินค้าหมด' : '';
      const pillText = !storeOpen
        ? 'สิ้นสุดการรับสั่งซื้อ'
        : allOut
          ? 'สินค้าหมด'
          : isReady
            ? `คงเหลือ ${totalAvail} ชิ้น`
            : 'เปิดพรีออเดอร์';
      const pillCls = isClosedOrOut
        ? 'bg-zinc-100 text-zinc-500'
        : isReady
          ? 'bg-emerald-50 text-emerald-700'
          : 'bg-zinc-100 text-zinc-800';

      const priceNum = Number(minVar.price);
      const compareNum = Number(minVar.compare_price || 0);
      const showCompare = compareNum > priceNum;

      return `
        <article data-open-product="${escapeHtml(p.id)}" role="button" tabindex="0" class="mst-card mst-card-hover p-3 flex flex-col gap-3 cursor-pointer group">
          <div class="aspect-square rounded-2xl bg-zinc-50 relative overflow-hidden">
            <img src="${escapeHtml(safeImageUrl(p.image_url))}" alt="${escapeHtml(p.name)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ${isClosedOrOut ? 'grayscale opacity-75' : ''}">
            ${ribbonText ? `<span class="shop-ribbon">${escapeHtml(ribbonText)}</span>` : ''}
          </div>
          <div class="px-1 pb-1 flex-1 flex flex-col gap-2">
            <h3 class="font-bold text-zinc-950 text-xs sm:text-sm leading-snug line-clamp-2">${escapeHtml(p.name)}</h3>
            <div>
              <span class="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${pillCls}">${escapeHtml(pillText)}</span>
            </div>
            <div class="mt-auto pt-2 border-t border-zinc-100 flex items-baseline gap-1.5">
              <span class="text-sm sm:text-base font-extrabold ${isClosedOrOut ? 'text-zinc-500' : 'text-zinc-950'}">฿${priceNum.toLocaleString()}</span>
              ${showCompare ? `<span class="text-[11px] text-zinc-400 line-through">฿${compareNum.toLocaleString()}</span>` : ''}
            </div>
          </div>
        </article>`;
    })
    .join('');
}

// =========================================================================
// PRODUCT DETAIL + GALLERY + INTERACTIVE SIZE CHART
// =========================================================================
function isSizeRowMatch(rowSize, variantLabel) {
  const rs = String(rowSize || '').trim().toLowerCase();
  const vl = String(variantLabel || '').trim().toLowerCase();
  if (!rs || !vl) return false;
  if (rs === vl) return true;
  const stripped = vl.replace(/^(ไซส์|size|ขนาด)\s*/i, '').trim();
  return stripped === rs || vl.split(/[\s/(),-]+/).includes(rs);
}

function openProductDetail(productId) {
  const p = state.products.find((item) => item.id === productId);
  if (!p) return;
  const pVariants = state.variants.filter((v) => v.product_id === p.id);
  if (pVariants.length === 0) return;

  state.activeProductId = p.id;
  const firstAvail = pVariants.find((v) => p.sale_mode !== 'READY' || Number(v.available_stock) > 0) || pVariants[0];
  state.detailVariantId = firstAvail.id;
  state.detailGalleryIdx = 0;
  state.detailQty = 1;

  renderProductDetail();
  switchView('detail');
}

function getActiveProductGallery(p) {
  const list = Array.isArray(p.gallery) && p.gallery.length > 0 ? p.gallery : [p.image_url].filter(Boolean);
  return list.length > 0 ? list : ['/logo.webp'];
}

function renderDetailGallery(p) {
  const imgs = getActiveProductGallery(p);
  state.detailGalleryIdx = ((state.detailGalleryIdx % imgs.length) + imgs.length) % imgs.length;

  document.getElementById('detailGalleryImg').src = safeImageUrl(imgs[state.detailGalleryIdx]);
  const multi = imgs.length > 1;
  document.getElementById('detailGalleryPrev').classList.toggle('hidden', !multi);
  document.getElementById('detailGalleryNext').classList.toggle('hidden', !multi);

  document.getElementById('detailGalleryDots').innerHTML = multi
    ? imgs.map((_, i) => `<button type="button" data-gallery-idx="${i}" class="gallery-dot ${i === state.detailGalleryIdx ? 'active' : ''}"></button>`).join('')
    : '';

  const thumbs = document.getElementById('detailGalleryThumbs');
  if (multi) {
    thumbs.classList.remove('hidden');
    thumbs.innerHTML = imgs
      .map(
        (u, i) => `
        <button type="button" data-gallery-idx="${i}" class="w-16 h-16 rounded-2xl overflow-hidden border-2 shrink-0 transition ${i === state.detailGalleryIdx ? 'border-zinc-950' : 'border-zinc-200 opacity-70 hover:opacity-100'}">
          <img src="${escapeHtml(safeImageUrl(u))}" alt="" class="w-full h-full object-cover">
        </button>`
      )
      .join('');
  } else {
    thumbs.classList.add('hidden');
  }
}

function renderProductDetail() {
  const p = state.products.find((item) => item.id === state.activeProductId);
  if (!p) return;
  const pVariants = state.variants.filter((v) => v.product_id === p.id);
  const activeVar = pVariants.find((v) => v.id === state.detailVariantId) || pVariants[0];
  state.detailVariantId = activeVar.id;

  renderDetailGallery(p);

  const storeOpen = isStoreCurrentlyOpen();
  const isReady = p.sale_mode === 'READY';
  const avail = Number(activeVar.available_stock || 0);
  const outOfStock = isReady && avail <= 0;
  const canBuy = storeOpen && !outOfStock;

  const priceNum = Number(activeVar.price);
  const compareNum = Number(activeVar.compare_price || 0);
  const hasDiscount = compareNum > priceNum;
  const pct = hasDiscount ? Math.round(((compareNum - priceNum) / compareNum) * 100) : 0;
  const saveAmt = hasDiscount ? compareNum - priceNum : 0;

  document.getElementById('detailTitle').textContent = p.name;

  const badges = [];
  if (hasDiscount) {
    badges.push(`<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-zinc-100 text-zinc-900 text-[11px] font-bold"><i class="fa-solid fa-tag text-[10px]"></i>ลด ${pct}% ประหยัด ฿${saveAmt.toLocaleString()}</span>`);
  }
  if (!storeOpen) {
    badges.push('<span class="px-3 py-1 rounded-full bg-zinc-100 text-zinc-500 text-[11px] font-semibold">สิ้นสุดการรับสั่งซื้อแล้ว</span>');
  } else if (outOfStock) {
    badges.push('<span class="px-3 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 text-[11px] font-semibold">สินค้าหมด</span>');
  } else if (isReady) {
    badges.push(`<span class="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">พร้อมส่ง · คงเหลือ ${avail} ชิ้น</span>`);
  } else {
    badges.push('<span class="px-3 py-1 rounded-full bg-zinc-100 text-zinc-800 text-[11px] font-semibold">เปิดพรีออเดอร์</span>');
  }
  badges.push(`<span class="px-3 py-1 rounded-full border border-zinc-200 text-zinc-500 text-[11px] font-medium">จำกัด ${Number(p.max_per_user || 5)} ชิ้น/คน</span>`);
  document.getElementById('detailBadges').innerHTML = badges.join('');

  // Size Tiles
  document.getElementById('detailVariantsGrid').innerHTML = pVariants
    .map((v) => {
      const sel = v.id === activeVar.id;
      const vOut = isReady && Number(v.available_stock || 0) <= 0;
      return `
        <button type="button" data-detail-var="${escapeHtml(v.id)}" ${vOut ? 'disabled' : ''} class="size-tile px-2 py-2.5 text-center flex flex-col items-center justify-center gap-0.5 ${sel ? 'active' : ''} ${vOut ? 'opacity-40 line-through cursor-not-allowed' : ''}">
          <span class="text-xs font-extrabold leading-tight">${escapeHtml(v.label)}</span>
          <span class="size-tile-price text-[10px] font-semibold text-zinc-500">฿${Number(v.price).toLocaleString()}</span>
        </button>`;
    })
    .join('');

  // Description
  const desc = String(p.description || '').trim();
  document.getElementById('detailDescWrap').classList.toggle('hidden', !desc);
  document.getElementById('detailDescription').textContent = desc;

  // Interactive Size Chart
  const chart = Array.isArray(p.size_chart) ? p.size_chart : [];
  const chartWrap = document.getElementById('detailSizeChartWrap');
  if (chart.length > 0) {
    chartWrap.classList.remove('hidden');
    document.getElementById('detailSizeChartBody').innerHTML = chart
      .map((row) => {
        const hit = isSizeRowMatch(row.size, activeVar.label);
        return `
          <tr class="${hit ? 'size-row-active' : 'text-zinc-600'}">
            <td class="py-2.5 px-4 font-bold">${escapeHtml(row.size)}</td>
            <td class="py-2.5 px-4">${escapeHtml(row.chest || '-')}</td>
            <td class="py-2.5 px-4">${escapeHtml(row.length || '-')}</td>
          </tr>`;
      })
      .join('');
  } else {
    chartWrap.classList.add('hidden');
  }

  // Price & Buy CTA (Desktop + Mobile)
  const priceText = `฿${priceNum.toLocaleString()}`;
  const cmpText = `฿${compareNum.toLocaleString()}`;
  document.getElementById('detailPrice').textContent = priceText;
  document.getElementById('mobileDetailPrice').textContent = priceText;
  ['detailComparePrice', 'mobileDetailComparePrice'].forEach((id) => {
    const el = document.getElementById(id);
    el.textContent = cmpText;
    el.classList.toggle('hidden', !hasDiscount);
  });

  document.getElementById('detailQtyVal').textContent = String(state.detailQty);
  const ctaLabel = !storeOpen ? 'ปิดรับออเดอร์แล้ว' : outOfStock ? 'สินค้าหมด' : 'เพิ่มลงตะกร้า';
  ['btnDetailAddCart', 'btnMobileDetailAddCart'].forEach((id) => {
    const btn = document.getElementById(id);
    btn.disabled = !canBuy;
    btn.textContent = ctaLabel;
  });
}

// =========================================================================
// CART (MODAL) & CHECKOUT (VIEW)
// =========================================================================
function saveCart() {
  try {
    sessionStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
  } catch {
    // ignore
  }
  updateCartBadges();
}

function loadCart() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(CART_STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) state.cart = saved;
  } catch {
    state.cart = [];
  }
  updateCartBadges();
}

function updateCartBadges() {
  const totalQty = state.cart.reduce((sum, i) => sum + (Number(i.qty) || 0), 0);
  ['desktopCartBadge', 'mobileCartBadge'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('hidden', totalQty === 0);
    bumpBadge(el, String(totalQty));
  });
}

function addToCart(variantId, qtyToAdd = 1, silent = false) {
  const v = state.variants.find((item) => item.id === variantId);
  const p = v ? state.products.find((prod) => prod.id === v.product_id) : null;
  if (!v || !p) return false;

  const existing = state.cart.find((c) => c.variantId === variantId);
  const currentProdTotal = state.cart.filter((c) => c.productId === p.id).reduce((s, c) => s + c.qty, 0);

  if (currentProdTotal + qtyToAdd > (Number(p.max_per_user) || 5)) {
    showToast(`จำกัดการสั่งซื้อ ${p.name} ไม่เกิน ${p.max_per_user} ชิ้น/คน`, 'error');
    return false;
  }
  if (p.sale_mode === 'READY' && (existing ? existing.qty : 0) + qtyToAdd > Number(v.available_stock)) {
    showToast('จำนวนสินค้าเกินสต็อกคงเหลือ', 'error');
    return false;
  }

  if (existing) {
    existing.qty += qtyToAdd;
  } else {
    state.cart.push({
      variantId: v.id,
      productId: p.id,
      productName: p.name,
      variantLabel: v.label,
      imageUrl: p.image_url || '',
      price: Number(v.price),
      qty: qtyToAdd
    });
  }
  saveCart();
  if (!silent) showToast(`เพิ่ม "${p.name} (${v.label})" ลงตะกร้าแล้ว`, 'success');
  return true;
}

function renderCartModal() {
  const empty = document.getElementById('cartModalEmpty');
  const list = document.getElementById('cartModalList');
  const clearBtn = document.getElementById('btnClearCart');
  const proceedBtn = document.getElementById('btnProceedCheckout');

  if (state.cart.length === 0) {
    empty.classList.remove('hidden');
    list.classList.add('hidden');
    clearBtn.classList.add('hidden');
    proceedBtn.disabled = true;
    document.getElementById('cartModalTotal').textContent = '฿0';
    return;
  }

  empty.classList.add('hidden');
  list.classList.remove('hidden');
  clearBtn.classList.remove('hidden');
  proceedBtn.disabled = false;

  let total = 0;
  list.innerHTML = state.cart
    .map((item, idx) => {
      total += item.price * item.qty;
      return `
        <div class="rounded-2xl border border-zinc-200/80 p-3 flex items-center gap-3">
          <img src="${escapeHtml(safeImageUrl(item.imageUrl))}" alt="" class="w-12 h-12 rounded-xl object-cover bg-zinc-50 border border-zinc-100 shrink-0">
          <div class="min-w-0 flex-1">
            <p class="font-bold text-zinc-950 text-xs truncate">${escapeHtml(item.productName)}</p>
            <p class="text-[11px] text-zinc-500">${escapeHtml(item.variantLabel)} · ฿${item.price.toLocaleString()}</p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-cart-dec="${idx}" class="w-7 h-7 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-700 font-bold text-xs transition">-</button>
            <span class="w-5 text-center text-xs font-extrabold text-zinc-950">${item.qty}</span>
            <button type="button" data-cart-inc="${idx}" class="w-7 h-7 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-700 font-bold text-xs transition">+</button>
            <button type="button" data-cart-del="${idx}" title="ลบ" class="w-7 h-7 rounded-full text-zinc-400 hover:text-red-600 transition"><i class="fa-solid fa-trash text-[10px]"></i></button>
          </div>
        </div>`;
    })
    .join('');

  document.getElementById('cartModalTotal').textContent = `฿${total.toLocaleString()}`;
}

function applyStoreDeliveryMode() {
  const mode = state.settings?.delivery_mode || 'PICKUP_ONLY';
  const group = document.getElementById('deliveryMethodGroup');
  const notice = document.getElementById('deliveryFixedNotice');
  const icon = document.getElementById('deliveryFixedIcon');
  const text = document.getElementById('deliveryFixedText');

  if (mode === 'PICKUP_ONLY') {
    group?.classList.add('hidden');
    notice?.classList.remove('hidden');
    if (icon) icon.className = 'fa-solid fa-school text-zinc-900';
    if (text) text.textContent = 'รอบนี้เปิดให้รับสินค้าที่ห้องสภานักเรียนเท่านั้น';
    setDeliveryMethod('PICKUP', true);
  } else if (mode === 'SHIPPING_ONLY') {
    group?.classList.add('hidden');
    notice?.classList.remove('hidden');
    const fee = Number(state.settings?.shipping_fee || 0);
    if (icon) icon.className = 'fa-solid fa-truck-fast text-zinc-900';
    if (text) text.textContent = fee > 0 ? `รอบนี้จัดส่งพัสดุเท่านั้น (ค่าส่ง ${fee.toLocaleString()} บาท)` : 'รอบนี้จัดส่งพัสดุฟรีตามที่อยู่เท่านั้น';
    setDeliveryMethod('SHIPPING', true);
  } else {
    group?.classList.remove('hidden');
    notice?.classList.add('hidden');
    const fee = Number(state.settings?.shipping_fee || 0);
    const labelEl = document.getElementById('shippingBtnLabel');
    if (labelEl) labelEl.textContent = fee > 0 ? `จัดส่ง (+${fee} ฿)` : 'จัดส่ง (ฟรี)';
    setDeliveryMethod(state.deliveryMethod, true);
  }
}

function calcClientShippingFee(subtotal) {
  if (state.deliveryMethod !== 'SHIPPING') return 0;
  const baseFee = Math.max(0, Number(state.settings?.shipping_fee || 0));
  const freeMin = Math.max(0, Number(state.settings?.free_shipping_min || 0));
  if (freeMin > 0 && subtotal >= freeMin) return 0;
  return baseFee;
}

function setDeliveryMethod(method, fromPolicy = false) {
  const mode = state.settings?.delivery_mode || 'BOTH';
  if (!fromPolicy && mode === 'PICKUP_ONLY') method = 'PICKUP';
  if (!fromPolicy && mode === 'SHIPPING_ONLY') method = 'SHIPPING';

  state.deliveryMethod = method === 'SHIPPING' ? 'SHIPPING' : 'PICKUP';
  document.querySelectorAll('[data-delivery]').forEach((btn) => {
    const active = btn.dataset.delivery === state.deliveryMethod;
    btn.classList.toggle('active', active);
    btn.classList.toggle('text-zinc-700', !active);
  });
  document.getElementById('shippingAddressWrap')?.classList.toggle('hidden', state.deliveryMethod !== 'SHIPPING');
  saveDraft();
  if (state.cart.length > 0) renderCheckoutView();
}

function renderCheckoutView() {
  const emptyBox = document.getElementById('checkoutEmptyBox');
  const grid = document.getElementById('checkoutContentGrid');
  const listEl = document.getElementById('checkoutItemsList');

  if (state.cart.length === 0) {
    emptyBox.classList.remove('hidden');
    grid.classList.add('hidden');
    return;
  }
  emptyBox.classList.add('hidden');
  grid.classList.remove('hidden');

  let total = 0;
  let totalItems = 0;
  listEl.innerHTML = state.cart
    .map((item, idx) => {
      total += item.price * item.qty;
      totalItems += item.qty;
      return `
        <div class="mst-card p-4 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <img src="${escapeHtml(safeImageUrl(item.imageUrl))}" alt="" class="w-12 h-12 rounded-xl object-cover bg-zinc-50 border border-zinc-100 shrink-0">
            <div class="min-w-0">
              <p class="font-bold text-zinc-950 text-sm truncate">${escapeHtml(item.productName)}</p>
              <p class="text-xs text-zinc-500 mt-0.5">${escapeHtml(item.variantLabel)} · ฿${item.price.toLocaleString()}</p>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-cart-dec="${idx}" class="w-8 h-8 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-700 font-bold text-xs transition">-</button>
            <span class="w-6 text-center text-xs font-extrabold text-zinc-950">${item.qty}</span>
            <button type="button" data-cart-inc="${idx}" class="w-8 h-8 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-700 font-bold text-xs transition">+</button>
            <button type="button" data-cart-del="${idx}" title="ลบ" class="w-8 h-8 rounded-full text-zinc-400 hover:text-red-600 transition"><i class="fa-solid fa-trash text-[11px]"></i></button>
          </div>
        </div>`;
    })
    .join('');

  const shippingFee = calcClientShippingFee(total);
  const grandTotal = total + shippingFee;
  const baseFee = Math.max(0, Number(state.settings?.shipping_fee || 0));
  const freeMin = Math.max(0, Number(state.settings?.free_shipping_min || 0));

  document.getElementById('checkoutItemCount').textContent = `${totalItems} ชิ้น`;
  document.getElementById('checkoutSubtotalAmount').textContent = `${total.toLocaleString()} บาท`;

  const shipRow = document.getElementById('checkoutShippingRow');
  const shipFeeEl = document.getElementById('checkoutShippingFee');
  const hintEl = document.getElementById('freeShippingHint');

  if (state.deliveryMethod === 'SHIPPING') {
    shipRow?.classList.remove('hidden');
    if (shipFeeEl) shipFeeEl.textContent = shippingFee > 0 ? `${shippingFee.toLocaleString()} บาท` : 'ฟรี';
    if (hintEl) {
      if (baseFee > 0 && freeMin > 0) {
        const diff = freeMin - total;
        hintEl.textContent = diff > 0
          ? `สั่งสินค้าเพิ่มอีก ${diff.toLocaleString()} บาท รับสิทธิ์จัดส่งฟรี!`
          : 'คุณได้รับสิทธิ์จัดส่งฟรีแล้ว!';
        hintEl.classList.remove('hidden');
      } else {
        hintEl.classList.add('hidden');
      }
    }
  } else {
    shipRow?.classList.add('hidden');
    hintEl?.classList.add('hidden');
  }

  document.getElementById('checkoutTotalAmount').textContent = `${grandTotal.toLocaleString()} บาท`;
}

// =========================================================================
// ORDER, PAYMENT & SLIP
// =========================================================================
async function submitOrder() {
  if (state.busy.order) return;
  if (!state.buyerAuth.idToken && !state.buyerAuth.lineAccessToken) {
    showToast('กรุณาเข้าสู่ระบบก่อนยืนยันคำสั่งซื้อ', 'info');
    openAuthModal('checkout');
    return;
  }
  if (!document.getElementById('chkPdpaConsent').checked) {
    showToast('กรุณากดยอมรับนโยบายคุ้มครองข้อมูลส่วนบุคคล (PDPA)', 'error');
    return;
  }

  const buyerClass = document.getElementById('inputBuyerClass').value.trim();
  const phone = document.getElementById('inputBuyerPhone').value.trim();
  const shippingAddress = document.getElementById('inputShippingAddress').value.trim();

  if (state.deliveryMethod === 'SHIPPING' && shippingAddress.length < 10) {
    showToast('กรุณากรอกที่อยู่จัดส่งพัสดุให้ครบถ้วน', 'error');
    return;
  }

  state.busy.order = true;
  const btn = document.getElementById('btnSubmitOrder');
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span>กำลังสร้างคำสั่งซื้อและล็อกสต็อก...</span>';

  try {
    const { data } = await ApiClient.postGateway(
      SHOP_API,
      {
        action: 'createOrder',
        items: state.cart.map((c) => ({ variantId: c.variantId, qty: c.qty })),
        deliveryMethod: state.deliveryMethod,
        buyerClass,
        phone,
        shippingAddress,
        pdpaAccepted: true
      },
      { idToken: state.buyerAuth.idToken, lineAccessToken: state.buyerAuth.lineAccessToken }
    );

    if (data.status !== 'success') {
      if (data.isSessionExpired) openAuthModal('checkout');
      showToast(data.message || 'สร้างคำสั่งซื้อไม่สำเร็จ', 'error');
      return;
    }

    state.cart = [];
    saveCart();
    openPaymentScreen(data.order);
    loadStorefront();
  } catch {
    showToast('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่', 'error');
  } finally {
    state.busy.order = false;
    btn.disabled = false;
    btn.innerHTML = '<span>ยืนยันสั่งซื้อและสร้าง PromptPay QR</span><i class="fa-solid fa-arrow-right text-[11px]"></i>';
  }
}

async function resumeOrderPayment(orderId, triggerBtn) {
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i>';
  }
  try {
    const { data } = await ApiClient.postGateway(
      SHOP_API,
      { action: 'getOrderPayment', orderId },
      { idToken: state.buyerAuth.idToken, lineAccessToken: state.buyerAuth.lineAccessToken }
    );
    if (data.status !== 'success') {
      showToast(data.message || 'ไม่สามารถเปิดหน้าชำระเงินได้', 'error');
      loadMyOrders();
      return;
    }
    openPaymentScreen(data.order);
  } catch {
    showToast('เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่', 'error');
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.innerHTML = '<i class="fa-solid fa-qrcode mr-1"></i>ชำระเงิน / แนบสลิป';
    }
  }
}

async function cancelPendingOrder(orderId, triggerBtn) {
  if (!checkTwoStepConfirm(`cancel_ord_${orderId}`, triggerBtn, 'ยืนยันยกเลิก?')) return;
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i>';
  }
  try {
    const { data } = await ApiClient.postGateway(
      SHOP_API,
      { action: 'cancelMyOrder', orderId },
      { idToken: state.buyerAuth.idToken, lineAccessToken: state.buyerAuth.lineAccessToken }
    );
    if (data.status === 'success') {
      showToast(data.message || 'ยกเลิกออเดอร์แล้ว', 'success');
      loadMyOrders();
      loadStorefront();
    } else {
      showToast(data.message || 'ไม่สามารถยกเลิกได้', 'error');
      loadMyOrders();
    }
  } catch {
    showToast('เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่', 'error');
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

function clearSlipSelection() {
  state.slipProcessed = { base64: '', qrPayload: '' };
  document.getElementById('inputSlipFile').value = '';
  document.getElementById('slipPreviewBox').classList.add('hidden');
  document.getElementById('btnSubmitSlip').disabled = true;
}

function openPaymentScreen(order) {
  state.activeOrder = order;
  clearSlipSelection();

  document.getElementById('payOrderId').textContent = order.id;
  document.getElementById('payTotalAmount').textContent = `${Number(order.totalAmount).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท`;
  document.getElementById('payBankName').textContent = order.bankName || 'PromptPay';
  document.getElementById('payAccountName').textContent = order.accountName || '';
  const remainAttempts = Math.max(0, 3 - Number(order.slipAttempts || 0));
  document.getElementById('payAttemptsInfo').textContent = `แนบได้อีก ${remainAttempts}/3 ครั้ง`;

  const canvas = document.getElementById('promptPayCanvas');
  if (window.QRCode && order.promptPayPayload) {
    window.QRCode.toCanvas(canvas, order.promptPayPayload, { width: 210, margin: 2 });
  }

  clearInterval(state.countdownTimer);
  const targetMs = Date.parse(order.reservedUntil);
  const tick = () => {
    const diff = Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
    const m = String(Math.floor(diff / 60)).padStart(2, '0');
    const s = String(diff % 60).padStart(2, '0');
    document.getElementById('payCountdown').textContent = diff > 0 ? `${m}:${s}` : 'หมดเวลา';
    if (diff <= 0) {
      clearInterval(state.countdownTimer);
      document.getElementById('btnSubmitSlip').disabled = true;
    }
  };
  tick();
  state.countdownTimer = setInterval(tick, 1000);
  switchView('payment');
}

async function processSlipImage(file) {
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    showToast('รองรับเฉพาะไฟล์ภาพ JPG, PNG หรือ WEBP เท่านั้น', 'error');
    return;
  }

  try {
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

    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);

    const cleanDataUrl = canvas.toDataURL('image/jpeg', 0.85);

    let qrPayload = '';
    if (typeof window.jsQR === 'function') {
      const scanRegion = (sx, sy, sw, sh) => {
        const data = ctx.getImageData(sx, sy, sw, sh);
        const found = window.jsQR(data.data, sw, sh, { inversionAttempts: 'attemptBoth' });
        return found?.data || '';
      };
      qrPayload =
        scanRegion(0, 0, w, h) ||
        scanRegion(0, Math.floor(h * 0.45), w, Math.ceil(h * 0.55)) ||
        scanRegion(Math.floor(w * 0.45), Math.floor(h * 0.5), Math.ceil(w * 0.55), Math.ceil(h * 0.5));
    }

    state.slipProcessed = { base64: cleanDataUrl, qrPayload };
    document.getElementById('slipPreviewImg').src = cleanDataUrl;
    document.getElementById('slipPreviewBox').classList.remove('hidden');

    const badge = document.getElementById('miniQrStatusBadge');
    if (qrPayload) {
      badge.className = 'rounded-xl px-3 py-2 text-xs font-semibold flex items-center gap-2 bg-emerald-50 text-emerald-800 border border-emerald-200';
      badge.innerHTML = '<i class="fa-solid fa-qrcode"></i><span>พบโค้ด MiniQR บนสลิป พร้อมตรวจสอบอัตโนมัติ</span>';
    } else {
      badge.className = 'rounded-xl px-3 py-2 text-xs font-semibold flex items-center gap-2 bg-amber-50 text-amber-800 border border-amber-200';
      badge.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>ไม่พบ MiniQR บนภาพ (ระบบจะส่งให้ฝ่ายการเงินตรวจมือ)</span>';
    }
    document.getElementById('btnSubmitSlip').disabled = false;
  } catch {
    showToast('ไม่สามารถอ่านไฟล์ภาพนี้ได้ กรุณาเลือกรูปใหม่', 'error');
    clearSlipSelection();
  }
}

async function submitSlip() {
  if (state.busy.slip || !state.activeOrder || !state.slipProcessed.base64) return;
  state.busy.slip = true;
  const btn = document.getElementById('btnSubmitSlip');
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span>กำลังตรวจสอบสลิป...</span>';

  try {
    const { data } = await ApiClient.postGateway(
      SHOP_API,
      {
        action: 'submitSlip',
        orderId: state.activeOrder.id,
        imageBase64: state.slipProcessed.base64,
        qrPayload: state.slipProcessed.qrPayload
      },
      { idToken: state.buyerAuth.idToken, lineAccessToken: state.buyerAuth.lineAccessToken }
    );

    if (data.status !== 'success') {
      showToast(data.message || 'ส่งสลิปไม่สำเร็จ', 'error');
      return;
    }

    const submittedOrderId = state.activeOrder?.id || '';
    clearInterval(state.countdownTimer);
    showToast(data.message || 'แนบสลิปสำเร็จ', 'success');
    switchView('orders');
    if (submittedOrderId) {
      setTimeout(() => {
        const hit = (state.myOrders || []).find((o) => o.id === submittedOrderId);
        if (hit) openShopOrderReceipt(hit);
      }, 650);
    }
  } catch {
    showToast('การเชื่อมต่อขัดข้อง กรุณาลองใหม่', 'error');
  } finally {
    state.busy.slip = false;
    btn.disabled = !state.slipProcessed.base64;
    btn.innerHTML = '<i class="fa-solid fa-shield-check"></i><span>ส่งตรวจสอบสลิป</span>';
  }
}

function openShopOrderReceipt(o) {
  if (!o) return;
  const isPaid = ['BANK_VERIFIED', 'COMPLETED'].includes(o.status);
  const dObj = new Date(o.created_at || Date.now());
  const shortDate = Number.isNaN(dObj.getTime())
    ? ''
    : dObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();

  const itemsList = (o.items || []).map((it) => ({
    label: `${Number(it.qty)}X ${it.product_name} (${it.variant_label})`,
    value: `฿${(Number(it.unit_price) * Number(it.qty)).toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
  }));

  const shippingFee = Number(o.shipping_fee || 0);
  const totalAmt = Number(o.total_amount || 0);
  const subtotalAmt = Math.max(0, totalAmt - shippingFee);
  const summaryRows = [
    { label: 'ยอดรวมสินค้า (Subtotal)', value: `฿${subtotalAmt.toLocaleString('th-TH', { minimumFractionDigits: 2 })}` }
  ];
  if (shippingFee > 0) {
    summaryRows.push({ label: 'ค่าจัดส่งพัสดุ (Shipping)', value: `+฿${shippingFee.toLocaleString('th-TH', { minimumFractionDigits: 2 })}` });
  } else {
    summaryRows.push({
      label: 'วิธีรับสินค้า',
      value: o.delivery_method === 'SHIPPING' ? 'จัดส่งพัสดุ (ฟรี)' : 'รับที่ห้องสภาฯ',
      accent: true
    });
  }

  openThermalReceiptModal({
    brandTitle: state.settings?.store_name || 'MSTSC OFFICIAL SHOP',
    brandSubtitle: 'DIGITAL ORDER RECEIPT',
    clientLabel: 'BUYER',
    clientValue: stripThaiPrefix(state.buyerAuth.name) || state.buyerAuth.email || 'นักเรียน ม.ส.ธ.',
    clientRight: 'PROMPTPAY',
    heroValue: `฿${totalAmt.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`,
    heroMeta: `${formatThaiTime(o.created_at)} · ${isPaid ? 'INVOICE PAID' : 'SLIP RECEIVED'}`,
    items: itemsList,
    summaryRows,
    totalLabel: 'GRAND TOTAL',
    totalValue: `฿${totalAmt.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`,
    footerNote: 'THANK YOU FOR SUPPORTING',
    refCode: o.id,
    stampText: isPaid ? 'PAID' : 'VERIFYING',
    stampSub: shortDate,
    stampTone: isPaid ? 'crimson' : 'amber',
    statusTitlePrinting: 'กำลังพิมพ์ใบเสร็จคำสั่งซื้อ...',
    statusSubPrinting: 'ระบบกำลังออกใบเสร็จดิจิทัลสำหรับออเดอร์ของคุณ',
    statusTitleDone: isPaid ? 'ชำระเงินเรียบร้อยแล้ว' : 'รับหลักฐานการโอนแล้ว',
    statusSubDone: isPaid ? 'แสดงใบเสร็จนี้หรือบัตรดิจิทัลเมื่อมารับสินค้า' : 'ฝ่ายการเงินกำลังตรวจสอบยอดเงินเข้าบัญชี'
  });
}

async function loadMyOrders() {
  const container = document.getElementById('ordersListContainer');
  if (!state.buyerAuth.idToken && !state.buyerAuth.lineAccessToken) {
    container.innerHTML = `
      <div class="rounded-3xl border border-dashed border-zinc-200 py-14 text-center space-y-3">
        <p class="text-sm font-bold text-zinc-800">กรุณาเข้าสู่ระบบเพื่อดูประวัติคำสั่งซื้อ</p>
        <button type="button" data-open-auth="orders" class="px-5 py-2 rounded-full bg-zinc-950 text-white text-xs font-semibold">เข้าสู่ระบบ</button>
      </div>`;
    return;
  }

  if (state.busy.orders) return;
  state.busy.orders = true;
  const refBtn = document.getElementById('btnRefreshOrders');
  if (refBtn) refBtn.disabled = true;

  container.innerHTML = `
    <div class="mst-card p-5 space-y-3">
      <div class="h-4 w-40 rounded-full skeleton"></div>
      <div class="h-3 w-full rounded-full skeleton"></div>
      <div class="h-3 w-2/3 rounded-full skeleton"></div>
    </div>`;

  try {
    const { data } = await ApiClient.postGateway(
      SHOP_API,
      { action: 'getMyOrders' },
      { idToken: state.buyerAuth.idToken, lineAccessToken: state.buyerAuth.lineAccessToken }
    );
    if (data.status !== 'success') {
      if (data.isSessionExpired) openAuthModal('orders');
      container.innerHTML = `<div class="mst-card p-6 text-center text-xs text-red-600">${escapeHtml(data.message || 'โหลดข้อมูลไม่สำเร็จ')}</div>`;
      return;
    }

    const orders = data.orders || [];
    state.myOrders = orders;
    if (orders.length === 0) {
      container.innerHTML = '<div class="rounded-3xl border border-dashed border-zinc-200 py-14 text-center text-zinc-400 text-xs">ยังไม่มีประวัติคำสั่งซื้อ</div>';
      return;
    }

    const nowMs = Date.now();
    container.innerHTML = orders
      .map((o) => {
        const meta = ORDER_STATUS_META[o.status] || { label: o.status, dot: 'bg-zinc-400', cls: 'bg-zinc-50 text-zinc-700 border-zinc-200' };
        const canPay = o.status === 'PENDING_PAYMENT' && Date.parse(o.reserved_until) > nowMs;
        const itemsHtml = (o.items || [])
          .map((it) => `<li class="flex justify-between text-xs text-zinc-600"><span>${escapeHtml(it.product_name)} (${escapeHtml(it.variant_label)}) ×${Number(it.qty)}</span><span class="font-semibold text-zinc-900">฿${(Number(it.unit_price) * Number(it.qty)).toLocaleString()}</span></li>`)
          .join('');
        return `
          <article class="mst-card p-5 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p class="font-extrabold text-zinc-950 text-sm">${escapeHtml(o.id)}</p>
                <p class="text-[11px] text-zinc-400">${escapeHtml(formatThaiTime(o.created_at))} · ${o.delivery_method === 'SHIPPING' ? 'จัดส่งพัสดุ' : 'รับที่ห้องสภาฯ'}</p>
              </div>
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-semibold ${meta.cls}">
                <span class="w-1.5 h-1.5 rounded-full ${meta.dot}"></span>
                <span>${escapeHtml(meta.label)}</span>
              </span>
            </div>
            <ul class="space-y-1.5 border-y border-zinc-100 py-3">${itemsHtml}</ul>
            <div class="flex flex-wrap items-center justify-between gap-3">
              <span class="text-xs text-zinc-500">${escapeHtml(o.ai_note || (canPay ? `กรุณาชำระก่อน ${formatThaiTime(o.reserved_until)}` : ''))}</span>
              <span class="text-sm font-extrabold text-zinc-950">รวม ฿${Number(o.total_amount).toLocaleString()}${Number(o.shipping_fee || 0) > 0 ? ` <span class="text-[11px] font-medium text-zinc-400">(รวมค่าส่ง ฿${Number(o.shipping_fee).toLocaleString()})</span>` : ''}</span>
            </div>
            ${canPay ? `
              <div class="flex flex-wrap gap-2 pt-2 border-t border-zinc-100">
                <button type="button" data-resume-pay="${escapeHtml(o.id)}" class="flex-1 py-2.5 px-4 rounded-full bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-semibold transition">
                  <i class="fa-solid fa-qrcode mr-1"></i>ชำระเงิน / แนบสลิป
                </button>
                <button type="button" data-cancel-order="${escapeHtml(o.id)}" class="py-2.5 px-4 rounded-full border border-zinc-200 hover:border-red-500 hover:text-red-600 text-zinc-600 text-xs font-semibold transition">
                  ยกเลิกออเดอร์
                </button>
              </div>` : ['AI_PASSED', 'MANUAL_REVIEW', 'BANK_VERIFIED', 'COMPLETED'].includes(o.status) ? `
              <div class="flex justify-end pt-2 border-t border-zinc-100">
                <button type="button" data-view-receipt="${escapeHtml(o.id)}" class="px-4 py-2 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-800 text-xs font-semibold transition inline-flex items-center gap-1.5">
                  <i class="fa-solid fa-receipt text-[#4C1D95] text-[11px]"></i><span>ดูใบเสร็จ</span>
                </button>
              </div>` : ''}
          </article>`;
      })
      .join('');
  } catch {
    container.innerHTML = '<div class="mst-card p-6 text-center text-xs text-red-600">เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ</div>';
  } finally {
    state.busy.orders = false;
    if (refBtn) refBtn.disabled = false;
  }
}

// =========================================================================
// EVENTS
// =========================================================================
document.addEventListener('click', (e) => {
  const openProd = e.target.closest('[data-open-product]');
  if (openProd) {
    openProductDetail(openProd.dataset.openProduct);
    return;
  }

  const openAuth = e.target.closest('[data-open-auth]');
  if (openAuth) {
    openAuthModal(openAuth.dataset.openAuth || '');
    return;
  }

  const navBtn = e.target.closest('[data-nav]');
  if (navBtn) {
    switchView(navBtn.dataset.nav);
    return;
  }

  const bannerDot = e.target.closest('[data-banner-dot]');
  if (bannerDot) {
    updateHeroSlide(Number(bannerDot.dataset.bannerDot));
    return;
  }

  const galIdx = e.target.closest('[data-gallery-idx]');
  if (galIdx) {
    state.detailGalleryIdx = Number(galIdx.dataset.galleryIdx);
    const p = state.products.find((item) => item.id === state.activeProductId);
    if (p) renderDetailGallery(p);
    return;
  }

  const detailVarBtn = e.target.closest('[data-detail-var]');
  if (detailVarBtn) {
    state.detailVariantId = detailVarBtn.dataset.detailVar;
    state.detailQty = 1;
    renderProductDetail();
    return;
  }

  const delivBtn = e.target.closest('[data-delivery]');
  if (delivBtn) {
    setDeliveryMethod(delivBtn.dataset.delivery);
    return;
  }

  const catBtn = e.target.closest('[data-cat]');
  if (catBtn) {
    state.selectedCategory = catBtn.dataset.cat;
    renderCategories();
    renderProducts();
    return;
  }

  const incBtn = e.target.closest('[data-cart-inc]');
  if (incBtn) {
    const item = state.cart[Number(incBtn.dataset.cartInc)];
    if (item && addToCart(item.variantId, 1, true)) {
      renderCartModal();
      renderCheckoutView();
    }
    return;
  }

  const decBtn = e.target.closest('[data-cart-dec]');
  if (decBtn) {
    const idx = Number(decBtn.dataset.cartDec);
    if (state.cart[idx]) {
      state.cart[idx].qty -= 1;
      if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
      saveCart();
      renderCartModal();
      renderCheckoutView();
    }
    return;
  }

  const delBtn = e.target.closest('[data-cart-del]');
  if (delBtn) {
    const idx = Number(delBtn.dataset.cartDel);
    const removed = state.cart[idx];
    if (!removed) return;
    state.cart.splice(idx, 1);
    saveCart();
    renderCartModal();
    renderCheckoutView();

    showUndoToast({
      message: `ลบ "${removed.productName}" ออกจากตะกร้าแล้ว`,
      onUndo: () => {
        state.cart.splice(idx, 0, removed);
        saveCart();
        renderCartModal();
        renderCheckoutView();
      }
    });
    return;
  }

  const resumeBtn = e.target.closest('[data-resume-pay]');
  if (resumeBtn) {
    resumeOrderPayment(resumeBtn.dataset.resumePay, resumeBtn);
    return;
  }

  const receiptBtn = e.target.closest('[data-view-receipt]');
  if (receiptBtn) {
    const targetOrder = (state.myOrders || []).find((o) => o.id === receiptBtn.dataset.viewReceipt);
    if (targetOrder) openShopOrderReceipt(targetOrder);
    return;
  }

  const cancelBtn = e.target.closest('[data-cancel-order]');
  if (cancelBtn) {
    cancelPendingOrder(cancelBtn.dataset.cancelOrder, cancelBtn);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeAuthModal();
    closeCartModal();
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  restoreBuyerSession();
  loadCart();
  restoreDraft();
  updateAuthUI();

  // Header & Orders Profile Actions
  document.getElementById('btnOpenAuth')?.addEventListener('click', () => openAuthModal(''));
  const confirmAndLogoutBuyer = async () => {
    const confirmed = await showConfirmDialog({
      title: 'ยืนยันการออกจากระบบ',
      message: 'คุณต้องการออกจากระบบร้านค้าสภานักเรียนใช่หรือไม่?'
    });
    if (!confirmed) return;
    logoutBuyer(false);
  };
  document.getElementById('btnLogoutBuyer')?.addEventListener('click', confirmAndLogoutBuyer);
  document.getElementById('btnOrdersLogout')?.addEventListener('click', confirmAndLogoutBuyer);
  document.getElementById('btnLineLoginShop')?.addEventListener('click', triggerShopLineLogin);
  document.getElementById('btnCloseAuthModal')?.addEventListener('click', closeAuthModal);
  document.getElementById('authModal')?.addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) closeAuthModal();
  });

  document.getElementById('btnOpenCartDesktop').addEventListener('click', openCartModal);
  document.getElementById('btnOpenCartMobile').addEventListener('click', openCartModal);
  document.getElementById('btnOpenCartFromCheckout').addEventListener('click', openCartModal);
  document.getElementById('btnCloseCartModal').addEventListener('click', closeCartModal);
  document.getElementById('cartModal').addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) closeCartModal();
  });

  document.getElementById('btnProceedCheckout').addEventListener('click', () => {
    closeCartModal();
    if (!state.buyerAuth.idToken && !state.buyerAuth.lineAccessToken) {
      openAuthModal('checkout');
      return;
    }
    switchView('checkout');
  });

  // Hero & Gallery Controls
  document.getElementById('heroBannerPrev').addEventListener('click', () => updateHeroSlide(state.bannerIdx - 1));
  document.getElementById('heroBannerNext').addEventListener('click', () => updateHeroSlide(state.bannerIdx + 1));

  document.getElementById('btnDetailBack').addEventListener('click', () => switchView('catalog'));
  document.getElementById('detailGalleryPrev').addEventListener('click', () => {
    state.detailGalleryIdx -= 1;
    const p = state.products.find((item) => item.id === state.activeProductId);
    if (p) renderDetailGallery(p);
  });
  document.getElementById('detailGalleryNext').addEventListener('click', () => {
    state.detailGalleryIdx += 1;
    const p = state.products.find((item) => item.id === state.activeProductId);
    if (p) renderDetailGallery(p);
  });

  document.getElementById('btnDetailQtyDec').addEventListener('click', () => {
    state.detailQty = Math.max(1, state.detailQty - 1);
    document.getElementById('detailQtyVal').textContent = String(state.detailQty);
  });
  document.getElementById('btnDetailQtyInc').addEventListener('click', () => {
    state.detailQty = Math.min(20, state.detailQty + 1);
    document.getElementById('detailQtyVal').textContent = String(state.detailQty);
  });

  const handleDetailAdd = () => {
    if (!state.detailVariantId) return;
    if (addToCart(state.detailVariantId, state.detailQty)) {
      state.detailQty = 1;
      document.getElementById('detailQtyVal').textContent = '1';
    }
  };
  document.getElementById('btnDetailAddCart').addEventListener('click', handleDetailAdd);
  document.getElementById('btnMobileDetailAddCart').addEventListener('click', handleDetailAdd);

  document.getElementById('btnRetryStorefront').addEventListener('click', loadStorefront);
  document.getElementById('catalogSearchInput').addEventListener('input', (ev) => {
    state.searchQuery = ev.target.value || '';
    renderProducts();
  });

  document.getElementById('inputBuyerClass').addEventListener('input', saveDraft);
  document.getElementById('inputBuyerPhone').addEventListener('input', saveDraft);

  document.getElementById('btnClearCart').addEventListener('click', (ev) => {
    if (!checkTwoStepConfirm('clear_cart', ev.currentTarget, 'กดซ้ำเพื่อล้างตะกร้า')) return;
    const backupCart = [...state.cart];
    state.cart = [];
    saveCart();
    renderCartModal();
    renderCheckoutView();
    showUndoToast({
      message: `ล้างสินค้าในตะกร้า ${backupCart.length} รายการแล้ว`,
      onUndo: () => {
        state.cart = backupCart;
        saveCart();
        renderCartModal();
        renderCheckoutView();
      }
    });
  });

  initPullToRefresh({ onRefresh: () => loadStorefront() });

  document.getElementById('btnSubmitOrder')?.addEventListener('click', submitOrder);
  document.getElementById('btnSubmitSlip')?.addEventListener('click', submitSlip);
  document.getElementById('btnClearSlip')?.addEventListener('click', clearSlipSelection);
  document.getElementById('btnRefreshOrders')?.addEventListener('click', loadMyOrders);

  document.getElementById('inputSlipFile').addEventListener('change', (ev) => {
    const file = ev.target.files?.[0];
    if (file) processSlipImage(file);
  });

  document.getElementById('btnDownloadQr').addEventListener('click', () => {
    const canvas = document.getElementById('promptPayCanvas');
    const link = document.createElement('a');
    link.download = `${state.activeOrder?.id || 'MSTSC-QR'}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  });

  await Promise.all([tryInitLineLiff(), loadStorefront()]);
  if (state.buyerAuth.idToken && !state.buyerAuth.stdId) {
    await syncBuyerProfileFromServer();
  }
});