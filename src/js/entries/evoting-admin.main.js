/**
 * @file evoting-admin.main.js
 * @description Entry Point สำหรับหน้าผู้ดูแลระบบลงคะแนนอิเล็กทรอนิกส์ (/e-voting/admin.html)
 * ปราศจาก Inline Event Handlers และป้องกัน DOM/Stored XSS 100%
 */

import {
  auth,
  db,
  EVOTING_CONSTANTS,
  translateFirebaseError
} from '../services/evoting-firebase.service.js';
import {
  onAuthStateChanged,
  signOut,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithCredential
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import {
  collection,
  addDoc,
  getDocs,
  serverTimestamp,
  query,
  orderBy,
  updateDoc,
  doc,
  getDoc,
  deleteDoc,
  setDoc,
  writeBatch,
  limit,
  getCountFromServer
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { printSecurityConsoleWarning } from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';
import { ENV_CONFIG } from '../config/env.config.js';

let globalStudents = [];
let globalStaff = [];
let allAdminCampaigns = [];

function sanitizeImageUrl(url) {
  const s = String(url ?? '').trim();
  if (/^https?:\/\//i.test(s) || s.startsWith('/')) return s;
  return '';
}

function removeThaiPrefix(name) {
  if (!name) return '';
  return String(name)
    .replace(/^(ด\.ช\.|ด\.ญ\.|นาย|นางสาว|นาง|เด็กชาย|เด็กหญิง)\s*/, '')
    .trim();
}

function renderRoomCheckboxes() {
  const grid = document.getElementById('targetRoomGrid');
  if (!grid) return;
  let html = '';
  for (let m = 1; m <= 6; m++) {
    for (let r = 1; r <= 10; r++) {
      html += `<label class="flex items-center gap-1.5 bg-gray-50 p-1.5 rounded-lg border border-gray-100 font-semibold cursor-pointer hover:bg-purple-50"><input type="checkbox" name="targetRoom" value="ม.${m}/${r}"> ม.${m}/${r}</label>`;
    }
  }
  grid.innerHTML = html;
}

function switchTab(tabName) {
  document
    .querySelectorAll('.tab-content')
    .forEach((tab) => tab.classList.add('hidden'));
  document.getElementById('tab-' + tabName)?.classList.remove('hidden');

  document.querySelectorAll('.nav-link').forEach((btn) => {
    btn.classList.remove('bg-zinc-950', 'text-white', 'font-bold');
    btn.classList.add('text-zinc-600', 'hover:text-zinc-950', 'font-semibold');
  });
  const activeBtn = document.getElementById('btn-' + tabName);
  if (activeBtn) {
    activeBtn.classList.remove('text-zinc-600', 'hover:text-zinc-950', 'font-semibold');
    activeBtn.classList.add('bg-zinc-950', 'text-white', 'font-bold');
  }

  document.querySelectorAll('.mobile-nav-link').forEach((btn) => {
    btn.classList.remove('nav-item-active');
  });
  document.getElementById('m-btn-' + tabName)?.classList.add('nav-item-active');

  const titles = {
    dashboard: 'ภาพรวมระบบ',
    campaigns: 'จัดการการลงคะแนน',
    students: 'ฐานข้อมูลนักเรียน',
    staff: 'ฐานข้อมูลบุคลากร / ครู',
    manual: 'คู่มือการใช้งานระบบ'
  };

  const subtitles = {
    dashboard: 'สรุปสถิติผู้ใช้งานและสถานะระบบแบบเรียลไทม์',
    campaigns: 'สร้าง แก้ไข และจัดการรายการลงคะแนนทั้งหมดในระบบ',
    students: 'จัดการรายชื่อผู้มีสิทธิ์ลงคะแนนและตรวจสอบฐานข้อมูล',
    staff: 'จัดการรายชื่อบุคลากร ตรวจสอบและระงับสิทธิ์การใช้งาน',
    manual: 'เรียนรู้ขั้นตอนการใช้งานและข้อปฏิบัติสำหรับผู้ดูแลระบบ'
  };

  safeSetText(document.getElementById('pageTitle'), titles[tabName] || '');
  safeSetText(document.getElementById('pageSubtitle'), subtitles[tabName] || '');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ==========================================
// 1. ฟังก์ชันอัปโหลดรูปผู้สมัครไปยัง Google Drive (ผ่าน Worker ฟรีไม่ใช้ Firebase Storage)
// ==========================================
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = (err) => reject(err);
  });
}

async function uploadToFirebaseStorage(file) {
  try {
    const idToken = await auth.currentUser?.getIdToken(true);
    const fileBase64 = await fileToBase64(file);
    const res = await fetch(`${ENV_CONFIG.ENDPOINTS.EVOTING}&t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken || ''}`
      },
      body: JSON.stringify({
        action: 'uploadCandidateImage',
        fileBase64,
        mimeType: file.type || 'image/jpeg'
      })
    });
    const data = await res.json();
    return data?.status === 'success' && data.url ? data.url : null;
  } catch {
    return null;
  }
}

