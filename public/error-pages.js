/**
 * @file error-pages.js
 * @description สคริปต์กลางสำหรับหน้า 404.html และ maintenance.html (รองรับ Strict CSP 100%)
 */
(function () {
  function init404Page() {
    const pathEl = document.getElementById('missingPathText');
    if (pathEl) {
      const cleanHost = window.location.host || 'mstcouncil.org';
      const cleanPath = window.location.pathname || '/';
      pathEl.textContent = cleanHost + cleanPath;
    }

    const backBtn = document.getElementById('btnGoBack');
    if (backBtn) {
      backBtn.addEventListener('click', function () {
        if (window.history.length > 1) {
          window.history.back();
        } else {
          window.location.href = 'https://mstcouncil.org/';
        }
      });
    }

    const copyBtn = document.getElementById('btnCopyPath');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        const fullUrl = window.location.href;
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(fullUrl).then(function () {
          const icon = copyBtn.querySelector('i');
          if (!icon) return;
          icon.className = 'fa-solid fa-check text-emerald-600';
          setTimeout(function () {
            icon.className = 'fa-regular fa-copy';
          }, 1500);
        }).catch(function () {});
      });
    }
  }

  function initMaintenancePage() {
    const body = document.body;
    const CONFIG = {
      startIso: body.getAttribute('data-start') || '2026-12-22T22:00:00+07:00',
      endIso: body.getAttribute('data-end') || '2026-12-23T05:00:00+07:00',
      durationTh: body.getAttribute('data-duration-th') || '7 ชั่วโมง',
      durationEn: body.getAttribute('data-duration-en') || '7 Hours',
      returnUrl: body.getAttribute('data-return-url') || 'https://mstcouncil.org/'
    };

    let lang = 'th';

    const COPY = {
      th: {
        statusPill: 'ปิดปรับปรุงระบบชั่วคราว',
        h1: 'เรากำลังอัปเกรดระบบ',
        h2: 'ให้ดียิ่งขึ้นกว่าเดิม',
        descPrefix: 'คณะกรรมการสภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี ขอแจ้งปิดปรับปรุงระบบสารสนเทศเพื่อยกระดับความเร็วและความปลอดภัย ซึ่งในระหว่างนี้จะ ',
        descBold: 'ไม่สามารถเข้าใช้งานบริการออนไลน์ได้ชั่วคราว',
        progressTitle: 'ความคืบหน้าการอัปเกรดระบบ',
        startLbl: 'เริ่มปิดปรับปรุง',
        endLbl: 'เปิดให้บริการอีกครั้ง',
        durLbl: 'ระยะเวลาโดยประมาณ',
        durVal: CONFIG.durationTh,
        tzNote: 'เวลาประเทศไทย (GMT+7)',
        servicesTitle: 'สถานะบริการในเครือ MSTSC',
        upgrading: 'กำลังอัปเกรด',
        online: 'ติดต่อได้ปกติ',
        apologyTitle: 'ขออภัยในความไม่สะดวกที่เกิดขึ้น',
        apologySub: 'คณะกรรมการสภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี',
        retryBtn: 'ตรวจสอบสถานะอีกครั้ง',
        lineLbl: 'ติดต่อผ่าน LINE Official',
        emailLbl: 'อีเมลติดต่อสภานักเรียน',
        reopenPrefix: 'เปิดในอีก ',
        readyReload: 'ครบกำหนดเวลาแล้ว'
      },
      en: {
        statusPill: 'Scheduled Maintenance',
        h1: 'We are upgrading our system',
        h2: 'for a better experience',
        descPrefix: 'The Student Council of Muangsuratthani School is performing scheduled maintenance to improve speed and security. Online services are ',
        descBold: 'temporarily unavailable',
        progressTitle: 'System Upgrade Progress',
        startLbl: 'Maintenance Starts',
        endLbl: 'Expected Reopening',
        durLbl: 'Estimated Duration',
        durVal: CONFIG.durationEn,
        tzNote: 'Bangkok Time (GMT+7)',
        servicesTitle: 'MSTSC Service Status',
        upgrading: 'Upgrading',
        online: 'Operational',
        apologyTitle: 'We apologize for any inconvenience caused',
        apologySub: 'Student Council of Muangsuratthani School',
        retryBtn: 'Check Status Again',
        lineLbl: 'LINE Official Account',
        emailLbl: 'Official Email',
        reopenPrefix: 'Reopens in ',
        readyReload: 'Ready to reload'
      }
    };

    function setText(id, text) {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    }

    function formatDatesByLang() {
      const start = new Date(CONFIG.startIso);
      const end = new Date(CONFIG.endIso);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return;

      const locale = lang === 'en' ? 'en-US' : 'th-TH';
      const timeOpts = { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false };
      const dateOpts = { timeZone: 'Asia/Bangkok', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
      const suffix = lang === 'en' ? '' : ' น.';

      setText('valStartTime', start.toLocaleTimeString(locale, timeOpts) + suffix);
      setText('valStartDate', start.toLocaleDateString(locale, dateOpts));
      setText('valEndTime', end.toLocaleTimeString(locale, timeOpts) + suffix);
      setText('valEndDate', end.toLocaleDateString(locale, dateOpts));
    }

    function applyLang() {
      const c = COPY[lang];
      const thumb = document.getElementById('langThumb');
      const lblTh = document.getElementById('lblTh');
      const lblEn = document.getElementById('lblEn');

      if (thumb && lblTh && lblEn) {
        if (lang === 'th') {
          thumb.style.transform = 'translateX(0px)';
          lblTh.className = 'relative z-10 w-[33px] text-center text-[10px] font-bold text-zinc-950 transition-colors';
          lblEn.className = 'relative z-10 w-[33px] text-center text-[10px] font-bold text-white/90 transition-colors';
        } else {
          thumb.style.transform = 'translateX(35px)';
          lblTh.className = 'relative z-10 w-[33px] text-center text-[10px] font-bold text-white/90 transition-colors';
          lblEn.className = 'relative z-10 w-[33px] text-center text-[10px] font-bold text-zinc-950 transition-colors';
        }
      }

      setText('txtStatusPill', c.statusPill);
      setText('txtHeadingLine1', c.h1);
      setText('txtHeadingLine2', c.h2);

      const descEl = document.getElementById('txtDescription');
      if (descEl) {
        descEl.textContent = '';
        descEl.appendChild(document.createTextNode(c.descPrefix));
        const b = document.createElement('b');
        b.className = 'text-zinc-950';
        b.textContent = c.descBold;
        descEl.appendChild(b);
      }

      setText('lblProgressTitle', c.progressTitle);
      setText('lblStart', c.startLbl);
      setText('lblEnd', c.endLbl);
      setText('lblDuration', c.durLbl);
      setText('valDuration', c.durVal);
      setText('txtTimezoneNote', c.tzNote);
      setText('lblServicesTitle', c.servicesTitle);
      setText('txtApologyTitle', c.apologyTitle);
      setText('txtApologySub', c.apologySub);
      setText('txtRetryBtn', c.retryBtn);
      setText('lblLineContact', c.lineLbl);
      setText('lblEmailContact', c.emailLbl);

      document.querySelectorAll('[data-status-upgrading] span:last-child').forEach(function (el) {
        el.textContent = c.upgrading;
      });
      const onlineSpan = document.querySelector('#badgeLineOnline span:last-child');
      if (onlineSpan) onlineSpan.textContent = c.online;

      formatDatesByLang();
    }

    function updateProgressAndCountdown() {
      const startMs = new Date(CONFIG.startIso).getTime();
      const endMs = new Date(CONFIG.endIso).getTime();
      const now = Date.now();
      const c = COPY[lang];

      const bar = document.getElementById('upgradeProgressBar');
      const pctEl = document.getElementById('valProgressPct');
      const badge = document.getElementById('liveCountdownBadge');

      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
        const rawPct = ((now - startMs) / (endMs - startMs)) * 100;
        const pct = Math.max(5, Math.min(100, Math.round(rawPct)));
        if (bar) bar.style.width = pct + '%';
        if (pctEl) pctEl.textContent = pct + '%';
      }

      if (!badge || Number.isNaN(endMs)) return;
      const diff = endMs - now;

      if (diff <= 0) {
        badge.textContent = c.readyReload;
        const reloadGuardKey = 'mstsc_maint_reloaded_' + CONFIG.endIso;
        try {
          if (!sessionStorage.getItem(reloadGuardKey)) {
            sessionStorage.setItem(reloadGuardKey, '1');
            setTimeout(function () {
              window.location.replace(CONFIG.returnUrl);
            }, 1500);
          }
        } catch (_) {}
        return;
      }

      const hrs = Math.floor(diff / 3600000);
      const mins = Math.floor((diff % 3600000) / 60000);
      const secs = Math.floor((diff % 60000) / 1000);
      const pad = function (n) { return String(n).padStart(2, '0'); };
      badge.textContent = c.reopenPrefix + pad(hrs) + ':' + pad(mins) + ':' + pad(secs);
    }

    const langBtn = document.getElementById('btnLangSwitch');
    if (langBtn) {
      langBtn.addEventListener('click', function () {
        lang = lang === 'th' ? 'en' : 'th';
        applyLang();
        updateProgressAndCountdown();
      });
    }

    const retryBtn = document.getElementById('btnRetryNow');
    if (retryBtn) {
      retryBtn.addEventListener('click', function () {
        const target = new URL(CONFIG.returnUrl);
        target.searchParams.set('_check', String(Date.now()));
        window.location.href = target.toString();
      });
    }

    applyLang();
    updateProgressAndCountdown();
    setInterval(updateProgressAndCountdown, 1000);
  }

  document.addEventListener('DOMContentLoaded', function () {
    const mode = document.body.getAttribute('data-page-mode') || '404';
    if (mode === 'maintenance') {
      initMaintenancePage();
    } else {
      init404Page();
    }
  });
})();