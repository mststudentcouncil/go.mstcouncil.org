/**
 * @file regis-student.main.js
 * @description Entry Point แบบ SPA Shell สำหรับหน้ารายงานตัวคณะกรรมการสภานักเรียน (/regis/index.html)
 */

import { ENV_CONFIG } from '../config/env.config.js';
import { RegisService } from '../services/regis.service.js';
import { escapeHTML, safeSetText, stripThaiPrefix } from '../utils/sanitizer.js';
import {
  printSecurityConsoleWarning,
  parseJwtPayload,
  isJwtExpired,
  initWebViewGuard
} from '../utils/ui-helpers.js';
import { initCustomDropdownEngine } from '../ui/custom-dropdown.ui.js';

const REGIS_STUDENT_TEMPLATE = `
  <!-- Sticky Full-Width Top Header (แบบเดียวกับ map.mstcouncil.org) -->
  <header class="sticky top-0 z-40 w-full bg-white/95 backdrop-blur-md border-b border-zinc-100">
    <div class="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5 min-w-0">
        <img src="/logo.webp" class="w-8 h-8 object-contain shrink-0" alt="MSTSC Logo">
        <div class="leading-tight min-w-0">
          <p class="text-[10px] font-bold tracking-[0.14em] uppercase text-zinc-400">MSTSC</p>
          <p class="text-sm font-extrabold tracking-tight text-zinc-950 truncate">REGISTER</p>
        </div>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button id="navLogoutBtn" type="button" class="hidden bg-zinc-950 hover:bg-red-600 text-white px-3.5 py-2 rounded-full text-xs font-semibold transition-all items-center gap-1.5 cursor-pointer">
          <i class="fa-solid fa-power-off text-[11px]"></i> <span class="hidden sm:inline">ออกจากระบบ</span>
        </button>
      </div>
    </div>
  </header>

  <!-- Signed-in Profile Strip (Full-Width) -->
  <div id="userProfileBar" class="hidden w-full bg-zinc-50/80 border-b border-zinc-100 fade-in">
    <div class="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
      <div class="flex items-center gap-3 overflow-hidden">
        <div id="user-avatar" class="w-9 h-9 bg-zinc-950 rounded-full flex items-center justify-center font-extrabold text-sm text-white shrink-0">-</div>
        <div class="overflow-hidden" id="userEmail">
          <div class="font-bold text-sm text-zinc-900 truncate">กำลังโหลด...</div>
          <div class="text-xs text-zinc-500 font-medium">รหัสนักเรียน: -</div>
        </div>
      </div>
      <span id="headerStatusBadge" class="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-white text-[#4C1D95] border border-zinc-200 shrink-0">
        <i class="fa-solid fa-id-badge"></i> คณะกรรมการสภานักเรียน
      </span>
    </div>
  </div>

  <!-- Full-Screen Main Content -->
  <main class="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-12 flex flex-col justify-center">
      <div id="view-initial-load" class="py-14 w-full mx-auto flex flex-col items-center justify-center fade-in">
        <div class="mst-loader-mini !p-0 mb-2">${window.MstscLoader?.svgMarkup || '<div class="loader loader-lg mx-auto"></div>'}</div>
        <p class="text-xs sm:text-sm font-bold text-zinc-600">กำลังโหลดข้อมูลระบบรายงานตัว...</p>
      </div>

      <!-- Closed View -->
      <div id="view-closed" class="hidden text-center w-full max-w-md mx-auto fade-in py-4">
        <div class="bg-white p-7 sm:p-9 rounded-3xl border border-zinc-200 space-y-5">
          <div id="closedIconBox" class="w-16 h-16 mx-auto bg-red-50 text-red-600 rounded-2xl border border-red-100 flex items-center justify-center text-3xl">
            <i class="fa-solid fa-lock"></i>
          </div>
          <div class="space-y-2">
            <h3 id="closedTitleText" class="text-xl font-extrabold text-zinc-950 tracking-tight">ปิดระบบรายงานตัวชั่วคราว</h3>
            <div class="bg-zinc-50 p-4 rounded-2xl border border-zinc-200/80">
              <p class="text-zinc-600 text-xs sm:text-sm font-medium leading-relaxed" id="closedMessageText">ขณะนี้ไม่อยู่ในช่วงเวลาทำการรายงานตัว</p>
            </div>
          </div>
          <div class="pt-4 border-t border-zinc-100">
            <p class="text-xs text-zinc-400 font-semibold">
              <i class="fa-solid fa-circle-info mr-1"></i> หากมีข้อสงสัยกรุณาติดต่อสภานักเรียน
            </p>
          </div>
        </div>
      </div>

      <!-- Login View -->
      <div id="view-login" class="hidden text-center py-2 w-full max-w-md mx-auto fade-in space-y-4">
        <div class="space-y-2">
          <img src="/logo.webp" alt="MSTSC Logo" class="w-16 h-16 mx-auto object-contain">
          <p class="text-[11px] font-bold tracking-[0.14em] uppercase text-[#4C1D95]">SIGN IN TO REGISTER</p>
          <h2 class="text-xl sm:text-2xl font-extrabold tracking-tight text-zinc-950">ระบบรายงานตัวคณะกรรมการสภานักเรียน</h2>
          <p class="text-xs text-zinc-500">สำหรับผู้ที่ผ่านการคัดเลือกเป็นคณะกรรมการสภานักเรียน</p>
        </div>

        <div class="bg-zinc-50/80 border border-zinc-200/80 rounded-2xl p-4 text-left">
          <p class="text-[11px] font-extrabold text-[#4C1D95] uppercase tracking-wider mb-3 flex items-center gap-1.5">
            <i class="fa-solid fa-route"></i> 3 ขั้นตอนการรายงานตัวสภานักเรียน
          </p>
          <div class="grid grid-cols-3 gap-2 text-center">
            <div class="bg-white border border-zinc-200/80 rounded-xl p-2.5 flex flex-col items-center">
              <div class="w-7 h-7 rounded-full bg-zinc-950 text-white font-bold text-xs flex items-center justify-center mb-1.5">1</div>
              <span class="text-[11px] font-semibold text-zinc-600 leading-tight">ยืนยันตัวตนด้วย<br>@mst.ac.th</span>
            </div>
            <div class="bg-white border border-zinc-200/80 rounded-xl p-2.5 flex flex-col items-center">
              <div class="w-7 h-7 rounded-full bg-zinc-950 text-white font-bold text-xs flex items-center justify-center mb-1.5">2</div>
              <span class="text-[11px] font-semibold text-zinc-600 leading-tight">กรอกประวัติและ<br>อัปโหลดรูปถ่าย</span>
            </div>
            <div class="bg-white border border-zinc-200/80 rounded-xl p-2.5 flex flex-col items-center">
              <div class="w-7 h-7 rounded-full bg-zinc-950 text-white font-bold text-xs flex items-center justify-center mb-1.5">3</div>
              <span class="text-[11px] font-semibold text-zinc-600 leading-tight">เข้ากลุ่มแจ้งเตือน<br>และระบบงานสภาฯ</span>
            </div>
          </div>
        </div>

        <div id="webview-warning" class="hidden bg-red-50 border border-red-200 rounded-2xl p-4 text-left w-full">
          <div class="flex items-start gap-3">
            <div class="w-9 h-9 bg-red-100 text-red-600 rounded-full flex items-center justify-center flex-shrink-0 text-base mt-0.5">
              <i class="fa-solid fa-triangle-exclamation"></i>
            </div>
            <div>
              <h3 class="font-bold text-red-700 text-sm mb-1">ไม่รองรับเบราว์เซอร์ในแอปนี้</h3>
              <p class="text-[11px] text-red-600 leading-relaxed mb-2">ไม่สามารถเข้าสู่ระบบด้วย Google ผ่านแอป <b>LINE, IG หรือ FB</b> ได้โดยตรง</p>
              <div class="bg-white p-2 rounded-xl border border-red-100 text-[11px] text-zinc-700 text-center font-bold">
                กรุณากดปุ่มมุมขวาบน แล้วเลือก <b class="text-blue-600">"เปิดในเบราว์เซอร์เริ่มต้น"</b>
              </div>
            </div>
          </div>
        </div>

        <div class="text-left bg-white p-4 rounded-2xl border border-zinc-200">
          <label class="flex items-start cursor-pointer gap-3 group">
            <div class="relative flex items-center justify-center shrink-0 mt-0.5">
              <input type="checkbox" id="login_pdpa_consent" class="peer appearance-none w-5 h-5 border-2 border-zinc-300 rounded-md checked:bg-mst-purple checked:border-mst-purple transition-colors cursor-pointer bg-white">
              <svg class="absolute w-3.5 h-3.5 text-white opacity-0 peer-checked:opacity-100 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path></svg>
            </div>
            <div class="text-xs text-zinc-600 leading-relaxed font-medium select-none">
              <b class="text-zinc-900"><i class="fa-solid fa-user-shield text-[#4C1D95] mr-1"></i>นโยบาย PDPA:</b> ข้าพเจ้ายินยอมตาม <a href="https://mstcouncil.org/legal/?tab=privacy" target="_blank" rel="noopener noreferrer" class="text-[#4C1D95] font-bold underline">นโยบายความเป็นส่วนตัว</a> และ <a href="https://mstcouncil.org/legal/?tab=terms" target="_blank" rel="noopener noreferrer" class="text-[#4C1D95] font-bold underline">ข้อกำหนดการใช้งาน</a> เพื่อใช้ตรวจสอบสิทธิ์และจัดทำทะเบียนประวัติคณะกรรมการสภานักเรียน
            </div>
          </label>
        </div>

        <div id="pdpaPromptHint" class="text-xs font-semibold text-amber-800 bg-amber-50/80 border border-amber-200 rounded-xl py-2.5 px-4">
          <i class="fa-solid fa-hand-pointer mr-1"></i> กรุณาติ๊กยอมรับนโยบาย PDPA ด้านบนเพื่อแสดงปุ่มเข้าสู่ระบบ
        </div>

        <div id="loginBtnWrapper" class="hidden flex-col items-center justify-center pt-1 relative z-10 w-full transition-all duration-300">
          <div id="g_id_onload"
               data-client_id="1055496557-db8sfrkdppd9llpq5qi38e95rt5q8dde.apps.googleusercontent.com"
               data-callback="handleStudentLogin"
               data-auto_prompt="false"
               data-auto_select="false"
               data-hd="mst.ac.th">
          </div>
          <div class="g_id_signin"
               data-type="standard"
               data-size="large"
               data-theme="outline"
               data-text="signin_with"
               data-shape="pill"
               data-logo_alignment="center">
          </div>
          <div class="mt-3 inline-flex items-center justify-center gap-1.5 text-[11px] text-zinc-600 font-semibold bg-zinc-50 py-1.5 px-3.5 rounded-full border border-zinc-200">
            <i class="fa-solid fa-school text-[#4C1D95]"></i> ใช้อีเมลโรงเรียน (@mst.ac.th) เท่านั้น
          </div>
        </div>

        <div id="loginLoader" class="hidden flex-col items-center py-4 relative z-10">
          <div class="loader mb-3"></div>
          <p class="text-xs font-bold text-zinc-700">กำลังตรวจสอบสิทธิ์และดึงข้อมูลประวัติ...</p>
        </div>
      </div>

      <!-- Registration Form View -->
      <div id="registrationForm" class="hidden w-full fade-in space-y-6">
        <div class="bg-zinc-50/80 rounded-2xl p-5 border border-zinc-200/80 flex flex-col sm:flex-row justify-between items-center gap-4">
          <div class="text-center sm:text-left">
            <p class="text-[11px] text-zinc-500 font-bold uppercase tracking-[0.12em] mb-1">ประจำปีการศึกษา</p>
            <p class="text-3xl font-extrabold text-zinc-950 leading-none" id="showStudentYear">...</p>
          </div>
          <div class="text-center sm:text-right">
            <p class="text-[11px] text-zinc-500 font-bold uppercase tracking-[0.12em] mb-1.5">สถานภาพปัจจุบัน</p>
            <span id="showStatusText" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold bg-white border border-zinc-200 text-zinc-700">
              <span class="w-2 h-2 rounded-full bg-zinc-400"></span> กำลังตรวจสอบ
            </span>
          </div>
        </div>

        <div id="stepperNav" class="relative z-10 bg-white border border-zinc-200 rounded-2xl p-4 sm:p-5">
          <div class="flex items-center justify-between relative">
            <div class="absolute top-4 left-[16.67%] right-[16.67%] h-0.5 bg-zinc-200 -z-10 rounded-full overflow-hidden">
              <div id="progressBar" class="h-full w-0 bg-[#4C1D95] transition-all duration-500 rounded-full"></div>
            </div>
            <div class="flex flex-col items-center text-center w-1/3">
              <div id="stepCircle1" class="step-indicator w-9 h-9 rounded-full bg-zinc-950 text-white flex items-center justify-center font-bold text-xs ring-4 ring-zinc-100 transition-all duration-300">1</div>
              <span id="stepLabel1" class="text-[11px] sm:text-xs font-extrabold text-zinc-950 mt-2">1. ข้อมูลส่วนตัว</span>
            </div>
            <div class="flex flex-col items-center text-center w-1/3">
              <div id="stepCircle2" class="step-indicator w-9 h-9 rounded-full bg-zinc-100 text-zinc-400 border border-zinc-200 flex items-center justify-center font-bold text-xs ring-4 ring-white transition-all duration-300">2</div>
              <span id="stepLabel2" class="text-[11px] sm:text-xs font-semibold text-zinc-400 mt-2">2. การติดต่อ/ที่อยู่</span>
            </div>
            <div class="flex flex-col items-center text-center w-1/3">
              <div id="stepCircle3" class="step-indicator w-9 h-9 rounded-full bg-zinc-100 text-zinc-400 border border-zinc-200 flex items-center justify-center font-bold text-xs ring-4 ring-white transition-all duration-300">3</div>
              <span id="stepLabel3" class="text-[11px] sm:text-xs font-semibold text-zinc-400 mt-2">3. สุขภาพ/รูปถ่าย</span>
            </div>
          </div>
        </div>

        <form id="mainForm" class="relative z-10">
          <input type="hidden" id="academic_year">

          <!-- STEP 1 -->
          <div class="step-content bg-white p-5 sm:p-7 rounded-3xl border border-zinc-200" id="step1">
            <h3 class="text-base sm:text-lg font-extrabold mb-5 text-zinc-950 flex items-center gap-2.5 border-b border-zinc-100 pb-3.5">
              <span class="bg-zinc-950 text-white w-7 h-7 rounded-full inline-flex items-center justify-center text-xs">1</span>
              ข้อมูลทั่วไป (Personal Information)
            </h3>
            <div class="grid grid-cols-1 md:grid-cols-12 gap-4">
              <!-- การ์ดข้อมูลจากทะเบียนนักเรียน (แก้ไขไม่ได้) -->
              <div class="md:col-span-12 rounded-2xl bg-zinc-50 border border-zinc-200/80 p-3.5 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[10.5px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                    <i class="fa-solid fa-lock text-[#4C1D95]"></i> ข้อมูลจากทะเบียนนักเรียน
                  </span>
                  <span class="px-2.5 py-0.5 rounded-full bg-white border border-zinc-200 text-[10px] font-bold text-zinc-400">แก้ไขไม่ได้</span>
                </div>
                <div class="bg-white rounded-xl border border-zinc-200/70 px-3.5 py-2.5 space-y-1">
                  <p id="disp_fullname_th" class="text-sm font-extrabold text-zinc-950">-</p>
                  <p class="text-xs font-semibold text-zinc-500">
                    รหัสนักเรียน <span id="disp_std_id" class="font-mono font-bold text-[#4C1D95]">-</span>
                  </p>
                </div>
                <input type="hidden" id="std_id">
                <input type="hidden" id="prefix">
                <input type="hidden" id="fname_th">
                <input type="hidden" id="lname_th">
              </div>

              <div class="md:col-span-6"><label for="fname_en" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">Name (ชื่อภาษาอังกฤษ) <span class="text-red-500">*</span></label><input type="text" id="fname_en" class="input-clean uppercase" placeholder="FIRSTNAME" required></div>
              <div class="md:col-span-6"><label for="lname_en" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">Surname (นามสกุลภาษาอังกฤษ) <span class="text-red-500">*</span></label><input type="text" id="lname_en" class="input-clean uppercase" placeholder="LASTNAME" required></div>
              <div class="md:col-span-4"><label for="nickname" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">ชื่อเล่น <span class="text-red-500">*</span></label><input type="text" id="nickname" class="input-clean" placeholder="กรอกชื่อเล่น" required></div>
              <div class="md:col-span-8">
                <label class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">วัน/เดือน/ปีเกิด (พ.ศ.) <span class="text-red-500">*</span></label>
                <div id="dobSelectGroup" class="grid grid-cols-3 gap-2">
                  <select id="dob_day" class="input-clean" required></select>
                  <select id="dob_month" class="input-clean" required></select>
                  <select id="dob_year" class="input-clean" required></select>
                </div>
                <div id="dobLockedCard" class="hidden rounded-2xl bg-zinc-50 border border-zinc-200/80 px-3.5 py-2.5 items-center justify-between gap-2 min-h-[44px]">
                  <span id="disp_dob_text" class="text-sm font-bold text-zinc-900">-</span>
                  <span class="px-2 py-0.5 rounded-full bg-white border border-zinc-200 text-[10px] font-semibold text-zinc-400 shrink-0"><i class="fa-solid fa-lock text-[9px] mr-0.5"></i>ล็อก</span>
                </div>
              </div>
              <div class="md:col-span-4"><label for="room" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">ห้องเรียน <span class="text-red-500">*</span></label><select id="room" class="input-clean" required></select></div>
              <div class="md:col-span-4"><label for="blood_type" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">หมู่เลือด <span class="text-red-500">*</span></label>
                <select id="blood_type" class="input-clean" required>
                  <option value="" disabled selected hidden>เลือกหมู่เลือด</option>
                  <option value="A">A</option><option value="B">B</option><option value="O">O</option><option value="AB">AB</option><option value="ไม่ทราบ">ไม่ทราบ</option>
                </select>
              </div>
              <div class="md:col-span-4">
                <label for="id_card" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">เลขบัตรประชาชน (13 หลัก) <span class="text-red-500">*</span></label>
                <input type="tel" id="id_card" class="input-clean tracking-widest" maxlength="13" inputmode="numeric" placeholder="XXXXXXXXXXXXX" required>
                <div id="idCardLockedCard" class="hidden rounded-2xl bg-zinc-50 border border-zinc-200/80 px-3.5 py-2.5 items-center justify-between gap-2 min-h-[44px]">
                  <span id="disp_id_card" class="font-mono text-sm font-bold text-zinc-900 tracking-wider">-</span>
                  <span class="px-2 py-0.5 rounded-full bg-white border border-zinc-200 text-[10px] font-semibold text-zinc-400 shrink-0"><i class="fa-solid fa-lock text-[9px] mr-0.5"></i>ล็อก</span>
                </div>
              </div>
            </div>
            <div class="mt-7 pt-5 border-t border-zinc-100 flex justify-end">
              <button type="button" id="btnRegisStep1Next" class="bg-zinc-950 hover:bg-[#4C1D95] text-white px-7 py-3 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-2">
                ถัดไป <i class="fa-solid fa-arrow-right"></i>
              </button>
            </div>
          </div>

          <!-- STEP 2 -->
          <div class="step-content step-hidden bg-white p-5 sm:p-7 rounded-3xl border border-zinc-200" id="step2">
            <h3 class="text-base sm:text-lg font-extrabold mb-5 text-zinc-950 flex items-center gap-2.5 border-b border-zinc-100 pb-3.5">
              <span class="bg-zinc-950 text-white w-7 h-7 rounded-full inline-flex items-center justify-center text-xs">2</span>
              การติดต่อและที่อยู่ปัจจุบัน (Contact & Address)
            </h3>
            <div class="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div class="md:col-span-12 rounded-2xl bg-zinc-50 border border-zinc-200/80 p-3.5 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[10.5px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                    <i class="fa-solid fa-lock text-[#4C1D95]"></i> อีเมลโรงเรียน (@mst.ac.th)
                  </span>
                  <span class="px-2.5 py-0.5 rounded-full bg-white border border-zinc-200 text-[10px] font-bold text-zinc-400">แก้ไขไม่ได้</span>
                </div>
                <div class="bg-white rounded-xl border border-zinc-200/70 px-3.5 py-2.5">
                  <p id="disp_school_email" class="text-xs sm:text-sm font-bold text-zinc-900 truncate">-</p>
                </div>
                <input type="hidden" id="school_email">
              </div>
              <div class="md:col-span-6"><label for="personal_email" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1"><i class="fa-solid fa-envelope text-zinc-400 mr-1"></i> อีเมลส่วนตัว (สำรอง)</label><input type="email" id="personal_email" class="input-clean" placeholder="เช่น example@gmail.com"></div>
              <div class="md:col-span-4"><label for="phone" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1"><i class="fa-solid fa-phone text-zinc-400 mr-1"></i> เบอร์โทรศัพท์ <span class="text-red-500">*</span></label><input type="tel" id="phone" class="input-clean tracking-wider" required placeholder="08XXXXXXXX"></div>
              <div class="md:col-span-4"><label for="line_id" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1"><i class="fa-brands fa-line text-emerald-600 mr-1"></i> Line ID</label><input type="text" id="line_id" class="input-clean" placeholder="ไอดีไลน์"></div>
              <div class="md:col-span-4"><label for="social" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1"><i class="fa-brands fa-instagram text-zinc-400 mr-1"></i> IG / Facebook</label><input type="text" id="social" class="input-clean" placeholder="@username"></div>
              <div class="md:col-span-12 mt-3"><span class="inline-flex items-center bg-zinc-100 text-zinc-800 border border-zinc-200 text-[11px] px-3 py-1 rounded-full font-bold uppercase tracking-wider"><i class="fa-solid fa-map-location-dot text-[#4C1D95] mr-1.5"></i> ที่อยู่ปัจจุบัน</span></div>
              <div class="md:col-span-12"><label for="addr_no" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">บ้านเลขที่ / หมู่ / ซอย / ถนน <span class="text-red-500">*</span></label><input type="text" id="addr_no" class="input-clean" required placeholder="เช่น 123/4 ม.5 ถ.ชนเกษม"></div>
              <div class="md:col-span-6"><label for="district" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">ตำบล/แขวง <span class="text-red-500">*</span></label><input type="text" id="district" class="input-clean" placeholder="พิมพ์เพื่อค้นหาตำบล" required></div>
              <div class="md:col-span-6"><label for="amphoe" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">อำเภอ/เขต <span class="text-red-500">*</span></label><input type="text" id="amphoe" class="input-clean" placeholder="พิมพ์เพื่อค้นหาอำเภอ" required></div>
              <div class="md:col-span-6"><label for="province" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">จังหวัด <span class="text-red-500">*</span></label><input type="text" id="province" class="input-clean" placeholder="พิมพ์เพื่อค้นหาจังหวัด" required></div>
              <div class="md:col-span-6"><label for="zipcode" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">รหัสไปรษณีย์ <span class="text-red-500">*</span></label><input type="text" id="zipcode" class="input-clean tracking-widest" placeholder="พิมพ์รหัสไปรษณีย์" required></div>
              <div class="md:col-span-12 mt-3"><span class="inline-flex items-center bg-zinc-100 text-zinc-800 border border-zinc-200 text-[11px] px-3 py-1 rounded-full font-bold uppercase tracking-wider"><i class="fa-solid fa-users text-[#4C1D95] mr-1.5"></i> ข้อมูลผู้ปกครอง</span></div>
              <div class="md:col-span-6"><label for="parent_name" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">ชื่อ-สกุล ผู้ปกครอง <span class="text-red-500">*</span></label><input type="text" id="parent_name" class="input-clean" placeholder="ชื่อ-นามสกุล ผู้ปกครอง" required></div>
              <div class="md:col-span-6"><label for="parent_phone" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">เบอร์โทรศัพท์ผู้ปกครอง <span class="text-red-500">*</span></label><input type="tel" id="parent_phone" class="input-clean tracking-wider" placeholder="08XXXXXXXX" required></div>
            </div>
            <div class="mt-7 pt-5 border-t border-zinc-100 flex justify-between items-center gap-4">
              <button type="button" id="btnRegisStep2Prev" class="bg-white hover:border-zinc-950 text-zinc-700 border border-zinc-200 px-6 py-3 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-2"><i class="fa-solid fa-arrow-left"></i></button>
              <button type="button" id="btnRegisStep2Next" class="bg-zinc-950 hover:bg-[#4C1D95] text-white px-7 py-3 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-2">ถัดไป <i class="fa-solid fa-arrow-right"></i></button>
            </div>
          </div>

          <!-- STEP 3 -->
          <div class="step-content step-hidden bg-white p-5 sm:p-7 rounded-3xl border border-zinc-200" id="step3">
            <h3 class="text-base sm:text-lg font-extrabold mb-5 text-zinc-950 flex items-center gap-2.5 border-b border-zinc-100 pb-3.5">
              <span class="bg-emerald-600 text-white w-7 h-7 rounded-full inline-flex items-center justify-center text-xs">3</span>
              ข้อมูลสุขภาพ ไซส์เสื้อ และรูปถ่ายหน้าตรง
            </h3>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
              <div>
                <label for="shirt_size" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">ไซส์เสื้อ <span class="text-red-500">*</span></label>
                <select id="shirt_size" class="input-clean font-bold" required>
                  <option value="" disabled selected hidden>เลือกไซส์เสื้อ</option>
                  <option value="S">S</option><option value="M">M</option><option value="L">L</option><option value="XL">XL</option><option value="2XL">2XL</option><option value="3XL">3XL</option>
                </select>
              </div>
              <div><label for="med_condition" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">โรคประจำตัว <span class="text-zinc-400 font-normal">(ถ้าไม่มีใส่ -)</span></label><input type="text" id="med_condition" class="input-clean" placeholder="-" value="-"></div>
              <div><label for="food_limit" class="block text-xs sm:text-sm font-bold text-zinc-700 mb-1">อาหารที่แพ้ <span class="text-zinc-400 font-normal">(ถ้าไม่มีใส่ -)</span></label><input type="text" id="food_limit" class="input-clean" placeholder="-" value="-"></div>
            </div>

            <div class="border border-dashed border-zinc-300 rounded-2xl p-6 text-center hover:border-zinc-950 transition-colors bg-zinc-50/70 mb-5">
              <div id="photoPreviewWrapper" class="hidden mb-4">
                <img id="photoPreviewImg" src="" alt="Preview" class="w-28 h-36 object-cover mx-auto rounded-xl border border-zinc-300 shadow-sm">
              </div>
              <div id="uploadIconBox" class="w-12 h-12 bg-white border border-zinc-200 rounded-2xl flex items-center justify-center mx-auto mb-3 text-[#4C1D95]">
                <i class="fa-solid fa-cloud-arrow-up text-xl"></i>
              </div>
              <h4 class="text-sm sm:text-base font-extrabold text-zinc-950 mb-1">อัปโหลดรูปถ่ายชุดนักเรียนหน้าตรง</h4>
              <p class="text-xs text-zinc-500 mb-4">รองรับไฟล์ภาพ JPG หรือ PNG ขนาดไม่เกิน 10 MB</p>
              <input type="file" id="fileUpload" accept=".pdf,image/png,image/jpeg" class="block w-full text-xs text-zinc-500 file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-mst-yellow file:text-mst-dark cursor-pointer mx-auto max-w-sm bg-white border border-zinc-200 rounded-full p-1">
              <p id="fileNameDisplay" class="text-xs text-emerald-700 mt-3 font-bold hidden bg-emerald-50 py-1.5 px-4 rounded-full border border-emerald-200 inline-block"></p>
              <input type="hidden" id="existing_document_url">
            </div>

            <div class="p-4 bg-red-50/70 rounded-2xl border border-red-200/80 flex items-start gap-3 mb-4">
              <i class="fa-solid fa-triangle-exclamation text-red-600 text-base mt-0.5 shrink-0"></i>
              <div class="text-xs sm:text-sm text-red-800 leading-relaxed">
                <b class="font-extrabold block mb-0.5">คำเตือน: โปรดตรวจสอบข้อมูลก่อนกดบันทึก</b>
                เมื่อบันทึกแล้วคุณจะไม่สามารถแก้ไขข้อมูลด้วยตนเองได้ หากต้องการแก้ไขในภายหลังต้องติดต่อห้องสภานักเรียนเท่านั้น
              </div>
            </div>

            <div class="p-4 bg-zinc-50 rounded-2xl border border-zinc-200">
              <label class="flex items-start cursor-pointer gap-3">
                <input type="checkbox" id="pdpa_consent" class="w-5 h-5 rounded border-zinc-300 mt-0.5 cursor-pointer shrink-0">
                <span class="text-xs sm:text-sm text-zinc-800 font-semibold leading-relaxed">
                  ข้าพเจ้ายืนยันว่าข้อมูลข้างต้นถูกต้องครบถ้วน และยินยอมให้จัดเก็บข้อมูลตาม <a href="https://mstcouncil.org/legal/?tab=privacy" target="_blank" rel="noopener noreferrer" class="text-[#4C1D95] font-bold underline">นโยบายความเป็นส่วนตัว (PDPA)</a> และ <a href="https://mstcouncil.org/legal/?tab=terms" target="_blank" rel="noopener noreferrer" class="text-[#4C1D95] font-bold underline">ข้อกำหนดการใช้งาน</a> เพื่อใช้ในกิจการสภานักเรียน
                </span>
              </label>
            </div>

            <div class="mt-7 flex justify-between items-center pt-5 border-t border-zinc-100 gap-4">
              <button type="button" id="btnRegisStep3Prev" class="bg-white hover:border-zinc-950 text-zinc-700 border border-zinc-200 px-6 py-3 rounded-full text-xs sm:text-sm font-bold transition-all"><i class="fa-solid fa-arrow-left"></i></button>
              <div class="flex items-center gap-3">
                <div id="submitLoader" class="loader hidden"></div>
                <button type="button" id="submitBtn" class="bg-zinc-950 hover:bg-[#4C1D95] text-white px-7 py-3 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-2">
                  <i class="fa-solid fa-paper-plane"></i> บันทึก/รายงานตัว
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>

      <!-- Success Section -->
      <div id="successSection" class="hidden w-full fade-in space-y-5">
        <div class="bg-emerald-50/70 rounded-3xl p-6 border border-emerald-200/80 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div class="flex items-center gap-4 text-center sm:text-left flex-col sm:flex-row">
            <div class="w-14 h-14 bg-emerald-600 text-white rounded-2xl flex items-center justify-center text-2xl shrink-0">
              <i class="fa-solid fa-circle-check"></i>
            </div>
            <div>
              <span class="inline-block bg-white border border-emerald-200 text-emerald-700 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full uppercase tracking-wider">ขั้นตอนที่ 3/3 : เสร็จสมบูรณ์</span>
              <h2 class="text-xl sm:text-2xl font-extrabold text-zinc-950 mt-1">รายงานตัวเรียบร้อยแล้ว</h2>
              <p class="text-zinc-600 text-xs sm:text-sm">ข้อมูลของคุณถูกบันทึกเข้าสู่ฐานข้อมูลคณะกรรมการสภานักเรียนอย่างสมบูรณ์</p>
            </div>
          </div>
          <div class="bg-white px-4 py-2.5 rounded-2xl border border-emerald-200 text-center shrink-0">
            <div class="text-[10px] text-zinc-400 font-bold uppercase">สถานะปัจจุบัน</div>
            <div class="text-xs font-extrabold text-emerald-700"><i class="fa-solid fa-check mr-1"></i> รายงานตัวสำเร็จ</div>
          </div>
        </div>

        <div class="bg-amber-50/70 text-amber-900 px-5 py-3.5 rounded-2xl text-xs sm:text-sm font-semibold border border-amber-200/80 flex items-center gap-3">
          <i class="fa-solid fa-circle-info text-amber-600 text-base shrink-0"></i>
          <span>หากต้องการแก้ไขข้อมูลประวัติในภายหลัง กรุณาติดต่อผู้ดูแลระบบที่ <b>ห้องสภานักเรียน</b></span>
        </div>

        <div class="space-y-5 text-left">
          <!-- การ์ดกลุ่ม Telegram ทั้ง 2 กลุ่ม -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="bg-white p-5 sm:p-6 rounded-3xl border border-zinc-200 flex flex-col justify-between gap-4">
              <div class="space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-1.5 bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                    <i class="fa-solid fa-bullhorn"></i> Public Hearing Alert
                  </span>
                  <i class="fa-brands fa-telegram text-xl text-[#229ED9]"></i>
                </div>
                <h3 class="font-extrabold text-base text-zinc-950">กลุ่มแจ้งเตือนเรื่องร้องเรียน</h3>
                <p class="text-xs text-zinc-500 leading-relaxed">
                  สำหรับรับการแจ้งเตือนเมื่อมีนักเรียนหรือบุคลากรส่งเรื่องร้องเรียนและข้อเสนอแนะเข้ามาในระบบ (ดาวน์โหลดแอป Telegram ก่อนเข้ากลุ่ม)
                </p>
              </div>
              <a id="tgFeedbackLink" href="#" target="_blank" rel="noopener noreferrer" class="hidden w-full text-center bg-[#229ED9] hover:bg-[#1a8bc2] text-white text-xs sm:text-sm font-bold px-5 py-3 rounded-full transition-all flex items-center justify-center gap-2">
                <i class="fa-brands fa-telegram text-base"></i> เข้าร่วมกลุ่มรับเรื่องร้องเรียน
              </a>
            </div>

            <div class="bg-white p-5 sm:p-6 rounded-3xl border border-zinc-200 flex flex-col justify-between gap-4">
              <div class="space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-extrabold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                    <i class="fa-brands fa-line"></i> LINE OA Chat Alert
                  </span>
                  <i class="fa-brands fa-line text-xl text-[#06C755]"></i>
                </div>
                <h3 class="font-extrabold text-base text-zinc-950">กลุ่มแจ้งเตือนและตอบแชท LINE OA</h3>
                <p class="text-xs text-zinc-500 leading-relaxed">
                  สำหรับรับการแจ้งเตือนเมื่อมีข้อความทักเข้ามาทาง LINE Official Account สภานักเรียน พร้อมลิงก์กดเข้าไปตอบกลับได้ทันที
                </p>
              </div>
              <a id="tgLineOaLink" href="#" target="_blank" rel="noopener noreferrer" class="hidden w-full text-center bg-[#06C755] hover:bg-[#05b34c] text-white text-xs sm:text-sm font-bold px-5 py-3 rounded-full transition-all flex items-center justify-center gap-2">
                <i class="fa-brands fa-telegram text-base"></i> เข้าร่วมกลุ่มตอบแชท LINE OA
              </a>
            </div>
          </div>

          <!-- การ์ดเข้าสู่ศูนย์รวมระบบงานสภานักเรียน -->
          <div class="bg-zinc-950 text-white p-6 sm:p-7 rounded-3xl border border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
            <div class="space-y-1.5">
              <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                <i class="fa-solid fa-table-cells-large text-[9px]"></i> MSTSC Admin Portal
              </span>
              <h3 class="text-base sm:text-lg font-extrabold text-white">ศูนย์รวมระบบงานสภานักเรียนทั้งหมด</h3>
              <p class="text-xs text-zinc-400 leading-relaxed">
                เข้าใช้งานระบบหลังบ้าน คู่มือส่งมอบงาน และเครื่องมือทุกฝ่ายได้จากจุดเดียวด้วยอีเมลโรงเรียน (@mst.ac.th)
              </p>
            </div>
            <a href="https://admin.mstcouncil.org/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs sm:text-sm transition shrink-0">
              <span>ไปที่ admin.mstcouncil.org</span>
              <i class="fa-solid fa-arrow-right text-[11px]"></i>
            </a>
          </div>
        </div>
      </div>
  </main>
`;

