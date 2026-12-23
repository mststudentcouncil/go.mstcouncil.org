/**
 * @file app.js
 * @description Client Redirector สำหรับ go.mstcouncil.org (Strict CSP 100%)
 * - คงการเรียก POST /api/gateway?service=portal (action: 'resolveLink') เดิม 100%
 * - เล่นจังหวะดอกบัวสีม่วงบานออกสั้นๆ (320ms) ก่อนเด้งไปลิงก์ปลายทาง
 * - แสดงน้องคอนเนคตามสถานะจริง (404 ใช้ connect-search / ขัดข้องใช้ connect-sorry)
 */
(function () {
  'use strict';

  const PORTAL_API_URL = '/api/gateway?service=portal';
  const MAIN_SITE_URL = 'https://mstcouncil.org';
  const MASCOT_SEARCH = 'https://mstcouncil.org/mascot/connect-search.webp';
  const MASCOT_SORRY = 'https://mstcouncil.org/mascot/connect-sorry.webp';

  let currentSlugFull = '';

  function attachSafeImageHandlers() {
    const brandImg = document.getElementById('brandLogoImg');
    if (brandImg) {
      brandImg.addEventListener('error', () => {
        brandImg.classList.add('hidden');
      });
    }

    const loadingMascot = document.getElementById('loadingMascotImg');
    if (loadingMascot) {
      loadingMascot.addEventListener('error', () => {
        loadingMascot.classList.add('hidden');
      });
    }

    const errorMascot = document.getElementById('errorMascotImg');
    const fallbackIcon = document.getElementById('errorFallbackIcon');
    if (errorMascot) {
      errorMascot.addEventListener('error', () => {
        errorMascot.classList.add('hidden');
        fallbackIcon?.classList.remove('hidden');
      });
    }
  }

  function showError({
    eyebrow = 'LINK NOT FOUND',
    watermark = '404',
    speech = 'น้องคอนเนคส่องหาทั่วระบบแล้ว แต่ไม่พบลิงก์นี้',
    title = 'ไม่พบลิงก์ปลายทางในระบบ',
    message = 'URL ที่ท่านระบุอาจพิมพ์คลาดเคลื่อน หมดอายุ หรือถูกปิดใช้งานแล้ว',
    slug = '',
    allowRetry = false,
    isNetwork = false
  }) {
    document.getElementById('loadingState')?.classList.add('hidden');
    document.getElementById('errorState')?.classList.remove('hidden');

    const watermarkEl = document.getElementById('editorialCode');
    const heroWrap = document.getElementById('mascotHeroWrap');
    if (watermarkEl) {
      if (watermark) {
        watermarkEl.textContent = watermark;
        watermarkEl.classList.remove('hidden');
        heroWrap?.classList.remove('no-watermark');
      } else {
        watermarkEl.classList.add('hidden');
        heroWrap?.classList.add('no-watermark');
      }
    }

    const mascotImg = document.getElementById('errorMascotImg');
    const fallbackIcon = document.getElementById('errorFallbackIcon');
    if (mascotImg) {
      fallbackIcon?.classList.add('hidden');
      mascotImg.classList.remove('hidden');
      mascotImg.src = isNetwork ? MASCOT_SORRY : MASCOT_SEARCH;
      mascotImg.alt = isNetwork ? 'น้องคอนเนคขออภัยในความไม่สะดวก' : 'น้องคอนเนคกำลังค้นหาลิงก์';
    }

    const speechBox = document.getElementById('errorSpeech');
    const speechText = document.getElementById('errorSpeechText');
    if (speechBox) speechBox.classList.toggle('is-warn', Boolean(isNetwork));
    if (speechText) speechText.textContent = speech;

    const eyebrowEl = document.getElementById('errorEyebrow');
    if (eyebrowEl) eyebrowEl.textContent = eyebrow;

    const titleEl = document.getElementById('errorTitle');
    if (titleEl) titleEl.textContent = title;

    const msgEl = document.getElementById('errorMessage');
    if (msgEl) msgEl.textContent = message;

    const slugWrap = document.getElementById('errorSlugWrap');
    const slugText = document.getElementById('errorSlugText');
    if (slug && slugWrap && slugText) {
      currentSlugFull = `https://go.mstcouncil.org/${slug}`;
      slugText.textContent = `go.mstcouncil.org/${slug}`;
      slugWrap.classList.remove('hidden');
    } else {
      currentSlugFull = '';
      slugWrap?.classList.add('hidden');
    }

    const retryBtn = document.getElementById('btnRetry');
    const homeBtn = document.getElementById('btnGoHome');
    if (retryBtn && homeBtn) {
      if (allowRetry) {
        retryBtn.classList.remove('hidden');
        homeBtn.classList.remove('btn-primary');
        homeBtn.classList.add('btn-secondary');
      } else {
        retryBtn.classList.add('hidden');
        homeBtn.classList.remove('btn-secondary');
        homeBtn.classList.add('btn-primary');
      }
    }

    const quickBox = document.getElementById('quickAccessBox');
    if (quickBox) {
      quickBox.classList.toggle('hidden', Boolean(isNetwork));
    }
  }

  function bloomAndRedirect(href) {
    const loadingEl = document.getElementById('loadingState');
    const speechEl = document.getElementById('loadingSpeech');
    const titleEl = document.getElementById('loadingTitle');
    if (speechEl) speechEl.textContent = 'พบลิงก์แล้ว! กำลังเปิดหน้าปลายทาง...';
    if (titleEl) titleEl.textContent = 'กำลังนำท่านไปยังปลายทาง';
    loadingEl?.classList.add('is-blooming');

    setTimeout(() => {
      window.location.replace(href);
    }, 320);
  }

  function bindUiEvents() {
    document.getElementById('btnRetry')?.addEventListener('click', () => {
      window.location.reload();
    });

    const copyBtn = document.getElementById('btnCopySlug');
    copyBtn?.addEventListener('click', async () => {
      if (!currentSlugFull) return;
      try {
        await navigator.clipboard.writeText(currentSlugFull);
        copyBtn.classList.add('is-copied');
        copyBtn.title = 'คัดลอกแล้ว';
        setTimeout(() => {
          copyBtn.classList.remove('is-copied');
          copyBtn.title = 'คัดลอกลิงก์';
        }, 1600);
      } catch {
        // Ignore clipboard denial
      }
    });
  }

  async function processRedirect() {
    let rawId = '';
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has('id')) {
      rawId = urlParams.get('id') || '';
    } else {
      const pathParts = window.location.pathname.split('/').filter(Boolean);
      rawId = pathParts[pathParts.length - 1] || '';
    }

    try {
      rawId = decodeURIComponent(rawId);
    } catch {
      // คงค่าเดิมหาก decode ไม่ได้
    }

    const linkId = rawId.trim().toLowerCase();
    if (!linkId || linkId === 'slinks' || linkId.includes('.html')) {
      window.location.replace(MAIN_SITE_URL);
      return;
    }

    const loadingSlugWrap = document.getElementById('loadingSlugWrap');
    const loadingSlugText = document.getElementById('loadingSlugText');
    if (loadingSlugWrap && loadingSlugText) {
      loadingSlugText.textContent = `go.mstcouncil.org/${linkId.slice(0, 40)}`;
      loadingSlugWrap.classList.remove('hidden');
    }

    if (!/^[a-z0-9._-]{1,80}$/i.test(linkId)) {
      showError({
        eyebrow: 'INVALID LINK',
        watermark: '400',
        speech: 'รูปแบบรหัสลิงก์นี้ไม่ถูกต้องครับ',
        title: 'รูปแบบลิงก์ไม่ถูกต้อง',
        message: 'รหัสอ้างอิงนี้ไม่อยู่ในรูปแบบที่ระบบรองรับ',
        slug: linkId.slice(0, 40)
      });
      return;
    }

    try {
      const res = await fetch(PORTAL_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolveLink', id: linkId })
      });
      const data = await res.json().catch(() => null);

      if (res.ok && data?.status === 'success' && data.targetUrl) {
        let safeUrl = null;
        try {
          safeUrl = new URL(String(data.targetUrl).trim());
        } catch {
          safeUrl = null;
        }

        if (safeUrl && (safeUrl.protocol === 'https:' || safeUrl.protocol === 'http:')) {
          bloomAndRedirect(safeUrl.href);
          return;
        }

        showError({
          eyebrow: 'INVALID DESTINATION',
          watermark: '',
          speech: 'ลิงก์ปลายทางยังไม่พร้อมใช้งานครับ',
          title: 'ลิงก์ปลายทางไม่พร้อมใช้งาน',
          message: 'ปลายทางของรหัสอ้างอิงนี้ไม่ถูกต้อง กรุณาติดต่อสภานักเรียน',
          slug: linkId,
          isNetwork: true
        });
        return;
      }

      if (res.status >= 500) {
        const errDetail = data?.code ? ` (${data.code})` : '';
        showError({
          eyebrow: 'TEMPORARY ISSUE',
          watermark: '',
          speech: 'น้องคอนเนคขออภัย ระบบเชื่อมต่อชั่วคราวไม่สำเร็จ',
          title: 'ไม่สามารถเชื่อมต่อระบบได้ชั่วคราว',
          message: `${data?.message || 'เซิร์ฟเวอร์ขัดข้องชั่วคราว กรุณากดลองใหม่อีกครั้ง'}${errDetail}`,
          slug: linkId,
          allowRetry: true,
          isNetwork: true
        });
        return;
      }

      showError({
        eyebrow: 'LINK NOT FOUND',
        watermark: '404',
        speech: 'น้องคอนเนคส่องหาทั่วระบบแล้ว แต่ไม่พบลิงก์นี้',
        title: 'ไม่พบลิงก์ปลายทางในระบบ',
        message: 'URL ที่ท่านระบุอาจพิมพ์คลาดเคลื่อน หมดอายุ หรือถูกปิดใช้งานแล้ว',
        slug: linkId
      });
    } catch {
      showError({
        eyebrow: 'CONNECTION ERROR',
        watermark: '',
        speech: 'ไม่สามารถเชื่อมต่ออินเทอร์เน็ตได้ในขณะนี้',
        title: 'ไม่สามารถเชื่อมต่อระบบได้ในขณะนี้',
        message: 'กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่อีกครั้ง',
        slug: linkId,
        allowRetry: true,
        isNetwork: true
      });
    }
  }

  attachSafeImageHandlers();
  bindUiEvents();
  processRedirect();
})();
