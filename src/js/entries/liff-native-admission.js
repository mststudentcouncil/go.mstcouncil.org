/**
 * @file liff-native-admission.js
 * @description โมดูลระบบรับสมัครคณะกรรมการสภานักเรียน (SC Admission) แบบ Native ภายใน MSTSC CONNECT
 * ทำงานเหมือนระบบ /admission/index.html 100% (ฟอร์มสมัคร 3 ขั้นตอน + ดึงชื่อสมาชิกพรรค ม.4 + Timeline ติดตามสถานะ 5 ขั้นตอน)
 */

import { ENV_CONFIG } from '../config/env.config.js';
import {
  escapeHTML,
  createSafeElement,
  clearElement,
  safeSetText,
  stripThaiPrefix
} from '../utils/sanitizer.js';
import {
  setBtnLoading,
  resetBtnLoading,
  formatDateTimeTH,
  generateCode128BSvg
} from '../utils/ui-helpers.js';
import {
  getAppState,
  navigateToView,
  registerNativeViewController,
  triggerHaptic
} from './liff-richmenu.main.js';
import {
  buildAdmissionEnvelopeHtml,
  bindAdmissionEnvelopeReveal,
  openThermalReceiptModal
} from '../ui/ceremony-fx.ui.js';

const ADMISSION_API_URL = ENV_CONFIG.ENDPOINTS.ADMISSION;

const SVG_ICONS_HTML = Object.freeze({
  check: '<i class="fa-solid fa-circle-check text-emerald-500 mr-2 mt-0.5 shrink-0"></i>',
  warning: '<i class="fa-solid fa-triangle-exclamation text-amber-500 mr-2 mt-0.5 shrink-0"></i>'
});

let onlineStudentDB = {};
let appliedDB = {};
let systemSettings = {};
let availableParties = [];
let memberCounter = 1;
let officialIdPhotoUrl = '';
let usingOfficialPhoto = false;
let lockedPartyName = '';
let lockedPartyLeader = '';

