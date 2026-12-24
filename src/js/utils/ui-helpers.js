/**
 * @file ui-helpers.js
 * @description ฟังก์ชันช่วยเหลือด้าน UI, การจัดการปุ่ม Loading, เวลา, WebView Guard และ Google Sign-In Bridge สำหรับ ES Modules
 */
import { escapeHTML } from './sanitizer.js';
import { initGlobalFooter } from '../ui/global-footer.ui.js';
import {
  initMicroInteractions,
  enhanceQuantitySteppers,
  validateFieldInline,
  setBtnSuccess,
  renderTableSkeleton,
  renderCardSkeleton,
  runOptimisticUpdate,
  bumpBadge,
  copyWithFeedback,
  attachHoldToConfirm,
  showUndoToast,
  showTopToast,
  initSwipeActions,
  initPullToRefresh
} from '../ui/micro-interactions.ui.js';

export {
  initMicroInteractions,
  enhanceQuantitySteppers,
  validateFieldInline,
  setBtnSuccess,
  renderTableSkeleton,
  renderCardSkeleton,
  runOptimisticUpdate,
  bumpBadge,
  copyWithFeedback,
  attachHoldToConfirm,
  showUndoToast,
  showTopToast,
  initSwipeActions,
  initPullToRefresh
};

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initMicroInteractions(), { once: true });
  } else {
    initMicroInteractions();
  }
}

let gsiBridgeInitialized = false;

/**
 * บังคับซิงค์ธีมสี Tailwind และผูก Callback ของ Google Identity Services (GSI) ใหม่
 * เพื่อแก้ปัญหา ES Module โหลดช้ากว่าสคริปต์ async ของ Google (g_id_onload)
 */
export function initGoogleSignInBridge() {
  if (gsiBridgeInitialized) return;
  const isWebView = /Line|Instagram|FBAN|FBAV/i.test(navigator.userAgent);
  if (isWebView) return;

  const onloadEl = document.getElementById('g_id_onload');
  if (!onloadEl) return;

  const clientId = onloadEl.getAttribute('data-client_id');
  const callbackName = onloadEl.getAttribute('data-callback');
  const hd = onloadEl.getAttribute('data-hd') || 'mst.ac.th';
  if (!clientId || !callbackName) return;

  gsiBridgeInitialized = true;

  let attempts = 0;
  const maxAttempts = 50; // รอสูงสุด ~7.5 วินาทีกรณีเน็ตช้า

  const tryBindGoogleButton = () => {
    attempts++;
    const gId = window.google?.accounts?.id;
    const cbFn = window[callbackName];

    if (gId && typeof cbFn === 'function') {
      gId.initialize({
        client_id: clientId,
        callback: (response) => {
          const fn = window[callbackName];
          if (typeof fn === 'function') {
            fn(response);
          }
        },
        auto_select: false,
        itp_support: true,
        ux_mode: 'popup',
        hosted_domain: hd || undefined
      });

      document.querySelectorAll('.g_id_signin').forEach((signinEl) => {
        signinEl.innerHTML = '';
        gId.renderButton(signinEl, {
          type: signinEl.getAttribute('data-type') || 'standard',
          shape: signinEl.getAttribute('data-shape') || 'pill',
          theme: signinEl.getAttribute('data-theme') || 'filled_blue',
          text: signinEl.getAttribute('data-text') || 'signin_with',
          size: signinEl.getAttribute('data-size') || 'large',
          logo_alignment: signinEl.getAttribute('data-logo_alignment') || 'center'
        });
      });
      return;
    }

    if (attempts < maxAttempts) {
      setTimeout(tryBindGoogleButton, 150);
    }
  };

  setTimeout(tryBindGoogleButton, 50);
}

/**
 * แสดงคำเตือนด้านความปลอดภัยใน DevTools Console พร้อมเริ่มต้นระบบ Google Sign-In Bridge
 */