// ฉีดโครงสร้างหน้าเว็บเข้าสู่ #app-root ทันทีที่โมดูลโหลด
const appRootEl = document.getElementById('app-root');
if (appRootEl) {
  appRootEl.innerHTML = REGIS_STUDENT_TEMPLATE;
}

const fileData = { base64: null, mimeType: null };
const studentAuthData = {};
let cachedSystemSettings = null;
let officialIdPhotoUrl = '';
let usingOfficialPhoto = false;

const today = new Date();
let systemAcademicYear = today.getFullYear() + 543;
if (today.getMonth() < 4 || (today.getMonth() === 4 && today.getDate() < 15)) {
  systemAcademicYear -= 1;
}

function ensureGoogleButtonRendered() {
  const signinEl = document.querySelector('.g_id_signin');
  if (!signinEl) return;
  if (window.google?.accounts?.id) {
    signinEl.innerHTML = '';
    window.google.accounts.id.initialize({
      client_id: ENV_CONFIG.REGIS_GOOGLE_CLIENT_ID,
      callback: window.handleStudentLogin,
      auto_select: false,
      hd: ENV_CONFIG.ALLOWED_EMAIL_DOMAIN
    });
    window.google.accounts.id.renderButton(signinEl, {
      type: 'standard',
      size: 'large',
      theme: 'outline',
      text: 'signin_with',
      shape: 'pill',
      logo_alignment: 'center'
    });
  }
}

