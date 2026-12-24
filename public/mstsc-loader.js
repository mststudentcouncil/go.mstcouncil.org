/**
 * @file public/mstsc-loader.js
 * @description ตัวโหลดกลางดอกบัวสีม่วงมินิมอล 2 จังหวะ (v3 — Universal Central Loader)
 * ครอบคลุมทั้งหน้าจอโหลดเต็มจอ, โหมดย่อ และแปลง SweetAlert2 Loading เป็นหน้าโหลดกลางอัตโนมัติทุกระบบ
 * ผ่าน Strict CSP 100% — ใช้ไฟล์เดียวกันได้ทั้งฝั่งสภานักเรียนและห้องพยาบาล
 */
(function (global) {
  'use strict';

  const LOTUS_SVG =
    '<div class="mst-lotus-stage" aria-hidden="true">' +
      '<div class="mst-lotus-aura"></div>' +
      '<svg class="mst-lotus-svg" viewBox="0 0 96 96" fill="none">' +
        '<g class="mst-lotus-group">' +
          '<path class="mst-lotus-petal mst-lotus-outer-l" d="M48 66 C39 54 39 34 48 22 C57 34 57 54 48 66 Z"/>' +
          '<path class="mst-lotus-petal mst-lotus-outer-r" d="M48 66 C39 54 39 34 48 22 C57 34 57 54 48 66 Z"/>' +
          '<path class="mst-lotus-petal mst-lotus-inner-l" d="M48 66 C39 53 39 33 48 20 C57 33 57 53 48 66 Z"/>' +
          '<path class="mst-lotus-petal mst-lotus-inner-r" d="M48 66 C39 53 39 33 48 20 C57 33 57 53 48 66 Z"/>' +
          '<path class="mst-lotus-petal mst-lotus-center" d="M48 66 C40 53 40 31 48 18 C56 31 56 53 48 66 Z"/>' +
        '</g>' +
        '<ellipse class="mst-lotus-base" cx="48" cy="71" rx="14" ry="2.6"/>' +
      '</svg>' +
    '</div>';

  const hideTimers = new WeakMap();
  let singletonEl = null;

  function clearElTimers(el) {
    const t = hideTimers.get(el);
    if (t) {
      clearTimeout(t.fade);
      clearTimeout(t.done);
      hideTimers.delete(el);
    }
  }

  function resolveEl(target) {
    if (!target) return null;
    return typeof target === 'string' ? document.querySelector(target) : target;
  }

  function ensureGlobalOverlay() {
    if (singletonEl && document.body.contains(singletonEl)) return singletonEl;
    const el = document.createElement('div');
    el.id = 'mstscUniversalLoader';
    el.className = 'mst-loader-screen hidden';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = LOTUS_SVG + '<p class="mst-loader-text" data-mst-loader-text>กำลังโหลด...</p>';
    document.body.appendChild(el);
    singletonEl = el;
    return el;
  }

  const MstscLoader = {
    svgMarkup: LOTUS_SVG,

    /**
     * วาดดอกบัวลงในกล่องโหลดที่มีอยู่แล้วใน HTML โดยไม่ทำลาย id เดิมของข้อความ
     */
    mount(target, opts = {}) {
      const el = resolveEl(target);
      if (!el) return null;
      const isMini = Boolean(opts.mini);
      const text = opts.text !== undefined ? opts.text : 'กำลังโหลด...';
      const subtext = opts.subtext || '';
      const textId = opts.textId || '';
      const subId = opts.subId || '';

      if (isMini) {
        el.classList.add('mst-loader-mini');
      } else {
        el.classList.add('mst-loader-screen');
        if (opts.contained) el.classList.add('is-contained');
      }

      el.innerHTML =
        LOTUS_SVG +
        (text !== null
          ? '<p class="mst-loader-text"' + (textId ? ' id="' + textId + '"' : '') + ' data-mst-loader-text></p>'
          : '') +
        (subtext || subId
          ? '<p class="mst-loader-subtext"' + (subId ? ' id="' + subId + '"' : '') + ' data-mst-loader-sub></p>'
          : '');

      const tEl = el.querySelector('[data-mst-loader-text]');
      if (tEl && text !== null) tEl.textContent = text;
      const sEl = el.querySelector('[data-mst-loader-sub]');
      if (sEl) sEl.textContent = subtext;
      return el;
    },

    /**
     * แสดงตัวโหลด (ดอกบัวตูมรอโหลด) — ใช้ได้ทั้งแบบระบุ element เดิม หรือเรียกแบบกลาง MstscLoader.show('...')
     */
    show(targetOrText, textArg) {
      let el = null;
      let text = '';
      if (typeof targetOrText === 'string' && !targetOrText.startsWith('#') && !targetOrText.startsWith('.')) {
        el = ensureGlobalOverlay();
        text = targetOrText;
      } else if (!targetOrText) {
        el = ensureGlobalOverlay();
        text = 'กำลังโหลด...';
      } else {
        el = resolveEl(targetOrText);
        text = textArg || '';
      }
      if (!el) return;

      clearElTimers(el);
      el.classList.remove('hidden', 'is-hidden', 'is-blooming', 'is-bloom-fade', 'is-fading-out', 'opacity-0');
      el.style.display = 'flex';
      if (text) {
        const tEl = el.querySelector('[data-mst-loader-text]') || el.querySelector('.mst-loader-text');
        if (tEl) tEl.textContent = text;
      }
    },

    /**
     * โหลดเสร็จ -> เล่นแอนิเมชันกลีบบัวผลิบานออก (340ms) แล้วเฟดเปิดหน้าแอป (รวม 680ms)
     */
    bloomHide(target, onDone) {
      const el = target ? resolveEl(target) : singletonEl;
      if (!el || el.classList.contains('hidden')) {
        if (typeof onDone === 'function') onDone();
        return;
      }

      clearElTimers(el);
      el.classList.add('is-blooming');

      const fade = setTimeout(() => {
        el.classList.add('is-bloom-fade');
      }, 340);

      const done = setTimeout(() => {
        el.classList.add('hidden');
        el.classList.remove('flex', 'is-blooming', 'is-bloom-fade', 'is-fading-out', 'opacity-0');
        el.style.removeProperty('display');
        hideTimers.delete(el);
        if (typeof onDone === 'function') onDone();
      }, 680);

      hideTimers.set(el, { fade, done });
    },

    hide(onDone) {
      this.bloomHide(singletonEl, onDone);
    },

    setText(text, target) {
      const el = target ? resolveEl(target) : singletonEl;
      if (!el) return;
      const tEl = el.querySelector('[data-mst-loader-text]') || el.querySelector('.mst-loader-text');
      if (tEl) tEl.textContent = text || 'กำลังโหลด...';
    }
  };

  function hydrateDeclarativeLoaders() {
    document.querySelectorAll('[data-mst-loader]').forEach((el) => {
      if (el.dataset.mstHydrated === '1') return;
      el.dataset.mstHydrated = '1';
      MstscLoader.mount(el, {
        mini: el.getAttribute('data-mst-loader') === 'mini',
        contained: el.getAttribute('data-mst-contained') === 'true',
        text: el.hasAttribute('data-mst-text') ? el.getAttribute('data-mst-text') : 'กำลังโหลด...',
        subtext: el.getAttribute('data-mst-subtext') || '',
        textId: el.getAttribute('data-mst-text-id') || '',
        subId: el.getAttribute('data-mst-sub-id') || ''
      });
    });
  }

  /* =========================================================================
   * SweetAlert2 Auto-Upgrade -> หน้าโหลดกลางดอกบัวสีม่วงเต็มจอทุกระบบ
   * ========================================================================= */
  function isPureSwalLoadingPopup(popup) {
    if (!popup || !popup.classList.contains('swal2-loading')) return false;
    // ถ้ามีไอคอนผลลัพธ์ (เช่น success/warning/error) หรือมีช่องกรอกฟอร์มอยู่ ให้คงรูปป๊อปอัปเดิมไว้
    const hasVisibleIcon = Boolean(popup.querySelector('.swal2-icon.swal2-icon-show'));
    const hasFormField = Boolean(popup.querySelector('input:not([type="hidden"]), select, textarea'));
    return !hasVisibleIcon && !hasFormField;
  }

  function syncSwalLotusState(popupOrContainer) {
    const popup = popupOrContainer?.classList?.contains('swal2-popup')
      ? popupOrContainer
      : popupOrContainer?.querySelector?.('.swal2-popup') || document.querySelector('.swal2-popup');
    const container = popup?.closest?.('.swal2-container') || document.querySelector('.swal2-container');

    if (!popup || !container) return;

    const loader = popup.querySelector('.swal2-loader');
    if (loader) {
      loader.classList.add('mst-swal-lotus');
      if (!loader.querySelector('.mst-lotus-svg')) {
        loader.innerHTML = LOTUS_SVG;
      }
    }

    if (isPureSwalLoadingPopup(popup)) {
      container.classList.add('mst-swal-lotus-screen');
    } else {
      container.classList.remove('mst-swal-lotus-screen');
    }
  }

  function hookSweetAlertShowLoading() {
    const SwalRef = global.Swal;
    if (!SwalRef || typeof SwalRef.showLoading !== 'function' || SwalRef.__mstLotusHooked) {
      return false;
    }
    const origShowLoading = SwalRef.showLoading.bind(SwalRef);
    SwalRef.showLoading = function () {
      const res = origShowLoading.apply(SwalRef, arguments);
      syncSwalLotusState(document);
      return res;
    };
    SwalRef.__mstLotusHooked = true;
    return true;
  }

  function observeSwalLoaders() {
    if (!document.body) return;
    hookSweetAlertShowLoading();
    syncSwalLotusState(document);

    if (typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver((mutations) => {
        hookSweetAlertShowLoading();
        for (const m of mutations) {
          if (m.type === 'attributes' && m.target?.classList?.contains('swal2-popup')) {
            syncSwalLotusState(m.target);
            continue;
          }
          for (const node of m.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (
              node.classList?.contains('swal2-container') ||
              node.classList?.contains('swal2-popup') ||
              node.classList?.contains('swal2-loader') ||
              node.querySelector?.('.swal2-loader')
            ) {
              syncSwalLotusState(node);
            }
          }
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class']
      });
    }
  }

  function bootMstscLoader() {
    hydrateDeclarativeLoaders();
    observeSwalLoaders();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootMstscLoader);
  } else {
    bootMstscLoader();
  }

  global.MstscLoader = MstscLoader;
})(window);
