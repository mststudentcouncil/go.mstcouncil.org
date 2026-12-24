/**
 * @file custom-datetime.ui.js
 * @description MSTSC Custom Glassmorphism Date & Time Picker Engine (v1.0)
 * แปลง <input type="date">, <input type="time"> และ <input type="datetime-local">
 * ให้เป็นปฏิทินไทย (พ.ศ.) และตัวเลือกเวลาสไตล์กระจกฝ้าอัตโนมัติทั่วทั้งระบบ (CSP-Safe 100%)
 */

const COLOR_CLASS_REGEX = /^(bg-|text-|border-)(green|emerald|blue|amber|yellow|red|rose|purple|indigo|gray|slate)-/;

const THAI_MONTHS_FULL = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
];

const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
];

const THAI_WEEKDAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

function pad2(n) {
  return String(Math.max(0, Number(n) || 0)).padStart(2, '0');
}

function parseInputDateTime(type, rawVal) {
  const s = String(rawVal || '').trim();
  if (!s) return null;

  if (type === 'date') {
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return {
      year: parseInt(m[1], 10),
      month: parseInt(m[2], 10) - 1,
      day: parseInt(m[3], 10),
      hour: 0,
      minute: 0
    };
  }

  if (type === 'time') {
    const m = s.match(/^(\d{2}):(\d{2})/);
    if (!m) return null;
    const now = new Date();
    return {
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate(),
      hour: Math.min(23, parseInt(m[1], 10)),
      minute: Math.min(59, parseInt(m[2], 10))
    };
  }

  // datetime-local: YYYY-MM-DDTHH:mm
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  return {
    year: parseInt(m[1], 10),
    month: parseInt(m[2], 10) - 1,
    day: parseInt(m[3], 10),
    hour: Math.min(23, parseInt(m[4], 10)),
    minute: Math.min(59, parseInt(m[5], 10))
  };
}

function formatNativeValue(type, st) {
  if (!st) return '';
  if (type === 'date') {
    return `${st.year}-${pad2(st.month + 1)}-${pad2(st.day)}`;
  }
  if (type === 'time') {
    return `${pad2(st.hour)}:${pad2(st.minute)}`;
  }
  return `${st.year}-${pad2(st.month + 1)}-${pad2(st.day)}T${pad2(st.hour)}:${pad2(st.minute)}`;
}

function formatThaiDisplay(type, st) {
  if (!st) return '';
  const beYear = st.year + 543;
  if (type === 'date') {
    return `${st.day} ${THAI_MONTHS_SHORT[st.month]} ${beYear}`;
  }
  if (type === 'time') {
    return `${pad2(st.hour)}:${pad2(st.minute)} น.`;
  }
  return `${st.day} ${THAI_MONTHS_SHORT[st.month]} ${beYear} • ${pad2(st.hour)}:${pad2(st.minute)} น.`;
}

function getPlaceholderText(type) {
  if (type === 'time') return 'เลือกเวลา';
  if (type === 'datetime-local') return 'เลือกวันที่และเวลา';
  return 'เลือกวันที่';
}

function getDaysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