function hideAllViews() {
  ['view-initial-load', 'view-closed', 'view-login', 'registrationForm'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.classList.add('hidden');
      el.style.display = 'none';
    }
  });
  document.getElementById('successSection')?.classList.add('hidden');
}

function showView(viewId) {
  hideAllViews();
  const el = document.getElementById(viewId);
  if (el) {
    el.classList.remove('hidden');
    el.style.display = 'block';
  }
  if (viewId === 'view-login') {
    toggleLoginButton();
  }
}

function resetLogin() {
  const loader = document.getElementById('loginLoader');
  if (loader) {
    loader.classList.add('hidden');
    loader.classList.remove('flex');
  }
  toggleLoginButton();
}

function forceBounceToRegisLogin(msg) {
  sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_STD_ID);
  sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_EMAIL);
  sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN);
  hideAllViews();
  document.getElementById('userProfileBar')?.classList.add('hidden');
  const logoutBtn = document.getElementById('navLogoutBtn');
  if (logoutBtn) {
    logoutBtn.classList.add('hidden');
    logoutBtn.style.display = 'none';
  }
  const loginEl = document.getElementById('view-login');
  if (loginEl) {
    loginEl.classList.remove('hidden');
    loginEl.style.display = 'block';
    resetLogin();
  }
  window.Swal?.fire({
    icon: 'info',
    title: 'เซสชันหมดอายุ',
    text: msg || 'กรุณาเข้าสู่ระบบด้วยอีเมล @mst.ac.th ใหม่อีกครั้ง',
    confirmButtonColor: '#6A1B9A'
  });
}