async function admissionApiCall(payload) {
  const { lineAccessToken } = getAppState();
  const sep = ADMISSION_API_URL.includes('?') ? '&' : '?';
  const res = await fetch(`${ADMISSION_API_URL}${sep}t=${Date.now()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      lineAccessToken: lineAccessToken || ''
    })
  });
  const data = await res.json();
  if (res.status === 401 || data?.isSessionExpired) {
    return { ...data, status: 'error', isSessionExpired: true };
  }
  return data;
}

function showAdmSubScreen(subId) {
  [
    'adm_loadingScreen',
    'adm_gateScreen',
    'adm_closedScreen',
    'adm_notEligibleScreen',
    'adm_applicationScreen',
    'adm_statusScreen'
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

function findStudentRobust(searchId, dbObject) {
  if (!searchId || !dbObject) return null;
  const target = String(searchId).trim();
  const target5 = target.length >= 7 ? target.slice(-5) : target;

  for (const key of Object.keys(dbObject)) {
    const dbKey = String(key).trim();
    const dbKey5 = dbKey.length >= 7 ? dbKey.slice(-5) : dbKey;
    if (dbKey5 === target5) {
      return { key, data: dbObject[key] };
    }
  }
  return null;
}

function checkSystemOpenState(settings) {
  const now = settings.server_time ? new Date(Number(settings.server_time)) : new Date();
  let isOpen = true;
  let cMsg = '';

  if (settings.SystemStatus === 'closed') {
    isOpen = false;
    cMsg = 'ขณะนี้ระบบปิดรับสมัครชั่วคราว';
  } else if (settings.AppStartTime && now < new Date(settings.AppStartTime)) {
    isOpen = false;
    cMsg = `ระบบจะเปิดรับสมัครในวันที่<br><b class="text-mstPurple">${escapeHTML(formatDateTimeTH(settings.AppStartTime))} น.</b>`;
  } else if (settings.AppEndTime && now > new Date(settings.AppEndTime)) {
    isOpen = false;
    cMsg = 'หมดเขตรับสมัคร<br>คณะกรรมการสภานักเรียนแล้ว';
  }
  return { isOpen, cMsg };
}

function showPreparationInfo() {
  window.Swal?.fire({
    title: '<strong class="text-mstPurple text-lg">สิ่งที่ต้องเตรียมก่อนสมัคร</strong>',
    html: `
      <div class="text-left text-xs text-gray-700 space-y-2.5 mt-2">
        <div class="bg-slate-50 p-3 rounded-xl border border-gray-200">
          <p class="font-black text-gray-800"><i class="fa-solid fa-id-card text-mstPurple w-5"></i> 1. บัญชี MSTSC Connect</p>
          <p class="mt-0.5 ml-5 text-gray-600">ผูกบัญชี LINE กับรหัสนักเรียนผ่านอีเมล @mst.ac.th</p>
        </div>
        <div class="bg-slate-50 p-3 rounded-xl border border-gray-200">
          <p class="font-black text-gray-800"><i class="fa-solid fa-image text-blue-500 w-5"></i> 2. ไฟล์รูปถ่ายชุดนักเรียนหน้าตรง</p>
          <p class="mt-0.5 ml-5 text-gray-600">ไฟล์ .JPG หรือ .PNG ขนาดไม่เกิน 10MB</p>
        </div>
        <div class="bg-purple-50 p-3 rounded-xl border border-purple-200">
          <p class="font-black text-mstPurple"><i class="fa-solid fa-users w-5"></i> 3. ข้อมูลพรรคและรหัสสมาชิก (กรณีประธานนักเรียน)</p>
          <p class="mt-0.5 ml-5 text-purple-800">เตรียมชื่อพรรค สโลแกน นโยบาย และ <b>รหัสนักเรียน 5 หลัก</b> ของสมาชิกในพรรค (สูงสุด 30 คน)</p>
        </div>
        <div class="bg-slate-50 p-3 rounded-xl border border-gray-200">
          <p class="font-black text-gray-800"><i class="fa-solid fa-file-contract text-emerald-600 w-5"></i> 4. คุณสมบัติผลการเรียน</p>
          <p class="mt-0.5 ml-5 text-gray-600">ม.4 เทอม 1 (ประธานฯ เกรดเฉลี่ยไม่ต่ำกว่า 3.00 / กรรมการฯ ไม่ต่ำกว่า 2.50 และไม่มี 0, ร, มส, มผ)</p>
        </div>
      </div>
    `,
    confirmButtonColor: '#4C1D95',
    confirmButtonText: 'รับทราบ',
    customClass: { popup: 'swal-glass' }
  });
}

function showStudentGuide() {
  window.Swal?.fire({
    title: '<strong class="text-mstPurple text-lg">5 ขั้นตอนการสมัครสภานักเรียน</strong>',
    html: `
      <div class="text-left text-xs text-gray-700 space-y-2.5 mt-2 leading-relaxed">
        <p><b>ขั้นตอนที่ 1 ยื่นใบสมัครออนไลน์:</b> กรอกข้อมูลและอัปโหลดรูปถ่ายชุดนักเรียนหน้าตรงให้ครบถ้วน</p>
        <p><b>ขั้นตอนที่ 2 รับใบสมัครและส่งเอกสารฉบับจริง:</b> รอสภานักเรียนพิมพ์ใบสมัครให้ แล้วมารับที่<b>ห้องสภานักเรียน</b> นำไปขอความคิดเห็นชอบ (ผู้ปกครอง/ครูที่ปรึกษา/หัวหน้าระดับ) พร้อมแนบผลการเรียนนำส่งคืนที่ห้องสภานักเรียน</p>
        <p><b>ขั้นตอนที่ 3 ยืนยันสิทธิ์สมัครต่อ:</b> เมื่อเอกสารผ่านการตรวจสอบแล้ว ให้เข้ามากดปุ่ม <b>"ยืนยันสมัครต่อ"</b> หรือ <b>"สละสิทธิ์การสมัคร"</b> ตามเวลาที่กำหนด</p>
        <p><b>ขั้นตอนที่ 4 เข้ารับการสัมภาษณ์:</b> ตรวจสอบหมายเลขคิวสัมภาษณ์ (Q-XXX) และเข้าสัมภาษณ์ตามวัน เวลา สถานที่ที่ระบุ</p>
        <p class="text-mstPurple font-black">ขั้นตอนที่ 5 ประกาศผลและรายงานตัว: ตรวจสอบผลการคัดเลือกและกดลิงก์รายงานตัวเข้าปฏิบัติหน้าที่</p>
      </div>
    `,
    confirmButtonColor: '#4C1D95',
    confirmButtonText: 'เข้าใจแล้ว',
    customClass: { popup: 'swal-glass' }
  });
}

// =========================================================================
// 1. โหลดข้อมูลเริ่มต้นและคัดกรองหน้าจอ (Routing)
// =========================================================================
async function loadNativeAdmissionData() {
  const { currentUser } = getAppState();
  if (!currentUser || !currentUser.std_id) {
    showAdmSubScreen('adm_gateScreen');
    return;
  }

  showAdmSubScreen('adm_loadingScreen');

  try {
    const result = await admissionApiCall({ action: 'getStudentInit' });
    if (!result || result.status !== 'success') {
      throw new Error(result?.message || 'ไม่สามารถโหลดข้อมูลระบบรับสมัครได้');
    }

    onlineStudentDB = result.students || {};
    appliedDB = result.applied || {};
    systemSettings = result.settings || {};
    availableParties = result.parties || [];

    const stdId = String(currentUser.std_id).trim().slice(-5);
    const appliedMatch = findStudentRobust(stdId, appliedDB);

    // 1. หากยื่นใบสมัครไปแล้ว ให้แสดงหน้าติดตามสถานะ 5 ขั้นตอนทันที
    if (appliedMatch) {
      checkAndShowStatus(appliedMatch.key, appliedMatch.data);
      return;
    }

    // 2. หากระบบปิดรับสมัครอยู่ ให้แสดงหน้าแจ้งปิดรับสมัคร
    const sys = checkSystemOpenState(systemSettings);
    if (!sys.isOpen) {
      const closedMsgEl = document.getElementById('adm_closedMessageText');
      if (closedMsgEl) closedMsgEl.innerHTML = sys.cMsg;
      showAdmSubScreen('adm_closedScreen');
      return;
    }

    // 3. ตรวจสอบว่าเป็นนักเรียนระดับชั้น ม.4 ในฐานข้อมูลหรือไม่
    const studentMatch = findStudentRobust(stdId, onlineStudentDB);
    if (!studentMatch) {
      safeSetText(
        document.getElementById('adm_notEligibleDesc'),
        `บัญชีของคุณ (${currentUser.fullName || stdId} • สถานะ ${currentUser.level || '-'}) ไม่อยู่ในฐานข้อมูลระดับชั้น ม.4 ที่มีสิทธิ์สมัครคณะกรรมการสภานักเรียนในปีการศึกษานี้`
      );
      showAdmSubScreen('adm_notEligibleScreen');
      return;
    }

    // 4. กรณีเป็นนักเรียน ม.4 และยังไม่เคยสมัคร -> เตรียมฟอร์มใบสมัคร 3 ขั้นตอน
    const fullName = studentMatch.data.name || currentUser.fullName || '';
    const fullRoom = studentMatch.data.room || `ม.4/${currentUser.room || '1'}`;

    const stdIdInput = document.getElementById('adm_studentId');
    const stdNameInput = document.getElementById('adm_studentName');
    const stdRoomInput = document.getElementById('adm_studentRoom');
    const leaderNameInput = document.getElementById('adm_showLeaderName');
    const leaderRoomInput = document.getElementById('adm_showLeaderRoom');

    const displayFullName = stripThaiPrefix(fullName);
    if (stdIdInput) stdIdInput.value = stdId;
    if (stdNameInput) stdNameInput.value = fullName; // คงคำนำหน้าเต็มไว้ส่งสร้าง PDF
    if (stdRoomInput) stdRoomInput.value = fullRoom;
    safeSetText(document.getElementById('adm_disp_studentId'), stdId || '-');
    safeSetText(document.getElementById('adm_disp_studentName'), displayFullName || '-');
    safeSetText(document.getElementById('adm_disp_studentRoom'), fullRoom || '-');
    if (leaderNameInput) leaderNameInput.value = displayFullName;
    if (leaderRoomInput) leaderRoomInput.value = fullRoom;

    const photoInput = document.getElementById('adm_applicantPhoto');
    const fetchedOfficialPhoto =
      studentMatch.data.officialPhotoUrl || currentUser.officialPhotoUrl || '';
    if (fetchedOfficialPhoto) {
      officialIdPhotoUrl = fetchedOfficialPhoto;
      applyOfficialPhotoPreview();
    } else {
      officialIdPhotoUrl = '';
      usingOfficialPhoto = false;
      photoInput?.setAttribute('required', 'required');
      document.getElementById('adm_photoPreviewWrapper')?.classList.add('hidden');
      document.getElementById('adm_uploadIconBox')?.classList.remove('hidden');
      document.getElementById('adm_fileNameDisplay')?.classList.add('hidden');
    }

    const pSelect = document.getElementById('adm_partyNameSelect');
    if (pSelect) {
      clearElement(pSelect);
      if (availableParties.length > 0) {
        pSelect.appendChild(
          createSafeElement('option', {
            text: '-- เลือกพรรคที่ต้องการสังกัด --',
            attributes: { value: '', selected: 'selected', disabled: 'disabled' }
          })
        );
        availableParties.forEach((partyName) => {
          pSelect.appendChild(
            createSafeElement('option', {
              text: partyName,
              attributes: { value: partyName }
            })
          );
        });
      } else {
        pSelect.appendChild(
          createSafeElement('option', {
            text: 'ยังไม่มีพรรคในระบบ (ต้องสมัครแบบอิสระ)',
            attributes: { value: '', selected: 'selected', disabled: 'disabled' }
          })
        );
      }
    }

    lockedPartyName = String(studentMatch.data.assignedParty || '').trim();
    lockedPartyLeader = String(studentMatch.data.assignedPartyLeader || '').trim();

    const roleSelectEl = document.getElementById('adm_roleSelect');
    const roleSelectCard = document.getElementById('adm_roleSelectCard');
    const roleLockedBanner = document.getElementById('adm_roleLockedBanner');
    const isIndepEl = document.getElementById('adm_isIndependent');

    if (lockedPartyName) {
      if (pSelect) {
        const hasOption = Array.from(pSelect.options).some((opt) => opt.value === lockedPartyName);
        if (!hasOption) {
          pSelect.appendChild(
            createSafeElement('option', {
              text: lockedPartyName,
              attributes: { value: lockedPartyName }
            })
          );
        }
        pSelect.value = lockedPartyName;
      }
      if (isIndepEl) isIndepEl.checked = false;
      if (roleSelectEl) roleSelectEl.value = 'คณะกรรมการสภานักเรียน';

      roleSelectCard?.classList.add('hidden');
      roleLockedBanner?.classList.remove('hidden');
      safeSetText(document.getElementById('adm_disp_roleLockedParty'), lockedPartyName);
      safeSetText(document.getElementById('adm_disp_roleLockedLeader'), stripThaiPrefix(lockedPartyLeader) || '-');
      safeSetText(document.getElementById('adm_disp_lockedPartyName'), lockedPartyName);
      safeSetText(document.getElementById('adm_disp_lockedPartyLeader'), stripThaiPrefix(lockedPartyLeader) || '-');

      toggleFormMode();
    } else {
      roleSelectCard?.classList.remove('hidden');
      roleLockedBanner?.classList.add('hidden');
    }

    showAdmSubScreen('adm_applicationScreen');
  } catch {
    window.Swal?.fire({
      icon: 'error',
      title: 'ไม่สามารถเชื่อมต่อระบบรับสมัครได้',
      text: 'เซสชันหมดอายุหรือการเชื่อมต่อขัดข้อง กรุณาลองใหม่อีกครั้ง',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    showAdmSubScreen('adm_gateScreen');
  }
}

// =========================================================================
// 2. หน้าตรวจสอบสถานะ 5 ขั้นตอน (5-Step Vertical Stepper Timeline)
// =========================================================================
function checkAndShowStatus(stdId, appData) {
  const confirmEndStr = systemSettings.ConfirmEndTime;
  const appEndStr = systemSettings.AppEndTime;
  const now = systemSettings.server_time
    ? new Date(Number(systemSettings.server_time))
    : new Date();

  if (confirmEndStr && appData.status === 'ส่งใบสมัครเรียบร้อย') {
    if (now > new Date(confirmEndStr)) {
      appData.status = 'สละสิทธิ์ (ไม่กดยืนยันตามเวลา)';
      studentUpdateStatusAPI(
        appData.sheet,
        appData.rowIndex,
        'สละสิทธิ์ (ไม่กดยืนยันตามเวลา)',
        null
      );
    }
  } else if (
    appEndStr &&
    (String(appData.status).includes('รอตรวจสอบ') ||
      String(appData.status).includes('พิมพ์ใบสมัครแล้ว') ||
      String(appData.status).includes('เอกสารไม่เรียบร้อย'))
  ) {
    if (now > new Date(appEndStr)) {
      appData.status = 'ถูกตัดสิทธิ์ (ไม่ส่งเอกสารตามเวลา)';
      studentUpdateStatusAPI(
        appData.sheet,
        appData.rowIndex,
        'ถูกตัดสิทธิ์ (ไม่ส่งเอกสารตามเวลา)',
        null
      );
    }
  }

  const lastSeenKey = `mstsc_last_status_${String(stdId).trim().slice(-5)}`;
  const prevStatus = localStorage.getItem(lastSeenKey);
  const currStatus = String(appData.status || '').trim();
  const isFinalResultStatus = [
    'ผ่านการคัดเลือก',
    'ไม่ผ่านการคัดเลือก',
    'ประธานนักเรียน',
    'ได้รับตำแหน่งแล้ว'
  ].includes(currStatus);

  if (prevStatus && prevStatus !== currStatus && !isFinalResultStatus) {
    window.Swal?.fire({
      icon: currStatus.includes('ไม่เรียบร้อย') ? 'warning' : 'info',
      title: 'สถานะใบสมัครอัปเดตแล้ว!',
      html: `สถานะปัจจุบันของคุณคือ:<br><b class="text-base text-mstPurple mt-1 inline-block">${escapeHTML(currStatus)}</b>`,
      confirmButtonColor: '#18181B',
      confirmButtonText: 'รับทราบ',
      customClass: { popup: 'swal-glass' }
    });
  }
  if (!isFinalResultStatus) {
    localStorage.setItem(lastSeenKey, currStatus);
  }

  renderStatusView(stdId, appData, systemSettings);
}

function renderStatusView(stdId, appData, settings) {
  showAdmSubScreen('adm_statusScreen');

  const stu = onlineStudentDB[stdId] || {
    name: appData.name || 'ผู้สมัคร',
    room: appData.room || '-'
  };
  const contentDiv = document.getElementById('adm_statusContent');
  if (!contentDiv) return;

  const now = settings.server_time ? new Date(Number(settings.server_time)) : new Date();
  const calculatedQueue = appData?.queueNumber || null;
  const currentStatus = String(appData.status || 'รอตรวจสอบ').trim();
  const safeAppNum = escapeHTML(appData.appNumber || '-');

  let isResultAnnounced = false;
  if (settings.ResultAnnounceTime && !Number.isNaN(Date.parse(settings.ResultAnnounceTime))) {
    if (now >= new Date(settings.ResultAnnounceTime)) isResultAnnounced = true;
  }

  const steps = [
    {
      num: 1,
      title: 'ยื่นใบสมัครออนไลน์',
      state: 'approved',
      statusLabel: 'ส่งข้อมูลสำเร็จ',
      desc: `บันทึกข้อมูลใบสมัครเลขที่ <b>${safeAppNum}</b> เข้าสู่ระบบเรียบร้อยแล้ว`,
      extraHtml: ''
    },
    {
      num: 2,
      title: 'มารับใบสมัคร และนำส่งเอกสารฉบับจริง',
      state: 'upcoming',
      statusLabel: 'รอดำเนินการ',
      desc: 'รอคณะกรรมการสภานักเรียนพิมพ์ใบสมัครให้ จากนั้นมารับที่ห้องสภานักเรียนเพื่อนำไปดำเนินการและส่งคืน',
      extraHtml: ''
    },
    {
      num: 3,
      title: 'ยืนยันสิทธิ์เข้าสัมภาษณ์',
      state: 'upcoming',
      statusLabel: 'ยังไม่ดำเนินการ',
      desc: 'กดยืนยันสิทธิ์สมัครต่อในระบบตามวันและเวลาที่กำหนด',
      extraHtml: ''
    },
    {
      num: 4,
      title: 'เข้ารับการสัมภาษณ์',
      state: 'upcoming',
      statusLabel: 'ยังไม่ดำเนินการ',
      desc: 'ตรวจสอบคิวสัมภาษณ์และเข้ารับการสัมภาษณ์ตามกำหนดการ',
      extraHtml: ''
    },
    {
      num: 5,
      title: 'ประกาศผลการคัดเลือกและรายงานตัว',
      state: 'upcoming',
      statusLabel: 'ยังไม่ดำเนินการ',
      desc: 'ประกาศรายชื่อผู้ผ่านการคัดเลือกและรายงานตัวเข้าปฏิบัติหน้าที่',
      extraHtml: ''
    }
  ];

  let currentStepSummary = 'กำลังดำเนินการเรื่องเอกสารใบสมัคร';

  if (currentStatus === 'รอตรวจสอบ') {
    steps[1].state = 'pending';
    steps[1].statusLabel = 'รอสภานักเรียน พิมพ์ใบสมัคร';
    steps[1].desc =
      'คณะกรรมการสภานักเรียนกำลังตรวจสอบข้อมูลเบื้องต้นและจัดพิมพ์ใบสมัครให้คุณ กรุณารออัปเดตสถานะเป็น <b>"พิมพ์ใบสมัครแล้ว"</b> ก่อนมารับเอกสารที่ห้องสภานักเรียน';
    currentStepSummary = 'ขั้นตอนที่ 2/5 : รอสภานักเรียน พิมพ์ใบสมัคร';
  } else if (currentStatus === 'พิมพ์ใบสมัครแล้ว') {
    steps[1].state = 'pending';
    steps[1].statusLabel = 'พิมพ์ใบสมัครแล้ว';
    steps[1].desc =
      '<span class="text-blue-700 font-bold"><i class="fa-solid fa-print mr-1"></i> พิมพ์ใบสมัครให้เรียบร้อยแล้ว!</span><br>กรุณาติดต่อรับใบสมัครได้ที่ <b>ห้องสภานักเรียน</b> เพื่อนำไปขอความคิดเห็นชอบ (ผู้ปกครอง / ครูที่ปรึกษา / หัวหน้าระดับ) และแนบผลการเรียน แล้วนำกลับมาส่งที่ห้องสภานักเรียน';
    currentStepSummary = 'ขั้นตอนที่ 2/5 : มารับใบสมัครที่ห้องสภานักเรียน';
  } else if (currentStatus.includes('เอกสารไม่เรียบร้อย')) {
    steps[1].state = 'returned';
    steps[1].statusLabel = 'ตีกลับ / แก้ไขเอกสาร';
    steps[1].desc = `<span class="text-amber-800 font-bold"><i class="fa-solid fa-triangle-exclamation mr-1"></i> ${escapeHTML(currentStatus)}</span><br>กรุณาติดต่อรับเอกสารคืนที่ <b>ห้องสภานักเรียน</b> เพื่อแก้ไขและนำส่งใหม่อีกครั้งภายในระยะเวลาที่กำหนด`;
    currentStepSummary = 'ขั้นตอนที่ 2/5 : เอกสารไม่เรียบร้อย (รอแก้ไข)';
  } else if (
    [
      'สละสิทธิ์ (ไม่ส่งเอกสารตามกำหนด)',
      'ถูกตัดสิทธิ์ (ไม่ส่งเอกสารตามเวลา)',
      'ยกเลิกการสมัคร (ไม่ส่งเอกสารตามกำหนด)'
    ].includes(currentStatus)
  ) {
    steps[1].state = 'rejected';
    steps[1].statusLabel = 'ไม่ส่งเอกสารตามกำหนด';
    steps[1].desc =
      'คุณไม่ได้นำส่งเอกสารใบสมัครฉบับจริงที่ห้องสภานักเรียนภายในระยะเวลาที่กำหนด ระบบจึงตัดสิทธิ์การสมัครอัตโนมัติ';
    currentStepSummary = 'สิ้นสุดกระบวนการ : ไม่ส่งเอกสารตามกำหนด';
  } else if (currentStatus === 'ส่งใบสมัครเรียบร้อย') {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[1].desc = 'คณะกรรมการสภานักเรียนตรวจสอบเอกสารและรับใบสมัครฉบับจริงเรียบร้อยแล้ว';

    steps[2].state = 'pending';
    currentStepSummary = 'ขั้นตอนที่ 3/5 : รอยืนยันสิทธิ์เข้าสัมภาษณ์';

    let canConfirm = false;
    let timeMsg = '';
    if (settings.ConfirmStartTime && settings.ConfirmEndTime) {
      const sDate = new Date(settings.ConfirmStartTime);
      const eDate = new Date(settings.ConfirmEndTime);
      if (now < sDate) {
        steps[2].statusLabel = 'รอเปิดระบบยืนยันสิทธิ์';
        steps[2].desc = `เปิดให้กดยืนยันสิทธิ์ในวันที่ <b>${escapeHTML(formatDateTimeTH(settings.ConfirmStartTime))} น.</b>`;
      } else if (now >= sDate && now <= eDate) {
        canConfirm = true;
        steps[2].statusLabel = 'เปิดให้ยืนยันสิทธิ์แล้ว';
        steps[2].desc = 'กรุณาเลือก "ยืนยันสมัครต่อ" หรือ "สละสิทธิ์การสมัคร" ภายในเวลาที่กำหนด';
        timeMsg = `<div class="text-red-600 text-[11px] font-bold mt-2.5 bg-red-50 px-3 py-1.5 rounded-xl inline-flex items-center gap-1.5 border border-red-100"><i class="fa-solid fa-stopwatch"></i> ปิดยืนยันสิทธิ์: ${escapeHTML(formatDateTimeTH(settings.ConfirmEndTime))} น.</div>`;
      } else {
        steps[2].state = 'rejected';
        steps[2].statusLabel = 'หมดเวลายืนยันสิทธิ์';
        steps[2].desc = 'สิ้นสุดระยะเวลาการกดยืนยันสิทธิ์แล้ว';
      }
    } else {
      steps[2].statusLabel = 'รอกำหนดการยืนยันสิทธิ์';
    }

    if (canConfirm) {
      const safeSheet = escapeHTML(appData.sheet || '');
      const safeRow = Number(appData.rowIndex) || 0;
      steps[2].extraHtml = `
        <div class="mt-3 bg-zinc-50 p-3.5 rounded-2xl border border-zinc-200">
          <p class="text-xs font-bold text-zinc-800 mb-2.5"><i class="fa-solid fa-hand-pointer text-[#4C1D95] mr-1"></i> เลือกดำเนินการในขั้นตอนนี้:</p>
          <div class="flex flex-col gap-2">
            <button type="button" data-action="confirm-status" data-sheet="${safeSheet}" data-row="${safeRow}" data-status="ยืนยันสมัครต่อ"
              class="bg-zinc-950 hover:bg-emerald-600 text-white px-4 py-2.5 rounded-full font-bold transition-all text-xs flex items-center justify-center gap-1.5 cursor-pointer">
              <i class="fa-solid fa-circle-check"></i> ยืนยันสมัครต่อ
            </button>
            <button type="button" data-action="confirm-status" data-sheet="${safeSheet}" data-row="${safeRow}" data-status="สละสิทธิ์การสมัคร"
              class="border border-red-200 bg-white text-red-600 hover:bg-red-50 px-4 py-2 rounded-full font-bold transition-all text-xs flex items-center justify-center gap-1.5 cursor-pointer">
              <i class="fa-solid fa-user-slash"></i> สละสิทธิ์การสมัคร
            </button>
          </div>
          ${timeMsg}
        </div>
      `;
    }
  } else if (
    [
      'สละสิทธิ์',
      'สละสิทธิ์การสมัคร',
      'สละสิทธิ์ (ไม่ยืนยันตามกำหนด)',
      'สละสิทธิ์ (ไม่กดยืนยันตามเวลา)',
      'ยกเลิกการสมัคร (ไม่ยืนยันสิทธิ์ตามกำหนด)',
      'ไม่ได้รับเลือกตั้ง'
    ].includes(currentStatus)
  ) {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[2].state = 'rejected';
    steps[2].statusLabel = escapeHTML(currentStatus);
    steps[2].desc =
      currentStatus === 'ไม่ได้รับเลือกตั้ง'
        ? 'ไม่ผ่านการเลือกตั้งในรอบประธานนักเรียน และไม่ได้กดยืนยันสิทธิ์เข้าสัมภาษณ์ต่อ'
        : 'คุณได้ทำการสละสิทธิ์ หรือไม่ได้กดยืนยันสิทธิ์ภายในระยะเวลาที่กำหนด';
    currentStepSummary = `สิ้นสุดกระบวนการ : ${escapeHTML(currentStatus)}`;
  } else if (currentStatus === 'ยืนยันสมัครต่อ') {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[2].state = 'approved';
    steps[2].statusLabel = 'ยืนยันสมัครต่อสำเร็จ';
    steps[2].desc = 'คุณได้ยืนยันสิทธิ์เข้าร่วมการสัมภาษณ์เรียบร้อยแล้ว';

    steps[3].state = 'pending';
    currentStepSummary = 'ขั้นตอนที่ 4/5 : เข้ารับการสัมภาษณ์';

    if (settings.InterviewAnnounceTime && now >= new Date(settings.InterviewAnnounceTime)) {
      const qFormatted = calculatedQueue ? `Q-${('00' + calculatedQueue).slice(-3)}` : '';
      steps[3].statusLabel = calculatedQueue
        ? `คิวสัมภาษณ์ ${escapeHTML(qFormatted)}`
        : 'กำลังจัดลำดับคิว...';
      steps[3].desc = 'ประกาศลำดับคิวสัมภาษณ์แล้ว กรุณาเตรียมตัวตามวัน เวลา และสถานที่ด้านล่าง';

      if (calculatedQueue) {
        const slot = appData.interviewSlot || null;
        let interviewDetails = '';
        if (slot && !slot.isOverflow) {
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-1.5 gap-2"><span class="text-gray-500 shrink-0 min-w-[75px]"><i class="fa-regular fa-calendar text-mstPurple mr-1"></i> วันที่:</span> <b class="text-gray-800">${escapeHTML(slot.dateThai)}</b></div>`;
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-1.5 gap-2"><span class="text-gray-500 shrink-0 min-w-[75px]"><i class="fa-regular fa-clock text-mstPurple mr-1"></i> ช่วงเวลา:</span> <b class="text-blue-700 font-mono">${escapeHTML(slot.timeRange)}</b></div>`;
        } else if (slot?.isOverflow) {
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-1.5 gap-2"><span class="text-gray-500 shrink-0 min-w-[75px]"><i class="fa-regular fa-clock text-mstPurple mr-1"></i> รอบเวลา:</span> <b class="text-amber-700">อยู่ระหว่างจัดรอบสัมภาษณ์เพิ่มเติม</b></div>`;
        } else if (settings.InterviewStartTime) {
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-1.5 gap-2"><span class="text-gray-500 shrink-0 min-w-[75px]"><i class="fa-regular fa-clock text-mstPurple mr-1"></i> วัน-เวลา:</span> <b class="text-gray-800">${escapeHTML(formatDateTimeTH(settings.InterviewStartTime))} น.</b></div>`;
        }
        const finalLoc = slot?.location || settings.InterviewLocation || '';
        if (finalLoc) {
          interviewDetails += `<div class="flex items-start text-xs border-b border-gray-100 py-1.5 gap-2"><span class="text-gray-500 shrink-0 min-w-[75px]"><i class="fa-solid fa-location-dot text-mstPurple mr-1"></i> สถานที่:</span> <b class="text-gray-800">${escapeHTML(finalLoc)}</b></div>`;
        }
        if (settings.InterviewNote) {
          interviewDetails += `<div class="mt-2 bg-purple-50/70 p-2.5 rounded-xl text-[11px] text-purple-900 border border-purple-100"><i class="fa-solid fa-circle-info text-mstPurple mr-1"></i> ${escapeHTML(settings.InterviewNote).replace(/\n/g, '<br>')}</div>`;
        }
        steps[3].extraHtml = `
          <div class="mt-3 bg-white p-4 rounded-2xl shadow-sm border-2 border-purple-100">
            <div class="border-b-2 border-dashed border-gray-200 pb-2.5 mb-2.5 text-center">
              <span class="font-bold text-mstPurple text-[9.5px] uppercase tracking-widest bg-purple-50 px-2.5 py-0.5 rounded-full">บัตรคิวสัมภาษณ์ของคุณ</span>
              <div class="text-2xl font-black font-mono text-gray-900 tracking-wider mt-1.5">${escapeHTML(qFormatted)}</div>
            </div>
            <div class="text-left mb-2.5">${interviewDetails}</div>
            <div class="pt-2.5 border-t-2 border-dashed border-gray-200 text-center">
              <div class="inline-block bg-white rounded-xl border border-zinc-200 px-2.5 py-1.5">
                ${generateCode128BSvg(appData.appNumber || stdId, { height: 48, className: 'w-full max-w-[220px] h-12 mx-auto block' })}
              </div>
              <p class="text-[10.5px] text-zinc-700 font-bold mt-1 font-mono uppercase tracking-widest">${safeAppNum}</p>
              <p class="text-[9.5px] text-zinc-400 mt-0.5">ยื่นบาร์โค้ดนี้ให้เจ้าหน้าที่สแกนเช็กชื่อหน้าห้องสัมภาษณ์</p>
            </div>
          </div>
        `;
      }
    } else {
      const intAnnStr = settings.InterviewAnnounceTime
        ? `${escapeHTML(formatDateTimeTH(settings.InterviewAnnounceTime))} น.`
        : 'รอกำหนดการ';
      steps[3].statusLabel = 'รอประกาศคิวสัมภาษณ์';
      steps[3].desc = `ระบบจะประกาศลำดับคิวและรายละเอียดการสัมภาษณ์ในวันที่ <b class="text-mstPurple">${intAnnStr}</b>`;
    }
  } else if (currentStatus === 'ขาดสอบ') {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[2].state = 'approved';
    steps[2].statusLabel = 'ยืนยันสมัครต่อสำเร็จ';
    steps[3].state = 'rejected';
    steps[3].statusLabel = 'ขาดสอบสัมภาษณ์';
    steps[3].desc = 'คุณไม่ได้เข้ารับการสัมภาษณ์ตามวันและเวลาที่กำหนด';
    currentStepSummary = 'สิ้นสุดกระบวนการ : ขาดสอบสัมภาษณ์';
  } else if (
    ['ผ่านการคัดเลือก', 'ไม่ผ่านการคัดเลือก', 'ประธานนักเรียน', 'ได้รับตำแหน่งแล้ว'].includes(
      currentStatus
    )
  ) {
    steps[1].state = 'approved';
    steps[1].statusLabel = 'ส่งใบสมัครเรียบร้อย';
    steps[2].state = 'approved';
    steps[2].statusLabel = 'ยืนยันสิทธิ์เรียบร้อย';
    steps[3].state = 'approved';
    steps[3].statusLabel = 'สัมภาษณ์/คัดเลือกเสร็จสิ้น';
    steps[3].desc = 'ดำเนินการประเมินผลและคัดเลือกเสร็จสมบูรณ์';

    const isPresident =
      currentStatus === 'ประธานนักเรียน' || currentStatus === 'ได้รับตำแหน่งแล้ว';

    if (
      (currentStatus === 'ผ่านการคัดเลือก' || currentStatus === 'ไม่ผ่านการคัดเลือก') &&
      !isResultAnnounced
    ) {
      const annDateStr = settings.ResultAnnounceTime
        ? `${escapeHTML(formatDateTimeTH(settings.ResultAnnounceTime))} น.`
        : 'เร็วๆ นี้';
      steps[4].state = 'pending';
      steps[4].statusLabel = 'รอประกาศผลอย่างเป็นทางการ';
      steps[4].desc = `ระบบจะประกาศผลการคัดเลือกพร้อมกันในวันที่ <b class="text-blue-600">${annDateStr}</b>`;
      currentStepSummary = 'ขั้นตอนที่ 5/5 : รอประกาศผลการคัดเลือก';
    } else if (isPresident || currentStatus === 'ผ่านการคัดเลือก' || currentStatus === 'ไม่ผ่านการคัดเลือก') {
      const isPassed = isPresident || currentStatus === 'ผ่านการคัดเลือก';
      const finalLabel = isPresident
        ? 'ได้รับตำแหน่งประธานนักเรียน'
        : isPassed
          ? 'ผ่านการคัดเลือก'
          : 'ไม่ผ่านการคัดเลือก';
      const revealStorageKey = `mstsc_adm_opened_${String(appData.appNumber || stdId).trim()}`;
      const alreadyOpened = localStorage.getItem(revealStorageKey) === '1';

      steps[4].state = alreadyOpened ? (isPassed ? 'approved' : 'rejected') : 'pending';
      steps[4].statusLabel = alreadyOpened ? finalLabel : 'ประกาศผลแล้ว · แตะเปิดซอง';
      steps[4].desc = alreadyOpened
        ? (isPassed
            ? 'เปิดดูผลการคัดเลือกเรียบร้อยแล้ว สามารถดำเนินการตามขั้นตอนด้านล่างได้เลย'
            : 'ขอบคุณที่ให้ความสนใจและเข้าร่วมการคัดเลือกคณะกรรมการสภานักเรียน โรงเรียนเมืองสุราษฎร์ธานี')
        : 'ประกาศผลการคัดเลือกอย่างเป็นทางการแล้ว แตะที่ซองจดหมายด้านล่างเพื่อเปิดดูผลของคุณ';
      currentStepSummary = alreadyOpened
        ? `${isPassed ? 'สำเร็จครบทุกขั้นตอน' : 'ประกาศผลแล้ว'} : ${finalLabel}`
        : 'ขั้นตอนที่ 5/5 : แตะเปิดซองประกาศผล';

      steps[4].extraHtml = buildAdmissionEnvelopeHtml({
        uid: 'admLiffResultEnvelope',
        applicantName: stripThaiPrefix(stu.name || appData.name) || 'ผู้สมัคร',
        appNumber: appData.appNumber || '-',
        isPassed,
        isPresident,
        statusLabel: finalLabel,
        alreadyOpened,
        compact: true
      });

      steps[4]._envelopeMeta = {
        uid: 'admLiffResultEnvelope',
        storageKey: revealStorageKey,
        isPassed
      };
    }
  }

  const getStepVisual = (state) => {
    if (state === 'approved') {
      return {
        nodeClass: 'node-approved',
        iconHtml: '<i class="fa-solid fa-check"></i>',
        badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
        titleColor: 'text-gray-900'
      };
    }
    if (state === 'pending') {
      return {
        nodeClass: 'node-pending pulse-active',
        iconHtml: '<i class="fa-regular fa-clock"></i>',
        badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
        titleColor: 'text-blue-700'
      };
    }
    if (state === 'returned') {
      return {
        nodeClass: 'node-returned pulse-active',
        iconHtml: '<i class="fa-solid fa-exclamation"></i>',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
        titleColor: 'text-amber-700'
      };
    }
    if (state === 'rejected') {
      return {
        nodeClass: 'node-rejected',
        iconHtml: '<i class="fa-solid fa-xmark"></i>',
        badgeClass: 'bg-rose-50 text-rose-600 border-rose-200',
        titleColor: 'text-rose-600'
      };
    }
    return {
      nodeClass: 'node-upcoming',
      iconHtml: '<i class="fa-solid fa-ellipsis"></i>',
      badgeClass: 'bg-gray-100 text-gray-500 border-gray-200',
      titleColor: 'text-gray-400'
    };
  };

  const timelineItemsHtml = steps
    .map((step, idx) => {
      const v = getStepVisual(step.state);
      const nextStep = steps[idx + 1];
      const connectorColor =
        step.state === 'approved' && nextStep && nextStep.state !== 'upcoming'
          ? 'bg-emerald-500'
          : 'bg-gray-200';

      return `
        <div class="timeline-item">
          <div class="timeline-connector ${connectorColor}"></div>
          <div class="timeline-node ${v.nodeClass}">${v.iconHtml}</div>
          <div class="flex-1 pt-0.5 min-w-0">
            <div class="flex flex-wrap items-center justify-between gap-1.5 mb-1">
              <h5 class="font-extrabold text-xs sm:text-sm ${v.titleColor}">
                ขั้นตอนที่ ${step.num} : ${escapeHTML(step.title)}
              </h5>
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${v.badgeClass}">
                ${step.statusLabel}
              </span>
            </div>
            <p class="text-xs ${step.state === 'upcoming' ? 'text-gray-400' : 'text-gray-600'} leading-relaxed break-words">
              ${step.desc}
            </p>
            ${step.extraHtml}
          </div>
        </div>
      `;
    })
    .join('');

  contentDiv.innerHTML = `
    <!-- การ์ดสรุปข้อมูลผู้สมัครและเลขที่ใบสมัคร -->
    <div class="bg-white border border-zinc-200 rounded-3xl p-4 space-y-3.5">
      <div class="min-w-0">
        <span class="inline-flex items-center gap-1 text-[10px] font-bold text-[#4C1D95] bg-purple-50 px-2.5 py-0.5 rounded-full border border-purple-200/70">
          <i class="fa-solid fa-user-check"></i> ข้อมูลผู้สมัครสภานักเรียน
        </span>
        <h4 class="text-base font-extrabold text-zinc-950 mt-1.5 truncate">${escapeHTML(stripThaiPrefix(stu.name || appData.name || ''))}</h4>
        <p class="text-zinc-500 text-xs font-medium mt-0.5">
          รหัส: <b class="text-zinc-900">${escapeHTML(stdId || '')}</b> · ห้อง: <b class="text-zinc-900">${escapeHTML(stu.room || '-')}</b>
        </p>
      </div>

      <div class="flex flex-wrap gap-1.5">
        <span class="bg-zinc-950 text-white text-[11px] font-bold px-3 py-1 rounded-full">${escapeHTML(appData.role || '')}</span>
        <span class="bg-zinc-50 text-zinc-800 border border-zinc-200 text-[11px] font-semibold px-3 py-1 rounded-full">พรรค/สังกัด: ${escapeHTML(appData.party || '')}</span>
      </div>

      <div class="app-number-box text-center">
        <div class="text-[10px] text-zinc-400 font-bold uppercase tracking-[0.14em]">เลขที่ใบสมัคร</div>
        <div class="app-number-text mt-0.5">${safeAppNum}</div>
      </div>
    </div>

    <!-- ไทม์ไลน์ 5 ขั้นตอน -->
    <div class="bg-white rounded-3xl border border-zinc-200 overflow-hidden mt-3.5">
      <div class="bg-white border-b border-zinc-100 px-4 py-3.5 flex flex-col gap-2.5">
        <div class="flex items-center gap-2.5">
          <div class="w-8 h-8 rounded-xl bg-zinc-950 text-white flex items-center justify-center text-xs shrink-0">
            <i class="fa-solid fa-list-check"></i>
          </div>
          <div class="min-w-0">
            <h4 class="font-extrabold text-xs sm:text-sm text-zinc-950 leading-tight">สถานะการดำเนินการ 5 ขั้นตอน</h4>
            <p class="text-[10.5px] text-zinc-500">ติดตามความคืบหน้าการสมัครของคุณ</p>
          </div>
        </div>
        <span class="bg-purple-50 text-[#4C1D95] border border-purple-200 text-[11px] font-bold px-3 py-1 rounded-full self-start">
          ${currentStepSummary}
        </span>
      </div>

      <div class="p-4">${timelineItemsHtml}</div>

      <div class="bg-zinc-50/80 border-t border-zinc-100 px-4 py-3.5">
        <div class="grid grid-cols-2 gap-2 text-[11px] font-semibold text-zinc-600">
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full bg-emerald-600 inline-block shrink-0"></span>
            <span>อนุมัติ / สำเร็จ</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full border-2 border-blue-600 bg-blue-50 inline-block shrink-0"></span>
            <span>รอดำเนินการ</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full border-2 border-amber-500 bg-amber-50 inline-block shrink-0"></span>
            <span>ตีกลับ / แก้ไข</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="w-3 h-3 rounded-full border-2 border-red-500 bg-red-50 inline-block shrink-0"></span>
            <span>ปฏิเสธ / สละสิทธิ์</span>
          </div>
          <div class="flex items-center gap-2 col-span-2">
            <span class="w-3 h-3 rounded-full border-2 border-zinc-300 bg-zinc-50 inline-block shrink-0"></span>
            <span>ยังไม่ดำเนินการ</span>
          </div>
        </div>
      </div>
    </div>

    ${
      settings.OpenChatEnabled && settings.OpenChatUrl
        ? `
    <div class="mt-3.5 bg-white border border-zinc-200 rounded-3xl p-4 space-y-3">
      <div class="flex items-center gap-3 text-left">
        <div class="w-10 h-10 rounded-2xl bg-[#06C755] text-white flex items-center justify-center text-lg shrink-0">
          <i class="fa-brands fa-line"></i>
        </div>
        <div class="min-w-0">
          <p class="text-[10px] font-extrabold text-emerald-700 uppercase tracking-wider">LINE OPENCHAT</p>
          <p class="text-xs font-extrabold text-zinc-950 leading-snug">${escapeHTML(settings.OpenChatName || 'กลุ่มประสานงานผู้สมัครสภานักเรียน')}</p>
          <p class="text-[11px] text-zinc-500">กดเข้าร่วมกลุ่มเพื่อรับข่าวสารและนัดหมายจากสภานักเรียน</p>
        </div>
      </div>
      <a href="${escapeHTML(settings.OpenChatUrl)}" target="_blank" rel="noopener noreferrer"
        class="w-full bg-[#06C755] hover:bg-[#05b34c] text-white font-bold text-xs py-2.5 px-4 rounded-full transition flex items-center justify-center gap-1.5">
        <i class="fa-solid fa-arrow-up-right-from-square"></i> เข้าร่วมกลุ่ม
      </a>
    </div>`
        : ''
    }

    <div class="mt-3.5 bg-zinc-50/80 border border-zinc-200 rounded-3xl p-4 flex flex-col items-center justify-center gap-2 text-center select-none">
      <div class="w-9 h-9 rounded-xl bg-white border border-zinc-200 text-[#4C1D95] flex items-center justify-center shrink-0">
        <i class="fa-solid fa-envelope-open-text text-sm"></i>
      </div>
      <div class="flex flex-col items-center gap-1">
        <p class="text-xs font-medium text-zinc-500 leading-relaxed">
          สถานะใบสมัครจะอัปเดตผ่านอีเมล
        </p>
        <span class="inline-block font-bold text-xs text-zinc-950 bg-white px-3 py-0.5 rounded-full border border-zinc-200 tracking-wide select-all">
          ${escapeHTML(
            appData.email ||
            getAppState().currentUser?.email ||
            `${String((Number(settings.CurrentAcademicYear || 2569) + 2)).slice(-2)}${String(stdId).trim().slice(-5)}@mst.ac.th`
          )}
        </span>
      </div>
    </div>
  `;

  if (steps[4]._envelopeMeta) {
    bindAdmissionEnvelopeReveal({
      containerEl: contentDiv,
      ...steps[4]._envelopeMeta,
      onRevealed: () => {
        renderStatusView(stdId, appData, settings);
      }
    });
  }

  document
    .getElementById('adm_btnRefreshStatus')
    ?.addEventListener('click', () => loadNativeAdmissionData());
}

