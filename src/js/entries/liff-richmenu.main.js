/**
 * @file liff-richmenu.main.js
 * @description Core Controller สำหรับ MSTSC CONNECT Super App
 * ใช้ Static ES Module Imports เพื่อให้ Vite Bundle ทุกโมดูลเข้าด้วยกัน 100% (ไม่เกิด 404 บน Cloudflare Pages)
 */

import { buildGlobalFooterHtml } from '../ui/global-footer.ui.js';
import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { resolveDefaultAvatar } from '../utils/default-avatar.js';
import { printSecurityConsoleWarning } from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

import { mountNativeTimetable } from './liff-native-timetable.js';
import { mountNativeRadio } from './liff-native-radio.js';
import { mountNativePortfolio } from './liff-native-portfolio.js';
import { mountNativeFeedback } from './liff-native-feedback.js';
import { mountNativeAdmission } from './liff-native-admission.js';

import { mountNativeGrades } from './liff-native-grades.js';
import { startBallotDropCeremony, mountThermalReceipt } from '../ui/ceremony-fx.ui.js';


const RICHMENU_LIFF_ID = '2008923798-xBa4D5Dv';

const LANG_KEY = 'mstsc_buddy_lang';
const DEEP_LINK_STORAGE_KEY = 'mstsc_pending_deeplink_v1';
const UNIFIED_CACHE_KEYS = ENV_CONFIG.STORAGE_KEYS.UNIFIED_CACHE_KEYS;
const PORTAL_CACHE_KEY = ENV_CONFIG.STORAGE_KEYS.PORTAL_PUBLIC_CACHE;
const MAIN_LIFF_URL = 'https://liff.line.me/2008923798-xBa4D5Dv';

// แปลงชื่อย่อ/เส้นทางปลายทางให้ตรงกับ View ID ของ Super App
function normalizeDeepLinkView(rawView) {
  const v = String(rawView || '')
    .trim()
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/^\//, '');
  const aliasMap = {
    schedule: 'timetable',
    timetable: 'timetable',
    radio: 'radio',
    music: 'radio',
    portfolio: 'portfolio',
    port: 'portfolio',
    feedback: 'feedback',
    complaint: 'feedback',
    connect: 'connect',
    evoting: 'evoting',
    voting: 'evoting',
    vote: 'evoting',
    admission: 'admission',
    profile: 'profile',
    card: 'profile',
    menu: 'menu',
    pages: 'pages',
    behavior: 'behavior',
    news: 'news-list',
    'news-list': 'news-list',
    projects: 'projects'
  };
  return aliasMap[v] || '';
}

// อ่าน Deep Link จากทั้ง ?view=..., liff.state, #hash และ sessionStorage (กันหายช่วง LIFF OAuth)
function captureDeepLinkFromLocation() {
  try {
    const params = new URLSearchParams(window.location.search);
    let view = params.get('view') || params.get('page') || params.get('tab') || '';
    let mode = params.get('mode') || '';

    // กรณี LINE ส่งค่าผ่าน liff.state เช่น ?liff.state=%3Fview%3Dradio
    const liffState = params.get('liff.state');
    if (liffState) {
      const decoded = decodeURIComponent(liffState);
      const qIdx = decoded.indexOf('?');
      if (qIdx !== -1) {
        const stateParams = new URLSearchParams(decoded.slice(qIdx + 1));
        if (!view) view = stateParams.get('view') || stateParams.get('page') || '';
        if (!mode) mode = stateParams.get('mode') || '';
      } else if (!view && decoded.startsWith('#')) {
        view = decoded.slice(1);
      }
    }

    // Fallback จาก #hash (ข้าม hash ที่เป็น token ของ LINE)
    const rawHash = window.location.hash.replace(/^#/, '').trim();
    if (!view && rawHash && !rawHash.includes('=')) {
      view = rawHash;
    }

    const normalized = normalizeDeepLinkView(view);
    if (normalized) {
      const payload = { view: normalized, mode: mode || '', ts: Date.now() };
      sessionStorage.setItem(DEEP_LINK_STORAGE_KEY, JSON.stringify(payload));
      return payload;
    }

    // ดึงค่าเดิมที่เคยบันทึกไว้ก่อน liff.login() redirect (อายุไม่เกิน 3 นาที)
    const savedRaw = sessionStorage.getItem(DEEP_LINK_STORAGE_KEY);
    if (savedRaw) {
      const parsed = JSON.parse(savedRaw);
      if (parsed?.view && Date.now() - (parsed.ts || 0) < 180000) {
        return parsed;
      }
      sessionStorage.removeItem(DEEP_LINK_STORAGE_KEY);
    }
  } catch {
    // Ignore storage/URL parse error
  }
  return null;
}

function consumePendingDeepLink() {
  const link = captureDeepLinkFromLocation();
  try {
    sessionStorage.removeItem(DEEP_LINK_STORAGE_KEY);
  } catch {
    // Ignore
  }
  return link;
}

let currentLang = localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'th';
let currentView = 'home';
let lastMainTab = 'home';
const viewHistoryStack = ['home'];

let currentUser = null;
let lineAccessToken = '';
let liffProfile = null;
let currentSlideIdx = 0;
let slideTimer = null;
let bannerSwipeMoved = false;
let portalNewsList = [];
let portalProjectsList = [];
let connectOtpTimer = null;
let pendingConnectPreview = null;
let activeConnectMode = 'student';

// =========================================================================
// 1. ชุดภาษา 2 ภาษา (TH / EN Dictionary)
// =========================================================================
const I18N = {
  th: {
    behaviorCardTitle: 'แอปพลิเคชัน ToSchool',
    behaviorCardDesc:
      'ดูบันทึกเวลาสแกนเข้า-ออกโรงเรียน ตรวจสอบคะแนนความประพฤติรายบุคคล และรับการแจ้งเตือนสำหรับนักเรียนและผู้ปกครอง',
    behaviorIosTitle: 'สำหรับ iOS (iPhone / iPad)',
    behaviorIosSub: 'ดาวน์โหลดผ่าน App Store',
    behaviorAndroidTitle: 'สำหรับระบบ Android',
    behaviorAndroidSub: 'ดาวน์โหลดผ่าน Google Play Store',
    tapFlipBack: 'พลิกกลับ',
    cardBackDesc:
      'บัตรดิจิทัลนี้ออกโดยระบบสารสนเทศคณะกรรมการสภานักเรียน โรงเรียนเมืองสุราษฎร์ธานี ใช้สำหรับยืนยันตัวตนเข้าใช้งานระบบดิจิทัลสภานักเรียน',
    cardBackFooter: 'โรงเรียนเมืองสุราษฎร์ธานี',
    expandCardBtn: 'ขยาย',
    infoSheetTitle: 'ข้อมูลส่วนตัว',
    infoLblStdId: 'รหัสนักเรียน',
    infoLblFullName: 'ชื่อ-สกุล',
    infoLblFullNameEn: 'ชื่อ-สกุล (อังกฤษ)',
    infoLblEduLevel: 'ระดับการศึกษา',
    profUpdateOfficial: 'อัปเดตรูปถ่ายบัตร / ชื่อภาษาอังกฤษ',
    incompleteCardBtn: 'อัปเดตบัตร',
    incompleteTitle: 'กรุณาอัปเดตข้อมูลบัตรของคุณ',
    incompleteDescHtml:
      'เพื่อยกระดับบัตรดิจิทัลให้เป็นทางการ กรุณากรอก<b>ชื่อ-สกุลภาษาอังกฤษ</b> และอัปโหลด<b>รูปถ่ายหน้าตรงพื้นหลังสีฟ้า/น้ำเงิน</b> (ตรวจสอบอัตโนมัติ)',
    incompleteGateBtn: 'กรอกชื่ออังกฤษ & อัปโหลดรูปบัตร',
    officialModalTitle: 'ข้อมูลบัตรประจำตัว',
    officialRuleTitle: 'เงื่อนไขรูปถ่ายที่ระบบตรวจสอบ:',
    officialPlaceholderHtml: 'แตะเลือกรูปถ่าย<br>แนวตั้ง (3:4)',
    officialFnameLbl: 'ชื่อ (ภาษาอังกฤษ) *',
    officialLnameLbl: 'นามสกุล (ภาษาอังกฤษ) *',
    officialFnamePh: 'เช่น Yourname',
    officialLnamePh: 'เช่น Surname',
    infoLblPlan: 'แผนการเรียน',
    infoLblRoomType: 'ประเภทห้องเรียน',
    infoLblClass: 'สถานะปัจจุบัน',
    eduJunior: 'มัธยมศึกษาตอนต้น',
    eduSenior: 'มัธยมศึกษาตอนปลาย',
    roomSpecial: 'ห้องเรียนพิเศษ',
    roomGeneral: 'ห้องเรียนทั่วไป',
    modalFlipBtn: 'แตะเพื่อพลิกบัตร',
    modalCloseBtn: 'ปิด',
    profShortSchedule: 'ตารางเรียน',
    profShortScheduleDefault: 'ดูตารางเรียน',
    profShortPortfolio: 'พอร์ตโฟลิโอ',
    profShortPortfolioSub: 'TCAS Portfolio',
    profShortRadio: 'เสียงตามสาย',
    profShortRadioSub: 'ขอเพลงตอนเช้า',
    profShortFeedback: 'รับฟังเสียงนักเรียน',
    profShortFeedbackSub: 'แจ้งเรื่อง/ติดตาม',
    profManageConnect: 'ตรวจสอบสถานะการเชื่อมต่อบัญชี MSTSC Connect',
    profLogout: 'สลับบัญชี / ยกเลิกการเชื่อมต่อบัญชี',
    connectVerifiedTitle: 'ยืนยันตัวตนและเชื่อมต่อบัญชีเรียบร้อยแล้ว',
    connectVerifiedSub: 'เชื่อมต่อระบบ Single Sign-On ด้วยอีเมล @mst.ac.th แล้ว',
    connectLblName: 'ชื่อ - นามสกุล',
    connectLblStdId: 'รหัสประจำตัว',
    connectLblRole: 'ระดับชั้น / สถานะ',
    connectLblPlan: 'แผนการเรียน / สังกัด',
    connectBtnOpenCard: 'เปิดดูบัตรประจำตัวดิจิทัล',
    connectOtpTitle: 'ยืนยันตัวตนด้วยอีเมล @mst.ac.th',
    connectOtpSub: 'กรอกรหัสอีเมลโรงเรียนเพื่อรับรหัส OTP 6 หลัก',
    connectTabStudent: 'นักเรียน',
    connectTabStaff: 'ครู/บุคลากร',
    connectTabAlumni: 'ศิษย์เก่า',
    connectStudentEmailLbl: 'รหัสอีเมลโรงเรียน 7 หลัก (ปี 2 หลัก + รหัส 5 หลัก)',
    connectStudentEmailPh: 'เช่น 7012345',
    connectPdpaText:
      'ยินยอมให้ประมวลผลข้อมูลส่วนบุคคลเพื่อยืนยันตัวตนเข้าใช้งานระบบสภานักเรียน (PDPA)',
    connectReqOtpBtn: 'ขอรับรหัส OTP ทางอีเมล',
    greeting: 'สวัสดี,',
    guestName: 'ยังไม่ได้เชื่อมต่อบัญชี',
    guestSubtitle: 'ยืนยันตัวตนด้วย @mst.ac.th เพื่อใช้งานทุกบริการ',
    linkAccountBtn: 'เชื่อมต่อบัญชี',
    myCardBtn: 'บัตรของฉัน',
    openService: 'เปิดใช้งาน',
    quickMenuTitle: 'เมนูลัด',
    seeAll: 'ดูทั้งหมด',
    projectsTitle: 'โครงการสภานักเรียน',
    projectsSub: 'ติดตามความคืบหน้าการดำเนินงานของสภานักเรียน (PDCA)',
    progressLabel: 'ความคืบหน้า',
    progressFullLabel: 'ความคืบหน้าการดำเนินงาน',
    noProjects: 'ยังไม่มีข้อมูลโครงการในขณะนี้',
    newsTitle: 'ข่าวสาร & ประกาศ',
    newsSub: 'ข่าวประชาสัมพันธ์และประกาศจากคณะกรรมการสภานักเรียน',
    readMore: 'อ่านต่อ',
    noNews: 'ยังไม่มีข่าวประชาสัมพันธ์ในขณะนี้',
    banners: [
      {
        title: 'ระบบตารางเรียน & ตารางสอน',
        desc: 'เช็กคาบเรียน รายชื่อครูผู้สอน และจดโน้ตการบ้านรายวิชาได้ทันที'
      },
      {
        title: 'ขอเพลงเสียงตามสายตอนเช้า',
        desc: 'ส่งเพลงโปรดและโหวตถูกใจเพลงในคิวออกอากาศสดของสภานักเรียน'
      },
      {
        title: 'คลังพอร์ตโฟลิโอรุ่นพี่ ม.ส.ธ.',
        desc: 'ศึกษากลยุทธ์และตัวอย่างแฟ้มสะสมผลงานของรุ่นพี่ที่สอบติดมหาวิทยาลัยชั้นนำ'
      }
    ],
    menuPageTitle: 'บริการทั้งหมด',
    menuPageSubtitle: 'ครบทุกเรื่องในรั้ว ม.ส.ธ. เพื่อชีวิตนักเรียนที่ง่ายขึ้น',
    searchPlaceholder: 'ค้นหา เช่น ตารางเรียน, ขอเพลง, ผลการเรียน',
    topSchedule: 'ตารางเรียน',
    topRadio: 'ขอเพลง',
    topFeedback: 'ร้องเรียน',
    footerHome: 'หน้าหลัก',
    footerMenu: 'บริการทั้งหมด',
    footerProfile: 'โปรไฟล์',
    footerLogin: 'เข้าสู่ระบบ',
    guestTitle: 'เข้าสู่ระบบ',
    guestSub: 'สำหรับนักเรียน ครู และศิษย์เก่า โรงเรียนเมืองสุราษฎร์ธานี',
    guestIntro:
      'เชื่อมต่อบัญชี MSTSC Connect เพื่อรับบัตรประจำตัวดิจิทัล ใช้งานระบบขอเพลง คลังพอร์ตโฟลิโอ และบริการส่วนตัวแบบครบวงจร',
    guestLoginBtn: 'ยืนยันตัวตนด้วย MSTSC Connect',
    guestLoginNote: 'ใช้อีเมลโรงเรียน (@mst.ac.th) ยืนยันรหัส OTP ครั้งเดียว',
    guestWebTitle: 'โครงการและข่าวสารสภานักเรียน',
    guestWebSub: 'คณะกรรมการสภานักเรียน โรงเรียนเมืองสุราษฎร์ธานี',
    guestPagesTitle: 'รวมลิงก์เพจฝ่ายงานโรงเรียน',
    guestPagesSub: 'เพจวิชาการ กิจการนักเรียน แนะแนว และชุมนุม',
    guestHint: 'ยังไม่เข้าสู่ระบบก็ใช้บริการตารางเรียนและดูข่าวสารทั่วไปได้ตามปกติ',
    contactTitle: 'ช่องทางติดต่อคณะกรรมการสภานักเรียน',
    contactHintHtml:
      'หากต้องการพูดคุยสอบถามกับกรรมการสภานักเรียนโดยตรงให้<br>พิมพ์คำว่า <b class="text-mstPurple">"คุยกับสภา"</b> ในช่องแชท LINE OA',
    pagesViewTitle: 'รวมเพจฝ่ายงานโรงเรียน',
    pagesViewSub: 'เพจข่าวสารและกลุ่มบริหารงานอย่างเป็นทางการ โรงเรียนเมืองสุราษฎร์ธานี',
    behaviorViewTitle: 'ระบบคะแนนความประพฤติ',
    behaviorViewSub: 'แอปพลิเคชันตรวจสอบการมาเรียนและคะแนนความประพฤติ (ToSchool)',
    profileTitle: 'ข้อมูลส่วนตัวของคุณ',
    profileSub: 'แตะที่บัตรเพื่อพลิกดูด้านหลังบัตรประจำตัวดิจิทัล',
    tapFlip: 'แตะเพื่อพลิกบัตร',
    roleStudent: 'นักเรียน',
    roleStaff: 'ครู / บุคลากร',
    roleAlumni: 'ศิษย์เก่า',
    roleCouncil: 'สภานักเรียน',
    roleGuest: 'ทั่วไป',
    gateDesc:
      'เชื่อมต่อข้อมูลกับระบบกลาง <b>MSTSC Connect</b> ยืนยันตัวตนด้วยอีเมล <b>@mst.ac.th</b> เพียงครั้งเดียวเพื่อเข้าใช้งานทุกระบบของสภานักเรียน',
    gateConnectBtn: 'ยืนยันตัวตนด้วย MSTSC Connect',
    gateExternalBtn: 'บุคคลทั่วไป / ผู้ปกครอง',
    gateSubtitles: {
      tt_gateScreen: 'ระบบตารางเรียนและตารางสอนอัจฉริยะ',
      rd_gateScreen: 'ระบบขอเพลงเสียงตามสายสภานักเรียน',
      pf_gateScreen: 'คลังพอร์ตโฟลิโอรุ่นพี่ ม.ส.ธ. x งานแนะแนว',
      fb_gateScreen: 'ระบบรับฟังความคิดเห็นและแจ้งเรื่องร้องเรียน',
      ev_gateScreen: 'ระบบลงคะแนนอิเล็กทรอนิกส์สภานักเรียน',
      adm_gateScreen: 'ระบบรับสมัครคณะกรรมการสภานักเรียน'
    },
    cardBackDesc:
      'บัตรดิจิทัลนี้ออกโดยระบบสารสนเทศคณะกรรมการสภานักเรียน เพื่อใช้ยืนยันตัวตนในบริการดิจิทัลของสภานักเรียนเท่านั้น มิใช่บัตรประจำตัวที่ออกโดยโรงเรียนโดยตรง',
    categories: {
      councilServices: 'บริการสภานักเรียน & กิจกรรม',
      academic: 'วิชาการ & ทะเบียนนักเรียน',
      wellbeing: 'สวัสดิการ & ดูแลนักเรียน',
      organizer: 'เมนูสำหรับคณะกรรมการสภานักเรียน',
      directory: 'เพจฝ่ายงาน & ช่องทางติดต่อ'
    }
  },
  en: {
    behaviorCardTitle: 'ToSchool Application',
    behaviorCardDesc:
      'Check school check-in/out records, individual behavior scores, and real-time notifications for students and parents.',
    behaviorIosTitle: 'For iOS (iPhone / iPad)',
    behaviorIosSub: 'Download on the App Store',
    behaviorAndroidTitle: 'For Android',
    behaviorAndroidSub: 'Download on Google Play Store',
    tapFlipBack: 'Flip back',
    cardBackDesc:
      'Issued by the Student Council Information System, Muangsuratthani School, for verified access to Student Council digital services.',
    cardBackFooter: 'Muangsuratthani School',
    expandCardBtn: 'Expand',
    infoSheetTitle: 'Personal Information',
    infoLblStdId: 'Student ID',
    infoLblFullName: 'Full Name',
    infoLblFullNameEn: 'English Name',
    infoLblEduLevel: 'Education Level',
    profUpdateOfficial: 'Update ID Photo / English Name',
    incompleteCardBtn: 'Complete ID',
    incompleteTitle: 'Please Update Your ID Card Info',
    incompleteDescHtml:
      'To activate your official Digital ID, please enter your <b>English Name</b> and upload a <b>front-facing portrait with a blue background</b> (auto-verified).',
    incompleteGateBtn: 'Enter English Name & Upload Photo',
    officialModalTitle: 'Digital ID Information',
    officialRuleTitle: 'Photo Verification Requirements:',
    officialPlaceholderHtml: 'Tap to select<br>portrait (3:4)',
    officialFnameLbl: 'First Name (English) *',
    officialLnameLbl: 'Last Name (English) *',
    officialFnamePh: 'e.g. Yourname',
    officialLnamePh: 'e.g. Surname',
    infoLblPlan: 'Study Program',
    infoLblRoomType: 'Classroom Type',
    infoLblClass: 'Current Status',
    eduJunior: 'Lower Secondary',
    eduSenior: 'Upper Secondary',
    roomSpecial: 'Special Classroom',
    roomGeneral: 'General Classroom',
    modalFlipBtn: 'Tap to flip card',
    modalCloseBtn: 'Close',
    profShortSchedule: 'Schedule',
    profShortScheduleDefault: 'View Schedule',
    profShortPortfolio: 'Portfolio',
    profShortPortfolioSub: 'TCAS Portfolio',
    profShortRadio: 'Smart Radio',
    profShortRadioSub: 'Morning Request',
    profShortFeedback: 'Student Voice',
    profShortFeedbackSub: 'Report / Track',
    profManageConnect: 'Check MSTSC Connect Status',
    profLogout: 'Switch / Unlink Account',
    connectVerifiedTitle: 'Account Verified & Connected',
    connectVerifiedSub: 'Single Sign-On linked with @mst.ac.th email',
    connectLblName: 'Full Name',
    connectLblStdId: 'ID Number',
    connectLblRole: 'Class / Status',
    connectLblPlan: 'Program / Division',
    connectBtnOpenCard: 'View Digital ID Card',
    connectOtpTitle: 'Verify with @mst.ac.th Email',
    connectOtpSub: 'Enter your school email prefix to receive a 6-digit OTP',
    connectTabStudent: 'Student',
    connectTabStaff: 'Teacher/Staff',
    connectTabAlumni: 'Alumni',
    connectStudentEmailLbl: '7-Digit School Email Prefix (2-Digit Year + 5-Digit ID)',
    connectStudentEmailPh: 'e.g. 7012345',
    connectPdpaText:
      'I consent to personal data processing for Student Council identity verification (PDPA).',
    connectReqOtpBtn: 'Send OTP to School Email',
    greeting: 'Hello,',
    guestName: 'Not Linked Yet',
    guestSubtitle: 'Verify with @mst.ac.th to access all services',
    linkAccountBtn: 'Connect ID',
    myCardBtn: 'My ID Card',
    openService: 'Open now',
    quickMenuTitle: 'Quick Menu',
    seeAll: 'View All',
    projectsTitle: 'Student Council Projects',
    projectsSub: 'Track Student Council project progress & operations (PDCA)',
    progressLabel: 'Progress',
    progressFullLabel: 'Operation Progress',
    noProjects: 'No projects available at the moment',
    newsTitle: 'News & Announcements',
    newsSub: 'Official news and announcements from the Student Council',
    readMore: 'Read more',
    noNews: 'No announcements at the moment',
    banners: [
      {
        title: 'Class & Teacher Schedule',
        desc: 'Check daily class periods, teacher timetables, and save subject notes instantly'
      },
      {
        title: 'Morning Smart Radio Request',
        desc: 'Request your favorite songs and vote for tracks in our live broadcast queue'
      },
      {
        title: 'Senior TCAS Portfolio Hub',
        desc: 'Explore verified portfolios and interview tips from MST seniors admitted to top universities'
      }
    ],
    menuPageTitle: 'All Services',
    menuPageSubtitle: 'Everything at MST, for an easier school life',
    searchPlaceholder: 'Search services e.g. Schedule, Radio, Grades...',
    topSchedule: 'Schedule',
    topRadio: 'Smart Radio',
    topFeedback: 'Voice / VOC',
    footerHome: 'Home',
    footerMenu: 'All services',
    footerProfile: 'Profile',
    footerLogin: 'Log in',
    guestTitle: 'Log in',
    guestSub: 'For MST students, teachers, and alumni',
    guestIntro:
      'Connect your MSTSC Connect account to unlock your Digital ID Card, Smart Radio song requests, Senior Portfolio Hub, and personal services.',
    guestLoginBtn: 'Verify with MSTSC Connect',
    guestLoginNote: 'Verify once via your school email (@mst.ac.th) OTP',
    guestWebTitle: 'Student Council Projects & News',
    guestWebSub: 'Student Council of Muangsuratthani School',
    guestPagesTitle: 'Official School Facebook Pages',
    guestPagesSub: 'Academic, Student Affairs, Guidance, and Clubs',
    guestHint: 'You can still use the class schedule and public services without logging in.',
    contactTitle: 'Contact Student Council',
    contactHintHtml:
      'To chat directly with a Student Council member,<br>type <b class="text-mstPurple">"คุยกับสภา"</b> in the LINE OA chat.',
    pagesViewTitle: 'Official School Pages',
    pagesViewSub: 'Official Facebook pages and administrative divisions of Muangsuratthani School',
    behaviorViewTitle: 'Student Behavior Score',
    behaviorViewSub: 'Attendance and behavior point tracking application (ToSchool)',
    profileTitle: 'Your Profile',
    profileSub: 'Tap the card to flip your Digital ID Pass',
    tapFlip: 'Tap to flip',
    roleStudent: 'Student',
    roleStaff: 'Teacher / Staff',
    roleAlumni: 'Alumni',
    roleCouncil: 'Student Council',
    roleGuest: 'Guest',
    gateDesc:
      'Link your account with <b>MSTSC Connect</b> once using your <b>@mst.ac.th</b> school email to access all Student Council digital services.',
    gateConnectBtn: 'Verify with MSTSC Connect',
    gateExternalBtn: 'General Public / Parents (Public Voice)',
    gateSubtitles: {
      tt_gateScreen: 'Smart Class & Teacher Timetable System',
      rd_gateScreen: 'Student Council Smart Radio Broadcast',
      pf_gateScreen: 'MST Senior Portfolio Hub x Guidance Center',
      fb_gateScreen: 'Student Voice & Public Hearing Center',
      ev_gateScreen: 'Student Council Electronic Voting System',
      adm_gateScreen: 'Student Council Admission System'
    },
    cardBackDesc:
      'Issued by the MSTSC Information System for Student Council digital services only. Not an official school-issued ID card.',
    categories: {
      councilServices: 'Student Council & Activities',
      academic: 'Academic & Registration',
      wellbeing: 'Student Welfare & Care',
      organizer: 'Student Council Organizer Menu',
      directory: 'School Pages & Contacts'
    }
  }
};

// =========================================================================
// 2. ข้อมูลเมนูลัด (Quick Menu) และบริการทั้งหมด
// =========================================================================
const QUICK_MENU_ITEMS = [
  {
    key: 'schedule',
    th: 'ตารางเรียน',
    en: 'Schedule',
    icon: 'fa-solid fa-calendar-days',
    bg: '#EDE9FE',
    color: '#4C1D95',
    badge: 'NEW',
    viewTarget: 'timetable'
  },
  {
    key: 'radio',
    th: 'ขอเพลง',
    en: 'Smart Radio',
    icon: 'fa-solid fa-tower-broadcast',
    bg: '#FEF3C7',
    color: '#B45309',
    badge: 'BETA',
    viewTarget: 'radio'
  },
  {
    key: 'portfolio',
    th: 'พอร์ตโฟลิโอ',
    en: 'Portfolio',
    icon: 'fa-solid fa-book-open-reader',
    bg: '#E0F2FE',
    color: '#0284C7',
    badge: 'TCAS',
    viewTarget: 'portfolio'
  },
  {
    key: 'evoting',
    th: 'ลงคะแนน',
    en: 'E-Voting',
    icon: 'fa-solid fa-check-to-slot',
    bg: '#E0E7FF',
    color: '#4338CA',
    badge: 'VOTE',
    viewTarget: 'evoting'
  },
  {
    key: 'feedback',
    th: 'แจ้งเรื่อง',
    en: 'Public Voice',
    icon: 'fa-solid fa-bullhorn',
    bg: '#FCE7F3',
    color: '#DB2777',
    viewTarget: 'feedback'
  },
  {
    key: 'sgs',
    th: 'ผลการเรียน',
    en: 'Grades & GPAX',
    icon: 'fa-solid fa-graduation-cap',
    bg: '#DBEAFE',
    color: '#2563EB',
    viewTarget: 'grades'
  },
  {
    key: 'behavior',
    th: 'ความประพฤติ',
    en: 'Behavior',
    icon: 'fa-solid fa-star',
    bg: '#FFEDD5',
    color: '#EA580C',
    viewTarget: 'behavior'
  },
  {
    key: 'admission',
    th: 'สมัครสภาฯ',
    en: 'SC Admission',
    icon: 'fa-solid fa-user-graduate',
    bg: '#FFEDD5',
    color: '#D97706',
    badge: 'M.4',
    viewTarget: 'admission'
  }
];

const ALL_SERVICES = [
  {
    cat: 'councilServices',
    th: 'ตารางเรียน - ตารางสอน',
    en: 'Class & Teacher Schedule',
    subTh: 'ค้นหาตารางเรียนรายห้อง ตารางสอนครู และจดโน้ตรายวิชา',
    subEn: 'View class schedules, teacher timetables, and subject notes',
    icon: 'fa-solid fa-calendar-days',
    bg: '#EDE9FE',
    color: '#4C1D95',
    badge: 'NEW',
    viewTarget: 'timetable'
  },
  {
    cat: 'councilServices',
    th: 'ขอเพลงเสียงตามสาย',
    en: 'MST Smart Radio Request',
    subTh: 'ส่งเพลงและโหวตเพลงประจำวันช่วงเช้า',
    subEn: 'Request songs and vote for morning broadcasts',
    icon: 'fa-solid fa-tower-broadcast',
    bg: '#FEF3C7',
    color: '#B45309',
    badge: 'BETA',
    viewTarget: 'radio'
  },
  {
    cat: 'councilServices',
    th: 'คลังพอร์ตโฟลิโอรุ่นพี่',
    en: 'Senior Portfolio Hub',
    subTh: 'ตัวอย่างแฟ้มสะสมผลงานรุ่นพี่ที่ติดรอบ Portfolio',
    subEn: 'Browse verified TCAS portfolios from MST seniors',
    icon: 'fa-solid fa-book-open-reader',
    bg: '#E0F2FE',
    color: '#0284C7',
    badge: 'TCAS',
    viewTarget: 'portfolio'
  },
  {
    cat: 'councilServices',
    th: 'แจ้งเรื่องร้องเรียน / เสนอแนะ',
    en: 'Student Voice & Feedback',
    subTh: 'ส่งเรื่องร้องเรียน เสนอแนะ และติดตามสถานะการแก้ไข',
    subEn: 'Submit complaints or ideas and track progress',
    icon: 'fa-solid fa-bullhorn',
    bg: '#FCE7F3',
    color: '#DB2777',
    badge: 'FEEDBACK',
    viewTarget: 'feedback'
  },
  {
    cat: 'councilServices',
    th: 'ระบบลงคะแนนอิเล็กทรอนิกส์',
    en: 'Electronic Voting',
    subTh: 'ระบบลงคะแนนเลือกตั้งออนไลน์สำหรับนักเรียนและบุคลากร',
    subEn: 'Electronic voting booth for MST students and staff',
    icon: 'fa-solid fa-check-to-slot',
    bg: '#E0E7FF',
    color: '#4338CA',
    badge: 'VOTE',
    viewTarget: 'evoting'
  },
  {
    cat: 'councilServices',
    th: 'รับสมัครคณะกรรมการสภานักเรียน',
    en: 'Student Council Admission',
    subTh: 'ยื่นใบสมัครประธาน/กรรมการสภาฯ และติดตามสถานะ 5 ขั้นตอน',
    subEn: 'Apply for Student Council and track your 5-step application status',
    icon: 'fa-solid fa-user-graduate',
    bg: '#FFEDD5',
    color: '#D97706',
    badge: 'M.4',
    viewTarget: 'admission'
  },
  {
    cat: 'councilServices',
    th: 'ยืนยันตัวตนกลาง',
    en: 'MSTSC Connect Identity',
    subTh: 'เชื่อมต่อบัญชีอีเมล @mst.ac.th เพื่อใช้งานทุกระบบของสภานักเรียน',
    subEn: 'Verify @mst.ac.th email for Single Sign-On',
    icon: 'fa-solid fa-id-card',
    bg: '#DCFCE7',
    color: '#15803D',
    badge: 'CONNECT',
    viewTarget: 'connect'
  },
  {
    cat: 'academic',
    th: 'วิเคราะห์ผลการเรียน & GPAX',
    en: 'Grades & GPAX Analytics',
    subTh: 'เปิด SGS พร้อมกราฟพัฒนาการเกรดและจำลองเป้า TCAS',
    subEn: 'Open SGS with GPA trend chart & TCAS simulator',
    icon: 'fa-solid fa-graduation-cap',
    bg: '#DBEAFE',
    color: '#2563EB',
    badge: 'NEW',
    viewTarget: 'grades'
  },
  {
    cat: 'academic',
    th: 'งานทะเบียนและวัดผลโรงเรียน',
    en: 'School Registrar & Evaluation',
    subTh: 'คำร้องเอกสารทางการศึกษาและข้อมูลวิชาการ',
    subEn: 'Academic documents and registrar services',
    icon: 'fa-solid fa-clipboard-list',
    bg: '#EDE9FE',
    color: '#6D28D9',
    externalUrl: 'https://sites.google.com/mst.ac.th/register-mst'
  },
  {
    cat: 'academic',
    th: 'ลงทะเบียนกิจกรรมชุมนุม',
    en: 'Student Club Registration',
    subTh: 'เลือกและตรวจสอบรายชื่อกิจกรรมชุมนุมออนไลน์',
    subEn: 'Enroll in school clubs and activities',
    icon: 'fa-solid fa-users',
    bg: '#FCE7F3',
    color: '#BE185D',
    externalUrl: 'https://mst.activities-club.com/'
  },
  {
    cat: 'academic',
    th: 'ห้องสมุดดิจิทัล',
    en: 'Digital Library',
    subTh: 'ยืม-คืนหนังสืออีบุ๊กและสื่อการเรียนรู้ออนไลน์',
    subEn: 'Borrow e-books and digital learning media',
    icon: 'fa-solid fa-book-bookmark',
    bg: '#FEF3C7',
    color: '#D97706',
    badge: 'VLCloud',
    externalUrl: 'http://mst.vlcloud.net'
  },
  {
    cat: 'academic',
    th: 'รับสมัครนักเรียนใหม่',
    en: 'New Student Admission',
    subTh: 'ระบบรับสมัครนักเรียนเข้าศึกษาต่อ โรงเรียนเมืองสุราษฎร์ธานี',
    subEn: 'Online application for new MST students',
    icon: 'fa-solid fa-user-plus',
    bg: '#DBEAFE',
    color: '#1D4ED8',
    externalUrl: 'https://mst-muangsuratthani.pawano.net/mst-muangsuratthani'
  },
  {
    cat: 'academic',
    th: 'โครงการแลกเปลี่ยน AFS Thailand',
    en: 'AFS Intercultural Programs',
    subTh: 'ข้อมูลทุนแลกเปลี่ยนภาษาและวัฒนธรรมต่างประเทศ',
    subEn: 'International student exchange information',
    icon: 'fa-solid fa-earth-americas',
    bg: '#E0F2FE',
    color: '#0369A1',
    externalUrl: 'https://afsthailand.org/'
  },
  {
    cat: 'wellbeing',
    th: 'คะแนนความประพฤติ (แอป ToSchool)',
    en: 'Behavior Score (ToSchool App)',
    subTh: 'ดาวน์โหลดแอปตรวจสอบคะแนนความประพฤติและการมาเรียน',
    subEn: 'Check attendance and behavior points on iOS/Android',
    icon: 'fa-solid fa-star',
    bg: '#FFEDD5',
    color: '#EA580C',
    viewTarget: 'behavior'
  },
  {
    cat: 'wellbeing',
    th: 'พิมพ์ใบแจ้งชำระค่าบำรุงการศึกษา',
    en: 'Tuition & School Billing',
    subTh: 'ตรวจสอบและพิมพ์ใบแจ้งชำระเงินค่าบำรุงการศึกษา',
    subEn: 'Download and print school fee payment slips',
    icon: 'fa-solid fa-file-invoice-dollar',
    bg: '#D1FAE5',
    color: '#059669',
    externalUrl: 'https://schoolbillingdev31.com/SBMST/Pages/PrintReportPayInForStudent.aspx'
  },
  {
    cat: 'wellbeing',
    th: 'ระบบดูแลช่วยเหลือนักเรียน OBEC CARE',
    en: 'OBEC CARE Wellbeing Support',
    subTh: 'ประเมินและรับคำปรึกษาด้านสุขภาพใจและสวัสดิการ',
    subEn: 'Mental health and student safety support system',
    icon: 'fa-solid fa-hand-holding-heart',
    bg: '#CCFBF1',
    color: '#0F766E',
    externalUrl: 'https://heroobeccare.obec.go.th/'
  },
  {
    cat: 'directory',
    th: 'รวมลิงก์เพจฝ่ายงานโรงเรียน',
    en: 'Official School Facebook Pages',
    subTh: 'เพจโรงเรียน วิชาการ กิจการนักเรียน แนะแนว โสตฯ และชุมนุม',
    subEn: 'Directory of all official MST Facebook pages',
    icon: 'fa-brands fa-facebook-f',
    bg: '#DBEAFE',
    color: '#1D4ED8',
    viewTarget: 'pages'
  },
  {
    cat: 'directory',
    th: 'โครงการสภานักเรียน (PDCA)',
    en: 'Student Council Projects',
    subTh: 'ติดตามความคืบหน้าการดำเนินงานของสภานักเรียน',
    subEn: 'Track PDCA projects and official progress',
    icon: 'fa-solid fa-diagram-project',
    bg: '#EDE9FE',
    color: '#4C1D95',
    viewTarget: 'projects'
  },
  {
    cat: 'directory',
    th: 'ข่าวสารและประกาศสภานักเรียน',
    en: 'Student Council News',
    subTh: 'อ่านประกาศและข่าวกิจกรรมล่าสุดจากสภานักเรียน',
    subEn: 'Read latest announcements and event news',
    icon: 'fa-solid fa-newspaper',
    bg: '#FEF3C7',
    color: '#D97706',
    viewTarget: 'news-list'
  },
  {
    cat: 'directory',
    th: 'นโยบายความเป็นส่วนตัว',
    en: 'Privacy Policy',
    subTh: 'แนวทางการจัดเก็บและคุ้มครองข้อมูลส่วนบุคคลของสภานักเรียน',
    subEn: 'How we collect, use, and protect your personal data',
    icon: 'fa-solid fa-user-shield',
    bg: '#F3E8FF',
    color: '#4C1D95',
    badge: 'PDPA',
    externalUrl: 'https://mstcouncil.org/legal/?tab=privacy'
  },
  {
    cat: 'directory',
    th: 'ข้อกำหนดการใช้งานระบบ',
    en: 'Terms of Service',
    subTh: 'เงื่อนไขการใช้งาน สิทธิ์ผู้ใช้ และความปลอดภัยทางไซเบอร์',
    subEn: 'Usage guidelines, user rights, and security terms',
    icon: 'fa-solid fa-file-contract',
    bg: '#FEF3C7',
    color: '#B45309',
    externalUrl: 'https://mstcouncil.org/legal/?tab=terms'
  }
];

const SCHOOL_FACEBOOK_PAGES = [
  {
    th: 'เพจโรงเรียนเมืองสุราษฎร์ธานี',
    en: 'MST Official Page',
    icon: 'fa-solid fa-school',
    url: 'https://www.facebook.com/muangsuratthanischool.mst'
  },
  {
    th: 'กลุ่มบริหารวิชาการ',
    en: 'Academic Affairs',
    icon: 'fa-solid fa-book',
    url: 'https://www.facebook.com/profile.php?id=100068964977721&locale=th_TH'
  },
  {
    th: 'กลุ่มบริหารทั่วไป',
    en: 'General Administration',
    icon: 'fa-solid fa-building',
    url: 'https://www.facebook.com/profile.php?id=100094045190412&locale=th_TH'
  },
  {
    th: 'กลุ่มบริหารกิจการนักเรียน',
    en: 'Student Affairs',
    icon: 'fa-solid fa-user-shield',
    url: 'https://www.facebook.com/Mststudentaffairs?locale=th_TH'
  },
  {
    th: 'งานแนะแนว ม.ส.ธ.',
    en: 'Guidance Center',
    icon: 'fa-solid fa-compass',
    url: 'https://www.facebook.com/profile.php?id=100057879420686&locale=th_TH'
  },
  {
    th: 'งานโสตทัศนศึกษา',
    en: 'Audio-Visual Education',
    icon: 'fa-solid fa-camera',
    url: 'https://www.facebook.com/sodmstofficial?locale=th_TH'
  },
  {
    th: 'นักศึกษาวิชาทหาร (นศท.)',
    en: 'ROTCS MST',
    icon: 'fa-solid fa-person-military-rifle',
    url: 'https://www.facebook.com/profile.php?id=61564629554710&locale=th_TH'
  },
  {
    th: 'ห้องสมุดโรงเรียน',
    en: 'MST Library',
    icon: 'fa-solid fa-book-bookmark',
    url: 'https://www.facebook.com/library.muangschool?locale=th_TH'
  },
  {
    th: 'สมาคมศิษย์เก่า ม.ส.ธ.',
    en: 'MST Alumni Association',
    icon: 'fa-solid fa-users-rectangle',
    url: 'https://www.facebook.com/Muangsuratalumni?locale=th_TH'
  },
  {
    th: 'ชมรมฟุตบอล ม.ส.ธ.',
    en: 'MST Football Club',
    icon: 'fa-solid fa-futbol',
    url: 'https://www.facebook.com/profile.php?id=61551621035809&locale=th_TH'
  }
];

// =========================================================================
// 3. ฟังก์ชันช่วยเหลือ & การแชร์สถานะผู้ใช้ร่วมกันทั้งแอป
// =========================================================================
let loaderProgressVal = 14;
let loaderDisplayedVal = 14;
let loaderTickTimer = null;
let loaderHideTimer = null;
let loaderAnimFrame = null;
let initialSplashDone = false;

function renderLoaderProgress(pct) {
  const target = Math.max(0, Math.min(100, Math.round(pct)));
  loaderProgressVal = target;
  const bar = document.getElementById('loaderProgressBar');
  const lbl = document.getElementById('loaderPercent');
  if (bar) bar.style.transform = `scaleX(${target / 100})`;

  if (loaderAnimFrame) cancelAnimationFrame(loaderAnimFrame);
  const startVal = loaderDisplayedVal;
  const startTime = performance.now();
  const duration = 200;

  const step = (now) => {
    const p = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    loaderDisplayedVal = Math.round(startVal + (target - startVal) * eased);
    if (lbl) safeSetText(lbl, `${loaderDisplayedVal}%`);
    if (p < 1) {
      loaderAnimFrame = requestAnimationFrame(step);
    } else {
      loaderAnimFrame = null;
    }
  };
  loaderAnimFrame = requestAnimationFrame(step);
}

function startLoaderTrickle(startPct = 14) {
  if (loaderTickTimer) clearInterval(loaderTickTimer);
  renderLoaderProgress(startPct);
  loaderTickTimer = setInterval(() => {
    if (loaderProgressVal < 60) {
      renderLoaderProgress(loaderProgressVal + 7);
    } else if (loaderProgressVal < 85) {
      renderLoaderProgress(loaderProgressVal + 3);
    } else if (loaderProgressVal < 93) {
      renderLoaderProgress(loaderProgressVal + 1);
    }
  }, 240);
}

export function setAppLoaderProgress(pct, text, subText) {
  if (text) safeSetText(document.getElementById('loaderText'), text);
  if (subText) safeSetText(document.getElementById('loaderSubText'), subText);
  if (typeof pct === 'number' && pct > loaderProgressVal) {
    renderLoaderProgress(pct);
  }
}

export function showAppLoader(text = 'กำลังเข้าสู่ระบบ...', subText = '') {
  if (initialSplashDone && window.MstscLoader?.show) {
    window.MstscLoader.show(text || 'กำลังโหลด...');
    return;
  }
  if (loaderHideTimer) {
    clearTimeout(loaderHideTimer);
    loaderHideTimer = null;
  }
  const isEn = currentLang === 'en';
  const defaultSub = isEn
    ? 'Verifying your profile and preparing services'
    : 'กำลังตรวจสอบข้อมูลผู้ใช้และเตรียมบริการสำหรับคุณ';

  safeSetText(document.getElementById('loaderText'), text);
  safeSetText(document.getElementById('loaderSubText'), subText || defaultSub);

  const loader = document.getElementById('globalLoader');
  if (loader) {
    const wasHidden = loader.classList.contains('hidden');
    loader.classList.remove('hidden', 'is-fading-out');
    loader.style.display = 'flex';
    if (wasHidden || !loaderTickTimer) {
      startLoaderTrickle(15);
    }
  }
}

export function hideAppLoader() {
  if (initialSplashDone && window.MstscLoader?.hide) {
    window.MstscLoader.hide();
  }
  if (loaderTickTimer) {
    clearInterval(loaderTickTimer);
    loaderTickTimer = null;
  }
  const loader = document.getElementById('globalLoader');
  if (!loader || loader.classList.contains('hidden')) return;

  renderLoaderProgress(100);
  if (loaderHideTimer) clearTimeout(loaderHideTimer);

  loaderHideTimer = setTimeout(() => {
    loader.classList.add('is-fading-out');
    loaderHideTimer = setTimeout(() => {
      loader.classList.add('hidden');
      loader.classList.remove('is-fading-out');
      loader.style.display = 'none';
      loaderHideTimer = null;
      initialSplashDone = true;
    }, 280);
  }, 320);
}

export function triggerHaptic(level = 'light') {
  try {
    if (navigator?.userActivation && !navigator.userActivation.hasBeenActive) return;
    if (navigator?.vibrate) {
      navigator.vibrate(level === 'light' ? 20 : level === 'medium' ? 35 : 55);
    }
  } catch {
    // Ignore unsupported vibration
  }
}

let sessionOfficialPhotoUrl = '';
let sessionOfficialPhotoStdId = '';

export function loadSavedUnifiedUser() {
  for (const key of UNIFIED_CACHE_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.std_id) {
        if (sessionOfficialPhotoUrl && sessionOfficialPhotoStdId === parsed.std_id) {
          parsed.officialPhotoUrl = sessionOfficialPhotoUrl;
        }
        return parsed;
      }
    } catch {
      // Ignore parse error
    }
  }
  return null;
}