async function apiCall(payload) {
  const idToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN) || '';
  if (payload.action !== 'getSettings' && idToken && isJwtExpired(idToken)) {
    forceBounceToRegisLogin();
    return { status: 'error', isSessionExpired: true, message: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' };
  }

  const res = await RegisService.callStudentApi(payload);
  if (res?.isSessionExpired) {
    forceBounceToRegisLogin(res.message);
  }
  return res;
}

function parseThaiDateClient(tStr) {
  if (!tStr) return null;
  let clean = String(tStr).trim();
  if (clean.includes(' ')) clean = clean.replace(' ', 'T');
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(clean)) {
    clean += /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(clean) ? ':00+07:00' : '+07:00';
  }
  const ms = new Date(clean).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function evaluateSystemWindow(settingsData) {
  if (!settingsData) return { isClosed: false };
  const now = settingsData.server_time ? Number(settingsData.server_time) : Date.now();
  const openTime = parseThaiDateClient(settingsData.open_time);
  const closeTime = parseThaiDateClient(settingsData.close_time);

  if (openTime && now < openTime) {
    return {
      isClosed: true,
      icon: '<i class="fa-solid fa-clock"></i>',
      title: 'ยังไม่ถึงเวลารายงานตัว',
      msg: `ระบบจะเปิดให้รายงานตัวในวันที่<br><b class="text-base text-mst-purple block mt-1.5">${escapeHTML(new Date(openTime).toLocaleString('th-TH'))} น.</b>`
    };
  }
  if (closeTime && now > closeTime) {
    return {
      isClosed: true,
      icon: '<i class="fa-solid fa-calendar-xmark"></i>',
      title: 'ไม่อยู่ในช่วงเวลารายงานตัว',
      msg: `ระบบปิดรับรายงานตัวแล้ว<br><span class="text-xs text-red-500 font-bold block mt-1.5">(วันที่ ${escapeHTML(new Date(closeTime).toLocaleString('th-TH'))} น.)</span>`
    };
  }
  return { isClosed: false };
}

