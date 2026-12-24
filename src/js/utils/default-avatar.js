/**
 * @file src/js/utils/default-avatar.js
 * @description เลือกรูปโปรไฟล์เริ่มต้น (3D Default Avatars) ตามเพศและสถานะของผู้ใช้งาน
 */

const STAFF_LEVEL_RE = /(ครู|บุคลากร|อาจารย์|STAFF|TEACHER|GUIDANCE|ADMIN)/i;
const ALUMNI_LEVEL_RE = /(ศิษย์เก่า|บุคคลทั่วไป|ผู้ปกครอง|อื่นๆ|ALUMNI|^END\s*\d+|^SC\s*\d+)/i;

export function inferAvatarGender(user = {}) {
  const raw = `${user?.prefix || ''} ${user?.fullName || user?.name || ''}`.trim();
  if (/^(นาย|เด็กชาย|ด\.ช\.|ว่าที่\s*ร\.ต\.ชาย)/u.test(raw)) return 'm';
  if (/^(นางสาว|น\.ส\.|นาง|เด็กหญิง|ด\.ญ\.|ว่าที่\s*ร\.ต\.หญิง)/u.test(raw)) return 'f';
  if (user?.gender === 'ชาย' || user?.gender === 'male') return 'm';
  if (user?.gender === 'หญิง' || user?.gender === 'female') return 'f';
  return 'n';
}

export function resolveDefaultAvatar(user = {}, basePath = '/avatars') {
  const level = String(user?.level || '').trim();
  const role = String(user?.role || '').trim();
  const g = inferAvatarGender(user);

  if (g === 'n') return `${basePath}/neutral.webp`;

  if (STAFF_LEVEL_RE.test(level) || /^(TEACHER|STAFF)$/i.test(role)) {
    return `${basePath}/staff-${g}.webp`;
  }
  if (ALUMNI_LEVEL_RE.test(level) || /^(ALUMNI|SC_Alumni)$/i.test(role)) {
    return `${basePath}/alumni-${g}.webp`;
  }
  return `${basePath}/student-${g}.webp`;
}