function confirmStudentAction(sheetName, rowIndex, actionStr, btn) {
  const msg =
    actionStr === 'ยืนยันสมัครต่อ'
      ? 'เมื่อกดยืนยันแล้ว คุณจะต้องเข้ารับการสัมภาษณ์ตามวันและเวลาที่กำหนด'
      : 'หากกดสละสิทธิ์แล้ว จะไม่สามารถกลับมาแก้ไขหรือขอรับสิทธิ์คืนได้อีก';
  window.Swal?.fire({
    title: `ยืนยันการ "${actionStr}" ?`,
    text: msg,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: actionStr === 'ยืนยันสมัครต่อ' ? '#16a34a' : '#dc2626',
    confirmButtonText: actionStr,
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'swal-glass' }
  }).then((result) => {
    if (result.isConfirmed) {
      studentUpdateStatusAPI(sheetName, rowIndex, actionStr, btn);
    }
  });
}

async function studentUpdateStatusAPI(sheetName, rowIndex, newStatus, btn) {
  if (btn) setBtnLoading(btn, 'กำลังดำเนินการ...');
  try {
    const res = await admissionApiCall({
      action: 'updateStatus',
      sheet: sheetName,
      rowIndex: Number(rowIndex),
      status: newStatus
    });
    if (btn) resetBtnLoading(btn);
    if (res && res.status === 'success') {
      if (btn) {
        await window.Swal?.fire({
          icon: 'success',
          title: 'ดำเนินการสำเร็จ',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        await loadNativeAdmissionData();
      }
    } else if (btn) {
      window.Swal?.fire({
        icon: 'error',
        title: 'ปฏิเสธการดำเนินการ',
        text: res?.message || 'ไม่สามารถอัปเดตสถานะได้',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  } catch {
    if (btn) resetBtnLoading(btn);
  }
}

// =========================================================================
// 3. ลอจิกแบบฟอร์มใบสมัคร 3 ขั้นตอน (Application Form Logic)
// =========================================================================
function toggleFormMode() {
  const role = document.getElementById('adm_roleSelect')?.value;
  const stepperNav = document.getElementById('adm_stepperNav');
  const fullFormSection = document.getElementById('adm_fullFormSection');
  if (stepperNav) stepperNav.classList.remove('hidden');
  if (fullFormSection) fullFormSection.classList.remove('hidden');

  const partyInputText = document.getElementById('adm_partyNameText');
  const partySelectContainer = document.getElementById('adm_committeePartyContainer');
  const partyHelpText = document.getElementById('adm_partyHelpText');
  const presOnlyInfo = document.getElementById('adm_presidentOnlyInfo');
  const membersSection = document.getElementById('adm_partyMembersSection');
  const qualSection = document.getElementById('adm_qualificationSection');
  const qualList = document.getElementById('adm_qualList');

  if (role === 'ประธานนักเรียน') {
    partyInputText?.classList.remove('hidden');
    partySelectContainer?.classList.add('hidden');
    partySelectContainer?.classList.remove('flex');
    partyHelpText?.classList.add('hidden');
    presOnlyInfo?.classList.remove('hidden');
    membersSection?.classList.remove('hidden');
    if (memberCounter === 1) addMemberRow();

    if (qualList) {
      qualList.innerHTML = `
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(1) กำลังศึกษาอยู่ในระดับชั้นมัธยมศึกษาปีที่ 4</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(2) มีผลการเรียนเฉลี่ยสะสม (GPAX) ม.4 เทอม 1 <b class="text-gray-800">ไม่ต่ำกว่า 3.00</b></span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(3) มีความประพฤติเรียบร้อย ไม่เคยทำผิดระเบียบวินัยร้ายแรง</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(4) <b class="text-rose-600">ไม่มีผลการเรียน 0, ร, มส หรือ มผ</b> ในภาคเรียนที่ผ่านมา</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(5) มีความเป็นผู้นำ มีจิตอาสา และเสียสละเพื่อส่วนรวม</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(6) ได้รับความเห็นชอบจากผู้ปกครองและครูที่ปรึกษา</span></li>
      `;
    }
  } else {
    const lockedPartyCard = document.getElementById('adm_lockedPartyCard');
    partyInputText?.classList.add('hidden');
    if (lockedPartyName) {
      partySelectContainer?.classList.add('hidden');
      partySelectContainer?.classList.remove('flex');
      partyHelpText?.classList.add('hidden');
      lockedPartyCard?.classList.remove('hidden');
    } else {
      partySelectContainer?.classList.remove('hidden');
      partySelectContainer?.classList.add('flex');
      partyHelpText?.classList.remove('hidden');
      lockedPartyCard?.classList.add('hidden');
    }
    presOnlyInfo?.classList.add('hidden');
    membersSection?.classList.add('hidden');

    if (qualList) {
      qualList.innerHTML = `
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(1) กำลังศึกษาอยู่ในระดับชั้นมัธยมศึกษาปีที่ 4</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(2) มีผลการเรียนเฉลี่ยสะสม (GPAX) ม.4 เทอม 1 <b class="text-gray-800">ไม่ต่ำกว่า 2.50</b></span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(3) มีความประพฤติเรียบร้อย (ทั้งผู้สมัครสังกัดพรรคและผู้สมัครอิสระ)</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(4) <b class="text-rose-600">ไม่มีผลการเรียน 0, ร, มส หรือ มผ</b> ในภาคเรียนที่ผ่านมา</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(5) มีจิตอาสาและพร้อมปฏิบัติงานเพื่อโรงเรียนอย่างเต็มความสามารถ</span></li>
        <li class="flex items-start">${SVG_ICONS_HTML.check} <span>(6) ได้รับความเห็นชอบจากผู้ปกครองและครูที่ปรึกษา</span></li>
      `;
    }
  }

  qualSection?.classList.remove('hidden');
}

function toggleIndependent() {
  const isIndep = document.getElementById('adm_isIndependent')?.checked;
  const partySelect = document.getElementById('adm_partyNameSelect');
  if (!partySelect) return;
  partySelect.disabled = Boolean(isIndep);
  partySelect.classList.toggle('opacity-50', Boolean(isIndep));
}

function updateProgress(step) {
  for (let i = 1; i <= 3; i++) {
    const circle = document.getElementById(`adm_stepCircle${i}`);
    const label = document.getElementById(`adm_stepLabel${i}`);
    if (!circle || !label) continue;

    if (i < step) {
      circle.className =
        'w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-xs ring-4 ring-emerald-50 transition-all';
      circle.innerHTML = '<i class="fa-solid fa-check"></i>';
      label.className = 'text-[10.5px] font-extrabold text-emerald-700 mt-1.5';
    } else if (i === step) {
      circle.className =
        'w-8 h-8 rounded-full bg-zinc-950 text-white flex items-center justify-center font-bold text-xs ring-4 ring-zinc-100 transition-all';
      safeSetText(circle, String(i));
      label.className = 'text-[10.5px] font-extrabold text-zinc-950 mt-1.5';
    } else {
      circle.className =
        'w-8 h-8 rounded-full bg-zinc-100 text-zinc-400 border border-zinc-200 flex items-center justify-center font-bold text-xs ring-4 ring-white transition-all';
      safeSetText(circle, String(i));
      label.className = 'text-[10.5px] font-semibold text-zinc-400 mt-1.5';
    }
  }
  const progressBar = document.getElementById('adm_progressBar');
  if (progressBar) {
    progressBar.style.width = step === 1 ? '0%' : step === 2 ? '50%' : '100%';
  }
}

function nextStep(step) {
  triggerHaptic('light');
  const role = document.getElementById('adm_roleSelect')?.value;

  if (step === 1) {
    if (!role) {
      window.Swal?.fire('แจ้งเตือน', 'กรุณาเลือกตำแหน่งที่ต้องการสมัคร', 'warning');
      return;
    }
    const photoFile = document.getElementById('adm_applicantPhoto')?.files?.[0];
    if (!photoFile && !usingOfficialPhoto) {
      window.Swal?.fire('แจ้งเตือน', 'กรุณาอัปโหลดรูปถ่ายผู้สมัคร', 'warning');
      return;
    }
    if (photoFile) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(photoFile.type)) {
        window.Swal?.fire('ชนิดไฟล์ไม่รองรับ', 'รองรับเฉพาะไฟล์รูปภาพ JPG, PNG หรือ WEBP เท่านั้น', 'warning');
        return;
      }
      if (photoFile.size > 10 * 1024 * 1024) {
        window.Swal?.fire('แจ้งเตือน', 'ขนาดไฟล์รูปภาพต้องไม่เกิน 10 MB', 'warning');
        return;
      }
    }
  }

  if (step === 2) {
    if (role === 'ประธานนักเรียน') {
      if (!document.getElementById('adm_partyNameText')?.value.trim()) {
        window.Swal?.fire('แจ้งเตือน', 'กรุณาระบุชื่อพรรค', 'warning');
        return;
      }
      if (!document.getElementById('adm_partySlogan')?.value.trim()) {
        window.Swal?.fire('แจ้งเตือน', 'กรุณาระบุสโลแกนพรรค', 'warning');
        return;
      }
      if (!document.getElementById('adm_partyPolicies')?.value.trim()) {
        window.Swal?.fire('แจ้งเตือน', 'กรุณาระบุนโยบายพรรค', 'warning');
        return;
      }
    } else if (!lockedPartyName) {
      const isIndep = document.getElementById('adm_isIndependent')?.checked;
      if (!isIndep && !document.getElementById('adm_partyNameSelect')?.value) {
        window.Swal?.fire('แจ้งเตือน', 'กรุณาเลือกพรรคที่สังกัด หรือเลือกผู้สมัครอิสระ', 'warning');
        return;
      }
    }
  }

  document.getElementById(`adm_step${step}`)?.classList.add('hidden');
  document.getElementById(`adm_step${step + 1}`)?.classList.remove('hidden');
  updateProgress(step + 1);
  document.getElementById('mainScrollContainer')?.scrollTo({ top: 0, behavior: 'smooth' });
}

function prevStep(step) {
  triggerHaptic('light');
  document.getElementById(`adm_step${step}`)?.classList.add('hidden');
  document.getElementById(`adm_step${step - 1}`)?.classList.remove('hidden');
  updateProgress(step - 1);
  document.getElementById('mainScrollContainer')?.scrollTo({ top: 0, behavior: 'smooth' });
}

function applyOfficialPhotoPreview() {
  if (!officialIdPhotoUrl) return;
  const previewWrapper = document.getElementById('adm_photoPreviewWrapper');
  const previewImg = document.getElementById('adm_photoPreviewImg');
  const uploadIcon = document.getElementById('adm_uploadIconBox');
  const fileNameDisplay = document.getElementById('adm_fileNameDisplay');
  const photoInput = document.getElementById('adm_applicantPhoto');

  usingOfficialPhoto = true;
  if (photoInput) {
    photoInput.value = '';
    photoInput.removeAttribute('required');
  }
  if (previewImg) previewImg.src = officialIdPhotoUrl;
  previewWrapper?.classList.remove('hidden');
  uploadIcon?.classList.add('hidden');
  if (fileNameDisplay) {
    fileNameDisplay.innerHTML =
      '<i class="fa-solid fa-id-card mr-1"></i> ดึงรูปจากบัตรประจำตัวดิจิทัลแล้ว (กดเลือกไฟล์ด้านบนได้หากต้องการเปลี่ยนรูป)';
    fileNameDisplay.classList.remove('hidden');
  }
}

function previewApplicantPhoto(input) {
  const file = input?.files?.[0];
  const previewWrapper = document.getElementById('adm_photoPreviewWrapper');
  const previewImg = document.getElementById('adm_photoPreviewImg');
  const uploadIcon = document.getElementById('adm_uploadIconBox');
  const fileNameDisplay = document.getElementById('adm_fileNameDisplay');

  const restoreOrClear = () => {
    if (officialIdPhotoUrl) {
      applyOfficialPhotoPreview();
      return;
    }
    usingOfficialPhoto = false;
    previewWrapper?.classList.add('hidden');
    uploadIcon?.classList.remove('hidden');
    fileNameDisplay?.classList.add('hidden');
  };

  if (!file) {
    restoreOrClear();
    return;
  }

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    window.Swal?.fire('ชนิดไฟล์ไม่รองรับ', 'รองรับเฉพาะไฟล์รูปภาพ JPG, PNG หรือ WEBP เท่านั้น', 'warning');
    input.value = '';
    restoreOrClear();
    return;
  }

  if (file.size > 10 * 1024 * 1024) {
    window.Swal?.fire('ขนาดไฟล์เกินกำหนด', 'กรุณาอัปโหลดรูปภาพขนาดไม่เกิน 10 MB', 'warning');
    input.value = '';
    restoreOrClear();
    return;
  }

  usingOfficialPhoto = false;
  const reader = new FileReader();
  reader.onload = (e) => {
    if (previewImg) previewImg.src = String(e.target?.result || '');
    previewWrapper?.classList.remove('hidden');
    uploadIcon?.classList.add('hidden');
    if (fileNameDisplay) {
      fileNameDisplay.innerHTML = `<i class="fa-solid fa-check-circle mr-1"></i> แนบไฟล์สำเร็จ: ${escapeHTML(file.name)}`;
      fileNameDisplay.classList.remove('hidden');
    }
  };
  reader.readAsDataURL(file);
}

function addMemberRow() {
  if (memberCounter >= 30) return;
  memberCounter++;
  const container = document.getElementById('adm_membersContainer');
  if (!container) return;

  const row = createSafeElement('div', {
    classes: [
      'bg-slate-50',
      'p-2.5',
      'rounded-xl',
      'border',
      'border-gray-200',
      'space-y-1.5',
      'adm-member-row'
    ]
  });

  const topLine = createSafeElement('div', {
    classes: ['flex', 'items-center', 'gap-2']
  });

  const numCol = createSafeElement('span', {
    classes: ['font-black', 'text-mstPurple', 'text-xs', 'w-6', 'adm-member-index'],
    text: `${memberCounter}.`
  });

  const idInput = createSafeElement('input', {
    classes: [
      'glass-input',
      'text-center',
      'text-xs',
      'py-1.5',
      'px-2.5',
      'bg-white',
      'flex-1',
      'adm-input-member-id'
    ],
    attributes: {
      type: 'tel',
      inputmode: 'numeric',
      maxlength: '5',
      placeholder: 'รหัสนักเรียน 5 หลัก'
    }
  });

  const delBtn = createSafeElement('button', {
    classes: [
      'adm-btn-remove-member',
      'text-rose-500',
      'bg-rose-50',
      'w-8',
      'h-8',
      'rounded-lg',
      'flex',
      'items-center',
      'justify-center',
      'shrink-0',
      'cursor-pointer'
    ],
    attributes: { type: 'button' }
  });
  delBtn.appendChild(createSafeElement('i', { classes: ['fa-solid', 'fa-trash-can', 'text-xs'] }));

  topLine.append(numCol, idInput, delBtn);

  const bottomLine = createSafeElement('div', {
    classes: ['grid', 'grid-cols-3', 'gap-1.5']
  });

  const nameInput = createSafeElement('input', {
    classes: [
      'col-span-2',
      'glass-input',
      'bg-gray-100',
      'text-xs',
      'py-1.5',
      'px-2.5',
      'adm-memberName',
      'text-gray-600'
    ],
    attributes: {
      type: 'text',
      placeholder: 'ชื่อ-นามสกุล (ขึ้นอัตโนมัติ)',
      readonly: 'readonly'
    }
  });

  const roomInput = createSafeElement('input', {
    classes: [
      'glass-input',
      'bg-gray-100',
      'text-center',
      'text-xs',
      'py-1.5',
      'px-2',
      'adm-memberRoom',
      'text-gray-600'
    ],
    attributes: { type: 'text', placeholder: 'ห้อง', readonly: 'readonly' }
  });

  bottomLine.append(nameInput, roomInput);
  row.append(topLine, bottomLine);
  container.appendChild(row);

  if (memberCounter >= 30) {
    document.getElementById('adm_addMemberBtn')?.classList.add('hidden');
  }
}

function reindexMemberRows() {
  const rows = document.querySelectorAll('#adm_membersContainer .adm-member-row');
  memberCounter = 1 + rows.length;
  rows.forEach((row, idx) => {
    const idxEl = row.querySelector('.adm-member-index');
    if (idxEl) safeSetText(idxEl, `${idx + 2}.`);
  });
  if (memberCounter < 30) {
    document.getElementById('adm_addMemberBtn')?.classList.remove('hidden');
  }
}

async function fetchStudentInfo(input) {
  const id = input.value.replace(/\D/g, '').trim();
  input.value = id;
  const row = input.closest('.adm-member-row');
  if (!row) return;

  const nameInput = row.querySelector('.adm-memberName');
  const roomInput = row.querySelector('.adm-memberRoom');
  const leaderId = document.getElementById('adm_studentId')?.value.trim() || '';
  const allMemberInputs = Array.from(
    document.querySelectorAll('.adm-member-row .adm-input-member-id')
  );
  const isDuplicate =
    allMemberInputs.some((el) => el !== input && el.value.trim() === id) ||
    id === leaderId;

  if (id.length !== 5 || isDuplicate) {
    if (nameInput) {
      nameInput.value = isDuplicate && id.length === 5 ? 'รหัสนักเรียนซ้ำในรายชื่อพรรค' : '';
    }
    if (roomInput) roomInput.value = '';
    input.classList.remove('border-emerald-500', 'border-success', 'bg-emerald-50');
    return;
  }

  if (onlineStudentDB[id]) {
    if (nameInput) {
      nameInput.dataset.fullName = onlineStudentDB[id].name || '';
      nameInput.value = stripThaiPrefix(onlineStudentDB[id].name || '');
    }
    if (roomInput) roomInput.value = onlineStudentDB[id].room || '';
    input.classList.add('border-emerald-500', 'border-success', 'bg-emerald-50');
    return;
  }

  if (nameInput) {
    nameInput.dataset.fullName = '';
    nameInput.value = 'กำลังตรวจสอบ...';
  }
  try {
    const res = await admissionApiCall({
      action: 'lookupM4Member',
      callerStdId: leaderId,
      memberStdId: id
    });
    if (res && res.status === 'success' && res.student) {
      onlineStudentDB[id] = res.student;
      if (nameInput) {
        nameInput.dataset.fullName = res.student.name || '';
        nameInput.value = stripThaiPrefix(res.student.name || '');
      }
      if (roomInput) roomInput.value = res.student.room || '';
      input.classList.add('border-emerald-500', 'border-success', 'bg-emerald-50');
    } else {
      if (nameInput) nameInput.value = res?.message || 'ไม่พบรหัสนี้ในระดับชั้น ม.4';
      if (roomInput) roomInput.value = '';
      input.classList.remove('border-emerald-500', 'border-success', 'bg-emerald-50');
    }
  } catch {
    if (nameInput) nameInput.value = '';
    if (roomInput) roomInput.value = '';
    input.classList.remove('border-emerald-500', 'border-success', 'bg-emerald-50');
  }
}

function getBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const rawDataUrl = String(event.target?.result || '');
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1200;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => reject(new Error('ไฟล์ที่เลือกไม่ใช่รูปภาพที่ถูกต้อง'));
      img.src = rawDataUrl;
    };
    reader.onerror = (error) => reject(error);
  });
}

