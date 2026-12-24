/**
 * @file liff-native-portfolio.js
 * @description โมดูลคลังพอร์ตโฟลิโอรุ่นพี่ Senior Portfolio Hub (Full-Featured Native View ใน MSTSC CONNECT)
 * ครบทุกฟีเจอร์และข้อความทางการ: ค้นหา/กรอง, บันทึกไว้ดู, ซิงค์ MyTCAS, ฟอร์มส่งพอร์ตพร้อม PDPA Checklist,
 * หน้าเปิดอ่านพร้อมแถบแท็กข้อมูลและลายน้ำไดนามิก (CSP & XSS Safe)
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { escapeHTML, safeSetText } from '../utils/sanitizer.js';
import {
  getAppState,
  hideAppLoader,
  navigateToView,
  registerNativeViewController,
  saveUnifiedUser,
  showAppLoader,
  triggerHaptic
} from './liff-richmenu.main.js';

const API_PORTFOLIO_URL = ENV_CONFIG.ENDPOINTS.PORTFOLIO;
const MYTCAS_COURSES_URL = ENV_CONFIG.ENDPOINTS.MYTCAS_COURSES;

let allPortfolios = [];
let favOnly = false;
let activePortTab = 'explore';
let tcasTree = {};
let tcasDataLoaded = false;
let portfolioLoadedOnce = false;

async function callPortfolioApi(payload) {
  const { lineAccessToken } = getAppState();
  const sep = API_PORTFOLIO_URL.includes('?') ? '&' : '?';
  const res = await fetch(`${API_PORTFOLIO_URL}${sep}t=${Date.now()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      lineAccessToken: lineAccessToken || ''
    })
  });
  return res.json();
}

function showPortfolioSubScreen(subId) {
  [
    'pf_gateScreen',
    'pf_loadingScreen',
    'pf_exploreScreen',
    'pf_myPortScreen',
    'pf_uploadScreen',
    'pf_viewerScreen'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const isAct = id === subId;
    el.classList.toggle('hidden', !isAct);
    el.classList.toggle('flex', isAct);
  });

  const topNav = document.getElementById('pf_topTabBar');
  if (topNav) {
    const showTabs = ['pf_exploreScreen', 'pf_myPortScreen'].includes(subId);
    topNav.classList.toggle('hidden', !showTabs);
    topNav.classList.toggle('grid', showTabs);
  }

  const scrollBox = document.getElementById('mainScrollContainer');
  if (scrollBox) scrollBox.scrollTo({ top: 0, behavior: 'smooth' });
}

function switchPortfolioTab(tabName) {
  triggerHaptic('light');
  activePortTab = tabName;

  ['explore', 'saved', 'myport'].forEach((t) => {
    const btn = document.getElementById(`pf_tabBtn_${t}`);
    if (btn) {
      btn.className =
        t === tabName
          ? 'py-2 px-2 rounded-xl text-[11px] font-black bg-mstPurple text-white shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer'
          : 'py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer';
    }
  });

  const titleEl = document.getElementById('pf_exploreSectionTitle');
  if (tabName === 'explore') {
    favOnly = false;
    if (titleEl) {
      titleEl.innerHTML =
        '<i class="fa-solid fa-compass text-mstYellow"></i> สำรวจคลังพอร์ตโฟลิโอ';
    }
    renderPortfolios();
    showPortfolioSubScreen('pf_exploreScreen');
  } else if (tabName === 'saved') {
    favOnly = true;
    if (titleEl) {
      titleEl.innerHTML =
        '<i class="fa-solid fa-bookmark text-mstYellow"></i> พอร์ตโฟลิโอที่บันทึกไว้';
    }
    renderPortfolios();
    showPortfolioSubScreen('pf_exploreScreen');
  } else if (tabName === 'myport') {
    renderMyPortfolios();
    showPortfolioSubScreen('pf_myPortScreen');
  }
}

function fetchTcasData() {
  if (tcasDataLoaded) return;
  const loadingText = document.getElementById('pf_tcasLoadingText');
  const uniSelect = document.getElementById('pf_tcasUni');
  if (!uniSelect) return;

  fetch(MYTCAS_COURSES_URL)
    .then((res) => res.json())
    .then((data) => {
      tcasTree = {};
      data.forEach((item) => {
        const uni = item.university_name_th;
        const campus = item.campus_name_th || 'วิทยาเขตหลัก';
        const fac = item.faculty_name_th;
        const major = item.major_name_th || item.program_name_th || 'สาขาวิชาหลัก';
        if (!uni || !fac) return;
        if (!tcasTree[uni]) tcasTree[uni] = {};
        if (!tcasTree[uni][campus]) tcasTree[uni][campus] = {};
        if (!tcasTree[uni][campus][fac]) tcasTree[uni][campus][fac] = new Set();
        tcasTree[uni][campus][fac].add(major);
      });

      let optionsHtml = '<option value="">-- เลือกมหาวิทยาลัย --</option>';
      Object.keys(tcasTree)
        .sort((a, b) => a.localeCompare(b, 'th'))
        .forEach((uni) => {
          optionsHtml += `<option value="${escapeHTML(uni)}">${escapeHTML(uni)}</option>`;
        });
      uniSelect.innerHTML = optionsHtml;
      uniSelect.disabled = false;
      loadingText?.classList.add('hidden');
      tcasDataLoaded = true;
    })
    .catch(() => {
      if (loadingText) {
        loadingText.innerHTML =
          '<i class="fa-solid fa-triangle-exclamation mr-1"></i> ซิงค์ MyTCAS ไม่สำเร็จ ระบบสลับเป็นโหมดพิมพ์ชื่อมหาวิทยาลัยเองอัตโนมัติ';
      }
      const sysTypeEl = document.getElementById('pf_systemType');
      if (sysTypeEl) sysTypeEl.value = 'NON_TCAS';
      toggleSystemType();
    });
}

function populateCampuses() {
  const uni = document.getElementById('pf_tcasUni')?.value || '';
  const campusSelect = document.getElementById('pf_tcasCampus');
  const facSelect = document.getElementById('pf_tcasFaculty');
  const majorSelect = document.getElementById('pf_tcasMajor');
  if (!campusSelect || !facSelect || !majorSelect) return;

  campusSelect.innerHTML = '<option value="">-- เลือกวิทยาเขต --</option>';
  facSelect.innerHTML = '<option value="">-- เลือกคณะ --</option>';
  majorSelect.innerHTML = '<option value="">-- เลือกสาขาวิชา --</option>';
  campusSelect.disabled = true;
  facSelect.disabled = true;
  majorSelect.disabled = true;

  if (uni && tcasTree[uni]) {
    const campuses = Object.keys(tcasTree[uni]).sort((a, b) => a.localeCompare(b, 'th'));
    campuses.forEach((campus) => {
      campusSelect.innerHTML += `<option value="${escapeHTML(campus)}">${escapeHTML(campus)}</option>`;
    });
    campusSelect.disabled = false;
    if (campuses.length === 1) {
      campusSelect.value = campuses[0];
      populateFaculties();
    }
  }
}

function populateFaculties() {
  const uni = document.getElementById('pf_tcasUni')?.value || '';
  const campus = document.getElementById('pf_tcasCampus')?.value || '';
  const facSelect = document.getElementById('pf_tcasFaculty');
  const majorSelect = document.getElementById('pf_tcasMajor');
  if (!facSelect || !majorSelect) return;

  facSelect.innerHTML = '<option value="">-- เลือกคณะ --</option>';
  majorSelect.innerHTML = '<option value="">-- เลือกสาขาวิชา --</option>';
  facSelect.disabled = true;
  majorSelect.disabled = true;

  if (uni && campus && tcasTree[uni]?.[campus]) {
    const faculties = Object.keys(tcasTree[uni][campus]).sort((a, b) =>
      a.localeCompare(b, 'th')
    );
    faculties.forEach((fac) => {
      facSelect.innerHTML += `<option value="${escapeHTML(fac)}">${escapeHTML(fac)}</option>`;
    });
    facSelect.disabled = false;
    if (faculties.length === 1) {
      facSelect.value = faculties[0];
      populateMajors();
    }
  }
}

function populateMajors() {
  const uni = document.getElementById('pf_tcasUni')?.value || '';
  const campus = document.getElementById('pf_tcasCampus')?.value || '';
  const fac = document.getElementById('pf_tcasFaculty')?.value || '';
  const majorSelect = document.getElementById('pf_tcasMajor');
  if (!majorSelect) return;

  majorSelect.innerHTML = '<option value="">-- เลือกสาขาวิชา --</option>';
  majorSelect.disabled = true;

  if (uni && campus && fac && tcasTree[uni]?.[campus]?.[fac]) {
    let majors = Array.from(tcasTree[uni][campus][fac])
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'th'));
    if (majors.length === 0) majors = [fac];
    majors.forEach((major) => {
      majorSelect.innerHTML += `<option value="${escapeHTML(major)}">${escapeHTML(major)}</option>`;
    });
    majorSelect.disabled = false;
    if (majors.length === 1) majorSelect.value = majors[0];
  }
}

function toggleSystemType() {
  const type = document.getElementById('pf_systemType')?.value || 'TCAS';
  document
    .getElementById('pf_tcasInputs')
    ?.classList.toggle('hidden', type !== 'TCAS');
  document
    .getElementById('pf_manualInputs')
    ?.classList.toggle('hidden', type === 'TCAS');
}

function buildPortfolioCardHtml(p, isMyPortTab) {
  const safeId = escapeHTML(p.id);
  const facDisplay =
    p.major && !String(p.faculty || '').includes(p.major)
      ? `${p.faculty} • ${p.major}`
      : p.faculty;

  let statusBadge = '';
  if (p.status === 'VERIFIED') {
    statusBadge =
      '<span class="text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md font-bold text-[10px]"><i class="fa-solid fa-circle-check mr-0.5"></i> อนุมัติแล้ว (Verified)</span>';
  } else if (p.status === 'REJECTED') {
    statusBadge =
      '<span class="text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md font-bold text-[10px]"><i class="fa-solid fa-circle-exclamation mr-0.5"></i> รอแก้ไข</span>';
  } else {
    statusBadge =
      '<span class="text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md font-bold text-[10px]"><i class="fa-solid fa-clock mr-0.5"></i> รอตรวจสอบ</span>';
  }

  return `
    <div class="bg-white p-4 rounded-[22px] shadow-[0_2px_10px_rgba(0,0,0,0.04)] border border-gray-100 hover:border-purple-200 transition space-y-2.5">
      <div class="flex items-center justify-between gap-2 text-[10px]">
        <span class="bg-purple-50 text-mstPurple font-black px-2.5 py-1 rounded-lg border border-purple-100">${escapeHTML(p.tcasRound)} • ${escapeHTML(p.academicYear || '2569')}</span>
        <div class="flex items-center gap-1.5">
          ${statusBadge}
          <button type="button" data-action="toggle-bookmark" data-id="${safeId}" title="บันทึกพอร์ตที่ชอบ" class="w-7 h-7 rounded-lg bg-slate-50 border border-gray-200 flex items-center justify-center text-sm cursor-pointer ${p.isBookmarked ? 'text-mstYellow' : 'text-gray-300'}">
            <i class="fa-solid fa-bookmark"></i>
          </button>
        </div>
      </div>
      ${
        p.status === 'REJECTED' && p.rejectReason
          ? `<div class="bg-rose-50 border border-rose-200 p-2.5 rounded-xl text-[11px] text-rose-700 font-semibold">
               <i class="fa-solid fa-comment-medical mr-1"></i> <b>หมายเหตุจากผู้ตรวจ:</b> ${escapeHTML(p.rejectReason)}
             </div>`
          : ''
      }
      <div data-action="open-viewer" data-id="${safeId}" class="cursor-pointer">
        <h3 class="text-xs sm:text-sm font-black text-gray-900 leading-snug break-words">${escapeHTML(p.university)}</h3>
        <p class="text-xs font-bold text-mstPurple mt-0.5 break-words">${escapeHTML(facDisplay)}</p>
        <p class="text-[11px] text-gray-500 mt-0.5">โครงการ: ${escapeHTML(p.projectName || '-')}</p>
      </div>
      <div class="flex flex-wrap gap-1.5 text-[10px] font-bold">
        <span class="bg-slate-50 px-2 py-0.5 rounded-md border border-gray-200">GPAX: ${escapeHTML(p.gpaxRange || '-')}</span>
        <span class="bg-slate-50 px-2 py-0.5 rounded-md border border-gray-200 truncate max-w-[175px]">${escapeHTML(p.track || '-')}</span>
        <span class="bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200 text-amber-800">${escapeHTML(p.designTag)} (${escapeHTML(p.colorTag || '-')})</span>
      </div>
      <div class="pt-2 border-t border-gray-100 flex items-center justify-between text-[11px] gap-2">
        <span class="font-bold text-gray-700 truncate"><i class="fa-solid fa-user-graduate text-mstPurple mr-1"></i>${escapeHTML(p.seniorName)}</span>
        <div class="flex items-center gap-2 shrink-0 text-[10px] font-bold">
          <span class="text-gray-400"><i class="fa-regular fa-eye mr-0.5"></i>${Number(p.viewsCount) || 0}</span>
          <span class="${p.mentorshipOpen ? 'text-emerald-600' : 'text-gray-400'}">
            <i class="fa-solid ${p.mentorshipOpen ? 'fa-comments' : 'fa-eye-slash'} mr-0.5"></i>${p.mentorshipOpen ? 'เปิดรับคำปรึกษา' : 'ปิดรับคำปรึกษา'}
          </span>
        </div>
      </div>
      <div class="flex flex-wrap gap-2 pt-1">
        <button type="button" data-action="open-viewer" data-id="${safeId}" class="flex-1 btn-main py-2.5 rounded-xl text-xs">
          <i class="fa-solid fa-book-open"></i> เปิดอ่านพอร์ตและเทคนิคสัมภาษณ์
        </button>
        ${
          p.isOwner || isMyPortTab
            ? `<button type="button" data-action="toggle-mentorship" data-id="${safeId}" class="px-3 py-2.5 rounded-xl bg-slate-50 border border-gray-200 text-gray-700 text-xs font-bold hover:border-mstPurple cursor-pointer" title="สลับสถานะเปิด/ปิดรับคำปรึกษา">
                 <i class="fa-solid fa-user-clock"></i>
               </button>
               <button type="button" data-action="delete-portfolio" data-id="${safeId}" class="px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 text-xs font-bold hover:bg-rose-500 hover:text-white transition cursor-pointer" title="ลบผลงานนี้">
                 <i class="fa-solid fa-trash-can"></i>
               </button>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderPortfolios() {
  const kw = (document.getElementById('pf_fltKeyword')?.value || '')
    .trim()
    .toLowerCase();
  const round = document.getElementById('pf_fltRound')?.value || '';
  const track = document.getElementById('pf_fltTrack')?.value || '';
  const style = document.getElementById('pf_fltStyle')?.value || '';

  const filtered = allPortfolios.filter((p) => {
    if (p.status === 'REJECTED') return false;
    if (favOnly && !p.isBookmarked) return false;
    if (round && p.tcasRound !== round) return false;
    if (track && p.track !== track) return false;
    if (style && p.designTag !== style) return false;
    if (kw) {
      const hay = `${p.university} ${p.faculty} ${p.major || ''} ${p.projectName} ${p.seniorName} ${p.colorTag} ${p.highlights}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  safeSetText(document.getElementById('pf_portCountBadge'), `${filtered.length} เล่ม`);
  const container = document.getElementById('pf_portfolioListContainer');
  if (!container) return;

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="bg-white p-6 rounded-[22px] text-center text-xs font-bold text-gray-400 border border-gray-100">
        <img src="/mascot/connect-search.webp" alt="น้องคอนเนคค้นหา" loading="lazy" class="w-24 h-24 mx-auto mb-2 object-contain">
        ${favOnly ? 'คุณยังไม่ได้กดคั่นหน้า (Bookmark) พอร์ตโฟลิโอไว้' : 'ไม่พบรายการ Portfolio ที่ตรงกับเงื่อนไข'}
      </div>`;
    return;
  }

  container.innerHTML = filtered.map((p) => buildPortfolioCardHtml(p, false)).join('');
}

function renderMyPortfolios() {
  const myList = allPortfolios.filter((p) => p.isOwner);
  const container = document.getElementById('pf_myPortfolioListContainer');
  if (!container) return;

  if (myList.length === 0) {
    container.innerHTML = `
      <div class="bg-white p-8 rounded-[22px] text-center space-y-3 border border-gray-100">
        <div class="w-14 h-14 rounded-2xl bg-purple-50 text-mstPurple flex items-center justify-center mx-auto text-2xl">
          <i class="fa-solid fa-book-medical"></i>
        </div>
        <div>
          <p class="text-sm font-black text-gray-800">คุณยังไม่ได้ส่ง Portfolio เข้าระบบ</p>
          <p class="text-xs text-gray-500 mt-1">มาร่วมแบ่งปันพอร์ตโฟลิโอและประสบการณ์สอบสัมภาษณ์ให้น้องๆ ม.ส.ธ. กันเถอะ</p>
        </div>
        <button type="button" data-action="open-upload-empty" class="btn-main mx-auto w-fit px-6 py-3 text-xs">
          <i class="fa-solid fa-cloud-arrow-up"></i> ส่ง Portfolio เล่มแรกของคุณ
        </button>
      </div>`;
    return;
  }

  container.innerHTML = myList.map((p) => buildPortfolioCardHtml(p, true)).join('');
}

async function loadPortfolioData(showLoading = !portfolioLoadedOnce) {
  const { currentUser, currentLang } = getAppState();
  if (!currentUser || !currentUser.std_id) {
    showPortfolioSubScreen('pf_gateScreen');
    return;
  }

  if (showLoading) {
    const isEn = currentLang === 'en';
    safeSetText(
      document.getElementById('pf_loadingTitle'),
      isEn ? 'Loading Senior Portfolio Hub...' : 'กำลังโหลดคลังพอร์ตโฟลิโอรุ่นพี่...'
    );
    safeSetText(
      document.getElementById('pf_loadingSub'),
      isEn
        ? 'Fetching verified TCAS portfolios & interview reviews'
        : 'กำลังดึงรายการผลงาน TCAS และรีวิวสอบสัมภาษณ์ล่าสุด'
    );
    showPortfolioSubScreen('pf_loadingScreen');
  }

  try {
    const data = await callPortfolioApi({ action: 'getPortfolios' });
    if (!data || data.status !== 'success' || !data.viewer?.std_id) {
      showPortfolioSubScreen('pf_gateScreen');
      return;
    }

    saveUnifiedUser(data.viewer);
    allPortfolios = data.portfolios || [];
    portfolioLoadedOnce = true;
    renderPortfolios();
    if (activePortTab === 'myport') {
      renderMyPortfolios();
      showPortfolioSubScreen('pf_myPortScreen');
    } else {
      showPortfolioSubScreen('pf_exploreScreen');
    }
  } catch {
    if (portfolioLoadedOnce) {
      showPortfolioSubScreen(activePortTab === 'myport' ? 'pf_myPortScreen' : 'pf_exploreScreen');
    } else {
      showPortfolioSubScreen('pf_gateScreen');
    }
  }
}

function openUploadForm() {
  triggerHaptic('light');
  [
    'pf_pUni',
    'pf_pFac',
    'pf_pMajor',
    'pf_pProject',
    'pf_pGpax',
    'pf_pColor',
    'pf_pHighlights',
    'pf_pTips',
    'pf_pIg',
    'pf_pPdfUrl',
    'pf_pPdfFile'
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });

  // เลือกสายการเรียนตั้งต้นให้ตรงกับโปรไฟล์ผู้ใช้ (ถ้ามีตรงกัน)
  const { currentUser } = getAppState();
  const trackSel = document.getElementById('pf_pTrack');
  if (trackSel && currentUser?.plan) {
    const matchedOpt = Array.from(trackSel.options).find(
      (opt) => opt.value === String(currentUser.plan).trim()
    );
    if (matchedOpt) trackSel.value = matchedOpt.value;
  }

  const c1 = document.getElementById('pf_chkPdpa1');
  const c2 = document.getElementById('pf_chkPdpa2');
  if (c1) c1.checked = false;
  if (c2) c2.checked = false;

  if (!tcasDataLoaded) fetchTcasData();
  showPortfolioSubScreen('pf_uploadScreen');
}

function openViewerById(portfolioId) {
  const p = allPortfolios.find((item) => String(item.id) === String(portfolioId));
  if (!p) return;
  triggerHaptic('light');

  const facDisplay =
    p.major && !String(p.faculty || '').includes(p.major)
      ? `${p.faculty} • ${p.major}`
      : p.faculty;

  safeSetText(document.getElementById('pf_vUniTitle'), `${p.university} • ${facDisplay}`);
  safeSetText(
    document.getElementById('pf_vSeniorSub'),
    `โดย ${p.seniorName} (${p.tcasRound} • รุ่น ${p.academicYear || '2569'})`
  );
  safeSetText(document.getElementById('pf_vHighlights'), p.highlights || '-');
  safeSetText(document.getElementById('pf_vTips'), p.interviewTips || '-');

  const tagsRow = document.getElementById('pf_vTagsRow');
  if (tagsRow) {
    tagsRow.innerHTML = `
      <span class="bg-purple-50 text-mstPurple px-2.5 py-1 rounded-lg font-bold text-[10px]">โครงการ: ${escapeHTML(p.projectName || '-')}</span>
      <span class="bg-slate-100 text-gray-700 px-2.5 py-1 rounded-lg font-bold text-[10px]">GPAX: ${escapeHTML(p.gpaxRange || '-')}</span>
      <span class="bg-amber-50 text-amber-800 px-2.5 py-1 rounded-lg font-bold text-[10px]">สไตล์: ${escapeHTML(p.designTag)} (${escapeHTML(p.colorTag || '-')})</span>
    `;
  }

  const contactEl = document.getElementById('pf_vContactCard');
  if (contactEl) {
    contactEl.innerHTML =
      p.mentorshipOpen && p.contactIg
        ? `<p class="font-black text-emerald-700 text-xs"><i class="fa-solid fa-comments mr-1"></i> ช่องทางติดต่อสอบถามรุ่นพี่: <span class="text-gray-900 select-all">${escapeHTML(p.contactIg)}</span></p>`
        : '<p class="font-bold text-gray-500 text-xs"><i class="fa-solid fa-eye-slash mr-1"></i> ปิดรับการติดต่อสอบถามชั่วคราว (ดูเป็นแนวทางเท่านั้น)</p>';
  }

  const rawUrl = /^https?:\/\//i.test(String(p.pdfUrl || '').trim())
    ? String(p.pdfUrl).trim()
    : '';
  let embedUrl = '';
  const match = rawUrl.match(/(?:\/d\/|id=)([a-zA-Z0-9_-]{20,})/);
  if (match && match[1]) {
    embedUrl = `https://drive.google.com/file/d/${match[1]}/preview`;
  } else if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (
        parsed.protocol === 'https:' &&
        ['drive.google.com', 'docs.google.com'].includes(parsed.hostname.toLowerCase())
      ) {
        embedUrl = rawUrl;
      }
    } catch {
      embedUrl = '';
    }
  }
  const frameEl = document.getElementById('pf_vPdfFrame');
  const extBtn = document.getElementById('pf_vExternalBtn');
  if (frameEl) {
    frameEl.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    frameEl.setAttribute('referrerpolicy', 'no-referrer');
    frameEl.src = embedUrl || 'about:blank';
  }
  if (extBtn) extBtn.href = rawUrl || embedUrl || '#';

  const { currentUser } = getAppState();
  const wmLayer = document.getElementById('pf_vWatermarkLayer');
  if (wmLayer && currentUser) {
    const wmText = escapeHTML(`MSTSC • ${currentUser.std_id} ${currentUser.fullName}`);
    wmLayer.innerHTML = Array(12)
      .fill(
        `<span class="text-[10px] font-extrabold text-white -rotate-12 whitespace-nowrap m-2">${wmText}</span>`
      )
      .join('');
  }

  showPortfolioSubScreen('pf_viewerScreen');
  callPortfolioApi({ action: 'recordView', portfolioId: p.id }).catch(() => {});
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = (err) => reject(err);
  });
}

async function submitPortfolio() {
  if (
    !document.getElementById('pf_chkPdpa1')?.checked ||
    !document.getElementById('pf_chkPdpa2')?.checked
  ) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรุณาติ๊กยืนยัน PDPA ทั้ง 2 ข้อ',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const isTcas = document.getElementById('pf_systemType')?.value === 'TCAS';
  let finalUni = '';
  let finalFac = '';
  let finalMajor = '';

  if (isTcas) {
    const tUni = (document.getElementById('pf_tcasUni')?.value || '').trim();
    const tCampus = (document.getElementById('pf_tcasCampus')?.value || '').trim();
    const tFac = (document.getElementById('pf_tcasFaculty')?.value || '').trim();
    const tMajor = (document.getElementById('pf_tcasMajor')?.value || '').trim() || tFac;

    if (!tUni || !tFac) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'กรุณาเลือกมหาวิทยาลัยและคณะให้ครบถ้วน',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }
    finalUni = tCampus && tCampus !== 'วิทยาเขตหลัก' ? `${tUni} (${tCampus})` : tUni;
    finalFac =
      tMajor && tMajor !== tFac && tMajor !== 'สาขาวิชาหลัก' ? `${tFac} (${tMajor})` : tFac;
    finalMajor = tMajor;
  } else {
    const mUni = (document.getElementById('pf_pUni')?.value || '').trim();
    const mFac = (document.getElementById('pf_pFac')?.value || '').trim();
    const mMajor = (document.getElementById('pf_pMajor')?.value || '').trim();
    if (!mUni || !mFac) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'กรุณาระบุชื่อมหาวิทยาลัยและคณะ',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      return;
    }
    finalUni = mUni;
    finalFac = mMajor && mMajor !== mFac ? `${mFac} (${mMajor})` : mFac;
    finalMajor = mMajor;
  }

  const pdfFile = document.getElementById('pf_pPdfFile')?.files?.[0];
  const pdfUrlInput = (document.getElementById('pf_pPdfUrl')?.value || '').trim();
  if (!pdfFile && !pdfUrlInput) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรุณาแนบไฟล์ PDF หรือวางลิงก์ไฟล์ PDF',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }
  if (pdfFile && pdfFile.type !== 'application/pdf') {
    window.Swal?.fire({
      icon: 'error',
      title: 'ชนิดไฟล์ไม่รองรับ',
      text: 'กรุณาอัปโหลดเฉพาะไฟล์เอกสาร PDF เท่านั้น',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }
  if (pdfUrlInput && !/^https:\/\//i.test(pdfUrlInput)) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ลิงก์ไม่ถูกต้อง',
      text: 'กรุณาวางลิงก์ที่ขึ้นต้นด้วย https:// เท่านั้น',
      confirmButtonColor: '#4C1D95',
      customClass: { popup: 'swal-glass' }
    });
    return;
  }

  const submitBtn = document.getElementById('pf_btnSubmitPortfolio');
  if (submitBtn) submitBtn.disabled = true;
  showAppLoader('กำลังอัปโหลดและบันทึกข้อมูล Portfolio...');
  try {
    let pdfBase64 = '';
    if (pdfFile) {
      if (pdfFile.size > 12 * 1024 * 1024) {
        hideAppLoader();
        if (submitBtn) submitBtn.disabled = false;
        window.Swal?.fire({
          icon: 'warning',
          title: 'ไฟล์ขนาดใหญ่เกิน 12MB',
          text: 'กรุณาอัปโหลดขึ้น Google Drive แล้วนำลิงก์มาวางแทน',
          confirmButtonColor: '#4C1D95',
          customClass: { popup: 'swal-glass' }
        });
        return;
      }
      pdfBase64 = await fileToBase64(pdfFile);
    }

    const res = await callPortfolioApi({
      action: 'submitPortfolio',
      pdpaConfirmed: true,
      university: finalUni,
      faculty: finalFac,
      major: finalMajor,
      tcasRound: document.getElementById('pf_pRound')?.value || 'รอบ 1 Portfolio',
      academicYear: (document.getElementById('pf_pYear')?.value || '').trim() || '2569',
      projectName: (document.getElementById('pf_pProject')?.value || '').trim() || '-',
      track: document.getElementById('pf_pTrack')?.value || '',
      gpaxRange: (document.getElementById('pf_pGpax')?.value || '').trim() || '-',
      designTag: document.getElementById('pf_pStyle')?.value || 'TCAS Folio',
      colorTag: (document.getElementById('pf_pColor')?.value || '').trim() || 'ม่วง-เหลือง',
      highlights: (document.getElementById('pf_pHighlights')?.value || '').trim() || '-',
      interviewTips: (document.getElementById('pf_pTips')?.value || '').trim() || '-',
      contactIg: (document.getElementById('pf_pIg')?.value || '').trim(),
      pdfUrl: pdfUrlInput,
      pdfBase64
    });
    hideAppLoader();
    if (submitBtn) submitBtn.disabled = false;

    if (res && res.status === 'success') {
      await window.Swal?.fire({
        icon: 'success',
        title: 'ส่ง Portfolio สำเร็จ!',
        text: res.message,
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
      activePortTab = 'myport';
      await loadPortfolioData();
    } else {
      window.Swal?.fire({
        icon: 'error',
        title: 'ไม่สำเร็จ',
        text: res?.message || 'เกิดข้อผิดพลาด',
        confirmButtonColor: '#4C1D95',
        customClass: { popup: 'swal-glass' }
      });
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
}

async function handlePortfolioCardAction(e) {
  const bmBtn = e.target.closest('button[data-action="toggle-bookmark"]');
  if (bmBtn) {
    triggerHaptic('light');
    const id = bmBtn.dataset.id;
    const p = allPortfolios.find((item) => String(item.id) === String(id));
    if (p) p.isBookmarked = !p.isBookmarked;
    renderPortfolios();
    if (activePortTab === 'myport') renderMyPortfolios();
    await callPortfolioApi({ action: 'toggleBookmark', portfolioId: id });
    return;
  }

  const mentBtn = e.target.closest('button[data-action="toggle-mentorship"]');
  if (mentBtn) {
    showAppLoader('กำลังสลับสถานะการให้คำปรึกษา...');
    await callPortfolioApi({
      action: 'toggleMentorship',
      portfolioId: mentBtn.dataset.id
    });
    hideAppLoader();
    await loadPortfolioData();
    return;
  }

  const delBtn = e.target.closest('button[data-action="delete-portfolio"]');
  if (delBtn) {
    const cf = await window.Swal?.fire({
      icon: 'warning',
      title: 'ยืนยันการลบ Portfolio เล่มนี้?',
      text: 'ข้อมูลจะถูกลบออกจากระบบอย่างถาวร',
      showCancelButton: true,
      confirmButtonColor: '#EF4444',
      confirmButtonText: 'ยืนยันลบ',
      cancelButtonText: 'ยกเลิก',
      customClass: { popup: 'swal-glass' }
    });
    if (cf?.isConfirmed) {
      showAppLoader('กำลังลบข้อมูล...');
      await callPortfolioApi({
        action: 'deletePortfolio',
        portfolioId: delBtn.dataset.id
      });
      hideAppLoader();
      await loadPortfolioData();
    }
    return;
  }

  const emptyUpBtn = e.target.closest('button[data-action="open-upload-empty"]');
  if (emptyUpBtn) {
    openUploadForm();
    return;
  }

  const viewTrigger = e.target.closest('[data-action="open-viewer"]');
  if (viewTrigger) {
    openViewerById(viewTrigger.dataset.id);
  }
}

export function mountNativePortfolio() {
  const root = document.getElementById('view-portfolio');
  if (!root) return;

  root.innerHTML = `
    <!-- 1. การ์ดแจ้งให้ผูกบัญชี MSTSC Connect -->
    <div id="pf_gateScreen" class="hidden flex-col items-center justify-center py-4">
      <div class="bg-white rounded-[28px] p-6 text-center w-full shadow-[0_10px_30px_rgba(76,29,149,0.08)] border border-purple-100 space-y-4">
        <div>
          <img src="/logo.webp" class="w-16 h-16 mx-auto mb-2.5 drop-shadow-xs object-contain" alt="MSTSC">
          <span class="inline-block bg-purple-50 text-mstPurple text-[9.5px] font-extrabold px-3 py-0.5 rounded-full border border-purple-100 uppercase tracking-widest">MSTSC Official</span>
          <h2 class="text-xl font-black text-mstDark mt-1">PORTFOLIO HUB</h2>
          <p class="text-xs font-medium text-gray-500">คลังพอร์ตโฟลิโอรุ่นพี่ ม.ส.ธ. x งานแนะแนว</p>
        </div>

        <div class="bg-gradient-to-br from-purple-50/90 to-white border border-purple-100 rounded-2xl p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-center gap-1.5">
            <span class="bg-mstPurple text-white text-[10px] font-black px-2.5 py-0.5 rounded-full">นักเรียน</span>
            <span class="bg-purple-100 text-mstPurple text-[10px] font-black px-2.5 py-0.5 rounded-full">ครู / บุคลากร</span>
            <span class="bg-amber-100 text-amber-900 text-[10px] font-black px-2.5 py-0.5 rounded-full">ศิษย์เก่า</span>
          </div>
          <p class="text-xs text-gray-600 font-medium leading-relaxed">
            เชื่อมต่อข้อมูลกับระบบกลาง <b>MSTSC Connect</b> ยืนยันตัวตนด้วยอีเมล <b>@mst.ac.th</b> เพียงครั้งเดียวเพื่อเข้าใช้งานคลังพอร์ตโฟลิโอ
          </p>
          <button type="button" id="pf_btnGoConnect" class="w-full bg-gradient-to-r from-mstPurple to-purple-800 text-white py-3.5 px-4 rounded-2xl font-black shadow-md flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-id-card text-mstYellow"></i> ยืนยันตัวตนด้วย MSTSC Connect
          </button>
        </div>

        <button type="button" id="pf_btnGoExternalFeedback" class="w-full bg-slate-50 hover:bg-amber-50/60 text-gray-700 border border-gray-200 py-3 px-4 rounded-2xl font-bold flex items-center justify-center gap-2 text-xs active:scale-95 transition cursor-pointer">
          <i class="fa-solid fa-users text-mstPurple"></i> บุคคลทั่วไป / ผู้ปกครอง (ไปหน้าร้องเรียน)
        </button>
      </div>
    </div>

    <!-- 1.5 หน้าจอโหลดคลังพอร์ตโฟลิโอ (Glassmorphism Loader + Skeleton Cards) -->
    <div id="pf_loadingScreen" class="hidden flex-col space-y-3.5 py-2">
      <div class="bg-white/90 backdrop-blur-xl rounded-[26px] p-6 text-center border border-purple-100/90 shadow-[0_12px_32px_rgba(76,29,149,0.08)] space-y-3.5">
        <div class="mst-loader-mini !p-0 mx-auto">
          ${window.MstscLoader?.svgMarkup || '<div class="w-10 h-10 rounded-full border-2 border-purple-200 border-t-mstPurple animate-spin"></div>'}
        </div>
        <div class="space-y-1">
          <p id="pf_loadingTitle" class="text-sm font-black text-mstPurple">กำลังโหลดคลังพอร์ตโฟลิโอรุ่นพี่...</p>
          <p id="pf_loadingSub" class="text-[11px] font-semibold text-gray-500">กำลังดึงรายการผลงาน TCAS และรีวิวสอบสัมภาษณ์ล่าสุด</p>
        </div>
      </div>

      <div class="space-y-2.5 animate-pulse">
        <div class="bg-white/80 rounded-[22px] p-4 border border-purple-100/70 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="h-3.5 bg-purple-100 rounded-full w-2/5"></div>
            <div class="h-5 bg-amber-100/80 rounded-full w-16"></div>
          </div>
          <div class="h-3 bg-slate-100 rounded-full w-4/5"></div>
          <div class="flex gap-2 pt-1">
            <div class="h-6 bg-purple-50 rounded-lg w-20"></div>
            <div class="h-6 bg-slate-100 rounded-lg w-24"></div>
          </div>
        </div>
        <div class="bg-white/80 rounded-[22px] p-4 border border-purple-100/70 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="h-3.5 bg-purple-100 rounded-full w-1/2"></div>
            <div class="h-5 bg-amber-100/80 rounded-full w-14"></div>
          </div>
          <div class="h-3 bg-slate-100 rounded-full w-3/4"></div>
          <div class="flex gap-2 pt-1">
            <div class="h-6 bg-purple-50 rounded-lg w-24"></div>
            <div class="h-6 bg-slate-100 rounded-lg w-16"></div>
          </div>
        </div>
      </div>
    </div>

    <!-- แถบสลับโหมด 3 ปุ่มด้านบน -->
    <div id="pf_topTabBar" class="hidden grid-cols-3 gap-1.5 bg-white p-1.5 rounded-2xl border border-purple-100 shadow-2xs">
      <button type="button" data-pf-tab="explore" id="pf_tabBtn_explore" class="py-2 px-2 rounded-xl text-[11px] font-black bg-mstPurple text-white shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer">
        <i class="fa-solid fa-book-open"></i> <span>คลังพอร์ต</span>
      </button>
      <button type="button" data-pf-tab="saved" id="pf_tabBtn_saved" class="py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer">
        <i class="fa-solid fa-bookmark"></i> <span>ที่บันทึกไว้</span>
      </button>
      <button type="button" data-pf-tab="myport" id="pf_tabBtn_myport" class="py-2 px-2 rounded-xl text-[11px] font-bold text-gray-600 hover:bg-purple-50 transition flex items-center justify-center gap-1.5 cursor-pointer">
        <i class="fa-solid fa-cloud-arrow-up"></i> <span>พอร์ตของฉัน</span>
      </button>
    </div>

    <!-- 2. หน้าสำรวจคลังพอร์ตโฟลิโอ -->
    <div id="pf_exploreScreen" class="hidden flex-col space-y-3">
      <div class="bg-white rounded-[22px] p-3.5 space-y-2.5 border border-gray-100 shadow-2xs">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-xs font-black text-mstPurple flex items-center gap-1.5 truncate" id="pf_exploreSectionTitle">
              <i class="fa-solid fa-compass text-mstYellow"></i> สำรวจคลังพอร์ตโฟลิโอ
            </span>
            <span id="pf_portCountBadge" class="text-[10px] font-black bg-purple-50 text-mstPurple px-2 py-0.5 rounded-full border border-purple-100 shrink-0">0 เล่ม</span>
          </div>
          <button type="button" id="pf_btnOpenUpload1" class="bg-mstPurple hover:bg-purple-800 text-white font-black px-3 py-1.5 rounded-xl text-[11px] shrink-0 flex items-center gap-1 shadow-xs active:scale-95 transition cursor-pointer">
            <i class="fa-solid fa-plus-circle text-mstYellow"></i> ส่งพอร์ตโฟลิโอ
          </button>
        </div>

        <div class="relative">
          <i class="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-xs"></i>
          <input type="text" id="pf_fltKeyword" class="glass-input pl-9 pr-8 py-2 text-xs" placeholder="พิมพ์ชื่อมหาลัย, คณะ, สาขา, ชื่อรุ่นพี่...">
          <button type="button" id="pf_btnResetFilters" title="ล้างคำค้นหา" class="hidden absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 text-xs cursor-pointer">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="grid grid-cols-3 gap-1.5">
          <select id="pf_fltRound" class="glass-input py-2 px-2 text-[10.5px]">
            <option value="">ทุกรอบ TCAS</option>
            <option value="รอบ 1 Portfolio">รอบ 1 Portfolio</option>
            <option value="รอบ 2 Quota">รอบ 2 Quota</option>
            <option value="รอบ 3 Admission">รอบ 3 Admission</option>
            <option value="โครงการพิเศษ">โครงการพิเศษ</option>
          </select>
          <select id="pf_fltTrack" class="glass-input py-2 px-2 text-[10.5px]">
            <option value="">ทุกแผนการเรียน</option>
            <option value="ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ (S.M.)">S.M. (วิทย์-คณิต)</option>
            <option value="ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ - เทคโนโลยี (S.M.T.)">S.M.T. (เทคโนโลยี)</option>
            <option value="ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ - ภาษาอังกฤษ (S.M.E.)">S.M.E. (อังกฤษ)</option>
            <option value="วิทยาศาสตร์ - คณิตศาสตร์">วิทย์ - คณิต</option>
            <option value="คณิตศาสตร์ - ภาษาอังกฤษ">คณิต - อังกฤษ</option>
            <option value="ศิลป์ภาษาจีน">ศิลป์ภาษาจีน</option>
            <option value="ภาษาไทย - สังคมศึกษา">ไทย - สังคม</option>
          </select>
          <select id="pf_fltStyle" class="glass-input py-2 px-2 text-[10.5px]">
            <option value="">ทุกสไตล์</option>
            <option value="TCAS Folio">TCAS Folio (เล่ม Portfolio สำหรับ TCAS)</option>
            <option value="Minimal">Minimal</option>
            <option value="Infographic">Infographic</option>
            <option value="Creative">Creative</option>
            <option value="Academic">Academic (วิชาการ)</option>
          </select>
        </div>
      </div>

      <div id="pf_portfolioListContainer" class="space-y-2.5"></div>
    </div>

    <!-- 3. หน้าพอร์ตโฟลิโอของฉัน -->
    <div id="pf_myPortScreen" class="hidden flex-col space-y-3">
      <div class="bg-white rounded-[22px] p-4 flex items-center justify-between gap-3 border border-gray-100 shadow-2xs">
        <div>
          <h3 class="text-xs font-black text-mstPurple flex items-center gap-1.5">
            <i class="fa-solid fa-folder-user text-mstYellow"></i> พอร์ตโฟลิโอของฉัน
          </h3>
          <p class="text-[11px] text-gray-500 font-medium mt-0.5">จัดการพอร์ตที่คุณแบ่งปัน หรือสลับสถานะรับให้คำปรึกษาน้องๆ</p>
        </div>
        <button type="button" id="pf_btnOpenUpload2" class="btn-main py-2 px-3.5 text-xs shrink-0">
          <i class="fa-solid fa-cloud-arrow-up"></i> ส่งพอร์ตใหม่
        </button>
      </div>
      <div id="pf_myPortfolioListContainer" class="space-y-2.5"></div>
    </div>

    <!-- 4. หน้าอัปโหลดส่งพอร์ตโฟลิโอ (ครบทุก Label ทางการ + PDPA Checklist) -->
    <div id="pf_uploadScreen" class="hidden flex-col space-y-3.5">
      <div class="bg-white rounded-2xl p-3.5 flex items-center gap-3 border border-purple-100 shadow-2xs">
        <button type="button" id="pf_btnBackFromUpload" class="w-9 h-9 bg-purple-50 hover:bg-purple-100 rounded-xl flex items-center justify-center text-mstPurple border border-purple-100 shrink-0 cursor-pointer">
          <i class="fa-solid fa-arrow-left text-xs"></i>
        </button>
        <div>
          <h3 class="text-xs sm:text-sm font-black text-mstPurple leading-tight">แบ่งปัน Portfolio รุ่นพี่</h3>
          <p class="text-[11px] font-medium text-gray-500">ข้อมูลจะได้รับการตรวจสอบโดยงานแนะแนวและสภานักเรียน</p>
        </div>
      </div>

      <div class="bg-white p-4 rounded-[24px] space-y-3 border border-gray-100 shadow-2xs">
        <div>
          <label for="pf_systemType" class="block text-[11px] font-black text-mstPurple mb-1.5">
            <i class="fa-solid fa-building-columns mr-1"></i> ระบบสถาบันอุดมศึกษา *
          </label>
          <select id="pf_systemType" class="glass-input text-xs py-2.5 px-3">
            <option value="TCAS" selected>มหาวิทยาลัยในระบบ TCAS (ดึงข้อมูลจาก MyTCAS)</option>
            <option value="NON_TCAS">มหาวิทยาลัยนอกระบบ / พิมพ์ชื่อมหาวิทยาลัยเอง</option>
          </select>
        </div>

        <div id="pf_tcasInputs" class="bg-purple-50/60 p-3.5 rounded-2xl border border-purple-100 space-y-2.5">
          <div id="pf_tcasLoadingText" class="text-[11px] text-mstPurple font-bold animate-pulse flex items-center gap-1.5">
            <i class="fas fa-circle-notch fa-spin"></i> กำลังซิงค์รายชื่อมหาวิทยาลัยจาก MyTCAS...
          </div>
          <div>
            <label for="pf_tcasUni" class="block text-[11px] font-bold text-gray-700 mb-1">มหาวิทยาลัย *</label>
            <select id="pf_tcasUni" class="glass-input text-xs py-2.5 px-3" disabled><option value="">-- เลือกมหาวิทยาลัย --</option></select>
          </div>
          <div>
            <label for="pf_tcasCampus" class="block text-[11px] font-bold text-gray-700 mb-1">วิทยาเขต *</label>
            <select id="pf_tcasCampus" class="glass-input text-xs py-2.5 px-3" disabled><option value="">-- เลือกวิทยาเขต --</option></select>
          </div>
          <div>
            <label for="pf_tcasFaculty" class="block text-[11px] font-bold text-gray-700 mb-1">คณะ / หลักสูตร *</label>
            <select id="pf_tcasFaculty" class="glass-input text-xs py-2.5 px-3" disabled><option value="">-- เลือกคณะ --</option></select>
          </div>
          <div>
            <label for="pf_tcasMajor" class="block text-[11px] font-bold text-gray-700 mb-1">สาขาวิชา *</label>
            <select id="pf_tcasMajor" class="glass-input text-xs py-2.5 px-3" disabled><option value="">-- เลือกสาขาวิชา --</option></select>
          </div>
        </div>

        <div id="pf_manualInputs" class="hidden bg-slate-50 p-3.5 rounded-2xl border border-gray-200 space-y-2.5">
          <div>
            <label for="pf_pUni" class="block text-[10.5px] font-bold text-gray-600 mb-1">ชื่อสถาบัน / มหาวิทยาลัย *</label>
            <input type="text" id="pf_pUni" class="glass-input text-xs py-2.5" placeholder="เช่น จุฬาลงกรณ์มหาวิทยาลัย">
          </div>
          <div>
            <label for="pf_pFac" class="block text-[10.5px] font-bold text-gray-600 mb-1">ชื่อคณะ / หลักสูตร *</label>
            <input type="text" id="pf_pFac" class="glass-input text-xs py-2.5" placeholder="เช่น คณะวิทยาศาสตร์">
          </div>
          <div>
            <label for="pf_pMajor" class="block text-[10.5px] font-bold text-gray-600 mb-1">สาขาวิชา</label>
            <input type="text" id="pf_pMajor" class="glass-input text-xs py-2.5" placeholder="เช่น วิทยาการคอมพิวเตอร์">
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div>
            <label for="pf_pRound" class="block text-[10px] font-bold text-gray-500 mb-1">รอบที่ยื่นติด *</label>
            <select id="pf_pRound" class="glass-input text-xs py-2.5 px-2">
              <option value="รอบ 1 Portfolio">รอบ 1 Portfolio</option>
              <option value="รอบ 2 Quota">รอบ 2 Quota</option>
              <option value="รอบ 3 Admission">รอบ 3 Admission</option>
              <option value="โครงการพิเศษ">โครงการพิเศษ</option>
            </select>
          </div>
          <div>
            <label for="pf_pYear" class="block text-[10px] font-bold text-gray-500 mb-1">รุ่นปีการศึกษา (TCAS) *</label>
            <input type="tel" id="pf_pYear" inputmode="numeric" maxlength="4" class="glass-input text-xs py-2.5 text-center" placeholder="เช่น 2569" value="2569">
          </div>
        </div>

        <div>
          <label for="pf_pProject" class="block text-[10px] font-bold text-gray-500 mb-1">ชื่อโครงการที่ใช้ยื่น</label>
          <input type="text" id="pf_pProject" class="glass-input text-xs py-2.5" placeholder="เช่น โครงการผู้มีความสามารถพิเศษทางวิทยาศาสตร์">
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div>
            <label for="pf_pTrack" class="block text-[10px] font-bold text-gray-500 mb-1">สายการเรียนตอน ม.ปลาย *</label>
            <select id="pf_pTrack" class="glass-input text-xs py-2.5 px-2">
              <option value="ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ (S.M.)">S.M. (วิทย์-คณิต)</option>
              <option value="ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ - เทคโนโลยี (S.M.T.)">S.M.T. (เทคโนโลยี)</option>
              <option value="ห้องเรียนพิเศษ วิทยาศาสตร์ - คณิตศาสตร์ - ภาษาอังกฤษ (S.M.E.)">S.M.E. (อังกฤษ)</option>
              <option value="วิทยาศาสตร์ - คณิตศาสตร์">วิทยาศาสตร์ - คณิตศาสตร์</option>
              <option value="คณิตศาสตร์ - ภาษาอังกฤษ">คณิตศาสตร์ - ภาษาอังกฤษ</option>
              <option value="ศิลป์ภาษาจีน">ศิลป์ภาษาจีน</option>
              <option value="ภาษาไทย - สังคมศึกษา">ภาษาไทย - สังคมศึกษา</option>
            </select>
          </div>
          <div>
            <label for="pf_pGpax" class="block text-[10px] font-bold text-gray-500 mb-1">เกรดเฉลี่ยสะสม (GPAX)</label>
            <input type="text" id="pf_pGpax" class="glass-input text-xs py-2.5" placeholder="เช่น 3.75 หรือ 3.50-3.80">
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div>
            <label for="pf_pStyle" class="block text-[10px] font-bold text-gray-500 mb-1">สไตล์การจัดหน้าพอร์ต</label>
            <select id="pf_pStyle" class="glass-input text-xs py-2.5 px-2">
              <option value="TCAS Folio">TCAS Folio (สำหรับยื่นในระบบ TCAS)</option>
              <option value="Minimal">Minimal (เรียบง่าย)</option>
              <option value="Infographic">Infographic (สรุปข้อมูล)</option>
              <option value="Creative">Creative (สร้างสรรค์)</option>
              <option value="Academic">Academic (วิชาการ)</option>
            </select>
          </div>
          <div>
            <label for="pf_pColor" class="block text-[10px] font-bold text-gray-500 mb-1">โทนสีของเล่มพอร์ต</label>
            <input type="text" id="pf_pColor" class="glass-input text-xs py-2.5" placeholder="เช่น ม่วง-เหลือง, น้ำเงิน-ขาว">
          </div>
        </div>
      </div>

      <div class="bg-white p-4 rounded-[24px] space-y-3 border border-gray-100 shadow-2xs">
        <div>
          <label for="pf_pHighlights" class="block text-[11px] font-bold text-gray-700 mb-1">
            <i class="fa-solid fa-award text-mstPurple mr-1"></i> ผลงานเด่นที่ใส่ในเล่มพอร์ต (Highlights)
          </label>
          <textarea id="pf_pHighlights" rows="2" class="glass-input text-xs" placeholder="เช่น โครงงานวิทยาศาสตร์ระดับภาค, สอวน. คอมพิวเตอร์, ประธานสภานักเรียน..."></textarea>
        </div>

        <div>
          <label for="pf_pTips" class="block text-[11px] font-bold text-gray-700 mb-1">
            <i class="fa-solid fa-comments text-mstPurple mr-1"></i> รีวิวคำถามสัมภาษณ์ & คำแนะนำให้น้องๆ
          </label>
          <textarea id="pf_pTips" rows="3" class="glass-input text-xs" placeholder="อาจารย์ถามอะไรบ้าง? บรรยากาศเป็นอย่างไร? ต้องเตรียมตัวอย่างไร?..."></textarea>
        </div>

        <div>
          <label for="pf_pIg" class="block text-[11px] font-bold text-gray-700 mb-1">
            <i class="fa-brands fa-instagram text-pink-600 mr-1"></i> ช่องทางให้น้องทักปรึกษา (ซ่อนได้ตลอดเวลา)
          </label>
          <input type="text" id="pf_pIg" class="glass-input text-xs py-2.5" placeholder="เช่น IG: @username หรือ LINE ID">
        </div>

        <div class="bg-purple-50/70 p-3.5 rounded-2xl border border-purple-100 space-y-2">
          <label for="pf_pPdfFile" class="block text-xs font-black text-mstPurple">
            <i class="fa-solid fa-file-pdf mr-1"></i> ไฟล์เล่ม Portfolio (เลือกอัปโหลดไฟล์ PDF หรือวางลิงก์ Google Drive) *
          </label>
          <input type="file" id="pf_pPdfFile" accept="application/pdf" class="block w-full text-xs text-gray-500 file:mr-2.5 file:py-1.5 file:px-3.5 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-mstPurple file:text-white bg-white p-1.5 rounded-xl border border-gray-200 cursor-pointer">
          <input type="url" id="pf_pPdfUrl" class="glass-input text-xs py-2 bg-white" placeholder="หรือวางลิงก์ไฟล์ PDF บน Google Drive (ตั้งค่าเปิดอ่านทุกคน)">
        </div>
      </div>

      <div class="bg-amber-50 border border-amber-200 p-4 rounded-2xl space-y-2">
        <p class="text-xs font-black text-amber-800">
          <i class="fa-solid fa-shield-halved mr-1"></i> รายการตรวจสอบความปลอดภัยข้อมูลส่วนบุคคล (PDPA)
        </p>
        <label class="flex items-start gap-2 text-xs text-gray-700 cursor-pointer leading-relaxed">
          <input type="checkbox" id="pf_chkPdpa1" class="mt-0.5 rounded accent-mstPurple shrink-0">
          <span>ฉันได้ปิดหรือเบลอ <b>เลขบัตรประชาชน 13 หลัก, ที่อยู่บ้าน และเบอร์โทรศัพท์ส่วนตัว</b> ออกจากไฟล์พอร์ตแล้ว</span>
        </label>
        <label class="flex items-start gap-2 text-xs text-gray-700 cursor-pointer leading-relaxed">
          <input type="checkbox" id="pf_chkPdpa2" class="mt-0.5 rounded accent-mstPurple shrink-0">
          <span>ยินยอมให้เผยแพร่ในคลังพอร์ตโฟลิโอสภานักเรียนและงานแนะแนวพร้อมลายน้ำป้องกันการคัดลอก</span>
        </label>
      </div>

      <button type="button" id="pf_btnSubmitPortfolio" class="btn-main w-full py-3.5 text-xs">
        <i class="fa-solid fa-paper-plane"></i> บันทึกและส่ง Portfolio เข้าระบบ
      </button>
    </div>

    <!-- 5. หน้าเปิดอ่านไฟล์พร้อมลายน้ำไดนามิก + แถบป้ายข้อมูลสำคัญ -->
    <div id="pf_viewerScreen" class="hidden flex-col space-y-3 no-select">
      <div class="bg-white rounded-2xl p-3 flex items-center justify-between gap-2 border border-purple-100 shadow-2xs">
        <button type="button" id="pf_btnCloseViewer" class="w-8 h-8 bg-purple-50 rounded-xl flex items-center justify-center text-mstPurple border border-purple-100 shrink-0 cursor-pointer">
          <i class="fa-solid fa-arrow-left text-xs"></i>
        </button>
        <div class="flex-1 min-w-0 px-1">
          <h3 id="pf_vUniTitle" class="text-xs font-black text-mstPurple truncate"></h3>
          <p id="pf_vSeniorSub" class="text-[10px] font-bold text-gray-500 truncate"></p>
        </div>
        <a id="pf_vExternalBtn" href="#" target="_blank" rel="noopener noreferrer" class="bg-mstYellow text-mstDark text-[10px] font-black px-2.5 py-1.5 rounded-xl shrink-0 flex items-center gap-1">
          <i class="fa-solid fa-up-right-from-square"></i> เปิดเต็มจอ
        </a>
      </div>

      <div class="relative w-full h-[410px] bg-mstDark rounded-2xl overflow-hidden border border-gray-300 shadow-inner">
        <iframe id="pf_vPdfFrame" src="" class="w-full h-full border-0" allow="autoplay"></iframe>
        <div id="pf_vWatermarkLayer" class="pointer-events-none absolute inset-0 overflow-hidden flex flex-wrap content-around justify-around opacity-25 p-3"></div>
      </div>

      <div class="bg-white p-4 rounded-[22px] space-y-3 text-xs border border-gray-100 shadow-2xs">
        <div class="flex flex-wrap gap-1.5 pb-2.5 border-b border-gray-100" id="pf_vTagsRow"></div>
        <div>
          <p class="font-black text-mstPurple mb-1"><i class="fa-solid fa-award mr-1"></i> ผลงานเด่นในเล่ม (Highlights)</p>
          <p id="pf_vHighlights" class="text-gray-700 bg-slate-50 p-3 rounded-xl border border-gray-100 whitespace-pre-line leading-relaxed break-words"></p>
        </div>
        <div>
          <p class="font-black text-mstPurple mb-1"><i class="fa-solid fa-comments mr-1"></i> รีวิวคำถามสัมภาษณ์ & เทคนิคการเตรียมตัว</p>
          <p id="pf_vTips" class="text-gray-700 bg-slate-50 p-3 rounded-xl border border-gray-100 whitespace-pre-line leading-relaxed break-words"></p>
        </div>
        <div id="pf_vContactCard" class="p-3 rounded-xl bg-purple-50 border border-purple-100"></div>
      </div>
    </div>
  `;

  document
    .getElementById('pf_btnGoConnect')
    ?.addEventListener('click', () => navigateToView('connect'));
  document
    .getElementById('pf_btnGoExternalFeedback')
    ?.addEventListener('click', () => navigateToView('feedback'));

  document.getElementById('pf_topTabBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-pf-tab]');
    if (btn) switchPortfolioTab(btn.dataset.pfTab);
  });

  document
    .getElementById('pf_btnOpenUpload1')
    ?.addEventListener('click', openUploadForm);
  document
    .getElementById('pf_btnOpenUpload2')
    ?.addEventListener('click', openUploadForm);
  document
    .getElementById('pf_btnBackFromUpload')
    ?.addEventListener('click', () => switchPortfolioTab('myport'));

  const syncPfClearBtn = () => {
    const kw = document.getElementById('pf_fltKeyword');
    const clearBtn = document.getElementById('pf_btnResetFilters');
    if (clearBtn) clearBtn.classList.toggle('hidden', !(kw?.value || '').trim());
  };
  document.getElementById('pf_fltKeyword')?.addEventListener('input', () => {
    syncPfClearBtn();
    renderPortfolios();
  });
  document.getElementById('pf_btnResetFilters')?.addEventListener('click', () => {
    ['pf_fltKeyword', 'pf_fltRound', 'pf_fltTrack', 'pf_fltStyle'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    syncPfClearBtn();
    renderPortfolios();
  });
  document
    .getElementById('pf_fltRound')
    ?.addEventListener('change', renderPortfolios);
  document
    .getElementById('pf_fltTrack')
    ?.addEventListener('change', renderPortfolios);
  document
    .getElementById('pf_fltStyle')
    ?.addEventListener('change', renderPortfolios);

  document
    .getElementById('pf_systemType')
    ?.addEventListener('change', toggleSystemType);
  document
    .getElementById('pf_tcasUni')
    ?.addEventListener('change', populateCampuses);
  document
    .getElementById('pf_tcasCampus')
    ?.addEventListener('change', populateFaculties);
  document
    .getElementById('pf_tcasFaculty')
    ?.addEventListener('change', populateMajors);

  document
    .getElementById('pf_btnSubmitPortfolio')
    ?.addEventListener('click', submitPortfolio);
  document.getElementById('pf_btnCloseViewer')?.addEventListener('click', () => {
    const frameEl = document.getElementById('pf_vPdfFrame');
    if (frameEl) frameEl.src = '';
    if (activePortTab === 'myport') showPortfolioSubScreen('pf_myPortScreen');
    else showPortfolioSubScreen('pf_exploreScreen');
  });
  document
    .getElementById('pf_viewerScreen')
    ?.addEventListener('contextmenu', (e) => e.preventDefault());

  document
    .getElementById('pf_portfolioListContainer')
    ?.addEventListener('click', handlePortfolioCardAction);
  document
    .getElementById('pf_myPortfolioListContainer')
    ?.addEventListener('click', handlePortfolioCardAction);

  registerNativeViewController('portfolio', async (opts = {}) => {
    fetchTcasData();
    await loadPortfolioData(!portfolioLoadedOnce || Boolean(opts.forceRefresh));
  });
}