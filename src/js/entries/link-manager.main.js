/**
 * @file link-manager.main.js
 * @description Entry Point สำหรับระบบบริหารจัดการลิงก์และ QR Code (/link-manager/index.html)
 * ปราศจาก Inline Event Handlers และป้องกัน DOM XSS 100%
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { ApiClient } from '../services/api.client.js';
import { AdminSSO } from '../services/admin-sso.service.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import { resolveDefaultAvatar } from '../utils/default-avatar.js';
import {
  printSecurityConsoleWarning,
  parseJwtPayload,
  isJwtExpired,
  initWebViewGuard,
  copyWithFeedback
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const PORTAL_API_URL = ENV_CONFIG.ENDPOINTS.PORTAL;
const LINK_PROFILE_KEY = ENV_CONFIG.STORAGE_KEYS.LINK_PROFILE_KEY;
const LEGACY_EMAIL_KEY = ENV_CONFIG.STORAGE_KEYS.LEGACY_LINK_EMAIL_KEY;
const SHORT_DOMAIN = ENV_CONFIG.SHORT_LINK_DOMAIN || 'go.mstcouncil.org';

let allLinksData = [];
let editingOriginalId = null;
let currentUser = {
  email: '',
  name: '',
  picture: '',
  idToken: ''
};
let activeQrModalConfig = {
  qrDataUrl: '',
  bottomText: '',
  fileName: 'MSTSC_QR.png'
};

function forceBounceToLinkLogin(msg) {
  AdminSSO.clearSession();
  sessionStorage.removeItem(LINK_PROFILE_KEY);
  localStorage.removeItem(LINK_PROFILE_KEY);
  localStorage.removeItem(LEGACY_EMAIL_KEY);
  currentUser = { email: '', name: '', picture: '', idToken: '' };
  document.getElementById('appWorkspace')?.classList.add('hidden');
  document.getElementById('loginOverlay')?.classList.remove('hidden');
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: msg || 'กรุณาเข้าสู่ระบบด้วยอีเมล @mst.ac.th ใหม่อีกครั้ง',
    confirmButtonColor: '#4C1D95',
    customClass: { popup: 'rounded-[2rem]' }
  });
}

async function portalApi(payload) {
  if (!currentUser.idToken || isJwtExpired(currentUser.idToken)) {
    forceBounceToLinkLogin();
    return { status: 'error', isSessionExpired: true };
  }

  const { httpStatus, data } = await ApiClient.postGateway(
    PORTAL_API_URL,
    payload,
    { idToken: currentUser.idToken }
  );

  if (
    httpStatus === 401 ||
    data?.isSessionExpired ||
    (data?.message && String(data.message).includes('เซสชันหมดอายุ'))
  ) {
    forceBounceToLinkLogin(data?.message);
    return { ...data, isSessionExpired: true };
  }
  return data;
}

function switchToolMode(mode) {
  const isShorten = mode === 'shorten';
  document.getElementById('shortenModeBox')?.classList.toggle('hidden', !isShorten);
  document.getElementById('qrOnlyModeBox')?.classList.toggle('hidden', isShorten);

  const btnShorten = document.getElementById('tabModeShorten');
  const btnQrOnly = document.getElementById('tabModeQrOnly');

  if (btnShorten) {
    btnShorten.className = isShorten
      ? 'py-2 rounded-full bg-zinc-950 text-white transition flex items-center justify-center gap-1.5 cursor-pointer'
      : 'py-2 rounded-full text-zinc-600 hover:text-zinc-950 transition flex items-center justify-center gap-1.5 cursor-pointer';
  }
  if (btnQrOnly) {
    btnQrOnly.className = !isShorten
      ? 'py-2 rounded-full bg-zinc-950 text-white transition flex items-center justify-center gap-1.5 cursor-pointer'
      : 'py-2 rounded-full text-zinc-600 hover:text-zinc-950 transition flex items-center justify-center gap-1.5 cursor-pointer';
  }
}

window.handleLinkUserLogin = async (response) => {
  try {
    const session = AdminSSO.saveToken(response?.credential);
    await verifyAndInitLinkManager({
      email: session.email,
      name: session.name,
      picture: session.picture,
      idToken: session.idToken
    });
  } catch (err) {
    window.Swal?.fire({
      icon: 'error',
      title: 'ผิดพลาด',
      text: err?.message || 'ไม่สามารถอ่านข้อมูลบัญชี Google ได้'
    });
  }
};

async function verifyAndInitLinkManager(profile) {
  window.Swal?.fire({
    title: 'ตรวจสอบสิทธิ์ความปลอดภัย',
    text: 'กำลังเชื่อมต่อฐานข้อมูลสภานักเรียน...',
    allowOutsideClick: false,
    didOpen: () => window.Swal.showLoading()
  });

  try {
    currentUser = {
      email: profile.email || '',
      name: profile.name || (profile.email ? profile.email.split('@')[0] : 'User'),
      picture: '',
      idToken: profile.idToken || ''
    };

    const res = await portalApi({
      action: 'initLinkManager',
      email: currentUser.email,
      creatorName: currentUser.name,
      creatorPic: ''
    });

    if (!res || res.isSessionExpired) return;
    window.Swal?.close();

    if (res.status === 'success') {
      if (res.userProfile) {
        currentUser.name = res.userProfile.name || currentUser.name;
        currentUser.picture = res.userProfile.officialPhotoUrl || '';
      }
      sessionStorage.setItem(LINK_PROFILE_KEY, JSON.stringify(currentUser));
      localStorage.removeItem(LINK_PROFILE_KEY);
      localStorage.removeItem(LEGACY_EMAIL_KEY);

      document.getElementById('loginOverlay')?.classList.add('hidden');
      document.getElementById('appWorkspace')?.classList.remove('hidden');
      safeSetText(document.getElementById('adminUserName'), currentUser.name);
      safeSetText(document.getElementById('adminUserRole'), res.role || 'Member');

      const rawPic = String(currentUser.picture || '').trim();
      const safePic =
        (/^https?:\/\//i.test(rawPic) || rawPic.startsWith('/api/media')) &&
        !/googleusercontent\.com/i.test(rawPic)
          ? rawPic
          : '';
      const fallbackAvatar = resolveDefaultAvatar({
        prefix: res.userProfile?.prefix,
        fullName: currentUser.name,
        level: res.role
      });
      const avatarEl = document.getElementById('adminUserAvatar');
      if (avatarEl) {
        avatarEl.onerror = () => {
          avatarEl.onerror = null;
          avatarEl.src = fallbackAvatar;
        };
        avatarEl.src = safePic || fallbackAvatar;
      }

      allLinksData = res.links || [];
      safeSetText(document.getElementById('totalLinks'), String(allLinksData.length));
      renderCards(allLinksData);
    } else {
      sessionStorage.removeItem(LINK_PROFILE_KEY);
      localStorage.removeItem(LINK_PROFILE_KEY);
      localStorage.removeItem(LEGACY_EMAIL_KEY);
      const isAlumni = res.reason === 'ALUMNI_EXPIRED';
      window.Swal?.fire({
        title: isAlumni ? 'สิ้นสุดวาระการปฏิบัติหน้าที่' : 'ปฏิเสธการเข้าถึง',
        text: res.message || 'บัญชีนี้ไม่มีสิทธิ์ใช้งานระบบจัดการลิงก์',
        icon: isAlumni ? 'warning' : 'error',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'rounded-[2rem]' }
      });
    }
  } catch {
    window.Swal?.fire('Error', 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้', 'error');
  }
}

function logoutApp() {
  window.Swal?.fire({
    title: 'ออกจากระบบ?',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#ef4444',
    confirmButtonText: 'ออกจากระบบ',
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'rounded-3xl' }
  }).then((r) => {
    if (r.isConfirmed) {
      AdminSSO.clearSession();
      window.location.reload();
    }
  });
}

function resolveCreatorDisplay(item) {
  const rawEmail = String(item.creator || '').trim().toLowerCase();
  const isCurrentUser =
    rawEmail && currentUser.email && rawEmail === currentUser.email.toLowerCase();

  const displayName =
    item.creatorName ||
    (isCurrentUser ? currentUser.name : '') ||
    (rawEmail ? rawEmail.split('@')[0] : 'สภานักเรียน');
  const rawPic = String(item.creatorPic || (isCurrentUser ? currentUser.picture : '')).trim();
  const isGooglePic = /googleusercontent\.com/i.test(rawPic);
  const safeDisplayPic =
    !isGooglePic && (/^https?:\/\//i.test(rawPic) || (rawPic.startsWith('/') && !rawPic.startsWith('//')))
      ? rawPic
      : '';
  const fallbackAvatar = resolveDefaultAvatar({ fullName: displayName });

  return {
    name: displayName,
    pic: safeDisplayPic || fallbackAvatar,
    fallback: fallbackAvatar
  };
}

function renderCards(dataArray) {
  const container = document.getElementById('linksContainer');
  if (!container) return;

  if (!dataArray || dataArray.length === 0) {
    container.innerHTML =
      '<div class="text-center py-12 px-4 text-slate-400 font-bold border-2 border-dashed border-purple-100 bg-purple-50/20 rounded-2xl"><i class="fa-solid fa-link-slash text-2xl text-purple-200 mb-2 block"></i>ไม่พบข้อมูลลิงก์</div>';
    return;
  }

  container.innerHTML = dataArray
    .map((item) => {
      const safeId = escapeHTML(item.id);
      const shortDisplay = `${SHORT_DOMAIN}/${item.id}`;
      const fullLink = `https://${shortDisplay}`;
      const dateStr = item.timestamp ? String(item.timestamp).split(' ')[0] : 'ไม่ระบุ';
      const linkTitle = item.title ? String(item.title).trim() : '';
      const creatorInfo = resolveCreatorDisplay(item);
      const safeTargetUrl = /^https?:\/\//i.test(String(item.targetUrl || '').trim())
        ? escapeHTML(String(item.targetUrl).trim())
        : '#';

      return `
        <div class="bg-white hover:bg-purple-50/25 transition-all duration-200 border border-purple-100/90 hover:border-mstPurple/40 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3.5 md:gap-4 shadow-[0_4px_16px_rgba(76,29,149,0.04)] hover:shadow-[0_10px_24px_rgba(76,29,149,0.08)] group">
          <div class="flex-1 min-w-0">
            <div class="flex flex-wrap items-center gap-2 mb-1.5">
              ${
                linkTitle
                  ? `<span class="font-black text-slate-900 text-sm sm:text-base truncate max-w-full">${escapeHTML(linkTitle)}</span>`
                  : ''
              }
              <span class="font-black text-mstPurple font-mono ${
                linkTitle
                  ? 'text-[11px] bg-purple-50 px-2.5 py-0.5 rounded-lg border border-purple-200/80'
                  : 'text-sm sm:text-base'
              }">${escapeHTML(shortDisplay)}</span>
              <span class="text-[10px] font-semibold text-slate-400 bg-slate-50 px-2 py-0.5 rounded-md border border-slate-100"><i class="fa-regular fa-clock mr-0.5"></i>${escapeHTML(dateStr)}</span>
            </div>
            <a href="${safeTargetUrl}" target="_blank" rel="noopener noreferrer" class="text-xs sm:text-sm text-blue-600 hover:text-blue-700 hover:underline truncate block w-full mb-2.5">${escapeHTML(item.targetUrl)}</a>
            <div class="inline-flex items-center gap-2 text-xs text-slate-600 bg-slate-50/90 px-2.5 py-1 rounded-full border border-purple-100/70">
              <img src="${escapeHTML(creatorInfo.pic)}" data-fallback="${escapeHTML(creatorInfo.fallback)}" referrerpolicy="no-referrer" alt="Creator" class="w-5 h-5 rounded-full object-cover border border-purple-200 shrink-0">
              <span class="font-bold truncate max-w-[180px] sm:max-w-[220px]">${escapeHTML(creatorInfo.name)}</span>
            </div>
          </div>
          <div class="grid grid-cols-4 md:flex items-center gap-2 shrink-0 border-t md:border-t-0 pt-3 md:pt-0 mt-1 md:mt-0 border-purple-100/70">
            <button type="button" data-action="qr" data-id="${safeId}" class="h-10 md:w-10 rounded-xl bg-purple-50 text-mstPurple hover:bg-mstPurple hover:text-white border border-purple-100 transition font-bold text-xs md:text-base flex items-center justify-center gap-1 cursor-pointer" title="สร้าง QR Code">
              <i class="fa-solid fa-qrcode"></i> <span class="md:hidden">QR</span>
            </button>
            <button type="button" data-action="copy" data-url="${escapeHTML(fullLink)}" class="h-10 md:w-10 rounded-xl bg-blue-50 text-blue-600 hover:bg-blue-600 hover:text-white border border-blue-100 transition font-bold text-xs md:text-base flex items-center justify-center gap-1 cursor-pointer" title="คัดลอกลิงก์สั้น">
              <i class="fa-regular fa-copy"></i> <span class="md:hidden">คัดลอก</span>
            </button>
            <button type="button" data-action="edit" data-id="${safeId}" class="h-10 md:w-10 rounded-xl bg-amber-50 text-amber-700 hover:bg-amber-500 hover:text-white border border-amber-200/70 transition font-bold text-xs md:text-base flex items-center justify-center gap-1 cursor-pointer" title="แก้ไขลิงก์">
              <i class="fa-solid fa-pen"></i> <span class="md:hidden">แก้</span>
            </button>
            <button type="button" data-action="delete" data-id="${safeId}" class="h-10 md:w-10 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-500 hover:text-white border border-rose-100 transition font-bold text-xs md:text-base flex items-center justify-center gap-1 cursor-pointer" title="ลบลิงก์">
              <i class="fa-solid fa-trash-can"></i> <span class="md:hidden">ลบ</span>
            </button>
          </div>
        </div>`;
    })
    .join('');
}

function editLinkById(id) {
  const target = allLinksData.find((x) => String(x.id) === String(id));
  if (!target) return;

  switchToolMode('shorten');
  editingOriginalId = target.id;

  const titleEl = document.getElementById('linkTitle');
  const slugEl = document.getElementById('shortSlug');
  const urlEl = document.getElementById('targetUrl');
  const formTitleEl = document.getElementById('formTitle');
  const btn = document.getElementById('submitBtn');

  if (titleEl) titleEl.value = target.title || '';
  if (slugEl) slugEl.value = target.id;
  if (urlEl) urlEl.value = target.targetUrl || '';
  if (formTitleEl) {
    formTitleEl.innerHTML = `<i class="fa-solid fa-pen text-amber-500 mr-2"></i> แก้ไขลิงก์: /${escapeHTML(target.id)}`;
  }
  document.getElementById('editSlugWarning')?.classList.remove('hidden');

  if (btn) {
    btn.className =
      'w-full bg-gradient-to-r from-amber-500 to-amber-600 text-white font-bold py-4 rounded-xl shadow-lg hover-lift transition flex items-center justify-center gap-2 text-sm sm:text-base mt-2';
    btn.innerHTML = '<i class="fa-solid fa-save"></i> อัปเดตข้อมูลลิงก์';
  }
  document.getElementById('cancelEditBtn')?.classList.remove('hidden');
}

function cancelEdit() {
  editingOriginalId = null;
  document.getElementById('linkForm')?.reset();
  const formTitleEl = document.getElementById('formTitle');
  if (formTitleEl) {
    formTitleEl.innerHTML =
      '<i class="fa-solid fa-wand-magic-sparkles text-mstPurple mr-1.5"></i> สร้างลิงก์ย่อใหม่';
  }
  document.getElementById('editSlugWarning')?.classList.add('hidden');
  const btn = document.getElementById('submitBtn');
  if (btn) {
    btn.className =
      'w-full bg-gradient-to-r from-mstPurple to-purple-700 text-white font-bold py-4 rounded-xl shadow-lg hover-lift transition flex items-center justify-center gap-2 text-sm sm:text-base mt-2';
    btn.innerHTML = '<i class="fa-solid fa-plus-circle"></i> บันทึกและสร้างลิงก์';
  }
  document.getElementById('cancelEditBtn')?.classList.add('hidden');
}

function deleteLink(id) {
  window.Swal?.fire({
    title: 'ยืนยันการลบ?',
    html: `คุณกำลังจะลบ <b>/${escapeHTML(id)}</b>`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonColor: '#ef4444',
    confirmButtonText: 'ยืนยันลบ',
    cancelButtonText: 'ยกเลิก',
    customClass: { popup: 'rounded-[2rem]' }
  }).then(async (result) => {
    if (result.isConfirmed) {
      window.Swal?.fire({
        title: 'กำลังลบ...',
        allowOutsideClick: false,
        didOpen: () => window.Swal.showLoading()
      });
      const res = await portalApi({ action: 'deleteLink', id });
      if (!res || res.isSessionExpired) return;
      if (res.status === 'success') {
        allLinksData = res.links || [];
        safeSetText(document.getElementById('totalLinks'), String(allLinksData.length));
        renderCards(allLinksData);
        window.Swal?.fire({
          icon: 'success',
          title: 'ลบสำเร็จ',
          timer: 1200,
          showConfirmButton: false
        });
      } else {
        window.Swal?.fire({
          icon: 'error',
          title: 'ไม่สามารถลบได้',
          text: res.message || 'คุณไม่มีสิทธิ์ลบลิงก์นี้'
        });
      }
    }
  });
}

async function copyToClipboard(text, btnEl = null) {
  const ok = await copyWithFeedback(text, btnEl);
  if (ok) {
    window.Swal?.mixin({
      toast: true,
      position: 'top-end',
      showConfirmButton: false,
      timer: 1600
    }).fire({ icon: 'success', title: 'คัดลอกลิงก์สำเร็จ!' });
  }
}

function generateRandomSlug() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const randBytes = new Uint8Array(6);
  window.crypto.getRandomValues(randBytes);
  let res = '';
  for (let i = 0; i < randBytes.length; i++) {
    res += chars.charAt(randBytes[i] % chars.length);
  }
  const slugEl = document.getElementById('shortSlug');
  if (slugEl) slugEl.value = res;
}

async function showQRCode(id) {
  const item = allLinksData.find((x) => String(x.id) === String(id));
  const shortLinkText = `${SHORT_DOMAIN}/${id}`;
  await openQRCodeModal({
    qrDataUrl: `https://${shortLinkText}`,
    titleText: item && item.title ? item.title : `/${id}`,
    bottomText: shortLinkText,
    fileName: `MSTSC_QR_${id}.png`
  });
}

function triggerDownload(dataUrl, filename) {
  fetch(dataUrl)
    .then((res) => res.blob())
    .then((blob) => {
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1000);
    });
}

function downloadActiveQR() {
  const sourceCanvas = document.querySelector('#qrcode-box canvas');
  if (!sourceCanvas) return;
  const includeText = Boolean(document.getElementById('showUrlCheckbox')?.checked);
  const customBottomText = (
    document.getElementById('qrCustomBottomTextInput')?.value ||
    activeQrModalConfig.bottomText ||
    ''
  ).trim();
  const fileName = activeQrModalConfig.fileName || 'MSTSC_QR.png';

  if (includeText && customBottomText) {
    const finalCanvas = document.createElement('canvas');
    const ctx = finalCanvas.getContext('2d');
    const paddingBottom = 96;
    finalCanvas.width = sourceCanvas.width;
    finalCanvas.height = sourceCanvas.height + paddingBottom;
    ctx.clearRect(0, 0, finalCanvas.width, finalCanvas.height);
    ctx.drawImage(sourceCanvas, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.font = '600 44px Anuphan, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      customBottomText,
      finalCanvas.width / 2,
      sourceCanvas.height + paddingBottom / 2 - 10
    );
    triggerDownload(finalCanvas.toDataURL('image/png'), fileName);
  } else {
    triggerDownload(sourceCanvas.toDataURL('image/png'), fileName);
  }
}

async function openQRCodeModal({ qrDataUrl, titleText, bottomText, fileName }) {
  activeQrModalConfig = { qrDataUrl, bottomText, fileName };

  const transparentLogo = await new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const size = Math.max(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');

      // ตัดขอบเป็นวงกลมกันขอบสี่เหลี่ยมติดมา
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(img, (size - img.width) / 2, (size - img.height) / 2);

      // แปลงพื้นขาวในรูปเป็นโปร่งใสจริง เหลือเฉพาะลายเส้นสีดำคม ๆ
      try {
        const imgData = ctx.getImageData(0, 0, size, size);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3];
          if (a === 0) continue;
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          const newAlpha = Math.round(((255 - lum) / 255) * a);
          d[i] = 0;
          d[i + 1] = 0;
          d[i + 2] = 0;
          d[i + 3] = newAlpha < 20 ? 0 : Math.min(255, Math.round(newAlpha * 1.15));
        }
        ctx.putImageData(imgData, 0, 0);
      } catch {
        // Fallback กรณีติดข้อจำกัดเบราว์เซอร์
      }

      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve('/logo-bw.webp');
    img.src = '/logo-bw.webp';
  });

  window.Swal?.fire({
    title: escapeHTML(titleText || 'QR Code'),
    html: `
      <div id="qrcode-box" class="flex justify-center mt-3 mb-4 [&>canvas]:w-[240px] [&>canvas]:h-[240px]"></div>
      <div class="mb-3 px-2">
        <label class="block text-[11px] font-bold text-gray-500 mb-1">ข้อความที่จะแสดงใต้รูปเมื่อดาวน์โหลด</label>
        <input type="text" id="qrCustomBottomTextInput" value="${escapeHTML(bottomText || '')}" class="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-bold text-center text-mstPurple bg-gray-50 focus:bg-white outline-none">
      </div>
      <div class="flex items-center justify-center mb-4 bg-gray-50 rounded-xl border border-gray-200 w-4/5 mx-auto">
        <label for="showUrlCheckbox" class="flex items-center justify-center gap-2 w-full py-2.5 cursor-pointer">
          <input type="checkbox" id="showUrlCheckbox" class="w-4 h-4 accent-mstPurple rounded cursor-pointer">
          <span class="text-xs sm:text-sm font-bold text-gray-700 select-none">ใส่ข้อความกำกับไว้ด้านล่างรูป</span>
        </label>
      </div>
      <button type="button" id="btnDownloadActiveQR" class="w-full bg-gradient-to-r from-mstPurple to-purple-600 text-white py-3.5 rounded-xl font-bold shadow-md flex items-center justify-center gap-2">
        <i class="fa-solid fa-download"></i> ดาวน์โหลด QR Code (PNG)
      </button>
    `,
    showConfirmButton: false,
    showCloseButton: true,
    customClass: { popup: 'rounded-[2.5rem] p-6' },
    didOpen: (popup) => {
      const qrcodeBox = popup.querySelector('#qrcode-box');
      if (qrcodeBox && typeof window.QRCodeStyling === 'function') {
        qrcodeBox.innerHTML = '';
        const qrCode = new window.QRCodeStyling({
          width: 1000,
          height: 1000,
          margin: 40,
          type: 'canvas',
          data: qrDataUrl,
          image: transparentLogo,
          qrOptions: { errorCorrectionLevel: 'H' },
          dotsOptions: { color: '#000000', type: 'dots' },
          cornersSquareOptions: { color: '#000000', type: 'extra-rounded' },
          cornersDotOptions: { color: '#000000', type: 'dot' },
          backgroundOptions: { color: 'transparent' },
          imageOptions: {
            crossOrigin: 'anonymous',
            margin: 8,
            imageSize: 0.4,
            hideBackgroundDots: true
          }
        });
        qrCode.append(qrcodeBox);
      }

      popup
        .querySelector('#btnDownloadActiveQR')
        ?.addEventListener('click', downloadActiveQR);
    }
  });
}

window.addEventListener(
  'error',
  (e) => {
    const el = e.target;
    if (el && el.tagName === 'IMG' && !el.dataset.fallbackApplied) {
      el.dataset.fallbackApplied = 'true';
      el.src = el.dataset.fallback || '/logo.webp';
    }
  },
  true
);

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();

  document.getElementById('btnLogoutApp')?.addEventListener('click', logoutApp);
  document
    .getElementById('tabModeShorten')
    ?.addEventListener('click', () => switchToolMode('shorten'));
  document
    .getElementById('tabModeQrOnly')
    ?.addEventListener('click', () => switchToolMode('qronly'));

  document.getElementById('cancelEditBtn')?.addEventListener('click', cancelEdit);
  document
    .getElementById('btnGenerateRandomSlug')
    ?.addEventListener('click', generateRandomSlug);

  document.getElementById('searchInput')?.addEventListener('input', (e) => {
    const keyword = String(e.target.value || '').toLowerCase().trim();
    if (!keyword) {
      renderCards(allLinksData);
      return;
    }
    renderCards(
      allLinksData.filter(
        (item) =>
          (item.id && String(item.id).toLowerCase().includes(keyword)) ||
          (item.title && String(item.title).toLowerCase().includes(keyword)) ||
          (item.targetUrl && String(item.targetUrl).toLowerCase().includes(keyword)) ||
          (item.creatorName && String(item.creatorName).toLowerCase().includes(keyword))
      )
    );
  });

  document.getElementById('linksContainer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'qr') showQRCode(btn.dataset.id);
    else if (action === 'copy') copyToClipboard(btn.dataset.url, btn);
    else if (action === 'edit') editLinkById(btn.dataset.id);
    else if (action === 'delete') deleteLink(btn.dataset.id);
  });

  document.getElementById('linkForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('submitBtn');
    const title = (document.getElementById('linkTitle')?.value || '').trim();
    const cleanSlug = (document.getElementById('shortSlug')?.value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '');
    const targetUrl = (document.getElementById('targetUrl')?.value || '').trim();

    if (!cleanSlug) {
      window.Swal?.fire(
        'ข้อมูลไม่ถูกต้อง',
        'ชื่อย่อต้องเป็น a-z, 0-9 หรือ - เท่านั้น',
        'warning'
      );
      return;
    }
    if (!/^https?:\/\//i.test(targetUrl)) {
      window.Swal?.fire(
        'ลิงก์ปลายทางไม่ถูกต้อง',
        'ลิงก์ปลายทางต้องขึ้นต้นด้วย http:// หรือ https:// เท่านั้น',
        'warning'
      );
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...';
    }

    try {
      const res = await portalApi({
        action: 'saveLink',
        title,
        slug: cleanSlug,
        targetUrl,
        creator: currentUser.email,
        creatorName: currentUser.name,
        creatorPic: '',
        originalSlug: editingOriginalId
      });

      if (!res || res.isSessionExpired) return;

      if (res.status === 'duplicate') {
        window.Swal?.fire({
          title: 'ชื่อย่อนี้ถูกใช้ไปแล้ว!',
          text: res.message,
          icon: 'error',
          customClass: { popup: 'rounded-[2rem]' }
        });
      } else if (res.status === 'success') {
        allLinksData = res.links || [];
        safeSetText(document.getElementById('totalLinks'), String(allLinksData.length));
        renderCards(allLinksData);
        cancelEdit();
        window.Swal?.fire({
          icon: 'success',
          title: 'บันทึกลิงก์สำเร็จ!',
          html: `<p class="text-sm font-bold text-gray-700 mb-2">${escapeHTML(title)}</p><b class="text-mstPurple bg-purple-50 px-4 py-2 rounded-lg inline-block">${SHORT_DOMAIN}/${escapeHTML(cleanSlug)}</b>`,
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'rounded-[2rem]' }
        });
      } else {
        window.Swal?.fire({
          icon: 'error',
          title: 'ไม่สามารถบันทึกได้',
          text: res.message || 'เกิดข้อผิดพลาด'
        });
      }
    } catch {
      window.Swal?.fire('เกิดข้อผิดพลาด', 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกลิงก์ได้', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        if (!editingOriginalId) {
          btn.innerHTML = '<i class="fa-solid fa-plus-circle"></i> บันทึกและสร้างลิงก์';
        } else {
          btn.innerHTML = '<i class="fa-solid fa-save"></i> อัปเดตข้อมูลลิงก์';
        }
      }
    }
  });

  document.getElementById('qrOnlyForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawUrl = (document.getElementById('qrOnlyUrl')?.value || '').trim();
    const caption = (document.getElementById('qrOnlyCaption')?.value || '').trim();
    if (!rawUrl) return;
    if (!/^https?:\/\//i.test(rawUrl)) {
      window.Swal?.fire('รูปแบบลิงก์ไม่ถูกต้อง', 'กรุณากรอกลิงก์ที่ขึ้นต้นด้วย http:// หรือ https:// เท่านั้น', 'warning');
      return;
    }

    let displayBottomText = caption;
    if (!displayBottomText) {
      try {
        const u = new URL(rawUrl);
        displayBottomText = u.hostname + (u.pathname !== '/' ? u.pathname : '');
      } catch {
        displayBottomText = rawUrl;
      }
    }
    const safeFileSlug = (caption || 'custom_link')
      .replace(/[^a-zA-Z0-9ก-๙_-]/g, '_')
      .slice(0, 30);
    await openQRCodeModal({
      qrDataUrl: rawUrl,
      titleText: caption || 'QR Code ลิงก์ภายนอก',
      bottomText: displayBottomText,
      fileName: `MSTSC_QR_${safeFileSlug}.png`
    });
  });

  const ssoSession = AdminSSO.getSession();
  if (ssoSession) {
    verifyAndInitLinkManager({
      email: ssoSession.email,
      name: ssoSession.name,
      picture: ssoSession.picture,
      idToken: ssoSession.idToken
    });
    return;
  }

  localStorage.removeItem(LEGACY_EMAIL_KEY);
  localStorage.removeItem(LINK_PROFILE_KEY);
  const savedProfileRaw = sessionStorage.getItem(LINK_PROFILE_KEY);
  if (savedProfileRaw) {
    try {
      const parsed = JSON.parse(savedProfileRaw);
      if (parsed && parsed.email && parsed.idToken && !isJwtExpired(parsed.idToken)) {
        verifyAndInitLinkManager(parsed);
        return;
      }
    } catch {
      // Ignore invalid cache
    }
    sessionStorage.removeItem(LINK_PROFILE_KEY);
  }

  // รองรับ Single Sign-On อัตโนมัติหากล็อกอินจากหน้า CMS (admin.html) ค้างไว้แล้ว
  const portalToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_TOKEN);
  let portalInfo = null;
  try {
    portalInfo = JSON.parse(
      sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.PORTAL_ADMIN_INFO) || 'null'
    );
  } catch {
    portalInfo = null;
  }

  if (portalToken && !isJwtExpired(portalToken)) {
    const payload = parseJwtPayload(portalToken);
    const email = portalInfo?.email || payload?.email || '';
    if (email) {
      verifyAndInitLinkManager({
        email: String(email).trim().toLowerCase(),
        name: portalInfo?.name || payload?.name || email.split('@')[0],
        picture: portalInfo?.picture || payload?.picture || '',
        idToken: portalToken
      });
    }
  }
});