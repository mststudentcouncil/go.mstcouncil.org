/**
 * @file micro-interactions.ui.js
 * @description Global Micro-Interaction Engine สำหรับระบบเครือ MSTSC ทั้งหมด (14 ท่า)
 */
import { escapeHTML } from '../utils/sanitizer.js';

let initialized = false;

/* =========================================================================
   1. Press feedback (คลื่นนุ่มแบบ Delegated ไม่ต้องผูกทีละปุ่ม)
   ========================================================================= */
function bindGlobalRipple() {
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      const target = e.target.closest('button:not(:disabled), a.rounded-full, .mst-pressable');
      if (!target || target.classList.contains('mst-no-ripple') || target.classList.contains('mst-hold-btn')) return;

      const rect = target.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 16) return;

      if (window.getComputedStyle(target).position === 'static') {
        target.classList.add('mst-ripple-pos');
      }
      target.classList.add('mst-ripple-host');
      const size = Math.max(rect.width, rect.height);
      const wave = document.createElement('span');
      wave.className = 'mst-ripple-wave';
      wave.style.width = `${size}px`;
      wave.style.height = `${size}px`;
      wave.style.left = `${e.clientX - rect.left - size / 2}px`;
      wave.style.top = `${e.clientY - rect.top - size / 2}px`;
      target.appendChild(wave);
      setTimeout(() => wave.remove(), 500);
    },
    { passive: true }
  );
}

/* =========================================================================
   3. Quantity stepper (แปลง <input type="number" data-stepper> เป็นปุ่ม − / +)
   ========================================================================= */