export function saveUnifiedUser(userObj) {
  if (!userObj || !userObj.std_id) return;
  const rawOfficial = String(userObj.officialPhotoUrl || '').trim();
  if (rawOfficial && (/^https?:\/\//i.test(rawOfficial) || rawOfficial.startsWith('/api/media'))) {
    sessionOfficialPhotoUrl = rawOfficial;
    sessionOfficialPhotoStdId = userObj.std_id;
  }
  const hasLivePhoto = sessionOfficialPhotoStdId === userObj.std_id && Boolean(sessionOfficialPhotoUrl);
  currentUser = {
    ...userObj,
    hasOfficialPhoto: Boolean(userObj.hasOfficialPhoto || hasLivePhoto),
    officialPhotoUrl: hasLivePhoto ? sessionOfficialPhotoUrl : ''
  };
  const cacheSafeUser = {
    ...currentUser,
    officialPhotoUrl: ''
  };
  const raw = JSON.stringify(cacheSafeUser);
  UNIFIED_CACHE_KEYS.forEach((k) => {
    try {
      localStorage.setItem(k, raw);
    } catch {
      // Ignore storage quota
    }
  });
  renderUserIdentityUI();
}

export function clearUnifiedUser() {
  currentUser = null;
  sessionOfficialPhotoUrl = '';
  sessionOfficialPhotoStdId = '';
  UNIFIED_CACHE_KEYS.forEach((k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      // Ignore error
    }
  });
  renderUserIdentityUI();
}

/**
 * ดึง LINE Access Token สดจาก LIFF SDK ทุกครั้งก่อนส่งให้ API หลังบ้าน
 */
function getFreshLineAccessToken() {
  try {
    if (window.liff && window.liff.isLoggedIn()) {
      const latest = window.liff.getAccessToken();
      if (latest) {
        lineAccessToken = latest;
        return latest;
      }
    }
  } catch {
    // Ignore SDK error
  }
  return lineAccessToken || '';
}

export function getAppState() {
  return {
    currentUser: currentUser || loadSavedUnifiedUser(),
    lineAccessToken: getFreshLineAccessToken(),
    liffProfile,
    currentLang
  };
}

/**
 * ตรวจจับ LIFF ID ที่แท้จริงจาก URL Hash (context_token) หรือ Query String
 * เพื่อไม่ให้เกิดปัญหา LIFF ID ขัดกันระหว่าง 2008923798-xBa4D5Dv กับ 2008923798-pVEtog9o
 */
function resolveActiveLiffId() {
  const isValidLiffId = (id) => /^\d+-[a-zA-Z0-9]+$/.test(String(id || '').trim());
  try {
    const hash = window.location.hash || '';
    const match = hash.match(/context_token=([^&]+)/);
    if (match && match[1]) {
      const parts = decodeURIComponent(match[1]).split('.');
      if (parts[1]) {
        const payload = JSON.parse(
          atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))
        );
        if (payload && isValidLiffId(payload.liffId)) return payload.liffId;
      }
    }

    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i) || '';
      const m = k.match(/^LIFF_STORE:(2008923798-[a-zA-Z0-9]+):accessToken$/);
      if (m && isValidLiffId(m[1]) && sessionStorage.getItem(k)) {
        return m[1];
      }
    }
  } catch {
    // Fallback to default Richmenu LIFF ID
  }
  return RICHMENU_LIFF_ID;
}

function t(key) {
  const dict = I18N[currentLang] || I18N.th;
  return dict[key] ?? I18N.th[key] ?? key;
}

export function formatDisplayNameNoPrefix(userOrStr) {
  if (userOrStr && typeof userOrStr === 'object') {
    const fn = String(userOrStr.fname || '').trim();
    const ln = String(userOrStr.lname || '').trim();
    if (fn) return `${fn} ${ln}`.trim();
    userOrStr = userOrStr.fullName || userOrStr.name || '';
  }
  return String(userOrStr || '')
    .trim()
    .replace(
      /^(ว่าที่\s*ร้อยตรี(?:หญิง)?|ว่าที่\s*ร\.?ต\.?(?:\s*หญิง)?|ศ\.?\s*ดร\.|รศ\.?\s*ดร\.|ผศ\.?\s*ดร\.|ดร\.|ผศ\.|รศ\.|ศ\.|นางสาว|น\.ส\.|เด็กชาย|เด็กหญิง|ด\.ช\.|ด\.ญ\.|นาย|นาง)\s*/u,
      ''
    )
    .trim();
}

function extractDriveFileId(url) {
  if (!url || typeof url !== 'string') return null;
  if (
    !url.includes('drive.google.com') &&
    !url.includes('docs.google.com') &&
    !url.includes('googleusercontent.com')
  ) {
    return null;
  }
  const match = url.match(/(?:\/d\/|id=|open\?id=|uc\?.*id=)([a-zA-Z0-9_-]{25,})/);
  return match && match[1] ? match[1] : null;
}