function initDropdownOptions() {
  const $ = window.jQuery;
  if (!$) return;

  let roomHtml = '<option value="" disabled selected hidden>เลือกห้อง</option>';
  for (let i = 1; i <= 10; i++) {
    roomHtml += `<option value="${i}">ห้อง ${i}</option>`;
  }
  $('#room').html(roomHtml);

  const months = [
    'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
  ];
  let dHtml = '<option value="" disabled selected hidden>วัน</option>';
  for (let i = 1; i <= 31; i++) {
    dHtml += `<option value="${String(i).padStart(2, '0')}">${i}</option>`;
  }
  $('#dob_day').html(dHtml);

  let mHtml = '<option value="" disabled selected hidden>เดือน</option>';
  months.forEach((m, i) => {
    mHtml += `<option value="${String(i + 1).padStart(2, '0')}">${m}</option>`;
  });
  $('#dob_month').html(mHtml);

  let yHtml = '<option value="" disabled selected hidden>ปี พ.ศ.</option>';
  const curr = new Date().getFullYear() + 543;
  for (let i = curr; i >= curr - 25; i--) {
    yHtml += `<option value="${i}">${i}</option>`;
  }
  $('#dob_year').html(yHtml);

  const setupThailandAddress = () => {
    if (typeof $.Thailand === 'function') {
      $.Thailand({
        $district: $('#district'),
        $amphoe: $('#amphoe'),
        $province: $('#province'),
        $zipcode: $('#zipcode')
      });
    }
  };

  if (typeof $.Thailand === 'function') {
    setupThailandAddress();
  } else {
    window.addEventListener('load', setupThailandAddress);
  }
}

async function fetchInitialData() {
  const savedStdId = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_STD_ID);
  const savedEmail = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_EMAIL);
  const savedToken = sessionStorage.getItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN);

  try {
    const promises = [apiCall({ action: 'getSettings' })];
    if (savedStdId && savedEmail && savedToken && !isJwtExpired(savedToken)) {
      promises.push(apiCall({ action: 'verifyLogin', std_id: savedStdId, email: savedEmail }));
    } else {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_STD_ID);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_EMAIL);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN);
    }

    const [settingsRes, loginRes] = await Promise.all(promises);
    if (settingsRes && settingsRes.status === 'success') {
      cachedSystemSettings = settingsRes.data;
    }

    const sysWindow = evaluateSystemWindow(cachedSystemSettings);

    if (loginRes && loginRes.status === 'success') {
      const d = loginRes.existing_data || {};
      const isAlreadyRegistered = d.status === 'รายงานตัวสำเร็จ' || (d.addr_no && d.phone);

      if (isAlreadyRegistered || !sysWindow.isClosed) {
        renderStudentSession(savedStdId, savedEmail, loginRes);
        return;
      }
    }

    hideAllViews();

    if (sysWindow.isClosed) {
      document.getElementById('view-login')?.remove();
      document.getElementById('registrationForm')?.remove();

      const iconBox = document.getElementById('closedIconBox');
      const titleEl = document.getElementById('closedTitleText');
      const msgEl = document.getElementById('closedMessageText');
      if (iconBox) iconBox.innerHTML = sysWindow.icon;
      safeSetText(titleEl, sysWindow.title);
      if (msgEl) msgEl.innerHTML = sysWindow.msg;

      showView('view-closed');
      if (savedStdId) {
        const logoutBtn = document.getElementById('navLogoutBtn');
        if (logoutBtn) {
          logoutBtn.classList.remove('hidden');
          logoutBtn.style.display = 'flex';
        }
      }
    } else {
      showView('view-login');
    }
  } catch {
    showView('view-login');
  }
}