async function verifyIfApplicationSaved(stdIdVal) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (attempt > 1) {
        await new Promise((r) => setTimeout(r, 2500));
      }
      const checkRes = await admissionApiCall({ action: 'getStudentInit' });
      const appliedMatch = checkRes?.applied
        ? findStudentRobust(stdIdVal, checkRes.applied)
        : null;
      if (appliedMatch && appliedMatch.data) {
        return appliedMatch.data;
      }
    } catch {
      // Ignore retry error
    }
  }
  return null;
}

function showSuccessReceiptModal(stdNameVal, role, finalPartyName, appNumber) {
  const now = new Date();
  const shortDate = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
  const timeStr = `${now.toLocaleDateString('th-TH')} ${now.toLocaleTimeString('th-TH')} น.`;

  openThermalReceiptModal({
    lockBackdrop: true,
    brandTitle: 'MSTSC ADMISSION',
    brandSubtitle: 'APPLICATION RECEIPT',
    clientLabel: 'ผู้สมัคร',
    clientValue: stripThaiPrefix(stdNameVal) || '-',
    clientRight: 'ONLINE',
    heroValue: appNumber || '-',
    heroMeta: `${timeStr} · SUBMITTED`,
    metaRows: [
      { label: 'ตำแหน่งที่สมัคร', value: role || '-' },
      { label: 'พรรค / สังกัด', value: finalPartyName || '-' },
      { label: 'ขั้นตอนถัดไป', value: 'ติดต่อรับใบสมัครฉบับจริงที่ห้องสภาฯ' }
    ],
    footerNote: 'PLEASE KEEP THIS RECEIPT',
    refCode: appNumber || '-',
    stampText: 'RECEIVED',
    stampSub: shortDate,
    stampTone: 'purple',
    statusTitlePrinting: 'กำลังพิมพ์ใบรับรองการสมัคร...',
    statusSubPrinting: 'บันทึกข้อมูลเข้าสู่ระบบรับสมัครเรียบร้อยแล้ว',
    statusTitleDone: 'ยื่นใบสมัครสำเร็จ!',
    statusSubDone: 'กรุณาบันทึกหน้าจอนี้ไว้เป็นหลักฐาน',
    primaryAction: {
      label: 'ไปยังหน้าติดตามขั้นตอนการสมัคร',
      icon: 'fa-solid fa-arrow-right',
      onClick: () => loadNativeAdmissionData()
    },
    onClose: () => loadNativeAdmissionData()
  });
}