export function initCustomDateTimeEngine() {
  if (typeof window === 'undefined' || window.__mstscDateTimeEngineInit) return;
  window.__mstscDateTimeEngineInit = true;

  let activePortal = null;
  let activeTrigger = null;
  let activeInput = null;
  let lastWindowWidth = window.innerWidth;
  const triggerMap = new WeakMap();

  const nativeValueDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const nativeDisabledDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'disabled');

  function closeActivePicker() {
    if (activePortal) {
      activePortal.classList.remove('open');
      const toRemove = activePortal;
      setTimeout(() => toRemove.remove(), 160);
      activePortal = null;
    }
    if (activeTrigger) {
      activeTrigger.classList.remove('active');
      activeTrigger = null;
    }
    activeInput = null;
  }

  function positionPortal(triggerBtn, portalEl) {
    if (!triggerBtn || !portalEl || !document.body.contains(triggerBtn)) {
      closeActivePicker();
      return;
    }
    const rect = triggerBtn.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      closeActivePicker();
      return;
    }

    const viewportW = window.innerWidth;
    const viewportH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    const portalW = Math.min(portalEl.offsetWidth || 304, viewportW - 16);
    const portalH = Math.min(portalEl.offsetHeight || 340, viewportH - 16);

    const spaceBelow = viewportH - rect.bottom - 10;
    const spaceAbove = rect.top - 10;

    let topPos = rect.bottom + 6;
    if (spaceBelow < portalH && spaceAbove > spaceBelow) {
      topPos = Math.max(8, rect.top - portalH - 6);
    } else if (topPos + portalH > viewportH - 8) {
      topPos = Math.max(8, viewportH - portalH - 8);
    }

    let leftPos = rect.left;
    if (leftPos + portalW > viewportW - 8) {
      leftPos = viewportW - portalW - 8;
    }

    portalEl.style.top = `${Math.max(8, topPos)}px`;
    portalEl.style.left = `${Math.max(8, leftPos)}px`;
  }

  function applyValueToInput(inputEl, valueStr, syncUI) {
    if (nativeValueDesc && nativeValueDesc.set) {
      nativeValueDesc.set.call(inputEl, valueStr);
    } else {
      inputEl.value = valueStr;
    }
    syncUI();
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function openPickerPortal(inputEl, triggerBtn, syncUI) {
    if (inputEl.disabled || inputEl.readOnly) return;
    if (activeInput === inputEl) {
      closeActivePicker();
      return;
    }
    closeActivePicker();

    const type = String(inputEl.getAttribute('type') || 'date').toLowerCase();
    const now = new Date();
    const parsed = parseInputDateTime(type, inputEl.value);

    const state = {
      hasValue: Boolean(parsed),
      year: parsed ? parsed.year : now.getFullYear(),
      month: parsed ? parsed.month : now.getMonth(),
      day: parsed ? parsed.day : now.getDate(),
      hour: parsed ? parsed.hour : now.getHours(),
      minute: parsed ? parsed.minute : now.getMinutes(),
      viewYear: parsed ? parsed.year : now.getFullYear(),
      viewMonth: parsed ? parsed.month : now.getMonth(),
      pickerView: 'days', // 'days' | 'months' | 'years'
      yearPageStart: (parsed ? parsed.year : now.getFullYear()) - 7
    };

    const portal = document.createElement('div');
    portal.className = `mstsc-dt-portal ${type === 'time' ? 'mstsc-dt-portal-time' : ''}`;
    portal.addEventListener('click', (e) => e.stopPropagation());

    const bodyEl = document.createElement('div');
    bodyEl.className = 'mstsc-dt-body';
    portal.appendChild(bodyEl);

    function renderPortalContent() {
      bodyEl.innerHTML = '';

      // 1. ส่วนปฏิทิน (สำหรับ type="date" และ type="datetime-local")
      if (type === 'date' || type === 'datetime-local') {
        const calWrap = document.createElement('div');
        calWrap.className = 'mstsc-dt-cal';

        const header = document.createElement('div');
        header.className = 'mstsc-dt-header';

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'mstsc-dt-nav-btn';
        prevBtn.setAttribute('aria-label', 'ก่อนหน้า');
        prevBtn.innerHTML = '<i class="fa-solid fa-chevron-left"></i>';
        prevBtn.addEventListener('click', () => {
          if (state.pickerView === 'days') {
            state.viewMonth -= 1;
            if (state.viewMonth < 0) {
              state.viewMonth = 11;
              state.viewYear -= 1;
            }
          } else if (state.pickerView === 'months') {
            state.viewYear -= 1;
          } else {
            state.yearPageStart -= 12;
          }
          renderPortalContent();
        });

        const titleBtn = document.createElement('button');
        titleBtn.type = 'button';
        titleBtn.className = 'mstsc-dt-title-btn';
        if (state.pickerView === 'days') {
          titleBtn.textContent = `${THAI_MONTHS_FULL[state.viewMonth]} ${state.viewYear + 543}`;
        } else if (state.pickerView === 'months') {
          titleBtn.textContent = `พ.ศ. ${state.viewYear + 543}`;
        } else {
          titleBtn.textContent = `พ.ศ. ${state.yearPageStart + 543} – ${state.yearPageStart + 11 + 543}`;
        }
        const titleChevron = document.createElement('i');
        titleChevron.className = 'fa-solid fa-caret-down mstsc-dt-title-caret';
        titleBtn.appendChild(titleChevron);
        titleBtn.addEventListener('click', () => {
          if (state.pickerView === 'days') {
            state.pickerView = 'months';
          } else if (state.pickerView === 'months') {
            state.yearPageStart = state.viewYear - 5;
            state.pickerView = 'years';
          } else {
            state.pickerView = 'days';
          }
          renderPortalContent();
        });

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'mstsc-dt-nav-btn';
        nextBtn.setAttribute('aria-label', 'ถัดไป');
        nextBtn.innerHTML = '<i class="fa-solid fa-chevron-right"></i>';
        nextBtn.addEventListener('click', () => {
          if (state.pickerView === 'days') {
            state.viewMonth += 1;
            if (state.viewMonth > 11) {
              state.viewMonth = 0;
              state.viewYear += 1;
            }
          } else if (state.pickerView === 'months') {
            state.viewYear += 1;
          } else {
            state.yearPageStart += 12;
          }
          renderPortalContent();
        });

        header.appendChild(prevBtn);
        header.appendChild(titleBtn);
        header.appendChild(nextBtn);
        calWrap.appendChild(header);

        if (state.pickerView === 'days') {
          const wkRow = document.createElement('div');
          wkRow.className = 'mstsc-dt-weekdays';
          THAI_WEEKDAYS.forEach((d, idx) => {
            const sp = document.createElement('span');
            sp.textContent = d;
            if (idx === 0) sp.className = 'is-sun';
            wkRow.appendChild(sp);
          });
          calWrap.appendChild(wkRow);

          const grid = document.createElement('div');
          grid.className = 'mstsc-dt-days-grid';

          const firstWeekday = new Date(state.viewYear, state.viewMonth, 1).getDay();
          const daysCount = getDaysInMonth(state.viewYear, state.viewMonth);
          const todayY = now.getFullYear();
          const todayM = now.getMonth();
          const todayD = now.getDate();

          for (let e = 0; e < firstWeekday; e++) {
            const empty = document.createElement('span');
            empty.className = 'mstsc-dt-day-empty';
            grid.appendChild(empty);
          }

          for (let d = 1; d <= daysCount; d++) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mstsc-dt-day';
            btn.textContent = String(d);

            const isToday = state.viewYear === todayY && state.viewMonth === todayM && d === todayD;
            const isSelected =
              state.hasValue &&
              state.year === state.viewYear &&
              state.month === state.viewMonth &&
              state.day === d;

            if (isToday) btn.classList.add('is-today');
            if (isSelected) btn.classList.add('selected');

            btn.addEventListener('click', () => {
              state.year = state.viewYear;
              state.month = state.viewMonth;
              state.day = d;
              state.hasValue = true;

              if (type === 'date') {
                applyValueToInput(inputEl, formatNativeValue(type, state), syncUI);
                closeActivePicker();
              } else {
                applyValueToInput(inputEl, formatNativeValue(type, state), syncUI);
                renderPortalContent();
              }
            });
            grid.appendChild(btn);
          }
          calWrap.appendChild(grid);
        } else if (state.pickerView === 'months') {
          const mGrid = document.createElement('div');
          mGrid.className = 'mstsc-dt-subgrid';
          THAI_MONTHS_SHORT.forEach((mLabel, mIdx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mstsc-dt-subitem';
            if (mIdx === state.viewMonth) btn.classList.add('selected');
            btn.textContent = mLabel;
            btn.addEventListener('click', () => {
              state.viewMonth = mIdx;
              state.pickerView = 'days';
              renderPortalContent();
            });
            mGrid.appendChild(btn);
          });
          calWrap.appendChild(mGrid);
        } else {
          const yGrid = document.createElement('div');
          yGrid.className = 'mstsc-dt-subgrid';
          for (let i = 0; i < 12; i++) {
            const ceYr = state.yearPageStart + i;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mstsc-dt-subitem';
            if (ceYr === state.viewYear) btn.classList.add('selected');
            btn.textContent = String(ceYr + 543);
            btn.addEventListener('click', () => {
              state.viewYear = ceYr;
              state.pickerView = 'months';
              renderPortalContent();
            });
            yGrid.appendChild(btn);
          }
          calWrap.appendChild(yGrid);
        }

        bodyEl.appendChild(calWrap);
      }

      // 2. ส่วนเลือกเวลา (สำหรับ type="time" และ type="datetime-local")
      if (type === 'time' || type === 'datetime-local') {
        const timeWrap = document.createElement('div');
        timeWrap.className = `mstsc-dt-time ${type === 'datetime-local' ? 'is-inline-dt' : ''}`;

        const timeHeader = document.createElement('div');
        timeHeader.className = 'mstsc-dt-time-header';

        const timeTitle = document.createElement('span');
        timeTitle.className = 'mstsc-dt-time-label';
        timeTitle.innerHTML = '<i class="fa-regular fa-clock"></i> เวลา (24 ชม.)';

        const timeReadout = document.createElement('span');
        timeReadout.className = 'mstsc-dt-time-readout';
        timeReadout.textContent = `${pad2(state.hour)}:${pad2(state.minute)} น.`;

        timeHeader.appendChild(timeTitle);
        timeHeader.appendChild(timeReadout);
        timeWrap.appendChild(timeHeader);

        const colsWrap = document.createElement('div');
        colsWrap.className = 'mstsc-dt-time-cols';

        const buildTimeCol = (label, maxVal, currentVal, onPick) => {
          const col = document.createElement('div');
          col.className = 'mstsc-dt-time-col';

          const cap = document.createElement('div');
          cap.className = 'mstsc-dt-time-cap';
          cap.textContent = label;
          col.appendChild(cap);

          const scroller = document.createElement('div');
          scroller.className = 'mstsc-dt-time-list';
          let selectedEl = null;

          for (let v = 0; v <= maxVal; v++) {
            const opt = document.createElement('button');
            opt.type = 'button';
            opt.className = 'mstsc-dt-time-item';
            opt.textContent = pad2(v);
            if (v === currentVal) {
              opt.classList.add('selected');
              selectedEl = opt;
            }
            opt.addEventListener('click', () => {
              onPick(v);
              state.hasValue = true;
              applyValueToInput(inputEl, formatNativeValue(type, state), syncUI);
              renderPortalContent();
            });
            scroller.appendChild(opt);
          }

          col.appendChild(scroller);
          if (selectedEl) {
            requestAnimationFrame(() => {
              scroller.scrollTop = Math.max(0, selectedEl.offsetTop - scroller.clientHeight / 2 + 16);
            });
          }
          return col;
        };

        colsWrap.appendChild(
          buildTimeCol('ชั่วโมง', 23, state.hour, (h) => {
            state.hour = h;
          })
        );
        colsWrap.appendChild(
          buildTimeCol('นาที', 59, state.minute, (m) => {
            state.minute = m;
          })
        );
        timeWrap.appendChild(colsWrap);

        // ปุ่มลัดเวลาที่ใช้งานบ่อยในโรงเรียน
        const presets = document.createElement('div');
        presets.className = 'mstsc-dt-presets';
        [
          { label: '08:00', h: 8, m: 0 },
          { label: '08:30', h: 8, m: 30 },
          { label: '12:00', h: 12, m: 0 },
          { label: '16:30', h: 16, m: 30 },
          { label: '23:59', h: 23, m: 59 }
        ].forEach((p) => {
          const pb = document.createElement('button');
          pb.type = 'button';
          pb.className = 'mstsc-dt-preset-btn';
          if (state.hour === p.h && state.minute === p.m) pb.classList.add('selected');
          pb.textContent = p.label;
          pb.addEventListener('click', () => {
            state.hour = p.h;
            state.minute = p.m;
            state.hasValue = true;
            applyValueToInput(inputEl, formatNativeValue(type, state), syncUI);
            renderPortalContent();
          });
          presets.appendChild(pb);
        });
        timeWrap.appendChild(presets);

        bodyEl.appendChild(timeWrap);
      }

      // 3. แถบปุ่มล่าง (วันนี้/ตอนนี้ | ล้างค่า | ตกลง)
      const footer = document.createElement('div');
      footer.className = 'mstsc-dt-footer';

      const leftGroup = document.createElement('div');
      leftGroup.className = 'mstsc-dt-footer-left';

      const nowBtn = document.createElement('button');
      nowBtn.type = 'button';
      nowBtn.className = 'mstsc-dt-foot-btn';
      nowBtn.textContent = type === 'date' ? 'วันนี้' : 'ตอนนี้';
      nowBtn.addEventListener('click', () => {
        const t = new Date();
        state.year = t.getFullYear();
        state.month = t.getMonth();
        state.day = t.getDate();
        state.viewYear = state.year;
        state.viewMonth = state.month;
        state.hour = t.getHours();
        state.minute = t.getMinutes();
        state.hasValue = true;
        applyValueToInput(inputEl, formatNativeValue(type, state), syncUI);
        if (type === 'date') {
          closeActivePicker();
        } else {
          renderPortalContent();
        }
      });
      leftGroup.appendChild(nowBtn);

      if (!inputEl.required) {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'mstsc-dt-foot-btn is-clear';
        clearBtn.textContent = 'ล้างค่า';
        clearBtn.addEventListener('click', () => {
          state.hasValue = false;
          applyValueToInput(inputEl, '', syncUI);
          closeActivePicker();
        });
        leftGroup.appendChild(clearBtn);
      }

      footer.appendChild(leftGroup);

      if (type !== 'date') {
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'mstsc-dt-confirm-btn';
        okBtn.innerHTML = '<i class="fa-solid fa-check"></i> ตกลง';
        okBtn.addEventListener('click', () => {
          state.hasValue = true;
          applyValueToInput(inputEl, formatNativeValue(type, state), syncUI);
          closeActivePicker();
        });
        footer.appendChild(okBtn);
      }

      bodyEl.appendChild(footer);
    }

    renderPortalContent();
    document.body.appendChild(portal);

    activePortal = portal;
    activeTrigger = triggerBtn;
    activeInput = inputEl;
    triggerBtn.classList.add('active');

    positionPortal(triggerBtn, portal);
    requestAnimationFrame(() => {
      if (activePortal === portal) {
        positionPortal(triggerBtn, portal);
        portal.classList.add('open');
      }
    });
  }

  function enhanceDateTimeInput(inputEl) {
    if (
      !inputEl ||
      inputEl.dataset.mstscDtEnhanced === 'true' ||
      inputEl.classList.contains('no-custom-dt') ||
      inputEl.classList.contains('bulk-input') ||
      inputEl.classList.contains('swal2-input') ||
      inputEl.style.display === 'none'
    ) {
      return;
    }

    const type = String(inputEl.getAttribute('type') || '').toLowerCase();
    if (!['date', 'time', 'datetime-local'].includes(type)) return;

    inputEl.dataset.mstscDtEnhanced = 'true';

    const isGlass = inputEl.classList.contains('glass-input');
    const isGlassCompact =
      isGlass && (inputEl.classList.contains('text-xs') || inputEl.classList.contains('py-2.5'));
    const isSm = inputEl.classList.contains('py-1.5') || inputEl.classList.contains('p-2');

    inputEl.classList.add('mstsc-select-native-hidden');
    inputEl.tabIndex = -1;
    inputEl.setAttribute('aria-hidden', 'true');
    Object.assign(inputEl.style, {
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
    inputEl.addEventListener('focus', () => inputEl.blur());

    const wrapper = document.createElement('div');
    wrapper.className = 'mstsc-dd-wrapper mstsc-dt-wrapper';

    Array.from(inputEl.classList).forEach((cls) => {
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
    trigger.className = 'mstsc-dd-trigger mstsc-dt-trigger';

    if (isGlass) {
      trigger.classList.add('mstsc-dd-glass');
      if (isGlassCompact) trigger.classList.add('mstsc-dd-glass-sm');
    } else if (isSm) {
      trigger.classList.add('mstsc-dd-sm');
    }

    const labelEl = document.createElement('span');
    labelEl.className = 'mstsc-dd-label';
    labelEl.textContent = getPlaceholderText(type);

    const iconWrap = document.createElement('span');
    iconWrap.className = 'mstsc-dd-arrow mstsc-dt-icon';
    const iconEl = document.createElement('i');
    iconEl.className =
      type === 'time' ? 'fa-regular fa-clock' : 'fa-solid fa-calendar-days';
    iconWrap.appendChild(iconEl);

    trigger.appendChild(labelEl);
    trigger.appendChild(iconWrap);

    function syncUI() {
      const parsed = parseInputDateTime(type, inputEl.value);
      if (parsed) {
        labelEl.textContent = formatThaiDisplay(type, parsed);
        labelEl.classList.remove('is-placeholder');
      } else {
        labelEl.textContent = getPlaceholderText(type);
        labelEl.classList.add('is-placeholder');
      }

      Array.from(trigger.classList).forEach((c) => {
        if (COLOR_CLASS_REGEX.test(c)) trigger.classList.remove(c);
      });
      Array.from(inputEl.classList).forEach((c) => {
        if (COLOR_CLASS_REGEX.test(c)) trigger.classList.add(c);
      });

      const isDisabled = Boolean(inputEl.disabled);
      trigger.disabled = isDisabled;
      trigger.classList.toggle('is-disabled', isDisabled);
      if (isDisabled && activeInput === inputEl) {
        closeActivePicker();
      }

      const isHidden = inputEl.classList.contains('hidden') || inputEl.style.display === 'none';
      wrapper.style.display = isHidden ? 'none' : '';
    }

    if (nativeValueDesc && nativeValueDesc.get && nativeValueDesc.set) {
      Object.defineProperty(inputEl, 'value', {
        get() { return nativeValueDesc.get.call(this); },
        set(val) { nativeValueDesc.set.call(this, val); syncUI(); },
        configurable: true
      });
    }

    if (nativeDisabledDesc && nativeDisabledDesc.get && nativeDisabledDesc.set) {
      Object.defineProperty(inputEl, 'disabled', {
        get() { return nativeDisabledDesc.get.call(this); },
        set(val) { nativeDisabledDesc.set.call(this, val); syncUI(); },
        configurable: true
      });
    }

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (inputEl.disabled) return;
      openPickerPortal(inputEl, trigger, syncUI);
    });

    inputEl.addEventListener('change', syncUI);
    inputEl.addEventListener('input', syncUI);

    const attrObserver = new MutationObserver(() => syncUI());
    attrObserver.observe(inputEl, {
      attributes: true,
      attributeFilter: ['class', 'disabled', 'style', 'value']
    });

    if (inputEl.parentNode) {
      triggerMap.set(inputEl, trigger);
      inputEl.parentNode.insertBefore(wrapper, inputEl.nextSibling);
      wrapper.appendChild(trigger);
      syncUI();
    }
  }

  function scanAndEnhanceAll(root = document) {
    if (!root || !root.querySelectorAll) return;
    root
      .querySelectorAll('input[type="date"], input[type="time"], input[type="datetime-local"]')
      .forEach(enhanceDateTimeInput);
  }

  document.addEventListener('click', (e) => {
    const label = e.target.closest?.('label');
    if (label && !e.target.closest('.mstsc-dt-trigger')) {
      const targetId = label.getAttribute('for');
      const targetEl = targetId
        ? document.getElementById(targetId)
        : label.querySelector('input[data-mstsc-dt-enhanced="true"]');
      if (targetEl && triggerMap.has(targetEl)) {
        e.preventDefault();
        e.stopPropagation();
        triggerMap.get(targetEl).click();
        return;
      }
    }

    if (
      activePortal &&
      !activePortal.contains(e.target) &&
      (!activeTrigger || !activeTrigger.contains(e.target))
    ) {
      closeActivePicker();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activePortal) {
      closeActivePicker();
    }
  });

  window.addEventListener(
    'scroll',
    (e) => {
      if (activePortal && e.target && activePortal.contains(e.target)) return;
      if (activePortal && activeTrigger) {
        positionPortal(activeTrigger, activePortal);
      }
    },
    true
  );

  window.addEventListener('resize', () => {
    if (Math.abs(window.innerWidth - lastWindowWidth) > 15) {
      lastWindowWidth = window.innerWidth;
      closeActivePicker();
    } else if (activePortal && activeTrigger) {
      positionPortal(activeTrigger, activePortal);
    }
  });

  document.addEventListener('reset', (e) => {
    setTimeout(() => {
      if (e.target && e.target.querySelectorAll) {
        e.target
          .querySelectorAll('input[type="date"], input[type="time"], input[type="datetime-local"]')
          .forEach((inp) => inp.dispatchEvent(new Event('change')));
      }
    }, 10);
  });

  scanAndEnhanceAll(document);
  const domObserver = new MutationObserver((mutations) => {
    if (activeInput && !document.body.contains(activeInput)) {
      closeActivePicker();
    }
    mutations.forEach((m) => {
      m.addedNodes.forEach((node) => {
        if (node.nodeType === 1) {
          if (node.tagName === 'INPUT') enhanceDateTimeInput(node);
          else scanAndEnhanceAll(node);
        }
      });
    });
  });
  domObserver.observe(document.body, { childList: true, subtree: true });
}