export function printSecurityConsoleWarning() {
  initGoogleSignInBridge();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initGlobalFooter, { once: true });
  } else {
    initGlobalFooter();
  }

  const stopStyle = [
    'color: #ff0000',
    'font-size: 54px',
    'font-weight: 900',
    'font-family: "Anuphan", sans-serif'
  ].join(';');
  const warningStyle = [
    'color: #333333',
    'font-size: 15px',
    'font-weight: bold',
    'font-family: "Anuphan", sans-serif',
    'line-height: 1.6'
  ].join(';');
  console.log('%cหยุด!', stopStyle);
  console.log(
    '%cคำเตือน! พื้นที่นี้สำหรับนักพัฒนาเท่านั้น ห้ามคัดลอกหรือแก้ไขโค้ด API, API Key หรือ Token โดยเด็ดขาด',
    warningStyle
  );
}

/**
 * เปลี่ยนสถานะปุ่มเป็นกำลังโหลดอย่างปลอดภัย
 * @param {HTMLButtonElement|null} btn
 * @param {string} loadingText
 */
export function setBtnLoading(btn, loadingText = '') {
  if (!(btn instanceof HTMLElement)) return;
  if (!btn.dataset.originalHtml) {
    btn.dataset.originalHtml = btn.innerHTML;
  }
  const safeText = escapeHTML(loadingText);
  btn.innerHTML = safeText
    ? `<i class="fa-solid fa-circle-notch fa-spin"></i> ${safeText}`
    : `<i class="fa-solid fa-circle-notch fa-spin"></i>`;
  btn.disabled = true;
  btn.classList.add('opacity-70', 'cursor-not-allowed');
}

/**
 * คืนค่าปุ่มกลับสู่สถานะปกติ
 * @param {HTMLButtonElement|null} btn
 */
export function resetBtnLoading(btn) {
  if (!(btn instanceof HTMLElement) || !btn.dataset.originalHtml) return;
  btn.innerHTML = btn.dataset.originalHtml;
  btn.disabled = false;
  btn.classList.remove('opacity-70', 'cursor-not-allowed');
}

/**
 * แปลงวันที่เป็นรูปแบบ วัน/เดือน/ปี พ.ศ. เวลา HH:mm
 * @param {string|number|Date} dateStr
 * @returns {string}
 */