async function refreshDataSilently(btn) {
  const targetBtn = btn || document.getElementById('btnRefresh');
  const originalHtml = targetBtn ? targetBtn.innerHTML : '';
  if (targetBtn) {
    targetBtn.innerHTML =
      '<i class="fa-solid fa-rotate-right fa-spin"></i> <span class="hidden md:inline">กำลังอัปเดต...</span>';
    targetBtn.disabled = true;
  }
  try {
    await fetchInitialData();
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'success',
      title: 'อัปเดตข้อมูลล่าสุดแล้ว',
      showConfirmButton: false,
      timer: 1500
    });
  } catch {
    window.Swal?.fire({
      toast: true,
      position: 'top-end',
      icon: 'error',
      title: 'อัปเดตข้อมูลไม่สำเร็จ',
      showConfirmButton: false,
      timer: 1500
    });
  } finally {
    if (targetBtn) {
      targetBtn.innerHTML = originalHtml;
      targetBtn.disabled = false;
    }
  }
}

window.handleStudentLogin = async (response) => {
  const consentEl = document.getElementById('login_pdpa_consent');
  if (consentEl && !consentEl.checked) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'กรุณายอมรับนโยบาย PDPA',
      text: 'โปรดติ๊กยอมรับนโยบายคุ้มครองข้อมูลส่วนบุคคลก่อนเข้าสู่ระบบ',
      confirmButtonColor: '#6A1B9A'
    });
    return;
  }

  const wrapper = document.getElementById('loginBtnWrapper');
  const loader = document.getElementById('loginLoader');
  if (wrapper) wrapper.classList.add('hidden');
  if (loader) {
    loader.classList.remove('hidden');
    loader.classList.add('flex');
  }

  try {
    const payload = parseJwtPayload(response?.credential);
    const email = String(payload?.email || '');

    if (!email.endsWith(`@${ENV_CONFIG.ALLOWED_EMAIL_DOMAIN}`)) {
      window.Swal?.fire({
        icon: 'error',
        title: 'ปฏิเสธการเข้าถึง',
        text: 'กรุณาใช้อีเมลของโรงเรียน (@mst.ac.th) เท่านั้น',
        confirmButtonColor: '#6A1B9A'
      });
      resetLogin();
      return;
    }

    const emailPrefix = email.split('@')[0];
    let stdId = emailPrefix;

    if (/^\d{7}$/.test(emailPrefix)) {
      stdId = emailPrefix.substring(2);
    } else if (/^\d{5}$/.test(emailPrefix)) {
      stdId = emailPrefix;
    } else {
      window.Swal?.fire({
        icon: 'error',
        title: 'รูปแบบอีเมลไม่ถูกต้อง',
        text: 'อีเมลไม่ตรงตามรูปแบบ (รหัสนักเรียน@mst.ac.th)',
        confirmButtonColor: '#6A1B9A'
      });
      resetLogin();
      return;
    }

    sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN, response.credential);
    const data = await apiCall({ action: 'verifyLogin', std_id: stdId, email });

    if (data && data.status === 'success') {
      sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_STD_ID, data.std_id || stdId);
      sessionStorage.setItem(ENV_CONFIG.STORAGE_KEYS.REGIS_EMAIL, email);
      renderStudentSession(data.std_id || stdId, email, data);
    } else {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN);
      window.Swal?.fire({
        icon: 'warning',
        title: 'ไม่พบสิทธิ์รายงานตัว',
        text: data?.message || 'รหัสนักเรียนของคุณยังไม่มีรายชื่อในระบบรายงานตัว',
        confirmButtonColor: '#6A1B9A'
      });
      resetLogin();
    }
  } catch {
    window.Swal?.fire({
      icon: 'error',
      title: 'ระบบขัดข้อง',
      text: 'เกิดข้อผิดพลาดในการตรวจสอบข้อมูล กรุณาลองใหม่อีกครั้ง',
      confirmButtonColor: '#6A1B9A'
    });
    resetLogin();
  }
};

function renderStudentSession(stdId, email, data) {
  const $ = window.jQuery;
  hideAllViews();

  const logoutBtn = document.getElementById('navLogoutBtn');
  if (logoutBtn) {
    logoutBtn.classList.remove('hidden');
    logoutBtn.style.display = 'flex';
  }

  studentAuthData.std_id = stdId;
  studentAuthData.email = email;

  $('#school_email').val(email);
  safeSetText(document.getElementById('disp_school_email'), email || '-');

  const d = data.existing_data || {};
  let displayName = email;
  if (d.fname_th) {
    displayName = stripThaiPrefix(`${d.fname_th} ${d.lname_th || ''}`).trim() || email;
  }

  const initials = (d.fname_th ? d.fname_th.charAt(0) : email.charAt(0)).toUpperCase();
  safeSetText(document.getElementById('user-avatar'), initials);

  const userEmailEl = document.getElementById('userEmail');
  if (userEmailEl) {
    userEmailEl.innerHTML = `
      <div class="font-bold text-sm text-zinc-950 truncate">${escapeHTML(displayName)}</div>
      <div class="text-xs text-zinc-500 font-medium">รหัสนักเรียน: <b class="text-zinc-900">${escapeHTML(stdId)}</b> · ปีการศึกษา: <b class="text-[#4C1D95]">${escapeHTML(d.academic_year || systemAcademicYear)}</b></div>
    `;
  }
  document.getElementById('userProfileBar')?.classList.remove('hidden');

  const resolvedStdId = d.std_id || stdId;
  const resolvedPrefix = d.prefix || 'นาย';
  const resolvedFname = d.fname_th || '';
  const resolvedLname = d.lname_th || '';
  $('#std_id').val(resolvedStdId);
  $('#prefix').val(resolvedPrefix);
  $('#fname_th').val(resolvedFname);
  $('#lname_th').val(resolvedLname);
  safeSetText(document.getElementById('disp_std_id'), resolvedStdId || '-');
  safeSetText(
    document.getElementById('disp_fullname_th'),
    stripThaiPrefix(`${resolvedFname} ${resolvedLname}`).replace(/\s+/g, ' ').trim() || '-'
  );
  $('#fname_en').val(d.fname_en || '');
  $('#lname_en').val(d.lname_en || '');
  $('#nickname').val(d.nickname || '');
  $('#blood_type').val(d.blood_type || '');
  $('#room').val(d.room || '');
  $('#id_card').val(d.id_card || '');
  $('#personal_email').val(d.personal_email || '');
  $('#phone').val(d.phone ? (String(d.phone).startsWith('0') ? d.phone : '0' + d.phone) : '');
  $('#line_id').val(d.line_id || '');
  $('#social').val(d.social || '');
  $('#parent_name').val(d.parent_name || '');
  $('#parent_phone').val(
    d.parent_phone ? (String(d.parent_phone).startsWith('0') ? d.parent_phone : '0' + d.parent_phone) : ''
  );
  $('#addr_no').val(d.addr_no || '');
  $('#district').val(d.district || '');
  $('#amphoe').val(d.amphoe || '');
  $('#province').val(d.province || '');
  $('#zipcode').val(d.zipcode || '');
  $('#med_condition').val(d.med_condition || '-');
  $('#food_limit').val(d.food_limit || '-');
  $('#shirt_size').val(d.shirt_size || '');
  $('#existing_document_url').val(d.document_url || '');
  $('#academic_year').val(d.academic_year || systemAcademicYear);

  if (d.birthdate) {
    const dateObj = new Date(d.birthdate);
    if (!Number.isNaN(dateObj.getTime())) {
      $('#dob_year').val(dateObj.getFullYear() + 543);
      $('#dob_month').val(String(dateObj.getMonth() + 1).padStart(2, '0'));
      $('#dob_day').val(String(dateObj.getDate()).padStart(2, '0'));
    }
  }

  if (d.id_card && String(d.id_card).trim() !== '') {
    $('#id_card').addClass('hidden');
    const idCardBox = document.getElementById('idCardLockedCard');
    safeSetText(document.getElementById('disp_id_card'), String(d.id_card).trim());
    idCardBox?.classList.remove('hidden');
    idCardBox?.classList.add('flex');
  }

  if (d.birthdate) {
    const bDateObj = new Date(d.birthdate);
    if (!Number.isNaN(bDateObj.getTime())) {
      document.getElementById('dobSelectGroup')?.classList.add('hidden');
      const dobBox = document.getElementById('dobLockedCard');
      safeSetText(
        document.getElementById('disp_dob_text'),
        bDateObj.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })
      );
      dobBox?.classList.remove('hidden');
      dobBox?.classList.add('flex');
    }
  }

  // ดึงรูปถ่ายจากบัตรประจำตัวดิจิทัลอัตโนมัติ (เหมือนระบบรับสมัคร)
  const fetchedOfficialPhoto =
    data.officialPhotoUrl || d.officialPhotoUrl || d.official_photo_url || '';
  if (fetchedOfficialPhoto) {
    officialIdPhotoUrl = fetchedOfficialPhoto;
    applyOfficialPhotoPreview();
  } else {
    officialIdPhotoUrl = '';
    usingOfficialPhoto = false;
  }

  const isAlreadyRegistered = d.status === 'รายงานตัวสำเร็จ' || (d.addr_no && d.phone);
  if (isAlreadyRegistered) {
    applyVerifiedTelegramLinks(data.telegram_links);
    document.getElementById('successSection')?.classList.remove('hidden');
    return;
  }

  const sysWindow = evaluateSystemWindow(cachedSystemSettings);
  if (sysWindow.isClosed) {
    document.getElementById('registrationForm')?.remove();
    const iconBox = document.getElementById('closedIconBox');
    const titleEl = document.getElementById('closedTitleText');
    const msgEl = document.getElementById('closedMessageText');
    if (iconBox) iconBox.innerHTML = sysWindow.icon;
    safeSetText(titleEl, sysWindow.title);
    if (msgEl) msgEl.innerHTML = sysWindow.msg;
    showView('view-closed');
    return;
  }

  const stuYear = Number.parseInt(d.academic_year, 10);
  safeSetText(document.getElementById('showStudentYear'), String(stuYear || systemAcademicYear));

  let statusHtml = '';
  const statusEl = document.getElementById('showStatusText');
  if (!stuYear) {
    statusHtml = '<span class="w-2 h-2 rounded-full bg-gray-500"></span> ไม่ระบุปีการศึกษา';
    if (statusEl) {
      statusEl.className =
        'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs sm:text-sm font-bold bg-gray-200 text-gray-700 shadow-xs';
    }
  } else if (stuYear === systemAcademicYear) {
    statusHtml = '<span class="w-2 h-2 rounded-full bg-green-500 animate-pulse"></span> กำลังดำรงตำแหน่ง';
    if (statusEl) {
      statusEl.className =
        'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs sm:text-sm font-bold bg-green-100 text-green-700 shadow-xs';
    }
  } else if (stuYear < systemAcademicYear) {
    statusHtml = '<span class="w-2 h-2 rounded-full bg-yellow-500"></span> ที่ปรึกษาสภานักเรียน';
    if (statusEl) {
      statusEl.className =
        'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs sm:text-sm font-bold bg-yellow-100 text-yellow-700 shadow-xs';
    }
  } else {
    statusHtml = '<span class="w-2 h-2 rounded-full bg-blue-500"></span> ว่าที่คณะกรรมการ';
    if (statusEl) {
      statusEl.className =
        'inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs sm:text-sm font-bold bg-blue-100 text-blue-700 shadow-xs';
    }
  }
  if (statusEl) statusEl.innerHTML = statusHtml;

  showView('registrationForm');
}

