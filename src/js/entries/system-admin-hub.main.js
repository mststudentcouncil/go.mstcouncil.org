/**
 * @file system-admin-hub.main.js
 * @description Entry Point สำหรับศูนย์รวมระบบทั้งหมดของสภานักเรียน (/system/index.html)
 * ดีไซน์ Editorial Minimal Glam แยกหมวดแอดมิน/สาธารณะชัดเจน รองรับปักหมุด คัดลอกลิงก์ และค้นหาด่วน (กด /)
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { resolveDefaultAvatar } from '../utils/default-avatar.js';
import { printSecurityConsoleWarning, initWebViewGuard } from '../utils/ui-helpers.js';

const BASE_GROUPS = Object.freeze([
  {
    id: 'core',
    name: 'งานบริหารหลักและระบบประจำวัน',
    shortName: 'งานบริหารหลัก',
    desc: 'ระบบหลังบ้านที่คณะกรรมการสภานักเรียนใช้งานเป็นประจำ',
    icon: 'fa-solid fa-shield-halved',
    apps: [
      {
        title: 'จัดการเว็บหลัก & ปฏิทินการศึกษา (CMS)',
        subtitle: 'admin.mstcouncil.org/portal',
        desc: 'ข่าวประชาสัมพันธ์ ปฏิทินการศึกษา ทำเนียบ โครงการ PDCA และ MOU',
        keywords: 'ข่าว ประกาศ ปฏิทิน ทำเนียบ โครงการ โปสเตอร์ cms portal',
        url: '/portal',
        icon: 'fa-solid fa-newspaper',
        isAdminTool: true,
        role: 'Super Admin',
        external: false
      },
      {
        title: 'แชท LINE OA & น้องคอนเนค AI',
        subtitle: 'admin.mstcouncil.org/line',
        desc: 'ตอบแชทนักเรียนเรียลไทม์ สลับโหมด AI/สภาฯ และตั้งค่าความรู้บอท',
        keywords: 'แชท ไลน์ บอท ai น้องคอนเนค ตอบข้อความ line oa',
        url: '/line',
        icon: 'fa-brands fa-line',
        isAdminTool: true,
        role: 'กรรมการสภาฯ',
        external: false
      },
      {
        title: 'ย่อลิงก์และสร้าง QR Code',
        subtitle: 'admin.mstcouncil.org/links',
        desc: 'สร้างลิงก์สั้น go.mstcouncil.org และคิวอาร์โค้ดโลโก้สภาฯ',
        keywords: 'ลิงก์ ย่อลิงก์ qr code คิวอาร์โค้ด go shortener',
        url: '/links',
        icon: 'fa-solid fa-qrcode',
        isAdminTool: true,
        role: 'กรรมการสภาฯ',
        external: false
      },
      {
        title: 'ฐานข้อมูลบุคคลกลาง (Core Directory)',
        subtitle: 'admin.mstcouncil.org/students',
        desc: 'ซิงค์นักเรียน ม.1–ม.6 ทะเบียนครู และศิษย์เก่าที่ผูก LINE ในจุดเดียว',
        keywords: 'นักเรียน ครู บุคลากร ศิษย์เก่า รายชื่อ excel ฐานข้อมูล students',
        url: '/students',
        icon: 'fa-solid fa-database',
        isAdminTool: true,
        role: 'Super Admin',
        external: false
      },
      {
        title: 'ศูนย์รับเรื่องร้องเรียน (Public Hearing)',
        subtitle: 'connect.mstcouncil.org (?view=feedback)',
        desc: 'ตรวจสอบและตอบกลับเรื่องร้องเรียนหรือข้อเสนอแนะจากนักเรียน',
        keywords: 'ร้องเรียน เสนอแนะ แจ้งปัญหา feedback hearing',
        url: 'https://liff.line.me/2008923798-xBa4D5Dv?view=feedback',
        icon: 'fa-solid fa-bullhorn',
        isAdminTool: true,
        role: 'SC Admin / ทั่วไป',
        external: true
      },
      {
        title: 'คู่มือและผังขั้นตอนการใช้งาน (Handbook)',
        subtitle: 'admin.mstcouncil.org/guide',
        desc: 'ผังเชื่อมโยงทุกระบบ ขั้นตอนส่งมอบงานประจำปี และผู้ช่วยตอบคำถาม',
        keywords: 'คู่มือ ผังระบบ ส่งมอบงาน ส่งไม้ต่อ guide handbook manual',
        url: '/guide',
        icon: 'fa-solid fa-book-bookmark',
        isAdminTool: true,
        role: 'กรรมการ / แอดมิน',
        external: false
      }
    ]
  },
  {
    id: 'ops',
    name: 'ระบบหลังบ้านฝ่ายงานและกิจกรรม',
    shortName: 'หลังบ้านฝ่ายงาน',
    desc: 'แผงควบคุมเฉพาะแอดมินและคณะกรรมการแต่ละฝ่าย (ไม่มีหน้านักเรียนปน)',
    icon: 'fa-solid fa-sliders',
    apps: [
      {
        title: 'จัดการการลงคะแนน (e-Voting Admin)',
        subtitle: 'admin.mstcouncil.org/vote',
        desc: 'สร้างรายการเลือกตั้ง เปิด-ปิดหีบ ตรวจสิทธิ์ และออกรายงานผล',
        keywords: 'โหวต เลือกตั้ง ลงคะแนน หีบ คะแนน vote election',
        url: '/vote',
        icon: 'fa-solid fa-check-to-slot',
        isAdminTool: true,
        role: 'Super Admin',
        external: false
      },
      {
        title: 'จัดการรับสมัครสภาฯ (Admission Admin)',
        subtitle: 'admin.mstcouncil.org/admission',
        desc: 'ตรวจใบสมัคร ม.4 จัดตารางสัมภาษณ์ สร้าง PDF และประกาศผล',
        keywords: 'รับสมัคร สมัครสภา ม.4 admission pdf',
        url: '/admission',
        icon: 'fa-solid fa-user-plus',
        isAdminTool: true,
        role: 'Super Admin',
        external: false
      },
      {
        title: 'บันทึกคะแนนสอบสัมภาษณ์ (Scoring)',
        subtitle: 'admin.mstcouncil.org/scoring',
        desc: 'ให้คะแนนสัมภาษณ์ 7 ด้าน และตรวจคิวผู้สมัครสำหรับกรรมการตัดสิน',
        keywords: 'สัมภาษณ์ คะแนน กรรมการ คิว scoring interview',
        url: '/scoring',
        icon: 'fa-solid fa-clipboard-check',
        isAdminTool: true,
        role: 'กรรมการสัมภาษณ์',
        external: false
      },
      {
        title: 'จัดการรายงานตัว (SC REGIS Admin)',
        subtitle: 'admin.mstcouncil.org/regis',
        desc: 'ทะเบียนประวัติกรรมการสภานักเรียน แก้ไขตาราง และส่งออก Excel/A4',
        keywords: 'รายงานตัว ทะเบียน ประวัติ regis register',
        url: '/regis',
        icon: 'fa-solid fa-address-book',
        isAdminTool: true,
        role: 'Super Admin',
        external: false
      },
      {
        title: 'จัดการร้านค้าสภานักเรียน (Shop Admin)',
        subtitle: 'admin.mstcouncil.org/shop',
        desc: 'จัดการสินค้า แบนเนอร์ สต็อก ออเดอร์ และโหมดสแกนบัตร Kiosk จ่ายของ',
        keywords: 'ร้านค้า สินค้า เสื้อ ออเดอร์ สต็อก แบนเนอร์ สแกนบัตร shop store kiosk',
        url: '/shop',
        icon: 'fa-solid fa-store',
        isAdminTool: true,
        role: 'Super Admin',
        external: false
      },
      {
        title: 'จัดการกิจกรรมและชมรม (Activity Admin)',
        subtitle: 'admin.mstcouncil.org/activity',
        desc: 'สร้างกิจกรรม/ชมรม/ทีม ตรวจใบสมัคร สแกน Kiosk เช็กชื่อ และส่งออก Excel/A4',
        keywords: 'กิจกรรม ชมรม ประกวด ทีม เช็กชื่อ kiosk e-ticket activity club',
        url: '/activity',
        icon: 'fa-solid fa-calendar-check',
        isAdminTool: true,
        role: 'RBAC 3 ระดับ',
        external: false
      },
      {
        title: 'จัดการแผนผังและห้องเรียน (Map Admin)',
        subtitle: 'admin.mstcouncil.org/map',
        desc: 'ปักหมุดอาคาร จัดผังรายชั้น นำเข้าห้องจาก Excel และประกาศห้องสอบ',
        keywords: 'แผนผัง แผนที่ ห้องเรียน ห้องสอบ อาคาร ปักหมุด map room exam',
        url: '/map',
        icon: 'fa-solid fa-map-location-dot',
        isAdminTool: true,
        role: 'RBAC 2 ระดับ',
        external: false
      },
      {
        title: 'แผงควบคุมเสียงตามสาย (Radio Admin)',
        subtitle: 'admin.mstcouncil.org/radio',
        desc: 'จัดการคิวเพลงประจำวัน เปิดเพลง ตั้งเวลาเปิดรับ และกรองคำไม่สุภาพ',
        keywords: 'เพลง เสียงตามสาย ดีเจ วิทยุ radio pr',
        url: '/radio',
        icon: 'fa-solid fa-tower-broadcast',
        isAdminTool: true,
        role: 'ฝ่ายประชาสัมพันธ์',
        external: false
      },
      {
        title: 'บริหารคลังพอร์ตโฟลิโอ (Guidance Admin)',
        subtitle: 'admin.mstcouncil.org/portfolio',
        desc: 'ตรวจสอบและอนุมัติผลงาน Portfolio รุ่นพี่ร่วมกับครูงานแนะแนว',
        keywords: 'พอร์ต พอร์ตโฟลิโอ แนะแนว อนุมัติ tcas portfolio',
        url: '/portfolio',
        icon: 'fa-solid fa-book-open-reader',
        isAdminTool: true,
        role: 'แนะแนว / สภาฯ',
        external: false
      }
    ]
  },
  {
    id: 'public',
    name: 'หน้าเว็บสำหรับนักเรียนและสาธารณะ',
    shortName: 'หน้านักเรียน & สาธารณะ',
    desc: 'ลิงก์หน้าบ้านสำหรับเปิดดูหรือคัดลอกส่งประชาสัมพันธ์ให้นักเรียน',
    icon: 'fa-solid fa-globe',
    apps: [
      {
        title: 'เว็บไซต์หลักสภานักเรียน',
        subtitle: 'mstcouncil.org',
        desc: 'หน้าประชาสัมพันธ์หลัก ข่าว ปฏิทินการศึกษา โครงการ และทำเนียบสภาฯ',
        keywords: 'หน้าแรก เว็บหลัก สภา portal home',
        url: 'https://mstcouncil.org/',
        icon: 'fa-solid fa-house',
        isAdminTool: false,
        role: 'สาธารณะ',
        external: true
      },
      {
        title: 'ร้านค้าสภานักเรียน (MSTSC Shop)',
        subtitle: 'shop.mstcouncil.org',
        desc: 'สั่งจองสินค้าที่ระลึก เสื้อสภาฯ และตรวจสอบสถานะคำสั่งซื้อออนไลน์',
        keywords: 'ร้านค้า เสื้อ ซื้อของ จองสินค้า shop merch',
        url: 'https://shop.mstcouncil.org/',
        icon: 'fa-solid fa-bag-shopping',
        isAdminTool: false,
        role: 'สาธารณะ',
        external: true
      },
      {
        title: 'ศูนย์รับสมัครกิจกรรมและชมรม (Activity Hub)',
        subtitle: 'activity.mstcouncil.org',
        desc: 'สมัครชมรม การประกวด แข่งขันแบบทีม และออกบัตร E-Ticket ออนไลน์',
        keywords: 'กิจกรรม ชมรม ประกวด สมัคร ทีม ticket activity club',
        url: 'https://activity.mstcouncil.org/',
        icon: 'fa-solid fa-calendar-check',
        isAdminTool: false,
        role: 'สาธารณะ',
        external: true
      },
      {
        title: 'ค้นหาห้องเรียนและแผนผังโรงเรียน (Map)',
        subtitle: 'map.mstcouncil.org',
        desc: 'แผนผังโรงเรียน ค้นหาเลขห้อง ผังรายชั้น และเช็กห้องเรียน/ห้องสอบ',
        keywords: 'แผนผัง ห้องเรียน ห้องสอบ อาคาร นำทาง map room finder',
        url: 'https://map.mstcouncil.org/',
        icon: 'fa-solid fa-map-location-dot',
        isAdminTool: false,
        role: 'สาธารณะ',
        external: true
      },
      {
        title: 'ผลคะแนนเลือกตั้งสด (Live Results)',
        subtitle: 'vote.mstcouncil.org/results',
        desc: 'จอรายงานผลคะแนนเลือกตั้งแบบเรียลไทม์สำหรับฉายขึ้นจอ',
        keywords: 'ผลโหวต ผลคะแนน สด เลือกตั้ง live results',
        url: 'https://vote.mstcouncil.org/results',
        icon: 'fa-solid fa-chart-column',
        isAdminTool: false,
        role: 'สาธารณะ',
        external: true
      },
      {
        title: 'หน้าเข้าสู่ระบบเลือกตั้ง (e-Voting)',
        subtitle: 'vote.mstcouncil.org',
        desc: 'หน้าล็อกอินเข้าคูหาลงคะแนนด้วย @mst.ac.th หรือ LINE',
        keywords: 'โหวต เลือกตั้ง ลงคะแนน ล็อกอิน vote login',
        url: 'https://vote.mstcouncil.org/',
        icon: 'fa-solid fa-right-to-bracket',
        isAdminTool: false,
        role: 'นักเรียน & ครู',
        external: true
      },
      {
        title: 'คูหาลงคะแนน (e-Voting Ballot)',
        subtitle: 'vote.mstcouncil.org/student',
        desc: 'หน้าคูหาเลือกหมายเลขผู้สมัครและรับใบเสร็จยืนยันการใช้สิทธิ์',
        keywords: 'คูหา บัตรลงคะแนน ใบเสร็จ vote ballot student',
        url: 'https://vote.mstcouncil.org/student',
        icon: 'fa-solid fa-check-double',
        isAdminTool: false,
        role: 'ผู้มีสิทธิ์เลือกตั้ง',
        external: true
      },
      {
        title: 'หน้ารับสมัครสภานักเรียน ม.4',
        subtitle: 'admission.mstcouncil.org',
        desc: 'ยื่นใบสมัครประธาน/กรรมการสภาฯ และติดตามสถานะคิวสัมภาษณ์',
        keywords: 'สมัครสภา ม.4 รับสมัคร admission',
        url: 'https://admission.mstcouncil.org/',
        icon: 'fa-solid fa-file-pen',
        isAdminTool: false,
        role: 'นักเรียน ม.4',
        external: true
      },
      {
        title: 'หน้ารายงานตัวกรรมการสภาฯ',
        subtitle: 'regis.mstcouncil.org',
        desc: 'กรอกประวัติรายงานตัวคณะกรรมการสภานักเรียนที่ผ่านคัดเลือก',
        keywords: 'รายงานตัว กรรมการ ประวัติ regis',
        url: 'https://regis.mstcouncil.org/',
        icon: 'fa-solid fa-file-signature',
        isAdminTool: false,
        role: 'กรรมการสภาฯ',
        external: true
      },
      {
        title: 'คลังเกียรติบัตรดิจิทัล (MSTSC Vault)',
        subtitle: 'vault.mstcouncil.org',
        desc: 'จัดเก็บไฟล์เกียรติบัตรผลงานและสร้างการ์ด IG Story',
        keywords: 'เกียรติบัตร ผลงาน ig story vault certificate',
        url: 'https://vault.mstcouncil.org/',
        icon: 'fa-solid fa-award',
        isAdminTool: false,
        role: 'กรรมการสภาฯ',
        external: true
      },
      {
        title: 'นโยบาย PDPA และข้อกำหนดการใช้งาน',
        subtitle: 'mstcouncil.org/legal',
        desc: 'เอกสารคุ้มครองข้อมูลส่วนบุคคลและเงื่อนไขการใช้งานทุกระบบ',
        keywords: 'pdpa กฎหมาย นโยบาย ความเป็นส่วนตัว ข้อกำหนด legal privacy terms',
        url: 'https://mstcouncil.org/legal/',
        icon: 'fa-solid fa-scale-balanced',
        isAdminTool: false,
        role: 'สาธารณะ',
        external: true
      }
    ]
  },
  {
    id: 'liff',
    name: 'บริการบน LINE Super App (MSTSC CONNECT)',
    shortName: 'LINE Super App',
    desc: 'ทางลัดเปิดแต่ละบริการภายใน LINE LIFF ของสภานักเรียน',
    icon: 'fa-solid fa-mobile-screen-button',
    apps: [
      {
        title: 'หน้าหลัก MSTSC CONNECT',
        subtitle: 'connect.mstcouncil.org',
        desc: 'ศูนย์รวมบริการดิจิทัลนักเรียนและบุคลากรทั้งหมดบน LINE',
        keywords: 'connect liff super app หน้าหลัก บริการ',
        url: 'https://liff.line.me/2008923798-xBa4D5Dv',
        icon: 'fa-solid fa-layer-group',
        isAdminTool: false,
        role: 'LINE LIFF',
        external: true
      },
      {
        title: 'ยืนยันตัวตน & บัตรประจำตัวดิจิทัล',
        subtitle: 'connect.mstcouncil.org (?view=connect)',
        desc: 'ผูกบัญชีด้วย OTP @mst.ac.th และแสดงบัตรนักเรียนดิจิทัล',
        keywords: 'บัตร บัตรนักเรียน ยืนยันตัวตน ผูกบัญชี otp id card',
        url: 'https://liff.line.me/2008923798-xBa4D5Dv?view=connect',
        icon: 'fa-solid fa-id-card',
        isAdminTool: false,
        role: 'นักเรียน / ครู / ศิษย์เก่า',
        external: true
      },
      {
        title: 'ตารางเรียน & ตารางสอนอัจฉริยะ',
        subtitle: 'connect.mstcouncil.org (?view=timetable)',
        desc: 'ค้นหาตารางเรียน ม.1–ม.6 ตารางสอนครู และจดโน้ตการบ้าน',
        keywords: 'ตารางเรียน ตารางสอน คาบเรียน วิชา timetable schedule',
        url: 'https://liff.line.me/2008923798-xBa4D5Dv?view=timetable',
        icon: 'fa-solid fa-calendar-days',
        isAdminTool: false,
        role: 'นักเรียน & ครู',
        external: true
      },
      {
        title: 'ขอเพลงเสียงตามสาย (Smart Radio)',
        subtitle: 'connect.mstcouncil.org (?view=radio)',
        desc: 'ค้นหาเพลง ส่งคำขอเพลงเสียงตามสาย และโหวตคิวเพลงตอนเช้า',
        keywords: 'ขอเพลง เพลง เสียงตามสาย โหวตเพลง radio music',
        url: 'https://liff.line.me/2008923798-xBa4D5Dv?view=radio',
        icon: 'fa-solid fa-music',
        isAdminTool: false,
        role: 'นักเรียน ม.1–ม.6',
        external: true
      },
      {
        title: 'คลังพอร์ตโฟลิโอรุ่นพี่ (Portfolio Hub)',
        subtitle: 'connect.mstcouncil.org (?view=portfolio)',
        desc: 'ดูตัวอย่างแฟ้มสะสมผลงาน TCAS และเทคนิคสัมภาษณ์จากรุ่นพี่',
        keywords: 'พอร์ต รุ่นพี่ tcas มหาลัย portfolio',
        url: 'https://liff.line.me/2008923798-xBa4D5Dv?view=portfolio',
        icon: 'fa-solid fa-graduation-cap',
        isAdminTool: false,
        role: 'สมาชิก Connect',
        external: true
      },
      {
        title: 'วิเคราะห์ผลการเรียน & จำลอง GPAX',
        subtitle: 'connect.mstcouncil.org (?view=grades)',
        desc: 'นำเข้าเกรดจาก SGS / ปพ.1-ปพ.6 ดูกราฟรายกลุ่มสาระ และจำลองเป้า TCAS',
        keywords: 'เกรด ผลการเรียน gpax gpa sgs ปพ.1 ปพ.6 grades',
        url: 'https://liff.line.me/2008923798-xBa4D5Dv?view=grades',
        icon: 'fa-solid fa-chart-line',
        isAdminTool: false,
        role: 'นักเรียน (ในเครื่อง 100%)',
        external: true
      }
    ]
  }
]);

const ALL_APPS_FLAT = Object.freeze(
  BASE_GROUPS.flatMap((grp) =>
    grp.apps.map((app) => ({ ...app, groupId: grp.id, groupName: grp.shortName }))
  )
);

const PORTAL_GROUPS = Object.freeze([
  {
    id: 'all',
    name: 'ระบบทั้งหมด (แยกตามหมวดงาน)',
    shortName: 'ทุกระบบทั้งหมด',
    desc: 'แบ่งหมวดหมู่ชัดเจนระหว่างระบบหลังบ้านและหน้าสำหรับนักเรียน',
    icon: 'fa-solid fa-table-cells-large',
    apps: ALL_APPS_FLAT
  },
  ...BASE_GROUPS
]);

const VIEW_PREF_KEY = 'mstsc_admin_hub_view';
const PINNED_PREF_KEY = 'mstsc_admin_hub_pinned_urls';

let activeGroupId = 'core';
let viewMode = localStorage.getItem(VIEW_PREF_KEY) === 'list' ? 'list' : 'grid';
let searchKeyword = '';
let pinnedUrls = loadPinnedUrls();

function loadPinnedUrls() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PINNED_PREF_KEY) || '[]');
    if (Array.isArray(parsed)) {
      return parsed.filter((u) => typeof u === 'string' && ALL_APPS_FLAT.some((a) => a.url === u));
    }
  } catch {
    // Ignore corrupt localStorage
  }
  return [];
}

function savePinnedUrls() {
  try {
    localStorage.setItem(PINNED_PREF_KEY, JSON.stringify(pinnedUrls));
  } catch {
    // Ignore storage quota error
  }
}

function togglePinUrl(url) {
  if (pinnedUrls.includes(url)) {
    pinnedUrls = pinnedUrls.filter((u) => u !== url);
  } else {
    pinnedUrls = [url, ...pinnedUrls].slice(0, 6);
  }
  savePinnedUrls();
  renderActiveApps();
}

function updateThaiClocks() {
  const now = new Date();
  const timeStr =
    now.toLocaleTimeString('th-TH', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }) + ' น.';

  const weekday = now.toLocaleDateString('th-TH', {
    timeZone: 'Asia/Bangkok',
    weekday: 'long'
  });
  const day = now.toLocaleDateString('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: 'numeric'
  });
  const monthShort = now.toLocaleDateString('th-TH', {
    timeZone: 'Asia/Bangkok',
    month: 'short'
  });
  const yearBE =
    Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Bangkok',
        year: 'numeric'
      }).format(now)
    ) + 543;

  const dateStr = `${weekday} ${day} ${monthShort} ${yearBE}`;

  safeSetText(document.getElementById('sidebarClockTime'), timeStr);
  safeSetText(document.getElementById('sidebarClockDate'), dateStr);
  safeSetText(document.getElementById('topBarDateTime'), `${timeStr}  ·  ${dateStr}`);
  safeSetText(document.getElementById('hubYear'), String(now.getFullYear()));
}

function toggleMobileSidebar(open) {
  const sidebar = document.getElementById('hubSidebar');
  const backdrop = document.getElementById('hubSidebarBackdrop');
  if (!sidebar || !backdrop) return;
  if (open) {
    sidebar.classList.remove('-translate-x-full');
    backdrop.classList.remove('hidden');
  } else {
    sidebar.classList.add('-translate-x-full');
    backdrop.classList.add('hidden');
  }
}

function renderSidebarNav() {
  const nav = document.getElementById('hubGroupNav');
  if (!nav) return;

  nav.innerHTML = PORTAL_GROUPS.map((grp) => {
    const isActive = !searchKeyword && grp.id === activeGroupId;
    const btnCls = isActive
      ? 'bg-white text-zinc-950 shadow-sm'
      : 'text-zinc-300 hover:bg-white/10 hover:text-white';
    const badgeCls = isActive
      ? 'bg-mstPurple text-white'
      : 'bg-white/10 text-zinc-300';

    return `
      <button type="button" data-hub-group="${escapeHTML(grp.id)}" class="w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 transition cursor-pointer ${btnCls}">
        <span class="flex items-center gap-2.5 min-w-0">
          <i class="${escapeHTML(grp.icon)} w-4 text-center shrink-0 ${isActive ? 'text-mstPurple' : 'text-zinc-400'}"></i>
          <span class="truncate">${escapeHTML(grp.shortName)}</span>
        </span>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums shrink-0 ${badgeCls}">${grp.apps.length}</span>
      </button>
    `;
  }).join('');
}

function renderGroupDots() {
  const dotsEl = document.getElementById('hubGroupDots');
  if (!dotsEl) return;

  dotsEl.innerHTML = PORTAL_GROUPS.map((grp) => {
    const isActive = !searchKeyword && grp.id === activeGroupId;
    return `
      <button type="button" data-hub-dot="${escapeHTML(grp.id)}" aria-label="${escapeHTML(grp.name)}" class="h-1.5 rounded-full transition-all cursor-pointer ${
        isActive ? 'w-6 bg-zinc-900' : 'w-1.5 bg-zinc-300 hover:bg-zinc-500'
      }"></button>
    `;
  }).join('');
}

function renderViewToggleButtons() {
  const gridBtn = document.getElementById('btnViewGrid');
  const listBtn = document.getElementById('btnViewList');
  if (!gridBtn || !listBtn) return;

  const activeCls = ['bg-zinc-900', 'text-white', 'shadow-xs'];
  const inactiveCls = ['text-zinc-500', 'hover:text-zinc-900'];

  if (viewMode === 'grid') {
    gridBtn.classList.add(...activeCls);
    gridBtn.classList.remove(...inactiveCls);
    listBtn.classList.remove(...activeCls);
    listBtn.classList.add(...inactiveCls);
  } else {
    listBtn.classList.add(...activeCls);
    listBtn.classList.remove(...inactiveCls);
    gridBtn.classList.remove(...activeCls);
    gridBtn.classList.add(...inactiveCls);
  }
}

function buildAppCardHtml(app) {
  const targetAttr = app.external ? ' target="_blank" rel="noopener noreferrer"' : '';
  const safeUrl = escapeHTML(app.url);
  const safeTitle = escapeHTML(app.title);
  const safeSub = escapeHTML(app.subtitle);
  const safeDesc = escapeHTML(app.desc);
  const safeRole = escapeHTML(app.role);
  const safeIcon = escapeHTML(app.icon);
  const isPinned = pinnedUrls.includes(app.url);

  // คุมสีแค่ 2 โทนชัดเจน: ดำ-ทอง/ม่วง = หลังบ้านแอดมิน | เทาคลีน = หน้าสำหรับนักเรียน/สาธารณะ
  const iconTone = app.isAdminTool
    ? 'bg-purple-50 text-mstPurple border-purple-200/70 group-hover:bg-mstPurple group-hover:text-white group-hover:border-mstPurple'
    : 'bg-zinc-100 text-zinc-700 border-zinc-200/80 group-hover:bg-mstPurple group-hover:text-white group-hover:border-mstPurple';

  const roleTone = app.isAdminTool
    ? 'bg-purple-50 text-mstPurple border-purple-100'
    : 'bg-zinc-100 text-zinc-600 border-zinc-200/70';

  const pinBtnCls = isPinned
    ? 'text-amber-500 bg-amber-50 border-amber-200/80'
    : 'text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 border-transparent';

  if (viewMode === 'list') {
    return `
      <a href="${safeUrl}"${targetAttr} class="group bg-white rounded-2xl border border-zinc-200/80 px-4 py-3.5 hover:border-zinc-400/80 hover:shadow-[0_6px_20px_rgba(0,0,0,0.04)] transition-all duration-200 flex items-center justify-between gap-3">
        <div class="flex items-center gap-3.5 min-w-0 flex-1">
          <div class="w-10 h-10 rounded-xl border flex items-center justify-center text-sm shrink-0 transition-colors ${iconTone}">
            <i class="${safeIcon}"></i>
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-sm font-bold text-zinc-900 group-hover:text-mstPurple transition truncate">${safeTitle}</h3>
              <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${roleTone}">${safeRole}</span>
            </div>
            <p class="text-xs text-zinc-500 mt-0.5 line-clamp-1">${safeDesc}</p>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" data-pin-url="${safeUrl}" title="${isPinned ? 'เลิกปักหมุด' : 'ปักหมุดไว้ด้านบน'}" class="w-8 h-8 rounded-full border flex items-center justify-center text-xs transition cursor-pointer ${pinBtnCls}">
            <i class="fa-solid fa-thumbtack"></i>
          </button>
          <button type="button" data-copy-url="${safeUrl}" title="คัดลอกลิงก์" class="w-8 h-8 rounded-full text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 flex items-center justify-center text-xs transition cursor-pointer">
            <i class="fa-regular fa-copy"></i>
          </button>
          <span class="w-8 h-8 rounded-full bg-zinc-50 text-zinc-400 group-hover:bg-zinc-900 group-hover:text-white flex items-center justify-center text-[11px] transition">
            <i class="fa-solid ${app.external ? 'fa-arrow-up-right-from-square' : 'fa-arrow-right'}"></i>
          </span>
        </div>
      </a>
    `;
  }

  return `
    <a href="${safeUrl}"${targetAttr} class="group bg-white rounded-[22px] border border-zinc-200/80 p-4 sm:p-5 hover:border-zinc-400/80 hover:shadow-[0_10px_28px_rgba(0,0,0,0.05)] hover:-translate-y-0.5 transition-all duration-200 flex flex-col justify-between gap-4 text-left">
      <div class="space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div class="w-10 h-10 rounded-xl border flex items-center justify-center text-sm shrink-0 transition-colors ${iconTone}">
            <i class="${safeIcon}"></i>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-pin-url="${safeUrl}" title="${isPinned ? 'เลิกปักหมุด' : 'ปักหมุดไว้ด้านบน'}" class="w-7 h-7 rounded-full border flex items-center justify-center text-[11px] transition cursor-pointer ${pinBtnCls}">
              <i class="fa-solid fa-thumbtack"></i>
            </button>
            <button type="button" data-copy-url="${safeUrl}" title="คัดลอกลิงก์" class="w-7 h-7 rounded-full text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 flex items-center justify-center text-[11px] transition cursor-pointer">
              <i class="fa-regular fa-copy"></i>
            </button>
          </div>
        </div>

        <div>
          <h3 class="text-[14px] font-bold text-zinc-900 group-hover:text-mstPurple transition leading-snug">${safeTitle}</h3>
          <p class="text-xs text-zinc-500 mt-1 leading-relaxed line-clamp-2">${safeDesc}</p>
        </div>
      </div>

      <div class="pt-3 border-t border-zinc-100 flex items-center justify-between gap-2">
        <span class="text-[10px] font-semibold px-2.5 py-0.5 rounded-full border truncate ${roleTone}">${safeRole}</span>
        <span class="inline-flex items-center gap-1 text-[11px] font-mono text-zinc-400 group-hover:text-zinc-900 transition truncate max-w-[55%]">
          <span class="truncate">${safeSub.replace(/^https?:\/\//, '')}</span>
          <i class="fa-solid ${app.external ? 'fa-arrow-up-right-from-square' : 'fa-arrow-right'} text-[9px] shrink-0"></i>
        </span>
      </div>
    </a>
  `;
}

function buildSectionBlockHtml({ title, subtitle, icon, badgeText, apps, isPinnedSection = false }) {
  const gridCls =
    viewMode === 'list'
      ? 'grid grid-cols-1 gap-2.5'
      : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5';

  const headerAccent = isPinnedSection
    ? 'bg-purple-50 text-mstPurple border-purple-200/70'
    : 'bg-zinc-100 text-zinc-700 border-zinc-200/70';

  return `
    <div class="space-y-3.5">
      <div class="flex items-center justify-between gap-3 pb-2 border-b border-zinc-100">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-7 h-7 rounded-lg border flex items-center justify-center text-xs shrink-0 ${headerAccent}">
            <i class="${escapeHTML(icon)}"></i>
          </span>
          <div class="min-w-0">
            <h3 class="text-sm font-bold text-zinc-900 truncate">${escapeHTML(title)}</h3>
            ${subtitle ? `<p class="text-[11px] text-zinc-400 truncate">${escapeHTML(subtitle)}</p>` : ''}
          </div>
        </div>
        <span class="text-[11px] font-semibold text-zinc-400 tabular-nums shrink-0">${escapeHTML(badgeText)}</span>
      </div>
      <div class="${gridCls}">
        ${apps.map(buildAppCardHtml).join('')}
      </div>
    </div>
  `;
}

function renderActiveApps() {
  const container = document.getElementById('hubAppsContainer');
  const titleEl = document.getElementById('activeGroupTitle');
  const countEl = document.getElementById('activeGroupCount');
  const iconBox = document.getElementById('activeGroupIconBox');
  if (!container) return;

  // ใช้พื้นที่แนวตั้งแยกหมวดชัดเจน ไม่เทการ์ดรวมเป็นก้อนเดียว
  container.className = 'space-y-8';

  // 1. โหมดค้นหา
  if (searchKeyword) {
    const kw = searchKeyword.toLowerCase();
    const matched = ALL_APPS_FLAT.filter((app) => {
      const hay = `${app.title} ${app.subtitle} ${app.desc} ${app.keywords || ''} ${app.role} ${app.groupName}`.toLowerCase();
      return hay.includes(kw);
    });

    safeSetText(titleEl, `ผลการค้นหา "${searchKeyword}"`);
    safeSetText(countEl, `พบ ${matched.length} จากทั้งหมด ${ALL_APPS_FLAT.length} ระบบ`);
    if (iconBox) iconBox.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i>';

    if (matched.length === 0) {
      container.innerHTML = `
        <div class="py-12 text-center space-y-3">
          <div class="w-12 h-12 rounded-2xl bg-zinc-100 text-zinc-400 flex items-center justify-center mx-auto text-lg">
            <i class="fa-solid fa-magnifying-glass"></i>
          </div>
          <div>
            <p class="text-sm font-bold text-zinc-700">ไม่พบระบบที่ตรงกับ "${escapeHTML(searchKeyword)}"</p>
            <p class="text-xs text-zinc-400 mt-0.5">ลองค้นหาด้วยคำสั้น ๆ เช่น ข่าว, โหวต, เพลง, ตาราง, รับสมัคร หรือ QR</p>
          </div>
          <button type="button" id="btnResetHubSearch" class="px-4 py-2 rounded-full bg-zinc-900 text-white text-xs font-semibold hover:bg-mstPurple transition cursor-pointer">
            ล้างคำค้นหา
          </button>
        </div>
      `;
      return;
    }

    const gridCls =
      viewMode === 'list'
        ? 'grid grid-cols-1 gap-2.5'
        : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5';
    container.innerHTML = `<div class="${gridCls}">${matched.map(buildAppCardHtml).join('')}</div>`;
    return;
  }

  // 2. โหมดดูทุกระบบ (แบ่งกลุ่มชัดเจน + แถบปักหมุดด้านบนสุด)
  if (activeGroupId === 'all') {
    safeSetText(titleEl, 'ระบบทั้งหมด (แยกตามหมวดงาน)');
    safeSetText(countEl, `${ALL_APPS_FLAT.length} ระบบ · ปักหมุดที่ใช้บ่อยได้ด้วยไอคอนหมุด`);
    if (iconBox) iconBox.innerHTML = '<i class="fa-solid fa-table-cells-large"></i>';

    const sectionsHtml = [];
    const pinnedApps = pinnedUrls
      .map((u) => ALL_APPS_FLAT.find((a) => a.url === u))
      .filter(Boolean);

    if (pinnedApps.length > 0) {
      sectionsHtml.push(
        buildSectionBlockHtml({
          title: 'ปักหมุดใช้งานด่วน',
          subtitle: 'ระบบที่คุณเลือกปักหมุดไว้ (บันทึกเฉพาะในเครื่องนี้)',
          icon: 'fa-solid fa-thumbtack',
          badgeText: `${pinnedApps.length} ระบบ`,
          apps: pinnedApps,
          isPinnedSection: true
        })
      );
    }

    BASE_GROUPS.forEach((grp) => {
      sectionsHtml.push(
        buildSectionBlockHtml({
          title: grp.name,
          subtitle: grp.desc,
          icon: grp.icon,
          badgeText: `${grp.apps.length} ระบบ`,
          apps: grp.apps
        })
      );
    });

    container.innerHTML = sectionsHtml.join('');
    return;
  }

  // 3. โหมดเลือกดูเฉพาะหมวด
  const grp = BASE_GROUPS.find((g) => g.id === activeGroupId) || BASE_GROUPS[0];
  safeSetText(titleEl, grp.name);
  safeSetText(countEl, `${grp.apps.length} ระบบ · ${grp.desc}`);
  if (iconBox) iconBox.innerHTML = `<i class="${escapeHTML(grp.icon)}"></i>`;

  const gridCls =
    viewMode === 'list'
      ? 'grid grid-cols-1 gap-2.5'
      : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5';
  container.innerHTML = `<div class="${gridCls}">${grp.apps.map(buildAppCardHtml).join('')}</div>`;
}

function selectGroup(groupId, syncUrl = true) {
  const exists = PORTAL_GROUPS.some((g) => g.id === groupId);
  activeGroupId = exists ? groupId : 'all';
  searchKeyword = '';
  const searchInput = document.getElementById('hubSearchInput');
  if (searchInput) searchInput.value = '';

  if (syncUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set('group', activeGroupId);
    window.history.replaceState(null, '', url.toString());
  }

  renderSidebarNav();
  renderGroupDots();
  renderActiveApps();
  toggleMobileSidebar(false);
}

async function copyAppLink(btnEl, rawUrl) {
  const fullUrl = new URL(rawUrl, window.location.origin).href;
  try {
    await navigator.clipboard.writeText(fullUrl);
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = fullUrl;
    tmp.style.position = 'fixed';
    tmp.style.opacity = '0';
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand('copy');
    tmp.remove();
  }

  const origHtml = btnEl.innerHTML;
  btnEl.innerHTML = '<i class="fa-solid fa-check text-emerald-600"></i>';
  btnEl.title = 'คัดลอกลิงก์แล้ว';
  setTimeout(() => {
    btnEl.innerHTML = origHtml;
    btnEl.title = 'คัดลอกลิงก์';
  }, 1400);
}

// ==========================================================================
// Admin Hub Authentication & Unified Admin SSO
// ==========================================================================
function setHubLoginLoading(isLoading, text = 'กำลังตรวจสอบสิทธิ์ผู้ดูแลระบบ...') {
  const loadingEl = document.getElementById('hubLoginLoading');
  const loadingTextEl = document.getElementById('hubLoginLoadingText');
  const btnWrap = document.getElementById('google-login-wrapper');
  if (loadingTextEl) safeSetText(loadingTextEl, text);
  loadingEl?.classList.toggle('hidden', !isLoading);
  btnWrap?.classList.toggle('hidden', isLoading);
}

function showHubLoginError(msg = '') {
  const errEl = document.getElementById('hubLoginError');
  if (!errEl) return;
  if (msg) {
    safeSetText(errEl, msg);
    errEl.classList.remove('hidden');
  } else {
    safeSetText(errEl, '');
    errEl.classList.add('hidden');
  }
}

function showHubLoginGate(errorMessage = '') {
  document.getElementById('hubAppWorkspace')?.classList.add('hidden');
  document.getElementById('hubLoginOverlay')?.classList.remove('hidden');
  setHubLoginLoading(false);
  showHubLoginError(errorMessage);
  mountHubGoogleButton();
}

function unlockHubWorkspace(user, roleLabel) {
  const photoEl = document.getElementById('hubUserPhoto');
  if (photoEl) {
    const fallbackAvatar = resolveDefaultAvatar({
      prefix: user?.prefix,
      fullName: user?.name,
      level: roleLabel
    });
    const officialPic = String(user?.officialPhotoUrl || '').trim();
    photoEl.onerror = () => {
      photoEl.onerror = null;
      photoEl.src = fallbackAvatar;
    };
    photoEl.src = officialPic || fallbackAvatar;
  }
  safeSetText(document.getElementById('hubUserName'), user?.name || 'Admin');
  safeSetText(document.getElementById('hubUserEmail'), user?.email || '-');
  safeSetText(document.getElementById('hubUserRole'), roleLabel || 'Authorized');

  setHubLoginLoading(false);
  showHubLoginError('');
  document.getElementById('hubLoginOverlay')?.classList.add('hidden');
  document.getElementById('hubAppWorkspace')?.classList.remove('hidden');
}

async function verifyHubSession(session) {
  if (!session?.idToken) {
    showHubLoginGate();
    return;
  }

  setHubLoginLoading(true, 'กำลังยืนยันสิทธิ์ผู้ดูแลระบบ...');
  showHubLoginError('');

  try {
    const { httpStatus, data } = await ApiClient.postGateway(
      ENV_CONFIG.ENDPOINTS.PORTAL,
      { action: 'verifyAdminHub' },
      { idToken: session.idToken }
    );

    if (httpStatus === 200 && data?.status === 'success') {
      unlockHubWorkspace(data.user || session, data.roleLabel || 'Authorized');
      return;
    }

    AdminSSO.clearSession();
    const denyMsg =
      data?.isSessionExpired || httpStatus === 401
        ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง'
        : data?.message || 'บัญชีนี้ไม่มีสิทธิ์เข้าใช้งานศูนย์รวมระบบผู้ดูแล';
    showHubLoginGate(denyMsg);
  } catch {
    setHubLoginLoading(false);
    showHubLoginError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ตรวจสอบสิทธิ์ได้ กรุณาลองใหม่อีกครั้ง');
    mountHubGoogleButton();
  }
}

function mountHubGoogleButton(attempt = 0) {
  const container = document.getElementById('hubGoogleBtn');
  if (!container) return;

  const ok = AdminSSO.renderGoogleButton(container, {
    width: 280,
    onSuccess: (session) => {
      verifyHubSession(session);
    },
    onError: (err) => {
      AdminSSO.clearSession();
      showHubLoginGate(err?.message || 'ไม่สามารถเข้าสู่ระบบด้วย Google ได้');
    }
  });

  if (!ok && attempt < 25) {
    setTimeout(() => mountHubGoogleButton(attempt + 1), 200);
  }
}

function logoutHub() {
  AdminSSO.clearSession();
  toggleMobileSidebar(false);
  showHubLoginGate('');
}

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();

  // รองรับ ?group=all|core|ops|public|liff (และรองรับชื่อเก่า admin/election/regis)
  const rawGroup = new URLSearchParams(window.location.search).get('group') || 'all';
  const legacyMap = { admin: 'core', election: 'ops', regis: 'ops' };
  const mappedGroup = legacyMap[rawGroup] || rawGroup;
  if (PORTAL_GROUPS.some((g) => g.id === mappedGroup)) {
    activeGroupId = mappedGroup;
  }

  const searchInput = document.getElementById('hubSearchInput');
  if (searchInput) {
    searchInput.placeholder = 'ค้นหาระบบ เช่น ข่าว, โหวต, เพลง, QR (กด /)';
  }

  updateThaiClocks();
  setInterval(updateThaiClocks, 15000);

  renderSidebarNav();
  renderGroupDots();
  renderViewToggleButtons();
  renderActiveApps();

  document.getElementById('hubGroupNav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-hub-group]');
    if (btn) selectGroup(btn.dataset.hubGroup, true);
  });

  document.getElementById('hubGroupDots')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-hub-dot]');
    if (btn) selectGroup(btn.dataset.hubDot, true);
  });

  document.getElementById('btnViewGrid')?.addEventListener('click', () => {
    viewMode = 'grid';
    localStorage.setItem(VIEW_PREF_KEY, 'grid');
    renderViewToggleButtons();
    renderActiveApps();
  });

  document.getElementById('btnViewList')?.addEventListener('click', () => {
    viewMode = 'list';
    localStorage.setItem(VIEW_PREF_KEY, 'list');
    renderViewToggleButtons();
    renderActiveApps();
  });

  searchInput?.addEventListener('input', (e) => {
    searchKeyword = String(e.target.value || '').trim();
    renderSidebarNav();
    renderGroupDots();
    renderActiveApps();
  });

  // Event Delegation สำหรับปุ่มปักหมุด, คัดลอกลิงก์ และล้างคำค้นหา
  document.getElementById('hubAppsContainer')?.addEventListener('click', (e) => {
    const pinBtn = e.target.closest('button[data-pin-url]');
    if (pinBtn) {
      e.preventDefault();
      e.stopPropagation();
      togglePinUrl(pinBtn.dataset.pinUrl);
      return;
    }

    const copyBtn = e.target.closest('button[data-copy-url]');
    if (copyBtn) {
      e.preventDefault();
      e.stopPropagation();
      copyAppLink(copyBtn, copyBtn.dataset.copyUrl);
      return;
    }

    if (e.target.closest('#btnResetHubSearch')) {
      searchKeyword = '';
      if (searchInput) searchInput.value = '';
      renderSidebarNav();
      renderGroupDots();
      renderActiveApps();
    }
  });

  // กด / เพื่อโฟกัสช่องค้นหา และ Esc เพื่อล้าง
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
      e.preventDefault();
      searchInput?.focus();
    } else if (e.key === 'Escape' && document.activeElement === searchInput) {
      searchKeyword = '';
      searchInput.value = '';
      searchInput.blur();
      renderSidebarNav();
      renderGroupDots();
      renderActiveApps();
    }
  });

  document.getElementById('btnOpenHubSidebar')?.addEventListener('click', () => toggleMobileSidebar(true));
  document.getElementById('btnCloseHubSidebar')?.addEventListener('click', () => toggleMobileSidebar(false));
  document.getElementById('hubSidebarBackdrop')?.addEventListener('click', () => toggleMobileSidebar(false));
  document.getElementById('btnLogoutHub')?.addEventListener('click', logoutHub);

  // ตรวจสอบ Admin SSO กลางทันทีเมื่อเปิดหน้า (ถ้าล็อกอินค้างไว้แล้วจะข้ามหน้า Login ให้เลย)
  const existingSession = AdminSSO.getSession();
  if (existingSession) {
    verifyHubSession(existingSession);
  } else {
    showHubLoginGate('');
  }
});