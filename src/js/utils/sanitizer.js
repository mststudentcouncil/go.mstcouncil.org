/**
 * @file sanitizer.js
 * @description ป้องกันช่องโหว่ DOM-based XSS 100% ด้วยการหลีกเลี่ยง innerHTML
 * และจัดเตรียมฟังก์ชันสร้าง DOM Elements อย่างปลอดภัย
 */

const HTML_ESCAPE_MAP = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
  '/': '&#x2F;'
});

/**
 * แปลงอักขระพิเศษให้เป็น HTML Entities
 * @param {unknown} rawValue
 * @returns {string}
 */
export function escapeHTML(rawValue) {
  if (rawValue === null || rawValue === undefined) return '';
  return String(rawValue).replace(/[&<>"'/]/g, (char) => HTML_ESCAPE_MAP[char]);
}

/**
 * กำหนดข้อความลงใน Element อย่างปลอดภัยด้วย textContent
 * @param {HTMLElement|null} element
 * @param {unknown} text
 */
export function safeSetText(element, text) {
  if (!(element instanceof HTMLElement)) return;
  element.textContent = text === null || text === undefined ? '' : String(text);
}

/**
 * สร้าง DOM Element พร้อมกำหนด Class, Text และ Dataset โดยไม่ใช้ innerHTML
 * @param {string} tagName
 * @param {Object} options
 * @param {string[]} [options.classes]
 * @param {string} [options.text]
 * @param {Object<string, string>} [options.dataset]
 * @param {Object<string, string>} [options.attributes]
 * @returns {HTMLElement}
 */
export function createSafeElement(tagName, { classes = [], text = '', dataset = {}, attributes = {} } = {}) {
  const cleanTag = String(tagName || '').trim().toLowerCase();
  if (['script', 'object', 'embed', 'applet', 'base', 'meta', 'iframe'].includes(cleanTag)) {
    throw new Error(`Security Violation: Tag "${tagName}" is prohibited.`);
  }
  const el = document.createElement(cleanTag);
  if (classes.length > 0) {
    el.classList.add(...classes.filter(Boolean));
  }
  if (text !== '') {
    el.textContent = String(text);
  }
  Object.entries(dataset).forEach(([key, val]) => {
    if (val !== undefined && val !== null) {
      el.dataset[key] = String(val);
    }
  });
  const URL_ATTRS = new Set(['href', 'src', 'srcset', 'data', 'action', 'formaction', 'poster', 'xlink:href']);
  const BLOCKED_ATTRS = new Set(['srcdoc', 'style']);

  Object.entries(attributes).forEach(([rawAttr, val]) => {
    const attr = String(rawAttr).trim().toLowerCase();
    // บล็อก inline event handlers และ srcdoc
    if (/^on/i.test(attr) || BLOCKED_ATTRS.has(attr)) {
      throw new Error(`Security Violation: Attribute "${rawAttr}" is prohibited.`);
    }
    if (URL_ATTRS.has(attr)) {
      // ลบอักขระควบคุม (tab, newline, null byte) ก่อนตรวจ scheme
      const cleaned = String(val ?? '').replace(/[\u0000-\u001F\u007F\s]+/g, '').trim();
      const isRelative = cleaned.startsWith('/') && !cleaned.startsWith('//')
        || cleaned.startsWith('./')
        || cleaned.startsWith('../')
        || cleaned.startsWith('#')
        || cleaned === '';
      const isAllowedScheme = /^(https?:|mailto:|tel:)/i.test(cleaned);
      const isSafeRasterDataImg = attr === 'src' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(cleaned);

      if (!isRelative && !isAllowedScheme && !isSafeRasterDataImg) {
        throw new Error(`Security Violation: Unsafe URL scheme in "${rawAttr}".`);
      }
    }
    el.setAttribute(attr, String(val));
  });
  return el;
}

/**
 * ล้าง Child Nodes ทั้งหมดของ Element อย่างปลอดภัย
 * @param {HTMLElement|null} container
 */
export function clearElement(container) {
  if (!(container instanceof HTMLElement)) return;
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
}

/**
 * ตัดคำนำหน้าชื่อภาษาไทยออกสำหรับการแสดงผลบน UI (ไม่กระทบข้อมูลต้นฉบับสำหรับเอกสารพิมพ์)
 * @param {unknown} rawName
 * @returns {string}
 */
export function stripThaiPrefix(rawName) {
  return String(rawName ?? '')
    .trim()
    .replace(
      /^(ว่าที่\s*ร้อยตรี(?:หญิง)?|ว่าที่\s*ร\.?ต\.?(?:\s*หญิง)?|ศ\.?\s*ดร\.|รศ\.?\s*ดร\.|ผศ\.?\s*ดร\.|ดร\.|ผศ\.|รศ\.|ศ\.|นางสาว|น\.ส\.|เด็กชาย|เด็กหญิง|ด\.ช\.|ด\.ญ\.|นาย|นาง)\s*/u,
      ''
    )
    .trim();
}