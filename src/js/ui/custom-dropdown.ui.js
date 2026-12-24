/**
 * @file custom-dropdown.ui.js
 * @description MSTSC Enterprise Custom Dropdown Engine (v2.0)
 * แปลง <select> มาตรฐานให้เป็น Glassmorphic Portal Menu อัตโนมัติพร้อมป้องกัน XSS
 */

import { initCustomDateTimeEngine } from './custom-datetime.ui.js';

const COLOR_CLASS_REGEX = /^(bg-|text-|border-)(green|emerald|blue|amber|yellow|red|rose|purple|indigo|gray|slate)-/;

export function initCustomDropdownEngine() {
  initCustomDateTimeEngine();
  let activePortalMenu = null;
  let activeTriggerBtn = null;
  let activeSelectEl = null;
  let lastWindowWidth = window.innerWidth;
  const triggerMap = new WeakMap();

  const nativeValueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const nativeSelectedIndexDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
  const nativeDisabledDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'disabled');

  function closeActiveDropdown() {
    if (activePortalMenu) {
      activePortalMenu.classList.remove('open');
      const menuToRemove = activePortalMenu;
      setTimeout(() => menuToRemove.remove(), 150);
      activePortalMenu = null;
    }
    if (activeTriggerBtn) {
      activeTriggerBtn.classList.remove('active');
      activeTriggerBtn = null;
    }
    activeSelectEl = null;
  }

  function positionPortalMenu(triggerBtn, menuEl) {
    if (!triggerBtn || !menuEl || !document.body.contains(triggerBtn)) {
      closeActiveDropdown();
      return;
    }
    const rect = triggerBtn.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      closeActiveDropdown();
      return;
    }

    const isSearching = menuEl.contains(document.activeElement);
    if (!isSearching && (rect.bottom < 0 || rect.top > window.innerHeight)) {
      closeActiveDropdown();
      return;
    }

    const minWidth = Math.max(rect.width, 175);
    menuEl.style.width = Math.min(minWidth, window.innerWidth - 20) + 'px';

    const viewportHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    const spaceBelow = viewportHeight - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const actualMenuHeight = Math.min(menuEl.offsetHeight || 250, 270);

    let topPos = rect.bottom + 5;
    if (spaceBelow < actualMenuHeight && spaceAbove > spaceBelow) {
      topPos = Math.max(8, rect.top - actualMenuHeight - 5);
    }

    let leftPos = rect.left;
    if (leftPos + minWidth > window.innerWidth - 10) {
      leftPos = window.innerWidth - minWidth - 10;
    }

    menuEl.style.top = Math.max(8, topPos) + 'px';
    menuEl.style.left = Math.max(10, leftPos) + 'px';
  }

  function openDropdownMenu(selectEl, triggerBtn, syncUI) {
    if (selectEl.disabled) return;
    if (activeSelectEl === selectEl) {
      closeActiveDropdown();
      return;
    }
    closeActiveDropdown();

    const menu = document.createElement('div');
    menu.className = 'mstsc-dd-portal-menu';

    const optionsList = document.createElement('div');
    optionsList.className = 'mstsc-dd-options-list';

    const validOptionsCount = Array.from(selectEl.options).filter(
      (o) => !(o.disabled && o.value === '') && !o.hidden
    ).length;

    if (validOptionsCount > 35) {
      const searchBox = document.createElement('div');
      searchBox.className = 'mstsc-dd-search-box';
      const searchInput = document.createElement('input');
      searchInput.type = 'text';
      searchInput.className = 'mstsc-dd-search-input';
      searchInput.placeholder = 'พิมพ์ค้นหา...';
      searchInput.addEventListener('click', (e) => e.stopPropagation());
      searchInput.addEventListener('input', () => {
        const kw = searchInput.value.trim().toLowerCase();
        optionsList.querySelectorAll('.mstsc-dd-option').forEach((optEl) => {
          const txt = (optEl.dataset.searchText || '').toLowerCase();
          optEl.style.display = !kw || txt.includes(kw) ? '' : 'none';
        });
      });
      searchBox.appendChild(searchInput);
      menu.appendChild(searchBox);
    }

    const hasRealOptions = Array.from(selectEl.options).some(
      (o) => !o.hidden && !o.disabled && String(o.value || '').trim() !== ''
    );

    Array.from(selectEl.options).forEach((opt, idx) => {
      if (opt.hidden) return;
      const rawText = String(opt.text || '').trim();
      const isDividerHeader = opt.disabled && rawText.includes('---');
      const isPromptOption =
        opt.value === '' && hasRealOptions && /^(--\s*)?(เลือก|กรุณา|โปรด|คลิกเพื่อเลือก)/.test(rawText);
      const isPlaceholder =
        (opt.disabled && (opt.value === '' || idx === 0) && !isDividerHeader) || isPromptOption;

      if (isPlaceholder) return;

      if (isDividerHeader) {
        const headerEl = document.createElement('div');
        headerEl.className = 'mstsc-dd-group-header';
        headerEl.textContent = rawText;
        optionsList.appendChild(headerEl);
        return;
      }

      const item = document.createElement('div');
      const isSelected = selectEl.selectedIndex === idx;
      item.className =
        'mstsc-dd-option' + (isSelected ? ' selected' : '') + (opt.disabled ? ' disabled' : '');
      item.dataset.searchText = rawText;
      item.style.whiteSpace = 'normal';
      item.style.height = 'auto';
      item.style.alignItems = 'center';

      const textSpan = document.createElement('span');
      textSpan.className = 'whitespace-normal break-words leading-snug pr-2 flex-1';
      textSpan.textContent = rawText;

      const checkIcon = document.createElement('i');
      checkIcon.className = 'fa-solid fa-check mstsc-dd-check';

      item.appendChild(textSpan);
      item.appendChild(checkIcon);

      item.addEventListener('click', (e) => {
        e.stopPropagation();
        if (opt.disabled) return;
        if (nativeValueDesc && nativeValueDesc.set) {
          nativeValueDesc.set.call(selectEl, opt.value);
        } else {
          selectEl.value = opt.value;
        }
        if (nativeSelectedIndexDesc && nativeSelectedIndexDesc.set) {
          nativeSelectedIndexDesc.set.call(selectEl, idx);
        } else {
          selectEl.selectedIndex = idx;
        }
        syncUI();
        closeActiveDropdown();
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        selectEl.dispatchEvent(new Event('input', { bubbles: true }));
      });

      optionsList.appendChild(item);
    });

    menu.appendChild(optionsList);
    document.body.appendChild(menu);
    positionPortalMenu(triggerBtn, menu);

    requestAnimationFrame(() => {
      positionPortalMenu(triggerBtn, menu);
      menu.classList.add('open');
      const selectedItem = optionsList.querySelector('.mstsc-dd-option.selected');
      if (selectedItem) {
        selectedItem.scrollIntoView({ block: 'nearest' });
      }
    });

    triggerBtn.classList.add('active');
    activePortalMenu = menu;
    activeTriggerBtn = triggerBtn;
    activeSelectEl = selectEl;
  }

  // ซิงก์ความสูงของปุ่มดรอปดาวน์ให้เท่ากับช่อง <input> ที่วางคู่กันในแถวเดียวกันเป๊ะ (แบบระบบห้องพยาบาล)
  function bindSiblingInputHeightSync(selectEl, triggerBtn) {
    const colParent = selectEl.parentElement;
    const rowParent = colParent ? colParent.parentElement : null;
    if (!rowParent) return;

    const isGridOrFlexRow =
      rowParent.classList.contains('grid') ||
      rowParent.classList.contains('flex') ||
      getComputedStyle(rowParent).display === 'grid' ||
      getComputedStyle(rowParent).display === 'flex';

    if (!isGridOrFlexRow) return;

    const siblingInput = Array.from(
      rowParent.querySelectorAll(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])'
      )
    ).find((inp) => inp !== selectEl);

    if (!siblingInput) return;

    const matchHeight = () => {
      const h = siblingInput.offsetHeight;
      if (h > 24) {
        triggerBtn.style.height = `${h}px`;
        triggerBtn.style.minHeight = `${h}px`;
      }
    };

    matchHeight();
    requestAnimationFrame(matchHeight);

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(matchHeight);
      ro.observe(siblingInput);
    }
  }

  function enhanceSelectElement(selectEl) {
    if (
      !selectEl ||
      selectEl.dataset.mstscEnhanced === 'true' ||
      selectEl.classList.contains('no-custom-dd') ||
      selectEl.classList.contains('bulk-input') ||
      selectEl.classList.contains('swal2-select') ||
      selectEl.classList.contains('ql-color') ||
      selectEl.classList.contains('ql-background') ||
      selectEl.closest('.ql-toolbar, .ql-container, .jexcel_container') ||
      selectEl.style.display === 'none'
    ) {
      return;
    }
    selectEl.dataset.mstscEnhanced = 'true';

    const isInline = selectEl.id === 'boardYearSelect' || selectEl.classList.contains('bg-transparent');
    const isGlass = selectEl.classList.contains('glass-input');
    const isGlassCompact =
      isGlass && (selectEl.classList.contains('text-xs') || selectEl.classList.contains('py-2.5'));
    const isCompactX = selectEl.classList.contains('px-1') || selectEl.classList.contains('px-2');
    const isXs = selectEl.classList.contains('py-1');
    const isSm = selectEl.classList.contains('py-1.5');
    const isDanger =
      selectEl.classList.contains('bg-red-50') || selectEl.classList.contains('border-red-200');

    selectEl.classList.add('mstsc-select-native-hidden');
    selectEl.tabIndex = -1;
    selectEl.setAttribute('aria-hidden', 'true');
    Object.assign(selectEl.style, {
      position: 'absolute',
      width: '1px',
      height: '1px',
      margin: '0',
      padding: '0',
      opacity: '0',
      pointerEvents: 'none',
      clipPath: 'inset(50%)',
      overflow: 'hidden'
    });
    selectEl.addEventListener('focus', () => selectEl.blur());

    const wrapper = document.createElement('div');
    wrapper.className = 'mstsc-dd-wrapper' + (isInline ? ' mstsc-dd-inline' : '');

    Array.from(selectEl.classList).forEach((cls) => {
      if (
        cls.startsWith('max-w-') ||
        cls.startsWith('col-span-') ||
        cls === 'mx-auto' ||
        cls === 'w-full' ||
        ['mb-1', 'mb-1.5', 'mb-2', 'mb-3', 'mb-4', 'mt-1', 'mt-2'].includes(cls)
      ) {
        wrapper.classList.add(cls);
      }
    });

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'mstsc-dd-trigger';

    if (isGlass) {
      trigger.classList.add('mstsc-dd-glass');
      if (isGlassCompact) trigger.classList.add('mstsc-dd-glass-sm');
    } else if (isXs) {
      trigger.classList.add('mstsc-dd-xs');
    } else if (isSm) {
      trigger.classList.add('mstsc-dd-sm');
    }

    if (isCompactX) trigger.classList.add('mstsc-dd-compact-x');
    if (isDanger) trigger.classList.add('mstsc-dd-danger');

    const labelEl = document.createElement('span');
    labelEl.className = 'mstsc-dd-label';
    labelEl.textContent = '-';

    const arrowEl = document.createElement('span');
    arrowEl.className = 'mstsc-dd-arrow';
    const chevronIcon = document.createElement('i');
    chevronIcon.className = 'fa-solid fa-chevron-down';
    arrowEl.appendChild(chevronIcon);

    trigger.appendChild(labelEl);
    trigger.appendChild(arrowEl);

    function syncUI() {
      const selectedOpt = selectEl.options[selectEl.selectedIndex];
      if (selectedOpt) {
        const txt = String(selectedOpt.text || '').trim();
        const isPlaceholder =
          selectedOpt.value === '' && (selectedOpt.disabled || /^(--|เลือก|กรุณา|โปรด|คลิกเพื่อเลือก)/.test(txt));
        labelEl.textContent = isPlaceholder ? txt.replace(/^--\s*|\s*--$/g, '').trim() : txt;
        labelEl.classList.toggle('is-placeholder', isPlaceholder);
      } else {
        labelEl.textContent = 'เลือกข้อมูล';
        labelEl.classList.add('is-placeholder');
      }

      Array.from(trigger.classList).forEach((c) => {
        if (COLOR_CLASS_REGEX.test(c)) trigger.classList.remove(c);
      });
      Array.from(selectEl.classList).forEach((c) => {
        if (COLOR_CLASS_REGEX.test(c)) trigger.classList.add(c);
      });

      const isDisabled = Boolean(selectEl.disabled);
      trigger.disabled = isDisabled;
      trigger.classList.toggle('is-disabled', isDisabled);
      if (isDisabled && activeSelectEl === selectEl) {
        closeActiveDropdown();
      }

      const isHidden = selectEl.classList.contains('hidden') || selectEl.style.display === 'none';
      wrapper.style.display = isHidden ? 'none' : '';
    }

    if (nativeValueDesc && nativeValueDesc.get && nativeValueDesc.set) {
      Object.defineProperty(selectEl, 'value', {
        get() { return nativeValueDesc.get.call(this); },
        set(val) { nativeValueDesc.set.call(this, val); syncUI(); },
        configurable: true
      });
    }

    if (nativeSelectedIndexDesc && nativeSelectedIndexDesc.get && nativeSelectedIndexDesc.set) {
      Object.defineProperty(selectEl, 'selectedIndex', {
        get() { return nativeSelectedIndexDesc.get.call(this); },
        set(val) { nativeSelectedIndexDesc.set.call(this, val); syncUI(); },
        configurable: true
      });
    }

    if (nativeDisabledDesc && nativeDisabledDesc.get && nativeDisabledDesc.set) {
      Object.defineProperty(selectEl, 'disabled', {
        get() { return nativeDisabledDesc.get.call(this); },
        set(val) { nativeDisabledDesc.set.call(this, val); syncUI(); },
        configurable: true
      });
    }

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (selectEl.disabled) return;
      openDropdownMenu(selectEl, trigger, syncUI);
    });

    selectEl.addEventListener('change', syncUI);

    const optObserver = new MutationObserver(() => syncUI());
    optObserver.observe(selectEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'disabled', 'style', 'selected']
    });

    triggerMap.set(selectEl, trigger);
    selectEl.parentNode.insertBefore(wrapper, selectEl.nextSibling);
    wrapper.appendChild(trigger);
    syncUI();
    bindSiblingInputHeightSync(selectEl, trigger);
  }

  function scanAndEnhanceAll(root = document) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('select').forEach(enhanceSelectElement);
  }

  document.addEventListener('click', (e) => {
    const label = e.target.closest?.('label');
    if (label && !e.target.closest('.mstsc-dd-trigger')) {
      const targetId = label.getAttribute('for');
      const targetEl = targetId
        ? document.getElementById(targetId)
        : label.querySelector('select[data-mstsc-enhanced="true"]');
      if (targetEl && triggerMap.has(targetEl)) {
        e.preventDefault();
        e.stopPropagation();
        triggerMap.get(targetEl).click();
        return;
      }
    }

    if (
      activePortalMenu &&
      !activePortalMenu.contains(e.target) &&
      (!activeTriggerBtn || !activeTriggerBtn.contains(e.target))
    ) {
      closeActiveDropdown();
    }
  });

  window.addEventListener(
    'scroll',
    (e) => {
      if (activePortalMenu && e.target && activePortalMenu.contains(e.target)) return;
      if (activePortalMenu && activeTriggerBtn) {
        positionPortalMenu(activeTriggerBtn, activePortalMenu);
      }
    },
    true
  );

  window.addEventListener('resize', () => {
    if (Math.abs(window.innerWidth - lastWindowWidth) > 15) {
      lastWindowWidth = window.innerWidth;
      closeActiveDropdown();
    } else if (activePortalMenu && activeTriggerBtn) {
      positionPortalMenu(activeTriggerBtn, activePortalMenu);
    }
  });

  document.addEventListener('reset', (e) => {
    setTimeout(() => {
      if (e.target && e.target.querySelectorAll) {
        e.target.querySelectorAll('select').forEach((s) => s.dispatchEvent(new Event('change')));
      }
    }, 10);
  });

  scanAndEnhanceAll(document);
  const domObserver = new MutationObserver((mutations) => {
    if (activeSelectEl && !document.body.contains(activeSelectEl)) {
      closeActiveDropdown();
    }
    mutations.forEach((m) => {
      m.addedNodes.forEach((node) => {
        if (node.nodeType === 1) {
          if (node.tagName === 'SELECT') enhanceSelectElement(node);
          else scanAndEnhanceAll(node);
        }
      });
    });
  });
  domObserver.observe(document.body, { childList: true, subtree: true });
}