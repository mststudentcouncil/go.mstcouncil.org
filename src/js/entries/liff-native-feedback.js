/**
 * @file liff-native-feedback.js
 * @description โมดูลศูนย์รับฟังความคิดเห็นและแจ้งเรื่องร้องเรียน Public Hearing (Full-Featured Native View ใน MSTSC CONNECT)
 * รวมฟีเจอร์และข้อความทางการครบ 100% (Agreement, ข้อมูลติดต่อ, ติดตามเรื่อง, ดูรูปเต็มจอ, REGIS 2FA และแดชบอร์ดสภานักเรียน)
 * ทุกหน้าเป็นการสลับหน้าเต็มจอแบบสมูท (Zero Popups / Strict CSP / XSS-Safe)
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { resolveDefaultAvatar } from '../utils/default-avatar.js';
import {
  getAppState,
  hideAppLoader,
  navigateToView,
  registerNativeViewController,
  resolveImageUrl,
  showAppLoader,
  triggerHaptic
} from './liff-richmenu.main.js';

const CLOUD_RUN_FEEDBACK_API = ENV_CONFIG.ENDPOINTS.FEEDBACK;
const CACHE_USER_KEY = ENV_CONFIG.STORAGE_KEYS.HEARING_USER_PREFIX;
const CACHE_ADMIN_KEY = ENV_CONFIG.STORAGE_KEYS.HEARING_ADMIN_PREFIX;

let userData = null;
let adminName = '';
let globalComplaints = [];
let complaintsLoadedOnce = false;
let currentTrackMode = 'my';
let lastImageReturnScreen = 'fb_detailScreen';

const CATEGORY_HINTS = Object.freeze({
  'การเรียนการสอน': 'เช่น คุณภาพการสอน, เนื้อหาหลักสูตร, ภาระงาน, สื่อการเรียน',
  'สิ่งแวดล้อมและความสะอาด': 'เช่น ห้องน้ำ, อาคารเรียน, ความสะอาดบริเวณโรงเรียน, ขยะ',
  'ความปลอดภัยในโรงเรียน': 'เช่น จุดเสี่ยงอุบัติเหตุ, อุปกรณ์ชำรุด, การกลั่นแกล้ง (Bullying)',
  'อาหารและสวัสดิการ': 'เช่น คุณภาพและราคาอาหารโรงอาหาร, สหกรณ์, ตู้น้ำดื่ม',
  'สิทธิ์นักเรียนและกฎระเบียบ': 'เช่น ข้อเสนอแนะเกี่ยวกับระเบียบโรงเรียน, สิทธิ์นักเรียน',
  'การบริหารจัดการโรงเรียน': 'เช่น การประชาสัมพันธ์, กิจกรรมภายในโรงเรียน',
  'ข้อเสนอแนะทั่วไป / คำชม': 'เช่น เสนอแนะกิจกรรมใหม่, ชื่นชมครูหรือบุคลากร',
  'สำหรับบุคคลภายนอก': 'เช่น ข้อเสนอแนะหรือเรื่องติดต่อจากผู้ปกครองและบุคคลทั่วไป'
});

function inferGenderFromName(nameStr, fallback = 'ไม่ระบุ') {
  const s = String(nameStr || '').trim();
  if (/^(นาย|เด็กชาย|ด\.ช\.|ว่าที่\s*ร\.ต\.ชาย)/.test(s)) return 'ชาย';
  if (/^(นางสาว|น\.ส\.|นาง|เด็กหญิง|ด\.ญ\.|ว่าที่\s*ร\.ต\.หญิง)/.test(s)) return 'หญิง';
  if (fallback === 'ชาย' || fallback === 'หญิง') return fallback;
  return 'ไม่ระบุ';
}

function formatPhoneDisplay(rawPhone) {
  if (!rawPhone || rawPhone === '-') return '-';
  let s = String(rawPhone).replace(/\.0$/, '').trim();
  if (s.length === 9 && !s.startsWith('0')) s = '0' + s;
  return s || '-';
}

function normalizeUserObj(u) {
  if (!u) return null;
  const copy = { ...u };
  copy.phone = formatPhoneDisplay(copy.phone);
  copy.gender = inferGenderFromName(copy.name, copy.gender);
  return copy;
}

function getEffectiveUid() {
  const { liffProfile, currentUser } = getAppState();
  if (liffProfile?.userId) return liffProfile.userId;
  if (currentUser?.std_id) return `mst_${currentUser.std_id}`;
  return 'guest_local';
}

async function smartFeedbackApi(actionName, payload = {}) {
  const { lineAccessToken } = getAppState();
  const sep = CLOUD_RUN_FEEDBACK_API.includes('?') ? '&' : '?';
  const res = await fetch(`${CLOUD_RUN_FEEDBACK_API}${sep}t=${Date.now()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: actionName,
      ...payload,
      lineAccessToken: lineAccessToken || ''
    })
  });
  return res.json();
}

function showFeedbackSubScreen(subId) {
  [
    'fb_gateScreen',
    'fb_extRegisterScreen',
    'fb_homeScreen',
    'fb_profileScreen',
    'fb_agreementScreen',
    'fb_formScreen',
    'fb_trackScreen',
    'fb_detailScreen',
    'fb_imagePreviewScreen',
    'fb_verifyAdminScreen',
    'fb_adminDashboardScreen',
    'fb_adminEditScreen'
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

function getBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve({ base64: reader.result, mimeType: file.type });
    reader.onerror = (err) => reject(err);
  });
}

function buildImageButtonsHtml(imagesStr) {
  if (!imagesStr || imagesStr === '-' || !String(imagesStr).includes('http')) return '';
  const urls = String(imagesStr)
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));
  if (urls.length === 0) return '';
  return (
    '<div class="flex flex-wrap gap-2 mt-2.5">' +
    urls
      .map(
        (u, idx) => `
      <button type="button" data-fb-img-url="${escapeHTML(u)}" class="bg-purple-50 text-mstPurple border border-purple-200 px-3 py-1.5 rounded-xl text-[11px] font-bold hover:bg-mstPurple hover:text-white transition-colors flex items-center gap-1.5 shadow-2xs cursor-pointer">
        <i class="fas fa-image"></i> ดูรูปแนบ ${urls.length > 1 ? idx + 1 : ''}
      </button>
    `
      )
      .join('') +
    '</div>'
  );
}

function openImagePreviewScreen(rawUrl, returnScreenId) {
  const safeUrl = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(safeUrl) && !safeUrl.startsWith('/')) return;
  triggerHaptic('light');
  lastImageReturnScreen = returnScreenId || 'fb_detailScreen';

  const imgEl = document.getElementById('fb_previewImg');
  const openOrigEl = document.getElementById('fb_previewOpenOrig');
  if (imgEl) imgEl.src = resolveImageUrl(safeUrl, safeUrl);
  if (openOrigEl) openOrigEl.href = safeUrl;

  showFeedbackSubScreen('fb_imagePreviewScreen');
}

function updateHomeUserBanner() {
  if (!userData) return;
  const statusTxt = userData.statusDisplay || userData.userStatus || 'ผู้ใช้งาน';
  safeSetText(
    document.getElementById('fb_activeUserGreeting'),
    `${userData.name || '-'} (${statusTxt})`
  );
}

// =========================================================================
// 1. หน้าข้อมูลติดต่อของฉัน (Profile & Contact Edit)
// =========================================================================
function openContactProfileScreen() {
  if (!userData) return;
  triggerHaptic('light');

  const { currentUser } = getAppState();
  const isConnectUser = Boolean(userData.std_id);
  const matchedGender = inferGenderFromName(userData.name, userData.gender);
  userData.gender = matchedGender;

  const imgEl = document.getElementById('fb_profImg');
  if (imgEl) {
    const fallbackAvatar = resolveDefaultAvatar({
      prefix: currentUser?.prefix,
      fullName: userData.name,
      gender: matchedGender,
      level: currentUser?.level || userData.userStatus,
      role: currentUser?.role
    });
    const officialUrl = currentUser?.officialPhotoUrl || userData.officialPhotoUrl || '';
    imgEl.onerror = () => {
      imgEl.onerror = null;
      imgEl.src = fallbackAvatar;
    };
    imgEl.src = officialUrl ? resolveImageUrl(officialUrl, fallbackAvatar) : fallbackAvatar;
  }
  safeSetText(document.getElementById('fb_profViewName'), userData.name || '-');
  safeSetText(
    document.getElementById('fb_profViewStatus'),
    userData.statusDisplay || userData.userStatus || 'ผู้ใช้งาน'
  );
  safeSetText(document.getElementById('fb_profViewGender'), `เพศ: ${matchedGender}`);
  safeSetText(document.getElementById('fb_profViewEmail'), userData.email || '-');
  safeSetText(document.getElementById('fb_profViewPhone'), formatPhoneDisplay(userData.phone));

  const editName = document.getElementById('fb_editName');
  const editGender = document.getElementById('fb_editGender');
  const editEmail = document.getElementById('fb_editEmail');
  const editPhone = document.getElementById('fb_editPhone');
  const editStatusGroup = document.getElementById('fb_editStatusGroup');
  const editStatus = document.getElementById('fb_editStatus');
  const lockNotice = document.getElementById('fb_connectLockNotice');

  if (editName) editName.value = userData.name || '';
  if (editGender) editGender.value = matchedGender;
  if (editEmail) editEmail.value = userData.email && userData.email !== '-' ? userData.email : '';
  if (editPhone) {
    editPhone.value =
      userData.phone && userData.phone !== '-' ? formatPhoneDisplay(userData.phone) : '';
  }

  if (isConnectUser) {
    lockNotice?.classList.remove('hidden');
    editStatusGroup?.classList.add('hidden');
    if (editName) editName.disabled = true;
    if (editGender) editGender.disabled = true;
    if (editEmail) editEmail.disabled = true;
  } else {
    lockNotice?.classList.add('hidden');
    editStatusGroup?.classList.remove('hidden');
    if (editStatus && userData.userStatus) editStatus.value = userData.userStatus;
    if (editName) editName.disabled = false;
    if (editGender) editGender.disabled = false;
    if (editEmail) editEmail.disabled = false;
  }

  document.getElementById('fb_profileViewBox')?.classList.remove('hidden');
  document.getElementById('fb_profileEditForm')?.classList.add('hidden');
  showFeedbackSubScreen('fb_profileScreen');
}

// =========================================================================
// 2. หน้าติดตามสถานะและรายละเอียดเคส (User Tracking & Detail)
// =========================================================================
function renderTrackingCards(mode) {
  const uid = getEffectiveUid();
  safeSetText(
    document.getElementById('fb_trackTitle'),
    mode === 'my' ? 'ติดตามเรื่องของฉัน' : 'รายการรับเรื่องทั้งหมด'
  );

  const publicConsents = ['ยินยอม', 'อนุญาตให้เผยแพร่'];
  const filtered =
    mode === 'my'
      ? globalComplaints.filter(
          (c) =>
            c.LineUID === uid ||
            (userData?.name && c.Name === userData.name && Boolean(c.LineUID))
        )
      : globalComplaints.filter((c) =>
          publicConsents.includes(String(c.PublicConsent || '').trim())
        );

  const container = document.getElementById('fb_trackList');
  if (!container) return;

  if (filtered.length === 0) {
    container.innerHTML =
      '<div class="text-center text-gray-400 py-10 bg-white rounded-[22px] border border-gray-100"><i class="fas fa-folder-open text-3xl mb-2 opacity-40 text-mstPurple block"></i><p class="font-bold text-xs">ไม่พบรายการข้อมูล</p></div>';
    return;
  }

  container.innerHTML = filtered
    .map((item) => {
      const st = String(item.AdminStatus || 'รอดำเนินการ');
      const statusColor =
        st === 'ดำเนินการเสร็จสิ้น' || st === 'เสร็จสิ้น'
          ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
          : st.includes('กำลัง') || st === 'รับเรื่องแล้ว'
            ? 'bg-blue-100 text-blue-700 border-blue-200'
            : st.includes('ไม่') || st.includes('ปฏิเสธ')
              ? 'bg-rose-100 text-rose-700 border-rose-200'
              : 'bg-amber-100 text-amber-800 border-amber-200';
      const safeId = escapeHTML(item.ID);
      return `
        <div data-view-details-id="${safeId}" class="bg-white p-4 rounded-[20px] shadow-[0_2px_10px_rgba(0,0,0,0.04)] border border-gray-100 cursor-pointer active:scale-[0.99] transition">
          <div class="flex justify-between items-center mb-2 gap-2">
            <span class="text-[10px] font-bold text-gray-500 bg-slate-100 px-2 py-0.5 rounded-md font-mono border border-gray-200">${safeId}</span>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${statusColor} shrink-0">${escapeHTML(st)}</span>
          </div>
          <h4 class="font-black text-mstPurple text-xs mb-1 flex items-start gap-1.5"><i class="fas fa-tag mt-0.5 text-mstYellow shrink-0"></i> <span>${escapeHTML(item.Category)}</span></h4>
          <p class="text-xs text-gray-600 line-clamp-2 leading-relaxed bg-slate-50 p-2.5 rounded-xl border border-gray-100 break-words">${escapeHTML(item.Details)}</p>
          <div class="mt-2.5 pt-2 border-t border-gray-100 flex justify-between items-center text-[10.5px] text-gray-400 font-bold">
            <span><i class="far fa-calendar-alt mr-1"></i> ${escapeHTML(new Date(item.Timestamp).toLocaleDateString('th-TH'))}</span>
            <span class="text-mstPurple bg-purple-50 px-2.5 py-0.5 rounded-full">ดูรายละเอียด <i class="fas fa-chevron-right text-[8px]"></i></span>
          </div>
        </div>`;
    })
    .join('');
}

async function refreshComplaintsFromServer(silent = false) {
  const icon = document.getElementById('fb_trackRefreshIcon');
  if (icon) icon.classList.add('fa-spin');
  if (!silent) showAppLoader('กำลังอัปเดตข้อมูลล่าสุด...');
  try {
    const result = await smartFeedbackApi('getComplaints', { uid: getEffectiveUid() });
    if (result && Array.isArray(result.data)) {
      globalComplaints = result.data.slice().reverse();
      complaintsLoadedOnce = true;
    }
  } catch {
    // Ignore network error
  }
  if (!silent) hideAppLoader();
  if (icon) icon.classList.remove('fa-spin');
}

async function openTrackingScreen(mode) {
  triggerHaptic('light');
  currentTrackMode = mode;
  if (!complaintsLoadedOnce) {
    await refreshComplaintsFromServer(false);
  }
  renderTrackingCards(mode);
  showFeedbackSubScreen('fb_trackScreen');
}

function openCaseDetailView(id) {
  const item = globalComplaints.find((c) => c.ID === id);
  if (!item) return;
  triggerHaptic('light');

  const uid = getEffectiveUid();
  const st = String(item.AdminStatus || 'รอดำเนินการ');
  const statusColor =
    st === 'ดำเนินการเสร็จสิ้น' || st === 'เสร็จสิ้น'
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : st.includes('กำลัง') || st === 'รับเรื่องแล้ว'
        ? 'text-blue-700 bg-blue-50 border-blue-200'
        : st.includes('ไม่') || st.includes('ปฏิเสธ')
          ? 'text-rose-700 bg-rose-50 border-rose-200'
          : 'text-amber-800 bg-amber-50 border-amber-200';

  let complainantName = item.Name;
  if (item.PublicConsent === 'ไม่ยินยอม' && item.LineUID !== uid) {
    complainantName = 'ผู้ไม่ประสงค์ออกนาม';
  }

  const detailEl = document.getElementById('fb_detailContent');
  if (!detailEl) return;

  detailEl.innerHTML = `
    <div class="text-center border-b border-gray-100 pb-3.5 mb-3.5">
      <span class="inline-block px-3.5 py-1 rounded-full text-xs font-black border ${statusColor} mb-1.5 shadow-2xs">${escapeHTML(st)}</span>
      <p class="text-[11px] text-gray-500 font-mono font-bold">รหัสเรื่อง: ${escapeHTML(item.ID)}</p>
    </div>
    <div class="space-y-3 text-xs">
      <div class="flex justify-between items-center bg-slate-50 p-2.5 rounded-xl border border-gray-100">
        <span class="text-gray-500 font-bold"><i class="far fa-clock mr-1"></i> วันที่แจ้งเรื่อง</span>
        <span class="font-bold text-gray-800">${escapeHTML(new Date(item.Timestamp).toLocaleString('th-TH'))}</span>
      </div>
      <div>
        <p class="text-gray-500 font-bold mb-1"><i class="fas fa-tag mr-1"></i> หมวดหมู่</p>
        <p class="font-black text-mstPurple bg-purple-50 p-2.5 rounded-xl border border-purple-100">${escapeHTML(item.Category)}</p>
      </div>
      <div>
        <p class="text-gray-500 font-bold mb-1"><i class="fas fa-comment-dots mr-1"></i> รายละเอียด</p>
        <p class="text-gray-700 bg-slate-50 p-3.5 rounded-xl leading-relaxed border border-gray-100 whitespace-pre-wrap break-words">${escapeHTML(item.Details)}</p>
        ${buildImageButtonsHtml(item.Images)}
      </div>
      <div class="flex items-center gap-2.5 bg-slate-50 p-2.5 rounded-xl border border-gray-100">
        <div class="w-9 h-9 bg-purple-50 rounded-full flex items-center justify-center text-mstPurple border border-purple-100 shrink-0"><i class="fas fa-user"></i></div>
        <div class="min-w-0">
          <p class="text-gray-400 text-[10px] font-bold uppercase">ผู้แจ้งเรื่อง</p>
          <p class="font-bold text-gray-800 truncate">${escapeHTML(complainantName)}</p>
        </div>
      </div>
      <div class="pt-3.5 border-t-2 border-dashed border-purple-100 space-y-2.5">
        <h4 class="font-black text-mstPurple flex items-center gap-1.5 text-xs">
          <i class="fas fa-clipboard-check text-mstYellow text-base"></i> ผลการดำเนินการของสภานักเรียน
        </h4>
        <div class="bg-gradient-to-br from-purple-50/70 via-white to-amber-50/40 rounded-2xl p-4 border border-purple-100 space-y-2.5">
          <div>
            <p class="text-gray-400 text-[10px] font-bold uppercase tracking-wider">ผู้รับผิดชอบเรื่อง</p>
            <p class="font-black text-mstPurple text-sm border-b border-purple-100 pb-2 mt-0.5">${escapeHTML(item.Responsible && item.Responsible !== '-' ? item.Responsible : 'อยู่ระหว่างมอบหมายงาน')}</p>
          </div>
          <div class="bg-white p-3 rounded-xl border border-purple-100/80 shadow-2xs">
            <p class="text-mstPurple text-[10px] font-black mb-1 uppercase tracking-wider"><i class="fas fa-wrench text-amber-500 mr-1"></i> การแก้ไขปัญหา / ผลการดำเนินงาน</p>
            <p class="text-gray-800 whitespace-pre-wrap leading-relaxed font-semibold text-xs break-words">${escapeHTML(item.Resolution || '-')}</p>
          </div>
          <div class="bg-slate-50 p-2.5 rounded-xl border border-gray-100">
            <p class="text-gray-400 text-[10px] font-bold"><i class="fas fa-info-circle text-mstPurple/70 mr-1"></i> หมายเหตุเพิ่มเติม</p>
            <p class="text-xs text-gray-600 font-medium mt-0.5 break-words">${escapeHTML(item.Remarks || '-')}</p>
          </div>
        </div>
      </div>
    </div>
  `;

  showFeedbackSubScreen('fb_detailScreen');
}

// =========================================================================
// 3. ระบบผู้ดูแลระบบสภานักเรียน (REGIS 2FA + Full KPI + Analytics + Filters + CSV)
// =========================================================================
function showVerifyFailedAlert(reasonText, reasonCode = '') {
  if (reasonCode === 'ALUMNI_EXPIRED') {
    window.Swal?.fire({
      imageUrl: '/logo.webp',
      imageWidth: 68,
      title: 'สิ้นสุดวาระการปฏิบัติหน้าที่',
      html: `
        <p class="text-xs text-amber-800 font-bold mb-3 leading-relaxed">${escapeHTML(reasonText)}</p>
        <div class="bg-amber-50 p-3.5 rounded-2xl border border-amber-200 text-left">
          <p class="text-xs font-black text-amber-900 mb-1"><i class="fas fa-shield-halved mr-1"></i> นโยบายความปลอดภัยและ PDPA</p>
          <p class="text-xs text-amber-800/90 leading-relaxed">ระบบจัดการเรื่องร้องเรียนสงวนสิทธิ์เฉพาะคณะกรรมการสภานักเรียนที่ดำรงตำแหน่งในปีการศึกษาปัจจุบันเท่านั้น</p>
        </div>
      `,
      confirmButtonText: 'รับทราบ',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const showRegisBtn = reasonCode !== 'WRONG_ID_CARD';
  window.Swal?.fire({
    imageUrl: '/logo.webp',
    imageWidth: 68,
    title: 'ตรวจสอบสิทธิ์ไม่ผ่าน!',
    html: `
      <p class="text-xs text-red-600 font-bold mb-3">${escapeHTML(reasonText)}</p>
      <div class="bg-purple-50 p-3.5 rounded-2xl border border-purple-100 text-left">
        <p class="text-xs font-black text-mstPurple mb-1"><i class="fas fa-info-circle text-mstYellow mr-1"></i> สำหรับคณะกรรมการสภานักเรียน</p>
        <p class="text-xs text-gray-600 leading-relaxed">ต้องใช้รหัสนักเรียน 5 หลัก และเลขประจำตัวประชาชน 13 หลักที่ตรงกับที่รายงานตัวไว้ในระบบ <b>REGIS</b> เท่านั้น</p>
      </div>
    `,
    showCancelButton: showRegisBtn,
    confirmButtonText: showRegisBtn ? '<i class="fas fa-copy mr-1"></i> คัดลอกลิงก์ระบบ REGIS' : 'ลองใหม่อีกครั้ง',
    cancelButtonText: 'ลองใหม่อีกครั้ง',
    confirmButtonColor: '#4C1D95',
    cancelButtonColor: '#9ca3af',
    reverseButtons: true,
    customClass: { popup: 'swal-glass' }
  }).then((result) => {
    if (showRegisBtn && result.isConfirmed) {
      navigator.clipboard.writeText('https://regis.mstcouncil.org/').then(() => {
        window.Swal?.fire({
          icon: 'success',
          title: 'คัดลอกลิงก์สำเร็จ',
          text: 'นำลิงก์ไปเปิดในเบราว์เซอร์เพื่อรายงานตัวได้เลย',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
      });
    }
  });
}

function populateAdminCategoryDropdown() {
  const catSelect = document.getElementById('fb_adminCategoryFilter');
  if (!catSelect) return;
  const currentVal = catSelect.value || 'all';
  const categories = [...new Set(globalComplaints.map((c) => c.Category).filter(Boolean))];
  let catHtml = '<option value="all">ทุกหมวดหมู่ปัญหา</option>';
  categories.forEach((cat) => {
    catHtml += `<option value="${escapeHTML(cat)}">${escapeHTML(cat)}</option>`;
  });
  catSelect.innerHTML = catHtml;
  catSelect.value = categories.includes(currentVal) ? currentVal : 'all';
}

function getFilteredAdminComplaints() {
  const kw = (document.getElementById('fb_adminSearchInput')?.value || '').toLowerCase().trim();
  const statusTerm = document.getElementById('fb_adminStatusFilter')?.value || 'all';
  const catTerm = document.getElementById('fb_adminCategoryFilter')?.value || 'all';
  const assignTerm = document.getElementById('fb_adminAssignFilter')?.value || 'all';
  const consentTerm = document.getElementById('fb_adminConsentFilter')?.value || 'all';

  return globalComplaints.filter((c) => {
    const st = String(c.AdminStatus || 'รอดำเนินการ').trim();
    const resp = String(c.Responsible || '').trim();
    const phone = formatPhoneDisplay(c.Phone || c.phone || '');

    const matchKw =
      !kw ||
      `${c.ID || ''} ${c.Category || ''} ${c.Details || ''} ${c.Name || ''} ${resp} ${phone}`
        .toLowerCase()
        .includes(kw);

    let matchSt = true;
    if (statusTerm !== 'all') {
      if (statusTerm === 'กำลังดำเนินการ') {
        matchSt = st === 'กำลังดำเนินการ' || st === 'รับเรื่องแล้ว';
      } else if (statusTerm === 'เสร็จสิ้น') {
        matchSt = st === 'เสร็จสิ้น' || st === 'ดำเนินการเสร็จสิ้น';
      } else {
        matchSt = st === statusTerm;
      }
    }

    const matchCat = catTerm === 'all' || c.Category === catTerm;

    let matchAssign = true;
    if (assignTerm === 'mine') {
      matchAssign = Boolean(adminName && resp && (resp.includes(adminName) || adminName.includes(resp)));
    } else if (assignTerm === 'unassigned') {
      matchAssign = !resp || resp === '-';
    }

    const matchConsent =
      consentTerm === 'all' ||
      (consentTerm === 'ยินยอม'
        ? ['ยินยอม', 'อนุญาตให้เผยแพร่'].includes(String(c.PublicConsent || '').trim())
        : String(c.PublicConsent || '').trim() === 'ไม่ยินยอม');

    return matchKw && matchSt && matchCat && matchAssign && matchConsent;
  });
}

function updateAdminAnalyticsAndCards() {
  const total = globalComplaints.length;
  let pending = 0;
  let accepted = 0;
  let inProgress = 0;
  let done = 0;
  let rejected = 0;
  let mine = 0;
  let publicCount = 0;
  let privateCount = 0;
  const catMap = {};

  globalComplaints.forEach((c) => {
    const st = String(c.AdminStatus || 'รอดำเนินการ').trim();
    if (st === 'เสร็จสิ้น' || st === 'ดำเนินการเสร็จสิ้น') done++;
    else if (st === 'รับเรื่องแล้ว') accepted++;
    else if (st.includes('กำลัง')) inProgress++;
    else if (st.includes('ปฏิเสธ') || st.includes('ไม่')) rejected++;
    else pending++;

    if (['ยินยอม', 'อนุญาตให้เผยแพร่'].includes(String(c.PublicConsent || '').trim())) {
      publicCount++;
    } else {
      privateCount++;
    }

    const resp = String(c.Responsible || '').trim();
    if (adminName && resp && (resp.includes(adminName) || adminName.includes(resp))) {
      mine++;
    }

    const cat = c.Category || 'ไม่ระบุหมวดหมู่';
    catMap[cat] = (catMap[cat] || 0) + 1;
  });

  const activeProgress = accepted + inProgress;
  const doneRate = total > 0 ? Math.round((done / total) * 100) : 0;

  safeSetText(document.getElementById('fb_kpiTotal'), String(total));
  safeSetText(document.getElementById('fb_kpiPublicRatio'), `สาธารณะ ${publicCount} • ลับ ${privateCount}`);
  safeSetText(document.getElementById('fb_kpiPending'), String(pending));
  safeSetText(document.getElementById('fb_kpiProgress'), String(activeProgress));
  safeSetText(document.getElementById('fb_kpiAcceptedSub'), `รับเรื่อง ${accepted} • ทำอยู่ ${inProgress}`);
  safeSetText(document.getElementById('fb_kpiDone'), String(done));
  safeSetText(document.getElementById('fb_kpiDoneRate'), `สำเร็จ ${doneRate}%`);
  safeSetText(document.getElementById('fb_kpiRejected'), String(rejected));
  safeSetText(document.getElementById('fb_kpiMine'), String(mine));

  const sortedCats = Object.entries(catMap).sort((a, b) => b[1] - a[1]);
  const catBox = document.getElementById('fb_catBreakdownList');
  if (catBox) {
    catBox.innerHTML =
      sortedCats.length === 0
        ? '<p class="text-xs text-gray-400 text-center py-2">ยังไม่มีข้อมูลหมวดหมู่</p>'
        : sortedCats
            .map(([catName, count]) => {
              const pct = total > 0 ? Math.round((count / total) * 100) : 0;
              const safeCat = escapeHTML(catName);
              return `
                <div data-fb-cat="${safeCat}" class="bg-slate-50 hover:bg-purple-50 p-2.5 rounded-xl border border-gray-100 cursor-pointer transition">
                  <div class="flex justify-between items-center text-[11px] font-bold mb-1">
                    <span class="text-gray-700 truncate pr-2">${safeCat}</span>
                    <span class="text-mstPurple shrink-0">${count} เรื่อง (${pct}%)</span>
                  </div>
                  <div class="w-full bg-gray-200/70 h-1.5 rounded-full overflow-hidden">
                    <div class="bg-gradient-to-r from-mstPurple to-purple-500 h-full rounded-full" style="width: ${pct}%"></div>
                  </div>
                </div>`;
            })
            .join('');
  }

  const filtered = getFilteredAdminComplaints();
  safeSetText(document.getElementById('fb_filteredCountBadge'), `${filtered.length} รายการ`);

  const box = document.getElementById('fb_adminCardsContainer');
  if (!box) return;

  if (filtered.length === 0) {
    box.innerHTML =
      '<div class="bg-white p-8 rounded-[22px] text-center text-xs font-bold text-gray-400 border border-gray-100"><i class="fas fa-folder-open text-3xl mb-2 opacity-40 block"></i>ไม่พบรายการเคสที่ตรงกับเงื่อนไข</div>';
    return;
  }

  box.innerHTML = filtered
    .map((c) => {
      const safeId = escapeHTML(c.ID);
      const st = String(c.AdminStatus || 'รอดำเนินการ');
      const phoneStr = formatPhoneDisplay(c.Phone || c.phone);
      const userRole = c.UserStatus || c.userStatus || c.Status || 'ไม่ระบุ';
      const userGender = c.Gender || c.gender || '';
      const userEmail = c.Email || c.email || '-';
      const isPrivate = String(c.PublicConsent || '').trim() === 'ไม่ยินยอม';
      const dateStr = new Date(c.Timestamp).toLocaleString('th-TH', {
        dateStyle: 'medium',
        timeStyle: 'short'
      });

      let statusIcon = '<i class="fas fa-clock mr-1"></i>';
      let badgeClass = 'bg-amber-100 text-amber-800 border-amber-200';
      if (st === 'เสร็จสิ้น' || st === 'ดำเนินการเสร็จสิ้น') {
        statusIcon = '<i class="fas fa-check-circle mr-1"></i>';
        badgeClass = 'bg-emerald-100 text-emerald-700 border-emerald-200';
      } else if (st.includes('กำลัง') || st === 'รับเรื่องแล้ว') {
        statusIcon = '<i class="fas fa-spinner fa-spin mr-1"></i>';
        badgeClass = 'bg-blue-100 text-blue-700 border-blue-200';
      } else if (st.includes('ปฏิเสธ')) {
        statusIcon = '<i class="fas fa-times-circle mr-1"></i>';
        badgeClass = 'bg-rose-100 text-rose-700 border-rose-200';
      }

      const consentBadge = isPrivate
        ? '<span class="px-2 py-0.5 rounded-md text-[9.5px] font-bold bg-rose-50 text-rose-600 border border-rose-200"><i class="fas fa-eye-slash mr-1"></i>ปกปิดชื่อ</span>'
        : '<span class="px-2 py-0.5 rounded-md text-[9.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"><i class="fas fa-globe mr-1"></i>สาธารณะ</span>';

      const resolutionPreview =
        c.Resolution && c.Resolution !== '-'
          ? `<div class="bg-purple-50/70 p-2.5 rounded-xl border border-purple-100 text-[11px] text-gray-700">
               <span class="font-black text-mstPurple block mb-0.5"><i class="fas fa-wrench mr-1"></i> การแก้ไขปัญหา:</span>
               <p class="line-clamp-2 break-words">${escapeHTML(c.Resolution)}</p>
             </div>`
          : '';

      return `
        <div class="bg-white p-4 rounded-[22px] shadow-[0_2px_10px_rgba(0,0,0,0.04)] border border-purple-100/80 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="flex items-center gap-1.5">
              <span class="text-[10px] font-mono font-bold text-gray-600 bg-slate-100 px-2 py-0.5 rounded-md border border-gray-200">#${safeId}</span>
              ${consentBadge}
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass} shrink-0">${statusIcon}${escapeHTML(st)}</span>
          </div>

          <h4 class="text-xs font-black text-mstPurple flex items-start gap-1.5">
            <i class="fas fa-tag mt-0.5 text-mstYellow shrink-0"></i>
            <span>${escapeHTML(c.Category)}</span>
          </h4>

          <div class="bg-slate-50 p-3 rounded-xl border border-gray-100">
            <p class="text-xs text-gray-700 leading-relaxed whitespace-pre-wrap break-words line-clamp-4">${escapeHTML(c.Details)}</p>
            ${buildImageButtonsHtml(c.Images)}
          </div>

          ${resolutionPreview}

          <div class="bg-slate-50/70 p-3 rounded-xl text-[11px] space-y-1.5 border border-gray-100">
            <div class="flex justify-between items-center gap-2">
              <span class="text-gray-400 font-bold shrink-0"><i class="fas fa-user w-3.5 text-mstPurple/70"></i> ผู้แจ้ง</span>
              <span class="font-black text-gray-800 truncate">${escapeHTML(c.Name || '-')} <span class="text-[9.5px] font-bold text-mstPurple bg-purple-50 px-1.5 py-0.5 rounded border border-purple-100">${escapeHTML(userRole)}${userGender ? ' • ' + escapeHTML(userGender) : ''}</span></span>
            </div>
            <div class="flex justify-between items-center gap-2">
              <span class="text-gray-400 font-bold shrink-0"><i class="fas fa-phone w-3.5 text-emerald-600/70"></i> เบอร์โทร</span>
              ${
                phoneStr !== '-'
                  ? `<a href="tel:${escapeHTML(phoneStr)}" class="font-black text-emerald-700 underline">${escapeHTML(phoneStr)}</a>`
                  : '<span class="text-gray-400">-</span>'
              }
            </div>
            ${
              userEmail && userEmail !== '-'
                ? `<div class="flex justify-between items-center gap-2">
                     <span class="text-gray-400 font-bold shrink-0"><i class="fas fa-envelope w-3.5 text-blue-500/70"></i> อีเมล</span>
                     <span class="font-semibold text-gray-600 truncate">${escapeHTML(userEmail)}</span>
                   </div>`
                : ''
            }
            <div class="flex justify-between items-center gap-2">
              <span class="text-gray-400 font-bold shrink-0"><i class="far fa-calendar-alt w-3.5 text-amber-500"></i> วันที่แจ้ง</span>
              <span class="font-bold text-gray-600">${escapeHTML(dateStr)}</span>
            </div>
            <div class="flex justify-between items-center gap-2 pt-1 border-t border-gray-200/70">
              <span class="text-gray-400 font-bold shrink-0"><i class="fas fa-user-shield w-3.5 text-mstPurple"></i> ผู้รับผิดชอบ</span>
              <span class="font-black truncate ${c.Responsible && c.Responsible !== '-' ? 'text-mstPurple' : 'text-gray-400'}">${escapeHTML(c.Responsible && c.Responsible !== '-' ? c.Responsible : 'ยังไม่มีผู้รับผิดชอบ')}</span>
            </div>
          </div>

          <div class="flex gap-2 pt-0.5">
            <button type="button" data-copy-case-id="${safeId}" class="bg-slate-100 hover:bg-slate-200 text-gray-700 px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1 shrink-0 cursor-pointer">
              <i class="far fa-copy"></i> คัดลอก
            </button>
            <button type="button" data-open-admin-edit="${safeId}" class="btn-main flex-1 py-2.5 rounded-xl text-xs">
              <i class="fas fa-edit text-mstYellow"></i> จัดการเรื่องร้องเรียน
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

function quickFilterByKpi(mode) {
  triggerHaptic('light');
  document.querySelectorAll('[id^="fb_kpiCard_"]').forEach((el) => {
    el.classList.remove('stat-card-active');
  });

  const statusSel = document.getElementById('fb_adminStatusFilter');
  const assignSel = document.getElementById('fb_adminAssignFilter');

  if (mode === 'all') {
    document.getElementById('fb_kpiCard_all')?.classList.add('stat-card-active');
    if (statusSel) statusSel.value = 'all';
    if (assignSel) assignSel.value = 'all';
  } else if (mode === 'MY_CASES') {
    document.getElementById('fb_kpiCard_mine')?.classList.add('stat-card-active');
    if (statusSel) statusSel.value = 'all';
    if (assignSel) assignSel.value = 'mine';
  } else {
    if (mode === 'รอดำเนินการ') document.getElementById('fb_kpiCard_pending')?.classList.add('stat-card-active');
    else if (mode === 'กำลังดำเนินการ') document.getElementById('fb_kpiCard_progress')?.classList.add('stat-card-active');
    else if (mode === 'เสร็จสิ้น') document.getElementById('fb_kpiCard_done')?.classList.add('stat-card-active');
    else if (mode.includes('ปฏิเสธ')) document.getElementById('fb_kpiCard_rejected')?.classList.add('stat-card-active');
    if (statusSel) statusSel.value = mode;
    if (assignSel) assignSel.value = 'all';
  }
  updateAdminAnalyticsAndCards();
}

function resetAllAdminFilters() {
  const s = document.getElementById('fb_adminSearchInput');
  const c = document.getElementById('fb_adminCategoryFilter');
  const st = document.getElementById('fb_adminStatusFilter');
  const a = document.getElementById('fb_adminAssignFilter');
  const con = document.getElementById('fb_adminConsentFilter');
  if (s) s.value = '';
  if (c) c.value = 'all';
  if (st) st.value = 'all';
  if (a) a.value = 'all';
  if (con) con.value = 'all';
  quickFilterByKpi('all');
}

function copyCaseSummary(id) {
  const c = globalComplaints.find((item) => item.ID === id);
  if (!c) return;
  const phoneStr = formatPhoneDisplay(c.Phone || c.phone);
  const userRole = c.UserStatus || c.userStatus || 'ไม่ระบุ';
  const summaryText = [
    '[สรุปเคสเรื่องร้องเรียน PUBLIC HEARING]',
    `รหัสอ้างอิง: ${c.ID}`,
    `หมวดหมู่: ${c.Category}`,
    `สถานะ: ${c.AdminStatus || 'รอดำเนินการ'}`,
    `ผู้แจ้ง: ${c.Name} (${userRole}) | โทร: ${phoneStr}`,
    `การเปิดเผย: ${c.PublicConsent}`,
    `รายละเอียด: ${c.Details}`,
    `ผู้รับผิดชอบ: ${c.Responsible || '-'}`,
    `การแก้ไขปัญหา: ${c.Resolution || '-'}`
  ].join('\n');

  navigator.clipboard.writeText(summaryText).then(() => {
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: 'คัดลอกสรุปเคสแล้ว',
      showConfirmButton: false,
      timer: 1400
    });
  });
}

function exportFilteredToCSV() {
  const list = getFilteredAdminComplaints();
  if (list.length === 0) {
    window.Swal?.fire({
      icon: 'info',
      title: 'ไม่มีข้อมูลสำหรับส่งออก',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const headers = [
    'รหัสอ้างอิง', 'วันที่แจ้ง', 'หมวดหมู่', 'รายละเอียด', 'ชื่อผู้แจ้ง',
    'สถานภาพ', 'เบอร์โทรศัพท์', 'อีเมล', 'การเปิดเผย',
    'สถานะการดำเนินการ', 'ผู้รับผิดชอบ', 'การแก้ไขปัญหา', 'หมายเหตุ'
  ];

  const escapeCsv = (val) => {
    let str = String(val ?? '');
    if (/^[\t\r\n=+\-@]/.test(str.trimStart())) str = "'" + str;
    return `"${str.replace(/"/g, '""')}"`;
  };

  const rows = list.map((c) =>
    [
      c.ID,
      new Date(c.Timestamp).toLocaleString('th-TH'),
      c.Category,
      c.Details,
      c.Name,
      c.UserStatus || c.userStatus || '-',
      formatPhoneDisplay(c.Phone || c.phone),
      c.Email || c.email || '-',
      c.PublicConsent,
      c.AdminStatus,
      c.Responsible || '-',
      c.Resolution || '-',
      c.Remarks || '-'
    ]
      .map(escapeCsv)
      .join(',')
  );

  const csvContent = '\uFEFF' + [headers.map(escapeCsv).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `MSTSC_Public_Hearing_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function openAdminCaseEditView(id) {
  const item = globalComplaints.find((c) => c.ID === id);
  if (!item) return;
  triggerHaptic('light');

  const rowInput = document.getElementById('fb_adminEditRowId');
  const stInput = document.getElementById('fb_updateStatus');
  const respInput = document.getElementById('fb_updateResponsible');
  const resInput = document.getElementById('fb_updateResolution');
  const remInput = document.getElementById('fb_updateRemarks');

  if (rowInput) rowInput.value = item.ID;
  safeSetText(
    document.getElementById('fb_adminEditCaseId'),
    `รหัสอ้างอิง: ${item.ID} • ${new Date(item.Timestamp).toLocaleString('th-TH')}`
  );
  if (stInput) stInput.value = item.AdminStatus || 'รอดำเนินการ';
  if (respInput) {
    respInput.value = !item.Responsible || item.Responsible === '-' ? adminName : item.Responsible;
  }
  if (resInput) resInput.value = !item.Resolution || item.Resolution === '-' ? '' : item.Resolution;
  if (remInput) remInput.value = !item.Remarks || item.Remarks === '-' ? '' : item.Remarks;

  const phoneStr = formatPhoneDisplay(item.Phone || item.phone);
  const userRole = item.UserStatus || item.userStatus || 'ไม่ระบุ';
  const userEmail = item.Email || item.email || '-';
  const isPrivate = String(item.PublicConsent || '').trim() === 'ไม่ยินยอม';

  const summaryBox = document.getElementById('fb_adminEditSummaryBox');
  if (summaryBox) {
    summaryBox.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
        <span class="font-black text-mstPurple text-xs"><i class="fas fa-tag text-mstYellow mr-1"></i> ${escapeHTML(item.Category)}</span>
        <span class="text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
          isPrivate
            ? 'text-rose-600 bg-rose-50 border-rose-200'
            : 'text-emerald-700 bg-emerald-50 border-emerald-200'
        }">${isPrivate ? 'ปกปิดตัวตน' : 'ยินยอมเปิดเผย'}</span>
      </div>
      <div class="bg-slate-50 p-3 rounded-xl border border-gray-100 text-xs text-gray-800 whitespace-pre-wrap break-words leading-relaxed max-h-40 overflow-y-auto">
        ${escapeHTML(item.Details)}
      </div>
      ${buildImageButtonsHtml(item.Images)}
      <div class="grid grid-cols-1 gap-1.5 pt-1 text-[11px]">
        <div class="bg-purple-50/60 px-3 py-2 rounded-xl border border-purple-100 flex justify-between gap-2">
          <span class="text-gray-500 font-bold shrink-0">ผู้แจ้ง</span>
          <span class="font-black text-gray-800 text-right">${escapeHTML(item.Name || '-')} (${escapeHTML(userRole)})</span>
        </div>
        <div class="bg-purple-50/60 px-3 py-2 rounded-xl border border-purple-100 flex justify-between gap-2">
          <span class="text-gray-500 font-bold shrink-0">เบอร์โทร</span>
          ${
            phoneStr !== '-'
              ? `<a href="tel:${escapeHTML(phoneStr)}" class="font-black text-emerald-700 underline">${escapeHTML(phoneStr)}</a>`
              : '<span class="font-bold text-gray-400">-</span>'
          }
        </div>
        <div class="bg-purple-50/60 px-3 py-2 rounded-xl border border-purple-100 flex justify-between gap-2">
          <span class="text-gray-500 font-bold shrink-0">อีเมล</span>
          <span class="font-bold text-gray-700 truncate">${escapeHTML(userEmail)}</span>
        </div>
      </div>
    `;
  }

  showFeedbackSubScreen('fb_adminEditScreen');
}

// =========================================================================
// 4. MOUNT NATIVE FEEDBACK VIEW
// =========================================================================
export function mountNativeFeedback() {
  const root = document.getElementById('view-feedback');
  if (!root) return;

  root.innerHTML = `
    <!-- 1. การ์ดเลือกวิธีเข้าใช้งาน (สำหรับผู้ที่ยังไม่ได้ผูกบัญชี MSTSC Connect) -->
    <div id="fb_gateScreen" class="hidden flex-col items-center justify-center py-4">
      <div class="bg-white rounded-[28px] p-6 text-center w-full shadow-[0_10px_30px_rgba(76,29,149,0.08)] border border-purple-100 space-y-4">
        <div>
          <img src="/logo.webp" class="w-16 h-16 mx-auto mb-2.5 drop-shadow-xs object-contain" alt="MSTSC">
          <span class="inline-block bg-purple-50 text-mstPurple text-[9.5px] font-extrabold px-3 py-0.5 rounded-full border border-purple-100 uppercase tracking-widest">MSTSC Official</span>
          <h2 class="text-xl font-black text-mstDark mt-1">PUBLIC HEARING</h2>
          <p class="text-xs font-medium text-gray-500">ระบบรับฟังความคิดเห็นและแจ้งเรื่องร้องเรียน</p>
        </div>

        <div class="bg-gradient-to-br from-purple-50/90 to-white border border-purple-100 rounded-2xl p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-center gap-1.5">
            <span class="bg-mstPurple text-white text-[10px] font-black px-2.5 py-0.5 rounded-full">นักเรียน</span>
            <span class="bg-purple-100 text-mstPurple text-[10px] font-black px-2.5 py-0.5 rounded-full">ครู / บุคลากร</span>
            <span class="bg-amber-100 text-amber-900 text-[10px] font-black px-2.5 py-0.5 rounded-full">ศิษย์เก่า</span>
          </div>
          <p class="text-xs text-gray-600 font-medium leading-relaxed">
            เชื่อมต่อข้อมูลกับระบบกลาง <b>MSTSC Connect</b> ยืนยันตัวตนด้วยอีเมล <b>@mst.ac.th</b> เพียงครั้งเดียวเพื่อเข้าใช้งานทุกระบบของสภานักเรียน
          </p>
          <button type="button" id="fb_btnGoConnect" class="w-full bg-gradient-to-r from-mstPurple to-purple-800 text-white py-3.5 px-4 rounded-2xl font-black shadow-md flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-id-card text-mstYellow"></i> ยืนยันตัวตนด้วย MSTSC Connect
          </button>
        </div>

        <div class="relative flex items-center justify-center py-0.5">
          <div class="w-full border-t border-gray-200"></div>
          <span class="bg-white px-3 text-[10px] font-bold text-gray-400 shrink-0">หรือสำหรับบุคคลภายนอก</span>
        </div>

        <div class="space-y-1.5">
          <button type="button" id="fb_btnOpenExtReg" class="w-full bg-slate-50 hover:bg-amber-50/60 text-gray-700 border border-gray-200 py-3.5 px-4 rounded-2xl font-bold flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-users text-mstPurple"></i> บุคคลทั่วไป / บุคคลภายนอก (ผู้ปกครอง)
          </button>
          <p class="text-[10px] text-gray-400 font-medium">สำหรับผู้ปกครองและประชาชนทั่วไป (เข้าใช้ได้เฉพาะระบบร้องเรียน)</p>
        </div>
      </div>
    </div>

    <!-- 2. ฟอร์มลงทะเบียนสำหรับผู้ปกครอง / บุคคลภายนอก -->
    <div id="fb_extRegisterScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-[26px] p-5 border border-purple-100 shadow-2xs space-y-3.5">
        <button type="button" id="fb_btnBackToGate" class="text-mstPurple font-bold text-xs flex items-center gap-1.5 bg-purple-50 px-3 py-1.5 rounded-xl border border-purple-100 w-fit cursor-pointer">
          <i class="fas fa-arrow-left"></i> ย้อนกลับ
        </button>
        <div class="text-center">
          <div class="w-12 h-12 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center mx-auto mb-2 border border-amber-200">
            <i class="fas fa-user-plus text-xl"></i>
          </div>
          <h3 class="text-base font-black text-mstPurple">ลงทะเบียนบุคคลทั่วไป / บุคคลภายนอก</h3>
          <p class="text-[11px] text-gray-500 mt-0.5">ข้อมูลของท่านจะถูกเก็บเป็นความลับตามหลัก PDPA</p>
        </div>
        <form id="fb_extRegForm" class="space-y-2.5">
          <input type="text" id="fb_regName" placeholder="ชื่อ - นามสกุล *" required class="glass-input text-xs py-3">
          <select id="fb_regGender" required class="glass-input text-xs py-3">
            <option value="">เลือกเพศ *</option>
            <option value="ชาย">ชาย</option>
            <option value="หญิง">หญิง</option>
            <option value="ไม่ระบุ">ไม่ระบุ</option>
          </select>
          <input type="email" id="fb_regEmail" placeholder="อีเมล (ไม่บังคับ)" class="glass-input text-xs py-3">
          <input type="tel" id="fb_regPhone" inputmode="numeric" placeholder="เบอร์โทรศัพท์ติดต่อ *" required class="glass-input text-xs py-3">
          <select id="fb_regStatus" required class="glass-input text-xs py-3">
            <option value="">เลือกสถานะของผู้แจ้ง *</option>
            <option value="ผู้ปกครอง">ผู้ปกครอง</option>
            <option value="บุคคลภายนอก">บุคคลทั่วไป / บุคคลภายนอก</option>
          </select>
          <button type="submit" class="btn-main w-full py-3.5 text-xs">
            <i class="fas fa-check-circle"></i> ยืนยันการลงทะเบียน
          </button>
        </form>
      </div>
    </div>

    <!-- 3. หน้าหลักศูนย์รับฟังความคิดเห็น -->
    <div id="fb_homeScreen" class="hidden flex-col space-y-4">
      <div class="bg-white rounded-[26px] p-5 text-center shadow-[0_8px_24px_rgba(76,29,149,0.06)] border border-purple-100 space-y-4">
        <div class="space-y-2">
          <span class="bg-purple-50 text-mstPurple text-[9.5px] font-black px-3 py-0.5 rounded-full border border-purple-100 uppercase tracking-wider">Public Hearing Service</span>
          <h2 class="text-lg font-black text-mstDark">ศูนย์รับฟังความคิดเห็นสภานักเรียน</h2>
          <button type="button" id="fb_btnOpenContactProfile" class="inline-flex items-center gap-1.5 max-w-full bg-purple-50/80 hover:bg-purple-100/80 border border-purple-100 text-mstPurple px-3 py-1.5 rounded-full text-[11px] font-bold transition active:scale-95 cursor-pointer">
            <i class="fas fa-circle-user text-xs shrink-0"></i>
            <span id="fb_activeUserGreeting" class="truncate">ข้อมูลติดต่อของฉัน</span>
            <i class="fas fa-pen text-[9px] text-amber-500 ml-0.5 shrink-0"></i>
          </button>
        </div>

        <div class="space-y-2.5">
          <button type="button" id="fb_btnGoAgreement" class="w-full bg-gradient-to-r from-mstPurple to-purple-700 text-white py-3.5 px-4 rounded-2xl shadow-md font-extrabold flex items-center justify-center gap-2.5 text-xs sm:text-sm active:scale-98 transition cursor-pointer">
            <i class="fas fa-edit text-mstYellow"></i> แจ้งเรื่องร้องเรียน / เสนอแนะ
          </button>
          <button type="button" id="fb_btnTrackMy" class="w-full bg-white text-mstPurple border border-purple-200 py-3.5 px-4 rounded-2xl font-extrabold flex items-center justify-center gap-2.5 text-xs active:scale-98 transition cursor-pointer">
            <i class="fas fa-user-clock"></i> ติดตามสถานะเรื่องของฉัน
          </button>
          <button type="button" id="fb_btnTrackAll" class="w-full bg-amber-50/90 text-mstDark border border-mstYellow py-3.5 px-4 rounded-2xl font-extrabold flex items-center justify-center gap-2.5 text-xs active:scale-98 transition cursor-pointer">
            <i class="fas fa-globe text-mstPurple"></i> รายการรับเรื่องทั้งหมด
          </button>
        </div>
      </div>

      <div class="text-center">
        <button type="button" id="fb_btnOpenAdminGate" class="bg-white text-xs text-mstPurple font-extrabold px-5 py-2.5 rounded-full shadow-2xs border border-purple-100 inline-flex items-center gap-2 cursor-pointer">
          <i class="fas fa-user-shield text-mstYellow"></i> สำหรับคณะกรรมการสภานักเรียน
        </button>
      </div>
    </div>

    <!-- 3.5 หน้าข้อมูลติดต่อของฉัน -->
    <div id="fb_profileScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-[26px] p-5 border border-purple-100 shadow-2xs space-y-4">
        <button type="button" data-fb-back="fb_homeScreen" class="text-mstPurple font-bold text-xs flex items-center gap-1.5 bg-purple-50 px-3 py-1.5 rounded-xl border border-purple-100 w-fit cursor-pointer">
          <i class="fas fa-arrow-left"></i> กลับหน้าหลักร้องเรียน
        </button>
        <h3 class="text-base font-black text-mstPurple text-center">ข้อมูลติดต่อของฉัน</h3>

        <div id="fb_profileViewBox" class="flex flex-col items-center text-center space-y-2.5">
          <img id="fb_profImg" src="/logo.webp" referrerpolicy="no-referrer" class="w-20 h-20 rounded-full border-4 border-mstYellow shadow-sm object-cover bg-white" alt="Profile">
          <h4 id="fb_profViewName" class="text-sm font-black text-gray-900">-</h4>
          <span id="fb_profViewStatus" class="bg-mstPurple text-white text-[11px] px-3.5 py-0.5 rounded-full font-bold">-</span>

          <div class="bg-slate-50 w-full p-3.5 rounded-2xl border border-gray-100 text-left space-y-2.5 text-xs">
            <p class="flex items-center gap-2.5"><i class="fas fa-venus-mars text-mstPurple w-4 text-center"></i> <span id="fb_profViewGender" class="font-semibold text-gray-700">-</span></p>
            <p class="flex items-center gap-2.5"><i class="fas fa-envelope text-mstPurple w-4 text-center"></i> <span id="fb_profViewEmail" class="font-semibold text-gray-700 break-all">-</span></p>
            <p class="flex items-center gap-2.5"><i class="fas fa-phone text-mstPurple w-4 text-center"></i> <span id="fb_profViewPhone" class="font-semibold text-gray-700">-</span></p>
          </div>

          <button type="button" id="fb_btnStartEditProfile" class="w-full bg-mstYellow hover:bg-amber-400 text-mstDark py-3 rounded-xl font-black text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer">
            <i class="fas fa-user-edit"></i> แก้ไขข้อมูลติดต่อ
          </button>
        </div>

        <form id="fb_profileEditForm" class="hidden space-y-3">
          <div id="fb_connectLockNotice" class="hidden bg-purple-50 border border-purple-200 rounded-xl p-2.5 text-[11px] font-bold text-mstPurple flex items-center gap-2">
            <i class="fas fa-lock text-amber-500 shrink-0"></i>
            <span>บัญชีเชื่อมโยง MSTSC Connect (แก้ไขได้เฉพาะเบอร์โทรศัพท์)</span>
          </div>
          <div>
            <label class="text-[11px] font-bold text-gray-600 mb-1 block">ชื่อ - นามสกุล</label>
            <input type="text" id="fb_editName" required class="glass-input text-xs py-2.5">
          </div>
          <div>
            <label class="text-[11px] font-bold text-gray-600 mb-1 block">เพศ</label>
            <select id="fb_editGender" class="glass-input text-xs py-2.5">
              <option value="ชาย">ชาย</option>
              <option value="หญิง">หญิง</option>
              <option value="ไม่ระบุ">ไม่ระบุ</option>
            </select>
          </div>
          <div>
            <label class="text-[11px] font-bold text-gray-600 mb-1 block">อีเมล</label>
            <input type="email" id="fb_editEmail" class="glass-input text-xs py-2.5">
          </div>
          <div>
            <label class="text-[11px] font-bold text-gray-600 mb-1 block">เบอร์โทรศัพท์ <span class="text-mstPurple">(แก้ไขได้)</span></label>
            <input type="tel" id="fb_editPhone" inputmode="numeric" required class="glass-input text-xs py-2.5">
          </div>
          <div id="fb_editStatusGroup" class="hidden">
            <label class="text-[11px] font-bold text-gray-600 mb-1 block">สถานภาพ</label>
            <select id="fb_editStatus" class="glass-input text-xs py-2.5">
              <option value="ผู้ปกครอง">ผู้ปกครอง</option>
              <option value="บุคคลภายนอก">บุคคลทั่วไป / บุคคลภายนอก</option>
            </select>
          </div>
          <div class="flex gap-2 pt-1">
            <button type="button" id="fb_btnCancelEditProfile" class="w-1/3 bg-gray-100 text-gray-700 py-3 rounded-xl font-bold text-xs cursor-pointer">ยกเลิก</button>
            <button type="submit" class="btn-main w-2/3 py-3 rounded-xl text-xs">บันทึกการแก้ไข</button>
          </div>
        </form>
      </div>
    </div>

    <!-- 4. หน้าข้อตกลงการใช้งาน (ครบถ้วนทางการทั้ง 4 ข้อ + PDPA) -->
    <div id="fb_agreementScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-[26px] p-5 border border-purple-100 shadow-2xs space-y-3.5">
        <button type="button" data-fb-back="fb_homeScreen" class="text-mstPurple font-bold text-xs flex items-center gap-1.5 bg-purple-50 px-3 py-1.5 rounded-xl border border-purple-100 w-fit cursor-pointer">
          <i class="fas fa-arrow-left"></i> กลับหน้าหลักร้องเรียน
        </button>
        <h3 class="text-base font-black text-mstPurple flex items-center gap-2">
          <i class="fas fa-file-contract text-mstYellow text-lg"></i> ข้อตกลงการใช้งานระบบ
        </h3>
        <div class="text-xs text-gray-700 space-y-2.5 bg-slate-50 p-4 rounded-2xl border border-gray-100 leading-relaxed">
          <p>1. ระบบนี้จัดทำขึ้นเพื่อรับฟังเสียงจากนักเรียน บุคลากร ศิษย์เก่า และผู้ปกครอง เพื่อนำมาพัฒนาโรงเรียนและบริการของสภานักเรียน</p>
          <p>2. การแจ้งข้อร้องเรียนจำเป็นต้องระบุข้อมูลที่เป็นจริง เพื่อประโยชน์ในการตรวจสอบและประสานงานแก้ไขปัญหา</p>
          <p>3. โปรดใช้ถ้อยคำที่สุภาพ สร้างสรรค์ และไม่หมิ่นประมาทบุคคลอื่น</p>
          <p>4. กรณีผู้แจ้งเลือก <b>"ปกปิดชื่อ / เฉพาะสภาฯ เห็น"</b> ระบบจะซ่อนชื่อของท่านไม่ให้แสดงในหน้ารายการสาธารณะโดยเด็ดขาด</p>
          <p class="font-bold text-mstPurple pt-2 border-t border-purple-100">
            ข้อมูลส่วนบุคคลของผู้แจ้งจะถูกเก็บรักษาเป็นความลับสูงสุดตามมาตรฐานการคุ้มครองข้อมูลส่วนบุคคล (PDPA)
            <a href="https://mstcouncil.org/legal/?tab=privacy" target="_blank" rel="noopener noreferrer" class="underline text-indigo-700 ml-1">อ่านนโยบายฉบับเต็ม</a>
          </p>
        </div>
        <label class="flex items-center gap-2.5 cursor-pointer bg-purple-50/60 p-3.5 rounded-xl border border-purple-100">
          <input type="checkbox" id="fb_chkAcceptTerms" class="w-4 h-4 accent-mstPurple rounded shrink-0">
          <span class="font-bold text-xs text-gray-800">ข้าพเจ้าได้อ่านและยอมรับข้อตกลงข้างต้น</span>
        </label>
        <button type="button" id="fb_btnConfirmAgreement" class="btn-main w-full py-3.5 text-xs">
          ยอมรับและกรอกแบบฟอร์ม <i class="fas fa-arrow-right"></i>
        </button>
      </div>
    </div>

    <!-- 5. หน้าแบบฟอร์มแจ้งเรื่องร้องเรียน -->
    <div id="fb_formScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-[26px] p-5 border border-purple-100 shadow-2xs space-y-3.5">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-black text-mstPurple flex items-center gap-2">
            <i class="fas fa-edit text-mstYellow"></i> แบบฟอร์มแจ้งเรื่อง
          </h3>
          <button type="button" data-fb-back="fb_homeScreen" class="w-8 h-8 rounded-full bg-slate-100 text-gray-500 flex items-center justify-center text-xs cursor-pointer">
            <i class="fas fa-times"></i>
          </button>
        </div>

        <form id="fb_complaintForm" class="space-y-3.5">
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1.5">หมวดหมู่เรื่องที่แจ้ง <span class="text-red-500">*</span></label>
            <select id="fb_category" required class="glass-input text-xs py-2.5">
              <option value="">-- เลือกหมวดหมู่ --</option>
              <option value="การเรียนการสอน">การเรียนการสอน</option>
              <option value="สิ่งแวดล้อมและความสะอาด">สิ่งแวดล้อมและความสะอาด</option>
              <option value="ความปลอดภัยในโรงเรียน">ความปลอดภัยในโรงเรียน</option>
              <option value="อาหารและสวัสดิการ">อาหารและสวัสดิการ</option>
              <option value="สิทธิ์นักเรียนและกฎระเบียบ">สิทธิ์นักเรียนและกฎระเบียบ</option>
              <option value="การบริหารจัดการโรงเรียน">การบริหารจัดการโรงเรียน</option>
              <option value="ข้อเสนอแนะทั่วไป / คำชม">ข้อเสนอแนะทั่วไป / คำชม</option>
              <option value="สำหรับบุคคลภายนอก">สำหรับบุคคลภายนอก</option>
            </select>
            <div id="fb_categoryHint" class="hidden mt-2 text-[11px] text-mstPurple bg-purple-50 p-2.5 rounded-xl border border-purple-100"></div>
          </div>

          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1.5">รายละเอียด <span class="text-red-500">*</span></label>
            <textarea id="fb_details" rows="4" required placeholder="ระบุรายละเอียด สถานที่ หรือข้อเสนอแนะให้ชัดเจน..." class="glass-input text-xs"></textarea>
          </div>

          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1.5">แนบรูปภาพประกอบ (ถ้ามี สูงสุด 5 รูป)</label>
            <div class="border-2 border-dashed border-purple-200 rounded-xl p-2.5 bg-purple-50/40">
              <input type="file" id="fb_images" multiple accept="image/jpeg,image/png,image/webp" class="w-full text-xs file:mr-2.5 file:py-1.5 file:px-3.5 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-mstPurple file:text-white cursor-pointer">
            </div>
          </div>

          <div class="bg-amber-50/80 p-3.5 rounded-2xl border border-amber-200 space-y-2">
            <p class="text-xs font-black text-mstDark"><i class="fas fa-user-secret text-mstPurple mr-1"></i> การแสดงผลบนหน้ารายการสาธารณะ</p>
            <div class="grid grid-cols-1 gap-2">
              <label class="flex items-center gap-2.5 cursor-pointer bg-white p-2.5 rounded-xl border border-gray-200">
                <input type="radio" name="fb_publicConsent" value="ยินยอม" checked class="accent-mstPurple">
                <span class="font-bold text-xs text-gray-800">ยินยอมแสดงในหน้าสาธารณะ</span>
              </label>
              <label class="flex items-center gap-2.5 cursor-pointer bg-white p-2.5 rounded-xl border border-gray-200">
                <input type="radio" name="fb_publicConsent" value="ไม่ยินยอม" class="accent-mstPurple">
                <span class="font-bold text-xs text-gray-800">ปกปิดชื่อ / เฉพาะสภาฯ เห็น</span>
              </label>
            </div>
          </div>

          <button type="submit" id="fb_submitBtn" class="w-full bg-mstYellow hover:bg-amber-400 text-mstDark py-3.5 rounded-2xl font-black shadow-md text-xs flex items-center justify-center gap-2 cursor-pointer">
            <i class="fas fa-paper-plane"></i> ส่งเรื่องถึงสภานักเรียน
          </button>
        </form>
      </div>
    </div>

    <!-- 6. หน้าติดตามสถานะ -->
    <div id="fb_trackScreen" class="hidden flex-col space-y-3">
      <div class="bg-white rounded-2xl p-3.5 flex items-center gap-2.5 border border-purple-100 shadow-2xs">
        <button type="button" data-fb-back="fb_homeScreen" class="w-8 h-8 rounded-xl bg-purple-50 text-mstPurple flex items-center justify-center border border-purple-100 shrink-0 cursor-pointer">
          <i class="fas fa-arrow-left text-xs"></i>
        </button>
        <h3 class="text-sm font-black text-mstPurple truncate" id="fb_trackTitle">ติดตามสถานะ</h3>
      </div>

      <div class="bg-amber-50/90 border border-amber-200 rounded-2xl p-3 text-xs text-gray-700 flex items-start gap-2.5">
        <i class="fas fa-info-circle text-mstPurple mt-0.5 text-sm shrink-0"></i>
        <p class="leading-relaxed">หากต้องการสอบถามเพิ่มเติม สามารถแจ้งรหัสอ้างอิง (ID) ได้ที่ <b>LINE OA : MSTSC</b> <a href="https://lin.ee/PriqD2o" target="_blank" rel="noopener noreferrer" class="text-mstPurple font-black underline">(คลิกติดต่อ)</a></p>
      </div>

      <div id="fb_trackList" class="space-y-2.5"></div>
    </div>

    <!-- 7. หน้าดูรายละเอียดเคส -->
    <div id="fb_detailScreen" class="hidden flex-col space-y-3">
      <button type="button" data-fb-back="fb_trackScreen" class="text-mstPurple font-bold text-xs flex items-center gap-1.5 bg-white px-3.5 py-2 rounded-xl border border-purple-100 w-fit shadow-2xs cursor-pointer">
        <i class="fas fa-arrow-left"></i> ย้อนกลับหน้ารายการ
      </button>
      <div id="fb_detailContent" class="bg-white rounded-[24px] p-4 shadow-2xs border border-gray-100"></div>
    </div>

    <!-- 7.5 หน้าดูรูปแนบเต็มจอ (Full-Screen View แทน Modal เดิม) -->
    <div id="fb_imagePreviewScreen" class="hidden flex-col space-y-3">
      <div class="flex items-center justify-between gap-2">
        <button type="button" id="fb_btnBackFromImg" class="text-mstPurple font-bold text-xs flex items-center gap-1.5 bg-white px-3.5 py-2 rounded-xl border border-purple-100 shadow-2xs cursor-pointer">
          <i class="fas fa-arrow-left"></i> ย้อนกลับ
        </button>
        <a id="fb_previewOpenOrig" href="#" target="_blank" rel="noopener noreferrer" class="text-xs font-extrabold text-mstPurple bg-purple-50 border border-purple-200 px-3 py-2 rounded-xl flex items-center gap-1.5">
          <i class="fas fa-arrow-up-right-from-square text-[10px]"></i> เปิดไฟล์ต้นฉบับ
        </a>
      </div>
      <div class="bg-slate-900 rounded-[24px] p-3 flex items-center justify-center min-h-[300px] border border-slate-800">
        <img id="fb_previewImg" src="/logo.webp" referrerpolicy="no-referrer" alt="รูปภาพประกอบ" class="max-w-full max-h-[70vh] rounded-xl object-contain">
      </div>
    </div>

    <!-- 8. หน้ายืนยันตัวตนสภานักเรียน (REGIS 2FA เต็มรูปแบบ) -->
    <div id="fb_verifyAdminScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-[26px] p-5 border border-purple-100 shadow-2xs space-y-4">
        <button type="button" data-fb-back="fb_homeScreen" class="text-mstPurple font-bold text-xs flex items-center gap-1.5 bg-purple-50 px-3 py-1.5 rounded-xl border border-purple-100 w-fit cursor-pointer">
          <i class="fas fa-arrow-left"></i> ย้อนกลับ
        </button>
        <div class="text-center">
          <img src="/logo.webp" class="w-14 h-14 mx-auto mb-2 object-contain" alt="MSTSC">
          <span class="bg-purple-50 text-mstPurple text-[9.5px] font-black px-3 py-0.5 rounded-full border border-purple-100 uppercase tracking-wider">REGIS Two-Factor Security</span>
          <h3 class="text-base font-black text-mstDark mt-1.5">ยืนยันตัวตนสภานักเรียน</h3>
          <p class="text-[11px] text-gray-500 mt-0.5">ตรวจสอบรหัสนักเรียนและเลขบัตรประชาชนตรงกับฐานข้อมูล REGIS</p>
        </div>
        <form id="fb_verifyAdminForm" class="space-y-3.5">
          <div>
            <label for="fb_verifyStdId" class="block text-xs font-bold text-gray-700 mb-1">
              <i class="fas fa-id-badge text-mstPurple mr-1"></i> รหัสประจำตัวนักเรียน <span class="text-red-500">*</span>
            </label>
            <input type="tel" id="fb_verifyStdId" inputmode="numeric" maxlength="5" required placeholder="ระบุรหัสประจำตัวนักเรียน 5 หลัก" class="glass-input text-center text-sm font-black tracking-widest py-3">
          </div>
          <div>
            <label for="fb_verifyIdCard" class="block text-xs font-bold text-gray-700 mb-1">
              <i class="fas fa-shield-alt text-mstPurple mr-1"></i> เลขประจำตัวประชาชน <span class="text-red-500">*</span>
            </label>
            <div class="relative">
              <input type="password" id="fb_verifyIdCard" inputmode="numeric" maxlength="13" required placeholder="ระบุเลขบัตรประชาชน 13 หลัก" class="glass-input text-center text-sm font-black tracking-widest py-3 pr-10">
              <button type="button" id="fb_btnToggleIdCardEye" aria-label="แสดง/ซ่อนเลขบัตร" class="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-mstPurple w-8 h-8 flex items-center justify-center cursor-pointer">
                <i id="fb_verifyEyeIcon" class="fas fa-eye"></i>
              </button>
            </div>
          </div>
          <div class="bg-purple-50/80 p-3 rounded-xl border border-purple-100 text-[11px] text-gray-600 leading-relaxed">
            <i class="fas fa-lock text-mstPurple mr-1"></i> ระบบจะตรวจสอบรหัสนักเรียนคู่กับเลขประจำตัวประชาชน 13 หลักจากฐานข้อมูล <b>REGIS</b> แบบตรงกันทุกหลักก่อนอนุญาตให้เข้าใช้งาน
          </div>
          <button type="submit" class="btn-main w-full py-3.5 text-xs">
            <i class="fas fa-check-circle text-mstYellow"></i> ตรวจสอบและเข้าสู่ระบบสภาฯ
          </button>
        </form>
      </div>
    </div>

    <!-- 9. หน้าแดชบอร์ดบริหารจัดการเรื่องร้องเรียนสภานักเรียน (ครบทุกเครื่องมือ) -->
    <div id="fb_adminDashboardScreen" class="hidden flex-col space-y-3.5">
      <!-- Admin Header Bar -->
      <div class="bg-white rounded-2xl p-3.5 flex items-center justify-between gap-2 border border-purple-100 shadow-2xs">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="text-[9.5px] font-black bg-mstPurple text-mstYellow px-2 py-0.5 rounded-full">SC ADMIN</span>
            <span class="text-[9px] font-bold bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full"><i class="fas fa-check-circle mr-0.5"></i>REGIS VERIFIED</span>
          </div>
          <p class="text-xs font-black text-gray-800 truncate mt-1" id="fb_adminNameDisplay">ผู้ดูแลระบบสภานักเรียน</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" id="fb_btnUnlinkAdmin" title="เปลี่ยนบัญชีสภา / ยืนยันสิทธิ์ใหม่" class="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center text-xs cursor-pointer">
            <i class="fas fa-user-lock"></i>
          </button>
          <button type="button" id="fb_btnExitAdmin" class="bg-rose-50 text-rose-600 border border-rose-200 px-2.5 h-8 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer">
            <i class="fas fa-sign-out-alt"></i> ออก
          </button>
        </div>
      </div>

      <!-- แถบเครื่องมือ Telegram + CSV + สถิติหมวดหมู่ -->
      <div class="space-y-2">
        <a id="fb_btnTelegramGroup" href="#" target="_blank" rel="noopener noreferrer" class="hidden w-full bg-gradient-to-r from-[#0088cc] to-[#0099e5] text-white py-3 px-4 rounded-2xl shadow-xs font-bold items-center justify-center gap-2 text-xs transition active:scale-[0.99]">
          <i class="fab fa-telegram-plane text-base"></i> กลุ่มแจ้งเตือนเรื่องร้องเรียน (Telegram)
        </a>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" id="fb_btnExportCsv" class="bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 px-3 rounded-xl shadow-xs font-bold flex items-center justify-center gap-1.5 text-xs cursor-pointer">
            <i class="fas fa-file-csv"></i> ส่งออก Excel (CSV)
          </button>
          <button type="button" id="fb_btnToggleCatStats" class="bg-white hover:bg-purple-50 text-mstPurple border border-purple-200 py-2.5 px-3 rounded-xl shadow-2xs font-bold flex items-center justify-center gap-1.5 text-xs cursor-pointer">
            <i class="fas fa-chart-pie"></i> สถิติหมวดหมู่
          </button>
        </div>
      </div>

      <!-- การ์ด KPI 6 ช่อง (คลิกเพื่อกรองทันที) -->
      <div id="fb_kpiGrid" class="grid grid-cols-2 gap-2">
        <div data-quick-kpi="all" id="fb_kpiCard_all" class="bg-white p-3 rounded-2xl border border-gray-100 cursor-pointer transition stat-card-active">
          <div class="flex items-center justify-between text-[11px] font-bold text-gray-500">
            <span>เรื่องทั้งหมด</span><i class="fas fa-layer-group text-mstPurple"></i>
          </div>
          <p class="text-xl font-black text-mstDark mt-0.5" id="fb_kpiTotal">0</p>
          <p class="text-[10px] font-bold text-gray-400" id="fb_kpiPublicRatio">สาธารณะ 0 • ลับ 0</p>
        </div>
        <div data-quick-kpi="รอดำเนินการ" id="fb_kpiCard_pending" class="bg-white p-3 rounded-2xl border border-gray-100 cursor-pointer transition">
          <div class="flex items-center justify-between text-[11px] font-bold text-amber-700">
            <span>รอดำเนินการ</span><i class="fas fa-clock text-amber-500"></i>
          </div>
          <p class="text-xl font-black text-mstPurple mt-0.5" id="fb_kpiPending">0</p>
          <p class="text-[10px] font-bold text-mstPurple/80">รอสภาฯ รับเรื่อง</p>
        </div>
        <div data-quick-kpi="กำลังดำเนินการ" id="fb_kpiCard_progress" class="bg-white p-3 rounded-2xl border border-gray-100 cursor-pointer transition">
          <div class="flex items-center justify-between text-[11px] font-bold text-blue-700">
            <span>กำลังดำเนินการ</span><i class="fas fa-spinner text-blue-500"></i>
          </div>
          <p class="text-xl font-black text-blue-600 mt-0.5" id="fb_kpiProgress">0</p>
          <p class="text-[10px] font-bold text-blue-600/80" id="fb_kpiAcceptedSub">รับเรื่อง 0 • ทำอยู่ 0</p>
        </div>
        <div data-quick-kpi="เสร็จสิ้น" id="fb_kpiCard_done" class="bg-white p-3 rounded-2xl border border-gray-100 cursor-pointer transition">
          <div class="flex items-center justify-between text-[11px] font-bold text-emerald-700">
            <span>แก้ไขเสร็จสิ้น</span><i class="fas fa-check-circle text-emerald-500"></i>
          </div>
          <p class="text-xl font-black text-emerald-600 mt-0.5" id="fb_kpiDone">0</p>
          <p class="text-[10px] font-bold text-emerald-600/80" id="fb_kpiDoneRate">สำเร็จ 0%</p>
        </div>
        <div data-quick-kpi="ปฏิเสธ/ไม่สามารถดำเนินการได้" id="fb_kpiCard_rejected" class="bg-white p-3 rounded-2xl border border-gray-100 cursor-pointer transition">
          <div class="flex items-center justify-between text-[11px] font-bold text-rose-700">
            <span>ปฏิเสธ/งดพิจารณา</span><i class="fas fa-ban text-rose-500"></i>
          </div>
          <p class="text-xl font-black text-rose-600 mt-0.5" id="fb_kpiRejected">0</p>
          <p class="text-[10px] font-bold text-rose-500/80">ข้อมูลไม่เพียงพอ</p>
        </div>
        <div data-quick-kpi="MY_CASES" id="fb_kpiCard_mine" class="bg-white p-3 rounded-2xl border border-gray-100 cursor-pointer transition">
          <div class="flex items-center justify-between text-[11px] font-bold text-mstPurple">
            <span>เคสที่ฉันดูแล</span><i class="fas fa-user-check text-mstPurple"></i>
          </div>
          <p class="text-xl font-black text-mstPurple mt-0.5" id="fb_kpiMine">0</p>
          <p class="text-[10px] font-bold text-purple-500">คลิกดูเฉพาะเคสฉัน</p>
        </div>
      </div>

      <!-- กล่องสถิติแยกตามหมวดหมู่ -->
      <div id="fb_catAnalyticsBox" class="hidden bg-white rounded-2xl p-4 border border-purple-100 shadow-2xs space-y-2.5">
        <div class="flex items-center justify-between">
          <h4 class="text-[11px] font-black text-mstPurple flex items-center gap-1.5">
            <i class="fas fa-chart-bar text-mstYellow"></i> สัดส่วนแยกตามหมวดหมู่ (แตะเพื่อกรอง)
          </h4>
          <button type="button" id="fb_btnHideCatStats" class="text-[11px] font-bold text-gray-400 cursor-pointer">ซ่อน</button>
        </div>
        <div id="fb_catBreakdownList" class="space-y-2"></div>
      </div>

      <!-- ตัวกรองขั้นสูง 5 ช่อง -->
      <div class="bg-white p-3.5 rounded-2xl border border-purple-100 space-y-2.5 shadow-2xs">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <i class="fas fa-sliders text-mstYellow text-xs"></i>
            <span class="text-[11px] font-black text-mstPurple">ตัวกรองเคส</span>
            <span id="fb_filteredCountBadge" class="bg-purple-100 text-mstPurple px-2 py-0.5 rounded-full text-[10px] font-black">0 รายการ</span>
          </div>
          <button type="button" id="fb_btnResetFilters" class="text-[10.5px] font-bold text-gray-500 hover:text-mstPurple flex items-center gap-1 cursor-pointer">
            <i class="fas fa-rotate-left"></i> ล้างตัวกรอง
          </button>
        </div>

        <input type="text" id="fb_adminSearchInput" placeholder="ค้นหา ID, ชื่อผู้แจ้ง, เบอร์โทร, เนื้อหา..." class="glass-input text-xs py-2.5">
        <div class="grid grid-cols-2 gap-2">
          <select id="fb_adminCategoryFilter" class="glass-input text-xs py-2">
            <option value="all">ทุกหมวดหมู่</option>
          </select>
          <select id="fb_adminStatusFilter" class="glass-input text-xs py-2">
            <option value="all">ทุกสถานะ</option>
            <option value="รอดำเนินการ">รอดำเนินการ</option>
            <option value="รับเรื่องแล้ว">รับเรื่องแล้ว</option>
            <option value="กำลังดำเนินการ">กำลังดำเนินการ</option>
            <option value="เสร็จสิ้น">เสร็จสิ้น</option>
            <option value="ปฏิเสธ/ไม่สามารถดำเนินการได้">ปฏิเสธ/ไม่สามารถดำเนินการได้</option>
          </select>
          <select id="fb_adminAssignFilter" class="glass-input text-xs py-2">
            <option value="all">ผู้รับผิดชอบทั้งหมด</option>
            <option value="mine">เฉพาะเคสที่ฉันดูแล</option>
            <option value="unassigned">ยังไม่มีผู้รับผิดชอบ</option>
          </select>
          <select id="fb_adminConsentFilter" class="glass-input text-xs py-2">
            <option value="all">การเปิดเผยทั้งหมด</option>
            <option value="ยินยอม">เฉพาะสาธารณะ</option>
            <option value="ไม่ยินยอม">เฉพาะปกปิดชื่อ (ลับ)</option>
          </select>
        </div>
      </div>

      <div id="fb_adminCardsContainer" class="space-y-3"></div>
    </div>

    <!-- 10. หน้าบันทึกผลการดำเนินงานสภานักเรียน (เต็มจอ + สรุปเคส + Quick Replies) -->
    <div id="fb_adminEditScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-[26px] p-5 border border-purple-100 shadow-2xs space-y-4">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-sm font-black text-mstPurple flex items-center gap-1.5">
              <i class="fas fa-clipboard-check text-mstYellow"></i> จัดการและบันทึกผลการดำเนินงาน
            </h3>
            <p id="fb_adminEditCaseId" class="text-[10.5px] font-mono font-bold text-gray-400 mt-0.5"></p>
          </div>
          <button type="button" data-fb-back="fb_adminDashboardScreen" class="w-8 h-8 rounded-full bg-slate-100 text-gray-500 flex items-center justify-center text-xs shrink-0 cursor-pointer">
            <i class="fas fa-times"></i>
          </button>
        </div>

        <div id="fb_adminEditSummaryBox" class="space-y-2.5"></div>

        <form id="fb_adminEditForm" class="space-y-3 pt-2 border-t border-gray-100">
          <input type="hidden" id="fb_adminEditRowId">
          <div>
            <label class="block text-[11px] font-bold text-gray-600 mb-1"><i class="fas fa-tasks text-mstPurple mr-1"></i> สถานะการดำเนินการ</label>
            <select id="fb_updateStatus" class="glass-input text-xs py-2.5">
              <option value="รอดำเนินการ">รอดำเนินการ</option>
              <option value="รับเรื่องแล้ว">รับเรื่องแล้ว</option>
              <option value="กำลังดำเนินการ">กำลังดำเนินการ</option>
              <option value="เสร็จสิ้น">เสร็จสิ้น</option>
              <option value="ปฏิเสธ/ไม่สามารถดำเนินการได้">ปฏิเสธ/ไม่สามารถดำเนินการได้</option>
            </select>
          </div>

          <div class="bg-amber-50/80 border border-amber-200 p-3 rounded-2xl space-y-1.5">
            <div class="flex items-center justify-between">
              <label class="text-[11px] font-bold text-mstPurple"><i class="fas fa-user-shield text-emerald-600 mr-1"></i> ผู้รับผิดชอบ</label>
              <button type="button" id="fb_btnAssignToMe" class="text-[10px] font-black bg-white text-mstPurple px-2.5 py-0.5 rounded-lg border border-purple-200 cursor-pointer">+ ใส่ชื่อฉัน</button>
            </div>
            <input type="text" id="fb_updateResponsible" class="glass-input text-xs py-2.5 bg-white" placeholder="ระบุชื่อกรรมการ หรือฝ่ายที่รับผิดชอบ">
          </div>

          <div>
            <label class="block text-[11px] font-bold text-gray-600 mb-1"><i class="fas fa-wrench text-blue-500 mr-1"></i> การแก้ไขปัญหา / ความคืบหน้าที่จะแจ้งให้ผู้ร้องทราบ</label>
            <textarea id="fb_updateResolution" rows="3" class="glass-input text-xs" placeholder="ระบุสิ่งที่สภานักเรียนได้ประสานงานหรือผลการแก้ไขปัญหา..."></textarea>
            <div id="fb_quickRepliesBox" class="flex flex-wrap gap-1.5 mt-2">
              <button type="button" data-quick-reply="คณะกรรมการสภานักเรียนได้รับเรื่องแล้ว อยู่ระหว่างนำเข้าที่ประชุมและประสานงานฝ่ายที่เกี่ยวข้อง" class="text-[10px] font-bold bg-slate-100 hover:bg-purple-50 text-gray-600 hover:text-mstPurple px-2.5 py-1 rounded-lg cursor-pointer">+ รับเรื่องประสานงาน</button>
              <button type="button" data-quick-reply="ประสานงานแจ้งฝ่ายบริหารทั่วไปและงานอาคารสถานที่ดำเนินการแก้ไขเรียบร้อยแล้ว" class="text-[10px] font-bold bg-slate-100 hover:bg-purple-50 text-gray-600 hover:text-mstPurple px-2.5 py-1 rounded-lg cursor-pointer">+ แจ้งฝ่ายอาคารแก้ไขแล้ว</button>
              <button type="button" data-quick-reply="นำเสนอต่อคณะผู้บริหารและครูที่ปรึกษาเพื่อพิจารณาตามขั้นตอนเรียบร้อยแล้ว" class="text-[10px] font-bold bg-slate-100 hover:bg-purple-50 text-gray-600 hover:text-mstPurple px-2.5 py-1 rounded-lg cursor-pointer">+ นำเสนอผู้บริหารแล้ว</button>
            </div>
          </div>

          <div>
            <label class="block text-[11px] font-bold text-gray-600 mb-1"><i class="fas fa-comment-dots text-orange-400 mr-1"></i> หมายเหตุเพิ่มเติม (ถ้ามี)</label>
            <textarea id="fb_updateRemarks" rows="2" class="glass-input text-xs" placeholder="ข้อมูลเพิ่มเติมหรือบันทึกการติดตามงาน..."></textarea>
          </div>

          <div class="flex gap-2 pt-1">
            <button type="button" data-fb-back="fb_adminDashboardScreen" class="w-1/3 bg-gray-100 text-gray-700 py-3.5 rounded-2xl font-bold text-xs cursor-pointer">ยกเลิก</button>
            <button type="submit" class="btn-main w-2/3 py-3.5 rounded-2xl text-xs">
              <i class="fa-solid fa-cloud-arrow-up text-mstYellow"></i> บันทึกและอัปเดตสถานะ
            </button>
          </div>
        </form>
      </div>
    </div>
  `;

  // Navigation & Gate Bindings
  document.getElementById('fb_btnGoConnect')?.addEventListener('click', () => navigateToView('connect'));
  document.getElementById('fb_btnOpenExtReg')?.addEventListener('click', () => showFeedbackSubScreen('fb_extRegisterScreen'));
  document.getElementById('fb_btnBackToGate')?.addEventListener('click', () => showFeedbackSubScreen('fb_gateScreen'));
  document.getElementById('fb_btnOpenContactProfile')?.addEventListener('click', openContactProfileScreen);
  document.getElementById('fb_btnBackFromImg')?.addEventListener('click', () => showFeedbackSubScreen(lastImageReturnScreen));

  root.querySelectorAll('button[data-fb-back]').forEach((btn) => {
    btn.addEventListener('click', () => showFeedbackSubScreen(btn.dataset.fbBack));
  });

  // External User Registration
  document.getElementById('fb_extRegForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const uid = getEffectiveUid();
    const payload = {
      action: 'register',
      uid,
      name: (document.getElementById('fb_regName')?.value || '').trim(),
      gender: document.getElementById('fb_regGender')?.value || 'ไม่ระบุ',
      email: (document.getElementById('fb_regEmail')?.value || '').trim() || '-',
      phone: (document.getElementById('fb_regPhone')?.value || '').trim(),
      userStatus: document.getElementById('fb_regStatus')?.value || 'ผู้ปกครอง'
    };
    showAppLoader('กำลังบันทึกข้อมูล...');
    try {
      const regRes = await smartFeedbackApi('register', payload);
      hideAppLoader();
      if (!regRes || regRes.status !== 'success') {
        window.Swal?.fire({
          icon: 'error',
          title: 'ลงทะเบียนไม่สำเร็จ',
          text: regRes?.message || 'กรุณาเปิดผ่านแอป LINE และลองใหม่อีกครั้ง',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        return;
      }
      userData = normalizeUserObj(payload);
      sessionStorage.setItem(CACHE_USER_KEY + uid, JSON.stringify(userData));
      updateHomeUserBanner();
      await window.Swal?.fire({
        icon: 'success',
        title: 'ลงทะเบียนเรียบร้อยแล้ว',
        timer: 1500,
        showConfirmButton: false,
        customClass: { popup: 'swal-glass' }
      });
      showFeedbackSubScreen('fb_homeScreen');
    } catch {
      hideAppLoader();
      window.Swal?.fire({
        icon: 'error',
        title: 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ',
        text: 'ไม่สามารถบันทึกข้อมูลลงทะเบียนได้ กรุณาลองใหม่อีกครั้ง',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  });

  // Contact Profile Edit Bindings
  document.getElementById('fb_btnStartEditProfile')?.addEventListener('click', () => {
    document.getElementById('fb_profileViewBox')?.classList.add('hidden');
    document.getElementById('fb_profileEditForm')?.classList.remove('hidden');
  });
  document.getElementById('fb_btnCancelEditProfile')?.addEventListener('click', () => {
    document.getElementById('fb_profileEditForm')?.classList.add('hidden');
    document.getElementById('fb_profileViewBox')?.classList.remove('hidden');
  });

  document.getElementById('fb_profileEditForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const uid = getEffectiveUid();
    const isConnectUser = Boolean(userData?.std_id);
    const payload = {
      action: 'updateUser',
      uid,
      name: isConnectUser ? userData.name : (document.getElementById('fb_editName')?.value || '').trim(),
      gender: isConnectUser ? inferGenderFromName(userData.name, userData.gender) : (document.getElementById('fb_editGender')?.value || 'ไม่ระบุ'),
      email: isConnectUser ? (userData.email || '') : (document.getElementById('fb_editEmail')?.value || '').trim(),
      phone: (document.getElementById('fb_editPhone')?.value || '').trim(),
      userStatus: isConnectUser ? userData.userStatus : (document.getElementById('fb_editStatus')?.value || 'ผู้ปกครอง')
    };

    showAppLoader('กำลังอัปเดตข้อมูลติดต่อ...');
    try {
      const res = await smartFeedbackApi('updateUser', payload);
      hideAppLoader();
      if (res && res.status === 'success') {
        userData = normalizeUserObj({
          ...userData,
          ...payload,
          statusDisplay: isConnectUser ? userData.statusDisplay : payload.userStatus
        });
        sessionStorage.setItem(CACHE_USER_KEY + uid, JSON.stringify(userData));
        updateHomeUserBanner();
        await window.Swal?.fire({
          icon: 'success',
          title: 'อัปเดตข้อมูลเรียบร้อยแล้ว',
          timer: 1400,
          showConfirmButton: false,
          customClass: { popup: 'swal-glass' }
        });
        openContactProfileScreen();
      } else {
        window.Swal?.fire({
          icon: 'error',
          title: 'อัปเดตไม่สำเร็จ',
          text: res?.message || 'กรุณาลองใหม่อีกครั้ง',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
      }
    } catch {
      hideAppLoader();
    }
  });

  // Agreement & Complaint Form Bindings
  document.getElementById('fb_btnGoAgreement')?.addEventListener('click', () => {
    const chk = document.getElementById('fb_chkAcceptTerms');
    if (chk) chk.checked = false;
    showFeedbackSubScreen('fb_agreementScreen');
  });

  document.getElementById('fb_btnConfirmAgreement')?.addEventListener('click', () => {
    if (!document.getElementById('fb_chkAcceptTerms')?.checked) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'แจ้งเตือน',
        text: 'กรุณาติ๊กยอมรับข้อตกลงก่อนดำเนินการต่อ',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }
    showFeedbackSubScreen('fb_formScreen');
  });

  document.getElementById('fb_category')?.addEventListener('change', function () {
    const val = this.value;
    const hintEl = document.getElementById('fb_categoryHint');
    if (!hintEl) return;
    if (val && CATEGORY_HINTS[val]) {
      hintEl.innerHTML = `<i class="fas fa-info-circle mr-1"></i> <b>ครอบคลุมเรื่อง:</b> ${escapeHTML(CATEGORY_HINTS[val])}`;
      hintEl.classList.remove('hidden');
    } else {
      hintEl.classList.add('hidden');
    }
  });

  document.getElementById('fb_complaintForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('fb_submitBtn');
    if (submitBtn) submitBtn.disabled = true;

    const uid = getEffectiveUid();
    showAppLoader('กำลังส่งข้อมูลเรื่องร้องเรียน...');
    try {
      const files = document.getElementById('fb_images')?.files || [];
      if (files.length > 5) throw new Error('แนบรูปภาพได้สูงสุด 5 ไฟล์');
      const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
      const imagesBase64 = [];
      for (let i = 0; i < files.length; i++) {
        if (!allowedMimes.includes(files[i].type)) {
          throw new Error('รองรับเฉพาะไฟล์รูปภาพ JPG, PNG หรือ WEBP เท่านั้น');
        }
        if (files[i].size > 5 * 1024 * 1024) throw new Error('ขนาดไฟล์ภาพแต่ละไฟล์ต้องไม่เกิน 5 MB');
        imagesBase64.push(await getBase64(files[i]));
      }

      const checkedConsent =
        document.querySelector('input[name="fb_publicConsent"]:checked')?.value || 'ยินยอม';
      const payload = {
        action: 'submit',
        uid,
        name: userData?.name || '',
        gender: userData?.gender || '',
        email: userData?.email || '',
        phone: userData?.phone || '',
        userStatus: userData?.userStatus || 'นักเรียน',
        category: document.getElementById('fb_category')?.value || '',
        details: (document.getElementById('fb_details')?.value || '').trim(),
        publicConsent: checkedConsent,
        images: imagesBase64
      };

      const result = await smartFeedbackApi('submit', payload);
      hideAppLoader();
      if (submitBtn) submitBtn.disabled = false;

      if (result && result.status === 'success') {
        globalComplaints.unshift({
          ID: result.id,
          Timestamp: new Date().toISOString(),
          LineUID: uid,
          Name: payload.name,
          Gender: payload.gender,
          Email: payload.email,
          Phone: payload.phone,
          UserStatus: payload.userStatus,
          Category: payload.category,
          Details: payload.details,
          PublicConsent: payload.publicConsent,
          Images: result.imageUrls || '-',
          AdminStatus: 'รอดำเนินการ',
          Responsible: '-',
          Resolution: '-',
          Remarks: '-'
        });
        complaintsLoadedOnce = true;

        await window.Swal?.fire({
          icon: 'success',
          title: 'ส่งเรื่องเรียบร้อยแล้ว',
          text: `รหัสอ้างอิงของคุณคือ: ${result.id}`,
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        document.getElementById('fb_complaintForm')?.reset();
        document.getElementById('fb_categoryHint')?.classList.add('hidden');
        showFeedbackSubScreen('fb_homeScreen');
      } else {
        throw new Error(result?.message || 'ไม่สามารถส่งข้อมูลได้');
      }
    } catch (err) {
      hideAppLoader();
      if (submitBtn) submitBtn.disabled = false;
      window.Swal?.fire({
        icon: 'error',
        title: 'เกิดข้อผิดพลาด',
        text: err?.message || 'ไม่สามารถส่งข้อมูลได้',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  });

  // Tracking & Detail Bindings
  document.getElementById('fb_btnTrackMy')?.addEventListener('click', () => openTrackingScreen('my'));
  document.getElementById('fb_btnTrackAll')?.addEventListener('click', () => openTrackingScreen('all'));

  document.getElementById('fb_trackList')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-view-details-id]');
    if (card) openCaseDetailView(card.dataset.viewDetailsId);
  });

  document.getElementById('fb_detailContent')?.addEventListener('click', (e) => {
    const imgBtn = e.target.closest('button[data-fb-img-url]');
    if (imgBtn) openImagePreviewScreen(imgBtn.dataset.fbImgUrl, 'fb_detailScreen');
  });

  // Admin 2FA Gate Bindings
  document.getElementById('fb_btnToggleIdCardEye')?.addEventListener('click', () => {
    const input = document.getElementById('fb_verifyIdCard');
    const icon = document.getElementById('fb_verifyEyeIcon');
    if (!input || !icon) return;
    if (input.type === 'password') {
      input.type = 'text';
      icon.classList.replace('fa-eye', 'fa-eye-slash');
    } else {
      input.type = 'password';
      icon.classList.replace('fa-eye-slash', 'fa-eye');
    }
  });

  function applyAdminTelegramLink(url) {
    const btn = document.getElementById('fb_btnTelegramGroup');
    if (!btn) return;
    const cleanUrl = String(url || '').trim();
    if (/^https:\/\/t\.me\/.+$/i.test(cleanUrl)) {
      btn.href = cleanUrl;
      btn.classList.remove('hidden');
      btn.classList.add('flex');
    } else {
      btn.href = '#';
      btn.classList.add('hidden');
      btn.classList.remove('flex');
    }
  }

  document.getElementById('fb_btnOpenAdminGate')?.addEventListener('click', async () => {
    const uid = getEffectiveUid();
    const cachedAdmin = sessionStorage.getItem(CACHE_ADMIN_KEY + uid);
    if (cachedAdmin) {
      showAppLoader('กำลังตรวจสอบสิทธิ์ผู้ดูแลระบบ...');
      try {
        const chk = await smartFeedbackApi('checkAdmin', { uid });
        if (chk && chk.status === 'found' && chk.name) {
          adminName = chk.name;
          sessionStorage.setItem(CACHE_ADMIN_KEY + uid, adminName);
          safeSetText(document.getElementById('fb_adminNameDisplay'), `ผู้ดูแล: ${adminName}`);
          applyAdminTelegramLink(chk.telegramInviteUrl);
          await refreshComplaintsFromServer(true);
          hideAppLoader();
          populateAdminCategoryDropdown();
          updateAdminAnalyticsAndCards();
          showFeedbackSubScreen('fb_adminDashboardScreen');
          return;
        }
        if (chk && chk.status === 'expired') {
          hideAppLoader();
          sessionStorage.removeItem(CACHE_ADMIN_KEY + uid);
          showVerifyFailedAlert(chk.message || 'บัญชีของคุณสิ้นสุดวาระคณะกรรมการสภานักเรียนแล้ว', 'ALUMNI_EXPIRED');
          return;
        }
      } catch {
        // Fallback to 2FA form
      }
      hideAppLoader();
      sessionStorage.removeItem(CACHE_ADMIN_KEY + uid);
    }
    applyAdminTelegramLink('');
    const stdEl = document.getElementById('fb_verifyStdId');
    const cardEl = document.getElementById('fb_verifyIdCard');
    if (stdEl) stdEl.value = '';
    if (cardEl) cardEl.value = '';
    showFeedbackSubScreen('fb_verifyAdminScreen');
  });

  document.getElementById('fb_verifyAdminForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const uid = getEffectiveUid();
    const stdId = (document.getElementById('fb_verifyStdId')?.value || '').replace(/\D/g, '').trim();
    const idCard = (document.getElementById('fb_verifyIdCard')?.value || '').replace(/\D/g, '').trim();

    if (stdId.length !== 5 || idCard.length !== 13) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'ข้อมูลไม่ครบถ้วน',
        text: 'กรุณากรอกรหัสประจำตัวนักเรียน 5 หลัก และเลขบัตรประชาชน 13 หลัก',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }

    showAppLoader('กำลังตรวจสอบสิทธิ์กับฐานข้อมูล REGIS...');
    try {
      const verifyRes = await smartFeedbackApi('verifyAndRegisterAdmin', {
        uid,
        std_id: stdId,
        id_card: idCard
      });
      hideAppLoader();

      if (!verifyRes || verifyRes.status !== 'success' || !verifyRes.name) {
        showVerifyFailedAlert(
          verifyRes?.message || 'รหัสนักเรียนหรือเลขบัตรประชาชนไม่ตรงกับฐานข้อมูลสภานักเรียน (REGIS)',
          verifyRes?.reason || ''
        );
        return;
      }

      adminName = verifyRes.name;
      sessionStorage.setItem(CACHE_ADMIN_KEY + uid, adminName);
      safeSetText(document.getElementById('fb_adminNameDisplay'), `ผู้ดูแล: ${adminName}`);
      applyAdminTelegramLink(verifyRes.telegramInviteUrl);

      await window.Swal?.fire({
        icon: 'success',
        title: 'ยืนยันตัวตนสำเร็จ',
        text: `ยินดีต้อนรับ ${adminName}`,
        timer: 1500,
        showConfirmButton: false,
        customClass: { popup: 'swal-glass' }
      });

      await refreshComplaintsFromServer(false);
      populateAdminCategoryDropdown();
      updateAdminAnalyticsAndCards();
      showFeedbackSubScreen('fb_adminDashboardScreen');
    } catch {
      hideAppLoader();
    }
  });

  // Admin Dashboard Controls

  document.getElementById('fb_btnUnlinkAdmin')?.addEventListener('click', async () => {
    const r = await window.Swal?.fire({
      title: 'ยืนยันสิทธิ์สภานักเรียนใหม่?',
      text: 'ระบบจะล้างการจำสิทธิ์สภานักเรียนในเครื่องนี้ เพื่อให้กรอกรหัสและเลขบัตรประชาชนใหม่',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#4C1D95',
      confirmButtonText: 'ยืนยันสิทธิ์ใหม่',
      cancelButtonText: 'ยกเลิก',
      customClass: { popup: 'swal-glass' }
    });
    if (r?.isConfirmed) {
      sessionStorage.removeItem(CACHE_ADMIN_KEY + getEffectiveUid());
      adminName = '';
      applyAdminTelegramLink('');
      showFeedbackSubScreen('fb_verifyAdminScreen');
    }
  });

  document.getElementById('fb_btnExitAdmin')?.addEventListener('click', () => {
    globalComplaints = [];
    complaintsLoadedOnce = false;
    applyAdminTelegramLink('');
    showFeedbackSubScreen('fb_homeScreen');
  });

  document.getElementById('fb_btnExportCsv')?.addEventListener('click', exportFilteredToCSV);
  document.getElementById('fb_btnToggleCatStats')?.addEventListener('click', () => {
    document.getElementById('fb_catAnalyticsBox')?.classList.toggle('hidden');
  });
  document.getElementById('fb_btnHideCatStats')?.addEventListener('click', () => {
    document.getElementById('fb_catAnalyticsBox')?.classList.add('hidden');
  });

  document.getElementById('fb_kpiGrid')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-quick-kpi]');
    if (card) quickFilterByKpi(card.dataset.quickKpi);
  });

  document.getElementById('fb_catBreakdownList')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-fb-cat]');
    if (!row) return;
    const catSel = document.getElementById('fb_adminCategoryFilter');
    if (catSel) catSel.value = row.dataset.fbCat;
    updateAdminAnalyticsAndCards();
  });

  document.getElementById('fb_btnResetFilters')?.addEventListener('click', resetAllAdminFilters);
  document.getElementById('fb_adminSearchInput')?.addEventListener('input', updateAdminAnalyticsAndCards);
  document.getElementById('fb_adminCategoryFilter')?.addEventListener('change', updateAdminAnalyticsAndCards);
  document.getElementById('fb_adminStatusFilter')?.addEventListener('change', updateAdminAnalyticsAndCards);
  document.getElementById('fb_adminAssignFilter')?.addEventListener('change', updateAdminAnalyticsAndCards);
  document.getElementById('fb_adminConsentFilter')?.addEventListener('change', updateAdminAnalyticsAndCards);

  document.getElementById('fb_adminCardsContainer')?.addEventListener('click', (e) => {
    const imgBtn = e.target.closest('button[data-fb-img-url]');
    if (imgBtn) return openImagePreviewScreen(imgBtn.dataset.fbImgUrl, 'fb_adminDashboardScreen');

    const copyBtn = e.target.closest('button[data-copy-case-id]');
    if (copyBtn) return copyCaseSummary(copyBtn.dataset.copyCaseId);

    const editBtn = e.target.closest('button[data-open-admin-edit]');
    if (editBtn) openAdminCaseEditView(editBtn.dataset.openAdminEdit);
  });

  // Admin Edit Screen Controls
  document.getElementById('fb_adminEditSummaryBox')?.addEventListener('click', (e) => {
    const imgBtn = e.target.closest('button[data-fb-img-url]');
    if (imgBtn) openImagePreviewScreen(imgBtn.dataset.fbImgUrl, 'fb_adminEditScreen');
  });

  document.getElementById('fb_btnAssignToMe')?.addEventListener('click', () => {
    const respEl = document.getElementById('fb_updateResponsible');
    if (respEl && adminName) respEl.value = adminName;
  });

  document.getElementById('fb_quickRepliesBox')?.addEventListener('click', (e) => {
    const qBtn = e.target.closest('button[data-quick-reply]');
    if (!qBtn) return;
    const resEl = document.getElementById('fb_updateResolution');
    if (!resEl) return;
    const cur = resEl.value.trim();
    resEl.value = cur ? `${cur}\n${qBtn.dataset.quickReply}` : qBtn.dataset.quickReply;
  });

  document.getElementById('fb_adminEditForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const targetId = document.getElementById('fb_adminEditRowId')?.value || '';
    const payload = {
      action: 'updateAdmin',
      uid: getEffectiveUid(),
      id: targetId,
      adminStatus: document.getElementById('fb_updateStatus')?.value || 'รอดำเนินการ',
      responsible: (document.getElementById('fb_updateResponsible')?.value || '').trim() || adminName || '-',
      resolution: (document.getElementById('fb_updateResolution')?.value || '').trim() || '-',
      remarks: (document.getElementById('fb_updateRemarks')?.value || '').trim() || '-'
    };

    showAppLoader('กำลังบันทึกผลการดำเนินงาน...');
    try {
      const res = await smartFeedbackApi('updateAdmin', payload);
      if (!res || res.status !== 'success') {
        throw new Error(res?.message || 'ไม่สามารถบันทึกผลการดำเนินงานได้');
      }
      const idx = globalComplaints.findIndex((c) => c.ID === targetId);
      if (idx !== -1) {
        globalComplaints[idx].AdminStatus = payload.adminStatus;
        globalComplaints[idx].Responsible = payload.responsible;
        globalComplaints[idx].Resolution = payload.resolution;
        globalComplaints[idx].Remarks = payload.remarks;
      }
      hideAppLoader();
      updateAdminAnalyticsAndCards();
      showFeedbackSubScreen('fb_adminDashboardScreen');
      window.Swal?.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: 'อัปเดตสถานะเคสเรียบร้อยแล้ว',
        showConfirmButton: false,
        timer: 1400
      });
    } catch (err) {
      hideAppLoader();
      window.Swal?.fire({
        icon: 'error',
        title: 'บันทึกไม่สำเร็จ',
        text: err?.message || 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  });

  // Entry Controller
  registerNativeViewController('feedback', async (opts = {}) => {
    const { currentUser, lineAccessToken } = getAppState();
    const uid = getEffectiveUid();

    if (opts.forceRefresh) {
      complaintsLoadedOnce = false;
      const trackVisible = !document.getElementById('fb_trackScreen')?.classList.contains('hidden');
      const adminVisible = !document.getElementById('fb_adminDashboardScreen')?.classList.contains('hidden');
      if (trackVisible) {
        await refreshComplaintsFromServer(true);
        renderTrackingCards(currentTrackMode);
        return;
      }
      if (adminVisible) {
        await refreshComplaintsFromServer(true);
        populateAdminCategoryDropdown();
        updateAdminAnalyticsAndCards();
        return;
      }
    }

    // 1. บัญชีที่ผูก MSTSC Connect แล้ว -> เข้าใช้งานได้ทันทีและซิงค์เบอร์/อีเมลจากเซิร์ฟเวอร์เบื้องหลัง
    if (currentUser && currentUser.std_id) {
      const isStaff =
        currentUser.role === 'TEACHER' ||
        currentUser.role === 'STAFF' ||
        currentUser.level === 'ครู/บุคลากร';
      const statusDisplay = isStaff
        ? 'ครู/บุคลากร'
        : `${currentUser.level || 'นักเรียน'}${currentUser.room && currentUser.room !== '-' ? '/' + currentUser.room : ''}`;

      userData = normalizeUserObj({
        std_id: currentUser.std_id,
        name: currentUser.fullName || `ID: ${currentUser.std_id}`,
        gender: inferGenderFromName(currentUser.fullName),
        email: currentUser.email || '',
        phone: currentUser.phone || '-',
        userStatus: isStaff ? 'ครู/บุคลากร' : 'นักเรียน',
        statusDisplay,
        officialPhotoUrl: currentUser.officialPhotoUrl || ''
      });
      updateHomeUserBanner();
      showFeedbackSubScreen('fb_homeScreen');

      // ซิงค์ข้อมูลติดต่อจริง (เบอร์โทร/อีเมลโรงเรียน) จากเซิร์ฟเวอร์แบบเบื้องหลัง
      if (lineAccessToken) {
        smartFeedbackApi('getUser', { uid })
          .then((res) => {
            if (res?.status === 'found' && res.user) {
              const mergedEmail = res.user.email || userData.email || '-';
              userData = normalizeUserObj({ ...userData, ...res.user, email: mergedEmail });
              sessionStorage.setItem(CACHE_USER_KEY + uid, JSON.stringify(userData));
              updateHomeUserBanner();
              const profScreen = document.getElementById('fb_profileScreen');
              if (profScreen && !profScreen.classList.contains('hidden')) {
                safeSetText(document.getElementById('fb_profViewEmail'), userData.email || '-');
                safeSetText(document.getElementById('fb_profViewPhone'), formatPhoneDisplay(userData.phone));
                const editEmailEl = document.getElementById('fb_editEmail');
                if (editEmailEl && userData.email && userData.email !== '-') {
                  editEmailEl.value = userData.email;
                }
              }
            }
          })
          .catch(() => {});
      }
      return;
    }

    // 2. กรณีผู้ปกครอง/บุคคลภายนอกที่เคยลงทะเบียนไว้ (เช็กจาก cache ก่อนแล้วค่อยเช็กเซิร์ฟเวอร์)
    const cachedExtRaw = sessionStorage.getItem(CACHE_USER_KEY + uid);
    if (cachedExtRaw) {
      try {
        userData = normalizeUserObj(JSON.parse(cachedExtRaw));
        updateHomeUserBanner();
        showFeedbackSubScreen('fb_homeScreen');
        return;
      } catch {
        // Ignore invalid cache
      }
    }

    if (lineAccessToken) {
      showAppLoader('กำลังตรวจสอบข้อมูลผู้ใช้งาน...');
      try {
        const res = await smartFeedbackApi('getUser', { uid });
        hideAppLoader();
        if (res?.status === 'found' && res.user) {
          userData = normalizeUserObj(res.user);
          sessionStorage.setItem(CACHE_USER_KEY + uid, JSON.stringify(userData));
          updateHomeUserBanner();
          showFeedbackSubScreen('fb_homeScreen');
          return;
        }
      } catch {
        hideAppLoader();
      }
    }

    showFeedbackSubScreen('fb_gateScreen');
  });
}