export function resolveImageUrl(url, fallback = '/logo.webp') {
  if (!url) return fallback;
  const s = String(url).trim();
  const fid = extractDriveFileId(s);
  if (fid) return `/api/media?id=${fid}`;
  if (/^https?:\/\//i.test(s) || s.startsWith('/')) return s;
  return fallback;
}

// คำนวณเลขรุ่นศิษย์เก่าโรงเรียนอัตโนมัติ โดยรุ่นที่จบปี 68 (อีเมลขึ้นต้น 68) = 43 (สูตร: ปีจบ 2 หลัก - 25)
function getAlumniMstGenNumber(user) {
  if (!user) return '';
  const email = String(user.email || '').trim().toLowerCase();
  const lvl = String(user.level || '').trim().toUpperCase();

  // 1. ยึดเลขปี 2 หลักหน้าอีเมลโรงเรียนเป็นหลัก (เช่น 6829903@mst.ac.th -> 68 - 25 = 43)
  const emailMatch = email.match(/^(\d{2})\d{5}@/);
  if (emailMatch) {
    const gen = parseInt(emailMatch[1], 10) - 25;
    if (gen > 0) return String(gen);
  }

  // 2. สำรองจากรหัสระดับชั้น END XX (เช่น END 68 -> 68 - 25 = 43)
  const endMatch = lvl.match(/^END\s*(\d{2})$/);
  if (endMatch) {
    const gen = parseInt(endMatch[1], 10) - 25;
    if (gen > 0) return String(gen);
  }

  // 3. สำรองจากรหัสสภาฯ SCXX (ดำรงตำแหน่งตอน ม.5 -> จบ ม.6 ปีถัดไป เช่น SC67 -> จบ 68 -> 43)
  const scMatch = lvl.match(/^SC(\d{2})$/);
  if (scMatch) {
    const gen = parseInt(scMatch[1], 10) + 1 - 25;
    if (gen > 0) return String(gen);
  }

  return '';
}

// แปลงป้ายรุ่นให้ไปทางเดียวกันตามภาษา: TH -> "รุ่น 43 • สภา 67" / EN -> "MST43 • SC67"
function formatAlumniTagsByLang(user, isEn = currentLang === 'en') {
  if (!user) return '';
  const roleUpper = String(user.role || '').trim().toUpperCase();
  const lvl = String(user.level || '').trim();
  const genNum = getAlumniMstGenNumber(user);
  const genLabel = genNum ? (isEn ? `MST${genNum}` : `รุ่น ${genNum}`) : '';

  if (roleUpper === 'SC_ALUMNI' || /^SC\d+/i.test(lvl)) {
    const scMatch = lvl.match(/^SC(\d+)$/i);
    const scLabel = scMatch
      ? (isEn ? `SC${scMatch[1]}` : `สภา ${scMatch[1]}`)
      : '';
    return [genLabel, scLabel].filter(Boolean).join(' • ') || lvl.toUpperCase();
  }

  return genLabel || lvl.toUpperCase();
}

// ตรงกับ role ใน index.js: Student, SC, Admin, SC_Alumni (SC67), ALUMNI (END XX), TEACHER
function getRoleLabel(user) {
  if (!user) return t('roleGuest');
  const role = String(user.role || '').trim();
  const roleUpper = role.toUpperCase();
  const lvl = String(user.level || '').trim();

  if (roleUpper === 'SC_ALUMNI' || /^SC\d+/i.test(lvl)) {
    return currentLang === 'en' ? 'SC Alumni' : 'ศิษย์เก่าสภานักเรียน';
  }
  if (role === 'SC' || roleUpper === 'ADMIN' || roleUpper === 'DJ') {
    return t('roleCouncil');
  }
  if (roleUpper === 'TEACHER' || roleUpper === 'STAFF' || lvl === 'ครู/บุคลากร') {
    return t('roleStaff');
  }
  if (roleUpper === 'ALUMNI' || /^END\s*\d+/i.test(lvl) || lvl.includes('ศิษย์เก่า')) {
    return currentLang === 'en' ? 'Alumni' : 'ศิษย์เก่า';
  }
  return t('roleStudent');
}

// =========================================================================
// 4. ตรวจสอบสภาพแวดล้อม LINE & ซิงค์เซสชัน LIFF
// =========================================================================
function isOpenedFromLineEnvironment() {
  const ua = navigator.userAgent || '';
  if (/\bLine\//i.test(ua) || /LIFF/i.test(ua)) return true;
  if (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  ) {
    return true;
  }
  try {
    if (sessionStorage.getItem('LIFF_STORE:isInClient') === '1') return true;
    if (
      /[?&](liff\.state|liffClientId|liffRedirectUri|liff\.referrer)=/.test(
        window.location.search
      ) ||
      /(access_token|context_token|feature_token)=/.test(window.location.hash)
    ) {
      return true;
    }
    if (
      document.referrer &&
      /(^|\.)line\.me$/i.test(new URL(document.referrer).hostname)
    ) {
      return true;
    }
  } catch {
    // Ignore error
  }
  return false;
}

async function initSingleLiffSession() {
  if (!window.liff) return;
  const activeLiffId = resolveActiveLiffId();

  try {
    await window.liff.init({ liffId: activeLiffId });

    // หากเปิดในแอป LINE หรือยังไม่มีเซสชันล็อกอิน ให้สั่ง liff.login() อัตโนมัติเพื่อให้ได้ Access Token เสมอ
    if (!window.liff.isLoggedIn()) {
      if (
        window.liff.isInClient() ||
        (window.location.hostname !== 'localhost' &&
          window.location.hostname !== '127.0.0.1')
      ) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('code');
        cleanUrl.searchParams.delete('state');
        cleanUrl.searchParams.delete('liffClientId');
        cleanUrl.searchParams.delete('liffRedirectUri');
        cleanUrl.searchParams.delete('liff.state');
        window.liff.login({ redirectUri: cleanUrl.toString() });
        return { redirecting: true };
      }
      return;
    }

    lineAccessToken = window.liff.getAccessToken() || '';

    const syncIdentityTask = (async () => {
      const profilePromise = window.liff
        .getProfile()
        .then((prof) => {
          liffProfile = prof;
          if (liffProfile) {
            const av = document.getElementById('connectLineAvatar');
            if (av && liffProfile.pictureUrl) av.src = liffProfile.pictureUrl;
            safeSetText(
              document.getElementById('connectLineName'),
              liffProfile.displayName || 'LINE User'
            );
            if (!currentUser) {
              const headerImg = document.getElementById('headerAvatarImg');
              if (headerImg) headerImg.src = '/avatars/neutral.webp';
            }
          }
        })
        .catch(() => {});

      const identityPromise = lineAccessToken
        ? (async () => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 5000);
            try {
              const res = await fetch(`${ENV_CONFIG.ENDPOINTS.CONNECT}&t=${Date.now()}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'getLineIdentityStatus',
                  lineAccessToken
                }),
                signal: controller.signal
              });
              const data = await res.json();
              if (data?.status === 'success' && data.linkedUser?.std_id) {
                saveUnifiedUser(data.linkedUser);
              } else if (data?.status === 'success' && !data.linkedUser) {
                clearUnifiedUser();
              }
            } catch {
              // Ignore timeout/network warning and keep cached session
            } finally {
              clearTimeout(timer);
            }
          })()
        : Promise.resolve();

      await Promise.allSettled([profilePromise, identityPromise]);
    })();

    // หากมีข้อมูลผู้ใช้แคชไว้แล้ว ให้เข้าหน้าหลักทันทีและอัปเดตโปรไฟล์เบื้องหลัง (ไม่ต้องค้างรอ Splash)
    if (loadSavedUnifiedUser()) {
      syncIdentityTask.catch(() => {});
      return;
    }

    await syncIdentityTask;
  } catch (err) {
    console.warn('LIFF Init Warning:', err);
  }
}

// =========================================================================
// 5. ระบบสลับหน้าแบบสมูท (Native SPA Router)
// =========================================================================
const ALL_VIEW_IDS = [
  'home',
  'menu',
  'profile',
  'connect',
  'timetable',
  'radio',
  'portfolio',
  'feedback',
  'evoting',
  'admission',
  'grades',
  'pages',
  'behavior',
  'news-list',
  'news-detail',
  'projects'
];

const nativeViewControllers = {};

export function registerNativeViewController(viewName, onEnterCallback) {
  nativeViewControllers[viewName] = onEnterCallback;
}

export function navigateToView(viewName, options = {}) {
  const { pushHistory = true } = options;
  triggerHaptic('light');

  if (['home', 'menu', 'profile'].includes(viewName)) {
    lastMainTab = viewName;
  }

  if (pushHistory && currentView !== viewName) {
    viewHistoryStack.push(viewName);
    try {
      window.history.pushState({ view: viewName }, '', `#${viewName}`);
    } catch {
      // Ignore history warning
    }
  }

  currentView = viewName;

  ALL_VIEW_IDS.forEach((vKey) => {
    const el = document.getElementById(`view-${vKey}`);
    if (!el) return;
    if (vKey === viewName) {
      el.classList.remove('hidden');
      el.classList.remove('page-view-enter');
      void el.offsetWidth;
      el.classList.add('page-view-enter');
    } else {
      el.classList.add('hidden');
    }
  });

  const backBtn = document.getElementById('headerBackBtn');
  const isMainTab = ['home', 'menu', 'profile'].includes(viewName);

  if (backBtn) {
    backBtn.classList.toggle('hidden', isMainTab);
    backBtn.classList.toggle('flex', !isMainTab);
  }

  ['home', 'menu', 'profile'].forEach((tKey) => {
    const btnEl = document.getElementById(`footerTab_${tKey}`);
    const isActive = isMainTab ? tKey === viewName : tKey === lastMainTab;
    if (btnEl) {
      btnEl.classList.remove('text-zinc-900', 'text-gray-400');
      btnEl.classList.toggle('text-mstPurple', isActive);
      btnEl.classList.toggle('text-zinc-400', !isActive);
    }
  });

  const scrollBox = document.getElementById('mainScrollContainer');
  if (scrollBox) scrollBox.scrollTo({ top: 0, behavior: 'auto' });

  if (typeof nativeViewControllers[viewName] === 'function') {
    nativeViewControllers[viewName](options);
  }
}

export function goBackView() {
  if (viewHistoryStack.length > 1) {
    viewHistoryStack.pop();
    const prev = viewHistoryStack[viewHistoryStack.length - 1] || lastMainTab;
    navigateToView(prev, { pushHistory: false });
  } else {
    navigateToView(lastMainTab || 'home', { pushHistory: false });
  }
}

// =========================================================================
// 6. ระบบยืนยันตัวตนกลาง MSTSC CONNECT (Native 2FA OTP Engine)
// =========================================================================
function switchConnectMode(mode = 'student') {
  activeConnectMode = mode;
  ['student', 'staff', 'alumni'].forEach((m) => {
    const btn = document.getElementById(`connectTab_${m}`);
    const form = document.getElementById(`connectForm_${m}`);
    const isAct = m === mode;
    if (btn) {
      btn.className = isAct
        ? 'py-2 rounded-xl text-[11px] font-bold bg-mstPurple text-white shadow-2xs transition cursor-pointer'
        : 'py-2 rounded-xl text-[11px] font-semibold text-zinc-500 transition cursor-pointer';
    }
    if (form) form.classList.toggle('hidden', !isAct);
  });
  document.getElementById('connectForm_otp')?.classList.add('hidden');
  safeSetText(document.getElementById('connectOtpTitle'), t('connectOtpTitle'));
  safeSetText(document.getElementById('connectOtpSub'), t('connectOtpSub'));
}

async function requestConnectOtpNative(payload) {
  const token = getFreshLineAccessToken();
  if (!token) {
    if (window.liff) {
      window.liff.login({ redirectUri: window.location.href });
      return;
    }
    window.Swal?.fire({
      icon: 'warning',
      title: 'กำลังเชื่อมต่อ LINE',
      text: 'กรุณารอสักครู่หรือรีเฟรชหน้าเว็บในแอป LINE เพื่อเข้าสู่ระบบ',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  showAppLoader(`กำลังส่งรหัส OTP ไปยัง ${payload.emailPrefix}@mst.ac.th...`);
  try {
    const res = await fetch(`${ENV_CONFIG.ENDPOINTS.CONNECT}&t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'requestConnectOtp',
        ...payload,
        lineAccessToken: token
      })
    });
    const data = await res.json();
    hideAppLoader();

    if (data?.status !== 'success') {
      window.Swal?.fire({
        icon: 'error',
        title: 'ไม่สามารถส่งรหัส OTP ได้',
        text: data?.message || 'ไม่พบข้อมูลในระบบ หรือเกิดข้อผิดพลาด',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }

    const isScAlumniFlag = Boolean(data.isScAlumni);
    pendingConnectPreview = { isScAlumni: isScAlumniFlag };

    const previewBox = document.getElementById('connectOtpPreviewBox');
    if (previewBox) {
      previewBox.innerHTML = '';
      previewBox.classList.add('hidden');
    }

    const scPlanBox = document.getElementById('connectScAlumniPlanBox');
    if (scPlanBox) {
      scPlanBox.classList.toggle('hidden', !isScAlumniFlag);
    }

    safeSetText(
      document.getElementById('connectSentEmailText'),
      data.email || `${payload.emailPrefix}@mst.ac.th`
    );
    safeSetText(document.getElementById('connectOtpTitle'), 'ยืนยันรหัส OTP 6 หลัก');
    safeSetText(
      document.getElementById('connectOtpSub'),
      'ตรวจสอบรหัส OTP 6 หลักในแอป Gmail (@mst.ac.th)'
    );

    ['student', 'staff', 'alumni'].forEach((m) =>
      document.getElementById(`connectForm_${m}`)?.classList.add('hidden')
    );
    document.getElementById('connectForm_otp')?.classList.remove('hidden');

    const otpInput = document.getElementById('inpConnectOtpCode');
    if (otpInput) {
      otpInput.value = '';
      otpInput.focus();
    }

    if (connectOtpTimer) clearInterval(connectOtpTimer);
    let sec = 300;
    const timerEl = document.getElementById('connectOtpTimer');
    const progEl = document.getElementById('connectOtpProgressBar');
    if (timerEl) {
      safeSetText(timerEl, '05:00');
      timerEl.className = 'mt-1 font-black text-2xl tracking-wider text-emerald-600 transition-colors duration-500';
    }
    if (progEl) {
      progEl.style.width = '100%';
      progEl.className = 'bg-gradient-to-r from-green-500 to-emerald-500 h-full rounded-full transition-all duration-1000 ease-linear';
    }

    connectOtpTimer = setInterval(() => {
      sec--;
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = String(sec % 60).padStart(2, '0');
      safeSetText(timerEl, `${m}:${s}`);
      if (progEl) progEl.style.width = `${Math.max(0, (sec / 300) * 100)}%`;

      if (sec === 120) {
        timerEl?.classList.replace('text-emerald-600', 'text-orange-500');
        progEl?.classList.replace('from-green-500', 'from-orange-400');
        progEl?.classList.replace('to-emerald-500', 'to-orange-500');
      } else if (sec === 60) {
        timerEl?.classList.replace('text-orange-500', 'text-red-600');
        progEl?.classList.replace('from-orange-400', 'from-red-500');
        progEl?.classList.replace('to-orange-500', 'to-red-600');
      }

      if (sec <= 0) {
        clearInterval(connectOtpTimer);
        window.Swal?.fire({
          icon: 'error',
          title: 'รหัส OTP หมดอายุ',
          text: 'เกินเวลา 5 นาทีที่กำหนด กรุณากดขอรับรหัส OTP ใหม่อีกครั้ง',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        }).then(() => switchConnectMode(activeConnectMode));
      }
    }, 1000);
  } catch {
    hideAppLoader();
    window.Swal?.fire({
      icon: 'error',
      title: 'การเชื่อมต่อขัดข้อง',
      text: 'กรุณาลองใหม่อีกครั้ง',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  }
}

async function verifyConnectOtpNative() {
  const token = getFreshLineAccessToken();
  const otpCode = (document.getElementById('inpConnectOtpCode')?.value || '')
    .replace(/\D/g, '')
    .trim();
  if (otpCode.length !== 6) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรุณากรอกรหัส OTP 6 หลัก',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  let selectedPlan = '';
  if (pendingConnectPreview && pendingConnectPreview.isScAlumni) {
    selectedPlan = document.getElementById('connectScAlumniPlanSelect')?.value || '';
    if (!selectedPlan) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'กรุณาเลือกแผนการเรียน',
        text: 'กรุณาเลือกแผนการเรียนตอน ม.ปลาย ก่อนยืนยัน',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }
  }

  showAppLoader('กำลังตรวจสอบรหัส OTP และเชื่อมต่อบัญชี...');
  try {
    const res = await fetch(`${ENV_CONFIG.ENDPOINTS.CONNECT}&t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'verifyConnectOtp',
        otpCode,
        plan: selectedPlan || undefined,
        lineAccessToken: token
      })
    });
    const data = await res.json();

    if (data?.status === 'success') {
      if (connectOtpTimer) clearInterval(connectOtpTimer);
      pendingConnectPreview = null;
      if (data.linkedUser?.std_id) {
        saveUnifiedUser(data.linkedUser);
      }
      hideAppLoader();
      const needPhotoSetup = !isOfficialProfileComplete(data.linkedUser);
      await window.Swal?.fire({
        icon: 'success',
        title: 'ยืนยันตัวตนสำเร็จ!',
        text: needPhotoSetup
          ? 'ขั้นตอนสุดท้าย: กรอกชื่อ-สกุลภาษาอังกฤษและอัปโหลดรูปถ่ายหน้าตรงเพื่อใช้งานบัตรดิจิทัล'
          : 'คุณสามารถเข้าใช้งานทุกระบบของสภานักเรียนได้ทันที',
        timer: 2000,
        showConfirmButton: false,
        customClass: { popup: 'swal-glass' }
      });
      navigateToView('profile');
      if (needPhotoSetup) {
        setTimeout(() => openOfficialProfileModal(), 300);
      }
    } else {
      hideAppLoader();
      window.Swal?.fire({
        icon: 'error',
        title: 'รหัส OTP ไม่ถูกต้อง',
        text: data?.message || 'กรุณาตรวจสอบรหัสในอีเมลอีกครั้ง',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  } catch {
    hideAppLoader();
  }
}

function initNativeConnectBindings() {
  document.querySelectorAll('button[data-connect-mode]').forEach((btn) => {
    btn.addEventListener('click', () => switchConnectMode(btn.dataset.connectMode));
  });

  // แสดง/ซ่อนช่องกรอกชื่อหน่วยงานเมื่อครูเลือก "อื่นๆ"
  document
    .getElementById('inpConnectStaffDept')
    ?.addEventListener('change', function () {
      const otherInp = document.getElementById('inpConnectStaffDeptOther');
      if (!otherInp) return;
      if (this.value === 'อื่นๆ') {
        otherInp.classList.remove('hidden');
        otherInp.focus();
      } else {
        otherInp.classList.add('hidden');
        otherInp.value = '';
      }
    });

  document
    .getElementById('btnConnectReqStudentOtp')
    ?.addEventListener('click', () => {
      const emailPrefix = (
        document.getElementById('inpConnectStudentEmail')?.value || ''
      )
        .replace(/\D/g, '')
        .trim();
      const pdpa = document.getElementById('chkConnectPdpaStudent')?.checked;
      if (!/^\d{7}$/.test(emailPrefix)) {
        window.Swal?.fire({
          icon: 'warning',
          title: 'กรุณากรอกรหัสอีเมล 7 หลัก',
          text: 'เช่น 7012345',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        return;
      }
      if (!pdpa) {
        window.Swal?.fire({
          icon: 'warning',
          title: 'กรุณาติ๊กยอมรับเงื่อนไข PDPA',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        return;
      }
      requestConnectOtpNative({ emailPrefix });
    });

  document.getElementById('btnConnectReqStaffOtp')?.addEventListener('click', () => {
    const emailPrefix = (document.getElementById('inpConnectStaffEmail')?.value || '')
      .trim()
      .toLowerCase()
      .replace('@mst.ac.th', '');
    const prefix = document.getElementById('inpConnectStaffPrefix')?.value || '';
    const fname = (document.getElementById('inpConnectStaffFname')?.value || '').trim();
    const lname = (document.getElementById('inpConnectStaffLname')?.value || '').trim();
    const deptSelect = document.getElementById('inpConnectStaffDept')?.value || '';
    const deptOther = (
      document.getElementById('inpConnectStaffDeptOther')?.value || ''
    ).trim();
    const pdpa = document.getElementById('chkConnectPdpaStaff')?.checked;

    if (!emailPrefix || !prefix || !fname || !lname || !deptSelect) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'ข้อมูลไม่ครบถ้วน',
        text: 'กรุณากรอกคำนำหน้า ชื่อ นามสกุล และเลือกกลุ่มสาระ/หน่วยงานให้ครบทุกช่อง',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }
    if (deptSelect === 'อื่นๆ' && !deptOther) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'กรุณาระบุหน่วยงาน',
        text: 'โปรดระบุชื่อหน่วยงานของคุณในช่องเพิ่มเติม',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }
    if (!pdpa) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'กรุณาติ๊กยอมรับเงื่อนไข PDPA',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }

    const finalDept = deptSelect === 'อื่นๆ' ? deptOther : deptSelect;
    requestConnectOtpNative({
      emailPrefix,
      std_id: emailPrefix,
      prefix,
      fname,
      lname,
      department: finalDept,
      plan: finalDept,
      level: 'ครู/บุคลากร',
      role: 'TEACHER',
      isStaff: true
    });
  });

  document
    .getElementById('btnConnectReqAlumniOtp')
    ?.addEventListener('click', () => {
      const emailPrefix = (
        document.getElementById('inpConnectAlumniEmail')?.value || ''
      )
        .replace(/\D/g, '')
        .trim();
      const prefix = document.getElementById('inpConnectAlumniPrefix')?.value || '';
      const fname = (
        document.getElementById('inpConnectAlumniFname')?.value || ''
      ).trim();
      const lname = (
        document.getElementById('inpConnectAlumniLname')?.value || ''
      ).trim();
      const plan = document.getElementById('inpConnectAlumniPlan')?.value || '';
      const pdpa = document.getElementById('chkConnectPdpaAlumni')?.checked;
      if (!/^\d{7}$/.test(emailPrefix) || !prefix || !fname || !lname || !plan || !pdpa) {
        window.Swal?.fire({
          icon: 'warning',
          title: 'กรุณากรอกข้อมูลศิษย์เก่าและติ๊ก PDPA ให้ครบถ้วน',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        return;
      }
      requestConnectOtpNative({
        emailPrefix,
        std_id: emailPrefix.slice(-5),
        prefix,
        fname,
        lname,
        plan,
        academicYear: '25' + emailPrefix.slice(0, 2),
        isAlumni: true
      });
    });

  // กรองอักขระอัตโนมัติและรองรับปุ่ม Enter
  document.getElementById('inpConnectStudentEmail')?.addEventListener('input', function () {
    this.value = this.value.toLowerCase().replace('@mst.ac.th', '').replace(/[^0-9]/g, '').slice(0, 7);
  });
  document.getElementById('inpConnectStudentEmail')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('btnConnectReqStudentOtp')?.click();
  });
  document.getElementById('inpConnectStaffEmail')?.addEventListener('input', function () {
    this.value = this.value.toLowerCase().replace('@mst.ac.th', '').replace(/[^a-z0-9._-]/g, '');
  });
  document.getElementById('inpConnectAlumniEmail')?.addEventListener('input', function () {
    this.value = this.value.replace(/[^0-9]/g, '').slice(0, 7);
  });
  document.getElementById('inpConnectOtpCode')?.addEventListener('input', function () {
    this.value = this.value.replace(/[^0-9]/g, '').slice(0, 6);
  });
  document.getElementById('inpConnectOtpCode')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') verifyConnectOtpNative();
  });

  document
    .getElementById('btnConnectVerifyOtp')
    ?.addEventListener('click', verifyConnectOtpNative);
  document.getElementById('btnConnectCancelOtp')?.addEventListener('click', () => {
    if (connectOtpTimer) clearInterval(connectOtpTimer);
    pendingConnectPreview = null;
    const otpInp = document.getElementById('inpConnectOtpCode');
    if (otpInp) otpInp.value = '';
    switchConnectMode(activeConnectMode);
  });
}

// =========================================================================
// 7. เรนเดอร์ UI ตามภาษาและข้อมูลผู้ใช้
// =========================================================================
function updateLanguageToggleUI() {
  const thumb = document.getElementById('langPillThumb');
  const lblTH = document.getElementById('langLabelTH');
  const lblEN = document.getElementById('langLabelEN');
  if (!thumb || !lblTH || !lblEN) return;

  if (currentLang === 'th') {
    thumb.style.transform = 'translateX(0px)';
    lblTH.className =
      'relative z-10 w-[29px] text-center text-[9.5px] font-bold transition-colors duration-150 text-mstPurple';
    lblEN.className =
      'relative z-10 w-[29px] text-center text-[9.5px] font-bold transition-colors duration-150 text-white/90';
  } else {
    thumb.style.transform = 'translateX(31px)';
    lblTH.className =
      'relative z-10 w-[29px] text-center text-[9.5px] font-bold transition-colors duration-150 text-white/90';
    lblEN.className =
      'relative z-10 w-[29px] text-center text-[9.5px] font-bold transition-colors duration-150 text-mstPurple';
  }
}

function translatePlanOrDept(rawPlan) {
  const s = String(rawPlan || '').trim();
  if (!s || s === '-') return '';
  if (currentLang !== 'en') return s;

  const map = {
    'ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ (S.M.)': 'Special Science - Math (S.M.)',
    'ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ - เทคโนโลยี (S.M.T.)':
      'Special Sci - Math - Tech (S.M.T.)',
    'ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ - ภาษาอังกฤษ (S.M.E.)':
      'Special Sci - Math - Eng (S.M.E.)',
    'วิทยาศาสตร์ - คณิตศาสตร์': 'Science - Math',
    'คณิตศาสตร์ - ภาษาอังกฤษ': 'Math - English',
    'ศิลป์ภาษาจีน': 'Chinese Program',
    'ภาษาไทย - สังคมศึกษา': 'Thai - Social Studies',
    'ห้องเรียนทั่วไป': 'General Program',
    'บุคลากร': 'Executive / Staff',
    'ผู้บริหาร': 'School Executive',
    'กลุ่มสาระวิทยาศาสตร์และเทคโนโลยี': 'Science & Technology Dept.',
    'กลุ่มสาระคณิตศาสตร์': 'Mathematics Dept.',
    'กลุ่มสาระภาษาต่างประเทศ': 'Foreign Languages Dept.',
    'กลุ่มสาระภาษาไทย': 'Thai Language Dept.',
    'กลุ่มสาระสังคมศึกษาฯ': 'Social Studies Dept.',
    'กลุ่มสาระศิลปะ': 'Arts Dept.',
    'กลุ่มสาระการงานอาชีพ': 'Occupations Dept.',
    'กลุ่มสาระสุขศึกษาและพลศึกษา': 'Health & PE Dept.',
    'งานแนะแนว': 'Guidance Center',
    'ครูอัตราจ้าง': 'Contract Teacher',
    'เจ้าหน้าที่ประจำสำนักงาน': 'Office Staff',
    'ลูกจ้างประจำ/ลูกจ้างชั่วคราว': 'Support Staff'
  };
  return map[s] || s;
}

function formatRoomDisplayByLang(user) {
  if (!user) return '';
  const roleUpper = String(user.role || '').trim().toUpperCase();
  const lvl = String(user.level || '').trim();
  const rm = String(user.room || '').trim();

  // ครู/บุคลากร: ปล่อยว่างเพื่อให้บรรทัดรองหน้าแรกแสดงชื่อหน่วยงาน/กลุ่มสาระโดยไม่ซ้ำกับป้ายตำแหน่ง
  if (roleUpper === 'TEACHER' || roleUpper === 'STAFF' || lvl === 'ครู/บุคลากร') {
    return '';
  }

  // ศิษย์เก่าสภานักเรียน & ศิษย์เก่าทั่วไป: TH -> "รุ่น 43 • สภา 67" | EN -> "MST43 • SC67"
  if (
    roleUpper === 'SC_ALUMNI' ||
    roleUpper === 'ALUMNI' ||
    /^(SC|END)\s*\d+/i.test(lvl) ||
    lvl.includes('ศิษย์เก่า')
  ) {
    return formatAlumniTagsByLang(user, currentLang === 'en');
  }

  const raw = `${lvl}${rm && rm !== '-' ? '/' + rm : ''}`;
  if (currentLang !== 'en') return raw;
  return raw.replace(/^ม\./, 'M.');
}

// =========================================================================
// Code 128B Barcode Generator (ISO/IEC 15417) - Pure SVG สแกนได้จริง ไม่ติด CSP
// =========================================================================
const CODE128B_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112'
];

function generateCode128BSvg(rawText) {
  const safeText = String(rawText || '00000')
    .trim()
    .replace(/[^\x20-\x7E]/g, '') || '00000';

  const codes = [104]; // Start Code B
  for (let i = 0; i < safeText.length; i++) {
    codes.push(safeText.charCodeAt(i) - 32);
  }

  let checksum = 104;
  for (let i = 1; i < codes.length; i++) {
    checksum += codes[i] * i;
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop Code

  const quietZone = 8;
  let cursorX = quietZone;
  const bars = [];

  codes.forEach((codeVal) => {
    const pattern = CODE128B_PATTERNS[codeVal] || CODE128B_PATTERNS[0];
    for (let j = 0; j < pattern.length; j++) {
      const width = Number(pattern[j]);
      if (j % 2 === 0) {
        bars.push(`<rect x="${cursorX}" y="0" width="${width}" height="64" fill="#0F172A"/>`);
      }
      cursorX += width;
    }
  });

  const totalWidth = cursorX + quietZone;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} 64" preserveAspectRatio="none" shape-rendering="crispEdges" class="mst-barcode-svg" role="img" aria-label="Barcode ${escapeHTML(safeText)}">${bars.join('')}</svg>`;
}

// แยกข้อมูลบัตรให้ตรงโครงสร้างโรงเรียน (ระดับการศึกษา / แผนการเรียน / ห้องเรียน / ชั้น)
function parseStudentCardDetails(user) {
  if (!user) {
    return {
      stdId: '-',
      fullName: '-',
      educationLevel: '-',
      studyPlan: '-',
      classroomType: '-',
      classRoom: '-'
    };
  }

  const isEn = currentLang === 'en';
  const lvl = String(user.level || '').trim();
  const rm = String(user.room || '').trim();
  const rawPlan = String(user.department || user.plan || '').trim();
  const roleUpper = String(user.role || '').trim().toUpperCase();
  const isStaff = roleUpper === 'TEACHER' || roleUpper === 'STAFF' || lvl === 'ครู/บุคลากร';
  const isAlumni =
    roleUpper === 'ALUMNI' ||
    roleUpper === 'SC_ALUMNI' ||
    /^(SC|END)\s*\d+/i.test(lvl) ||
    lvl.includes('ศิษย์เก่า');

  // 1. ระดับการศึกษา: มัธยมศึกษาตอนต้น / มัธยมศึกษาตอนปลาย
  let educationLevel = '-';
  if (['ม.1', 'ม.2', 'ม.3'].includes(lvl)) {
    educationLevel = t('eduJunior');
  } else if (['ม.4', 'ม.5', 'ม.6'].includes(lvl)) {
    educationLevel = t('eduSenior');
  } else if (isStaff) {
    educationLevel = t('roleStaff');
  } else if (isAlumni) {
    educationLevel = isEn ? 'Alumni (Upper Secondary)' : 'ศิษย์เก่า (มัธยมศึกษาตอนปลาย)';
  } else {
    educationLevel = lvl || '-';
  }

  // 2. ห้องเรียน: ห้องเรียนพิเศษ / ห้องเรียนทั่วไป
  const isSpecialRoom =
    !isStaff &&
    /(พิเศษ|S\.M\.T|SMT|S\.M\.E|SME|S\.M\.|Gifted|EP|MEP)/i.test(rawPlan);
  const classroomType = isStaff
    ? (isEn ? 'School Personnel' : 'บุคลากรโรงเรียน')
    : isSpecialRoom
      ? t('roomSpecial')
      : t('roomGeneral');

  // 3. แผนการเรียน (รองรับครบทั้ง 6 แผนของโรงเรียน)
  let studyPlan = '-';
  if (isStaff) {
    studyPlan = translatePlanOrDept(rawPlan) || '-';
  } else if (/(เทคโนโลยี|S\.M\.T|SMT)/i.test(rawPlan)) {
    studyPlan = isEn
      ? 'Science-Math-Technology'
      : 'วิทยาศาสตร์-คณิตศาสตร์-เทคโนโลยี';
  } else if (/(วิทยาศาสตร์.*ภาษาอังกฤษ|S\.M\.E|SME)/i.test(rawPlan)) {
    studyPlan = isEn
      ? 'Science-Math-English'
      : 'วิทยาศาสตร์-คณิตศาสตร์-ภาษาอังกฤษ';
  } else if (/(วิทยาศาสตร์.*คณิตศาสตร์|S\.M\.)/i.test(rawPlan)) {
    studyPlan = isEn ? 'Science-Mathematics' : 'วิทยาศาสตร์-คณิตศาสตร์';
  } else if (/(คณิตศาสตร์.*ภาษาอังกฤษ|ศิลป์.*คำนวณ)/i.test(rawPlan)) {
    studyPlan = isEn ? 'Mathematics-English' : 'คณิตศาสตร์-ภาษาอังกฤษ';
  } else if (/จีน/i.test(rawPlan)) {
    studyPlan = isEn ? 'Chinese Language' : 'ศิลป์ภาษาจีน';
  } else if (/(ภาษาไทย|สังคม)/i.test(rawPlan)) {
    studyPlan = isEn ? 'Thai-Social Studies' : 'ภาษาไทย-สังคมศึกษา';
  } else if (!rawPlan || rawPlan === '-' || rawPlan === 'ห้องเรียนทั่วไป') {
    studyPlan = isEn ? 'General Curriculum' : 'ทั่วไป';
  } else {
    studyPlan = rawPlan
      .replace(/^ห้องเรียนพิเศษ\s*:?\s*/, '')
      .replace(/^แผนการเรียน\s*:?\s*/, '')
      .trim() || '-';
  }

  // 4. สถานะปัจจุบัน & บรรทัดรองบนหน้าบัตร (รูปแบบเดียวกันทั้งหมด สวยงามและคำนวณรุ่น MST อัตโนมัติ)
  let classRoom = '-';
  let currentStatus = '-';
  let cardSubline = '-';

  if (/^ม\.[1-6]$/.test(lvl) && rm && rm !== '-') {
    classRoom = isEn ? `M.${lvl.slice(2)}/${rm}` : `${lvl}/${rm}`;
    currentStatus = isEn ? `Studying • ${classRoom}` : `กำลังศึกษา • ${classRoom}`;
    cardSubline = studyPlan && studyPlan !== '-' ? `${classRoom} • ${studyPlan}` : classRoom;
  } else if (isStaff) {
    currentStatus = isEn ? 'Teacher / Staff' : 'ครู / บุคลากร';
    // บนบัตรของครู/บุคลากร แสดงชื่อกลุ่มสาระ/หน่วยงานสังกัดแทนคำซ้ำ
    cardSubline = studyPlan && studyPlan !== '-' ? studyPlan : currentStatus;
  } else if (roleUpper === 'SC_ALUMNI' || /^SC\d+/i.test(lvl) || isAlumni) {
    const genTags = formatAlumniTagsByLang(user, isEn);
    const prefixText = isEn ? 'Alumni' : 'ศิษย์เก่า';
    currentStatus = genTags ? `${prefixText} • ${genTags}` : prefixText;
    cardSubline = currentStatus;
  } else {
    classRoom = formatRoomDisplayByLang(user) || '-';
    currentStatus = classRoom;
    cardSubline = classRoom;
  }

  // 5. กำหนดคลาสโทนสีบัตรละมุนแยกตามสถานะ
  let cardThemeClass = 'mst-card-theme-student';
  if (isStaff) {
    cardThemeClass = 'mst-card-theme-staff';
  } else if (roleUpper === 'SC_ALUMNI' || /^SC\d+/i.test(lvl)) {
    cardThemeClass = 'mst-card-theme-sc-alumni';
  } else if (['SC', 'ADMIN', 'DJ'].includes(roleUpper)) {
    cardThemeClass = 'mst-card-theme-sc';
  } else if (isAlumni) {
    cardThemeClass = 'mst-card-theme-alumni';
  }

  return {
    stdId: String(user.std_id || '-').trim(),
    fullName: formatDisplayNameNoPrefix(user) || '-',
    educationLevel,
    studyPlan,
    classroomType,
    classRoom,
    currentStatus,
    cardSubline,
    cardThemeClass
  };
}

function updateExpandedCardScale() {
  const modal = document.getElementById('idCardExpandModal');
  const stage = document.getElementById('expandLandscapeStage');
  if (!modal || !stage || modal.classList.contains('hidden')) return;

  const rect = modal.getBoundingClientRect();
  // เว้นขอบซ้าย-ขวาเพิ่มเป็น 74px เพื่อไม่ให้ตัวบัตรชิดหรือทับคำใบ้ "แตะเพื่อพลิกบัตร"
  const availW = Math.max(210, rect.width - 84);
  const availH = Math.max(330, rect.height - 120);

  const scaleByW = availW / 224;
  const scaleByH = availH / 356;
  const finalScale = Math.max(1, Math.min(scaleByW, scaleByH, 1.8));

  stage.style.setProperty('--expand-card-scale', finalScale.toFixed(3));
}

function openExpandIdCardModal() {
  const modal = document.getElementById('idCardExpandModal');
  const srcInner = document.getElementById('digitalIdCardInner');
  const dstInner = document.getElementById('expandCardInner');
  if (!modal || !srcInner || !dstInner) return;

  triggerHaptic('light');

  const cloneHtml = srcInner.innerHTML.replace(/\sid="[^"]*"/g, '');
  dstInner.innerHTML = cloneHtml;
  dstInner.classList.toggle('is-flipped', srcInner.classList.contains('is-flipped'));

  dstInner.querySelectorAll('span').forEach((sp) => {
    if (sp.querySelector('.fa-rotate')) sp.remove();
  });

  const clonedBarcodeSvg = dstInner.querySelector('.mst-barcode-svg');
  if (clonedBarcodeSvg?.parentElement) {
    clonedBarcodeSvg.parentElement.classList.add('expand-barcode-wrap');
  }

  document.body.classList.add('is-card-expanded');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  requestAnimationFrame(updateExpandedCardScale);
}

function closeExpandIdCardModal() {
  const modal = document.getElementById('idCardExpandModal');
  if (!modal) return;
  document.body.classList.remove('is-card-expanded');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function renderProfileShortcutsGrid() {
  const grid = document.getElementById('profileShortcutsGrid');
  if (!grid) return;

  const isEn = currentLang === 'en';
  const isCurrentStudent =
    currentUser && /^ม\.[1-6]$/.test(String(currentUser.level || '').trim());
  const isStaff =
    currentUser &&
    (currentUser.role === 'TEACHER' ||
      currentUser.role === 'STAFF' ||
      currentUser.level === 'ครู/บุคลากร');

  let scheduleSubText = isEn ? 'Class & Teacher' : 'ดูตารางเรียน/ครู';
  if (isCurrentStudent) {
    scheduleSubText = formatRoomDisplayByLang(currentUser);
  } else if (isStaff) {
    scheduleSubText = isEn ? 'Teacher Schedule' : 'ตารางสอนครู';
  }

  grid.innerHTML = `
    <button type="button" data-view-target="timetable" class="bg-white rounded-[20px] p-3.5 shadow-[0_4px_12px_rgba(0,0,0,0.04)] border border-gray-100 flex items-center gap-3 active:scale-98 transition text-left cursor-pointer">
      <div class="w-10 h-10 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center text-base shrink-0">
        <i class="fa-solid fa-calendar-day"></i>
      </div>
      <div class="min-w-0">
        <p class="text-[10px] font-bold text-gray-400">${isEn ? 'Schedule' : 'ตารางเรียน'}</p>
        <p class="text-xs font-black text-gray-800 truncate">${escapeHTML(scheduleSubText)}</p>
      </div>
    </button>

    <button type="button" data-view-target="portfolio" class="bg-white rounded-[20px] p-3.5 shadow-[0_4px_12px_rgba(0,0,0,0.04)] border border-gray-100 flex items-center gap-3 active:scale-98 transition text-left cursor-pointer">
      <div class="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center text-base shrink-0">
        <i class="fa-solid fa-book-open-reader"></i>
      </div>
      <div class="min-w-0">
        <p class="text-[10px] font-bold text-gray-400">${isEn ? 'Portfolio' : 'พอร์ตโฟลิโอ'}</p>
        <p class="text-xs font-black text-gray-800 truncate">${isEn ? 'TCAS Portfolio' : 'คลังพอร์ต TCAS'}</p>
      </div>
    </button>

    <button type="button" data-view-target="radio" class="bg-white rounded-[20px] p-3.5 shadow-[0_4px_12px_rgba(0,0,0,0.04)] border border-gray-100 flex items-center gap-3 active:scale-98 transition text-left cursor-pointer">
      <div class="w-10 h-10 rounded-2xl bg-purple-50 text-mstPurple flex items-center justify-center text-base shrink-0">
        <i class="fa-solid fa-music"></i>
      </div>
      <div class="min-w-0">
        <p class="text-[10px] font-bold text-gray-400">${isEn ? 'Smart Radio' : 'เสียงตามสาย'}</p>
        <p class="text-xs font-black text-gray-800 truncate">${isEn ? 'Morning Request' : 'ขอเพลงตอนเช้า'}</p>
      </div>
    </button>

    <button type="button" data-view-target="feedback" class="bg-white rounded-[20px] p-3.5 shadow-[0_4px_12px_rgba(0,0,0,0.04)] border border-gray-100 flex items-center gap-3 active:scale-98 transition text-left cursor-pointer">
      <div class="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center text-base shrink-0">
        <i class="fa-solid fa-comment-dots"></i>
      </div>
      <div class="min-w-0">
        <p class="text-[10px] font-bold text-gray-400">${isEn ? 'Student Voice' : 'รับฟังเสียงนักเรียน'}</p>
        <p class="text-xs font-black text-gray-800 truncate">${isEn ? 'Report / Track' : 'แจ้งเรื่อง/ติดตาม'}</p>
      </div>
    </button>

    <button type="button" data-view-target="evoting" class="bg-white rounded-[20px] p-3.5 shadow-[0_4px_12px_rgba(0,0,0,0.04)] border border-gray-100 flex items-center gap-3 active:scale-98 transition text-left cursor-pointer">
      <div class="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center text-base shrink-0">
        <i class="fa-solid fa-check-to-slot"></i>
      </div>
      <div class="min-w-0">
        <p class="text-[10px] font-bold text-gray-400">${isEn ? 'E-Voting' : 'ระบบลงคะแนน'}</p>
        <p class="text-xs font-black text-gray-800 truncate">${isEn ? 'Voting Booth' : 'คูหาอิเล็กทรอนิกส์'}</p>
      </div>
    </button>

    <button type="button" data-view-target="admission" class="bg-white rounded-[20px] p-3.5 shadow-[0_4px_12px_rgba(0,0,0,0.04)] border border-gray-100 flex items-center gap-3 active:scale-98 transition text-left cursor-pointer">
      <div class="w-10 h-10 rounded-2xl bg-orange-50 text-amber-600 flex items-center justify-center text-base shrink-0">
        <i class="fa-solid fa-user-graduate"></i>
      </div>
      <div class="min-w-0">
        <p class="text-[10px] font-bold text-gray-400">${isEn ? 'SC Admission' : 'รับสมัครสภาฯ'}</p>
        <p class="text-xs font-black text-gray-800 truncate">${isEn ? 'Apply / Track' : 'สมัคร/เช็กสถานะ'}</p>
      </div>
    </button>
  `;
}

// =========================================================================
// Official Digital ID Profile (AI Photo Verification + English Name)
// =========================================================================
let pendingOfficialPhotoBase64 = '';

function isOfficialProfileComplete(user) {
  if (!user || !user.std_id) return false;
  const hasPhoto = Boolean(
    user.hasOfficialPhoto ||
      (user.officialPhotoUrl &&
        (/^https?:\/\//i.test(String(user.officialPhotoUrl).trim()) ||
          String(user.officialPhotoUrl).trim().startsWith('/api/media')))
  );
  const hasEn = Boolean(
    String(user.fname_en || '').trim() && String(user.lname_en || '').trim()
  );
  return hasPhoto && hasEn;
}

function getOfficialPhotoLockInfo(user) {
  const now = new Date();
  const fallbackYear = String(
    (now.getMonth() + 1 >= 5 ? now.getFullYear() : now.getFullYear() - 1) + 543
  );
  const curAcadYear = String(user?.currentAcademicYear || fallbackYear).trim();
  const hasPhoto = Boolean(
    user?.hasOfficialPhoto ||
      (user?.officialPhotoUrl &&
        (/^https?:\/\//i.test(String(user.officialPhotoUrl).trim()) ||
          String(user.officialPhotoUrl).trim().startsWith('/api/media')))
  );
  const usedYear = String(user?.photoUpdatedYear || '').trim();
  const isLocked =
    user?.canChangeOfficialPhoto === false ||
    (hasPhoto && Boolean(usedYear) && usedYear === curAcadYear);
  const nextYear =
    String(user?.nextPhotoChangeYear || '').trim() ||
    String((Number(usedYear || curAcadYear) || 2569) + 1);

  return {
    isLocked,
    usedYear: usedYear || curAcadYear,
    nextYear,
    nextYearShort: nextYear.slice(-2),
    nextYearCE: String(Number(nextYear) - 543)
  };
}

function showPhotoLockedAlert(user) {
  const info = getOfficialPhotoLockInfo(user || currentUser || loadSavedUnifiedUser());
  const isEn = currentLang === 'en';
  triggerHaptic('medium');
  window.Swal?.fire({
    icon: 'info',
    title: isEn ? 'Photo Change Locked' : 'ยังไม่ถึงกำหนดเปลี่ยนรูปถ่าย',
    html: isEn
      ? `<div class="text-xs text-gray-600 leading-relaxed space-y-1.5">
           <p>You already updated your ID photo for academic year <b>${escapeHTML(info.usedYear)}</b> (limited to 1 change per academic year).</p>
           <p class="pt-1">Next available change: <b class="text-mstPurple">1 May ${escapeHTML(info.nextYearCE)}</b></p>
           <p class="text-[11px] text-gray-400">You can still edit your English name below. For urgent photo fixes, please contact the Student Council.</p>
         </div>`
      : `<div class="text-xs text-gray-600 leading-relaxed space-y-1.5">
           <p>คุณได้อัปเดตรูปถ่ายติดบัตรประจำปีการศึกษา <b>${escapeHTML(info.usedYear)}</b> ไปแล้ว<br>(จำกัดสิทธิ์เปลี่ยนรูปได้ปีการศึกษาละ 1 ครั้ง)</p>
           <p class="pt-1">เปลี่ยนรูปใหม่ได้อีกครั้งตั้งแต่<br><b class="text-mstPurple">1 พฤษภาคม ${escapeHTML(info.nextYear)}</b> (ปีการศึกษา ${escapeHTML(info.nextYear)})</p>
           <p class="text-[11px] text-gray-400 pt-1">ยังสามารถแก้ไขชื่อ-สกุลภาษาอังกฤษด้านล่างได้ตามปกติ<br>หากรูปผิดพลาดหรือจำเป็นต้องเปลี่ยนด่วน กรุณาติดต่อสภานักเรียน</p>
         </div>`,
    confirmButtonText: isEn ? 'Got it' : 'รับทราบ',
    confirmButtonColor: '#4C1D95',
    customClass: { popup: 'swal-glass' }
  });
}

// ครอปกลางและย่อรูปเป็นแนวตั้ง 3:4 (480x640px JPEG ~50KB) บนเครื่องผู้ใช้ก่อนส่งตรวจ AI
function preparePortraitPhotoBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ไฟล์รูปภาพไม่ถูกต้อง'));
      img.onload = () => {
        const targetW = 480;
        const targetH = 640;
        const targetRatio = targetW / targetH;
        const srcRatio = img.width / img.height;

        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;

        if (srcRatio > targetRatio) {
          sw = img.height * targetRatio;
          sx = (img.width - sw) / 2;
        } else {
          sh = img.width / targetRatio;
          sy = Math.max(0, (img.height - sh) * 0.25); // อิงด้านบนเล็กน้อยเพื่อไม่ตัดศีรษะ
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function openOfficialProfileModal() {
  const user = currentUser || loadSavedUnifiedUser();
  if (!user || !user.std_id) {
    navigateToView('connect');
    return;
  }

  pendingOfficialPhotoBase64 = '';
  const modal = document.getElementById('officialProfileModal');
  const errBox = document.getElementById('officialAiErrorBox');
  const fnInp = document.getElementById('inpOfficialFnameEn');
  const lnInp = document.getElementById('inpOfficialLnameEn');
  const previewImg = document.getElementById('officialPhotoPreview');
  const placeholder = document.getElementById('officialPhotoPlaceholder');
  const ruleText = document.getElementById('officialRoleRuleText');

  if (errBox) {
    errBox.classList.add('hidden');
    errBox.innerHTML = '';
  }
  if (fnInp) fnInp.value = user.fname_en || '';
  if (lnInp) lnInp.value = user.lname_en || '';

  if (user.officialPhotoUrl && previewImg && placeholder) {
    previewImg.src = resolveImageUrl(user.officialPhotoUrl, '/logo.webp');
    previewImg.classList.remove('hidden');
    placeholder.classList.add('hidden');
  } else if (previewImg && placeholder) {
    previewImg.src = '';
    previewImg.classList.add('hidden');
    placeholder.classList.remove('hidden');
  }

  // ปรับคำอธิบายเงื่อนไขชุดตามสถานะ (นักเรียนปัจจุบัน vs ครู/ศิษย์เก่า)
  const lvl = String(user.level || '').trim();
  const roleUpper = String(user.role || '').trim().toUpperCase();
  const isCurrentStudent =
    /^ม\.[1-6]$/.test(lvl) &&
    !['TEACHER', 'STAFF', 'ALUMNI', 'SC_ALUMNI'].includes(roleUpper);

  const isEn = currentLang === 'en';
  if (ruleText) {
    if (isEn) {
      ruleText.innerHTML = isCurrentStudent
        ? '• <b>Single front-facing portrait</b>, face clearly visible (no mask/sunglasses/filters)<br>• <b>Plain blue or light-blue background</b><br>• <b>Official school uniform</b> (white shirt with school embroidery)<br>• <b>Limited to 1 photo change per academic year</b>'
        : '• <b>Single front-facing portrait</b>, face clearly visible (no mask/sunglasses/filters)<br>• <b>Plain blue or light-blue background</b><br>• <b>Polite / formal attire</b> (for teachers, staff, and alumni)<br>• <b>Limited to 1 photo change per academic year</b>';
    } else {
      ruleText.innerHTML = isCurrentStudent
        ? '• <b>หน้าตรงคนเดียว</b> เห็นใบหน้าชัดเจน (ไม่ใส่แมสก์/แว่นดำ/ฟิลเตอร์)<br>• <b>พื้นหลังสีฟ้าหรือสีน้ำเงินเรียบ</b><br>• <b>ชุดนักเรียนโรงเรียน</b> เสื้อขาว ปักชื่อ-อักษรย่อถูกต้องตามระเบียบ<br>• <b>จำกัดสิทธิ์เปลี่ยนรูปได้ปีการศึกษาละ 1 ครั้ง</b>'
        : '• <b>หน้าตรงคนเดียว</b> เห็นใบหน้าชัดเจน (ไม่ใส่แมสก์/แว่นดำ/ฟิลเตอร์)<br>• <b>พื้นหลังสีฟ้าหรือสีน้ำเงินเรียบ</b><br>• <b>ชุดสุภาพ / ชุดทางการ</b> (อนุโลมสำหรับครู บุคลากร และศิษย์เก่า)<br>• <b>จำกัดสิทธิ์เปลี่ยนรูปได้ปีการศึกษาละ 1 ครั้ง</b>';
    }
  }

  // ตรวจสอบสิทธิ์เปลี่ยนรูปประจำปีการศึกษา (1 ครั้ง/ปีการศึกษา)
  const lockInfo = getOfficialPhotoLockInfo(user);
  const pickBtn = document.getElementById('btnPickOfficialPhoto');
  const lockBadge = document.getElementById('officialPhotoLockBadge');
  const overlayBadge =
    document.getElementById('officialPhotoOverlayBadge') ||
    pickBtn?.querySelector('span:last-of-type');
  let limitNotice = document.getElementById('officialPhotoLimitNotice');

  // สร้างกล่องแจ้งเตือนอัตโนมัติเผื่อกรณียังไม่มีใน DOM
  if (!limitNotice && pickBtn?.parentElement) {
    limitNotice = document.createElement('div');
    limitNotice.id = 'officialPhotoLimitNotice';
    limitNotice.className =
      'hidden w-full bg-amber-50 border border-amber-200/90 rounded-xl px-3 py-2.5 text-[11px] text-amber-950 font-semibold text-center leading-relaxed';
    pickBtn.parentElement.appendChild(limitNotice);
  }

  const submitLabel = document.getElementById('btnSubmitOfficialProfileLabel');
  const submitIcon = document.getElementById('btnSubmitOfficialProfileIcon');
  const ruleBox = document.getElementById('officialRoleRuleBox');

  if (pickBtn) {
    pickBtn.disabled = false; // ไม่ disable ปุ่ม เพื่อให้แตะแล้วเด้งแจ้งเหตุผลได้
    pickBtn.dataset.photoLocked = lockInfo.isLocked ? 'true' : 'false';
    pickBtn.classList.toggle('border-amber-400', lockInfo.isLocked);
    pickBtn.classList.toggle('border-solid', lockInfo.isLocked);
    pickBtn.classList.toggle('border-purple-300', !lockInfo.isLocked);
    pickBtn.classList.toggle('border-dashed', !lockInfo.isLocked);
  }

  if (lockBadge) {
    lockBadge.classList.toggle('hidden', !lockInfo.isLocked);
    lockBadge.classList.toggle('flex', lockInfo.isLocked);
  }

  if (lockInfo.isLocked) {
    if (overlayBadge) {
      overlayBadge.innerHTML = isEn
        ? `<i class="fa-solid fa-lock mr-1 text-amber-300"></i>May ${escapeHTML(lockInfo.nextYearCE)}`
        : `<i class="fa-solid fa-lock mr-1 text-amber-300"></i>เปลี่ยนได้ พ.ค. ${escapeHTML(lockInfo.nextYearShort)}`;
    }
    if (limitNotice) {
      limitNotice.innerHTML = isEn
        ? `
          <p class="font-black text-amber-900"><i class="fa-solid fa-clock mr-1 text-amber-600"></i>Photo Change Locked</p>
          <p class="mt-0.5">Next change available from <b>1 May ${escapeHTML(lockInfo.nextYearCE)}</b> (1 change/academic year)</p>
          <p class="text-[10px] text-amber-800/85 mt-0.5">You can still edit your English name below as usual.</p>
        `
        : `
          <p class="font-black text-amber-900"><i class="fa-solid fa-clock mr-1 text-amber-600"></i>ยังไม่ครบกำหนดเปลี่ยนรูปถ่าย</p>
          <p class="mt-0.5">เปลี่ยนได้อีกครั้งตั้งแต่ <b>1 พ.ค. ${escapeHTML(lockInfo.nextYear)}</b> (จำกัดปีการศึกษาละ 1 ครั้ง)</p>
          <p class="text-[10px] text-amber-800/85 mt-0.5">ยังสามารถแก้ไขชื่อ-สกุลภาษาอังกฤษด้านล่างได้ตามปกติ</p>
        `;
      limitNotice.classList.remove('hidden');
    }
    ruleBox?.classList.add('hidden');
    safeSetText(submitLabel, isEn ? 'Save English Name' : 'บันทึกชื่อ-สกุลภาษาอังกฤษ');
    if (submitIcon) submitIcon.className = 'fa-solid fa-floppy-disk text-mstYellow';
  } else {
    if (overlayBadge) {
      const hasExistingPhoto = Boolean(user.hasOfficialPhoto || user.officialPhotoUrl);
      overlayBadge.textContent = isEn
        ? (hasExistingPhoto ? 'Change' : 'Select')
        : (hasExistingPhoto ? 'เปลี่ยนรูป' : 'เลือกรูป');
    }
    limitNotice?.classList.add('hidden');
    ruleBox?.classList.remove('hidden');
    safeSetText(submitLabel, isEn ? 'Verify & Save' : 'ตรวจสอบและบันทึกข้อมูล');
    if (submitIcon) submitIcon.className = 'fa-solid fa-wand-magic-sparkles text-mstYellow';
  }

  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function closeOfficialProfileModal() {
  const modal = document.getElementById('officialProfileModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

async function submitOfficialProfileModal() {
  const user = currentUser || loadSavedUnifiedUser();
  const token = getFreshLineAccessToken();
  const fnameEn = (document.getElementById('inpOfficialFnameEn')?.value || '').trim();
  const lnameEn = (document.getElementById('inpOfficialLnameEn')?.value || '').trim();
  const errBox = document.getElementById('officialAiErrorBox');

  if (errBox) {
    errBox.classList.add('hidden');
    errBox.innerHTML = '';
  }

  const enRegex = /^[A-Za-z][A-Za-z\s'-]{1,49}$/;
  if (!enRegex.test(fnameEn) || !enRegex.test(lnameEn)) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ชื่อ-สกุลภาษาอังกฤษไม่ถูกต้อง',
      text: 'กรุณากรอกเฉพาะตัวอักษรภาษาอังกฤษ A-Z ทั้งชื่อและนามสกุล',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  if (!pendingOfficialPhotoBase64 && !user?.hasOfficialPhoto && !user?.officialPhotoUrl) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรุณาเลือกรูปถ่ายติดบัตร',
      text: 'กรุณาอัปโหลดรูปหน้าตรงพื้นหลังสีฟ้า/น้ำเงินก่อนกดบันทึก',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  showAppLoader(
    pendingOfficialPhotoBase64
      ? 'ระบบกำลังตรวจสอบความถูกต้องของรูปถ่าย...'
      : 'กำลังบันทึกชื่อ-สกุลภาษาอังกฤษ...'
  );

  try {
    const res = await fetch(`${ENV_CONFIG.ENDPOINTS.CONNECT}&t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'saveOfficialProfile',
        fname_en: fnameEn,
        lname_en: lnameEn,
        photoBase64: pendingOfficialPhotoBase64 || '',
        lineAccessToken: token
      })
    });
    const data = await res.json();
    hideAppLoader();

    if (data?.status === 'ai_rejected') {
      const c = data.checks || {};
      const row = (ok, label) =>
        `<div class="flex items-center gap-1.5 font-bold ${ok ? 'text-emerald-700' : 'text-rose-700'}">
          <i class="fa-solid ${ok ? 'fa-circle-check' : 'fa-circle-xmark'}"></i>
          <span>${label}</span>
        </div>`;

      if (errBox) {
        errBox.innerHTML = `
          <p class="font-black text-rose-900"><i class="fa-solid fa-triangle-exclamation mr-1"></i> รูปถ่ายไม่ผ่านการตรวจสอบโดยระบบ</p>
          <p class="leading-relaxed">${escapeHTML(data.message || 'กรุณาเลือกรูปใหม่ให้ตรงตามเงื่อนไข')}</p>
          <div class="grid grid-cols-2 gap-1 pt-1 text-[10.5px]">
            ${row(c.isFrontFacing, 'หน้าตรงคนเดียว')}
            ${row(c.isCleanPortrait, 'ใบหน้าชัด/ไร้ฟิลเตอร์')}
            ${row(c.isBlueBackground, 'พื้นหลังฟ้า/น้ำเงิน')}
            ${row(c.isProperAttire, 'การแต่งกายถูกระเบียบ')}
          </div>
        `;
        errBox.classList.remove('hidden');
      }
      return;
    }

    if (data?.status === 'success' && data.linkedUser) {
      pendingOfficialPhotoBase64 = '';
      saveUnifiedUser(data.linkedUser);
      closeOfficialProfileModal();
      window.Swal?.fire({
        icon: 'success',
        title: 'ผ่านการตรวจสอบเรียบร้อย!',
        text: 'อัปเดตบัตรประจำตัวดิจิทัลของคุณแล้ว',
        timer: 1800,
        showConfirmButton: false,
        customClass: { popup: 'swal-glass' }
      });
      return;
    }

    window.Swal?.fire({
      icon: 'error',
      title: 'ไม่สามารถบันทึกข้อมูลได้',
      text: data?.message || 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  } catch {
    hideAppLoader();
    window.Swal?.fire({
      icon: 'error',
      title: 'การเชื่อมต่อขัดข้อง',
      text: 'กรุณาลองใหม่อีกครั้ง',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  }
}

export function renderUserIdentityUI() {
  currentUser = loadSavedUnifiedUser();

  const headerAvatarImg = document.getElementById('headerAvatarImg');
  const greetingEl = document.getElementById('homeGreetingText');
  const roleBadgeEl = document.getElementById('homeRoleBadge');
  const nameEl = document.getElementById('homeUserName');
  const subEl = document.getElementById('homeUserSub');
  const quickActionLbl = document.getElementById('homeQuickActionLabel');

  const guestBox = document.getElementById('profileGuestBox');
  const authBox = document.getElementById('profileAuthBox');
  const footerProfileLbl = document.getElementById('footerLabelProfile');
  const footerProfileIcon = document.getElementById('footerProfileIcon');

  const connectVerifiedBox = document.getElementById('connectVerifiedBox');
  const connectUnlinkedBox = document.getElementById('connectUnlinkedBox');

  safeSetText(greetingEl, t('greeting'));
  safeSetText(roleBadgeEl, getRoleLabel(currentUser));

  if (currentUser && currentUser.std_id) {
    const fallbackAvatar = resolveDefaultAvatar(currentUser);
    const officialAvatarUrl = currentUser.officialPhotoUrl
      ? resolveImageUrl(currentUser.officialPhotoUrl, fallbackAvatar)
      : fallbackAvatar;
    if (headerAvatarImg) {
      headerAvatarImg.onerror = () => {
        headerAvatarImg.onerror = null;
        headerAvatarImg.src = fallbackAvatar;
      };
      headerAvatarImg.src = officialAvatarUrl;
    }

    // อนุโลมแสดงรูป LINE จริงเฉพาะจุดเชื่อมต่อที่แสดงคู่กับชื่อ LINE
    const lineAvatarUrl = resolveImageUrl(
      liffProfile?.pictureUrl || currentUser.linePic,
      '/logo.webp'
    );
    const connectAv = document.getElementById('connectLineAvatar');
    if (connectAv) connectAv.src = lineAvatarUrl;
    safeSetText(
      document.getElementById('connectLineName'),
      liffProfile?.displayName ||
        currentUser.lineName ||
        currentUser.fullName ||
        'LINE User'
    );

    const displayFullName = formatDisplayNameNoPrefix(currentUser);
    const enFirst = String(currentUser.fname_en || '').trim();
    const enLast = String(currentUser.lname_en || '').trim();
    const displayFullNameEn =
      enFirst && enLast
        ? `${enFirst} ${enLast}`
        : String(currentUser.fullNameEn || '').trim();
    const activeGreetingName =
      currentLang === 'en' && displayFullNameEn
        ? displayFullNameEn
        : displayFullName || `ID: ${currentUser.std_id}`;

    safeSetText(nameEl, activeGreetingName);
    const roomStr = formatRoomDisplayByLang(currentUser);
    const rawPlan = currentUser.department || currentUser.plan || '';
    const planStr = translatePlanOrDept(rawPlan);

    const profileComplete = isOfficialProfileComplete(currentUser);
    safeSetText(
      subEl,
      [roomStr, planStr].filter(Boolean).join(' • ') ||
        (currentLang === 'en' ? 'Muangsuratthani School' : 'โรงเรียนเมืองสุราษฎร์ธานี')
    );
    safeSetText(quickActionLbl, profileComplete ? t('myCardBtn') : t('incompleteCardBtn'));

    guestBox?.classList.add('hidden');
    authBox?.classList.remove('hidden');

    connectVerifiedBox?.classList.remove('hidden');
    connectUnlinkedBox?.classList.add('hidden');

    safeSetText(document.getElementById('connectValName'), activeGreetingName || '-');
    safeSetText(document.getElementById('connectValStdId'), currentUser.std_id || '-');
    const roleLbl = getRoleLabel(currentUser);
    const roleWithRoom =
      roomStr && !roleLbl.includes(roomStr)
        ? `${roleLbl} (${roomStr})`
        : roleLbl;
    safeSetText(document.getElementById('connectValRole'), roleWithRoom);
    safeSetText(document.getElementById('connectValPlan'), planStr || '-');

    safeSetText(footerProfileLbl, t('footerProfile'));
    if (footerProfileIcon) footerProfileIcon.className = 'fa-solid fa-user text-[17px]';

    const cardInfo = parseStudentCardDetails(currentUser);

    // สลับโทนสีบัตรหน้า-หลังตามสถานะผู้ใช้
    const allCardThemes = [
      'mst-card-theme-student',
      'mst-card-theme-sc',
      'mst-card-theme-sc-alumni',
      'mst-card-theme-staff',
      'mst-card-theme-alumni'
    ];
    ['idCardFront', 'idCardBack'].forEach((faceId) => {
      const faceEl = document.getElementById(faceId);
      if (!faceEl) return;
      faceEl.classList.remove(...allCardThemes);
      faceEl.classList.add(cardInfo.cardThemeClass);
    });

    // บังคับตรวจผู้ที่เชื่อมต่อบัญชีแล้ว: หากยังไม่มีรูปทางการหรือชื่อภาษาอังกฤษ ให้แสดงกล่องแจ้งอัปเดตแทนบัตร
    const incompleteGate = document.getElementById('profileIncompleteGate');
    const cardSection = document.getElementById('digitalIdCardSection');
    if (incompleteGate && cardSection) {
      incompleteGate.classList.toggle('hidden', profileComplete);
      cardSection.classList.toggle('hidden', !profileComplete);
    }

    // ใช้รูปประจำตัวจากบัตรดิจิทัลเท่านั้น (หากยังไม่มีให้ใช้ภาพตัวอักษรย่อ ห้ามใช้รูป LINE)
    const officialCardPhoto = officialAvatarUrl;
    const fullNameEnDisplay =
      currentUser.fullNameEn ||
      `${currentUser.fname_en || ''} ${currentUser.lname_en || ''}`.trim().toUpperCase() ||
      '-';

    const cardAvatar = document.getElementById('cardAvatar');
    if (cardAvatar) {
      cardAvatar.onerror = () => {
        cardAvatar.onerror = null;
        cardAvatar.src = fallbackAvatar;
      };
      cardAvatar.src = officialCardPhoto;
    }
    safeSetText(document.getElementById('cardFullName'), cardInfo.fullName);
    safeSetText(document.getElementById('cardFullNameEn'), fullNameEnDisplay);
    safeSetText(document.getElementById('cardStdId'), cardInfo.stdId);
    safeSetText(document.getElementById('cardClassPlan'), cardInfo.cardSubline);
    safeSetText(document.getElementById('cardRoleBadge'), getRoleLabel(currentUser));

    // สร้างบาร์โค้ดรหัสนักเรียน (Code 128B) ด้านหลังบัตร
    const barcodeBox = document.getElementById('cardBarcodeContainer');
    if (barcodeBox) {
      barcodeBox.innerHTML = generateCode128BSvg(cardInfo.stdId);
    }
    safeSetText(document.getElementById('cardBackCode'), cardInfo.stdId);

    // เติมข้อมูลลงกล่อง "ข้อมูลส่วนตัว" ครบทั้ง 7 รายการ (รวมชื่อ-สกุลภาษาอังกฤษ)
    safeSetText(document.getElementById('profInfoStdId'), cardInfo.stdId);
    safeSetText(document.getElementById('profInfoFullName'), cardInfo.fullName);
    safeSetText(document.getElementById('profInfoFullNameEn'), fullNameEnDisplay);
    safeSetText(document.getElementById('profInfoEduLevel'), cardInfo.educationLevel);
    safeSetText(document.getElementById('profInfoPlan'), cardInfo.studyPlan);
    safeSetText(document.getElementById('profInfoRoomType'), cardInfo.classroomType);
    safeSetText(document.getElementById('profInfoClassRoom'), cardInfo.currentStatus);
  } else {
    if (headerAvatarImg) {
      headerAvatarImg.src = '/avatars/neutral.webp';
    }
    safeSetText(nameEl, t('guestName'));
    safeSetText(subEl, t('guestSubtitle'));
    safeSetText(quickActionLbl, t('linkAccountBtn'));

    authBox?.classList.add('hidden');
    guestBox?.classList.remove('hidden');

    connectVerifiedBox?.classList.add('hidden');
    connectUnlinkedBox?.classList.remove('hidden');

    safeSetText(footerProfileLbl, t('footerLogin'));
    if (footerProfileIcon) {
      footerProfileIcon.className = 'fa-solid fa-right-to-bracket text-[17px]';
    }
  }

  renderProfileShortcutsGrid();

  // แปลปุ่มตรวจสอบสถานะและสลับบัญชี (รองรับทั้งแบบมี ID และไม่มี ID ใน HTML)
  const officialBtnLabel = document.getElementById('profUpdateOfficialLabel');
  if (officialBtnLabel && currentUser) {
    const lockInfo = getOfficialPhotoLockInfo(currentUser);
    if (lockInfo.isLocked) {
      safeSetText(
        officialBtnLabel,
        currentLang === 'en'
          ? `Edit English Name (Photo locked until May ${lockInfo.nextYearCE})`
          : `แก้ไขชื่ออังกฤษ (เปลี่ยนรูปได้ 1 พ.ค. ${lockInfo.nextYearShort})`
      );
    } else {
      safeSetText(officialBtnLabel, t('profUpdateOfficial'));
    }
  }

  const manageSpan =
    document.getElementById('profManageConnectLabel') ||
    document.querySelector('#btnManageConnectAccount span span:last-child');
  const logoutSpan =
    document.getElementById('profLogoutLabel') ||
    document.querySelector('#btnProfileLogout span span:last-child');
  safeSetText(manageSpan, t('profManageConnect'));
  safeSetText(logoutSpan, t('profLogout'));
}

function promptUnlinkAccount() {
  const isEn = currentLang === 'en';
  window.Swal?.fire({
    icon: 'warning',
    title: isEn ? 'Switch / Unlink Account?' : 'สลับบัญชี / ยกเลิกการเชื่อมต่อบัญชี?',
    text: isEn
      ? 'Do you want to unlink your LINE account from the current ID? (You will need to verify via email OTP again to relink.)'
      : 'ต้องการยกเลิกการเชื่อมต่อบัญชี LINE กับรหัสปัจจุบันหรือไม่ (หากเชื่อมต่อใหม่ต้องยืนยัน OTP ทางอีเมลอีกครั้ง)',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: isEn ? 'Confirm Unlink' : 'ยืนยันยกเลิก',
    cancelButtonText: isEn ? 'Cancel' : 'ปิด',
    customClass: { popup: 'swal-glass' }
  }).then(async (res) => {
    if (res.isConfirmed) {
      showAppLoader(isEn ? 'Unlinking account...' : 'กำลังยกเลิกการเชื่อมต่อบัญชี...');
      try {
        await fetch(`${ENV_CONFIG.ENDPOINTS.CONNECT}&t=${Date.now()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'unlinkLineAccount',
            lineAccessToken: getFreshLineAccessToken()
          })
        });
      } catch {
        // Ignore network error
      }
      clearUnifiedUser();
      switchConnectMode('student');
      hideAppLoader();
    }
  });
}

function buildActionDataset(item) {
  const label = currentLang === 'en' ? item.en : item.th;
  if (item.viewTarget) {
    return `data-view-target="${escapeHTML(item.viewTarget)}" data-view-title="${escapeHTML(label)}"`;
  }
  if (item.externalUrl) {
    return `data-external-url="${escapeHTML(item.externalUrl)}"`;
  }
  return '';
}

function renderQuickMenuGrid() {
  const grid = document.getElementById('quickMenuGrid');
  if (!grid) return;

  grid.innerHTML = QUICK_MENU_ITEMS.map((item) => {
    const label = currentLang === 'en' ? item.en : item.th;
    const badgeHtml = item.badge
      ? `<span class="absolute -top-1 -right-1 bg-mstPurple text-white text-[8px] font-bold px-1.5 py-0.2 rounded-full">${escapeHTML(item.badge)}</span>`
      : '';
    const actionAttrs = buildActionDataset(item);

    return `
      <button type="button" ${actionAttrs} class="flex flex-col items-center gap-1.5 py-1 rounded-2xl hover:bg-zinc-50 active:scale-95 transition cursor-pointer">
        <div class="relative flex h-12 w-12 items-center justify-center rounded-2xl shadow-2xs" style="background-color: ${item.bg}; color: ${item.color};">
          ${badgeHtml}
          <i class="${escapeHTML(item.icon)} text-lg"></i>
        </div>
        <span class="text-[11px] font-extrabold text-gray-800 tracking-tight whitespace-nowrap text-center">${escapeHTML(label)}</span>
      </button>
    `;
  }).join('');
}

function renderAllServicesMenu() {
  const container = document.getElementById('menuCategoriesContainer');
  if (!container) return;

  const kw = (document.getElementById('serviceSearchInput')?.value || '')
    .trim()
    .toLowerCase();
  const clearBtn = document.getElementById('btnClearServiceSearch');
  if (clearBtn) {
    clearBtn.classList.toggle('hidden', !kw);
    clearBtn.classList.toggle('flex', Boolean(kw));
  }

  const catOrder = ['councilServices', 'academic', 'wellbeing', 'directory'];
  const catNames = (I18N[currentLang] || I18N.th).categories;
  const htmlParts = [];

  catOrder.forEach((catKey) => {
    const items = ALL_SERVICES.filter((s) => {
      if (s.cat !== catKey) return false;
      if (!kw) return true;
      const hay = `${s.th} ${s.en} ${s.subTh} ${s.subEn}`.toLowerCase();
      return hay.includes(kw);
    });

    if (items.length === 0) return;

    const cardsHtml = items
      .map((s) => {
        const title = currentLang === 'en' ? s.en : s.th;
        const sub = currentLang === 'en' ? s.subEn : s.subTh;
        const badgeHtml = s.badge
          ? `<span class="ml-1.5 bg-mstPurple text-white text-[9px] font-bold px-2 py-0.5 rounded-full shrink-0">${escapeHTML(s.badge)}</span>`
          : '';
        const actionAttrs = buildActionDataset(s);

        return `
          <button type="button" ${actionAttrs} class="w-full bg-white rounded-[20px] p-3.5 shadow-[0_2px_10px_rgba(0,0,0,0.03)] border border-zinc-200/80 flex items-center gap-3.5 text-left active:scale-[0.99] transition cursor-pointer">
            <div class="w-11 h-11 rounded-2xl flex items-center justify-center text-base shrink-0" style="background-color: ${s.bg}; color: ${s.color};">
              <i class="${escapeHTML(s.icon)}"></i>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center">
                <p class="text-xs font-extrabold text-gray-900 truncate">${escapeHTML(title)}</p>
                ${badgeHtml}
              </div>
              <p class="text-[11px] font-medium text-gray-500 truncate mt-0.5">${escapeHTML(sub)}</p>
            </div>
            <i class="fa-solid fa-chevron-right text-[11px] text-gray-300 shrink-0"></i>
          </button>
        `;
      })
      .join('');

    htmlParts.push(`
      <div class="space-y-2.5">
        <h3 class="text-xs font-bold text-mstPurple tracking-normal px-1 flex items-center gap-2">
          <span>${escapeHTML(catNames[catKey] || catKey)}</span>
          <span class="h-px flex-1 bg-zinc-200/80"></span>
        </h3>
        <div class="space-y-2">${cardsHtml}</div>
      </div>
    `);
  });

  container.innerHTML =
    htmlParts.length > 0
      ? htmlParts.join('')
      : `<div class="bg-white rounded-[20px] p-8 text-center border border-gray-100"><p class="text-xs font-bold text-gray-400">ไม่พบบริการที่ตรงกับคำค้นหา</p></div>`;
}

function renderSchoolPagesViewGrid() {
  const grid = document.getElementById('schoolPagesGrid');
  if (!grid) return;

  grid.innerHTML = SCHOOL_FACEBOOK_PAGES.map((p) => {
    const label = currentLang === 'en' ? p.en : p.th;
    return `
      <a href="${escapeHTML(p.url)}" target="_blank" rel="noopener noreferrer" class="bg-white border border-gray-100 rounded-[20px] p-4 text-center shadow-[0_2px_8px_rgba(0,0,0,0.04)] hover:border-blue-300 active:scale-95 transition flex flex-col items-center justify-center gap-2.5 min-h-[108px]">
        <div class="w-11 h-11 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center text-lg">
          <i class="${escapeHTML(p.icon)}"></i>
        </div>
        <span class="font-extrabold text-gray-800 text-xs leading-tight">${escapeHTML(label)}</span>
      </a>
    `;
  }).join('');
}

let activeNewsIdx = null;

function extractExternalPostUrl(item) {
  if (!item) return '';
  if (item.externalUrl && /^https?:\/\//i.test(String(item.externalUrl).trim())) {
    return String(item.externalUrl).trim();
  }
  const rawContent = String(item.content || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();
  const socialMatch = rawContent.match(
    /https?:\/\/(?:www\.|m\.)?(?:instagram\.com|instagr\.am|facebook\.com|fb\.watch|fb\.com)\/[^\s"'<>]+/i
  );
  if (socialMatch) return socialMatch[0];
  if (/^https?:\/\/[^\s"'<>]+$/i.test(rawContent)) return rawContent;
  return '';
}

function translateNewsCategory(rawCat, extUrl = '') {
  const cat = String(rawCat || 'ข่าวสาร').trim();
  if (/instagram\.com|instagr\.am/i.test(extUrl) || cat.toLowerCase() === 'instagram') {
    return 'Instagram';
  }
  if (/facebook\.com|fb\.watch|fb\.com/i.test(extUrl) || cat.toLowerCase() === 'facebook') {
    return 'Facebook';
  }
  if (currentLang !== 'en') return cat;
  const map = {
    'ข่าวสาร': 'News',
    'ข่าวสารทั่วไป': 'News',
    'กิจกรรม': 'Activity',
    'กิจกรรม / โครงการ': 'Activity',
    'ประกาศ': 'Announcement',
    'ประกาศด่วน': 'Urgent Notice'
  };
  return map[cat] || cat;
}

function getNewsCategoryBadgeStyle(rawCat, extUrl = '') {
  const cat = String(rawCat || 'ข่าวสาร').trim();
  if (/instagram\.com|instagr\.am/i.test(extUrl) || cat.toLowerCase() === 'instagram') {
    return 'bg-gradient-to-r from-pink-500 to-rose-500 text-white';
  }
  if (/facebook\.com|fb\.watch|fb\.com/i.test(extUrl) || cat.toLowerCase() === 'facebook') {
    return 'bg-blue-600 text-white';
  }
  if (cat.includes('ประกาศ')) {
    return 'bg-rose-50 text-rose-600 border border-rose-200/70';
  }
  if (cat.includes('กิจกรรม')) {
    return 'bg-amber-50 text-amber-700 border border-amber-200/70';
  }
  return 'bg-purple-50 text-mstPurple border border-purple-200/70';
}

function buildNewsCardHtml(n, idx) {
  const imgSrc = escapeHTML(resolveImageUrl(n.image, '/logo.webp'));
  const dObj = new Date(n.date);
  const dateStr = !Number.isNaN(dObj.getTime())
    ? dObj.toLocaleDateString(currentLang === 'en' ? 'en-US' : 'th-TH', {
        day: 'numeric',
        month: 'short',
        year: '2-digit'
      })
    : escapeHTML(n.date || '');
  const extUrl = extractExternalPostUrl(n);
  const plainDesc = String(n.content || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/[^\s]+/gi, '')
    .trim();
  const catLabel = escapeHTML(translateNewsCategory(n.category, extUrl));
  const badgeStyle = getNewsCategoryBadgeStyle(n.category, extUrl);

  return `
    <article data-news-idx="${idx}" class="bg-white rounded-[20px] p-3 shadow-[0_2px_8px_rgba(0,0,0,0.04)] border border-gray-100 flex items-center gap-3.5 cursor-pointer active:scale-[0.99] transition">
      <img src="${imgSrc}" alt="" referrerpolicy="no-referrer" class="w-16 h-16 rounded-2xl object-cover bg-slate-100 shrink-0 border border-gray-100">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5 mb-0.5">
          <span class="text-[9px] font-black px-2 py-0.5 rounded-md ${badgeStyle}">${catLabel}</span>
          <span class="text-[10px] font-semibold text-gray-400">${dateStr}</span>
        </div>
        <h3 class="text-xs font-extrabold text-gray-900 line-clamp-1">${escapeHTML(n.title)}</h3>
        <p class="text-[11px] text-gray-500 line-clamp-1 mt-0.5">${escapeHTML(plainDesc)}</p>
      </div>
      <i class="fa-solid ${extUrl ? 'fa-arrow-up-right-from-square text-mstPurple' : 'fa-chevron-right text-gray-300'} text-[10px] shrink-0 pr-1"></i>
    </article>
  `;
}

function renderPortalProjectsAndNews() {
  const projBox = document.getElementById('homeProjectsList');
  const projSec = document.getElementById('homeProjectsSection');
  const allProjBox = document.getElementById('allProjectsContainer');

  const getStepBadgeClass = (step) => {
    if (step === 'Plan') return 'bg-zinc-100 text-zinc-600';
    if (step === 'Do') return 'bg-sky-50 text-sky-700';
    if (step === 'Check') return 'bg-amber-50 text-amber-700';
    if (step === 'Act') return 'bg-emerald-50 text-emerald-700';
    return 'bg-zinc-100 text-zinc-700';
  };

  if (projBox && projSec) {
    if (!portalProjectsList || portalProjectsList.length === 0) {
      projSec.classList.add('hidden');
    } else {
      projSec.classList.remove('hidden');
      projBox.innerHTML = portalProjectsList
        .slice(0, 5)
        .map((p) => {
          const pct = Math.min(100, Math.max(0, Number(p.progress) || 0));
          const stepCls = getStepBadgeClass(p.step);
          return `
            <div data-view-target="projects" class="w-60 shrink-0 bg-white rounded-[22px] p-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)] border border-zinc-200/80 flex flex-col justify-between gap-3 cursor-pointer active:scale-[0.98] transition">
              <div class="flex items-start justify-between gap-2">
                <p class="text-xs font-semibold text-zinc-900 line-clamp-1">${escapeHTML(p.title)}</p>
                <span class="text-[10px] font-semibold px-2.5 py-0.5 rounded-full shrink-0 ${stepCls}">${escapeHTML(p.step || 'PDCA')}</span>
              </div>
              <div>
                <div class="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                  <div class="h-full bg-mstPurple rounded-full transition-all duration-500" style="width: ${pct}%;"></div>
                </div>
                <div class="flex justify-between text-[10.5px] text-zinc-400 mt-1.5">
                  <span>${escapeHTML(t('progressLabel'))}</span>
                  <span class="text-zinc-900 font-bold tabular-nums">${pct}%</span>
                </div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  if (allProjBox) {
    allProjBox.innerHTML =
      portalProjectsList && portalProjectsList.length > 0
        ? portalProjectsList
            .map((p) => {
              const pct = Math.min(100, Math.max(0, Number(p.progress) || 0));
              const stepCls = getStepBadgeClass(p.step);
              return `
                <div class="bg-white rounded-[22px] p-4 sm:p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] border border-zinc-200/80 space-y-3.5">
                  <div class="flex items-start justify-between gap-3">
                    <h3 class="text-[13px] font-semibold text-zinc-900 leading-snug">${escapeHTML(p.title)}</h3>
                    <span class="text-[10.5px] font-semibold px-2.5 py-0.5 rounded-full shrink-0 ${stepCls}">${escapeHTML(p.step || 'PDCA')}</span>
                  </div>
                  <div>
                    <div class="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                      <div class="h-full bg-mstPurple rounded-full transition-all duration-500" style="width: ${pct}%;"></div>
                    </div>
                    <div class="flex justify-between text-[11px] text-zinc-400 mt-2">
                      <span>${escapeHTML(t('progressFullLabel'))}</span>
                      <span class="text-zinc-900 font-bold tabular-nums">${pct}%</span>
                    </div>
                  </div>
                </div>
              `;
            })
            .join('')
        : `<div class="bg-white rounded-[22px] p-8 text-center border border-zinc-200/80 text-xs font-medium text-zinc-400">${escapeHTML(t('noProjects'))}</div>`;
  }

  const newsBox = document.getElementById('homeNewsList');
  const allNewsBox = document.getElementById('allNewsContainer');

  if (newsBox) {
    const isEn = currentLang === 'en';
    newsBox.innerHTML =
      portalNewsList && portalNewsList.length > 0
        ? portalNewsList
            .slice(0, 8)
            .map((n, idx) => {
              const imgSrc = escapeHTML(resolveImageUrl(n.image, '/logo.webp'));
              const dObj = new Date(n.date);
              const dateStr = !Number.isNaN(dObj.getTime())
                ? dObj.toLocaleDateString(isEn ? 'en-US' : 'th-TH', {
                    day: 'numeric',
                    month: 'short',
                    year: '2-digit'
                  })
                : escapeHTML(n.date || '');
              const extUrl = extractExternalPostUrl(n);
              const catName = translateNewsCategory(n.category, extUrl);
              const catIcon =
                catName === 'Instagram'
                  ? '<i class="fa-brands fa-instagram mr-1"></i>'
                  : catName === 'Facebook'
                    ? '<i class="fa-brands fa-facebook-f mr-1"></i>'
                    : '';
              const badgeBg =
                catName === 'Instagram'
                  ? 'bg-gradient-to-r from-pink-500 via-rose-500 to-amber-500 text-white'
                  : catName === 'Facebook'
                    ? 'bg-[#1877F2] text-white'
                    : 'bg-zinc-900/80 backdrop-blur-md text-white';
              const isNew = idx < 2;

              return `
                <article data-news-idx="${idx}" class="w-[236px] shrink-0 bg-white rounded-[22px] overflow-hidden shadow-[0_2px_12px_rgba(0,0,0,0.03)] border border-zinc-200/80 flex flex-col justify-between cursor-pointer active:scale-[0.98] transition">
                  <div class="relative h-32 w-full bg-zinc-100 overflow-hidden">
                    <img src="${imgSrc}" alt="" referrerpolicy="no-referrer" class="w-full h-full object-cover">
                    <span class="absolute top-2.5 left-2.5 ${badgeBg} text-[10px] font-semibold px-2.5 py-0.5 rounded-full flex items-center">
                      ${catIcon}${escapeHTML(catName)}
                    </span>
                    ${
                      isNew
                        ? '<span class="absolute top-2.5 right-2.5 bg-mstPurple text-white text-[9px] font-bold px-2 py-0.5 rounded-full">NEW</span>'
                        : ''
                    }
                  </div>
                  <div class="p-3.5 flex-1 flex flex-col justify-between space-y-2.5">
                    <div>
                      <p class="text-[10.5px] font-medium text-zinc-400">${dateStr}</p>
                      <h3 class="text-xs font-bold text-zinc-900 line-clamp-2 leading-snug mt-0.5 min-h-[2.25rem]">${escapeHTML(n.title)}</h3>
                      <p class="text-[10.5px] font-medium text-zinc-400 truncate mt-1">
                        ${isEn ? 'MST Student Council' : 'คณะกรรมการสภานักเรียน'}
                      </p>
                    </div>
                    <div class="flex justify-end pt-1">
                      <span class="bg-zinc-100 text-zinc-800 text-[10px] font-semibold px-3 py-1 rounded-full transition flex items-center gap-1">
                        <span>${isEn ? 'View details' : 'ดูรายละเอียด'}</span>
                        ${extUrl ? '<i class="fa-solid fa-arrow-up-right-from-square text-[8.5px] text-mstPurple"></i>' : ''}
                      </span>
                    </div>
                  </div>
                </article>
              `;
            })
            .join('')
        : `<div class="w-full bg-white rounded-[22px] p-6 text-center border border-zinc-200/80 text-xs font-medium text-zinc-400">${escapeHTML(t('noNews'))}</div>`;
  }

  if (allNewsBox) {
    allNewsBox.innerHTML =
      portalNewsList && portalNewsList.length > 0
        ? portalNewsList.map((n, idx) => buildNewsCardHtml(n, idx)).join('')
        : `<div class="bg-white rounded-[20px] p-8 text-center border border-gray-100 text-xs font-bold text-gray-400">${escapeHTML(t('noNews'))}</div>`;
  }
}

function translateNativeGateScreens() {
  const dict = I18N[currentLang] || I18N.th;
  [
    'tt_gateScreen',
    'rd_gateScreen',
    'pf_gateScreen',
    'fb_gateScreen',
    'ev_gateScreen',
    'adm_gateScreen'
  ].forEach((gateId) => {
    const gate = document.getElementById(gateId);
    if (!gate) return;

    const subEl = gate.querySelector('h2 + p');
    if (subEl && dict.gateSubtitles?.[gateId]) {
      safeSetText(subEl, dict.gateSubtitles[gateId]);
    }

    const connectCard =
      gate.querySelector('button[id$="btnGoConnect"]')?.closest('.rounded-2xl') || gate;
    const badges = connectCard.querySelectorAll('.rounded-full');
    if (gateId === 'adm_gateScreen') {
      if (badges.length >= 1) {
        safeSetText(badges[0], currentLang === 'en' ? 'M.4 Students' : 'นักเรียน ม.4');
      }
    } else {
      if (badges.length >= 1) safeSetText(badges[0], t('roleStudent'));
      if (badges.length >= 2) safeSetText(badges[1], t('roleStaff'));
      if (badges.length >= 3) safeSetText(badges[2], t('roleAlumni'));
    }

    const descEl = connectCard.querySelector('p.leading-relaxed');
    if (descEl) descEl.innerHTML = dict.gateDesc;

    const connectBtn = gate.querySelector('button[id$="btnGoConnect"]');
    if (connectBtn) {
      connectBtn.innerHTML = `<i class="fa-solid fa-id-card text-mstYellow"></i> ${escapeHTML(dict.gateConnectBtn)}`;
    }

    const extBtn = gate.querySelector(
      'button[id$="btnGoExternalFeedback"], button#fb_btnOpenExtReg'
    );
    if (extBtn) {
      extBtn.innerHTML = `<i class="fa-solid fa-users text-mstPurple"></i> ${escapeHTML(dict.gateExternalBtn)}`;
    }
  });
}

function openNewsDetailView(idx) {
  const item = portalNewsList[idx];
  if (!item) return;

  // หากเป็นข่าวจากโพสต์ Instagram / Facebook ให้เด้งไปเปิดโพสต์ต้นฉบับทันที
  const extPostUrl = extractExternalPostUrl(item);
  if (extPostUrl) {
    triggerHaptic('light');
    window.open(extPostUrl, '_blank', 'noopener,noreferrer');
    return;
  }

  activeNewsIdx = idx;

  const imgEl = document.getElementById('newsDetailImg');
  if (imgEl) imgEl.src = resolveImageUrl(item.image, '/logo.webp');

  safeSetText(
    document.getElementById('newsDetailBadge'),
    translateNewsCategory(item.category)
  );
  const dObj = new Date(item.date);
  safeSetText(
    document.getElementById('newsDetailDate'),
    !Number.isNaN(dObj.getTime())
      ? dObj.toLocaleDateString(currentLang === 'en' ? 'en-US' : 'th-TH', {
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        })
      : item.date || ''
  );
  safeSetText(document.getElementById('newsDetailTitle'), item.title || '');
  safeSetText(
    document.getElementById('newsDetailBody'),
    String(item.content || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
      .trim()
  );

  navigateToView('news-detail');
}

function handleActionElement(targetEl) {
  if (!targetEl) return;

  const viewTarget = targetEl.dataset.viewTarget;
  if (viewTarget) {
    navigateToView(viewTarget);
    return;
  }

  const extUrl = String(targetEl.dataset.externalUrl || '').trim();
  if (extUrl && /^https?:\/\//i.test(extUrl)) {
    triggerHaptic('light');
    window.location.href = extUrl;
  }
}

function applyAllTranslations() {
  updateLanguageToggleUI();
  renderUserIdentityUI();
  renderQuickMenuGrid();
  renderAllServicesMenu();
  renderSchoolPagesViewGrid();
  renderPortalProjectsAndNews();
  translateNativeGateScreens();

  const bannerSlides = document.querySelectorAll('#heroBannerSlides > div');
  const bannerDicts = (I18N[currentLang] || I18N.th).banners || [];
  bannerSlides.forEach((slide, idx) => {
    const bData = bannerDicts[idx];
    if (!bData) return;
    const hEl = slide.querySelector('h2, h3');
    const pEl = slide.querySelector('p');
    if (hEl) safeSetText(hEl, bData.title);
    if (pEl) safeSetText(pEl, bData.desc);
  });

  safeSetText(document.getElementById('homeQuickMenuTitle'), t('quickMenuTitle'));
  safeSetText(document.getElementById('homeSeeAllMenuLabel'), t('seeAll'));

  const projTitleEl = document.getElementById('homeProjectsTitle');
  if (projTitleEl) {
    projTitleEl.innerHTML = `<i class="fa-solid fa-diagram-project text-mstPurple text-xs"></i> ${escapeHTML(t('projectsTitle'))}`;
  }
  safeSetText(document.getElementById('homeProjectsMore'), t('seeAll'));

  const newsTitleEl = document.getElementById('homeNewsTitle');
  if (newsTitleEl) {
    newsTitleEl.innerHTML = `<i class="fa-solid fa-bullhorn text-amber-500 text-xs"></i> ${escapeHTML(t('newsTitle'))}`;
  }
  safeSetText(document.getElementById('homeNewsMore'), t('seeAll'));

  safeSetText(document.getElementById('menuPageTitle'), t('menuPageTitle'));
  safeSetText(document.getElementById('menuPageSubtitle'), t('menuPageSubtitle'));
  const searchInp = document.getElementById('serviceSearchInput');
  if (searchInp) searchInp.placeholder = t('searchPlaceholder');

  safeSetText(document.getElementById('topCardSchedule'), t('topSchedule'));
  safeSetText(document.getElementById('topCardRadio'), t('topRadio'));
  safeSetText(document.getElementById('topCardFeedback'), t('topFeedback'));

  safeSetText(document.getElementById('footerLabelHome'), t('footerHome'));
  safeSetText(document.getElementById('footerLabelMenu'), t('footerMenu'));

  safeSetText(document.getElementById('guestTitle'), t('guestTitle'));
  safeSetText(document.getElementById('guestSubtitle'), t('guestSub'));
  safeSetText(document.getElementById('guestIntro'), t('guestIntro'));
  safeSetText(document.getElementById('guestLoginBtnText'), t('guestLoginBtn'));
  safeSetText(document.getElementById('guestLoginNote'), t('guestLoginNote'));
  safeSetText(document.getElementById('guestWebTitle'), t('guestWebTitle'));
  safeSetText(document.getElementById('guestWebSub'), t('guestWebSub'));
  safeSetText(document.getElementById('guestPagesTitle'), t('guestPagesTitle'));
  safeSetText(document.getElementById('guestPagesSub'), t('guestPagesSub'));
  safeSetText(document.getElementById('guestHintText'), t('guestHint'));

  const contactCard = document.querySelector('#view-profile > div:last-child');
  if (contactCard) {
    const cTitle = contactCard.querySelector('p:first-of-type');
    const cHint = contactCard.querySelector('p:nth-of-type(2)');
    if (cTitle) {
      cTitle.innerHTML = `<i class="fa-solid fa-headset text-amber-500"></i> ${escapeHTML(t('contactTitle'))}`;
    }
    if (cHint) {
      cHint.innerHTML = (I18N[currentLang] || I18N.th).contactHintHtml;
    }
    let legalBar = document.getElementById('profileLegalLinksBar');
    if (!legalBar) {
      legalBar = document.createElement('div');
      legalBar.id = 'profileLegalLinksBar';
      contactCard.appendChild(legalBar);
    }
    legalBar.innerHTML = buildGlobalFooterHtml({ lang: currentLang, compact: true });
  }

  safeSetText(document.getElementById('profilePageTitle'), t('profileTitle'));
  safeSetText(document.getElementById('profilePageSubtitle'), t('profileSub'));
  safeSetText(document.getElementById('tapFlipFrontLabel'), t('tapFlip'));

  // แปลกล่องแจ้งอัปเดตบัตร (#profileIncompleteGate) และ Modal อัปเดตบัตร (#officialProfileModal)
  safeSetText(document.getElementById('profileIncompleteTitle'), t('incompleteTitle'));
  const incDescEl = document.getElementById('profileIncompleteDesc');
  if (incDescEl) incDescEl.innerHTML = t('incompleteDescHtml');
  safeSetText(document.getElementById('profileIncompleteBtnLabel'), t('incompleteGateBtn'));

  safeSetText(document.getElementById('officialModalTitle'), t('officialModalTitle'));
  const ruleTitleEl = document.getElementById('officialRoleRuleTitle');
  if (ruleTitleEl) {
    ruleTitleEl.innerHTML = `<i class="fa-solid fa-circle-info mr-1"></i> ${escapeHTML(t('officialRuleTitle'))}`;
  }
  const phLblEl = document.getElementById('officialPhotoPlaceholderLabel');
  if (phLblEl) phLblEl.innerHTML = t('officialPlaceholderHtml');
  safeSetText(document.getElementById('lblOfficialFnameEn'), t('officialFnameLbl'));
  safeSetText(document.getElementById('lblOfficialLnameEn'), t('officialLnameLbl'));
  const offFn = document.getElementById('inpOfficialFnameEn');
  const offLn = document.getElementById('inpOfficialLnameEn');
  if (offFn) offFn.placeholder = t('officialFnamePh');
  if (offLn) offLn.placeholder = t('officialLnamePh');

  safeSetText(
    document.querySelector('#view-pages h1, #view-pages h2'),
    t('pagesViewTitle')
  );
  safeSetText(document.querySelector('#view-pages p'), t('pagesViewSub'));

  safeSetText(
    document.querySelector('#view-projects h1, #view-projects h2'),
    t('projectsTitle')
  );
  safeSetText(document.querySelector('#view-projects h2 + p'), t('projectsSub'));

  safeSetText(
    document.querySelector('#view-news-list h1, #view-news-list h2'),
    t('newsTitle')
  );
  safeSetText(document.querySelector('#view-news-list p'), t('newsSub'));

  safeSetText(
    document.querySelector('#view-behavior h1, #view-behavior h2'),
    t('behaviorViewTitle')
  );
  safeSetText(
    document.querySelector('#view-behavior > div:first-child > p'),
    t('behaviorViewSub')
  );
  safeSetText(
    document.querySelector('#view-behavior h3'),
    t('behaviorCardTitle')
  );
  safeSetText(
    document.querySelector('#view-behavior h3 + p'),
    t('behaviorCardDesc')
  );

  const behaviorLinks = document.querySelectorAll('#view-behavior a');
  if (behaviorLinks[0]) {
    const pEls = behaviorLinks[0].querySelectorAll('p');
    if (pEls[0]) safeSetText(pEls[0], t('behaviorIosTitle'));
    if (pEls[1]) safeSetText(pEls[1], t('behaviorIosSub'));
  }
  if (behaviorLinks[1]) {
    const pEls = behaviorLinks[1].querySelectorAll('p');
    if (pEls[0]) safeSetText(pEls[0], t('behaviorAndroidTitle'));
    if (pEls[1]) safeSetText(pEls[1], t('behaviorAndroidSub'));
  }

  // อัปเดตป้ายหมวดหมู่และวันที่ในหน้าอ่านข่าวทันทีหากสลับภาษาขณะเปิดอ่านข่าวอยู่
  if (activeNewsIdx !== null && portalNewsList[activeNewsIdx]) {
    const activeItem = portalNewsList[activeNewsIdx];
    safeSetText(
      document.getElementById('newsDetailBadge'),
      translateNewsCategory(activeItem.category)
    );
    const dObj = new Date(activeItem.date);
    if (!Number.isNaN(dObj.getTime())) {
      safeSetText(
        document.getElementById('newsDetailDate'),
        dObj.toLocaleDateString(currentLang === 'en' ? 'en-US' : 'th-TH', {
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        })
      );
    }
  }

  document.querySelectorAll('[data-i18n="home.openService"]').forEach((el) => {
    safeSetText(el, t('openService'));
  });

  safeSetText(document.getElementById('tapFlipBackLabel'), t('tapFlipBack'));
  safeSetText(document.getElementById('cardBackDesc'), t('cardBackDesc'));
  safeSetText(document.getElementById('btnExpandIdCardLabel'), t('expandCardBtn'));
  safeSetText(document.getElementById('expandFlipBtnLabel'), t('modalFlipBtn'));
  safeSetText(document.getElementById('expandCloseBtnLabel'), t('modalCloseBtn'));

  const profInfoTitleSpan = document.querySelector('#profInfoTitle span:last-child');
  safeSetText(profInfoTitleSpan, t('infoSheetTitle'));
  safeSetText(document.getElementById('profInfoLblStdId'), t('infoLblStdId'));
  safeSetText(document.getElementById('profInfoLblFullName'), t('infoLblFullName'));
  safeSetText(document.getElementById('profInfoLblFullNameEn'), t('infoLblFullNameEn'));
  safeSetText(document.getElementById('profInfoLblEduLevel'), t('infoLblEduLevel'));
  safeSetText(document.getElementById('profInfoLblPlan'), t('infoLblPlan'));
  safeSetText(document.getElementById('profInfoLblRoomType'), t('infoLblRoomType'));
  safeSetText(document.getElementById('profInfoLblClass'), t('infoLblClass'));

  safeSetText(document.getElementById('profShortLblSchedule'), t('profShortSchedule'));
  safeSetText(document.getElementById('profShortLblPortfolio'), t('profShortPortfolio'));
  safeSetText(document.getElementById('profShortSubPortfolio'), t('profShortPortfolioSub'));
  safeSetText(document.getElementById('profShortLblRadio'), t('profShortRadio'));
  safeSetText(document.getElementById('profShortSubRadio'), t('profShortRadioSub'));
  safeSetText(document.getElementById('profShortLblFeedback'), t('profShortFeedback'));
  safeSetText(document.getElementById('profShortSubFeedback'), t('profShortFeedbackSub'));

  safeSetText(document.getElementById('profManageConnectLabel'), t('profManageConnect'));
  safeSetText(document.getElementById('profLogoutLabel'), t('profLogout'));

  safeSetText(document.getElementById('connectVerifiedTitle'), t('connectVerifiedTitle'));
  safeSetText(document.getElementById('connectVerifiedSub'), t('connectVerifiedSub'));
  safeSetText(document.getElementById('connectLblName'), t('connectLblName'));
  safeSetText(document.getElementById('connectLblStdId'), t('connectLblStdId'));
  safeSetText(document.getElementById('connectLblRole'), t('connectLblRole'));
  safeSetText(document.getElementById('connectLblPlan'), t('connectLblPlan'));
  safeSetText(document.getElementById('connectBtnOpenCard'), t('connectBtnOpenCard'));
  safeSetText(document.getElementById('connectBtnUnlink'), t('profLogout'));

  safeSetText(document.getElementById('connectOtpTitle'), t('connectOtpTitle'));
  safeSetText(document.getElementById('connectOtpSub'), t('connectOtpSub'));
  safeSetText(document.getElementById('connectTab_student'), t('connectTabStudent'));
  safeSetText(document.getElementById('connectTab_staff'), t('connectTabStaff'));
  safeSetText(document.getElementById('connectTab_alumni'), t('connectTabAlumni'));
  safeSetText(document.getElementById('lblConnectStudentEmail'), t('connectStudentEmailLbl'));
  const stuEmailInp = document.getElementById('inpConnectStudentEmail');
  if (stuEmailInp) stuEmailInp.placeholder = t('connectStudentEmailPh');
  safeSetText(document.getElementById('lblConnectPdpaStudent'), t('connectPdpaText'));
  safeSetText(document.getElementById('txtBtnReqStudentOtp'), t('connectReqOtpBtn'));

  // แจ้งเตือนทุกโมดูลย่อย (เช่น ตารางเรียน) ให้เปลี่ยนภาษาตามทันที
  window.dispatchEvent(
    new CustomEvent('mstsc:lang-change', { detail: { lang: currentLang } })
  );
}

// =========================================================================
// 8. แบนเนอร์สไลด์ + ระบบปัดซ้าย-ขวา (Touch Swipe & Mouse Drag)
// =========================================================================
function goToSlide(idx) {
  const slidesEl = document.getElementById('heroBannerSlides');
  const dots = document.querySelectorAll('#heroBannerDots button[data-slide-to]');
  if (!slidesEl) return;

  currentSlideIdx = (idx + 3) % 3;
  slidesEl.style.transform = `translateX(-${currentSlideIdx * 100}%)`;

  dots.forEach((dot, i) => {
    dot.className =
      i === currentSlideIdx
        ? 'h-1.5 w-5 rounded-full bg-mstPurple transition-all cursor-pointer'
        : 'h-1.5 w-1.5 rounded-full bg-purple-200 transition-all cursor-pointer';
  });
}

function startBannerAutoPlay() {
  if (slideTimer) clearInterval(slideTimer);
  slideTimer = setInterval(() => {
    goToSlide(currentSlideIdx + 1);
  }, 4800);
}

function initBannerSwipe() {
  const track = document.getElementById('heroBannerTrack');
  const slidesEl = document.getElementById('heroBannerSlides');
  if (!track || !slidesEl) return;

  let startX = 0;
  let startY = 0;
  let currentDeltaX = 0;
  let isDragging = false;

  const onStart = (clientX, clientY) => {
    startX = clientX;
    startY = clientY;
    currentDeltaX = 0;
    isDragging = true;
    bannerSwipeMoved = false;
    slidesEl.style.transition = 'none';
    if (slideTimer) clearInterval(slideTimer);
  };

  const onMove = (clientX, clientY) => {
    if (!isDragging) return;
    const dx = clientX - startX;
    const dy = clientY - startY;

    if (!bannerSwipeMoved && Math.abs(dy) > Math.abs(dx)) {
      isDragging = false;
      slidesEl.style.transition = 'transform 0.5s ease-out';
      startBannerAutoPlay();
      return;
    }

    if (Math.abs(dx) > 8) bannerSwipeMoved = true;

    currentDeltaX = dx;
    const width = track.clientWidth || 340;
    const offsetPct = (dx / width) * 100;
    slidesEl.style.transform = `translateX(calc(-${currentSlideIdx * 100}% + ${offsetPct}%))`;
  };

  const onEnd = () => {
    if (!isDragging) return;
    isDragging = false;
    slidesEl.style.transition = 'transform 0.4s cubic-bezier(0.22, 1, 0.36, 1)';

    if (currentDeltaX < -45) {
      triggerHaptic('light');
      goToSlide(currentSlideIdx + 1);
    } else if (currentDeltaX > 45) {
      triggerHaptic('light');
      goToSlide(currentSlideIdx - 1);
    } else {
      goToSlide(currentSlideIdx);
    }

    startBannerAutoPlay();
    setTimeout(() => {
      bannerSwipeMoved = false;
    }, 80);
  };

  track.addEventListener(
    'touchstart',
    (e) => onStart(e.touches[0].clientX, e.touches[0].clientY),
    { passive: true }
  );
  track.addEventListener(
    'touchmove',
    (e) => onMove(e.touches[0].clientX, e.touches[0].clientY),
    { passive: true }
  );
  track.addEventListener('touchend', onEnd, { passive: true });
  track.addEventListener('touchcancel', onEnd, { passive: true });

  track.addEventListener('mousedown', (e) => {
    e.preventDefault();
    onStart(e.clientX, e.clientY);
  });
  window.addEventListener('mousemove', (e) => onMove(e.clientX, e.clientY));
  window.addEventListener('mouseup', onEnd);
}

async function fetchPortalPublicData() {
  const cachedRaw = localStorage.getItem(PORTAL_CACHE_KEY);
  if (cachedRaw) {
    try {
      const parsed = JSON.parse(cachedRaw);
      portalNewsList = parsed.news || [];
      portalProjectsList = parsed.projects || [];
      renderPortalProjectsAndNews();
    } catch {
      // Ignore invalid cache
    }
  }

  try {
    const portalRes = await fetch(`${ENV_CONFIG.ENDPOINTS.PORTAL}&t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'getPortalPublicData' })
    })
      .then((r) => r.json())
      .catch(() => null);

    if (portalRes?.status === 'success' && portalRes.data) {
      portalNewsList = portalRes.data.news || [];
      portalProjectsList = portalRes.data.projects || [];
    }
    localStorage.setItem(
      PORTAL_CACHE_KEY,
      JSON.stringify({
        ...(portalRes?.data || {}),
        news: portalNewsList,
        projects: portalProjectsList
      })
    );
    renderPortalProjectsAndNews();
  } catch {
    // Fallback to cached data
  }
}

function initKeyboardFooterGuard() {
  const shell = document.getElementById('mobileShell');
  if (!shell) return;

  const isTextInputEl = (el) =>
    Boolean(
      el &&
        el.matches?.(
          'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="hidden"]):not([type="button"]):not([type="submit"]), textarea'
        )
    );

  let blurTimer = null;
  const setKeyboardOpen = (open) => {
    shell.classList.toggle('is-keyboard-open', Boolean(open));
  };

  document.addEventListener('focusin', (e) => {
    if (!isTextInputEl(e.target)) return;
    if (blurTimer) clearTimeout(blurTimer);
    setKeyboardOpen(true);
  });

  document.addEventListener('focusout', () => {
    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (!isTextInputEl(document.activeElement)) {
        setKeyboardOpen(false);
      }
    }, 120);
  });

  if (window.visualViewport) {
    const baseHeight = window.innerHeight;
    window.visualViewport.addEventListener('resize', () => {
      const ratio = window.visualViewport.height / Math.max(baseHeight, window.innerHeight);
      if (ratio < 0.78 && isTextInputEl(document.activeElement)) {
        setKeyboardOpen(true);
      } else if (ratio >= 0.9 && !isTextInputEl(document.activeElement)) {
        setKeyboardOpen(false);
      }
    });
  }
}

function initPullToRefresh() {
  const scrollEl = document.getElementById('mainScrollContainer');
  const spinnerBox = document.getElementById('ptrSpinnerBox');
  const spacerEl = document.getElementById('ptrSpacer');
  const iconEl = document.getElementById('ptrIcon');
  if (!scrollEl || !spinnerBox || !spacerEl || !iconEl) return;

  let startY = 0;
  let pulling = false;
  let pullDistance = 0;
  let refreshing = false;
  const THRESHOLD = 68;

  scrollEl.addEventListener(
    'touchstart',
    (e) => {
      if (refreshing || scrollEl.scrollTop > 0) return;
      startY = e.touches[0].clientY;
      pulling = true;
    },
    { passive: true }
  );

  scrollEl.addEventListener(
    'touchmove',
    (e) => {
      if (!pulling || refreshing) return;
      const diff = e.touches[0].clientY - startY;
      if (diff <= 0) {
        pullDistance = 0;
        spacerEl.style.height = '0px';
        spinnerBox.style.opacity = '0';
        return;
      }
      pullDistance = Math.min(105, diff * 0.48);
      spacerEl.style.transition = 'none';
      spacerEl.style.height = `${pullDistance}px`;
      spinnerBox.style.opacity = pullDistance > 8 ? '1' : '0';
      spinnerBox.style.transform = `translateY(${pullDistance - 44}px)`;
      iconEl.style.transform =
        pullDistance >= THRESHOLD ? 'rotate(180deg)' : 'rotate(0deg)';
    },
    { passive: true }
  );

  const finishPull = async () => {
    if (!pulling) return;
    pulling = false;
    spacerEl.style.transition = 'height 0.25s ease';

    if (pullDistance >= THRESHOLD && !refreshing) {
      refreshing = true;
      triggerHaptic('medium');
      spacerEl.style.height = '58px';
      spinnerBox.style.transform = 'translateY(12px)';
      iconEl.className = 'fa-solid fa-circle-notch fa-spin text-xs';

      renderUserIdentityUI();
      await fetchPortalPublicData();
      if (typeof nativeViewControllers[currentView] === 'function') {
        await nativeViewControllers[currentView]({ forceRefresh: true });
      }
      await new Promise((r) => setTimeout(r, 400));

      iconEl.className = 'fa-solid fa-arrow-down text-xs transition-transform duration-200';
      refreshing = false;
    }

    pullDistance = 0;
    spacerEl.style.height = '0px';
    spinnerBox.style.opacity = '0';
    spinnerBox.style.transform = 'translateY(-48px)';
  };

  scrollEl.addEventListener('touchend', finishPull, { passive: true });
  scrollEl.addEventListener('touchcancel', finishPull, { passive: true });
}

window.addEventListener(
  'error',
  (e) => {
    const el = e.target;
    if (el && el.tagName === 'IMG') {
      const src = (el.getAttribute('src') || '').trim();
      if (!src || src === '/logo.webp') return;
      const isLocal =
        window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      if (isLocal && (src === '/logo_mst.jpg' || src.endsWith('/logo_mst.jpg')) && !el.dataset.triedPublicSchoolLogo) {
        el.dataset.triedPublicSchoolLogo = '1';
        el.src = '/public/logo_mst.jpg';
        return;
      }
      if (!el.dataset.fallbackApplied) {
        el.dataset.fallbackApplied = 'true';
        el.src = '/logo.webp';
      }
    }
  },
  true
);

window.addEventListener('popstate', () => {
  goBackView();
});

// =========================================================================
// ระบบลงคะแนนอิเล็กทรอนิกส์ (Native E-Voting Module - ทำงานเหมือน vote.mstcouncil.org 100%)
// =========================================================================
let evAllCampaigns = [];
let evVoterRecord = null;
let evCurrentBoothCampaign = null;
let evCurrentDisplayOptions = [];
let evSelectedOptions = [];
let evServerTimeOffsetMs = 0;
let evCountdownTimers = [];

const EVOTING_API_URL = ENV_CONFIG.ENDPOINTS.EVOTING || '/api/gateway?service=evoting';

function sanitizeEvImageUrl(url) {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//'))) return s;
  return '';
}

function parseEvTimeMs(tStr) {
  if (!tStr) return 0;
  let clean = String(tStr).trim();
  if (!clean) return 0;
  if (clean.includes(' ')) clean = clean.replace(' ', 'T');
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(clean)) {
    clean += /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(clean) ? ':00+07:00' : '+07:00';
  }
  const ms = new Date(clean).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function clearEvCountdowns() {
  evCountdownTimers.forEach(clearInterval);
  evCountdownTimers = [];
}

function getEvTargetGroupText(allowedVoters, isEn = false) {
  if (!allowedVoters || allowedVoters.type === 'all') {
    return isEn ? 'All Students & Staff' : 'นักเรียนและบุคลากรทุกคน';
  }
  const type = allowedVoters.type;
  const values = Array.isArray(allowedVoters.values) ? allowedVoters.values : [];
  if (type === 'junior') return isEn ? 'Lower Secondary (M.1-M.3)' : 'เฉพาะ ม.ต้น (ม.1 - ม.3)';
  if (type === 'senior') return isEn ? 'Upper Secondary (M.4-M.6)' : 'เฉพาะ ม.ปลาย (ม.4 - ม.6)';
  if (type === 'custom_level') return (isEn ? 'Only ' : 'เฉพาะ ') + values.join(', ');
  if (type === 'custom_room') return (isEn ? 'Only ' : 'เฉพาะ ') + values.join(', ');
  if (type === 'custom_dept') return isEn ? 'Selected Departments' : 'เฉพาะกลุ่มสาระ/หน่วยงานที่กำหนด';
  return isEn ? 'Specific Group' : 'กลุ่มเฉพาะ';
}

function startEvCountdown(campaignId, targetTimeStr) {
  const end = parseEvTimeMs(targetTimeStr);
  if (!end) return;
  const tick = () => {
    const viewEl = document.getElementById('view-evoting');
    if (!viewEl || viewEl.classList.contains('hidden')) {
      clearEvCountdowns();
      return;
    }
    const now = Date.now() + evServerTimeOffsetMs;
    const distance = end - now;
    if (distance < 0) {
      clearEvCountdowns();
      loadEvBoothScreen();
      return;
    }
    const el = document.getElementById(`ev-timer-${campaignId}`);
    if (!el) return;
    const d = Math.floor(distance / (1000 * 60 * 60 * 24));
    const h = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const m = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
    const s = Math.floor((distance % (1000 * 60)) / 1000);
    const isEn = currentLang === 'en';
    let t = '';
    if (d > 0) t += isEn ? `${d}d ` : `${d} วัน `;
    t += isEn ? `${h}h ${m}m ${s}s` : `${h} ชม. ${m} นาที ${s} วิ.`;
    safeSetText(el, t);
  };
  tick();
  evCountdownTimers.push(setInterval(tick, 1000));
}

async function evotingApiCall(payload) {
  const { lineAccessToken: freshLineToken } = getAppState();
  const sep = EVOTING_API_URL.includes('?') ? '&' : '?';
  const res = await fetch(`${EVOTING_API_URL}${sep}t=${Date.now()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      lineAccessToken: freshLineToken || ''
    })
  });
  return res.json();
}

function showEvSubScreen(subId) {
  if (subId !== 'ev_campaignListScreen') clearEvCountdowns();
  [
    'ev_gateScreen',
    'ev_campaignListScreen',
    'ev_boothScreen',
    'ev_receiptScreen'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const isAct = id === subId;
    el.classList.toggle('hidden', !isAct);
    el.classList.toggle('flex', isAct);
  });
  const scrollBox = document.getElementById('mainScrollContainer');
  if (scrollBox) scrollBox.scrollTo({ top: 0, behavior: 'smooth' });
}

function applyEvotingStaticTranslations() {
  const isEn = currentLang === 'en';
  safeSetText(
    document.getElementById('ev_headerTitle'),
    isEn ? 'Your Voting Campaigns' : 'รายการลงคะแนนของคุณ'
  );
  safeSetText(
    document.getElementById('ev_headerSub'),
    isEn ? 'Select an active campaign below to enter the booth' : 'เลือกรายการที่เปิดรับลงคะแนน'
  );
  const searchInp = document.getElementById('ev_searchInput');
  if (searchInp) {
    searchInp.placeholder = isEn ? 'Search campaigns...' : 'ค้นหารายการลงคะแนน...';
  }
  safeSetText(
    document.getElementById('ev_selectedTitleLbl'),
    isEn ? 'Selected:' : 'หมายเลขที่เลือก:'
  );
  const submitBtn = document.getElementById('ev_btnSubmitVote');
  if (submitBtn) {
    submitBtn.innerHTML = `<i class="fa-solid fa-check-to-slot text-mstYellow"></i> ${
      isEn ? 'Confirm & Cast Ballot' : 'ยืนยันการลงคะแนน'
    }`;
  }
  safeSetText(
    document.getElementById('ev_receiptTitle'),
    isEn ? 'Ballot Recorded Successfully' : 'บันทึกคะแนนสำเร็จ'
  );
  safeSetText(document.getElementById('ev_lblRef'), isEn ? 'Reference ID' : 'รหัสอ้างอิง');
  safeSetText(document.getElementById('ev_lblTime'), isEn ? 'Timestamp' : 'เวลา');
  safeSetText(document.getElementById('ev_lblVoter'), isEn ? 'Voter' : 'ผู้ลงคะแนน');
  safeSetText(document.getElementById('ev_lblCampaign'), isEn ? 'Campaign' : 'รายการ');
  safeSetText(
    document.getElementById('ev_btnBackFromReceipt'),
    isEn ? 'Back to Voting List' : 'กลับหน้ารายการลงคะแนน'
  );
}

function renderEvCampaignCards(campaignsToRender) {
  const listEl = document.getElementById('ev_campaignCardsBox');
  if (!listEl) return;
  clearEvCountdowns();

  const isEn = currentLang === 'en';
  if (!campaignsToRender || campaignsToRender.length === 0) {
    listEl.innerHTML = `
      <div class="bg-white p-8 rounded-[24px] text-center space-y-2 border border-gray-100">
        <div class="w-12 h-12 bg-purple-50 text-mstPurple rounded-2xl flex items-center justify-center mx-auto text-xl border border-purple-100">
          <i class="fa-solid fa-inbox"></i>
        </div>
        <p class="text-xs font-black text-gray-800 pt-1">${
          isEn ? 'No active voting campaigns found' : 'ขณะนี้ไม่มีรายการลงคะแนนสำหรับคุณ'
        }</p>
        <p class="text-[11px] text-gray-500">${
          isEn ? 'New open campaigns will appear here automatically' : 'หากมีรายการเปิดโหวตใหม่ ระบบจะแสดงผลที่หน้านี้โดยอัตโนมัติ'
        }</p>
      </div>`;
    return;
  }

  const now = Date.now() + evServerTimeOffsetMs;
  const pendingTimers = [];

  listEl.innerHTML = campaignsToRender
    .map((c) => {
      const safeId = escapeHTML(c.id);
      const hasVoted = c.hasVoted === true;
      const startMs = parseEvTimeMs(c.startTime);
      const endMs = c.endTime ? parseEvTimeMs(c.endTime) : Number.POSITIVE_INFINITY;
      const isClosed = c.status === 'closed' || (endMs > 0 && now >= endMs);
      const isNotStarted = startMs > 0 && now < startMs;
      const maxVotes = Number(c.maxVotes) || 1;
      const targetText = escapeHTML(getEvTargetGroupText(c.allowed_voters, isEn));

      let timeBadge = '';
      if (!isClosed && isNotStarted) {
        timeBadge = `<div class="text-[11px] font-bold text-blue-700 bg-blue-50 border border-blue-200 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl mt-1"><span class="w-2 h-2 rounded-full bg-blue-500 animate-ping"></span> ${isEn ? 'Opens in:' : 'เปิดโหวตในอีก:'} <span id="ev-timer-${safeId}">...</span></div>`;
        pendingTimers.push({ id: c.id, target: c.startTime });
      } else if (!isClosed && !hasVoted && c.endTime && c.status === 'open') {
        timeBadge = `<div class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl mt-1"><span class="w-2 h-2 rounded-full bg-rose-500 animate-ping"></span> ${isEn ? 'Closes in:' : 'ปิดรับโหวตใน:'} <span id="ev-timer-${safeId}">...</span></div>`;
        pendingTimers.push({ id: c.id, target: c.endTime });
      }

      let avatarsHtml = '';
      if (!hasVoted && !isClosed && Array.isArray(c.options) && c.options.length > 0) {
        let items = '';
        c.options.slice(0, 5).forEach((o, i) => {
          const safeImg = sanitizeEvImageUrl(o.image);
          if (safeImg) {
            items += `<img src="${escapeHTML(safeImg)}" alt="" class="w-9 h-9 rounded-full border-2 border-white object-cover shadow-xs bg-white">`;
          } else {
            items += `<div class="w-9 h-9 rounded-full border-2 border-white ring-1 ring-zinc-200 bg-zinc-100 text-zinc-800 font-extrabold text-xs flex items-center justify-center relative">${i + 1}</div>`;
          }
        });
        if (c.options.length > 5) {
          items += `<div class="w-9 h-9 rounded-full border-2 border-white bg-gray-100 text-gray-600 flex items-center justify-center text-[10px] font-black shadow-xs relative">+${c.options.length - 5}</div>`;
        }
        avatarsHtml = `<div class="flex -space-x-2.5 pt-1">${items}</div>`;
      }

      let actionHtml = '';
      if (hasVoted) {
        const voteTime = c.votedAt
          ? new Date(c.votedAt).toLocaleString(isEn ? 'en-US' : 'th-TH')
          : isEn ? 'Recorded' : 'ไม่ระบุเวลา';
        actionHtml = `
          <div class="mt-3 space-y-2">
            <div class="bg-emerald-50 border border-emerald-200 p-3 rounded-2xl flex items-center gap-2.5">
              <div class="w-8 h-8 bg-emerald-500 text-white rounded-xl flex items-center justify-center shrink-0 text-xs shadow-xs">
                <i class="fa-solid fa-check"></i>
              </div>
              <div class="min-w-0">
                <p class="text-xs font-black text-emerald-900">${isEn ? 'You have already voted' : 'คุณใช้สิทธิ์ลงคะแนนเรียบร้อยแล้ว'}</p>
                <p class="text-[10px] font-bold text-emerald-700">${isEn ? 'Time:' : 'เมื่อ:'} ${escapeHTML(voteTime)}</p>
              </div>
            </div>
            ${
              isClosed
                ? `<div class="pt-1 text-[11px] font-bold text-gray-400 flex items-center gap-1.5"><i class="fa-solid fa-lock"></i> ${isEn ? 'Voting has ended' : 'การลงคะแนนสิ้นสุดลงแล้ว'}</div>`
                : ''
            }
          </div>`;
      } else if (isClosed) {
        actionHtml = `
          <div class="mt-3 pt-3 border-t border-gray-100 flex items-center justify-center gap-1.5 text-xs font-bold text-gray-400">
            <i class="fa-solid fa-lock"></i> ${isEn ? 'Voting has ended' : 'การลงคะแนนสิ้นสุดลงแล้ว'}
          </div>`;
      } else if (isNotStarted) {
        actionHtml = `
          <div class="mt-3 bg-blue-50 text-blue-600 border border-blue-200 font-bold py-2.5 px-4 rounded-xl text-center text-xs">
            ${isEn ? 'Not yet open for voting' : 'ยังไม่ถึงเวลาเปิดลงคะแนน'}
          </div>`;
      } else {
        actionHtml = `
          <button type="button" data-ev-enter="${safeId}" class="w-full mt-3 py-3 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-person-booth text-amber-300"></i> ${isEn ? 'Enter Voting Booth' : 'เข้าคูหาลงคะแนน'} <i class="fa-solid fa-arrow-right text-[10px] ml-0.5"></i>
          </button>`;
      }

      const maxVotesBadge =
        maxVotes > 1
          ? `<span class="bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold px-2.5 py-0.5 rounded-full">${isEn ? `Up to ${maxVotes}` : `เลือกได้สูงสุด ${maxVotes} หมายเลข`}</span>`
          : `<span class="bg-zinc-100 text-zinc-700 border border-zinc-200 text-[10px] font-bold px-2.5 py-0.5 rounded-full">${isEn ? 'Select 1' : 'เลือกได้ 1 หมายเลข'}</span>`;

      return `
        <div class="bg-white p-4 rounded-3xl border border-zinc-200 space-y-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-[10px] font-bold text-[#4C1D95] bg-purple-50 px-2.5 py-0.5 rounded-full border border-purple-200/70">
              <i class="fa-solid fa-users mr-1"></i> ${targetText}
            </span>
            ${maxVotesBadge}
          </div>
          <h3 class="text-sm sm:text-base font-extrabold text-zinc-950 leading-snug">${escapeHTML(c.title)}</h3>
          ${c.description ? `<p class="text-xs text-zinc-500 leading-relaxed">${escapeHTML(c.description)}</p>` : ''}
          ${timeBadge ? `<div>${timeBadge}</div>` : ''}
          ${avatarsHtml}
          ${actionHtml}
        </div>`;
    })
    .join('');

  pendingTimers.forEach((pt) => startEvCountdown(pt.id, pt.target));
}

async function loadEvBoothScreen() {
  const { currentUser: user, lineAccessToken: freshLineToken } = getAppState();
  const isEn = currentLang === 'en';
  applyEvotingStaticTranslations();
  clearEvCountdowns();

  if (!user || !user.std_id || !freshLineToken) {
    showEvSubScreen('ev_gateScreen');
    return;
  }

  showEvSubScreen('ev_campaignListScreen');
  const listEl = document.getElementById('ev_campaignCardsBox');
  if (listEl) {
    const lotus =
      window.MstscLoader?.svgMarkup ||
      '<i class="fas fa-circle-notch fa-spin text-2xl text-mstPurple mb-2"></i>';
    listEl.innerHTML = `<div class="bg-white p-6 rounded-[22px] text-center border border-purple-100 flex flex-col items-center justify-center"><div class="mst-loader-mini !p-0">${lotus}</div><p class="text-xs font-bold text-mstPurple mt-2">${
      isEn ? 'Checking voter eligibility...' : 'กำลังตรวจสอบสิทธิ์และรายการลงคะแนน...'
    }</p></div>`;
  }

  try {
    const res = await evotingApiCall({ action: 'getVoterDashboard' });

    if (res?.status === 'not_eligible') {
      evVoterRecord = null;
      if (listEl) {
        listEl.innerHTML = `
          <div class="bg-white p-6 rounded-[24px] text-center space-y-2.5 border border-purple-100 shadow-2xs">
            <div class="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto text-xl border border-amber-200">
              <i class="fa-solid fa-user-lock"></i>
            </div>
            <h3 class="text-xs sm:text-sm font-black text-gray-900">${
              isEn
                ? `Not Eligible to Vote (${escapeHTML(getRoleLabel(user))})`
                : `ไม่อยู่ในรายชื่อผู้มีสิทธิ์ลงคะแนน (${escapeHTML(getRoleLabel(user))})`
            }</h3>
            <p class="text-[11px] text-gray-500 leading-relaxed">${
              isEn
                ? 'Electronic voting is reserved for current MST students and staff registered in the active voter roll.'
                : 'การลงคะแนนสงวนสิทธิ์เฉพาะนักเรียนปัจจุบันและบุคลากรที่มีรายชื่อในฐานข้อมูลผู้มีสิทธิ์เลือกตั้งเท่านั้น'
            }</p>
          </div>`;
      }
      return;
    }

    if (res?.status === 'suspended') {
      if (listEl) {
        listEl.innerHTML = `
          <div class="bg-white p-6 rounded-[24px] text-center space-y-2 border border-rose-200">
            <i class="fa-solid fa-ban text-2xl text-rose-500 block"></i>
            <h3 class="text-xs font-black text-rose-700">${
              isEn ? 'Voting Access Suspended' : 'บัญชีถูกระงับสิทธิ์การลงคะแนน'
            }</h3>
          </div>`;
      }
      return;
    }

    if (res?.status !== 'success') {
      throw new Error(res?.message || 'ไม่สามารถตรวจสอบสิทธิ์ลงคะแนนได้');
    }

    if (res.serverTime) {
      evServerTimeOffsetMs = Number(res.serverTime) - Date.now();
    }

    evVoterRecord = res.voter;
    evAllCampaigns = Array.isArray(res.campaigns) ? res.campaigns : [];
    const kw = (document.getElementById('ev_searchInput')?.value || '').trim().toLowerCase();
    const filtered = kw
      ? evAllCampaigns.filter(
          (c) =>
            String(c.title || '').toLowerCase().includes(kw) ||
            String(c.description || '').toLowerCase().includes(kw)
        )
      : evAllCampaigns;

    renderEvCampaignCards(filtered);
  } catch (err) {
    if (listEl) {
      listEl.innerHTML = `<div class="bg-white p-6 rounded-2xl text-center text-xs font-bold text-rose-600 border border-rose-100">${escapeHTML(
        err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อระบบลงคะแนน'
      )}</div>`;
    }
  }
}

function showEvPolicyPoster(idx) {
  const opt = evCurrentDisplayOptions[idx];
  if (!opt) return;
  const safeImg = sanitizeEvImageUrl(opt.image);
  if (!safeImg) return;
  window.Swal?.fire({
    title: escapeHTML(opt.name),
    imageUrl: safeImg,
    imageAlt: escapeHTML(opt.name),
    showCloseButton: true,
    showConfirmButton: false,
    customClass: {
      image: 'rounded-2xl object-contain max-h-[65vh] mx-auto border border-gray-100',
      popup: 'swal-glass'
    }
  });
}

function openEvCandidateBooth(campaignId) {
  evCurrentBoothCampaign = evAllCampaigns.find(
    (c) => String(c.id) === String(campaignId)
  );
  if (!evCurrentBoothCampaign) return;
  triggerHaptic('light');
  evSelectedOptions = [];

  const isEn = currentLang === 'en';
  const maxVotes = Number(evCurrentBoothCampaign.maxVotes) || 1;
  safeSetText(document.getElementById('ev_boothTitle'), evCurrentBoothCampaign.title);
  safeSetText(
    document.getElementById('ev_boothSubtitle'),
    evCurrentBoothCampaign.description ||
      (maxVotes > 1
        ? isEn ? `Select up to ${maxVotes} candidates` : `สามารถเลือกผู้สมัครได้สูงสุดไม่เกิน ${maxVotes} หมายเลข`
        : isEn ? 'Select 1 candidate' : 'โปรดเลือกหมายเลขที่คุณต้องการเพียง 1 หมายเลข')
  );
  safeSetText(
    document.getElementById('ev_selectedLabel'),
    isEn ? 'Not selected yet' : 'ยังไม่ได้เลือกหมายเลข'
  );

  evCurrentDisplayOptions = [
    ...(evCurrentBoothCampaign.options || []),
    { name: 'ไม่ประสงค์ลงคะแนน', image: null, isNoVote: true }
  ];

  const grid = document.getElementById('ev_candidatesGrid');
  if (grid) {
    grid.innerHTML = evCurrentDisplayOptions
      .map((opt, idx) => {
        const isNoVote = opt.isNoVote === true;
        const safeName = escapeHTML(isNoVote && isEn ? 'Abstain (No Vote)' : opt.name);
        const safeImg = sanitizeEvImageUrl(opt.image);

        const badgeHtml = isNoVote
          ? `<span class="bg-red-50 text-red-700 border border-red-200 font-bold px-3 py-1 rounded-full text-[11px]">${isEn ? 'Special Option' : 'ตัวเลือกพิเศษ'}</span>`
          : `<span class="bg-zinc-950 text-white font-bold px-3 py-1 rounded-full text-[11px]">${isEn ? `No. ${idx + 1}` : `หมายเลข ${idx + 1}`}</span>`;

        const visualHtml = isNoVote
          ? `<div class="w-20 h-20 rounded-full bg-red-50 text-red-500 border border-red-200 flex items-center justify-center text-2xl"><i class="fa-solid fa-ban"></i></div>`
          : safeImg
            ? `<div class="w-24 h-24 rounded-full border border-zinc-200 overflow-hidden relative bg-zinc-50 flex items-center justify-center text-zinc-900 font-extrabold text-2xl">
                 <span>${idx + 1}</span>
                 <img src="${escapeHTML(safeImg)}" alt="${safeName}" class="w-full h-full object-cover absolute inset-0 z-10">
               </div>`
            : `<div class="w-24 h-24 rounded-full border border-zinc-200 overflow-hidden bg-zinc-100 flex items-center justify-center text-zinc-900 font-extrabold text-3xl">${idx + 1}</div>`;

        const policyBtn =
          !isNoVote && safeImg
            ? `<button type="button" data-ev-policy-idx="${idx}" class="w-full mt-3 bg-white hover:border-zinc-950 text-zinc-700 text-xs font-semibold py-2 px-3 rounded-full transition flex justify-center items-center gap-1.5 border border-zinc-200 cursor-pointer">
                 <i class="fa-solid fa-magnifying-glass-plus text-[#4C1D95]"></i> ${isEn ? 'View Poster / Details' : 'ดูโปสเตอร์ / รายละเอียด'}
               </button>`
            : '';

        return `
          <div data-ev-opt-idx="${idx}" class="ev-cand-card bg-white rounded-3xl p-4 border-2 border-zinc-200 flex flex-col items-center text-center cursor-pointer transition active:scale-[0.99]">
            <div class="w-full flex items-center justify-between mb-2">
              ${badgeHtml}
              <div class="ev-check-circle w-6 h-6 rounded-full border-2 border-zinc-300 flex items-center justify-center text-xs text-transparent bg-white shrink-0">
                <i class="fa-solid fa-check"></i>
              </div>
            </div>
            <div class="my-1">${visualHtml}</div>
            <h4 class="text-sm font-extrabold ${isNoVote ? 'text-red-600' : 'text-zinc-950'} mt-2.5 break-words">${safeName}</h4>
            ${policyBtn}
          </div>`;
      })
      .join('');
  }

  showEvSubScreen('ev_boothScreen');
}

function toggleEvCandidateOption(cardEl, idx) {
  const opt = evCurrentDisplayOptions[idx];
  if (!opt || !evCurrentBoothCampaign) return;
  triggerHaptic('light');

  const optName = opt.name;
  const isNoVote = opt.isNoVote === true || optName === 'ไม่ประสงค์ลงคะแนน';
  const maxVotes = Number(evCurrentBoothCampaign.maxVotes) || 1;
  const allCards = document.querySelectorAll('#ev_candidatesGrid .ev-cand-card');

  const syncCardVisuals = () => {
    allCards.forEach((cEl) => {
      const cIdx = Number(cEl.dataset.evOptIdx);
      const cOpt = evCurrentDisplayOptions[cIdx];
      const selected = cOpt && evSelectedOptions.includes(cOpt.name);
      cEl.classList.toggle('border-zinc-950', selected);
      cEl.classList.toggle('bg-purple-50/40', selected);
      cEl.classList.toggle('border-zinc-200', !selected);
      const chk = cEl.querySelector('.ev-check-circle');
      if (chk) {
        chk.className = selected
          ? 'ev-check-circle w-6 h-6 rounded-full border-2 border-zinc-950 bg-zinc-950 flex items-center justify-center text-xs text-white shrink-0'
          : 'ev-check-circle w-6 h-6 rounded-full border-2 border-zinc-300 flex items-center justify-center text-xs text-transparent bg-white shrink-0';
      }
    });
  };

  if (isNoVote) {
    evSelectedOptions = ['ไม่ประสงค์ลงคะแนน'];
  } else {
    evSelectedOptions = evSelectedOptions.filter((n) => n !== 'ไม่ประสงค์ลงคะแนน');
    if (maxVotes === 1) {
      evSelectedOptions = [optName];
    } else if (evSelectedOptions.includes(optName)) {
      evSelectedOptions = evSelectedOptions.filter((n) => n !== optName);
    } else {
      if (evSelectedOptions.length >= maxVotes) {
        window.Swal?.fire({
          icon: 'warning',
          title:
            currentLang === 'en'
              ? `Maximum ${maxVotes} selections`
              : `เลือกได้สูงสุด ${maxVotes} หมายเลข`,
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        return;
      }
      evSelectedOptions.push(optName);
    }
  }

  syncCardVisuals();
  safeSetText(
    document.getElementById('ev_selectedLabel'),
    evSelectedOptions.length > 0
      ? evSelectedOptions.join(', ')
      : currentLang === 'en'
        ? 'Not selected yet'
        : 'ยังไม่ได้เลือกหมายเลข'
  );
}

async function submitEvBallot() {
  if (!evCurrentBoothCampaign || !evVoterRecord || evSelectedOptions.length === 0) {
    window.Swal?.fire({
      icon: 'warning',
      title:
        currentLang === 'en'
          ? 'Please select a candidate first'
          : 'กรุณาเลือกหมายเลขก่อนกดยืนยัน',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const isEn = currentLang === 'en';
  const isNoVote = evSelectedOptions.includes('ไม่ประสงค์ลงคะแนน');
  const safeSelectedHtml = evSelectedOptions
    .map((s) => escapeHTML(s === 'ไม่ประสงค์ลงคะแนน' && isEn ? 'Abstain (No Vote)' : s))
    .join('<br>');
  const selectedBoxHtml = isNoVote
    ? `<div class="bg-red-50 text-red-700 font-extrabold text-base py-3 px-4 rounded-2xl border border-red-200 mt-2">${safeSelectedHtml}</div>`
    : `<div class="bg-zinc-50 text-zinc-950 font-extrabold text-base py-3 px-4 rounded-2xl border border-zinc-200 mt-2">${safeSelectedHtml}</div>`;

  const cf = await window.Swal?.fire({
    icon: 'question',
    title: isEn ? 'Confirm Your Ballot?' : 'ยืนยันการลงคะแนน?',
    html: `
      <p class="text-xs text-zinc-500 font-semibold">${isEn ? 'You are casting your ballot for:' : 'คุณกำลังจะบันทึกคะแนนให้:'}</p>
      ${selectedBoxHtml}
      <div class="bg-amber-50 text-amber-800 p-3 rounded-xl text-[11px] font-bold border border-amber-200 mt-3.5">
        <i class="fa-solid fa-triangle-exclamation mr-1"></i> ${
          isEn
            ? 'Once submitted, your ballot cannot be changed.'
            : 'เมื่อกดยืนยันแล้วจะไม่สามารถเปลี่ยนแปลงคะแนนได้อีก'
        }
      </div>`,
    showCancelButton: true,
    confirmButtonColor: '#18181B',
    cancelButtonColor: '#FFFFFF',
    confirmButtonText: isEn ? 'Confirm Vote' : 'ยืนยันลงคะแนน',
    cancelButtonText: isEn ? 'Back' : 'ตรวจสอบอีกครั้ง',
    customClass: { popup: 'swal-glass' }
  });

  if (!cf?.isConfirmed) return;

  const ballotCeremony = startBallotDropCeremony({
    campaignTitle: evCurrentBoothCampaign.title || '',
    isEn
  });
  try {
    const res = await evotingApiCall({
      action: 'castVote',
      campaignId: evCurrentBoothCampaign.id,
      selectedOptions: evSelectedOptions
    });

    if (res?.status !== 'success' || !res.receipt) {
      ballotCeremony.cancel();
      throw new Error(res?.message || 'ไม่สามารถบันทึกคะแนนได้');
    }

    await ballotCeremony.complete();

    const receiptDateObj = new Date(res.receipt.timestamp || Date.now());
    const receiptTimeFormatted = isEn
      ? receiptDateObj.toLocaleString('en-US')
      : `${receiptDateObj.toLocaleDateString('th-TH')} ${receiptDateObj.toLocaleTimeString('th-TH')} น.`;
    const shortDate = receiptDateObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();

    showEvSubScreen('ev_receiptScreen');
    mountThermalReceipt(document.getElementById('ev_receiptScreen'), {
      brandTitle: 'MSTSC E-VOTING',
      brandSubtitle: 'DIGITAL BALLOT RECEIPT',
      clientLabel: isEn ? 'VOTER' : 'ผู้ลงคะแนน',
      clientValue: formatDisplayNameNoPrefix(res.receipt.voterName || evVoterRecord.name) || '-',
      clientRight: 'SECRET BALLOT',
      metaRows: [
        { label: isEn ? 'Ref ID' : 'รหัสอ้างอิง (Ref)', value: res.receipt.refId || '-', mono: true },
        { label: isEn ? 'Timestamp' : 'วันที่ / เวลา', value: receiptTimeFormatted },
        { label: isEn ? 'Campaign' : 'รายการ', value: res.receipt.campaignTitle || evCurrentBoothCampaign.title || '-' }
      ],
      footerNote: 'THANK YOU FOR PARTICIPATING',
      refCode: res.receipt.refId || '-',
      stampText: 'RECORDED',
      stampSub: shortDate,
      stampTone: 'emerald',
      statusTitlePrinting: isEn ? 'Printing receipt...' : 'กำลังพิมพ์ใบเสร็จลงคะแนน...',
      statusSubPrinting: isEn ? 'Generating your digital ballot receipt' : 'กำลังออกหลักฐานยืนยันการใช้สิทธิ์ของคุณ',
      statusTitleDone: isEn ? 'Ballot Recorded!' : 'บันทึกคะแนนสำเร็จ',
      statusSubDone: isEn ? 'Thank you for participating' : 'ขอบคุณที่ร่วมใช้สิทธิ์ลงคะแนน',
      primaryAction: {
        label: isEn ? 'Back to Voting List' : 'กลับหน้ารายการลงคะแนน',
        icon: 'fa-solid fa-house',
        onClick: () => loadEvBoothScreen()
      },
      isEn
    });
  } catch (err) {
    ballotCeremony.cancel();
    window.Swal?.fire({
      icon: 'error',
      title: isEn ? 'Error' : 'เกิดข้อผิดพลาด',
      text: err?.message || 'ไม่สามารถบันทึกคะแนนได้',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    await loadEvBoothScreen();
  }
}

function mountNativeEvoting() {
  let root = document.getElementById('view-evoting');
  if (!root) {
    const scrollBox = document.getElementById('mainScrollContainer');
    if (!scrollBox) return;
    root = document.createElement('section');
    root.id = 'view-evoting';
    root.className = 'hidden px-4 pt-2 pb-4 space-y-3.5 page-view-enter';
    scrollBox.appendChild(root);
  }

  root.innerHTML = `
    <!-- 1. การ์ดแจ้งให้เชื่อมต่อบัญชี MSTSC Connect -->
    <div id="ev_gateScreen" class="hidden flex-col items-center justify-center py-3">
      <div class="bg-white rounded-3xl p-6 text-center w-full border border-zinc-200 space-y-4">
        <div class="space-y-1">
          <img src="/logo.webp" class="w-14 h-14 mx-auto mb-2 object-contain" alt="MSTSC">
          <p class="text-[10px] font-bold uppercase tracking-[0.14em] text-[#4C1D95]">MSTSC OFFICIAL</p>
          <h2 class="text-xl font-extrabold text-zinc-950">SMART E-VOTING</h2>
          <p class="text-xs font-medium text-zinc-500">ระบบลงคะแนนอิเล็กทรอนิกส์สภานักเรียน</p>
        </div>
        <div class="bg-zinc-50 border border-zinc-200/80 rounded-2xl p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-center gap-1.5">
            <span class="bg-white text-[#4C1D95] border border-purple-200 text-[10px] font-bold px-2.5 py-0.5 rounded-full">นักเรียน</span>
            <span class="bg-white text-zinc-700 border border-zinc-200 text-[10px] font-bold px-2.5 py-0.5 rounded-full">ครู / บุคลากร</span>
          </div>
          <p class="text-xs text-zinc-600 font-medium leading-relaxed">
            เชื่อมต่อข้อมูลกับระบบกลาง <b class="text-zinc-900">MSTSC Connect</b> ยืนยันตัวตนด้วยอีเมล <b class="text-zinc-900">@mst.ac.th</b> เพียงครั้งเดียวเพื่อเข้าสู่คูหาลงคะแนนออนไลน์
          </p>
          <button type="button" id="ev_btnGoConnect" class="w-full bg-zinc-950 hover:bg-[#4C1D95] text-white py-3 px-4 rounded-full font-bold flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-id-card text-amber-300"></i> ยืนยันตัวตนด้วย MSTSC Connect
          </button>
        </div>
        <button type="button" id="ev_btnGoExternalFeedback" class="w-full bg-white hover:border-zinc-950 text-zinc-700 border border-zinc-200 py-2.5 px-4 rounded-full font-semibold flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
          <i class="fa-solid fa-users text-[#4C1D95]"></i> บุคคลทั่วไป / ผู้ปกครอง
        </button>
      </div>
    </div>

    <!-- 2. หน้ารายการคูหาลงคะแนน -->
    <div id="ev_campaignListScreen" class="hidden flex-col space-y-3">
      <div class="bg-white rounded-3xl p-4 border border-zinc-200 space-y-3">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-2xl bg-zinc-950 text-white flex items-center justify-center text-sm shrink-0">
            <i class="fa-solid fa-check-to-slot"></i>
          </div>
          <div class="min-w-0 flex-1">
            <h3 id="ev_headerTitle" class="text-sm font-extrabold text-zinc-950">รายการลงคะแนนของคุณ</h3>
            <p id="ev_headerSub" class="text-[11px] text-zinc-500 truncate">เลือกรายการที่เปิดรับลงคะแนน</p>
          </div>
        </div>
        <div class="relative">
          <i class="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 text-xs pointer-events-none"></i>
          <input type="text" id="ev_searchInput" placeholder="ค้นหารายการลงคะแนน..." class="glass-input pl-9 pr-3 py-2 text-xs rounded-full">
        </div>
      </div>
      <div id="ev_campaignCardsBox" class="space-y-3"></div>
    </div>

    <!-- 3. หน้าเลือกหมายเลขผู้สมัครในคูหา -->
    <div id="ev_boothScreen" class="hidden flex-col space-y-3">
      <div class="flex items-center justify-between gap-2">
        <button type="button" id="ev_btnExitBooth" class="bg-white hover:border-zinc-950 px-3.5 py-2 rounded-full flex items-center gap-1.5 text-zinc-800 font-bold text-xs border border-zinc-200 cursor-pointer">
          <i class="fa-solid fa-chevron-left text-[10px]"></i> กลับหน้ารายการ
        </button>
        <span class="bg-zinc-50 text-zinc-700 text-[10px] font-bold px-3 py-1.5 rounded-full border border-zinc-200 flex items-center gap-1">
          <i class="fa-solid fa-lock text-[9px] text-[#4C1D95]"></i> SECRET BALLOT
        </span>
      </div>

      <div class="bg-zinc-50/80 rounded-3xl p-4 border border-zinc-200 space-y-1">
        <span class="text-[10px] font-bold uppercase tracking-[0.14em] text-[#4C1D95] block">VIRTUAL BOOTH</span>
        <h3 id="ev_boothTitle" class="text-base font-extrabold text-zinc-950 pt-0.5">-</h3>
        <p id="ev_boothSubtitle" class="text-xs text-zinc-500">-</p>
      </div>

      <div id="ev_candidatesGrid" class="space-y-3"></div>

      <div class="bg-white rounded-3xl p-4 border border-zinc-200 space-y-2.5">
        <div class="flex items-center justify-between text-xs">
          <span id="ev_selectedTitleLbl" class="font-semibold text-zinc-500">หมายเลขที่เลือก:</span>
          <span id="ev_selectedLabel" class="font-extrabold text-zinc-950 truncate max-w-[62%]">ยังไม่ได้เลือกหมายเลข</span>
        </div>
        <button type="button" id="ev_btnSubmitVote" class="w-full bg-zinc-950 hover:bg-[#4C1D95] text-white py-3 rounded-full font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer">
          <i class="fa-solid fa-check-to-slot text-amber-300"></i> ยืนยันการลงคะแนน
        </button>
      </div>
    </div>

    <!-- 4. หน้าใบเสร็จการลงคะแนนดิจิทัล -->
    <div id="ev_receiptScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-3xl border border-zinc-200 overflow-hidden">
        <div class="bg-zinc-50/80 p-6 text-center border-b border-zinc-200/80">
          <div class="w-14 h-14 rounded-2xl bg-emerald-600 text-white flex items-center justify-center mx-auto mb-3 text-2xl">
            <i class="fa-solid fa-check"></i>
          </div>
          <span class="text-[10px] font-bold uppercase tracking-[0.16em] text-[#4C1D95] block">MSTSC E-VOTING RECEIPT</span>
          <h3 id="ev_receiptTitle" class="text-lg font-extrabold text-zinc-950 tracking-tight mt-1">บันทึกคะแนนสำเร็จ</h3>
          <p class="text-zinc-500 text-xs mt-0.5">ขอบคุณที่ร่วมใช้สิทธิ์ลงคะแนน</p>
        </div>

        <div class="p-5 space-y-3 bg-white text-xs">
          <div class="flex justify-between items-center border-b border-dashed border-zinc-200 pb-2.5 gap-3">
            <span id="ev_lblRef" class="text-zinc-400 font-semibold shrink-0">รหัสอ้างอิง (Ref)</span>
            <span id="ev_receiptRef" class="font-mono font-extrabold text-[#4C1D95] text-sm text-right">-</span>
          </div>
          <div class="flex justify-between items-center border-b border-dashed border-zinc-200 pb-2.5 gap-3">
            <span id="ev_lblTime" class="text-zinc-400 font-semibold shrink-0">วันที่ / เวลา</span>
            <span id="ev_receiptTime" class="font-bold text-zinc-900 text-right">-</span>
          </div>
          <div class="flex justify-between items-start border-b border-dashed border-zinc-200 pb-2.5 gap-3">
            <span id="ev_lblCampaign" class="text-zinc-400 font-semibold shrink-0">รายการ</span>
            <span id="ev_receiptCampaign" class="font-extrabold text-zinc-950 text-right leading-snug">-</span>
          </div>
          <div class="flex justify-between items-center pb-0.5 gap-3">
            <span id="ev_lblVoter" class="text-zinc-400 font-semibold shrink-0">ผู้ลงคะแนน</span>
            <span id="ev_receiptVoter" class="font-extrabold text-zinc-950 text-right">-</span>
          </div>

          <div class="bg-zinc-50 rounded-2xl p-3.5 mt-3 text-center border border-zinc-200/80">
            <p class="text-[11px] font-bold text-zinc-900"><i class="fa-solid fa-user-shield text-[#4C1D95] mr-1"></i> การลงคะแนนเป็นความลับ 100%</p>
            <p class="text-[10px] text-zinc-500 mt-0.5 leading-relaxed">ระบบไม่แสดงหมายเลขที่คุณเลือกบนใบเสร็จเพื่อคุ้มครองความลับของผู้โหวต</p>
          </div>
        </div>
      </div>

      <button type="button" id="ev_btnBackFromReceipt" class="w-full bg-zinc-950 hover:bg-[#4C1D95] text-white py-3.5 rounded-full font-bold text-xs transition cursor-pointer flex items-center justify-center gap-2">
        <i class="fa-solid fa-house"></i> กลับสู่หน้ารายการลงคะแนน
      </button>
    </div>
  `;

  document
    .getElementById('ev_btnGoConnect')
    ?.addEventListener('click', () => navigateToView('connect'));
  document
    .getElementById('ev_btnGoExternalFeedback')
    ?.addEventListener('click', () => navigateToView('feedback'));

  document.getElementById('ev_searchInput')?.addEventListener('input', (e) => {
    const kw = String(e.target.value || '').trim().toLowerCase();
    renderEvCampaignCards(
      evAllCampaigns.filter(
        (c) =>
          String(c.title || '').toLowerCase().includes(kw) ||
          String(c.description || '').toLowerCase().includes(kw)
      )
    );
  });

  document
    .getElementById('ev_campaignCardsBox')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-ev-enter]');
      if (btn) openEvCandidateBooth(btn.dataset.evEnter);
    });

  document
    .getElementById('ev_btnExitBooth')
    ?.addEventListener('click', () => loadEvBoothScreen());

  document
    .getElementById('ev_candidatesGrid')
    ?.addEventListener('click', (e) => {
      const policyBtn = e.target.closest('button[data-ev-policy-idx]');
      if (policyBtn) {
        e.stopPropagation();
        showEvPolicyPoster(Number(policyBtn.dataset.evPolicyIdx));
        return;
      }
      const card = e.target.closest('[data-ev-opt-idx]');
      if (card) toggleEvCandidateOption(card, Number(card.dataset.evOptIdx));
    });

  document
    .getElementById('ev_btnSubmitVote')
    ?.addEventListener('click', submitEvBallot);

  document
    .getElementById('ev_btnBackFromReceipt')
    ?.addEventListener('click', () => loadEvBoothScreen());

  window.addEventListener('mstsc:lang-change', () => {
    const viewEl = document.getElementById('view-evoting');
    if (viewEl && !viewEl.classList.contains('hidden')) {
      loadEvBoothScreen();
    }
  });

  registerNativeViewController('evoting', () => {
    loadEvBoothScreen();
  });
}

// =========================================================================
// 9. INITIALIZATION
// =========================================================================
document.addEventListener('DOMContentLoaded', async () => {
  printSecurityConsoleWarning();

  // กู้รูปเฉพาะตอนทดสอบผ่าน Live Server บนเครื่อง (ไม่ทำงานบนโดเมนจริง)
  const isLocalHost =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  if (isLocalHost) {
    document.querySelectorAll('img').forEach((img) => {
      if (img.complete && img.naturalWidth === 0) {
        const src = img.getAttribute('src') || '';
        if (src.startsWith('/') && !src.startsWith('/public/')) {
          img.src = `/public${src}`;
        }
      }
    });
  }

  if (!isOpenedFromLineEnvironment()) {
    hideAppLoader();
    document.getElementById('appTopHeader')?.classList.add('hidden');
    document.getElementById('mainScrollContainer')?.classList.add('hidden');
    document.getElementById('appBottomFooter')?.classList.add('hidden');
    const gateEl = document.getElementById('view-line-gate');
    if (gateEl) {
      gateEl.classList.remove('hidden');
      gateEl.classList.add('flex');
    }
    const openBtn = document.getElementById('gateOpenLineBtn');
    if (openBtn) openBtn.href = MAIN_LIFF_URL;
    return;
  }

  // 1. จับ Deep Link ทันทีตั้งแต่เสี้ยววินาทีแรก พร้อมตั้งข้อความ Splash ให้ตรงระบบปลายทาง
  const initialDeepLink = captureDeepLinkFromLocation();
  const deepLinkSplashMap = {
    timetable: ['กำลังเปิดระบบตารางเรียน...', 'กำลังซิงค์ตารางเรียนและตารางสอนจากงานวิชาการ'],
    radio: ['กำลังเปิด MST Smart Radio...', 'กำลังเชื่อมต่อคิวเพลงเสียงตามสายสภานักเรียน'],
    portfolio: ['กำลังเปิดคลังพอร์ตโฟลิโอ...', 'กำลังเตรียมแฟ้มสะสมผลงานและรีวิวจากรุ่นพี่'],
    feedback: ['กำลังเปิดศูนย์รับฟังความคิดเห็น...', 'กำลังเชื่อมต่อระบบรับเรื่องร้องเรียนและติดตามสถานะ'],
    evoting: ['กำลังเปิดคูหาลงคะแนน...', 'กำลังตรวจสอบสิทธิ์ผู้มีสิทธิ์ลงคะแนนอิเล็กทรอนิกส์'],
    admission: ['กำลังเปิดระบบรับสมัครสภาฯ...', 'กำลังตรวจสอบข้อมูลและสถานะใบสมัครของคุณ'],
    grades: ['กำลังเปิดระบบวิเคราะห์ผลการเรียน...', 'กำลังเตรียมกราฟ GPAX และเครื่องมือจำลอง TCAS'],
    connect: ['กำลังเปิด MSTSC Connect...', 'กำลังเตรียมหน้ายืนยันตัวตนด้วยอีเมล @mst.ac.th'],
    profile: ['กำลังเปิดบัตรประจำตัวดิจิทัล...', 'กำลังตรวจสอบข้อมูลโปรไฟล์และบัตรของคุณ']
  };
  const splashCopy = initialDeepLink?.view ? deepLinkSplashMap[initialDeepLink.view] : null;
  showAppLoader(
    splashCopy ? splashCopy[0] : (currentLang === 'en' ? 'Signing in...' : 'กำลังเข้าสู่ระบบ...'),
    splashCopy ? splashCopy[1] : ''
  );

  // Mount โมดูลทั้งหมดทันทีผ่าน Static Import
  mountNativeTimetable();
  mountNativeRadio();
  mountNativePortfolio();
  mountNativeFeedback();
  mountNativeEvoting();
  mountNativeAdmission();
  mountNativeGrades();

  // แปลง <select> ทุกจุดในแอปให้เป็น Glassmorphic Custom Dropdown ของระบบเราอัตโนมัติ
  initCustomDropdownEngine();

  applyAllTranslations();
  startBannerAutoPlay();
  initBannerSwipe();
  initPullToRefresh();
  initKeyboardFooterGuard();
  initNativeConnectBindings();
  fetchPortalPublicData();
  window.addEventListener('resize', updateExpandedCardScale);
  setAppLoaderProgress(48);

  // 2. ซิงค์ LIFF Access Token และข้อมูลผู้ใช้ให้พร้อม 100% ก่อนเข้าหน้าย่อย
  const liffInitResult = await initSingleLiffSession();
  if (liffInitResult?.redirecting) return;
  setAppLoaderProgress(88);

  // 3. นำทางไปยังระบบปลายทางทันทีพร้อมตั้งปุ่ม Back ให้กลับหน้าหลักได้ตามธรรมชาติ
  const finalDeepLink = consumePendingDeepLink() || initialDeepLink;
  if (finalDeepLink && ALL_VIEW_IDS.includes(finalDeepLink.view) && finalDeepLink.view !== 'home') {
    viewHistoryStack.splice(0, viewHistoryStack.length, 'home', finalDeepLink.view);

    // คง ?mode=... ไว้บน URL (เช่น mode=teacher สำหรับหน้าตารางสอน)
    try {
      const cleanPath = new URL(window.location.href);
      cleanPath.searchParams.delete('view');
      cleanPath.searchParams.delete('page');
      cleanPath.searchParams.delete('liff.state');
      if (finalDeepLink.mode) cleanPath.searchParams.set('mode', finalDeepLink.mode);
      window.history.replaceState({ view: finalDeepLink.view }, '', `${cleanPath.pathname}${cleanPath.search}#${finalDeepLink.view}`);
    } catch {
      // Ignore history warning
    }

    navigateToView(finalDeepLink.view, {
      pushHistory: false,
      mode: finalDeepLink.mode || undefined,
      forceRefresh: true
    });
    if (finalDeepLink.mode === 'official-photo' && currentUser?.std_id) {
      navigateToView('profile', { pushHistory: false });
      setTimeout(() => {
        if (!isOfficialProfileComplete(currentUser)) openOfficialProfileModal();
      }, 350);
    }
    hideAppLoader();
  } else {
    hideAppLoader();
  }

  document.getElementById('btnToggleLang')?.addEventListener('click', () => {
    triggerHaptic('light');
    currentLang = currentLang === 'th' ? 'en' : 'th';
    localStorage.setItem(LANG_KEY, currentLang);
    applyAllTranslations();
  });

  document.getElementById('headerBackBtn')?.addEventListener('click', goBackView);
  document
    .getElementById('headerBrandBtn')
    ?.addEventListener('click', () => navigateToView('home'));
  document
    .getElementById('headerAvatarBtn')
    ?.addEventListener('click', () => navigateToView('profile'));

  document.getElementById('btnHomeQuickAction')?.addEventListener('click', () => {
    if (currentUser && currentUser.std_id) {
      navigateToView('profile');
    } else {
      navigateToView('connect');
    }
  });

  document
    .getElementById('btnHomeSeeAllMenu')
    ?.addEventListener('click', () => navigateToView('menu'));
  document
    .getElementById('btnHomeProjectsMore')
    ?.addEventListener('click', () => navigateToView('projects'));
  document
    .getElementById('btnHomeNewsMore')
    ?.addEventListener('click', () => navigateToView('news-list'));

  document.getElementById('heroBannerSlides')?.addEventListener('click', (e) => {
    if (bannerSwipeMoved) return;
    const slide = e.target.closest('[data-view-target]');
    if (slide) handleActionElement(slide);
  });
  document.getElementById('heroBannerDots')?.addEventListener('click', (e) => {
    const dot = e.target.closest('button[data-slide-to]');
    if (dot) {
      goToSlide(Number(dot.dataset.slideTo));
      startBannerAutoPlay();
    }
  });

  document.getElementById('quickMenuGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn) handleActionElement(btn);
  });

  document.getElementById('menuTopCardsGrid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn) handleActionElement(btn);
  });

  document
    .getElementById('menuCategoriesContainer')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn) handleActionElement(btn);
    });

  document
    .getElementById('serviceSearchInput')
    ?.addEventListener('input', renderAllServicesMenu);
  document
    .getElementById('btnClearServiceSearch')
    ?.addEventListener('click', () => {
      const inp = document.getElementById('serviceSearchInput');
      if (inp) {
        inp.value = '';
        renderAllServicesMenu();
        inp.focus();
      }
    });

  document.getElementById('homeProjectsList')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-view-target="projects"]');
    if (card) navigateToView('projects');
  });

  document.getElementById('homeNewsList')?.addEventListener('click', (e) => {
    const card = e.target.closest('article[data-news-idx]');
    if (card) openNewsDetailView(Number(card.dataset.newsIdx));
  });

  document.getElementById('allNewsContainer')?.addEventListener('click', (e) => {
    const card = e.target.closest('article[data-news-idx]');
    if (card) openNewsDetailView(Number(card.dataset.newsIdx));
  });

  document
    .getElementById('digitalIdCardWrapper')
    ?.addEventListener('click', () => {
      triggerHaptic('light');
      document
        .getElementById('digitalIdCardInner')
        ?.classList.toggle('is-flipped');
    });

  document
    .getElementById('btnExpandIdCard')
    ?.addEventListener('click', openExpandIdCardModal);

  document
    .getElementById('btnCloseExpandModal')
    ?.addEventListener('click', closeExpandIdCardModal);
  document
    .getElementById('idCardExpandModal')
    ?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeExpandIdCardModal();
    });
  // ปุ่มเปิด/ปิด และอัปโหลดรูปสำหรับข้อมูลบัตรทางการ
  document
    .getElementById('btnOpenCompleteProfileGate')
    ?.addEventListener('click', openOfficialProfileModal);
  document
    .getElementById('btnOpenOfficialProfileModal')
    ?.addEventListener('click', openOfficialProfileModal);
  document
    .getElementById('btnCloseOfficialModal')
    ?.addEventListener('click', closeOfficialProfileModal);

  document
    .getElementById('btnPickOfficialPhoto')
    ?.addEventListener('click', () => {
      const btn = document.getElementById('btnPickOfficialPhoto');
      if (btn?.dataset.photoLocked === 'true') {
        showPhotoLockedAlert(currentUser);
        return;
      }
      document.getElementById('inpOfficialPhotoFile')?.click();
    });

  document
    .getElementById('inpOfficialPhotoFile')
    ?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        window.Swal?.fire({
          icon: 'error',
          title: 'ชนิดไฟล์ไม่รองรับ',
          text: 'รองรับเฉพาะไฟล์รูปภาพ JPG, PNG หรือ WEBP เท่านั้น',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        e.target.value = '';
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        window.Swal?.fire({
          icon: 'error',
          title: 'ไฟล์ใหญ่เกินไป',
          text: 'ขนาดรูปภาพต้องไม่เกิน 10 MB',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        e.target.value = '';
        return;
      }
      try {
        const b64 = await preparePortraitPhotoBase64(file);
        pendingOfficialPhotoBase64 = b64;
        const previewImg = document.getElementById('officialPhotoPreview');
        const placeholder = document.getElementById('officialPhotoPlaceholder');
        if (previewImg && placeholder) {
          previewImg.src = b64;
          previewImg.classList.remove('hidden');
          placeholder.classList.add('hidden');
        }
        document.getElementById('officialAiErrorBox')?.classList.add('hidden');
      } catch (err) {
        window.Swal?.fire({
          icon: 'error',
          title: 'อ่านไฟล์รูปไม่สำเร็จ',
          text: err.message,
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
      }
      e.target.value = '';
    });

  document
    .getElementById('btnSubmitOfficialProfile')
    ?.addEventListener('click', submitOfficialProfileModal);

  const flipExpandedCard = () => {
    triggerHaptic('light');
    document.getElementById('expandCardInner')?.classList.toggle('is-flipped');
  };
  document
    .getElementById('btnFlipExpandModal')
    ?.addEventListener('click', flipExpandedCard);
  document
    .getElementById('expandCardScene')
    ?.addEventListener('click', flipExpandedCard);

  document
    .getElementById('profileShortcutsGrid')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn) handleActionElement(btn);
    });

  document
    .getElementById('btnGuestConnectLogin')
    ?.addEventListener('click', () => navigateToView('connect'));
  document
    .getElementById('btnManageConnectAccount')
    ?.addEventListener('click', () => navigateToView('connect'));
  document
    .getElementById('btnGuestOpenProjects')
    ?.addEventListener('click', () => navigateToView('projects'));
  document
    .getElementById('btnGuestOpenPages')
    ?.addEventListener('click', () => navigateToView('pages'));

  document
    .getElementById('btnProfileLogout')
    ?.addEventListener('click', promptUnlinkAccount);
  document
    .getElementById('btnConnectUnlinkAccount')
    ?.addEventListener('click', promptUnlinkAccount);
  document
    .getElementById('btnConnectGoProfileCard')
    ?.addEventListener('click', () => navigateToView('profile'));

  registerNativeViewController('connect', () => {
    renderUserIdentityUI();
  });

  document.querySelectorAll('button[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => navigateToView(btn.dataset.tab));
  });
});