export function formatDateTimeTH(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear() < 2500 ? d.getFullYear() + 543 : d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hours}:${minutes}`;
}

/**
 * อ่านข้อมูล Payload จาก Google JWT Token
 * @param {string} token
 * @returns {Object|null}
 */
export function parseJwtPayload(token) {
  if (!token || typeof token !== 'string' || token.split('.').length !== 3) return null;
  try {
    const base64Url = token.split('.')[1];
    const base64Raw = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64Raw.length % 4 === 0 ? '' : '='.repeat(4 - (base64Raw.length % 4));
    const base64 = base64Raw + pad;
    const jsonPayload = decodeURIComponent(
      window
        .atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
}

/**
 * ตรวจสอบว่า JWT Token หมดอายุหรือยัง (เผื่อเวลาล่วงหน้า 15 วินาที)
 * @param {string|null} token
 * @returns {boolean}
 */
export function isJwtExpired(token) {
  const payload = parseJwtPayload(token);
  if (!payload || !payload.exp) return true;
  return payload.exp * 1000 <= Date.now() + 15000;
}

/**
 * ตรวจสอบการเปิดผ่าน In-App Browser (LINE, Instagram, Facebook) เพื่อซ่อนปุ่ม Google OAuth ที่ถูกบล็อกโดย Google
 */
export function initWebViewGuard() {
  const isWebView = /Line|Instagram|FBAN|FBAV/i.test(navigator.userAgent);
  if (!isWebView) {
    initGoogleSignInBridge();
    return;
  }

  document.body.classList.add('is-webview');
  const wrapper = document.getElementById('google-login-wrapper');
  if (wrapper) wrapper.remove();

  const warning = document.getElementById('webview-warning');
  if (warning) {
    warning.classList.remove('hidden');
    warning.classList.add('block', 'fade-in');
  }
}

/**
 * แสดงกล่องยืนยันการทำรายการสไตล์ Minimal Glassmorphism (Strict CSP 100%)
 * @param {Object} [options]
 * @returns {Promise<boolean>}
 */
export function showConfirmDialog({
  title = 'ยืนยันการออกจากระบบ',
  message = 'คุณต้องการออกจากระบบใช่หรือไม่?',
  confirmText = 'ออกจากระบบ',
  cancelText = 'ยกเลิก',
  icon = 'fa-right-from-bracket',
  danger = true
} = {}) {
  return new Promise((resolve) => {
    document.getElementById('mstscConfirmDialog')?.remove();

    const overlay = document.createElement('div');
    overlay.id = 'mstscConfirmDialog';
    overlay.className =
      'fixed inset-0 z-[9999] bg-zinc-950/45 backdrop-blur-sm flex items-center justify-center p-4';

    const iconWrapCls = danger
      ? 'bg-red-50 text-red-600 border-red-100'
      : 'bg-purple-50 text-[#4C1D95] border-purple-100';
    const confirmBtnCls = danger
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : 'bg-zinc-950 hover:bg-[#4C1D95] text-white';

    overlay.innerHTML = `
      <div role="dialog" aria-modal="true" class="w-full max-w-xs sm:max-w-sm bg-white border border-zinc-200 rounded-3xl p-6 text-center shadow-2xl space-y-4">
        <div class="w-12 h-12 mx-auto rounded-2xl border flex items-center justify-center text-lg ${iconWrapCls}">
          <i class="fa-solid ${escapeHTML(icon)}"></i>
        </div>
        <div class="space-y-1">
          <h3 class="text-base font-extrabold text-zinc-950">${escapeHTML(title)}</h3>
          <p class="text-xs text-zinc-500 leading-relaxed">${escapeHTML(message)}</p>
        </div>
        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button type="button" data-confirm-choice="cancel" class="py-2.5 px-4 rounded-full border border-zinc-200 hover:border-zinc-950 text-zinc-700 text-xs font-bold transition cursor-pointer">
            ${escapeHTML(cancelText)}
          </button>
          <button type="button" data-confirm-choice="ok" class="py-2.5 px-4 rounded-full text-xs font-bold transition cursor-pointer ${confirmBtnCls}">
            ${escapeHTML(confirmText)}
          </button>
        </div>
      </div>
    `;

    const cleanup = (result) => {
      document.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(result);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') cleanup(false);
    };

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        cleanup(false);
        return;
      }
      const btn = e.target.closest('[data-confirm-choice]');
      if (!btn) return;
      cleanup(btn.dataset.confirmChoice === 'ok');
    });

    document.addEventListener('keydown', onKeyDown);
    document.body.appendChild(overlay);
  });
}

const CODE128B_PATTERNS = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112'
];

/**
 * สร้างบาร์โค้ดมาตรฐาน Code 128B เป็น Inline SVG คมชัด สแกนได้ทั้งเครื่องยิง USB และกล้องมือถือ
 */
export function generateCode128BSvg(rawText, { height = 56, className = 'w-full max-w-[260px] h-14 mx-auto' } = {}) {
  const safeText = String(rawText || '')
    .trim()
    .replace(/[^\x20-\x7E]/g, '');
  if (!safeText) return '';

  const codes = [104]; // Start Code B
  for (let i = 0; i < safeText.length; i++) {
    codes.push(safeText.charCodeAt(i) - 32);
  }
  let checksum = 104;
  for (let i = 1; i < codes.length; i++) {
    checksum += codes[i] * i;
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop Code

  const quietZone = 10;
  let cursorX = quietZone;
  const bars = [];

  codes.forEach((codeVal) => {
    const pattern = CODE128B_PATTERNS[codeVal] || CODE128B_PATTERNS[0];
    for (let j = 0; j < pattern.length; j++) {
      const w = Number(pattern[j]);
      if (j % 2 === 0) {
        bars.push(`<rect x="${cursorX}" y="4" width="${w}" height="${height}" fill="#09090B"/>`);
      }
      cursorX += w;
    }
  });

  const totalWidth = cursorX + quietZone;
  const totalHeight = height + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${totalHeight}" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" class="${className}" role="img" aria-label="Barcode ${escapeHTML(safeText)}"><rect width="100%" height="100%" fill="#FFFFFF"/>${bars.join('')}</svg>`;
}