function toggleLoginButton() {
  const btnWrapper = document.getElementById('loginBtnWrapper');
  const hintEl = document.getElementById('pdpaPromptHint');
  const consentEl = document.getElementById('login_pdpa_consent');
  if (!btnWrapper || !consentEl) return;

  if (consentEl.checked) {
    hintEl?.classList.add('hidden');
    btnWrapper.classList.remove('hidden');
    btnWrapper.classList.add('flex', 'fade-in');
    setTimeout(ensureGoogleButtonRendered, 50);
  } else {
    hintEl?.classList.remove('hidden');
    btnWrapper.classList.add('hidden');
    btnWrapper.classList.remove('flex', 'fade-in');
  }
}

function confirmLogout() {
  window.Swal?.fire({
    title: 'ออกจากระบบ?',
    text: 'คุณต้องการออกจากระบบใช่หรือไม่',
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#dc2626',
    cancelButtonColor: '#6b7280',
    confirmButtonText: 'ออกจากระบบ',
    cancelButtonText: 'ยกเลิก',
    customClass: { confirmButton: 'rounded-xl', cancelButton: 'rounded-xl' }
  }).then((result) => {
    if (result.isConfirmed) {
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_STD_ID);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_EMAIL);
      sessionStorage.removeItem(ENV_CONFIG.STORAGE_KEYS.REGIS_ID_TOKEN);
      window.location.reload();
    }
  });
}

function updateProgress(step) {
  for (let i = 1; i <= 3; i++) {
    const circle = document.getElementById(`stepCircle${i}`);
    const label = document.getElementById(`stepLabel${i}`);
    if (!circle || !label) continue;

    if (i < step) {
      circle.className =
        'step-indicator w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-xs ring-4 ring-emerald-50 transition-all duration-300';
      circle.innerHTML = '<i class="fa-solid fa-check"></i>';
      label.className = 'text-[11px] sm:text-xs font-extrabold text-emerald-700 mt-2';
    } else if (i === step) {
      circle.className =
        'step-indicator w-9 h-9 rounded-full bg-zinc-950 text-white flex items-center justify-center font-bold text-xs ring-4 ring-zinc-100 transition-all duration-300';
      safeSetText(circle, String(i));
      label.className = 'text-[11px] sm:text-xs font-extrabold text-zinc-950 mt-2';
    } else {
      circle.className =
        'step-indicator w-9 h-9 rounded-full bg-zinc-100 text-zinc-400 border border-zinc-200 flex items-center justify-center font-bold text-xs ring-4 ring-white transition-all duration-300';
      safeSetText(circle, String(i));
      label.className = 'text-[11px] sm:text-xs font-semibold text-zinc-400 mt-2';
    }
  }
  const bar = document.getElementById('progressBar');
  if (bar) {
    bar.style.width = step === 1 ? '0%' : step === 2 ? '50%' : '100%';
  }
}