async function handleApplicationSubmit(e) {
  e.preventDefault();
  const photoFile = document.getElementById('adm_applicantPhoto')?.files?.[0];
  const role = document.getElementById('adm_roleSelect')?.value || '';

  if (
    role === 'ประธานนักเรียน' &&
    document.querySelectorAll('.adm-member-row .adm-input-member-id:not(.border-success)')
      .length > 0
  ) {
    window.Swal?.fire(
      'ข้อมูลสมาชิกไม่ถูกต้อง',
      'กรุณาตรวจสอบรหัสนักเรียนของสมาชิกพรรคให้ถูกต้องครบทุกช่อง (หรือลบแถวที่ว่างออก)',
      'error'
    );
    return;
  }

  const submitBtn = document.getElementById('adm_submitAppBtn');
  setBtnLoading(submitBtn, 'กำลังส่ง...');

  let photoBase64Data = '';
  if (photoFile) {
    try {
      photoBase64Data = await getBase64(photoFile);
    } catch (err) {
      resetBtnLoading(submitBtn);
      window.Swal?.fire('ไฟล์รูปภาพไม่ถูกต้อง', err?.message || 'กรุณาเลือกรูปถ่าย JPG หรือ PNG ใหม่อีกครั้ง', 'error');
      return;
    }
  }

  const membersList = [];
  let finalPartyName = '';

  if (lockedPartyName) {
    finalPartyName = lockedPartyName;
  } else if (role === 'ประธานนักเรียน') {
    finalPartyName = document.getElementById('adm_partyNameText')?.value.trim() || '';
    document.querySelectorAll('.adm-member-row').forEach((row) => {
      const nameEl = row.querySelector('.adm-memberName');
      const name = nameEl?.dataset.fullName || nameEl?.value || '';
      const room = row.querySelector('.adm-memberRoom')?.value || '';
      if (name) membersList.push({ name, room });
    });
  } else if (document.getElementById('adm_isIndependent')?.checked) {
    finalPartyName = 'ผู้สมัครอิสระ';
  } else {
    finalPartyName = document.getElementById('adm_partyNameSelect')?.value || '';
  }

  const stdIdVal = document.getElementById('adm_studentId')?.value || '';
  const stdNameVal = document.getElementById('adm_studentName')?.value || '';
  const payload = {
    action: 'apply',
    studentId: stdIdVal,
    name: stdNameVal,
    room: String(document.getElementById('adm_studentRoom')?.value || '').replace('ห้อง ', ''),
    position: role,
    party: finalPartyName,
    slogan: document.getElementById('adm_partySlogan')?.value || '',
    policies: document.getElementById('adm_partyPolicies')?.value || '',
    photoBase64: photoBase64Data,
    useOfficialPhoto: Boolean(!photoFile && usingOfficialPhoto && officialIdPhotoUrl),
    members: membersList
  };

  try {
    const resData = await admissionApiCall(payload);
    if (resData?.status === 'success') {
      resetBtnLoading(submitBtn);
      showSuccessReceiptModal(stdNameVal, role, finalPartyName, resData.appNumber);
      return;
    }

    const savedApp = await verifyIfApplicationSaved(stdIdVal);
    if (savedApp) {
      resetBtnLoading(submitBtn);
      showSuccessReceiptModal(stdNameVal, role, finalPartyName, savedApp.appNumber);
      return;
    }

    window.Swal?.fire(
      'เกิดข้อผิดพลาด',
      resData?.message || 'ไม่สามารถส่งใบสมัครได้',
      'error'
    );
    resetBtnLoading(submitBtn);
  } catch {
    const savedApp = await verifyIfApplicationSaved(stdIdVal);
    if (savedApp) {
      resetBtnLoading(submitBtn);
      showSuccessReceiptModal(stdNameVal, role, finalPartyName, savedApp.appNumber);
      return;
    }

    window.Swal?.fire(
      'เกิดข้อผิดพลาด',
      'ไม่สามารถส่งข้อมูลได้ กรุณาลองใหม่อีกครั้ง',
      'error'
    );
    resetBtnLoading(submitBtn);
  }
}

