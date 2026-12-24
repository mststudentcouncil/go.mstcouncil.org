/**
 * @file global-footer.ui.js
 * @description Single Source of Truth สำหรับ Footer กลางของทุกระบบสภานักเรียน (MSTSC)
 * แก้ไขที่ไฟล์นี้จุดเดียว อัปเดตเหมือนกันทุกหน้าเว็บโดยอัตโนมัติ (ผ่าน Strict CSP 100%)
 */

import { escapeHTML } from '../utils/sanitizer.js';

// =========================================================================
// ตั้งค่าเนื้อหา Footer กลาง (แก้ไขตรงนี้จุดเดียว เปลี่ยนทุกระบบ)
// =========================================================================
export const FOOTER_CONFIG = Object.freeze({
  orgNameTh: 'คณะกรรมการสภานักเรียนโรงเรียนเมืองสุราษฎร์ธานี',
  orgNameEn: 'Student Council of Muangsuratthani School',
  brandShort: 'MST Student Council',
  links: Object.freeze([
    {
      labelTh: 'นโยบายความเป็นส่วนตัว',
      labelEn: 'Privacy Policy',
      href: 'https://mstcouncil.org/legal/?tab=privacy',
      icon: 'fa-solid fa-user-shield',
      external: true
    },
    {
      labelTh: 'ข้อกำหนดการใช้งาน',
      labelEn: 'Terms of Service',
      href: 'https://mstcouncil.org/legal/?tab=terms',
      icon: 'fa-solid fa-file-contract',
      external: true
    }
  ])
});

/**
 * สร้าง HTML ภายในของ Footer กลาง (รองรับทั้งโหมดปกติและโหมดกระชับสำหรับ LINE Super App)
 * @param {{ lang?: 'th'|'en', compact?: boolean }} [options]
 */
export function buildGlobalFooterHtml({ lang = 'th', compact = false } = {}) {
  const isEn = lang === 'en';
  const year = new Date().getFullYear();
  const orgName = isEn ? FOOTER_CONFIG.orgNameEn : FOOTER_CONFIG.orgNameTh;

  const linksHtml = FOOTER_CONFIG.links
    .map((item) => {
      const label = isEn ? item.labelEn : item.labelTh;
      const targetAttr = item.external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return `
        <a href="${escapeHTML(item.href)}"${targetAttr}
           class="inline-flex items-center gap-1.5 text-slate-500 hover:text-[#4C1D95] transition-colors font-semibold">
          <i class="${escapeHTML(item.icon)} text-[10px] text-[#4C1D95]/75"></i>
          <span>${escapeHTML(label)}</span>
        </a>
      `;
    })
    .join('<span class="text-slate-300 select-none">•</span>');

  if (compact) {
    return `
      <div class="pt-3 mt-3 border-t border-purple-100/80 text-center space-y-2">
        <div class="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 text-[10.5px]">
          ${linksHtml}
        </div>
        <p class="text-[10px] font-semibold text-slate-400">
          © ${year} ${escapeHTML(FOOTER_CONFIG.brandShort)}. All rights reserved.
        </p>
      </div>
    `;
  }

  return `
    <div class="max-w-5xl mx-auto px-4 py-6 border-t border-purple-100/80 text-center space-y-2.5">
      <div class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[11px] sm:text-xs">
        ${linksHtml}
      </div>
      <div class="space-y-0.5">
        <p class="text-[11px] font-bold text-slate-500">${escapeHTML(orgName)}</p>
        <p class="text-[10.5px] font-medium text-slate-400">
          © ${year} ${escapeHTML(FOOTER_CONFIG.brandShort)}. All rights reserved.
        </p>
      </div>
    </div>
  `;
}

/**
 * ฉีดหรือแทนที่ <footer> ของหน้าเว็บให้เป็นรูปแบบเดียวกันทั้งหมดโดยอัตโนมัติ
 */
export function initGlobalFooter() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (document.getElementById('mstsc-unified-footer')) return;

  // ข้ามหน้าจอแอปแบบ Full-screen Fixed Viewport (LINE Super App และห้องแชทแอดมิน)
  if (
    document.getElementById('mainScrollContainer') ||
    document.getElementById('chatWorkspace')
  ) {
    return;
  }

  const existingFooter = document.querySelector('footer');

  if (existingFooter && existingFooter.dataset.skipGlobalFooter === 'true') {
    return;
  }

  if (existingFooter && existingFooter.dataset.keepCustomFooter === 'true') {
    const subSlot = document.createElement('div');
    subSlot.id = 'mstsc-unified-footer';
    subSlot.innerHTML = buildGlobalFooterHtml({ compact: true });
    existingFooter.appendChild(subSlot);
    return;
  }

  if (existingFooter) {
    existingFooter.id = 'mstsc-unified-footer';
    existingFooter.className = 'w-full mt-auto no-print';
    existingFooter.innerHTML = buildGlobalFooterHtml({ compact: false });
    return;
  }

  const footer = document.createElement('footer');
  footer.id = 'mstsc-unified-footer';
  const hasMobileBottomNav = Boolean(
    document.getElementById('mobileBottomNav') ||
      document.getElementById('bottomNavBar')
  );
  footer.className = hasMobileBottomNav
    ? 'w-full mt-6 pb-20 sm:pb-4 no-print'
    : 'w-full mt-6 pb-2 no-print';
  footer.innerHTML = buildGlobalFooterHtml({ compact: false });

  // กรณีหน้าแอดมินที่ใช้ body เป็น flex-row (มี Sidebar ด้านซ้าย)
  const bodyStyle = window.getComputedStyle(document.body);
  const isFlexRowBody =
    bodyStyle.display.includes('flex') && bodyStyle.flexDirection === 'row';

  if (isFlexRowBody) {
    const mainEl = document.querySelector('main');
    if (mainEl) {
      // วางไว้ในกล่องที่เลื่อนได้ (overflow-y-auto) เพื่อไม่ให้ Footer ตรึงค้างและตัดขอบการ์ดด้านบน
      const scrollArea = mainEl.querySelector(':scope > .overflow-y-auto, :scope > .overflow-auto');
      const targetContainer = scrollArea || mainEl;
      footer.className = 'w-full mt-8 pb-2 no-print';
      targetContainer.appendChild(footer);
      return;
    }
  }

  document.body.appendChild(footer);
}