function nextStep(step) {
  const $ = window.jQuery;
  if (step === 1) {
    if (
      !$('#nickname').val() ||
      !$('#dob_year').val() ||
      !$('#room').val() ||
      !$('#fname_en').val() ||
      !$('#lname_en').val() ||
      !$('#id_card').val() ||
      !$('#blood_type').val()
    ) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'ข้อมูลไม่ครบถ้วน',
        text: 'กรุณากรอกข้อมูลที่มีเครื่องหมายดอกจัน (*) ให้ครบทุกช่อง',
        confirmButtonColor: '#6A1B9A'
      });
      return;
    }
    if (!/^\d{13}$/.test(String($('#id_card').val() || '').trim())) {
      window.Swal?.fire({
        icon: 'warning',
        title: 'เลขบัตรประชาชนไม่ถูกต้อง',
        text: 'กรุณากรอกเลขบัตรประชาชนเป็นตัวเลข 13 หลักเท่านั้น',
        confirmButtonColor: '#6A1B9A'
      });
      return;
    }
  }

  if (
    step === 2 &&
    (!$('#phone').val() ||
      !$('#addr_no').val() ||
      !$('#district').val() ||
      !$('#parent_name').val() ||
      !$('#parent_phone').val())
  ) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ข้อมูลไม่ครบถ้วน',
      text: 'กรุณากรอกข้อมูลการติดต่อ ที่อยู่ และข้อมูลผู้ปกครองให้ครบถ้วน',
      confirmButtonColor: '#6A1B9A'
    });
    return;
  }

  document.getElementById(`step${step}`)?.classList.add('step-hidden');
  document.getElementById(`step${step + 1}`)?.classList.remove('step-hidden');
  updateProgress(step + 1);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function prevStep(step) {
  document.getElementById(`step${step}`)?.classList.add('step-hidden');
  document.getElementById(`step${step - 1}`)?.classList.remove('step-hidden');
  updateProgress(step - 1);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function applyOfficialPhotoPreview() {
  if (!officialIdPhotoUrl) return;
  const previewWrapper = document.getElementById('photoPreviewWrapper');
  const previewImg = document.getElementById('photoPreviewImg');
  const uploadIconBox = document.getElementById('uploadIconBox');
  const fileNameEl = document.getElementById('fileNameDisplay');
  const fileInput = document.getElementById('fileUpload');

  usingOfficialPhoto = true;
  fileData.base64 = null;
  fileData.mimeType = null;
  if (fileInput) fileInput.value = '';
  if (previewImg) previewImg.src = officialIdPhotoUrl;
  previewWrapper?.classList.remove('hidden');
  uploadIconBox?.classList.add('hidden');
  if (fileNameEl) {
    fileNameEl.innerHTML =
      '<i class="fa-solid fa-id-card mr-1"></i> ดึงรูปจากบัตรประจำตัวดิจิทัลแล้ว (กดเลือกไฟล์ด้านบนได้หากต้องการเปลี่ยนรูป)';
    fileNameEl.classList.remove('hidden');
  }
}

function handleFileUploadChange(e) {
  const file = e.target.files?.[0];
  if (!file) {
    if (officialIdPhotoUrl) applyOfficialPhotoPreview();
    return;
  }

  if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) {
    window.Swal?.fire({
      icon: 'error',
      title: 'ชนิดไฟล์ไม่รองรับ',
      text: 'รองรับเฉพาะไฟล์รูปภาพ JPG, PNG, WEBP หรือ PDF เท่านั้น',
      confirmButtonColor: '#6A1B9A'
    });
    e.target.value = '';
    return;
  }

  if (file.size > 10 * 1024 * 1024) {
    window.Swal?.fire({
      icon: 'error',
      title: 'ขนาดไฟล์เกินกำหนด',
      text: 'กรุณาอัปโหลดไฟล์ขนาดไม่เกิน 10MB',
      confirmButtonColor: '#6A1B9A'
    });
    e.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = (event) => {
    const resultStr = String(event.target?.result || '');
    fileData.base64 = resultStr.split(',')[1] || null;
    fileData.mimeType = file.type;
    usingOfficialPhoto = false;

    const fileNameEl = document.getElementById('fileNameDisplay');
    if (fileNameEl) {
      fileNameEl.innerHTML = `<i class="fa-solid fa-check-circle mr-1"></i> แนบไฟล์สำเร็จ: ${escapeHTML(file.name)}`;
      fileNameEl.classList.remove('hidden');
    }

    const previewImg = document.getElementById('photoPreviewImg');
    const previewWrapper = document.getElementById('photoPreviewWrapper');
    const uploadIconBox = document.getElementById('uploadIconBox');

    if (file.type.startsWith('image/')) {
      if (previewImg) previewImg.src = resultStr;
      previewWrapper?.classList.remove('hidden');
      uploadIconBox?.classList.add('hidden');
    } else {
      previewWrapper?.classList.add('hidden');
      uploadIconBox?.classList.remove('hidden');
    }
  };
  reader.readAsDataURL(file);
}

function applyVerifiedTelegramLinks(tgLinks) {
  const fbEl = document.getElementById('tgFeedbackLink');
  const oaEl = document.getElementById('tgLineOaLink');
  if (fbEl && /^https:\/\/t\.me\//i.test(tgLinks?.feedback_group || '')) {
    fbEl.href = tgLinks.feedback_group;
    fbEl.classList.remove('hidden');
  }
  if (oaEl && /^https:\/\/t\.me\//i.test(tgLinks?.line_oa_group || '')) {
    oaEl.href = tgLinks.line_oa_group;
    oaEl.classList.remove('hidden');
  }
}

async function submitData() {
  const $ = window.jQuery;
  if (!$('#shirt_size').val()) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'ข้อมูลไม่ครบ',
      text: 'กรุณาเลือกไซส์เสื้อก่อนบันทึกข้อมูล',
      confirmButtonColor: '#6A1B9A'
    });
    return;
  }
  if (!document.getElementById('pdpa_consent')?.checked) {
    window.Swal?.fire({
      icon: 'warning',
      title: 'แจ้งเตือน',
      text: 'กรุณายอมรับข้อตกลงความปลอดภัยของข้อมูล (PDPA)',
      confirmButtonColor: '#6A1B9A'
    });
    return;
  }

  document.getElementById('submitBtn')?.classList.add('hidden');
  document.getElementById('submitLoader')?.classList.remove('hidden');

  let birthISO = '';
  if ($('#dob_day').val() && $('#dob_month').val() && $('#dob_year').val()) {
    birthISO = `${Number($('#dob_year').val()) - 543}-${$('#dob_month').val()}-${$('#dob_day').val()}`;
  }

  const payload = {
    action: 'saveData',
    std_id: studentAuthData.std_id,
    academic_year: $('#academic_year').val(),
    prefix: $('#prefix').val(),
    fname_th: $('#fname_th').val(),
    lname_th: $('#lname_th').val(),
    fname_en: String($('#fname_en').val() || '').trim().toUpperCase(),
    lname_en: String($('#lname_en').val() || '').trim().toUpperCase(),
    nickname: String($('#nickname').val() || '').trim(),
    birthdate: birthISO,
    blood_type: $('#blood_type').val(),
    room: $('#room').val(),
    id_card: String($('#id_card').val() || '').trim(),
    school_email: String($('#school_email').val() || '').trim(),
    personal_email: String($('#personal_email').val() || '').trim(),
    phone: String($('#phone').val() || '').trim(),
    line_id: String($('#line_id').val() || '').trim(),
    social: String($('#social').val() || '').trim(),
    parent_name: String($('#parent_name').val() || '').trim(),
    parent_phone: String($('#parent_phone').val() || '').trim(),
    addr_no: String($('#addr_no').val() || '').trim(),
    district: String($('#district').val() || '').trim(),
    amphoe: String($('#amphoe').val() || '').trim(),
    province: String($('#province').val() || '').trim(),
    zipcode: String($('#zipcode').val() || '').trim(),
    med_condition: String($('#med_condition').val() || '').trim() || '-',
    food_limit: String($('#food_limit').val() || '').trim() || '-',
    shirt_size: $('#shirt_size').val(),
    document_url: $('#existing_document_url').val(),
    useOfficialPhoto: Boolean(!fileData.base64 && usingOfficialPhoto && officialIdPhotoUrl),
    fileBase64: fileData.base64,
    mimeType: fileData.mimeType
  };

  try {
    const result = await apiCall(payload);
    if (!result || result.isSessionExpired) return;

    if (result.status === 'success') {
      applyVerifiedTelegramLinks(result.telegram_links);
      window.Swal?.fire({
        title: 'รายงานตัวสำเร็จ!',
        text: 'ระบบได้จัดเก็บข้อมูลรายงานตัวของคุณเรียบร้อยแล้ว',
        icon: 'success',
        confirmButtonColor: '#6A1B9A',
        confirmButtonText: 'เข้าสู่กลุ่มแจ้งเตือนและระบบงานสภาฯ',
        customClass: { confirmButton: 'rounded-xl font-bold' }
      }).then(() => {
        const formEl = document.getElementById('registrationForm');
        if (formEl) formEl.style.display = 'none';
        document.getElementById('successSection')?.classList.remove('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    } else {
      window.Swal?.fire({
        icon: 'error',
        title: 'เกิดข้อผิดพลาด',
        text: result.message || 'ไม่สามารถบันทึกข้อมูลได้',
        confirmButtonColor: '#6A1B9A'
      });
    }
  } catch {
    window.Swal?.fire({
      icon: 'error',
      title: 'ระบบขัดข้อง',
      text: 'ไม่สามารถส่งข้อมูลได้ กรุณาลองใหม่อีกครั้ง',
      confirmButtonColor: '#6A1B9A'
    });
  } finally {
    document.getElementById('submitBtn')?.classList.remove('hidden');
    document.getElementById('submitLoader')?.classList.add('hidden');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  printSecurityConsoleWarning();
  initWebViewGuard();
  initCustomDropdownEngine();
  initDropdownOptions();

  document.getElementById('btnRefresh')?.addEventListener('click', function () {
    refreshDataSilently(this);
  });
  document.getElementById('navLogoutBtn')?.addEventListener('click', confirmLogout);
  document.getElementById('login_pdpa_consent')?.addEventListener('change', toggleLoginButton);
  toggleLoginButton();

  document.getElementById('btnRegisStep1Next')?.addEventListener('click', () => nextStep(1));
  document.getElementById('btnRegisStep2Prev')?.addEventListener('click', () => prevStep(2));
  document.getElementById('btnRegisStep2Next')?.addEventListener('click', () => nextStep(2));
  document.getElementById('btnRegisStep3Prev')?.addEventListener('click', () => prevStep(3));

  document.getElementById('fileUpload')?.addEventListener('change', handleFileUploadChange);
  document.getElementById('submitBtn')?.addEventListener('click', submitData);

  let touchStartY = 0;
  let isPulling = false;
  window.addEventListener(
    'touchstart',
    (e) => {
      if (window.scrollY <= 0) {
        touchStartY = e.touches[0].clientY;
        isPulling = true;
      }
    },
    { passive: true }
  );
  window.addEventListener(
    'touchend',
    (e) => {
      if (!isPulling) return;
      isPulling = false;
      const touchEndY = e.changedTouches[0].clientY;
      if (window.scrollY <= 0 && touchEndY - touchStartY > 110) {
        refreshDataSilently(document.getElementById('btnRefresh'));
      }
    },
    { passive: true }
  );

  fetchInitialData();
});