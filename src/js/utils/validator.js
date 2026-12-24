/**
 * @file validator.js
 * @description ตรวจสอบความถูกต้องของข้อมูลฝั่ง Client ก่อนส่งไปยัง API
 */

export const Validator = Object.freeze({
  /**
   * ตรวจสอบรหัสนักเรียน (ตัวเลข 5-10 หลัก)
   * @param {string} studentId
   * @returns {boolean}
   */
  isValidStudentId(studentId) {
    return /^\d{5,10}$/.test(String(studentId).trim());
  },

  /**
   * ตรวจสอบคะแนนสัมภาษณ์ว่าอยู่ในช่วงที่กำหนดและเป็นตัวเลขจริง
   * @param {number|string} score
   * @param {number} min
   * @param {number} max
   * @returns {boolean}
   */
  isValidScore(score, min = 0, max = 100) {
    const num = Number(score);
    return Number.isFinite(num) && num >= min && num <= max;
  },

  /**
   * ตรวจสอบสตริงไม่ให้ว่างและไม่เกินความยาวสูงสุด
   * @param {string} text
   * @param {number} maxLength
   * @returns {boolean}
   */
  isValidText(text, maxLength = 500) {
    if (typeof text !== 'string') return false;
    const trimmed = text.trim();
    return trimmed.length > 0 && trimmed.length <= maxLength;
  }
});