// =========================================================================
// 4. MOUNT NATIVE ADMISSION VIEW
// =========================================================================
export function mountNativeAdmission() {
  let root = document.getElementById('view-admission');
  if (!root) {
    const scrollBox = document.getElementById('mainScrollContainer');
    if (!scrollBox) return;
    root = document.createElement('section');
    root.id = 'view-admission';
    root.className = 'hidden px-4 pt-2 pb-4 space-y-3.5 page-view-enter';
    scrollBox.appendChild(root);
  }

  root.innerHTML = `
    <!-- 0. Loading Screen -->
    <div id="adm_loadingScreen" class="hidden flex-col items-center justify-center py-12">
      <div class="mst-loader-mini !p-0 mb-2">${window.MstscLoader?.svgMarkup || '<div class="loader loader-lg mx-auto"></div>'}</div>
      <p class="text-xs font-bold text-zinc-600">กำลังโหลดข้อมูลระบบรับสมัครสภานักเรียน...</p>
    </div>

    <!-- 1. การ์ดแจ้งให้ผูกบัญชี MSTSC Connect ก่อนใช้งาน -->
    <div id="adm_gateScreen" class="hidden flex-col items-center justify-center py-2">
      <div class="bg-white rounded-3xl p-5 text-center w-full border border-zinc-200 space-y-4">
        <div class="space-y-1">
          <img src="/logo.webp" class="w-14 h-14 mx-auto mb-2 object-contain" alt="MSTSC">
          <p class="text-[10px] font-bold uppercase tracking-[0.14em] text-[#4C1D95]">MSTSC OFFICIAL</p>
          <h2 class="text-xl font-extrabold text-zinc-950">SC ADMISSION</h2>
          <p class="text-xs font-medium text-zinc-500">ระบบรับสมัครคณะกรรมการสภานักเรียน</p>
        </div>

        <!-- 5 ขั้นตอนการสมัคร -->
        <div class="bg-zinc-50 border border-zinc-200/80 rounded-2xl p-3.5 text-left">
          <p class="text-[10.5px] font-extrabold text-[#4C1D95] uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
            <i class="fa-solid fa-route"></i> 5 ขั้นตอนการสมัครสภานักเรียน
          </p>
          <div class="grid grid-cols-5 gap-1 text-center">
            <div class="flex flex-col items-center"><div class="w-7 h-7 rounded-full bg-zinc-950 text-white font-bold text-[11px] flex items-center justify-center mb-1">1</div><span class="text-[9.5px] font-semibold text-zinc-600 leading-tight">ยื่นสมัคร<br>ออนไลน์</span></div>
            <div class="flex flex-col items-center"><div class="w-7 h-7 rounded-full bg-zinc-950 text-white font-bold text-[11px] flex items-center justify-center mb-1">2</div><span class="text-[9.5px] font-semibold text-zinc-600 leading-tight">ส่งเอกสาร<br>ฉบับจริง</span></div>
            <div class="flex flex-col items-center"><div class="w-7 h-7 rounded-full bg-zinc-950 text-white font-bold text-[11px] flex items-center justify-center mb-1">3</div><span class="text-[9.5px] font-semibold text-zinc-600 leading-tight">ยืนยันสิทธิ์<br>สมัครต่อ</span></div>
            <div class="flex flex-col items-center"><div class="w-7 h-7 rounded-full bg-zinc-950 text-white font-bold text-[11px] flex items-center justify-center mb-1">4</div><span class="text-[9.5px] font-semibold text-zinc-600 leading-tight">เข้ารับการ<br>สัมภาษณ์</span></div>
            <div class="flex flex-col items-center"><div class="w-7 h-7 rounded-full bg-zinc-950 text-white font-bold text-[11px] flex items-center justify-center mb-1">5</div><span class="text-[9.5px] font-semibold text-zinc-600 leading-tight">ประกาศผล/<br>รายงานตัว</span></div>
          </div>
        </div>

        <div class="bg-zinc-50/80 border border-zinc-200 rounded-2xl p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-center gap-1.5">
            <span class="bg-white text-[#4C1D95] border border-purple-200 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full">นักเรียน ม.4</span>
          </div>
          <p class="text-xs text-zinc-600 font-medium leading-relaxed">
            เชื่อมต่อข้อมูลกับระบบกลาง <b class="text-zinc-900">MSTSC Connect</b> ยืนยันตัวตนด้วยอีเมล <b class="text-zinc-900">@mst.ac.th</b> เพียงครั้งเดียวเพื่อยื่นใบสมัครและติดตามสถานะการคัดเลือก
          </p>
          <button type="button" id="adm_btnGoConnect" class="w-full bg-zinc-950 hover:bg-[#4C1D95] text-white py-3 px-4 rounded-full font-bold flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-id-card text-amber-300"></i> ยืนยันตัวตนด้วย MSTSC Connect
          </button>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <button type="button" data-adm-guide="prep" class="py-2.5 px-3 rounded-full bg-white text-zinc-700 font-semibold text-[11px] border border-zinc-200 hover:border-zinc-950 flex items-center justify-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-clipboard-list text-[#4C1D95]"></i> สิ่งที่ต้องเตรียม
          </button>
          <button type="button" data-adm-guide="steps" class="py-2.5 px-3 rounded-full bg-white text-zinc-700 font-semibold text-[11px] border border-zinc-200 hover:border-zinc-950 flex items-center justify-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-book-open-reader text-[#4C1D95]"></i> คู่มือการสมัคร
          </button>
        </div>
      </div>
    </div>

    <!-- 2. หน้าแจ้งปิดรับสมัคร -->
    <div id="adm_closedScreen" class="hidden flex-col items-center justify-center py-3">
      <div class="bg-white p-6 rounded-3xl border border-zinc-200 text-center w-full space-y-4">
        <div class="w-14 h-14 bg-red-50 text-red-600 rounded-2xl border border-red-100 flex items-center justify-center text-2xl mx-auto">
          <i class="fa-solid fa-lock"></i>
        </div>
        <div>
          <h3 class="text-lg font-extrabold text-zinc-950">ระบบปิดรับสมัคร</h3>
          <div class="bg-zinc-50 p-3.5 rounded-2xl border border-zinc-200/80 mt-2">
            <p class="text-zinc-600 text-xs font-medium leading-relaxed" id="adm_closedMessageText">
              ขณะนี้ไม่อยู่ในช่วงเวลาทำการรับสมัคร
            </p>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2 pt-1">
          <button type="button" data-adm-guide="prep" class="py-2.5 px-3 rounded-full bg-white text-zinc-700 font-semibold text-[11px] border border-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-clipboard-list text-[#4C1D95]"></i> สิ่งที่ต้องเตรียม
          </button>
          <button type="button" data-adm-guide="steps" class="py-2.5 px-3 rounded-full bg-white text-zinc-700 font-semibold text-[11px] border border-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-book-open-reader text-[#4C1D95]"></i> คู่มือการสมัคร
          </button>
        </div>
      </div>
    </div>

    <!-- 3. หน้าแจ้งกรณีไม่ได้อยู่ชั้น ม.4 -->
    <div id="adm_notEligibleScreen" class="hidden flex-col items-center justify-center py-3">
      <div class="bg-white p-6 rounded-3xl border border-zinc-200 text-center w-full space-y-4">
        <div class="w-14 h-14 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center text-2xl mx-auto border border-amber-200">
          <i class="fa-solid fa-user-graduate"></i>
        </div>
        <div>
          <h3 class="text-base font-extrabold text-zinc-950">สงวนสิทธิ์สำหรับนักเรียนชั้น ม.4</h3>
          <p id="adm_notEligibleDesc" class="text-xs text-zinc-500 font-medium leading-relaxed mt-1.5"></p>
        </div>
        <div class="grid grid-cols-2 gap-2 pt-1">
          <button type="button" data-adm-guide="prep" class="py-2.5 px-3 rounded-full bg-white text-zinc-700 font-semibold text-[11px] border border-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-clipboard-list text-[#4C1D95]"></i> คุณสมบัติผู้สมัคร
          </button>
          <button type="button" data-adm-guide="steps" class="py-2.5 px-3 rounded-full bg-white text-zinc-700 font-semibold text-[11px] border border-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-book-open-reader text-[#4C1D95]"></i> ขั้นตอนคัดเลือก
          </button>
        </div>
      </div>
    </div>

    <!-- 4. หน้าแบบฟอร์มการสมัคร 3 ขั้นตอน -->
    <div id="adm_applicationScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-3xl p-4 border border-zinc-200 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-9 h-9 rounded-2xl bg-zinc-950 text-white flex items-center justify-center text-xs shrink-0">
            <i class="fa-solid fa-file-signature"></i>
          </div>
          <div class="min-w-0">
            <h3 class="text-xs sm:text-sm font-extrabold text-zinc-950 truncate">ใบสมัครคณะกรรมการสภานักเรียน</h3>
            <p class="text-[10.5px] text-zinc-500 truncate">กรอกข้อมูลให้ครบทั้ง 3 ขั้นตอน</p>
          </div>
        </div>
        <button type="button" data-adm-guide="prep" class="bg-white text-zinc-700 border border-zinc-200 px-3 py-1.5 rounded-full text-[10.5px] font-bold shrink-0 cursor-pointer">
          <i class="fa-solid fa-circle-info text-[#4C1D95]"></i> คู่มือ
        </button>
      </div>

      <!-- แถบ Stepper 3 ขั้นตอน -->
      <div id="adm_stepperNav" class="hidden bg-white border border-zinc-200 rounded-3xl p-3.5">
        <div class="flex items-center justify-between relative">
          <div class="absolute top-4 left-[16.67%] right-[16.67%] h-0.5 bg-zinc-200 z-0 rounded-full overflow-hidden">
            <div id="adm_progressBar" class="h-full w-0 bg-[#4C1D95] transition-all duration-500 rounded-full"></div>
          </div>
          <div class="flex flex-col items-center text-center w-1/3 relative z-10">
            <div id="adm_stepCircle1" class="w-8 h-8 rounded-full bg-zinc-950 text-white flex items-center justify-center font-bold text-xs ring-4 ring-zinc-100">1</div>
            <span id="adm_stepLabel1" class="text-[10.5px] font-extrabold text-zinc-950 mt-1.5">1. ข้อมูลผู้สมัคร</span>
          </div>
          <div class="flex flex-col items-center text-center w-1/3 relative z-10">
            <div id="adm_stepCircle2" class="w-8 h-8 rounded-full bg-zinc-100 text-zinc-400 border border-zinc-200 flex items-center justify-center font-bold text-xs ring-4 ring-white">2</div>
            <span id="adm_stepLabel2" class="text-[10.5px] font-semibold text-zinc-400 mt-1.5">2. พรรค/สังกัด</span>
          </div>
          <div class="flex flex-col items-center text-center w-1/3 relative z-10">
            <div id="adm_stepCircle3" class="w-8 h-8 rounded-full bg-zinc-100 text-zinc-400 border border-zinc-200 flex items-center justify-center font-bold text-xs ring-4 ring-white">3</div>
            <span id="adm_stepLabel3" class="text-[10.5px] font-semibold text-zinc-400 mt-1.5">3. คุณสมบัติ</span>
          </div>
        </div>
      </div>

      <form id="adm_admissionForm" class="space-y-3.5">
        <!-- STEP 1 -->
        <div id="adm_step1" class="space-y-3.5">
          <div id="adm_roleSelectCard" class="bg-white p-4 rounded-3xl border border-zinc-200 space-y-2">
            <label for="adm_roleSelect" class="block text-xs font-extrabold text-zinc-950">
              <i class="fa-solid fa-star text-amber-500 mr-1"></i> เลือกตำแหน่งที่ต้องการสมัคร *
            </label>
            <select id="adm_roleSelect" class="glass-input text-xs py-2.5" required>
              <option value="" disabled selected>-- คลิกเพื่อเลือกตำแหน่ง --</option>
              <option value="ประธานนักเรียน">ประธานนักเรียน (หัวหน้าพรรค)</option>
              <option value="คณะกรรมการสภานักเรียน">คณะกรรมการสภานักเรียน (สมาชิกพรรค / อิสระ)</option>
            </select>
          </div>

          <div id="adm_roleLockedBanner" class="hidden rounded-3xl bg-purple-50/70 border border-purple-200 p-4 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] font-extrabold uppercase tracking-wider text-[#4C1D95] flex items-center gap-1">
                <i class="fa-solid fa-lock"></i> พบรายชื่อของคุณในพรรคแล้ว
              </span>
              <span class="px-2 py-0.5 rounded-full bg-white border border-purple-200 text-[9.5px] font-bold text-[#4C1D95]">ล็อกอัตโนมัติ</span>
            </div>
            <div class="bg-white rounded-2xl border border-purple-200/70 p-3 space-y-1">
              <p class="text-xs font-extrabold text-zinc-950">คณะกรรมการสภานักเรียน · พรรค <span id="adm_disp_roleLockedParty" class="text-[#4C1D95]">-</span></p>
              <p class="text-[11px] text-zinc-500">หัวหน้าพรรค: <b id="adm_disp_roleLockedLeader" class="text-zinc-900">-</b></p>
            </div>
          </div>

          <div id="adm_fullFormSection" class="hidden space-y-3.5">
            <div class="bg-white p-4 rounded-3xl border border-zinc-200 space-y-3">
              <h4 class="text-xs font-extrabold text-zinc-950 border-b border-zinc-100 pb-2.5">
                1. ข้อมูลส่วนตัวและรูปถ่ายชุดนักเรียนหน้าตรง
              </h4>
              <div class="rounded-2xl bg-zinc-50 border border-zinc-200/80 p-3 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                    <i class="fa-solid fa-lock text-[#4C1D95]"></i> ข้อมูลจากทะเบียนนักเรียน
                  </span>
                  <span class="px-2 py-0.5 rounded-full bg-white border border-zinc-200 text-[9.5px] font-bold text-zinc-400">แก้ไขไม่ได้</span>
                </div>
                <div class="bg-white rounded-xl border border-zinc-200/70 px-3 py-2 space-y-1">
                  <p id="adm_disp_studentName" class="text-xs font-extrabold text-zinc-950">-</p>
                  <p class="text-[11px] font-semibold text-zinc-500">
                    รหัส <span id="adm_disp_studentId" class="font-mono font-bold text-zinc-900">-</span> · <span id="adm_disp_studentRoom" class="font-bold text-[#4C1D95]">-</span>
                  </p>
                </div>
                <input type="hidden" id="adm_studentId">
                <input type="hidden" id="adm_studentRoom">
                <input type="hidden" id="adm_studentName">
              </div>

              <div class="border border-dashed border-zinc-300 rounded-2xl p-4 text-center bg-zinc-50/70 space-y-2">
                <div id="adm_photoPreviewWrapper" class="hidden">
                  <img id="adm_photoPreviewImg" src="" alt="Preview" class="w-24 h-32 object-cover mx-auto rounded-xl border border-zinc-300 shadow-sm">
                </div>
                <div id="adm_uploadIconBox" class="w-10 h-10 bg-white border border-zinc-200 rounded-2xl flex items-center justify-center mx-auto text-[#4C1D95] text-base">
                  <i class="fa-solid fa-camera"></i>
                </div>
                <div>
                  <p class="text-xs font-extrabold text-zinc-950">อัปโหลดรูปถ่ายชุดนักเรียนหน้าตรง *</p>
                  <p class="text-[10.5px] text-zinc-500">ไฟล์ .JPG หรือ .PNG ขนาดไม่เกิน 10MB</p>
                </div>
                <input type="file" id="adm_applicantPhoto" accept="image/png, image/jpeg" class="block w-full text-xs text-zinc-500 file:mr-2 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-zinc-950 file:text-white bg-white p-1.5 rounded-full border border-zinc-200" required>
                <p id="adm_fileNameDisplay" class="text-[11px] text-emerald-700 font-bold hidden bg-emerald-50 py-1 px-3 rounded-full border border-emerald-200 inline-block"></p>
              </div>
            </div>

            <button type="button" id="adm_btnStep1Next" class="w-full py-3 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer">
              ถัดไป <i class="fa-solid fa-arrow-right"></i>
            </button>
          </div>
        </div>

        <!-- STEP 2 -->
        <div id="adm_step2" class="hidden space-y-3.5">
          <div class="bg-white p-4 rounded-3xl border border-zinc-200 space-y-3">
            <h4 class="text-xs font-extrabold text-zinc-950 border-b border-zinc-100 pb-2.5">
              2. ข้อมูลพรรคและสังกัด
            </h4>

            <div>
              <label class="block text-xs font-bold text-zinc-700 mb-1.5">ชื่อพรรคที่สังกัด *</label>
              <input type="text" id="adm_partyNameText" class="glass-input text-xs py-2.5" placeholder="ระบุชื่อพรรคของคุณ (ไม่ต้องมีคำว่าพรรค)">

              <div id="adm_committeePartyContainer" class="hidden flex-col gap-2.5">
                <select id="adm_partyNameSelect" class="glass-input text-xs py-2.5">
                  <option value="" disabled selected>-- เลือกพรรคที่ต้องการสังกัด --</option>
                </select>
                <label class="flex items-center gap-2.5 bg-zinc-50 p-3 rounded-2xl border border-zinc-200 cursor-pointer">
                  <input type="checkbox" id="adm_isIndependent" class="w-4 h-4 accent-[#4C1D95] rounded">
                  <span class="text-xs font-bold text-zinc-800">ผู้สมัครอิสระ (ไม่สังกัดพรรค)</span>
                </label>
              </div>
              <p id="adm_partyHelpText" class="text-[11px] text-zinc-500 mt-1.5 hidden">
                <i class="fa-solid fa-circle-info mr-1"></i> หากต้องการสังกัดพรรค ให้ประธานนักเรียนสมัครและสร้างพรรคให้เสร็จก่อน ชื่อพรรคจึงจะแสดงในตัวเลือก
              </p>

              <div id="adm_lockedPartyCard" class="hidden rounded-2xl bg-zinc-50 border border-zinc-200/80 p-3 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                    <i class="fa-solid fa-lock text-[#4C1D95]"></i> สังกัดพรรคจากรายชื่อหัวหน้าพรรค
                  </span>
                  <span class="px-2 py-0.5 rounded-full bg-white border border-zinc-200 text-[9.5px] font-bold text-zinc-400">แก้ไขไม่ได้</span>
                </div>
                <div class="bg-white rounded-xl border border-zinc-200/70 px-3 py-2 space-y-0.5">
                  <p id="adm_disp_lockedPartyName" class="text-sm font-extrabold text-[#4C1D95]">-</p>
                  <p class="text-[11px] text-zinc-500">หัวหน้าพรรค: <b id="adm_disp_lockedPartyLeader" class="text-zinc-900">-</b></p>
                </div>
              </div>
            </div>

            <div id="adm_presidentOnlyInfo" class="hidden space-y-2.5 pt-2 border-t border-zinc-100">
              <div>
                <label class="block text-xs font-bold text-zinc-700 mb-1">สโลแกนพรรค *</label>
                <input type="text" id="adm_partySlogan" class="glass-input text-xs py-2.5" placeholder="ระบุสโลแกนสั้นๆ ที่จดจำง่าย">
              </div>
              <div>
                <label class="block text-xs font-bold text-zinc-700 mb-1">นโยบายพรรค *</label>
                <textarea id="adm_partyPolicies" rows="3" class="glass-input text-xs" placeholder="1. นโยบายด้านวิชาการ...&#10;2. นโยบายด้านกิจกรรม..."></textarea>
              </div>
            </div>
          </div>

          <!-- รายชื่อสมาชิกพรรค 30 คน (เฉพาะประธานนักเรียน) -->
          <div id="adm_partyMembersSection" class="hidden bg-white p-4 rounded-3xl border border-zinc-200 space-y-3">
            <div class="flex items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
              <div>
                <h4 class="text-xs font-extrabold text-zinc-950">รายชื่อสมาชิกในพรรค (สูงสุด 30 คน)</h4>
                <p class="text-[10.5px] text-red-600 font-semibold">กรอกรหัสนักเรียน 5 หลัก ระบบดึงชื่อให้อัตโนมัติ</p>
              </div>
              <button type="button" id="adm_addMemberBtn" class="bg-zinc-950 text-white px-3 py-1.5 rounded-full font-bold text-[11px] shrink-0 flex items-center gap-1 cursor-pointer">
                <i class="fa-solid fa-user-plus"></i> เพิ่มสมาชิก
              </button>
            </div>

            <!-- แถวที่ 1: หัวหน้าพรรค -->
            <div class="bg-zinc-50 p-2.5 rounded-2xl border border-zinc-200 space-y-1.5">
              <div class="flex items-center justify-between text-[11px] font-extrabold text-[#4C1D95]">
                <span>1. หัวหน้าพรรค (ตัวคุณ)</span>
              </div>
              <div class="grid grid-cols-3 gap-1.5">
                <input type="text" id="adm_showLeaderName" class="col-span-2 glass-input text-xs py-1.5 px-2.5 bg-white" readonly>
                <input type="text" id="adm_showLeaderRoom" class="glass-input text-center text-xs py-1.5 px-2 bg-white" readonly>
              </div>
            </div>

            <div id="adm_membersContainer" class="space-y-2"></div>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <button type="button" id="adm_btnStep2Prev" class="py-3 rounded-full bg-white border border-zinc-200 text-zinc-700 font-bold text-xs cursor-pointer">
              <i class="fa-solid fa-arrow-left mr-1"></i> ย้อนกลับ
            </button>
            <button type="button" id="adm_btnStep2Next" class="py-3 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer">
              ถัดไป <i class="fa-solid fa-arrow-right"></i>
            </button>
          </div>
        </div>

        <!-- STEP 3 -->
        <div id="adm_step3" class="hidden space-y-3.5">
          <div id="adm_qualificationSection" class="bg-white p-4 rounded-3xl border border-zinc-200 space-y-3">
            <h4 class="text-xs font-extrabold text-zinc-950 border-b border-zinc-100 pb-2.5">
              3. ตรวจสอบและรับรองคุณสมบัติ
            </h4>
            <ul id="adm_qualList" class="space-y-2 text-zinc-700 text-xs bg-zinc-50 p-3.5 rounded-2xl border border-zinc-200/80"></ul>

            <label class="flex items-start gap-2.5 bg-emerald-50/70 p-3.5 rounded-2xl border border-emerald-200 cursor-pointer">
              <input type="checkbox" id="adm_qualConfirm" class="mt-0.5 w-4 h-4 accent-emerald-600 rounded shrink-0" required>
              <span class="font-bold text-zinc-900 text-xs leading-relaxed">
                ข้าพเจ้าขอรับรองว่ามีคุณสมบัติครบถ้วนตามประกาศ และข้อมูลที่กรอกข้างต้นเป็นความจริงทุกประการ
              </span>
            </label>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <button type="button" id="adm_btnStep3Prev" class="py-3 rounded-full bg-white border border-zinc-200 text-zinc-700 font-bold text-xs cursor-pointer">
              <i class="fa-solid fa-arrow-left mr-1"></i> ย้อนกลับ
            </button>
            <button type="submit" id="adm_submitAppBtn" class="py-3 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer">
              <i class="fa-solid fa-paper-plane"></i> ยืนยันส่งใบสมัคร
            </button>
          </div>
        </div>
      </form>
    </div>

    <!-- 5. หน้าติดตามสถานะ 5 ขั้นตอน -->
    <div id="adm_statusScreen" class="hidden flex-col w-full">
      <div id="adm_statusContent" class="w-full"></div>
    </div>
  `;

  document
    .getElementById('adm_btnGoConnect')
    ?.addEventListener('click', () => navigateToView('connect'));

  root.querySelectorAll('button[data-adm-guide]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.admGuide === 'prep') showPreparationInfo();
      else showStudentGuide();
    });
  });

  document
    .getElementById('adm_roleSelect')
    ?.addEventListener('change', toggleFormMode);
  document
    .getElementById('adm_applicantPhoto')
    ?.addEventListener('change', function () {
      previewApplicantPhoto(this);
    });
  document
    .getElementById('adm_isIndependent')
    ?.addEventListener('change', toggleIndependent);

  document
    .getElementById('adm_btnStep1Next')
    ?.addEventListener('click', () => nextStep(1));
  document
    .getElementById('adm_btnStep2Prev')
    ?.addEventListener('click', () => prevStep(2));
  document
    .getElementById('adm_btnStep2Next')
    ?.addEventListener('click', () => nextStep(2));
  document
    .getElementById('adm_btnStep3Prev')
    ?.addEventListener('click', () => prevStep(3));

  document
    .getElementById('adm_addMemberBtn')
    ?.addEventListener('click', addMemberRow);
  document
    .getElementById('adm_admissionForm')
    ?.addEventListener('submit', handleApplicationSubmit);

  const membersContainer = document.getElementById('adm_membersContainer');
  membersContainer?.addEventListener('input', (e) => {
    const targetInput = e.target.closest('.adm-input-member-id');
    if (targetInput) fetchStudentInfo(targetInput);
  });
  membersContainer?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('.adm-btn-remove-member');
    if (removeBtn) {
      removeBtn.closest('.adm-member-row')?.remove();
      reindexMemberRows();
    }
  });

  document
    .getElementById('adm_statusContent')
    ?.addEventListener('click', (e) => {
      const confirmBtn = e.target.closest('button[data-action="confirm-status"]');
      if (confirmBtn) {
        const { sheet, row, status } = confirmBtn.dataset;
        confirmStudentAction(sheet, Number(row), status, confirmBtn);
      }
    });

  registerNativeViewController('admission', async () => {
    await loadNativeAdmissionData();
  });
}