async function handleImageUpload(inputElem) {
  const file = inputElem.files?.[0];
  if (!file) return;

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    window.Swal?.fire({
      icon: 'error',
      title: 'ชนิดไฟล์ไม่รองรับ',
      text: 'รองรับเฉพาะไฟล์ภาพ JPG, PNG หรือ WEBP เท่านั้น',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    inputElem.value = '';
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    window.Swal?.fire({
      icon: 'error',
      title: 'ไฟล์ใหญ่เกินไป',
      text: 'ขนาดรูปภาพต้องไม่เกิน 5 MB',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    inputElem.value = '';
    return;
  }

  const wrapper = inputElem.closest('.image-upload-wrapper');
  if (!wrapper) return;
  const statusDiv = wrapper.querySelector('.upload-status');
  const previewDiv = wrapper.querySelector('.image-preview');
  const hiddenInput = wrapper.querySelector('.opt-img');
  const uploadBtn = wrapper.querySelector('.upload-btn');
  const removeBtn = wrapper.querySelector('.remove-img-btn');

  if (statusDiv) {
    statusDiv.innerHTML = `
      <span class="flex items-center justify-center gap-1.5 text-blue-500 font-bold">
        <i class="fas fa-circle-notch fa-spin"></i> กำลังอัปโหลด...
      </span>`;
  }
  if (uploadBtn) uploadBtn.disabled = true;

  const imageUrl = await uploadToFirebaseStorage(file);

  if (imageUrl) {
    const safeUrl = sanitizeImageUrl(imageUrl);
    if (hiddenInput) hiddenInput.value = safeUrl;
    if (previewDiv) {
      previewDiv.style.backgroundImage = `url('${encodeURI(safeUrl)}')`;
      previewDiv.classList.remove('hidden');
    }
    removeBtn?.classList.remove('hidden');
    if (statusDiv) {
      statusDiv.innerHTML = `
        <span class="flex items-center justify-center gap-1.5 text-emerald-600 font-bold">
          <i class="fa-solid fa-check"></i> อัปโหลดสำเร็จ
        </span>`;
    }
  } else if (statusDiv) {
    statusDiv.innerHTML = `
      <span class="flex items-center justify-center gap-1.5 text-red-500 font-bold">
        <i class="fa-solid fa-circle-exclamation"></i> อัปโหลดไม่สำเร็จ (เช็คสิทธิ์ Storage)
      </span>`;
  }
  if (uploadBtn) uploadBtn.disabled = false;
}

function removeImage(btnElem) {
  const wrapper = btnElem.closest('.image-upload-wrapper');
  if (!wrapper) return;
  const previewDiv = wrapper.querySelector('.image-preview');
  const hiddenInput = wrapper.querySelector('.opt-img');
  const statusDiv = wrapper.querySelector('.upload-status');
  const fileInput = wrapper.querySelector('.opt-img-file');

  if (hiddenInput) hiddenInput.value = '';
  if (fileInput) fileInput.value = '';
  if (previewDiv) {
    previewDiv.style.backgroundImage = '';
    previewDiv.classList.add('hidden');
  }
  btnElem.classList.add('hidden');
  if (statusDiv) {
    statusDiv.innerHTML = '<span class="text-gray-400">นำรูปออกแล้ว</span>';
  }
}

// ==========================================
// 2. จัดการ UI ฟอร์มตัวเลือกการลงคะแนน
// ==========================================
function getOptionTemplate(name = '', imgUrl = '', index = 1) {
  const safeImg = sanitizeImageUrl(imgUrl);
  const hasImage = Boolean(safeImg);
  const showPreview = hasImage ? '' : 'hidden';
  const bgStyle = hasImage ? `background-image: url('${encodeURI(safeImg)}');` : '';
  const isLocked = index <= 2;
  const removeBtnHtml = isLocked
    ? ''
    : `<button type="button" data-action="remove-option" class="text-red-400 bg-red-50 p-1.5 rounded-lg hover:bg-red-100 hover:text-red-600 transition-colors shrink-0">
         <i class="fa-solid fa-xmark text-xs pointer-events-none"></i>
       </button>`;

  return `
    <div class="flex items-center justify-between mb-2">
      <div class="bg-mstPurple text-white px-2.5 py-1 rounded-lg flex items-center justify-center font-bold text-[10px] shadow-xs opt-num-badge">
        หมายเลข ${index}
      </div>
      ${removeBtnHtml}
    </div>
    <input type="text" class="opt-name w-full border-b-2 border-gray-100 pb-1 mb-3 focus:outline-none focus:border-mstPurple text-sm font-bold mt-1 px-1" value="${escapeHTML(name)}" placeholder="เว้นว่างไว้เพื่อใช้ชื่ออัตโนมัติ (เช่น MST 01)">
    <div class="image-upload-wrapper mt-2 bg-gray-50 p-3 rounded-xl border border-gray-200 border-dashed">
      <input type="file" accept="image/*" class="opt-img-file hidden">
      <div class="flex gap-2 relative z-10">
        <button type="button" data-action="trigger-upload" class="upload-btn flex-1 bg-white border border-gray-200 hover:border-mstPurple hover:text-mstPurple text-gray-700 text-xs px-3 py-2 rounded-lg transition-colors flex items-center justify-center gap-1.5 shadow-2xs font-bold">
          <i class="fa-solid fa-upload"></i> เลือกรูปภาพ
        </button>
        <button type="button" data-action="remove-image" title="ลบรูป" class="remove-img-btn bg-red-50 hover:bg-red-100 text-red-500 px-3 py-2 rounded-lg transition-colors ${showPreview} flex items-center justify-center">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </div>
      <div class="upload-status text-xs mt-2 text-gray-500 text-center flex items-center justify-center gap-1.5">
        ${hasImage ? '<span class="text-blue-500 font-bold">ใช้รูปเดิม</span>' : '<span>รองรับ JPG, PNG</span>'}
      </div>
      <div class="image-preview w-full h-32 mt-3 ${showPreview} rounded-lg border border-gray-200 bg-center bg-no-repeat bg-contain bg-white shadow-inner" style="${bgStyle}"></div>
      <input type="hidden" class="opt-img" value="${escapeHTML(safeImg)}">
    </div>
  `;
}

function updateOptionNumbers() {
  document.querySelectorAll('.option-group').forEach((group, idx) => {
    const badge = group.querySelector('.opt-num-badge');
    if (badge) safeSetText(badge, 'หมายเลข ' + (idx + 1));
  });
}

// ==========================================
// 3. ตรวจสอบสิทธิ์ผู้ดูแลระบบ & หน้าต่างล็อกอินแอดมิน
// ==========================================
async function triggerAdminGoogleLogin() {
  const loadingDiv = document.getElementById('auth-loading');
  const wrapperUi = document.getElementById('error-wrapper-ui');
  if (wrapperUi) wrapperUi.remove();
  if (loadingDiv) loadingDiv.style.display = 'flex';

  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({
      hd: EVOTING_CONSTANTS.ALLOWED_DOMAIN,
      prompt: 'select_account'
    });
    await signInWithPopup(auth, provider);
  } catch (error) {
    if (error?.code !== 'auth/popup-closed-by-user') {
      showAuthError('เข้าสู่ระบบไม่สำเร็จ', translateFirebaseError(error));
    } else {
      showAuthError(
        'สำหรับผู้ดูแลระบบ',
        'กรุณาเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบที่ได้รับอนุญาต (@mst.ac.th)'
      );
    }
  }
}

function showAuthError(title, desc) {
  const loadingDiv = document.getElementById('auth-loading');
  const contentDiv = document.getElementById('auth-content');
  if (!contentDiv) return;

  if (loadingDiv) loadingDiv.style.display = 'none';

  const oldWrapper = document.getElementById('error-wrapper-ui');
  if (oldWrapper) oldWrapper.remove();

  const errorWrapper = document.createElement('div');
  errorWrapper.id = 'error-wrapper-ui';
  errorWrapper.className = 'w-full';
  errorWrapper.innerHTML = `
    <div class="bg-white p-7 rounded-3xl border border-zinc-200 shadow-xl flex flex-col items-center justify-center w-full fade-in space-y-4">
      <img src="/logo.webp" alt="MSTSC Logo" class="w-14 h-14 object-contain">
      <div class="space-y-1 text-center">
        <p class="text-[11px] font-bold uppercase tracking-[0.14em] text-[#4C1D95]">MSTSC E-VOTING ADMIN</p>
        <h2 class="text-xl font-extrabold text-zinc-950">${escapeHTML(title)}</h2>
        <p class="text-zinc-500 text-xs leading-relaxed">${escapeHTML(desc)}</p>
      </div>
      <button type="button" id="btnTriggerAdminLogin" class="w-full bg-zinc-950 hover:bg-[#4C1D95] text-white font-bold py-3 px-5 rounded-full transition flex items-center justify-center gap-2 text-xs">
        <i class="fa-brands fa-google text-amber-300"></i> เข้าสู่ระบบผู้ดูแลระบบ (@mst.ac.th)
      </button>
      <button type="button" id="authBackBtn" class="w-full bg-white hover:border-zinc-950 text-zinc-600 border border-zinc-200 font-semibold py-2.5 px-5 rounded-full transition flex items-center justify-center gap-2 text-xs">
        <i class="fa-solid fa-arrow-left text-[10px]"></i> กลับไปหน้าแรกผู้โหวต
      </button>
    </div>
  `;
  contentDiv.appendChild(errorWrapper);

  errorWrapper
    .querySelector('#btnTriggerAdminLogin')
    ?.addEventListener('click', triggerAdminGoogleLogin);
  errorWrapper.querySelector('#authBackBtn')?.addEventListener('click', () => {
    window.location.href = window.location.hostname.endsWith('mstcouncil.org')
      ? 'https://vote.mstcouncil.org/'
      : '/e-voting/index.html';
  });
}

function handleLogout() {
  window.Swal?.fire({
    title: 'ออกจากระบบแอดมิน?',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ยืนยัน',
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'swal-glass' }
  }).then((r) => {
    if (r.isConfirmed) {
      AdminSSO.clearSession();
      signOut(auth).then(() => {
        window.location.href = window.location.hostname.endsWith('mstcouncil.org')
          ? 'https://vote.mstcouncil.org/'
          : '/e-voting/index.html';
      });
    }
  });
}

// ==========================================
// 4. จัดการรายการโหวต (Campaign)
// ==========================================
function showCreateForm() {
  document.getElementById('campaignListView')?.classList.add('hidden');
  document.getElementById('campaignFormView')?.classList.remove('hidden');
  document.getElementById('createCampaignForm')?.reset();

  const editingIdEl = document.getElementById('editingId');
  const maxVotesEl = document.getElementById('maxVotes');
  const hideScoresEl = document.getElementById('hideScoresUntilClosed');
  const formTitleEl = document.getElementById('formTitle');
  const submitBtnEl = document.getElementById('submitCampaignBtn');
  const optContainer = document.getElementById('optionsContainer');

  if (editingIdEl) editingIdEl.value = '';
  document.getElementById('customLevelContainer')?.classList.add('hidden');
  document.getElementById('customRoomContainer')?.classList.add('hidden');
  document.getElementById('customDeptContainer')?.classList.add('hidden');
  if (maxVotesEl) maxVotesEl.value = '1';
  if (hideScoresEl) hideScoresEl.checked = false;
  if (formTitleEl) {
    formTitleEl.innerHTML =
      '<i class="fa-solid fa-plus-circle text-mstYellow"></i> สร้างรายการลงคะแนนใหม่';
  }
  if (submitBtnEl) safeSetText(submitBtnEl, 'บันทึกและเปิดระบบ');

  if (optContainer) {
    optContainer.innerHTML = `
      <div class="option-group bg-white p-4 rounded-xl border border-gray-200 shadow-2xs relative group mt-3">
        ${getOptionTemplate('', '', 1)}
      </div>
      <div class="option-group bg-white p-4 rounded-xl border border-gray-200 shadow-2xs relative group mt-3">
        ${getOptionTemplate('', '', 2)}
      </div>
    `;
  }
}

function hideCreateForm() {
  document.getElementById('campaignFormView')?.classList.add('hidden');
  document.getElementById('campaignListView')?.classList.remove('hidden');
}

async function editCampaign(campaignId) {
  window.Swal?.fire({
    title: 'กำลังดึงข้อมูล...',
    customClass: { popup: 'swal-glass' },
    didOpen: () => window.Swal.showLoading()
  });
  try {
    const snap = await getDoc(doc(db, 'campaigns', campaignId));
    if (!snap.exists()) throw new Error('Not found');
    const data = snap.data();

    showCreateForm();
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    setVal('editingId', campaignId);
    setVal('title', data.title || '');
    setVal('desc', data.description || '');
    setVal('startTime', data.startTime || '');
    setVal('endTime', data.endTime || '');
    setVal('maxVotes', data.maxVotes || 1);

    const hideEl = document.getElementById('hideScoresUntilClosed');
    if (hideEl) hideEl.checked = Boolean(data.hideScoresUntilClosed);

    if (data.allowed_voters) {
      const targetTypeEl = document.getElementById('voterTargetType');
      if (targetTypeEl) {
        targetTypeEl.value = data.allowed_voters.type || 'all';
        targetTypeEl.dispatchEvent(new Event('change'));
      }
      const vals = Array.isArray(data.allowed_voters.values)
        ? data.allowed_voters.values
        : [];
      if (data.allowed_voters.type === 'custom_level') {
        document.querySelectorAll("input[name='targetLevel']").forEach((cb) => {
          cb.checked = vals.includes(cb.value);
        });
      } else if (data.allowed_voters.type === 'custom_room') {
        document.querySelectorAll("input[name='targetRoom']").forEach((cb) => {
          cb.checked = vals.includes(cb.value);
        });
      } else if (data.allowed_voters.type === 'custom_dept') {
        document.querySelectorAll("input[name='targetDept']").forEach((cb) => {
          cb.checked = vals.includes(cb.value);
        });
      }
    }

    const optContainer = document.getElementById('optionsContainer');
    if (optContainer) {
      optContainer.innerHTML = '';
      (data.options || []).forEach((opt, idx) => {
        const div = document.createElement('div');
        div.className =
          'option-group bg-white p-4 rounded-xl border border-gray-200 shadow-2xs relative group mt-3';
        div.innerHTML = getOptionTemplate(opt.name, opt.image, idx + 1);
        optContainer.appendChild(div);
      });
    }

    const formTitleEl = document.getElementById('formTitle');
    if (formTitleEl) {
      formTitleEl.innerHTML =
        '<i class="fa-solid fa-pen-to-square text-mstYellow"></i> แก้ไขรายการลงคะแนน';
    }
    window.Swal?.close();
  } catch {
    window.Swal?.fire({
      icon: 'error',
      title: 'ผิดพลาด',
      text: 'ดึงข้อมูลไม่ได้',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  }
}

function renderCampaignListItems(dataList) {
  const list = document.getElementById('campaignList');
  if (!list) return;

  if (!dataList || dataList.length === 0) {
    list.innerHTML =
      '<div class="text-center p-10 text-gray-400 font-bold text-xs">ยังไม่มีรายการลงคะแนนในระบบ</div>';
    return;
  }

  list.innerHTML = '';
  dataList.forEach((data) => {
    const safeId = escapeHTML(data.id);
    const safeStatus = escapeHTML(data.status || 'open');

    let badge =
      '<span class="bg-purple-50 text-mstPurple border border-purple-100 text-[10px] px-2.5 py-0.5 rounded-full font-black">ทุกคน</span>';
    if (data.allowed_voters && data.allowed_voters.type !== 'all') {
      badge =
        '<span class="bg-amber-50 text-amber-800 border border-amber-200 text-[10px] px-2.5 py-0.5 rounded-full font-black">เฉพาะกลุ่ม</span>';
    }

    const now = Date.now();
    const endTimestamp = data.endTime
      ? new Date(data.endTime).getTime()
      : Number.POSITIVE_INFINITY;
    const startTimestamp = data.startTime ? new Date(data.startTime).getTime() : 0;

    const isExpired = now >= endTimestamp;
    const isNotStarted = startTimestamp > 0 && now < startTimestamp;

    let statusDot = '';
    let toggleBtnHtml = '';

    if (data.status === 'closed') {
      statusDot =
        '<span class="w-2 h-2 rounded-full bg-gray-400 inline-block mr-1"></span>ปิดระบบแล้ว';
      toggleBtnHtml = `<button type="button" data-action="toggle-status" data-id="${safeId}" data-status="${safeStatus}" class="w-full text-xs font-bold bg-gray-100 text-gray-700 py-2 rounded-xl hover:bg-gray-200 border">เปิดระบบใหม่</button>`;
    } else if (isExpired) {
      statusDot =
        '<span class="w-2 h-2 rounded-full bg-orange-500 animate-pulse inline-block mr-1"></span>หมดเวลาโหวต (รอปิด)';
      toggleBtnHtml = `<button type="button" data-action="toggle-status" data-id="${safeId}" data-status="${safeStatus}" class="w-full text-xs font-bold bg-orange-100 text-orange-700 py-2 rounded-xl hover:bg-orange-200 border border-orange-300">กดยืนยันปิดระบบ</button>`;
    } else if (isNotStarted) {
      statusDot =
        '<span class="w-2 h-2 rounded-full bg-blue-500 animate-pulse inline-block mr-1"></span>รอเวลาเปิด';
      toggleBtnHtml = `<button type="button" data-action="toggle-status" data-id="${safeId}" data-status="${safeStatus}" class="w-full text-xs font-bold bg-gray-100 text-gray-700 py-2 rounded-xl hover:bg-gray-200 border">ปิดระบบ</button>`;
    } else {
      statusDot =
        '<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse inline-block mr-1"></span>กำลังเปิดโหวต';
      toggleBtnHtml = `<button type="button" data-action="toggle-status" data-id="${safeId}" data-status="${safeStatus}" class="w-full text-xs font-bold bg-red-50 text-red-600 py-2 rounded-xl hover:bg-red-100 border border-red-200">ปิดระบบโหวต</button>`;
    }

    const formatTime = (timeStr) => {
      if (!timeStr) return 'ไม่ระบุ';
      return (
        new Date(timeStr).toLocaleString('th-TH', {
          day: '2-digit',
          month: 'short',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        }) + ' น.'
      );
    };

    const timeInfo = `
      <div class="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-gray-600 bg-gray-50 p-2.5 rounded-xl border border-gray-100 w-fit">
        <div class="flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> <b>เริ่ม:</b> ${escapeHTML(formatTime(data.startTime))}</div>
        <div class="flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span> <b>สิ้นสุด:</b> ${escapeHTML(formatTime(data.endTime))}</div>
      </div>
    `;

    let avatars = '<div class="flex -space-x-2.5 mt-3">';
    (data.options || []).forEach((o, i) => {
      if (i < 5) {
        const safeOptName = escapeHTML(o.name);
        const safeImg = sanitizeImageUrl(o.image);
        if (safeImg) {
          avatars += `
            <div class="relative w-10 h-10 rounded-full border-2 border-white shadow-xs z-10 flex items-center justify-center bg-purple-50 text-mstPurple font-black text-xs overflow-hidden" title="${safeOptName}">
              <span>${i + 1}</span>
              <img src="${escapeHTML(safeImg)}" alt="" class="absolute inset-0 w-full h-full object-cover">
            </div>`;
        } else {
          avatars += `<div class="relative w-10 h-10 rounded-full border-2 border-white shadow-xs z-10 flex items-center justify-center bg-purple-100 text-mstPurple font-black text-xs" title="${safeOptName}">${i + 1}</div>`;
        }
      }
    });
    if ((data.options || []).length > 5) {
      avatars += `<div class="relative w-10 h-10 rounded-full border-2 border-white bg-gray-100 text-gray-500 flex items-center justify-center text-xs font-bold shadow-xs z-20">+${data.options.length - 5}</div>`;
    }
    avatars += '</div>';

    list.insertAdjacentHTML(
      'beforeend',
      `
      <div class="bg-white p-5 rounded-3xl border border-zinc-200 hover:border-zinc-400 transition flex flex-col md:flex-row justify-between gap-4">
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2 mb-1.5">${badge} <span class="text-xs font-semibold text-zinc-500">${statusDot}</span></div>
          <h3 class="font-extrabold text-base sm:text-lg text-zinc-950 break-words">${escapeHTML(data.title)}</h3>
          <p class="text-xs text-zinc-500 truncate max-w-md mt-0.5">${escapeHTML(data.description || 'ไม่มีคำอธิบาย')}</p>
          ${timeInfo}
          ${avatars}
        </div>
        <div class="grid grid-cols-2 md:flex md:flex-col gap-1.5 shrink-0 md:w-36 justify-center">
          <button type="button" data-action="view-results" data-id="${safeId}" class="w-full text-xs font-bold bg-zinc-950 text-white py-2 rounded-full hover:bg-[#4C1D95] transition">ผลคะแนน</button>
          <button type="button" data-action="edit-campaign" data-id="${safeId}" class="w-full text-xs font-semibold bg-white text-zinc-800 py-2 rounded-full hover:border-zinc-950 border border-zinc-200 transition">แก้ไข</button>
          ${toggleBtnHtml}
          <button type="button" data-action="delete-campaign" data-id="${safeId}" class="w-full text-xs font-semibold text-red-600 py-2 rounded-full hover:bg-red-50 border border-transparent hover:border-red-200 transition">ลบ</button>
        </div>
      </div>
      <div id="results_${safeId}" class="hidden mt-2 bg-zinc-50 p-4 sm:p-6 rounded-3xl border border-zinc-200"></div>
    `
    );
  });
}

function isStudentEligible(campaignRules, studentInfo) {
  if (!campaignRules) return true;
  const { type, values } = campaignRules;
  const stuLevel = (studentInfo.level || '').replace(/[mM]\./, 'ม.');
  const stuRoom = studentInfo.room || '';
  const stuDept = studentInfo.dept || studentInfo.room || '';
  const allowedList = Array.isArray(values) ? values : [];

  if (type === 'all') return true;
  if (type === 'junior') return ['ม.1', 'ม.2', 'ม.3'].includes(stuLevel);
  if (type === 'senior') return ['ม.4', 'ม.5', 'ม.6'].includes(stuLevel);
  if (type === 'custom_level') return allowedList.includes(stuLevel);
  if (type === 'custom_room') {
    return allowedList.some(
      (val) => String(val).replace(/\s/g, '') === stuRoom.replace(/\s/g, '')
    );
  }
  if (type === 'custom_dept') return allowedList.includes(stuDept);

  return false;
}

async function updateDashboardLiveStats(campaigns) {
  const statsContainer = document.getElementById('liveVotingStats');
  if (!statsContainer) return;

  const activeCamps = campaigns.filter((c) => c.status === 'open');
  if (activeCamps.length === 0) {
    statsContainer.innerHTML =
      '<div class="text-center p-6 text-gray-400 font-bold text-xs">ขณะนี้ไม่มีรายการที่เปิดรับลงคะแนน</div>';
    return;
  }

  statsContainer.innerHTML = '';
  for (const camp of activeCamps) {
    let totalVoters = 0;
    let eligibleCount = 0;

    const allUsers = [...globalStudents, ...globalStaff];
    if (allUsers.length > 0) {
      eligibleCount = allUsers.filter((s) =>
        isStudentEligible(camp.allowed_voters, s)
      ).length;
    }

    try {
      const votesSnap = await getCountFromServer(
        collection(db, 'campaigns', camp.id, 'votes')
      );
      totalVoters = votesSnap.data().count;
    } catch {
      totalVoters = Number(camp.stats?.totalVotes) || 0;
    }

    const percent =
      eligibleCount > 0
        ? Math.min(100, Math.round((totalVoters / eligibleCount) * 100))
        : 0;

    statsContainer.insertAdjacentHTML(
      'beforeend',
      `
      <div class="bg-zinc-50/80 p-4 rounded-2xl border border-zinc-200/80">
        <div class="flex justify-between items-center mb-2 gap-2">
          <span class="font-bold text-zinc-950 text-xs sm:text-sm truncate">${escapeHTML(camp.title)}</span>
          <span class="text-xs font-bold text-[#4C1D95] bg-white px-2.5 py-0.5 rounded-full border border-zinc-200 shrink-0">${totalVoters} / ${eligibleCount} คน (${percent}%)</span>
        </div>
        <div class="w-full bg-zinc-200/80 rounded-full h-2 overflow-hidden">
          <div class="bg-[#4C1D95] h-2 rounded-full transition-all duration-500" style="width: ${percent}%"></div>
        </div>
      </div>
    `
    );
  }
}

async function loadCampaigns() {
  const list = document.getElementById('campaignList');
  if (!list) return;
  list.innerHTML = `
    <div class="bg-white p-5 rounded-2xl border border-gray-100 animate-pulse space-y-3">
      <div class="w-24 h-4 bg-purple-100 rounded-full"></div>
      <div class="w-2/3 h-6 bg-purple-100 rounded-full"></div>
      <div class="w-1/2 h-4 bg-gray-100 rounded-full"></div>
    </div>
  `;
  try {
    const q = query(collection(db, 'campaigns'), orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(q);
    const allData = [];
    let active = 0;

    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      allData.push({ id: docSnap.id, ...data });
      if (data.status === 'open') active++;
    });

    allAdminCampaigns = allData;

    safeSetText(document.getElementById('statActiveCampaigns'), String(active));
    safeSetText(
      document.getElementById('statTotalCampaigns'),
      String(allData.length)
    );

    await updateDashboardLiveStats(allData);
    renderCampaignListItems(allData);
  } catch (e) {
    list.innerHTML = `<div class="text-center p-8 text-red-500 font-bold text-xs">ไม่สามารถโหลดรายการลงคะแนนได้ (${escapeHTML(translateFirebaseError(e))})</div>`;
  }
}

async function toggleStatus(id, status) {
  try {
    await updateDoc(doc(db, 'campaigns', id), {
      status: status === 'open' ? 'closed' : 'open'
    });
    await loadCampaigns();
  } catch {
    // Ignore error
  }
}

async function deleteCampaign(id) {
  window.Swal?.fire({
    title: 'ยืนยันการลบรายการ?',
    text: 'หากลบแล้ว ข้อมูลคะแนน บัตรโหวต และรูปภาพที่เกี่ยวข้องจะถูกลบทิ้งถาวร',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#EF4444',
    cancelButtonColor: '#94A3B8',
    confirmButtonText: 'ลบทิ้งเลย',
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'swal-glass' }
  }).then(async (result) => {
    if (result.isConfirmed) {
      window.Swal?.fire({
        title: 'กำลังลบข้อมูลทั้งหมด...',
        allowOutsideClick: false,
        customClass: { popup: 'swal-glass' },
        didOpen: () => window.Swal.showLoading()
      });
      try {
        const campRef = doc(db, 'campaigns', id);

        const [votesSnap, ballotsSnap] = await Promise.all([
          getDocs(collection(db, 'campaigns', id, 'votes')),
          getDocs(collection(db, 'campaigns', id, 'ballots'))
        ]);

        let batch = writeBatch(db);
        let count = 0;

        for (const subDoc of [...votesSnap.docs, ...ballotsSnap.docs]) {
          batch.delete(subDoc.ref);
          count++;
          if (count % 400 === 0) {
            await batch.commit();
            batch = writeBatch(db);
          }
        }

        if (count % 400 !== 0) {
          await batch.commit();
        }

        await deleteDoc(campRef);

        window.Swal?.fire({
          icon: 'success',
          title: 'สำเร็จ',
          text: `ลบรายการและประวัติการโหวต ${count} รายการ เรียบร้อยแล้ว`,
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        await loadCampaigns();
      } catch (err) {
        window.Swal?.fire({
          icon: 'error',
          title: 'เกิดข้อผิดพลาด',
          text: translateFirebaseError(err),
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
      }
    }
  });
}

// ==========================================
// 5. จัดการฐานข้อมูลรายชื่อนักเรียนและบุคลากร
// ==========================================
async function checkStudentCount() {
  try {
    const snapshot = await getDocs(collection(db, 'students'));
    globalStudents = [];
    globalStaff = [];

    const levels = new Set();
    const roomNums = new Set();
    let latestUpdate = null;

    snapshot.forEach((docSnap) => {
      const d = docSnap.data();

      if (d.updatedAt && typeof d.updatedAt.toDate === 'function') {
        const docDate = d.updatedAt.toDate();
        if (!latestUpdate || docDate > latestUpdate) {
          latestUpdate = docDate;
        }
      }

      if (d.level === 'ครู/บุคลากร' || d.role === 'staff') {
        globalStaff.push({
          id: docSnap.id,
          name: d.name || 'ไม่ระบุชื่อ',
          dept: d.room || 'ไม่ระบุ',
          status: d.status || 'active',
          level: d.level || 'ครู/บุคลากร',
          room: d.room || 'ไม่ระบุ'
        });
      } else {
        const studentLevel = d.level || '-';
        let studentRoom = d.room || '-';

        if (studentLevel !== '-' && studentLevel !== 'ครู/บุคลากร') {
          if (studentRoom !== '-' && !studentRoom.includes('/')) {
            studentRoom = `${studentLevel}/${studentRoom}`;
          }
        }

        globalStudents.push({
          id: docSnap.id,
          name: d.name || 'ไม่ระบุชื่อ',
          level: studentLevel,
          room: studentRoom
        });

        if (studentLevel !== '-') levels.add(studentLevel);
        if (studentRoom !== '-') {
          const rNum = studentRoom.includes('/')
            ? studentRoom.split('/')[1]
            : studentRoom;
          roomNums.add(rNum);
        }
      }
    });

    let lastUpdatedStr = 'ไม่ระบุ';
    if (latestUpdate) {
      lastUpdatedStr =
        latestUpdate.toLocaleString('th-TH', {
          day: '2-digit',
          month: 'short',
          year: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        }) + ' น.';
    }

    safeSetText(
      document.getElementById('statTotalStudents'),
      String(globalStudents.length)
    );

    const lastUpdatedBox = document.getElementById('lastUpdatedText');
    if (lastUpdatedBox) {
      lastUpdatedBox.innerHTML = `
        <div class="flex flex-col items-center justify-center w-full">
          <p class="text-xs text-mstPurple font-bold mb-1">นักเรียนในระบบทั้งหมด</p>
          <p class="text-3xl font-black text-mstDark">${globalStudents.length} <span class="text-sm font-bold text-mstPurple">คน</span></p>
          <p class="text-[11px] font-bold text-gray-500 mt-2">อัปเดตล่าสุด: ${escapeHTML(lastUpdatedStr)}</p>
        </div>
      `;
    }

    const levelSelect = document.getElementById('studentLevelFilter');
    const roomSelect = document.getElementById('studentRoomFilter');

    if (levelSelect) {
      levelSelect.innerHTML = '<option value="all">ทุกระดับชั้น</option>';
      Array.from(levels)
        .sort()
        .forEach((l) => {
          levelSelect.innerHTML += `<option value="${escapeHTML(l)}">${escapeHTML(l)}</option>`;
        });
    }

    if (roomSelect) {
      roomSelect.innerHTML = '<option value="all">ทุกห้องเรียน</option>';
      Array.from(roomNums)
        .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10))
        .forEach((r) => {
          if (r && !Number.isNaN(Number.parseInt(r, 10))) {
            roomSelect.innerHTML += `<option value="${escapeHTML(r)}">ห้อง ${escapeHTML(r)}</option>`;
          }
        });
    }

    const staffCountBox = document.getElementById('staffCountText');
    if (staffCountBox) {
      const activeStaff = globalStaff.filter((s) => s.status === 'active').length;
      const suspendedStaff = globalStaff.filter(
        (s) => s.status === 'suspended'
      ).length;

      staffCountBox.innerHTML = `
        <div class="flex flex-col items-center justify-center w-full">
          <p class="text-xs text-mstPurple font-bold mb-1">บุคลากรในระบบทั้งหมด</p>
          <p class="text-3xl font-black text-mstDark">${globalStaff.length} <span class="text-sm font-bold text-mstPurple">คน</span></p>
          <div class="flex items-center justify-center gap-3 mt-2">
            <span class="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200">ปกติ: ${activeStaff}</span>
            <span class="text-[11px] font-bold text-rose-600 bg-rose-50 px-2.5 py-0.5 rounded-lg border border-rose-200">ระงับ: ${suspendedStaff}</span>
          </div>
        </div>
      `;
    }

    const staffDeptSelect = document.getElementById('staffDeptFilter');
    if (staffDeptSelect) {
      const staffDepts = new Set(globalStaff.map((s) => s.dept));
      staffDeptSelect.innerHTML = '<option value="all">ทุกกลุ่มสาระ/หน่วยงาน</option>';
      Array.from(staffDepts)
        .sort()
        .forEach((d) => {
          if (d && d !== 'ไม่ระบุ') {
            staffDeptSelect.innerHTML += `<option value="${escapeHTML(d)}">${escapeHTML(d)}</option>`;
          }
        });
    }

    await loadCampaigns();
    checkSystemHealth();
    renderStudentTable();
    filterStaffTable();
  } catch {
    safeSetText(document.getElementById('lastUpdatedText'), 'โหลดข้อมูลผิดพลาด');
  }
}

function renderStudentTable(data = globalStudents) {
  const tbody = document.getElementById('studentTableBody');
  if (!tbody) return;

  if (!data || data.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="4" class="p-8 text-center text-gray-400 font-bold">ไม่พบข้อมูลนักเรียน</td></tr>';
    return;
  }

  tbody.innerHTML = data
    .slice(0, 100)
    .map((student) => {
      const roomDisplay = student.room.includes('/')
        ? student.room.split('/')[1]
        : student.room;
      const safeId = escapeHTML(student.id);
      return `
        <tr class="hover:bg-purple-50/40 border-b border-gray-50">
          <td class="p-3.5 font-mono font-bold text-mstPurple">${safeId}</td>
          <td class="p-3.5 font-bold text-gray-900">${escapeHTML(student.name)}</td>
          <td class="p-3.5 text-center font-semibold">${escapeHTML(student.level)}</td>
          <td class="p-3.5 text-center font-semibold">${escapeHTML(roomDisplay)}</td>
        </tr>
      `;
    })
    .join('');
}

function filterStudentsTable() {
  const searchKw = (
    document.getElementById('studentSearchInput')?.value || ''
  ).toLowerCase();
  const levelKw = document.getElementById('studentLevelFilter')?.value || 'all';
  const roomKw = document.getElementById('studentRoomFilter')?.value || 'all';

  const filteredData = globalStudents.filter((s) => {
    const matchSearch =
      s.id.toLowerCase().includes(searchKw) ||
      s.name.toLowerCase().includes(searchKw);
    const matchLevel = levelKw === 'all' || s.level === levelKw;
    const sRoomNum = s.room.includes('/') ? s.room.split('/')[1] : s.room;
    const matchRoom = roomKw === 'all' || sRoomNum === roomKw;
    return matchSearch && matchLevel && matchRoom;
  });

  renderStudentTable(filteredData);
}

// ==========================================
// 6. สรุปผลคะแนน & ส่งออกรายงาน Excel / PDF
// ==========================================
async function viewResults(campaignId) {
  const resultDiv = document.getElementById(`results_${campaignId}`);
  if (!resultDiv) return;
  if (!resultDiv.classList.contains('hidden')) {
    resultDiv.classList.add('hidden');
    return;
  }
  resultDiv.classList.remove('hidden');
  resultDiv.innerHTML =
    '<div class="text-center py-6 text-mstPurple font-bold text-xs animate-pulse">กำลังประมวลผลคะแนน...</div>';

  try {
    const docSnap = await getDoc(doc(db, 'campaigns', campaignId));
    if (!docSnap.exists()) {
      resultDiv.innerHTML =
        '<div class="text-center text-red-500 text-xs font-bold">ไม่พบข้อมูล</div>';
      return;
    }

    const data = docSnap.data();
    const safeId = escapeHTML(campaignId);
    const title = data.title;
    const stats = data.stats || { totalVotes: 0, votes: {}, byRoom: {} };
    const actualVotes = stats.votes || {};
    const totalVotes = Number(stats.totalVotes) || 0;
    const votedByRoomRaw = stats.byRoom || {};

    const eligibleByRoom = {};
    const levelOfRoomMapping = {};
    const allUsers = [...globalStudents, ...globalStaff];

    allUsers.forEach((s) => {
      if (isStudentEligible(data.allowed_voters, s)) {
        const r = s.room || 'ไม่ระบุ';
        eligibleByRoom[r] = (eligibleByRoom[r] || 0) + 1;
        levelOfRoomMapping[r] = s.level || 'อื่นๆ';
      }
    });

    const statsByLevel = {};
    Object.keys(eligibleByRoom)
      .sort((a, b) => a.localeCompare(b, 'th', { numeric: true }))
      .forEach((r) => {
        const level = levelOfRoomMapping[r] || 'อื่นๆ';
        if (!statsByLevel[level]) statsByLevel[level] = [];
        statsByLevel[level].push(r);
      });

    let resultHtml = `
      <div class="flex flex-wrap items-center justify-between gap-2 mb-5 border-b border-zinc-200 pb-3">
        <h4 class="font-extrabold text-zinc-950 text-sm sm:text-base">สรุปผลคะแนนอย่างเป็นทางการ</h4>
        <div class="flex gap-2">
          <button type="button" data-action="export-excel" data-id="${safeId}" class="text-xs font-bold bg-white hover:border-emerald-600 text-emerald-700 border border-zinc-200 px-3.5 py-1.5 rounded-full flex items-center gap-1.5 transition">
            <i class="fa-solid fa-file-excel"></i> ออกไฟล์ Excel
          </button>
          <button type="button" data-action="export-pdf" data-id="${safeId}" class="text-xs font-bold bg-white hover:border-red-600 text-red-700 border border-zinc-200 px-3.5 py-1.5 rounded-full flex items-center gap-1.5 transition">
            <i class="fa-solid fa-file-pdf"></i> บันทึก PDF
          </button>
        </div>
      </div>
      <div id="pdf-content-${safeId}" class="bg-white p-4 rounded-2xl border border-gray-100">
        <h2 class="text-center font-black text-lg text-mstPurple mb-5 hidden print-title">${escapeHTML(title)}</h2>
        <ul class="space-y-4 mb-6">
    `;

    const validVotes = [];
    Object.entries(actualVotes).forEach(([option, count]) => {
      if (
        option.trim().length > 0 &&
        typeof count === 'number' &&
        !Number.isNaN(count)
      ) {
        validVotes.push([option, count]);
      }
    });

    validVotes
      .sort((a, b) => b[1] - a[1])
      .forEach(([option, count], index) => {
        const percent =
          totalVotes === 0 ? 0 : Math.round((count / totalVotes) * 100);
        const barColor =
          index === 0 && count > 0
            ? 'bg-gradient-to-r from-mstPurple to-purple-500'
            : 'bg-gray-400';
        resultHtml += `
          <li>
            <div class="flex justify-between text-xs sm:text-sm mb-1.5">
              <span class="font-bold text-gray-800">${escapeHTML(option)}</span>
              <span class="font-black text-mstPurple">${count} คะแนน <span class="text-gray-400 font-normal ml-1">(${percent}%)</span></span>
            </div>
            <div class="w-full bg-gray-100 rounded-full h-2.5 overflow-hidden">
              <div class="${barColor} h-2.5 rounded-full transition-all duration-700" style="width: ${percent}%"></div>
            </div>
          </li>
        `;
      });

    resultHtml += `</ul><div class="bg-purple-50 p-3.5 rounded-xl text-center font-black text-xs sm:text-sm text-mstPurple">จำนวนผู้ใช้สิทธิ์ทั้งหมด: ${totalVotes} คน</div>`;

    Object.keys(statsByLevel)
      .sort()
      .forEach((level) => {
        resultHtml += `
          <div class="mt-6 pt-4 page-break-section">
            <h4 class="font-black text-xs sm:text-sm text-gray-800 mb-3 bg-gray-50 p-2 rounded-xl text-center">สถิติการใช้สิทธิ์ ${escapeHTML(level)}</h4>
            <div class="rounded-xl border border-gray-200 overflow-hidden">
              <table class="w-full text-xs text-left border-collapse">
                <thead class="bg-gray-100"><tr class="text-gray-600"><th class="p-2.5 border-b">สังกัด</th><th class="p-2.5 border-b text-center">มีสิทธิ์ (คน)</th><th class="p-2.5 border-b text-center">มาโหวต</th><th class="p-2.5 border-b text-center">%</th></tr></thead>
                <tbody>
        `;
        statsByLevel[level].forEach((r) => {
          const eligible = eligibleByRoom[r];
          const safeRoomKey = r.replace(/[/.]/g, '_');
          const voted = Number(votedByRoomRaw[safeRoomKey]) || 0;
          const pct = eligible > 0 ? Math.round((voted / eligible) * 100) : 0;
          const pctColor =
            pct === 100
              ? 'text-emerald-600'
              : pct >= 50
                ? 'text-blue-600'
                : 'text-rose-500';
          const cleanRoomForDisplay =
            level === 'ครู/บุคลากร'
              ? r
              : r.includes('/')
                ? 'ห้อง ' + r.split('/')[1]
                : r;
          resultHtml += `<tr class="hover:bg-gray-50"><td class="p-2.5 border-b font-bold text-gray-700">${escapeHTML(cleanRoomForDisplay)}</td><td class="p-2.5 border-b text-center">${eligible}</td><td class="p-2.5 border-b text-center font-black text-gray-900">${voted}</td><td class="p-2.5 border-b text-center font-bold ${pctColor}">${pct}%</td></tr>`;
        });

        const totalLevelEligible = statsByLevel[level].reduce(
          (sum, r) => sum + eligibleByRoom[r],
          0
        );
        const totalLevelVoted = statsByLevel[level].reduce(
          (sum, r) =>
            sum + (Number(votedByRoomRaw[r.replace(/[/.]/g, '_')]) || 0),
          0
        );
        const totalLevelPct =
          totalLevelEligible > 0
            ? Math.round((totalLevelVoted / totalLevelEligible) * 100)
            : 0;

        resultHtml += `
                  <tr class="bg-purple-50 font-black"><td class="p-2.5 text-mstPurple">รวม ${escapeHTML(level)}</td><td class="p-2.5 text-center text-mstPurple">${totalLevelEligible}</td><td class="p-2.5 text-center text-mstPurple">${totalLevelVoted}</td><td class="p-2.5 text-center text-mstPurple">${totalLevelPct}%</td></tr>
                </tbody></table>
            </div>
          </div>`;
      });

    resultHtml += `</div>
      <div class="mt-4 text-center">
        <button type="button" data-action="close-results" data-id="${safeId}" class="bg-gray-200 hover:bg-gray-300 text-gray-700 px-5 py-2 rounded-xl text-xs font-bold transition">ปิดหน้าต่างผลคะแนน</button>
      </div>
    `;
    resultDiv.innerHTML = resultHtml;
  } catch {
    resultDiv.innerHTML =
      '<div class="text-center py-4 text-red-500 font-bold text-xs">เกิดข้อผิดพลาดในการโหลดผลคะแนน</div>';
  }
}

async function exportExcel(campaignId) {
  try {
    window.Swal?.fire({
      title: 'กำลังสร้างไฟล์ Excel...',
      allowOutsideClick: false,
      customClass: { popup: 'swal-glass' },
      didOpen: () => window.Swal.showLoading()
    });
    const docSnap = await getDoc(doc(db, 'campaigns', campaignId));
    if (docSnap.exists() && window.XLSX) {
      const data = docSnap.data();
      const safeTitle = String(data.title || 'Report').replace(
        /[/\\?%*:|"<>]/g,
        '-'
      );
      const wb = window.XLSX.utils.book_new();

      const stats = data.stats || { totalVotes: 0, votes: {}, byRoom: {} };
      const actualVotes = stats.votes || {};
      const totalVotes = Number(stats.totalVotes) || 0;
      const votedByRoomRaw = stats.byRoom || {};

      const eligibleByRoom = {};
      const levelOfRoomMapping = {};
      const allUsers = [...globalStudents, ...globalStaff];

      allUsers.forEach((s) => {
        if (isStudentEligible(data.allowed_voters, s)) {
          const r = s.room || 'ไม่ระบุ';
          eligibleByRoom[r] = (eligibleByRoom[r] || 0) + 1;
          levelOfRoomMapping[r] = s.level || 'อื่นๆ';
        }
      });

      const validVotes = [];
      Object.entries(actualVotes).forEach(([option, count]) => {
        if (
          option.trim().length > 0 &&
          typeof count === 'number' &&
          !Number.isNaN(count)
        ) {
          validVotes.push([option, count]);
        }
      });

      const summaryData = [
        ['หัวข้อการลงคะแนน:', data.title],
        [''],
        ['--- สรุปคะแนนผู้สมัคร ---', '', ''],
        ['ตัวเลือก / ผู้สมัคร', 'คะแนนโหวต (คน)', 'เปอร์เซ็นต์ (%)']
      ];
      validVotes
        .sort((a, b) => b[1] - a[1])
        .forEach(([option, count]) => {
          const percent =
            totalVotes === 0 ? 0 : ((count / totalVotes) * 100).toFixed(2);
          summaryData.push([option, count, percent + '%']);
        });
      summaryData.push(['', '', '']);
      summaryData.push(['รวมผู้ใช้สิทธิ์ทั้งหมด', totalVotes, '100%']);
      window.XLSX.utils.book_append_sheet(
        wb,
        window.XLSX.utils.aoa_to_sheet(summaryData),
        'สรุปผลโหวต'
      );

      const statsByLevel = {};
      Object.keys(eligibleByRoom)
        .sort((a, b) => a.localeCompare(b, 'th', { numeric: true }))
        .forEach((r) => {
          const level = levelOfRoomMapping[r] || 'อื่นๆ';
          if (!statsByLevel[level]) statsByLevel[level] = [];
          statsByLevel[level].push(r);
        });

      Object.keys(statsByLevel)
        .sort()
        .forEach((level) => {
          const col1Text =
            level === 'ครู/บุคลากร' ? 'หน่วยงาน/กลุ่มสาระ' : 'ห้องเรียน';
          const levelData = [
            [`สถิติการใช้สิทธิ์ ${level}`],
            [
              col1Text,
              'จำนวนผู้มีสิทธิ์ (คน)',
              'มาใช้สิทธิ์ (คน)',
              'คิดเป็นเปอร์เซ็นต์ (%)'
            ]
          ];
          let totalLevelEligible = 0;
          let totalLevelVoted = 0;

          statsByLevel[level].forEach((r) => {
            const eligible = eligibleByRoom[r];
            const safeRoomKey = r.replace(/[/.]/g, '_');
            const voted = Number(votedByRoomRaw[safeRoomKey]) || 0;
            const pct =
              eligible > 0 ? ((voted / eligible) * 100).toFixed(2) : 0;
            totalLevelEligible += eligible;
            totalLevelVoted += voted;
            const cleanRoomForDisplay =
              level === 'ครู/บุคลากร'
                ? r
                : r.includes('/')
                  ? 'ห้อง ' + r.split('/')[1]
                  : r;
            levelData.push([cleanRoomForDisplay, eligible, voted, pct + '%']);
          });

          const totalPct =
            totalLevelEligible > 0
              ? ((totalLevelVoted / totalLevelEligible) * 100).toFixed(2)
              : 0;
          levelData.push(['', '', '', '']);
          levelData.push([
            `รวม ${level}`,
            totalLevelEligible,
            totalLevelVoted,
            totalPct + '%'
          ]);
          window.XLSX.utils.book_append_sheet(
            wb,
            window.XLSX.utils.aoa_to_sheet(levelData),
            `สถิติ_${level.replace(/[/]/g, '_')}`
          );
        });

      window.XLSX.writeFile(wb, `ผลโหวต_${safeTitle}.xlsx`);
      window.Swal?.close();
    }
  } catch {
    window.Swal?.fire({
      icon: 'error',
      title: 'ผิดพลาด',
      text: 'สร้างไฟล์ Excel ไม่สำเร็จ',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  }
}

async function exportPDF(campaignId) {
  try {
    window.Swal?.fire({
      title: 'กำลังสร้างไฟล์ PDF...',
      allowOutsideClick: false,
      customClass: { popup: 'swal-glass' },
      didOpen: () => window.Swal.showLoading()
    });
    const docSnap = await getDoc(doc(db, 'campaigns', campaignId));
    let title = 'รายงานผลคะแนน';
    if (docSnap.exists()) {
      title = String(docSnap.data().title || title).replace(
        /[/\\?%*:|"<>]/g,
        '-'
      );
    }
    const element = document.getElementById(`pdf-content-${campaignId}`);
    if (!element || typeof window.html2pdf !== 'function') return;

    element.querySelector('.print-title')?.classList.remove('hidden');
    const opt = {
      margin: 10,
      filename: `ผลโหวต_${title}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'] }
    };
    window
      .html2pdf()
      .set(opt)
      .from(element)
      .save()
      .then(() => {
        element.querySelector('.print-title')?.classList.add('hidden');
        window.Swal?.close();
      });
  } catch {
    window.Swal?.fire({
      icon: 'error',
      title: 'ผิดพลาด',
      text: 'บันทึก PDF ไม่สำเร็จ',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
  }
}

async function checkSystemHealth() {
  const statusEl = document.getElementById('systemHealthStatus');
  const msgEl = document.getElementById('systemHealthMsg');
  if (!statusEl || !msgEl) return;

  if (!navigator.onLine) {
    statusEl.innerHTML =
      '<span class="w-3 h-3 rounded-full bg-red-500"></span><span class="font-bold text-red-600 text-sm">ออฟไลน์</span>';
    safeSetText(msgEl, 'คุณไม่ได้เชื่อมต่ออินเทอร์เน็ต');
    return;
  }

  try {
    const startTime = Date.now();
    await getDocs(query(collection(db, 'campaigns'), limit(1)));
    const latency = Date.now() - startTime;

    statusEl.innerHTML = `<span class="w-3 h-3 rounded-full bg-emerald-500 animate-pulse"></span><span class="font-black text-emerald-600 text-sm">ปกติ (${latency}ms)</span>`;
    safeSetText(
      msgEl,
      `เชื่อมต่อฐานข้อมูลเสถียร • นักเรียน ${globalStudents.length} คน`
    );
  } catch {
    statusEl.innerHTML =
      '<span class="w-3 h-3 rounded-full bg-red-500"></span><span class="font-bold text-red-600 text-sm">เชื่อมต่อล้มเหลว</span>';
    safeSetText(msgEl, 'ไม่สามารถเชื่อมต่อฐานข้อมูล Firebase ได้');
  }
}

// =====================================
// 7. ระบบจัดการบุคลากร (Staff Management)
// =====================================
function renderStaffTable(data = globalStaff) {
  const tbody = document.getElementById('staffTableBody');
  if (!tbody) return;

  if (!data || data.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="4" class="p-8 text-center text-gray-400 font-bold">ยังไม่มีข้อมูลบุคลากรในระบบ</td></tr>';
    return;
  }

  tbody.innerHTML = data
    .map((staff) => {
      const safeId = escapeHTML(staff.id);
      const isSuspended = staff.status === 'suspended';
      const statusBadge = isSuspended
        ? '<span class="bg-red-100 text-red-600 px-3 py-1 rounded-full text-[11px] font-bold">ระงับใช้งาน</span>'
        : '<span class="bg-emerald-100 text-emerald-700 px-3 py-1 rounded-full text-[11px] font-bold">ปกติ</span>';

      return `
        <tr class="hover:bg-purple-50/40 border-b border-gray-50 ${
          isSuspended ? 'bg-red-50/30' : ''
        }">
          <td class="p-3.5 font-mono font-bold text-mstPurple">${safeId}</td>
          <td class="p-3.5 font-bold text-gray-900">${escapeHTML(staff.name)}</td>
          <td class="p-3.5 font-semibold text-gray-700">${escapeHTML(staff.dept)}</td>
          <td class="p-3.5 text-center">${statusBadge}</td>
        </tr>
      `;
    })
    .join('');
}

function filterStaffTable() {
  const searchKw = (
    document.getElementById('staffSearchInput')?.value || ''
  ).toLowerCase();
  const deptKw = document.getElementById('staffDeptFilter')?.value || 'all';
  const statusKw = document.getElementById('staffStatusFilter')?.value || 'all';

  const filteredData = globalStaff.filter((s) => {
    const matchSearch =
      s.id.toLowerCase().includes(searchKw) ||
      s.name.toLowerCase().includes(searchKw);
    const matchDept = deptKw === 'all' || s.dept === deptKw;
    const matchStatus = statusKw === 'all' || s.status === statusKw;
    return matchSearch && matchDept && matchStatus;
  });

  renderStaffTable(filteredData);
}

window.addEventListener(
  'error',
  (e) => {
    const el = e.target;
    if (el && el.tagName === 'IMG' && !el.dataset.fallbackApplied) {
      el.dataset.fallbackApplied = 'true';
      el.src = '/logo.webp';
    }
  },
  true
);

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initCustomDropdownEngine();
  renderRoomCheckboxes();

  // ผูกปุ่มสลับแท็บทั้ง Desktop Sidebar และ Mobile Bottom Nav
  document.getElementById('desktopSidebarNav')?.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('button[data-tab]');
    if (tabBtn) switchTab(tabBtn.dataset.tab);
  });
  document.getElementById('mobileBottomNav')?.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('button[data-tab]');
    if (tabBtn) switchTab(tabBtn.dataset.tab);
  });

  document.getElementById('logoutBtn')?.addEventListener('click', handleLogout);
  document
    .getElementById('mobileLogoutBtn')
    ?.addEventListener('click', handleLogout);

  // ปุ่มเมนูด่วนใน Dashboard
  document
    .getElementById('btnQuickCreateCampaign')
    ?.addEventListener('click', () => {
      switchTab('campaigns');
      setTimeout(showCreateForm, 100);
    });
  document
    .getElementById('btnQuickGoStudents')
    ?.addEventListener('click', () => switchTab('students'));

  // ปุ่มจัดการฟอร์ม Campaign
  document
    .getElementById('btnShowCreateForm')
    ?.addEventListener('click', showCreateForm);
  document
    .getElementById('btnHideCreateForm')
    ?.addEventListener('click', hideCreateForm);

  document
    .getElementById('voterTargetType')
    ?.addEventListener('change', (e) => {
      document.getElementById('customLevelContainer')?.classList.add('hidden');
      document.getElementById('customRoomContainer')?.classList.add('hidden');
      document.getElementById('customDeptContainer')?.classList.add('hidden');

      if (e.target.value === 'custom_level') {
        document
          .getElementById('customLevelContainer')
          ?.classList.remove('hidden');
      }
      if (e.target.value === 'custom_room') {
        document
          .getElementById('customRoomContainer')
          ?.classList.remove('hidden');
      }
      if (e.target.value === 'custom_dept') {
        document
          .getElementById('customDeptContainer')
          ?.classList.remove('hidden');
      }
    });

  const optionsContainer = document.getElementById('optionsContainer');
  optionsContainer?.addEventListener('click', (e) => {
    const rmOptBtn = e.target.closest('button[data-action="remove-option"]');
    if (rmOptBtn) {
      rmOptBtn.closest('.option-group')?.remove();
      updateOptionNumbers();
      return;
    }
    const trigUpBtn = e.target.closest('button[data-action="trigger-upload"]');
    if (trigUpBtn) {
      const fileInput = trigUpBtn
        .closest('.image-upload-wrapper')
        ?.querySelector('.opt-img-file');
      fileInput?.click();
      return;
    }
    const rmImgBtn = e.target.closest('button[data-action="remove-image"]');
    if (rmImgBtn) {
      removeImage(rmImgBtn);
    }
  });

  optionsContainer?.addEventListener('change', (e) => {
    const fileInput = e.target.closest('.opt-img-file');
    if (fileInput) {
      handleImageUpload(fileInput);
    }
  });

  document.getElementById('addOptionBtn')?.addEventListener('click', () => {
    if (!optionsContainer) return;
    const currentCount = document.querySelectorAll('.option-group').length;
    const div = document.createElement('div');
    div.className =
      'option-group bg-white p-4 rounded-xl border border-gray-200 shadow-2xs relative group mt-3 fade-in';
    div.innerHTML = getOptionTemplate('', '', currentCount + 1);
    optionsContainer.appendChild(div);
    setTimeout(() => {
      div.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  });

  document.getElementById('bulkAddBtn')?.addEventListener('click', () => {
    window.Swal?.fire({
      title: 'นำเข้าตัวเลือกจาก Excel',
      html: '<textarea id="bulkPasteArea" class="w-full h-40 p-3 border border-gray-300 rounded-xl text-xs" placeholder="นาย ก [Tab] https://..."></textarea>',
      showCancelButton: true,
      confirmButtonText: 'นำเข้าข้อมูล',
      cancelButtonText: 'ยกเลิก',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' },
      preConfirm: () => document.getElementById('bulkPasteArea')?.value || ''
    }).then((result) => {
      if (result.isConfirmed && result.value && optionsContainer) {
        let addedCount = 0;
        result.value.split('\n').forEach((line) => {
          const cols = line.split('\t');
          const name = cols[0]?.trim();
          const img = cols[1]?.trim() || '';
          if (name) {
            const currentCount =
              document.querySelectorAll('.option-group').length;
            const div = document.createElement('div');
            div.className =
              'option-group bg-white p-4 rounded-xl border border-gray-200 shadow-2xs relative group mt-3';
            div.innerHTML = getOptionTemplate(name, img, currentCount + 1);
            optionsContainer.appendChild(div);
            addedCount++;
          }
        });
        if (addedCount > 0) {
          optionsContainer.querySelectorAll('.option-group').forEach((g) => {
            if ((g.querySelector('.opt-name')?.value || '').trim() === '') {
              g.remove();
            }
          });
          updateOptionNumbers();
          window.Swal?.fire({
            icon: 'success',
            title: 'สำเร็จ',
            text: `นำเข้า ${addedCount} รายการ`,
            confirmButtonColor: '#4C1D95',
            customClass: { popup: 'swal-glass' }
          });
        }
      }
    });
  });

  document
    .getElementById('createCampaignForm')
    ?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editingId = document.getElementById('editingId')?.value || '';
      const payload = {
        title: (document.getElementById('title')?.value || '').trim(),
        description: (document.getElementById('desc')?.value || '').trim(),
        startTime: document.getElementById('startTime')?.value || null,
        endTime: document.getElementById('endTime')?.value || null,
        maxVotes:
          Number.parseInt(document.getElementById('maxVotes')?.value || '1', 10) ||
          1,
        hideScoresUntilClosed: Boolean(
          document.getElementById('hideScoresUntilClosed')?.checked
        ),
        allowed_voters: {
          type: document.getElementById('voterTargetType')?.value || 'all',
          values: []
        }
      };

      if (payload.allowed_voters.type === 'custom_level') {
        payload.allowed_voters.values = Array.from(
          document.querySelectorAll("input[name='targetLevel']:checked")
        ).map((cb) => cb.value);
        if (!payload.allowed_voters.values.length) {
          window.Swal?.fire({
            icon: 'warning',
            title: 'แจ้งเตือน',
            text: 'เลือกระดับชั้นอย่างน้อย 1 ระดับ',
            confirmButtonColor: '#4C1D95',
            customClass: { popup: 'swal-glass' }
          });
          return;
        }
      } else if (payload.allowed_voters.type === 'custom_room') {
        payload.allowed_voters.values = Array.from(
          document.querySelectorAll("input[name='targetRoom']:checked")
        ).map((cb) => cb.value);
        if (!payload.allowed_voters.values.length) {
          window.Swal?.fire({
            icon: 'warning',
            title: 'แจ้งเตือน',
            text: 'ระบุห้องเรียนอย่างน้อย 1 ห้อง',
            confirmButtonColor: '#4C1D95',
            customClass: { popup: 'swal-glass' }
          });
          return;
        }
      } else if (payload.allowed_voters.type === 'custom_dept') {
        payload.allowed_voters.values = Array.from(
          document.querySelectorAll("input[name='targetDept']:checked")
        ).map((cb) => cb.value);
        if (!payload.allowed_voters.values.length) {
          window.Swal?.fire({
            icon: 'warning',
            title: 'แจ้งเตือน',
            text: 'ระบุกลุ่มสาระ/หน่วยงานอย่างน้อย 1 กลุ่ม',
            confirmButtonColor: '#4C1D95',
            customClass: { popup: 'swal-glass' }
          });
          return;
        }
      }

      const optionsData = [];
      const initialVotes = {};

      document.querySelectorAll('.option-group').forEach((group, index) => {
        let name = (group.querySelector('.opt-name')?.value || '').trim();
        if (!name) {
          name = 'MST ' + String(index + 1).padStart(2, '0');
        }
        optionsData.push({
          name,
          image: (group.querySelector('.opt-img')?.value || '').trim()
        });
        initialVotes[name] = 0;
      });

      initialVotes['ไม่ประสงค์ลงคะแนน'] = 0;

      if (optionsData.length < 2) {
        window.Swal?.fire({
          icon: 'error',
          title: 'ผิดพลาด',
          text: 'ต้องมีอย่างน้อย 2 ตัวเลือก',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        return;
      }
      payload.options = optionsData;

      window.Swal?.fire({
        title: 'กำลังบันทึก...',
        allowOutsideClick: false,
        customClass: { popup: 'swal-glass' },
        didOpen: () => window.Swal.showLoading()
      });

      try {
        if (editingId) {
          const campRef = doc(db, 'campaigns', editingId);
          const oldData = (await getDoc(campRef)).data() || {};
          const oldStats = oldData.stats || {
            totalVotes: 0,
            votes: {},
            byRoom: {}
          };

          optionsData.forEach((opt) => {
            if (oldStats.votes[opt.name] === undefined) {
              oldStats.votes[opt.name] = 0;
            }
          });
          if (oldStats.votes['ไม่ประสงค์ลงคะแนน'] === undefined) {
            oldStats.votes['ไม่ประสงค์ลงคะแนน'] = 0;
          }

          payload.stats = oldStats;
          await updateDoc(campRef, payload);
        } else {
          payload.status = 'open';
          payload.createdAt = serverTimestamp();
          payload.stats = { totalVotes: 0, votes: initialVotes, byRoom: {} };
          await addDoc(collection(db, 'campaigns'), payload);
        }
        window.Swal?.fire({
          icon: 'success',
          title: 'สำเร็จ',
          text: 'บันทึกข้อมูลเรียบร้อยแล้ว',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        hideCreateForm();
        await loadCampaigns();
      } catch (error) {
        window.Swal?.fire({
          icon: 'error',
          title: 'ผิดพลาดจาก Firebase',
          text: translateFirebaseError(error),
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
      }
    });

  document.getElementById('adminSearchInput')?.addEventListener('input', (e) => {
    const kw = (e.target.value || '').toLowerCase();
    renderCampaignListItems(
      allAdminCampaigns.filter((c) =>
        (c.title || '').toLowerCase().includes(kw)
      )
    );
  });

  document.getElementById('campaignList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;

    if (action === 'view-results') viewResults(id);
    else if (action === 'edit-campaign') editCampaign(id);
    else if (action === 'toggle-status') toggleStatus(id, btn.dataset.status);
    else if (action === 'delete-campaign') deleteCampaign(id);
    else if (action === 'export-excel') exportExcel(id);
    else if (action === 'export-pdf') exportPDF(id);
    else if (action === 'close-results') {
      document.getElementById(`results_${id}`)?.classList.add('hidden');
    }
  });

  // ตัวกรองตารางนักเรียน (อ่านอย่างเดียว)
  document
    .getElementById('studentSearchInput')
    ?.addEventListener('input', filterStudentsTable);
  document
    .getElementById('studentLevelFilter')
    ?.addEventListener('change', filterStudentsTable);
  document
    .getElementById('studentRoomFilter')
    ?.addEventListener('change', filterStudentsTable);

  // ตัวกรองตารางบุคลากร (อ่านอย่างเดียว)
  document
    .getElementById('staffSearchInput')
    ?.addEventListener('input', filterStaffTable);
  document
    .getElementById('staffDeptFilter')
    ?.addEventListener('change', filterStaffTable);
  document
    .getElementById('staffStatusFilter')
    ?.addEventListener('change', filterStaffTable);

  // ฟังก์ชันซิงค์ข้อมูลนักเรียนและครูจากฐานข้อมูลกลาง (ใช้ร่วมกันทั้งแท็บนักเรียนและบุคลากร)
  const triggerSyncFromCoreDB = async () => {
    const cf = await window.Swal?.fire({
      icon: 'question',
      title: 'ซิงค์จากศูนย์ฐานข้อมูลบุคคลกลาง?',
      text: 'ระบบจะอัปเดตรายชื่อนักเรียน ม.1–ม.6 และเก็บตกรายชื่อครูที่ผูกผ่าน LINE โดยไม่ทับสถานะระงับสิทธิ์เดิม',
      showCancelButton: true,
      confirmButtonColor: '#4C1D95',
      confirmButtonText: 'ซิงค์ทันที',
      cancelButtonText: 'ยกเลิก',
      customClass: { popup: 'swal-glass' }
    });
    if (!cf?.isConfirmed) return;

    window.Swal?.fire({
      title: 'กำลังซิงค์ข้อมูลจากฐานข้อมูลกลาง...',
      allowOutsideClick: false,
      customClass: { popup: 'swal-glass' },
      didOpen: () => window.Swal.showLoading()
    });

    try {
      const callEvAdmin = async (payload) => {
        const idToken = await auth.currentUser?.getIdToken();
        const r = await fetch(`${ENV_CONFIG.ENDPOINTS.EVOTING}&t=${Date.now()}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken || ''}`
          },
          body: JSON.stringify(payload)
        });
        return r.json();
      };

      const setProgressTitle = (txt) => {
        const el = window.Swal?.getTitle();
        if (el) el.textContent = txt;
      };

      setProgressTitle('1/3 กำลังดึงรายชื่อจากฐานข้อมูลกลาง...');
      const listRes = await callEvAdmin({ action: 'getCoreStudentsForEvoting' });
      if (listRes?.status !== 'success' || !Array.isArray(listRes.students) || listRes.students.length === 0) {
        throw new Error(listRes?.message || 'ไม่พบรายชื่อนักเรียนในฐานข้อมูลกลาง (Students_All)');
      }

      const students = listRes.students;
      const CHUNK_SIZE = 350;
      for (let i = 0; i < students.length; i += CHUNK_SIZE) {
        const chunk = students.slice(i, i + CHUNK_SIZE);
        const done = Math.min(i + chunk.length, students.length);
        setProgressTitle(`2/3 กำลังซิงค์เข้า E-Voting (${done.toLocaleString()} / ${students.length.toLocaleString()} คน)...`);
        const bRes = await callEvAdmin({ action: 'syncEvotingStudentsBatch', students: chunk });
        if (bRes?.status !== 'success') throw new Error(bRes?.message || 'ซิงค์รายชื่อไม่สำเร็จ');
      }

      setProgressTitle('3/3 กำลังเคลียร์รายชื่อที่จบการศึกษาแล้ว...');
      const finRes = await callEvAdmin({
        action: 'finalizeEvotingStudentsSync',
        validIds: students.map((s) => s.std_id)
      });
      const deletedCount = Number(finRes?.deleted || 0);

      await checkStudentCount();
      window.Swal?.fire({
        icon: 'success',
        title: 'ซิงค์ข้อมูลสำเร็จ',
        text: `ซิงค์รายชื่อนักเรียนเข้า E-Voting ครบ ${students.length.toLocaleString()} คน (ลบรายชื่อตกค้าง ${deletedCount.toLocaleString()} คน)`,
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    } catch (err) {
      window.Swal?.fire({
        icon: 'error',
        title: 'เชื่อมต่อไม่สำเร็จ',
        text: err.message,
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
    }
  };

  document
    .getElementById('btnSyncEvotingFromCore')
    ?.addEventListener('click', triggerSyncFromCoreDB);
  document
    .getElementById('btnSyncEvotingFromCoreStaff')
    ?.addEventListener('click', triggerSyncFromCoreDB);

  // ตรวจสอบสถานะการเข้าสู่ระบบของแอดมิน (รองรับ Auto-SSO จาก admin.mstcouncil.org)
  let attemptedAdminSsoBridge = false;
  onAuthStateChanged(auth, async (user) => {
    const blocker = document.getElementById('auth-blocker');
    const adminList = EVOTING_CONSTANTS.ADMIN_EMAILS || [EVOTING_CONSTANTS.ADMIN_EMAIL];
    const currentEmail = String(user?.email || '').trim().toLowerCase();

    if (!user) {
      const ssoToken = AdminSSO.getToken();
      if (ssoToken && !attemptedAdminSsoBridge) {
        attemptedAdminSsoBridge = true;
        try {
          await signInWithCredential(auth, GoogleAuthProvider.credential(ssoToken));
          return;
        } catch {
          // หาก Firebase ใช้ OAuth Client แยก ให้แสดงปุ่มล็อกอินตามปกติ
        }
      }
      showAuthError(
        'สำหรับผู้ดูแลระบบ',
        'กรุณาเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบที่ได้รับอนุญาต (@mst.ac.th)'
      );
    } else if (!adminList.includes(currentEmail)) {
      const currentAccountLabel = user.email
        ? `(${user.email})`
        : '(บัญชีผู้โหวต/LINE)';
      showAuthError(
        'จำเป็นต้องใช้สิทธิ์แอดมิน',
        `ขณะนี้คุณล็อกอินด้วย ${currentAccountLabel} ซึ่งไม่มีสิทธิ์ผู้ดูแลระบบ`
      );
    } else {
      if (blocker) {
        if (window.MstscLoader?.bloomHide) {
          window.MstscLoader.bloomHide(blocker);
        } else {
          blocker.classList.add('hidden');
        }
      }
      safeSetText(document.getElementById('adminEmail'), user.email);
      checkStudentCount();
    }
  });

  setInterval(checkSystemHealth, 300000);
});