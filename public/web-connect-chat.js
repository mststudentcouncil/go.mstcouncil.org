/**
 * @file public/web-connect-chat.js
 * @description Floating Glassmorphism Chat Drawer "น้องคอนเนค AI" สำหรับทุกหน้าเว็บเครือ MSTSC
 * ไม่ต้องแอด LINE คุยได้ทันที ผ่าน Strict CSP (script-src 'self') และกัน XSS 100%
 */
(function () {
  if (window.__MSTSC_WEB_CHAT_LOADED__) return;
  window.__MSTSC_WEB_CHAT_LOADED__ = true;

  const API_URL = 'https://ai-line-oa.studentcouncil-f38.workers.dev/?web_chat=1';
  const STORAGE_KEY = 'mstsc_web_chat_history_v1';
  const FAB_COMPACT_KEY = 'mstsc_web_chat_fab_compact_v1';
  const STYLE_ID = 'mstsc-web-chat-styles';

  const AVATARS = {
    wave: '/mascot/line-wave.png',
    search: '/mascot/line-search.png',
    shop: '/mascot/line-shop.png',
    announce: '/mascot/line-announce.png',
    sorry: '/mascot/line-sorry.png',
    success: '/mascot/line-success.png'
  };

  function detectPageContext() {
    const host = (window.location.hostname || '').toLowerCase();
    const path = (window.location.pathname || '').toLowerCase();
    const mode = document.body?.getAttribute('data-page-mode') || '';

    if (mode === '404' || path.includes('404')) {
      return {
        key: '404',
        label: 'หน้าไม่พบข้อมูล (404)',
        chips: ['มีบริการอะไรบ้าง', 'ขอดูตารางเรียน', 'สมัครกิจกรรมยังไง', 'ระบบห้องพยาบาล']
      };
    }
    if (host.startsWith('shop.') || path.startsWith('/shop')) {
      return {
        key: 'shop',
        label: 'ร้านค้าสภานักเรียน (Official Shop)',
        chips: ['สั่งซื้อสินค้ายังไง', 'รับสินค้าที่ไหน', 'วิธีออกบัตร MSTSC Connect', 'คุยกับสภา']
      };
    }
    if (host.startsWith('activity.') || path.startsWith('/activity')) {
      return {
        key: 'activity',
        label: 'ศูนย์กิจกรรมและชมรม (Activity Hub)',
        chips: ['สมัครกิจกรรมยังไง', 'เช็กชื่อ E-Ticket ยังไง', 'ปฏิทินกิจกรรมโรงเรียน', 'คุยกับสภา']
      };
    }
    if (host.startsWith('map.') || path.startsWith('/map')) {
      return {
        key: 'map',
        label: 'แผนผังโรงเรียนและค้นหาห้อง (Campus Map)',
        chips: ['ขอดูตารางเรียน', 'โรงเรียนตั้งอยู่ที่ไหน', 'ระบบห้องพยาบาล', 'คุยกับสภา']
      };
    }
    return {
      key: 'portal',
      label: 'เว็บไซต์หลักสภานักเรียน',
      chips: ['ขอดูตารางเรียน', 'ระบบห้องพยาบาล', 'วิธีผูก MSTSC Connect', 'ขอเพลงเสียงตามสาย']
    };
  }

  function hasMobileBottomBar() {
    return Boolean(
      document.getElementById('mobileBottomNav') ||
      document.querySelector('nav.fixed.bottom-0')
    );
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .mst-wc-fab {
        position: fixed;
        right: 18px;
        bottom: calc(18px + env(safe-area-inset-bottom));
        z-index: 90;
        display: inline-flex;
        align-items: center;
        padding: 5px 5px 5px 8px;
        border-radius: 9999px;
        background: rgba(255, 255, 255, 0.94);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border: 1px solid rgba(228, 228, 231, 0.95);
        box-shadow: 0 12px 32px rgba(30, 27, 75, 0.14), 0 2px 6px rgba(0, 0, 0, 0.04);
        color: #18181B;
        font-family: 'Anuphan', -apple-system, BlinkMacSystemFont, sans-serif;
        transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), padding 0.26s ease, box-shadow 0.22s ease, border-color 0.2s ease, bottom 0.22s ease;
      }
      .mst-wc-fab.is-compact {
        padding: 5px;
      }
      .mst-wc-fab.has-bottom-nav {
        bottom: calc(84px + env(safe-area-inset-bottom));
      }
      .mst-wc-fab.has-shop-detail-bar {
        bottom: calc(148px + env(safe-area-inset-bottom));
      }
      @media (min-width: 768px) {
        .mst-wc-fab.has-bottom-nav,
        .mst-wc-fab.has-shop-detail-bar {
          bottom: 22px;
        }
      }
      .mst-wc-fab:hover {
        transform: translateY(-2px);
        border-color: rgba(76, 29, 149, 0.35);
        box-shadow: 0 16px 36px rgba(76, 29, 149, 0.18);
      }
      .mst-wc-fab-text-wrap {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        max-width: 170px;
        margin-right: 8px;
        opacity: 1;
        overflow: hidden;
        transition: max-width 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease, margin-right 0.28s ease;
      }
      .mst-wc-fab.is-compact .mst-wc-fab-text-wrap {
        max-width: 0;
        margin-right: 0;
        opacity: 0;
        pointer-events: none;
      }
      .mst-wc-fab-collapse {
        width: 22px;
        height: 22px;
        border-radius: 9999px;
        border: none;
        background: #F4F4F5;
        color: #71717A;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 9.5px;
        cursor: pointer;
        flex-shrink: 0;
        transition: background-color 0.15s ease, color 0.15s ease;
      }
      .mst-wc-fab-collapse:hover {
        background: #EDE9FE;
        color: #4C1D95;
      }
      .mst-wc-fab-label-btn {
        border: none;
        background: transparent;
        padding: 4px 2px;
        color: inherit;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 700;
        letter-spacing: -0.01em;
        white-space: nowrap;
        cursor: pointer;
      }
      .mst-wc-fab-avatar-btn {
        border: none;
        background: transparent;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        border-radius: 9999px;
      }
      .mst-wc-fab-avatar-btn:active {
        transform: scale(0.94);
      }

      .mst-wc-fab-avatar-wrap {
        position: relative;
        width: 38px;
        height: 38px;
        border-radius: 9999px;
        flex-shrink: 0;
      }
      .mst-wc-fab-avatar {
        width: 38px;
        height: 38px;
        border-radius: 9999px;
        object-fit: cover;
        border: 1.5px solid #DDD6FE;
        background: #F5F3FF;
      }
      .mst-wc-fab-dot {
        position: absolute;
        right: 0;
        bottom: 0;
        width: 10px;
        height: 10px;
        border-radius: 9999px;
        background: #10B981;
        border: 2px solid #FFFFFF;
      }
      .mst-wc-backdrop {
        position: fixed;
        inset: 0;
        z-index: 98;
        background: rgba(9, 9, 11, 0.32);
        backdrop-filter: blur(4px);
        -webkit-backdrop-filter: blur(4px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.24s ease;
      }
      .mst-wc-backdrop.is-open {
        opacity: 1;
        pointer-events: auto;
      }
      .mst-wc-drawer {
        position: fixed;
        top: 0;
        right: 0;
        bottom: 0;
        z-index: 99;
        width: 100%;
        max-width: 410px;
        display: flex;
        flex-direction: column;
        background: rgba(255, 255, 255, 0.94);
        backdrop-filter: blur(24px);
        -webkit-backdrop-filter: blur(24px);
        border-left: 1px solid rgba(228, 228, 231, 0.9);
        box-shadow: -20px 0 50px rgba(30, 27, 75, 0.14);
        font-family: 'Anuphan', -apple-system, BlinkMacSystemFont, sans-serif;
        transform: translateX(100%);
        transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @media (min-width: 640px) {
        .mst-wc-drawer {
          top: 16px;
          right: 16px;
          bottom: 16px;
          border-radius: 28px;
          border: 1px solid rgba(228, 228, 231, 0.95);
          transform: translateX(calc(100% + 24px));
        }
      }
      .mst-wc-drawer.is-open {
        transform: translateX(0);
      }
      .mst-wc-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 14px 16px;
        border-bottom: 1px solid #F4F4F5;
        background: rgba(255, 255, 255, 0.85);
      }
      @media (min-width: 640px) {
        .mst-wc-head { border-radius: 28px 28px 0 0; }
      }
      .mst-wc-messages {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        background: linear-gradient(180deg, #FAFAFA 0%, #FFFFFF 100%);
      }
      .mst-wc-row {
        display: flex;
        align-items: flex-start;
        gap: 8px;
      }
      .mst-wc-row.is-user {
        justify-content: flex-end;
      }
      .mst-wc-bot-avatar {
        width: 32px;
        height: 32px;
        border-radius: 9999px;
        object-fit: cover;
        border: 1px solid #DDD6FE;
        background: #F5F3FF;
        flex-shrink: 0;
        margin-top: 2px;
      }
      .mst-wc-bubble {
        max-width: 84%;
        border-radius: 20px;
        padding: 11px 14px;
        font-size: 13px;
        line-height: 1.58;
        word-break: break-word;
      }
      .mst-wc-row.is-bot .mst-wc-bubble {
        background: #FFFFFF;
        color: #18181B;
        border: 1px solid #E4E4E7;
        border-top-left-radius: 6px;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.03);
      }
      .mst-wc-row.is-user .mst-wc-bubble {
        background: #4C1D95;
        color: #FFFFFF;
        border-top-right-radius: 6px;
      }
      .mst-wc-card-tag {
        display: inline-block;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.04em;
        color: #4C1D95;
        background: #F5F3FF;
        border: 1px solid #E9D5FF;
        border-radius: 9999px;
        padding: 2px 8px;
        margin-bottom: 6px;
      }
      .mst-wc-line {
        margin: 0;
      }
      .mst-wc-line + .mst-wc-line {
        margin-top: 4px;
      }
      .mst-wc-bullet {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        margin-top: 4px;
      }
      .mst-wc-bullet-dot {
        width: 5px;
        height: 5px;
        border-radius: 9999px;
        background: #FBBF24;
        flex-shrink: 0;
        margin-top: 7px;
      }
      .mst-wc-actions {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-top: 10px;
      }
      .mst-wc-action-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        width: 100%;
        padding: 8px 12px;
        border-radius: 9999px;
        font-size: 12px;
        font-weight: 700;
        text-decoration: none;
        transition: background-color 0.16s ease, transform 0.14s ease;
      }
      .mst-wc-action-btn:active { transform: scale(0.98); }
      .mst-wc-action-btn.is-primary {
        background: #FBBF24;
        color: #1E1B4B;
      }
      .mst-wc-action-btn.is-primary:hover { background: #F59E0B; }
      .mst-wc-action-btn.is-secondary {
        background: #F5F3FF;
        color: #4C1D95;
        border: 1px solid #DDD6FE;
      }
      .mst-wc-action-btn.is-secondary:hover { background: #EDE9FE; }
      .mst-wc-chips {
        display: flex;
        gap: 6px;
        overflow-x: auto;
        padding: 10px 14px 6px;
        border-top: 1px solid #F4F4F5;
        background: rgba(255, 255, 255, 0.9);
        scrollbar-width: none;
      }
      .mst-wc-chips::-webkit-scrollbar { display: none; }
      .mst-wc-chip {
        flex-shrink: 0;
        padding: 6px 12px;
        border-radius: 9999px;
        border: 1px solid #E4E4E7;
        background: #FFFFFF;
        color: #3F3F46;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.16s ease;
      }
      .mst-wc-chip:hover {
        border-color: #C4B5FD;
        background: #F5F3FF;
        color: #4C1D95;
      }
      .mst-wc-form {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 14px calc(12px + env(safe-area-inset-bottom));
        background: #FFFFFF;
      }
      @media (min-width: 640px) {
        .mst-wc-form { border-radius: 0 0 28px 28px; }
      }
      .mst-wc-input {
        flex: 1;
        min-width: 0;
        height: 42px;
        border-radius: 9999px;
        border: 1px solid #E4E4E7;
        background: #FAFAFA;
        padding: 0 15px;
        font-size: 13.5px;
        font-family: inherit;
        color: #09090B;
        outline: none;
        transition: border-color 0.16s ease, background-color 0.16s ease;
      }
      .mst-wc-input:focus {
        border-color: #4C1D95;
        background: #FFFFFF;
      }
      .mst-wc-send {
        width: 42px;
        height: 42px;
        border-radius: 9999px;
        border: none;
        background: #18181B;
        color: #FBBF24;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 14px;
        cursor: pointer;
        flex-shrink: 0;
        transition: background-color 0.16s ease, transform 0.14s ease;
      }
      .mst-wc-send:hover:not(:disabled) { background: #4C1D95; }
      .mst-wc-send:disabled { opacity: 0.45; cursor: not-allowed; }
      .mst-wc-icon-btn {
        width: 32px;
        height: 32px;
        border-radius: 9999px;
        border: 1px solid #E4E4E7;
        background: #FFFFFF;
        color: #52525B;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        cursor: pointer;
        transition: all 0.16s ease;
        text-decoration: none;
      }
      .mst-wc-icon-btn:hover {
        border-color: #18181B;
        color: #18181B;
      }
      .mst-wc-typing {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 2px;
      }
      .mst-wc-typing span {
        width: 6px;
        height: 6px;
        border-radius: 9999px;
        background: #A78BFA;
        animation: mstWcBounce 1.2s infinite ease-in-out;
      }
      .mst-wc-typing span:nth-child(2) { animation-delay: 0.16s; }
      .mst-wc-typing span:nth-child(3) { animation-delay: 0.32s; }
      @keyframes mstWcBounce {
        0%, 80%, 100% { transform: scale(0.7); opacity: 0.45; }
        40% { transform: scale(1.1); opacity: 1; }
      }
    `;
    document.head.appendChild(style);
  }

  function isSafeHttpsUrl(urlStr) {
    try {
      const u = new URL(String(urlStr || ''));
      return u.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function loadHistory() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed.slice(-20) : [];
    } catch {
      return [];
    }
  }

  function saveHistory(list) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(-20)));
    } catch (_) {}
  }

  function mountWidget() {
    injectStyles();
    const ctx = detectPageContext();
    let history = loadHistory();
    let isBusy = false;

    // 1. Floating Action Pill (Bottom Right — ซ่อนข้อความเหลือแค่รูปน้องได้)
    let isManuallyCompact = false;
    try {
      isManuallyCompact = localStorage.getItem(FAB_COMPACT_KEY) === '1';
    } catch (_) {}

    const fab = document.createElement('div');
    fab.id = 'mstWebChatFab';
    fab.setAttribute('role', 'group');
    fab.setAttribute('aria-label', 'ผู้ช่วยน้องคอนเนค');
    fab.className =
      'mst-wc-fab' +
      (hasMobileBottomBar() ? ' has-bottom-nav' : '') +
      (isManuallyCompact ? ' is-compact' : '');

    const textWrap = document.createElement('div');
    textWrap.className = 'mst-wc-fab-text-wrap';

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'mst-wc-fab-collapse';
    collapseBtn.title = 'ซ่อนข้อความเหลือแค่รูปน้องคอนเนค';
    collapseBtn.setAttribute('aria-label', 'ซ่อนข้อความปุ่มถามน้องคอนเนค');
    collapseBtn.innerHTML = '<i class="fa-solid fa-chevron-right"></i>';

    const fabLabelBtn = document.createElement('button');
    fabLabelBtn.type = 'button';
    fabLabelBtn.className = 'mst-wc-fab-label-btn';
    fabLabelBtn.textContent = 'ถามน้องคอนเนค';
    textWrap.append(collapseBtn, fabLabelBtn);

    const fabAvatarBtn = document.createElement('button');
    fabAvatarBtn.type = 'button';
    fabAvatarBtn.className = 'mst-wc-fab-avatar-btn';
    fabAvatarBtn.title = 'ถามน้องคอนเนค';
    fabAvatarBtn.setAttribute('aria-label', 'เปิดแชทถามน้องคอนเนค');

    const fabAvatarWrap = document.createElement('span');
    fabAvatarWrap.className = 'mst-wc-fab-avatar-wrap';
    const fabImg = document.createElement('img');
    fabImg.src = AVATARS.wave;
    fabImg.alt = 'น้องคอนเนค';
    fabImg.className = 'mst-wc-fab-avatar';
    const fabDot = document.createElement('span');
    fabDot.className = 'mst-wc-fab-dot';
    fabAvatarWrap.append(fabImg, fabDot);
    fabAvatarBtn.appendChild(fabAvatarWrap);

    fab.append(textWrap, fabAvatarBtn);

    // ขยับปุ่มหลบแถบปุ่ม "เพิ่มลงตะกร้า" บนมือถือในหน้าดูรายละเอียดสินค้าร้านค้า
    const shopDetailView = document.getElementById('view-detail');
    if (shopDetailView) {
      const syncShopFabOffset = () => {
        const isDetailVisible = !shopDetailView.classList.contains('hidden');
        fab.classList.toggle('has-shop-detail-bar', isDetailVisible);
      };
      syncShopFabOffset();
      new MutationObserver(syncShopFabOffset).observe(shopDetailView, {
        attributes: true,
        attributeFilter: ['class']
      });
    }

    // 2. Backdrop + Drawer
    const backdrop = document.createElement('div');
    backdrop.className = 'mst-wc-backdrop';

    const drawer = document.createElement('aside');
    drawer.className = 'mst-wc-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'แชทกับน้องคอนเนค AI');

    // Header
    const head = document.createElement('div');
    head.className = 'mst-wc-head';

    const headLeft = document.createElement('div');
    headLeft.style.cssText = 'display:flex;align-items:center;gap:10px;min-width:0;';
    const headImg = document.createElement('img');
    headImg.src = AVATARS.wave;
    headImg.alt = 'น้องคอนเนค';
    headImg.className = 'mst-wc-fab-avatar';
    const headInfo = document.createElement('div');
    headInfo.style.cssText = 'min-width:0;line-height:1.25;';
    const headTitle = document.createElement('div');
    headTitle.style.cssText = 'font-size:14px;font-weight:800;color:#09090B;display:flex;align-items:center;gap:6px;';
    headTitle.textContent = 'น้องคอนเนค';
    const aiPill = document.createElement('span');
    aiPill.style.cssText = 'font-size:9px;font-weight:800;padding:2px 6px;border-radius:9999px;background:#F5F3FF;color:#4C1D95;border:1px solid #DDD6FE;';
    aiPill.textContent = 'AI';
    headTitle.appendChild(aiPill);
    const headSub = document.createElement('div');
    headSub.style.cssText = 'font-size:11px;color:#71717A;font-weight:500;';
    headSub.textContent = 'ผู้ช่วยสภานักเรียน';
    headInfo.append(headTitle, headSub);
    headLeft.append(headImg, headInfo);

    const headRight = document.createElement('div');
    headRight.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';

    const lineLink = document.createElement('a');
    lineLink.href = 'https://lin.ee/XqGRR9C';
    lineLink.target = '_blank';
    lineLink.rel = 'noopener noreferrer';
    lineLink.title = 'คุยต่อบน LINE OA';
    lineLink.className = 'mst-wc-icon-btn';
    lineLink.style.color = '#06C755';
    lineLink.innerHTML = '<i class="fa-brands fa-line"></i>';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.title = 'เริ่มแชทใหม่';
    resetBtn.className = 'mst-wc-icon-btn';
    resetBtn.innerHTML = '<i class="fa-solid fa-rotate-right"></i>';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.title = 'ปิดหน้าต่างแชท';
    closeBtn.className = 'mst-wc-icon-btn';
    closeBtn.innerHTML = '<i class="fa-solid fa-xmark"></i>';

    const toggleCompactBtn = document.createElement('button');
    toggleCompactBtn.type = 'button';
    toggleCompactBtn.className = 'mst-wc-icon-btn';
    const syncCompactToggleUI = () => {
      toggleCompactBtn.title = isManuallyCompact
        ? 'แสดงข้อความบนปุ่มลอย'
        : 'ซ่อนข้อความเหลือแค่รูปน้องคอนเนค';
      toggleCompactBtn.innerHTML = isManuallyCompact
        ? '<i class="fa-solid fa-expand"></i>'
        : '<i class="fa-solid fa-compress"></i>';
    };
    syncCompactToggleUI();

    headRight.append(toggleCompactBtn, lineLink, resetBtn, closeBtn);
    head.append(headLeft, headRight);

    // Messages List
    const msgBox = document.createElement('div');
    msgBox.className = 'mst-wc-messages';

    // Quick Chips
    const chipBar = document.createElement('div');
    chipBar.className = 'mst-wc-chips';
    ctx.chips.forEach((q) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'mst-wc-chip';
      chip.textContent = q;
      chip.addEventListener('click', () => sendQuestion(q));
      chipBar.appendChild(chip);
    });

    // Input Form
    const form = document.createElement('form');
    form.className = 'mst-wc-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 300;
    input.placeholder = 'พิมพ์ถามน้องคอนเนคได้เลยครับ...';
    input.autocomplete = 'off';
    input.className = 'mst-wc-input';

    const sendBtn = document.createElement('button');
    sendBtn.type = 'submit';
    sendBtn.className = 'mst-wc-send';
    sendBtn.setAttribute('aria-label', 'ส่งข้อความ');
    sendBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i>';

    form.append(input, sendBtn);
    drawer.append(head, msgBox, chipBar, form);
    document.body.append(fab, backdrop, drawer);

    function scrollToBottom() {
      requestAnimationFrame(() => {
        msgBox.scrollTop = msgBox.scrollHeight;
      });
    }

    function renderMessageItem(item) {
      const row = document.createElement('div');
      row.className = 'mst-wc-row ' + (item.role === 'user' ? 'is-user' : 'is-bot');

      if (item.role !== 'user') {
        const av = document.createElement('img');
        av.src = AVATARS[item.pose] || AVATARS.wave;
        av.alt = 'น้องคอนเนค';
        av.className = 'mst-wc-bot-avatar';
        row.appendChild(av);
      }

      const bubble = document.createElement('div');
      bubble.className = 'mst-wc-bubble';

      if (item.role !== 'user' && item.cardTitle) {
        const tag = document.createElement('div');
        tag.className = 'mst-wc-card-tag';
        tag.textContent = item.cardTitle;
        bubble.appendChild(tag);
      }

      const lines = String(item.text || '').split('\n').map((s) => s.trim()).filter(Boolean);
      lines.forEach((line) => {
        if (/^[-•]\s+/.test(line)) {
          const bRow = document.createElement('div');
          bRow.className = 'mst-wc-bullet';
          const dot = document.createElement('span');
          dot.className = 'mst-wc-bullet-dot';
          const txt = document.createElement('span');
          txt.textContent = line.replace(/^[-•]\s+/, '');
          bRow.append(dot, txt);
          bubble.appendChild(bRow);
        } else {
          const p = document.createElement('p');
          p.className = 'mst-wc-line';
          p.textContent = line;
          bubble.appendChild(p);
        }
      });

      if (Array.isArray(item.buttons) && item.buttons.length > 0) {
        const actBox = document.createElement('div');
        actBox.className = 'mst-wc-actions';
        item.buttons.forEach((b, idx) => {
          if (!isSafeHttpsUrl(b?.url)) return;
          const a = document.createElement('a');
          a.href = b.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.className = 'mst-wc-action-btn ' + (idx === 0 ? 'is-primary' : 'is-secondary');
          a.textContent = String(b.label || 'เปิดบริการ');
          actBox.appendChild(a);
        });
        if (actBox.childElementCount > 0) bubble.appendChild(actBox);
      }

      row.appendChild(bubble);
      msgBox.appendChild(row);
    }

    function renderAllMessages() {
      msgBox.textContent = '';
      if (history.length === 0) {
        renderMessageItem({
          role: 'bot',
          pose: 'wave',
          cardTitle: 'น้องคอนเนคพร้อมช่วยครับ',
          text: 'สวัสดีครับ ถามข้อมูลตารางเรียน กิจกรรม ร้านค้า ห้องพยาบาล หรือวิธีใช้งานระบบสภานักเรียนได้ทันทีโดยไม่ต้องแอด LINE เลยครับ'
        });
      } else {
        history.forEach(renderMessageItem);
      }
      scrollToBottom();
    }

    function openDrawer() {
      backdrop.classList.add('is-open');
      drawer.classList.add('is-open');
      renderAllMessages();
      setTimeout(() => input.focus(), 220);
    }

    function closeDrawer() {
      backdrop.classList.remove('is-open');
      drawer.classList.remove('is-open');
    }

    async function sendQuestion(rawText) {
      const text = String(rawText || '').trim();
      if (!text || isBusy) return;

      isBusy = true;
      sendBtn.disabled = true;
      input.value = '';

      const userMsg = { role: 'user', text };
      history.push(userMsg);
      saveHistory(history);
      renderAllMessages();

      // แสดงแอนิเมชันน้องคอนเนคกำลังค้นหา
      const typingRow = document.createElement('div');
      typingRow.className = 'mst-wc-row is-bot';
      const tAv = document.createElement('img');
      tAv.src = AVATARS.search;
      tAv.alt = 'น้องคอนเนคกำลังค้นหา';
      tAv.className = 'mst-wc-bot-avatar';
      const tBubble = document.createElement('div');
      tBubble.className = 'mst-wc-bubble';
      tBubble.innerHTML = '<div class="mst-wc-typing"><span></span><span></span><span></span></div>';
      typingRow.append(tAv, tBubble);
      msgBox.appendChild(typingRow);
      scrollToBottom();

      try {
        const res = await fetch(API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, page: ctx.label })
        });
        const data = await res.json();
        typingRow.remove();

        const botMsg = {
          role: 'bot',
          pose: data.pose || (res.ok ? 'search' : 'sorry'),
          cardTitle: data.cardTitle || 'น้องคอนเนค AI',
          text: data.reply || 'ขออภัยครับ น้องคอนเนคไม่สามารถตอบได้ในขณะนี้ ลองถามใหม่อีกครั้งนะครับ',
          buttons: Array.isArray(data.buttons) ? data.buttons : []
        };
        history.push(botMsg);
        saveHistory(history);
        renderMessageItem(botMsg);
      } catch {
        typingRow.remove();
        const errMsg = {
          role: 'bot',
          pose: 'sorry',
          cardTitle: 'การเชื่อมต่อขัดข้อง',
          text: 'เชื่อมต่อระบบไม่สำเร็จชั่วคราว กรุณาลองใหม่อีกครั้ง หรือทักคุยใน LINE OA ได้เลยครับ',
          buttons: [{ label: 'เปิด LINE OA สภานักเรียน', url: 'https://lin.ee/XqGRR9C' }]
        };
        history.push(errMsg);
        saveHistory(history);
        renderMessageItem(errMsg);
      } finally {
        isBusy = false;
        sendBtn.disabled = false;
        scrollToBottom();
      }
    }

    function setManualCompact(nextCompact) {
      isManuallyCompact = Boolean(nextCompact);
      try {
        if (isManuallyCompact) localStorage.setItem(FAB_COMPACT_KEY, '1');
        else localStorage.removeItem(FAB_COMPACT_KEY);
      } catch (_) {}
      fab.classList.toggle('is-compact', isManuallyCompact || window.scrollY > 120);
      syncCompactToggleUI();
    }

    collapseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setManualCompact(true);
    });
    toggleCompactBtn.addEventListener('click', () => {
      setManualCompact(!isManuallyCompact);
    });
    fabLabelBtn.addEventListener('click', openDrawer);
    fabAvatarBtn.addEventListener('click', openDrawer);

    window.addEventListener('scroll', () => {
      if (isManuallyCompact) return;
      if (window.scrollY > 120) fab.classList.add('is-compact');
      else if (window.scrollY < 60) fab.classList.remove('is-compact');
    }, { passive: true });
    backdrop.addEventListener('click', closeDrawer);
    closeBtn.addEventListener('click', closeDrawer);
    resetBtn.addEventListener('click', () => {
      history = [];
      saveHistory(history);
      renderAllMessages();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drawer.classList.contains('is-open')) closeDrawer();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sendQuestion(input.value);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountWidget);
  } else {
    mountWidget();
  }
})();