export function enhanceQuantitySteppers(root = document) {
  root.querySelectorAll('input[type="number"][data-stepper]').forEach((input) => {
    if (input.dataset.stepperReady === '1') return;
    input.dataset.stepperReady = '1';

    const min = input.min !== '' ? Number(input.min) : -Infinity;
    const max = input.max !== '' ? Number(input.max) : Infinity;
    const step = input.step !== '' && input.step !== 'any' ? Number(input.step) : 1;

    const wrap = document.createElement('div');
    wrap.className = 'mst-stepper';

    const btnMinus = document.createElement('button');
    btnMinus.type = 'button';
    btnMinus.className = 'mst-stepper-btn';
    btnMinus.setAttribute('aria-label', 'ลดจำนวน');
    btnMinus.innerHTML = '<i class="fa-solid fa-minus"></i>';

    const btnPlus = document.createElement('button');
    btnPlus.type = 'button';
    btnPlus.className = 'mst-stepper-btn';
    btnPlus.setAttribute('aria-label', 'เพิ่มจำนวน');
    btnPlus.innerHTML = '<i class="fa-solid fa-plus"></i>';

    const syncButtons = () => {
      const val = Number(input.value || 0);
      btnMinus.disabled = val <= min;
      btnPlus.disabled = val >= max;
    };

    const applyDelta = (delta) => {
      const cur = Number.isFinite(Number(input.value)) ? Number(input.value) : 0;
      const next = Math.min(max, Math.max(min, cur + delta));
      if (next !== cur) {
        input.value = String(next);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      syncButtons();
    };

    btnMinus.addEventListener('click', () => applyDelta(-step));
    btnPlus.addEventListener('click', () => applyDelta(step));
    input.addEventListener('input', syncButtons);

    input.parentNode?.insertBefore(wrap, input);
    wrap.appendChild(btnMinus);
    wrap.appendChild(input);
    wrap.appendChild(btnPlus);
    syncButtons();
  });
}

/* =========================================================================
   5. Inline validation (ตรวจและแจ้งตรงช่องทันทีบน input ที่มี data-validate)
   ========================================================================= */
const VALIDATORS = {
  'std-id': {
    test: (v) => /^\d{5}$/.test(v),
    msg: 'กรุณากรอกรหัสนักเรียนเป็นตัวเลข 5 หลัก'
  },
  'mst-email': {
    test: (v) => /^[a-z0-9._%+-]+@mst\.ac\.th$/i.test(v),
    msg: 'กรุณาใช้อีเมลโรงเรียน (@mst.ac.th) เท่านั้น'
  },
  'en-name': {
    test: (v) => /^[A-Za-z][A-Za-z\s'-]{1,49}$/.test(v),
    msg: 'กรุณากรอกเฉพาะตัวอักษรภาษาอังกฤษ A-Z'
  },
  'thai-phone': {
    test: (v) => /^0\d{8,9}$/.test(v.replace(/[-\s]/g, '')),
    msg: 'กรุณากรอกเบอร์โทรศัพท์ 9–10 หลัก (ขึ้นต้นด้วย 0)'
  },
  openchat: {
    test: (v) => !v || /^https:\/\/(line\.me|openchat\.line\.me)\//i.test(v),
    msg: 'ลิงก์ต้องขึ้นต้นด้วย https://line.me/ หรือ https://openchat.line.me/'
  },
  required: {
    test: (v) => v.length > 0,
    msg: 'กรุณากรอกข้อมูลในช่องนี้'
  }
};

export function validateFieldInline(input) {
  if (!input) return true;
  const ruleKey = String(input.dataset.validate || '').trim();
  const rule = VALIDATORS[ruleKey];
  if (!rule) return true;

  const val = String(input.value || '').trim();
  const isEmptyOptional = !val && !input.required && ruleKey !== 'required';
  const ok = isEmptyOptional || rule.test(val);

  input.classList.remove('mst-input-invalid', 'mst-input-valid');
  let msgEl = input.parentElement?.querySelector(':scope > .mst-field-msg');

  if (!ok) {
    void input.offsetWidth; // trigger shake cleanly
    input.classList.add('mst-input-invalid');
    if (!msgEl) {
      msgEl = document.createElement('p');
      msgEl.className = 'mst-field-msg is-error';
      input.insertAdjacentElement('afterend', msgEl);
    } else {
      msgEl.className = 'mst-field-msg is-error';
    }
    const customMsg = input.dataset.validateMsg || rule.msg;
    msgEl.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i><span>${escapeHTML(customMsg)}</span>`;
    return false;
  }

  if (val) {
    input.classList.add('mst-input-valid');
  }
  if (msgEl) msgEl.remove();
  return true;
}

function bindGlobalInlineValidation() {
  document.addEventListener(
    'blur',
    (e) => {
      const inp = e.target?.closest?.('[data-validate]');
      if (inp) validateFieldInline(inp);
    },
    true
  );
  document.addEventListener('input', (e) => {
    const inp = e.target?.closest?.('[data-validate]');
    if (inp && (inp.classList.contains('mst-input-invalid') || inp.classList.contains('mst-input-valid'))) {
      validateFieldInline(inp);
    }
  });
}

/* =========================================================================
   7. Loading button -> Success checkmark tick (หมุนแล้วติ๊กถูก)
   ========================================================================= */
export function setBtnSuccess(btn, label = 'บันทึกแล้ว', durationMs = 1300) {
  if (!btn) return;
  const origHtml = btn.dataset.originalHtml || btn.dataset.originalText || btn.innerHTML;
  clearTimeout(btn._mstSuccessTimer);
  btn.disabled = true;
  btn.classList.remove('opacity-70', 'cursor-not-allowed');
  btn.classList.add('mst-btn-success');
  btn.innerHTML = `<i class="fa-solid fa-check"></i>${label ? ` <span>${escapeHTML(label)}</span>` : ''}`;

  btn._mstSuccessTimer = setTimeout(() => {
    btn.classList.remove('mst-btn-success', 'opacity-70', 'cursor-not-allowed');
    btn.disabled = false;
    btn.innerHTML = origHtml;
    delete btn.dataset.originalHtml;
    delete btn.dataset.originalText;
  }, durationMs);
}

/* =========================================================================
   8. Skeleton loading (โครงเทาระหว่างรอโหลดตาราง / การ์ด)
   ========================================================================= */
export function renderTableSkeleton(tbody, rows = 6, cols = 5) {
  if (!tbody) return;
  const cells = Array.from({ length: cols }, (_, idx) => {
    const w = idx === 0 ? 'w-24' : idx === cols - 1 ? 'w-20 mx-auto' : 'w-3/4';
    return `<td class="p-3.5"><div class="mst-skeleton h-4 ${w}"></div><div class="mst-skeleton h-3 w-1/2 mt-2 opacity-60"></div></td>`;
  }).join('');
  tbody.innerHTML = Array.from({ length: rows }, () => `<tr class="border-b border-zinc-100">${cells}</tr>`).join('');
}

export function renderCardSkeleton(container, count = 4) {
  if (!container) return;
  container.innerHTML = Array.from(
    { length: count },
    () => `
      <div class="bg-white border border-zinc-200 rounded-3xl p-4 space-y-3">
        <div class="mst-skeleton h-32 w-full rounded-2xl"></div>
        <div class="mst-skeleton h-4 w-3/4"></div>
        <div class="mst-skeleton h-3 w-1/2"></div>
      </div>`
  ).join('');
}

/* =========================================================================
   9. Optimistic UI (ขึ้นผลทันที และย้อนกลับอัตโนมัติถ้าเซิร์ฟเวอร์ล้มเหลว)
   ========================================================================= */
export async function runOptimisticUpdate({ apply, commit, rollback, onError }) {
  const snapshot = apply?.();
  try {
    const res = await commit();
    if (res && res.status === 'error') {
      throw new Error(res.message || 'บันทึกข้อมูลไม่สำเร็จ');
    }
    return { ok: true, result: res };
  } catch (err) {
    rollback?.(snapshot, err);
    onError?.(err);
    return { ok: false, error: err };
  }
}

/* =========================================================================
   10. Badge bump (ตัวเลขเด้งเฉพาะเมื่อค่าเปลี่ยนจริง)
   ========================================================================= */
export function bumpBadge(el, nextValue) {
  if (!el) return;
  const nextStr = String(nextValue ?? '');
  const changed = el.textContent !== nextStr;
  el.textContent = nextStr;
  if (changed) {
    el.classList.remove('mst-badge-bump');
    void el.offsetWidth;
    el.classList.add('mst-badge-bump');
  }
}

/* =========================================================================
   11. Copy feedback (ก๊อปปี้แล้วสลับไอคอนเป็นติ๊กถูก 1.6 วิ)
   ========================================================================= */
export async function copyWithFeedback(text, triggerBtn = null) {
  const clean = String(text || '').trim();
  if (!clean) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(clean);
    } else {
      const ta = document.createElement('textarea');
      ta.value = clean;
      ta.style.cssText = 'position:fixed;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (triggerBtn && triggerBtn.dataset.copyLock !== '1') {
      triggerBtn.dataset.copyLock = '1';
      const origHtml = triggerBtn.innerHTML;
      triggerBtn.classList.add('mst-copy-pop');
      triggerBtn.innerHTML = '<i class="fa-solid fa-check text-emerald-600"></i> <span>คัดลอกแล้ว</span>';
      setTimeout(() => {
        triggerBtn.innerHTML = origHtml;
        triggerBtn.classList.remove('mst-copy-pop');
        delete triggerBtn.dataset.copyLock;
      }, 1600);
    }
    return true;
  } catch {
    return false;
  }
}

function bindGlobalCopy() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-copy-text], [data-copy-target]');
    if (!btn) return;
    let text = btn.dataset.copyText || '';
    if (!text && btn.dataset.copyTarget) {
      const src = document.querySelector(btn.dataset.copyTarget);
      text = src ? (src.value ?? src.textContent ?? '') : '';
    }
    if (text) copyWithFeedback(text, btn);
  });
}

/* =========================================================================
   12. Hold to confirm (กดค้างจนแถบเต็มสำหรับปุ่มอันตราย/ประกาศผล)
   ========================================================================= */
export function attachHoldToConfirm(btn, { durationMs = 1100, holdLabel = 'กดค้างไว้เพื่อยืนยัน...', onConfirm } = {}) {
  if (!btn || btn.dataset.holdBound === '1') return;
  btn.dataset.holdBound = '1';
  btn.classList.add('mst-hold-btn');

  const fill = document.createElement('span');
  fill.className = 'mst-hold-fill';
  btn.prepend(fill);

  let rafId = null;
  let startAt = 0;
  let completed = false;
  let origContent = '';

  const reset = () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    startAt = 0;
    fill.style.width = '0%';
    btn.classList.remove('is-holding');
    if (origContent && !completed) {
      btn.innerHTML = origContent;
      btn.prepend(fill);
    }
    origContent = '';
  };

  const tick = (now) => {
    const pct = Math.min(100, ((now - startAt) / durationMs) * 100);
    fill.style.width = `${pct}%`;
    if (pct >= 100) {
      completed = true;
      btn.classList.remove('is-holding');
      fill.style.width = '0%';
      if (origContent) {
        btn.innerHTML = origContent;
        btn.prepend(fill);
      }
      origContent = '';
      onConfirm?.(btn);
      setTimeout(() => { completed = false; }, 300);
      return;
    }
    rafId = requestAnimationFrame(tick);
  };

  const startHold = (e) => {
    if (btn.disabled || completed) return;
    if (e.type === 'pointerdown' && e.button !== 0) return;
    e.preventDefault();
    origContent = btn.innerHTML.replace(fill.outerHTML, '');
    btn.classList.add('is-holding');
    btn.innerHTML = `<i class="fa-solid fa-fingerprint"></i> <span>${escapeHTML(holdLabel)}</span>`;
    btn.prepend(fill);
    startAt = performance.now();
    rafId = requestAnimationFrame(tick);
  };

  btn.addEventListener('pointerdown', startHold);
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, reset));
}

/* =========================================================================
   13. Undo toast (ลบแล้วกดเลิกทำได้ภายในเวลาที่กำหนด)
   ========================================================================= */
export function showUndoToast({ message, undoLabel = 'เลิกทำ', durationMs = 4500, onUndo, onCommit }) {
  let host = document.getElementById('mstUndoToastHost');
  if (!host) {
    host = document.createElement('div');
    host.id = 'mstUndoToastHost';
    document.body.appendChild(host);
  }

  let settled = false;
  const toast = document.createElement('div');
  toast.className = 'mst-undo-toast';
  toast.innerHTML = `
    <div class="flex items-center gap-2 min-w-0">
      <i class="fa-solid fa-rotate-left text-purple-300 shrink-0"></i>
      <span class="truncate">${escapeHTML(message || 'ดำเนินการแล้ว')}</span>
    </div>
    <button type="button" class="mst-undo-btn">${escapeHTML(undoLabel)}</button>
    <div class="mst-undo-bar"></div>
  `;

  const bar = toast.querySelector('.mst-undo-bar');
  const undoBtn = toast.querySelector('.mst-undo-btn');
  host.appendChild(toast);

  if (bar) {
    bar.style.transition = `transform ${durationMs}ms linear`;
    requestAnimationFrame(() => {
      bar.style.transform = 'scaleX(0)';
    });
  }

  const closeToast = () => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  };

  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    closeToast();
    onCommit?.();
  }, durationMs);

  undoBtn?.addEventListener('click', () => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    closeToast();
    onUndo?.();
  });
}

/* =========================================================================
   14. Swipe actions (ปัดซ้ายบนมือถือแล้วโผล่ปุ่มสำหรับ [data-swipe-item])
   ========================================================================= */
export function initSwipeActions(container = document) {
  let activeRow = null;
  let startX = 0;
  let startY = 0;
  let dragging = false;

  const closeRow = (row) => {
    const content = row?.querySelector('.mst-swipe-content');
    if (content) content.style.transform = 'translateX(0px)';
  };

  container.addEventListener(
    'touchstart',
    (e) => {
      const row = e.target.closest('[data-swipe-item]');
      if (!row) return;
      if (activeRow && activeRow !== row) closeRow(activeRow);
      activeRow = row;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dragging = false;
    },
    { passive: true }
  );

  container.addEventListener(
    'touchmove',
    (e) => {
      if (!activeRow) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!dragging && Math.abs(dy) > Math.abs(dx)) {
        activeRow = null;
        return;
      }
      if (dx < -8) {
        dragging = true;
        const maxReveal = Number(activeRow.dataset.swipeWidth || 96);
        const offset = Math.max(-maxReveal, Math.min(0, dx));
        const content = activeRow.querySelector('.mst-swipe-content');
        if (content) content.style.transform = `translateX(${offset}px)`;
      }
    },
    { passive: true }
  );

  container.addEventListener(
    'touchend',
    (e) => {
      if (!activeRow || !dragging) return;
      const dx = (e.changedTouches[0]?.clientX || 0) - startX;
      const maxReveal = Number(activeRow.dataset.swipeWidth || 96);
      const content = activeRow.querySelector('.mst-swipe-content');
      if (content) {
        content.style.transform = dx < -(maxReveal / 2) ? `translateX(-${maxReveal}px)` : 'translateX(0px)';
      }
      dragging = false;
    },
    { passive: true }
  );
}

/* =========================================================================
   15. Pull to refresh (ปิดอัตโนมัติใน LINE LIFF เพื่อกันชนท่าปิดแอปของ LINE)
   ========================================================================= */
export function initPullToRefresh({ onRefresh, threshold = 72 } = {}) {
  const isInAppWebView = /Line|LIFF|FBAN|FBAV|Instagram/i.test(navigator.userAgent);
  if (isInAppWebView || typeof onRefresh !== 'function') return;

  let indicator = document.getElementById('mstPtrIndicator');
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.id = 'mstPtrIndicator';
    indicator.innerHTML = '<i class="fa-solid fa-arrow-down"></i><span>ดึงลงเพื่อโหลดข้อมูลใหม่</span>';
    document.body.appendChild(indicator);
  }

  let startY = 0;
  let pulling = false;
  let refreshing = false;

  document.addEventListener(
    'touchstart',
    (e) => {
      if (refreshing || window.scrollY > 2 || document.body.classList.contains('overflow-hidden')) return;
      startY = e.touches[0].clientY;
      pulling = true;
    },
    { passive: true }
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!pulling || refreshing) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0) {
        pulling = false;
        return;
      }
      const pull = Math.min(threshold * 1.4, dy * 0.5);
      indicator.style.opacity = String(Math.min(1, pull / 32));
      indicator.style.transform = `translate(-50%, ${Math.round(pull - 48)}px)`;
      indicator.innerHTML =
        pull >= threshold
          ? '<i class="fa-solid fa-rotate-right"></i><span>ปล่อยเพื่อรีเฟรช</span>'
          : '<i class="fa-solid fa-arrow-down"></i><span>ดึงลงเพื่อโหลดข้อมูลใหม่</span>';
    },
    { passive: true }
  );

  document.addEventListener(
    'touchend',
    async (e) => {
      if (!pulling || refreshing) return;
      pulling = false;
      const pull = ((e.changedTouches[0]?.clientY || 0) - startY) * 0.5;
      if (pull >= threshold) {
        refreshing = true;
        indicator.style.transform = 'translate(-50%, 14px)';
        indicator.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span>กำลังอัปเดต...</span>';
        try {
          await onRefresh();
        } finally {
          setTimeout(() => {
            indicator.style.opacity = '0';
            indicator.style.transform = 'translate(-50%, -64px)';
            refreshing = false;
          }, 350);
        }
      } else {
        indicator.style.opacity = '0';
        indicator.style.transform = 'translate(-50%, -64px)';
      }
    },
    { passive: true }
  );
}

/* =========================================================================
   16. Top Toast Banner (แจ้งเตือนด้านบนสไตล์ Shop) + ดักแจ้งเตือนฟอร์มทั้งเว็บ
   ========================================================================= */
export function showTopToast(message, type = 'error', durationMs = 3600) {
  const cleanMsg = String(message || '').trim();
  if (!cleanMsg) return;

  let toast = document.getElementById('mstTopToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'mstTopToast';
    toast.setAttribute('role', 'alert');
    toast.setAttribute('aria-live', 'polite');
    toast.innerHTML = '<i id="mstTopToastIcon" class="fa-solid text-sm shrink-0"></i><span id="mstTopToastText" class="flex-1"></span>';
    toast.addEventListener('click', () => {
      clearTimeout(toast._hideTimer);
      toast.classList.remove('is-visible');
    });
    document.body.appendChild(toast);
  }

  const iconMap = {
    error: 'fa-triangle-exclamation text-red-600',
    warning: 'fa-circle-exclamation text-amber-600',
    success: 'fa-circle-check text-emerald-400',
    info: 'fa-circle-info text-[#4C1D95]'
  };

  const safeType = ['error', 'warning', 'success', 'info'].includes(type) ? type : 'info';
  toast.className = `is-${safeType}`;
  const iconEl = document.getElementById('mstTopToastIcon');
  const textEl = document.getElementById('mstTopToastText');
  if (iconEl) iconEl.className = `fa-solid ${iconMap[safeType]} text-sm shrink-0`;
  if (textEl) textEl.textContent = cleanMsg;

  // รีเซ็ตจังหวะแอนิเมชันให้เด้งลงมาใหม่ทุกครั้งที่แจ้งเตือนซ้ำ
  void toast.offsetWidth;
  toast.classList.add('is-visible');

  clearTimeout(toast._hideTimer);
  toast._hideTimer = setTimeout(() => {
    toast.classList.remove('is-visible');
  }, durationMs);
}

function getThaiValidationMessage(el) {
  if (el.dataset?.invalidMsg) return el.dataset.invalidMsg;

  const v = el.validity || {};
  const tag = (el.tagName || '').toUpperCase();
  const type = (el.type || '').toLowerCase();

  if (type === 'checkbox') return 'กรุณาติ๊กยืนยันหรือรับรองคุณสมบัติก่อนส่งข้อมูล';
  if (type === 'radio') return 'กรุณาเลือกตัวเลือกที่กำหนดให้ครบถ้วน';
  if (type === 'file') return 'กรุณาแนบไฟล์หรืออัปโหลดรูปภาพให้เรียบร้อย';
  if (tag === 'SELECT') return 'กรุณาเลือกข้อมูลในรายการให้ครบถ้วน';
  if (v.typeMismatch && type === 'email') return 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง';
  if (v.typeMismatch && type === 'url') return 'รูปแบบลิงก์ URL ไม่ถูกต้อง';
  if (v.tooShort && el.minLength > 0) return `กรุณากรอกข้อมูลอย่างน้อย ${el.minLength} ตัวอักษร`;
  if (v.patternMismatch) return 'รูปแบบข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง';

  let labelText = '';
  if (el.id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lbl) labelText = lbl.textContent.replace(/\*/g, '').trim();
  }
  if (!labelText && el.placeholder) {
    labelText = String(el.placeholder).replace(/^เช่น\s*/i, '').trim();
  }
  if (labelText && labelText.length <= 45) {
    return `กรุณากรอก "${labelText}" ให้ครบถ้วน`;
  }
  return 'กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน';
}

function bindGlobalNativeFormValidation() {
  let lastBurstAt = 0;

  document.addEventListener(
    'invalid',
    (e) => {
      const el = e.target;
      if (!el || !(el instanceof HTMLElement)) return;

      // ปิดกล่องแจ้งเตือนภาษาอังกฤษของเบราว์เซอร์ (Select this check... / Fill out this field)
      e.preventDefault();

      // แสดงเฉพาะช่องแรกที่ติดปัญหาในรอบการกดส่งครั้งนั้น
      const now = Date.now();
      if (now - lastBurstAt < 120) return;
      lastBurstAt = now;

      const msg = getThaiValidationMessage(el);
      showTopToast(msg, 'error');

      // หาจุดที่มองเห็นจริงเพื่อไฮไลต์ขอบแดงและเลื่อนจอไปหา
      const type = (el.type || '').toLowerCase();
      let visualTarget = el;
      if (type === 'checkbox' || type === 'radio') {
        visualTarget = el.closest('label') || el;
      } else if (el.tagName === 'SELECT') {
        const ddTrigger = el.closest('.mstsc-dd-wrapper')?.querySelector('.mstsc-dd-trigger');
        if (ddTrigger) visualTarget = ddTrigger;
      }

      visualTarget.classList.remove('mst-input-invalid');
      void visualTarget.offsetWidth;
      visualTarget.classList.add('mst-input-invalid');
      visualTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });

      if (visualTarget === el && typeof el.focus === 'function') {
        try { el.focus({ preventScroll: true }); } catch {}
      }

      const clearInvalid = () => visualTarget.classList.remove('mst-input-invalid');
      el.addEventListener('input', clearInvalid, { once: true });
      el.addEventListener('change', clearInvalid, { once: true });
    },
    true
  );
}

/* =========================================================================
   17. Smart SweetAlert2 Bridge (แปลงแจ้งเตือนธรรมดาเป็น Top Toast สไตล์ Shop)
   ========================================================================= */
function shouldConvertSwalToTopToast(args) {
  if (!args || args.length === 0) return null;

  // กรณีเรียกแบบสั้น Swal.fire(title, text, icon)
  if (typeof args[0] === 'string') {
    const title = String(args[0] || '').trim();
    const text = typeof args[1] === 'string' ? args[1].trim() : '';
    const icon = typeof args[2] === 'string' ? args[2].trim() : 'info';
    if (/<[a-z][\s\S]*>/i.test(title) || /<[a-z][\s\S]*>/i.test(text)) return null;
    return { title, text, icon, timer: 3600 };
  }

  // กรณีเรียกแบบ Object Swal.fire({ ... })
  const opts = args[0];
  if (!opts || typeof opts !== 'object') return null;

  // คงเป็นป๊อปอัปเดิมไว้สำหรับกล่องยืนยัน, กล่องกรอกข้อมูล, กล่องโหลด, หรือกล่องที่มี HTML/รูปภาพ
  if (
    opts.showCancelButton ||
    opts.showDenyButton ||
    opts.input ||
    opts.preConfirm ||
    opts.didOpen ||
    opts.willOpen ||
    opts.html ||
    opts.imageUrl ||
    opts.footer ||
    opts.allowOutsideClick === false ||
    opts.keepModal === true
  ) {
    return null;
  }

  const title = typeof opts.title === 'string' ? opts.title.trim() : '';
  const text = typeof opts.text === 'string' ? opts.text.trim() : '';
  if (!title && !text) return null;
  if (/<[a-z][\s\S]*>/i.test(title) || /<[a-z][\s\S]*>/i.test(text)) return null;

  return {
    title,
    text,
    icon: String(opts.icon || (opts.toast ? 'info' : 'warning')).trim(),
    timer: Number(opts.timer) || 3600
  };
}

function formatSwalToastMessage(title, text) {
  const genericTitles = new Set([
    'แจ้งเตือน',
    'คำเตือน',
    'เกิดข้อผิดพลาด',
    'ผิดพลาด',
    'ไม่สำเร็จ',
    'สำเร็จ',
    'เรียบร้อย',
    'ข้อมูลไม่ครบ',
    'กรุณาตรวจสอบ',
    'ไม่พบข้อมูล'
  ]);
  if (title && text) {
    return genericTitles.has(title) ? text : `${title} · ${text}`;
  }
  return text || title;
}

function patchSwalInstance(swalObj) {
  if (!swalObj || typeof swalObj.fire !== 'function' || swalObj.__mstToastBridged) return;
  swalObj.__mstToastBridged = true;

  const origFire = swalObj.fire.bind(swalObj);
  swalObj.fire = function (...args) {
    const simple = shouldConvertSwalToTopToast(args);
    if (!simple) return origFire(...args);

    const typeMap = {
      error: 'error',
      warning: 'warning',
      success: 'success',
      info: 'info',
      question: 'info'
    };
    const toastType = typeMap[simple.icon] || 'info';
    const message = formatSwalToastMessage(simple.title, simple.text);
    const displayMs = Math.max(2200, Math.min(simple.timer || 3600, 5000));

    showTopToast(message, toastType, displayMs);

    // คืน Promise เพื่อให้โค้ดที่มี await / .then() ทำงานต่อได้ปกติและอ่านข้อความทันก่อนเปลี่ยนหน้า
    const resolveMs = Math.min(simple.timer || 1500, 1600);
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve({ isConfirmed: true, isDenied: false, isDismissed: false, value: true });
      }, resolveMs);
    });
  };

  if (typeof swalObj.mixin === 'function') {
    const origMixin = swalObj.mixin.bind(swalObj);
    swalObj.mixin = function (mixinOpts = {}) {
      const mixed = origMixin(mixinOpts);
      if (mixinOpts && mixinOpts.toast) {
        const origMixedFire = mixed.fire.bind(mixed);
        mixed.fire = function (...args) {
          const first = typeof args[0] === 'object' && args[0] !== null
            ? { ...mixinOpts, ...args[0] }
            : args[0];
          const simple = shouldConvertSwalToTopToast(typeof first === 'object' ? [first] : args);
          if (!simple) return origMixedFire(...args);
          const typeMap = { error: 'error', warning: 'warning', success: 'success', info: 'info' };
          showTopToast(
            formatSwalToastMessage(simple.title, simple.text),
            typeMap[simple.icon] || 'info',
            simple.timer || 2400
          );
          return Promise.resolve({ isConfirmed: true, isDenied: false, isDismissed: false, value: true });
        };
      }
      return mixed;
    };
  }
}

function bindGlobalSwalToTopToast() {
  if (typeof window === 'undefined') return;
  if (window.Swal) {
    patchSwalInstance(window.Swal);
    return;
  }
  window.addEventListener('load', () => patchSwalInstance(window.Swal), { once: true });
}

/* =========================================================================
   Auto-Init ทั้งเว็บ
   ========================================================================= */
export function initMicroInteractions() {
  if (initialized) return;
  initialized = true;
  bindGlobalRipple();
  bindGlobalInlineValidation();
  bindGlobalNativeFormValidation();
  bindGlobalSwalToTopToast();
  bindGlobalCopy();
  enhanceQuantitySteppers(document);
  initSwipeActions(document);
}