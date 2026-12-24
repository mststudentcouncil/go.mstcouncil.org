/**
 * @file ceremony-fx.ui.js
 * @description 60FPS CSS 3D Ceremony Animations สำหรับระบบรับสมัคร (3D Result Envelope)
 * และระบบลงคะแนนอิเล็กทรอนิกส์ (3D Ballot Box Drop) + Canvas Confetti (Zero External Dependencies)
 */

import { escapeHTML } from '../utils/sanitizer.js';

const STYLE_ID = 'mstsc-ceremony-fx-styles';
const RECEIPT_LOGO_URL = '/logo-bw.webp';

if (typeof Image !== 'undefined') {
  const preloadReceiptLogo = new Image();
  preloadReceiptLogo.decoding = 'async';
  preloadReceiptLogo.src = RECEIPT_LOGO_URL;
}

function ensureCeremonyStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    /* =====================================================================
       1. ADMISSION 3D INTERACTIVE ENVELOPE REVEAL
       ===================================================================== */
    .mst-env-stage {
      width: 100%;
      max-width: 340px;
      margin: 0.75rem auto 0.25rem;
      perspective: 1200px;
      -webkit-perspective: 1200px;
      user-select: none;
      -webkit-tap-highlight-color: transparent;
      transition: margin-top 0.55s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .mst-env-stage.is-opening {
      margin-top: 5.75rem;
    }

    .mst-env-body {
      position: relative;
      width: 100%;
      aspect-ratio: 1.56 / 1;
      transform-style: preserve-3d;
      -webkit-transform-style: preserve-3d;
      transition: transform 0.72s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.45s ease;
      cursor: pointer;
    }

    .mst-env-body:not(.is-flipped):hover {
      transform: translateY(-4px) scale(1.015);
    }

    .mst-env-body.is-flipped {
      transform: rotateY(180deg);
      -webkit-transform: rotateY(180deg);
      cursor: default;
    }

    .mst-env-body.is-exiting {
      opacity: 0;
      transform: rotateY(180deg) scale(1.06) translateY(-10px);
      pointer-events: none;
    }

    .mst-env-face {
      position: absolute;
      inset: 0;
      border-radius: 18px;
      backface-visibility: hidden;
      -webkit-backface-visibility: hidden;
      box-shadow: 0 18px 40px -16px rgba(24, 24, 27, 0.22), 0 2px 8px rgba(24, 24, 27, 0.06);
    }

    /* ด้านหน้าซอง (กระดาษคราฟท์พรีเมียม + แถบขอบ Airmail ม่วง-ทอง) */
    .mst-env-front {
      background:
        repeating-linear-gradient(
          -45deg,
          #4C1D95 0px, #4C1D95 10px,
          #FAF6EE 10px, #FAF6EE 18px,
          #D97706 18px, #D97706 28px,
          #FAF6EE 28px, #FAF6EE 36px
        );
      padding: 6px;
      z-index: 2;
      transition: opacity 0.12s ease 0.28s;
    }

    .mst-env-body.is-flipped .mst-env-front {
      opacity: 0;
      pointer-events: none;
    }

    .mst-env-front-inner {
      width: 100%;
      height: 100%;
      border-radius: 13px;
      background: linear-gradient(145deg, #F5E6CC 0%, #EAD4AF 55%, #DFC394 100%);
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
      overflow: hidden;
    }

    .mst-env-front-inner::after {
      content: '';
      position: absolute;
      inset: 0;
      background: radial-gradient(circle at 20% 15%, rgba(255, 255, 255, 0.45), transparent 55%);
      pointer-events: none;
    }

    .mst-env-stamp {
      width: 44px;
      height: 50px;
      background: #FFFFFF;
      border: 2px dashed #C4A470;
      border-radius: 6px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 3px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
      transform: rotate(3deg);
    }

    /* ด้านหลังซอง (สำหรับกางฝาและให้กระดาษจดหมายพุ่งขึ้น) */
    .mst-env-back {
      transform: rotateY(180deg);
      -webkit-transform: rotateY(180deg);
      background: linear-gradient(160deg, #E7CFA5 0%, #D9BC8A 100%);
      overflow: visible;
      z-index: 3;
    }

    /* กระดาษจดหมายด้านในซอง */
    .mst-env-letter {
      position: absolute;
      left: 7%;
      right: 7%;
      bottom: 8%;
      height: 82%;
      background: #FFFFFF;
      border-radius: 12px;
      border: 1px solid #E4E4E7;
      box-shadow: 0 8px 22px rgba(24, 24, 27, 0.14);
      z-index: 4;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      padding: 14px 12px;
      transform: translateY(0);
      opacity: 0;
      transition: transform 0.78s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.25s ease;
    }

    .mst-env-body.is-letter-out .mst-env-letter {
      opacity: 1;
      transform: translateY(-54%);
    }

    /* ตัวกระเป๋าด้านหน้าของหลังซอง (ซ้อนทับกระดาษด้านล่าง) */
    .mst-env-pocket {
      position: absolute;
      inset: 0;
      border-radius: 18px;
      overflow: hidden;
      z-index: 6;
      pointer-events: none;
    }

    .mst-env-pocket::before {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, #E8D0A6 0%, #D4B47E 100%);
      clip-path: polygon(0 0, 50% 54%, 100% 0, 100% 100%, 0 100%);
    }

    .mst-env-pocket::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, rgba(120, 82, 32, 0.12) 0%, transparent 45%);
      clip-path: polygon(0 100%, 50% 48%, 100% 100%);
    }

    /* ฝาซองสามเหลี่ยมเปิดขึ้นด้านบน 3 มิติ */
    .mst-env-flap {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 58%;
      transform-origin: top center;
      -webkit-transform-origin: top center;
      transition: transform 0.65s cubic-bezier(0.22, 1, 0.36, 1), z-index 0s linear 0.28s;
      z-index: 8;
      pointer-events: none;
    }

    .mst-env-flap-shape {
      width: 100%;
      height: 100%;
      background: linear-gradient(180deg, #F0DCB7 0%, #DDBE8B 100%);
      clip-path: polygon(0 0, 100% 0, 50% 100%);
      border-top-left-radius: 18px;
      border-top-right-radius: 18px;
      filter: drop-shadow(0 4px 5px rgba(92, 61, 20, 0.16));
    }

    .mst-env-body.is-open .mst-env-flap {
      transform: rotateX(176deg);
      -webkit-transform: rotateX(176deg);
      z-index: 2;
    }

    /* ตราประทับครั่งสีม่วง-ทองตรงปลายฝาซอง */
    .mst-env-seal {
      position: absolute;
      left: 50%;
      top: 52%;
      transform: translate(-50%, -50%) scale(1);
      width: 44px;
      height: 44px;
      border-radius: 9999px;
      background: radial-gradient(circle at 32% 30%, #7C3AED 0%, #4C1D95 68%, #2E1065 100%);
      border: 2.5px solid #FDE68A;
      box-shadow: 0 4px 12px rgba(46, 16, 101, 0.35);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 9;
      transition: transform 0.35s ease, opacity 0.3s ease;
    }

    .mst-env-body.is-open .mst-env-seal {
      transform: translate(-50%, -50%) scale(1.45);
      opacity: 0;
    }

    @keyframes mstRevealPop {
      0% { opacity: 0; transform: translateY(16px) scale(0.95); }
      100% { opacity: 1; transform: translateY(0) scale(1); }
    }

    .mst-reveal-pop {
      animation: mstRevealPop 0.55s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }

    @keyframes mstTapPulse {
      0%, 100% { opacity: 0.65; transform: translateY(0); }
      50% { opacity: 1; transform: translateY(-2px); }
    }

    .mst-tap-hint {
      animation: mstTapPulse 1.8s ease-in-out infinite;
    }

    /* =====================================================================
       2. E-VOTING 3D BALLOT BOX DROP CEREMONY OVERLAY
       ===================================================================== */
    .mst-ballot-overlay {
      position: fixed;
      inset: 0;
      z-index: 99999;
      background: rgba(255, 255, 255, 0.96);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 1.5rem;
      opacity: 0;
      transition: opacity 0.28s ease;
    }

    .mst-ballot-overlay.is-visible {
      opacity: 1;
    }

    .mst-ballot-stage {
      position: relative;
      width: 240px;
      height: 255px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-end;
    }

    /* กระดาษบัตรลงคะแนนที่หย่อนลงช่อง */
    .mst-ballot-paper {
      position: absolute;
      top: 6px;
      width: 132px;
      height: 102px;
      background: #FFFFFF;
      border: 1.5px solid #D4D4D8;
      border-radius: 14px;
      box-shadow: 0 14px 30px -10px rgba(24, 24, 27, 0.16);
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      z-index: 2;
      transform: translateY(-26px) scale(0.92);
      opacity: 0;
      transition: transform 0.72s cubic-bezier(0.32, 0, 0.18, 1), opacity 0.28s ease;
    }

    .mst-ballot-stage.step-ready .mst-ballot-paper {
      opacity: 1;
      transform: translateY(0) scale(1);
    }

    @keyframes mstBallotHover {
      0%, 100% { transform: translateY(0) scale(1); }
      50% { transform: translateY(-7px) scale(1); }
    }

    .mst-ballot-stage.step-ready:not(.step-stamp) .mst-ballot-paper {
      animation: mstBallotHover 1.35s ease-in-out infinite;
    }

    .mst-ballot-stage.step-drop .mst-ballot-paper {
      opacity: 1;
      transform: translateY(112px) scaleX(0.9) scaleY(0.84);
    }

    .mst-ballot-stage.step-done .mst-ballot-paper {
      opacity: 0;
      transform: translateY(138px) scale(0.75);
    }

    /* ตราประทับ VERIFIED ปั๊มลงบนบัตร */
    .mst-ballot-stamp {
      position: absolute;
      right: 8px;
      bottom: 8px;
      padding: 2px 7px;
      border: 1.5px solid #059669;
      border-radius: 6px;
      color: #059669;
      font-size: 9px;
      font-weight: 800;
      letter-spacing: 0.08em;
      transform: rotate(-10deg) scale(2.1);
      opacity: 0;
      transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
    }

    .mst-ballot-stage.step-stamp .mst-ballot-stamp,
    .mst-ballot-stage.step-drop .mst-ballot-stamp,
    .mst-ballot-stage.step-done .mst-ballot-stamp {
      opacity: 1;
      transform: rotate(-10deg) scale(1);
    }

    /* หีบลงคะแนน 3 มิติสีดำ-ทอง-ม่วง */
    .mst-ballot-box {
      position: relative;
      width: 214px;
      height: 126px;
      z-index: 5;
      transition: transform 0.32s cubic-bezier(0.34, 1.56, 0.64, 1);
    }

    .mst-ballot-stage.step-done .mst-ballot-box {
      animation: mstBoxBounce 0.55s cubic-bezier(0.34, 1.56, 0.64, 1);
    }

    @keyframes mstBoxBounce {
      0% { transform: scale(1, 1); }
      30% { transform: scale(1.06, 0.92); }
      65% { transform: scale(0.98, 1.03); }
      100% { transform: scale(1, 1); }
    }

    .mst-ballot-lid {
      position: relative;
      width: 224px;
      margin-left: -5px;
      height: 30px;
      background: linear-gradient(180deg, #27272A 0%, #18181B 100%);
      border-radius: 12px 12px 6px 6px;
      border: 1px solid #3F3F46;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 6px 14px rgba(0, 0, 0, 0.16);
    }

    .mst-ballot-slot {
      width: 132px;
      height: 8px;
      border-radius: 9999px;
      background: #09090B;
      border: 1px solid #52525B;
      box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.8);
      transition: box-shadow 0.3s ease, border-color 0.3s ease;
    }

    .mst-ballot-stage.step-drop .mst-ballot-slot {
      border-color: #FBBF24;
      box-shadow: 0 0 16px rgba(251, 191, 36, 0.65), inset 0 2px 4px rgba(0, 0, 0, 0.8);
    }

    .mst-ballot-front {
      width: 214px;
      height: 98px;
      margin-top: -2px;
      background: linear-gradient(155deg, #18181B 0%, #09090B 100%);
      border-radius: 4px 4px 20px 20px;
      border: 1px solid #27272A;
      border-top: none;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      box-shadow: 0 22px 44px -16px rgba(24, 24, 27, 0.38);
      position: relative;
      overflow: hidden;
    }

    .mst-ballot-front::before {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(135deg, rgba(124, 58, 237, 0.22) 0%, transparent 55%, rgba(251, 191, 36, 0.14) 100%);
      pointer-events: none;
    }

    .mst-ballot-seal-badge {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%) scale(0);
      width: 48px;
      height: 48px;
      border-radius: 9999px;
      background: #059669;
      color: #FFFFFF;
      border: 3px solid #D1FAE5;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      z-index: 8;
      opacity: 0;
      transition: transform 0.42s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.25s ease;
    }

    .mst-ballot-brand {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      transition: opacity 0.25s ease, transform 0.28s ease;
    }

    .mst-ballot-stage.step-done .mst-ballot-brand {
      opacity: 0;
      transform: scale(0.82);
    }

    .mst-ballot-stage.step-done .mst-ballot-seal-badge {
      opacity: 1;
      transform: translate(-50%, -50%) scale(1);
    }

    .mst-ballot-ring {
      position: absolute;
      top: 50%;
      left: 50%;
      width: 48px;
      height: 48px;
      border-radius: 9999px;
      border: 2px solid #10B981;
      transform: translate(-50%, -50%) scale(0.8);
      opacity: 0;
      pointer-events: none;
      z-index: 7;
    }

    .mst-ballot-stage.step-done .mst-ballot-ring {
      animation: mstSealRipple 0.75s ease-out forwards;
    }

    @keyframes mstSealRipple {
      0% { opacity: 0.9; transform: translate(-50%, -50%) scale(0.9); }
      100% { opacity: 0; transform: translate(-50%, -50%) scale(2.4); }
    }

    /* =====================================================================
       3. THERMAL RECEIPT PRINT ANIMATION (ALIGNED SLOT + CLEAN RE-PRINT)
       ===================================================================== */
    .mst-rcpt-stage {
      width: 100%;
      max-width: 368px;
      margin: 0 auto;
      user-select: none;
      font-family: 'Anuphan', -apple-system, BlinkMacSystemFont, sans-serif;
    }

    .mst-rcpt-stage .font-mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Anuphan', monospace !important;
      font-variant-numeric: tabular-nums;
    }

    .mst-rcpt-printer {
      position: relative;
      z-index: 12;
      width: 100%;
      height: 44px;
      border-radius: 15px;
      background: linear-gradient(180deg, #3F3F46 0%, #1F1F23 36%, #0D0D10 100%);
      box-shadow:
        0 14px 26px -10px rgba(9, 9, 11, 0.45),
        inset 0 1.5px 0 rgba(255, 255, 255, 0.26),
        inset 0 -1.5px 0 rgba(0, 0, 0, 0.85);
      padding: 0 18px;
    }

    /* ช่องปากเครื่องพิมพ์สีดำลึก (กว้างกว่ากระดาษข้างละ 4px ให้กระดาษสวมอยู่ในช่องจริง) */
    .mst-rcpt-slot {
      position: absolute;
      left: 18px;
      right: 18px;
      bottom: 8px;
      height: 9px;
      border-radius: 9999px;
      background: linear-gradient(180deg, #000000 0%, #111114 100%);
      box-shadow:
        inset 0 3px 5px rgba(0, 0, 0, 0.98),
        0 1px 0 rgba(255, 255, 255, 0.12);
    }

    .mst-rcpt-led {
      position: absolute;
      right: 16px;
      top: 10px;
      width: 6px;
      height: 6px;
      border-radius: 9999px;
      background: #F59E0B;
      box-shadow: 0 0 8px rgba(245, 158, 11, 0.9);
      animation: mstLedBlink 0.45s ease-in-out infinite alternate;
    }

    .mst-rcpt-stage.is-stamped .mst-rcpt-led {
      background: #10B981;
      box-shadow: 0 0 8px rgba(16, 185, 129, 0.85);
      animation: none;
    }

    @keyframes mstLedBlink {
      from { opacity: 0.3; }
      to { opacity: 1; }
    }

    /* ช่องตัดกระดาษ (เริ่มตรงกึ่งกลางช่องดำพอดี: margin-top -13px, ซ้ายขวาห่างขอบนอก 22px = อยู่ในช่อง 18px ข้างละ 4px) */
    .mst-rcpt-viewport {
      position: relative;
      z-index: 14;
      margin: -13px 6px 0;
      padding: 0 16px 24px;
      overflow: hidden;
    }

    .mst-rcpt-paper-wrap {
      position: relative;
      transform: translate3d(0, -104%, 0);
      opacity: 1;
      will-change: transform, opacity;
      transition: transform 1.45s cubic-bezier(0.22, 0.88, 0.32, 1), opacity 0.35s ease;
    }

    /* รีเซ็ตกลับเข้าช่องทันทีแบบไม่เล่นแอนิเมชันย้อนกลับ */
    .mst-rcpt-stage.is-resetting .mst-rcpt-paper-wrap {
      transition: none !important;
      transform: translate3d(0, -104%, 0) !important;
      opacity: 1 !important;
    }

    .mst-rcpt-stage.is-printing .mst-rcpt-paper-wrap,
    .mst-rcpt-stage.is-stamped .mst-rcpt-paper-wrap {
      transform: translate3d(0, 0, 0);
      opacity: 1;
    }

    .mst-rcpt-stage.is-torn .mst-rcpt-paper-wrap {
      transform: translate3d(0, 56px, 0) rotate(-3.5deg);
      opacity: 0;
      transition: transform 0.42s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.34s ease;
    }

    .mst-rcpt-paper {
      position: relative;
      background: #FFFFFF;
      color: #18181B;
      padding: 20px 18px 18px;
      box-shadow:
        0 18px 34px -14px rgba(24, 24, 27, 0.2),
        0 2px 6px rgba(24, 24, 27, 0.06);
      border-left: 1px solid #ECECEE;
      border-right: 1px solid #ECECEE;
    }

    /* เงาเข้มด้านบนสุดตรงปากช่องเครื่องพิมพ์ให้ดูเหมือนกระดาษไหลออกจากด้านในจริง */
    .mst-rcpt-paper::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 18px;
      background: linear-gradient(
        to bottom,
        rgba(9, 9, 11, 0.36) 0%,
        rgba(9, 9, 11, 0.12) 40%,
        transparent 100%
      );
      pointer-events: none;
    }

    .mst-rcpt-sawtooth {
      display: block;
      width: 100%;
      height: 9px;
      filter: drop-shadow(0 6px 6px rgba(24, 24, 27, 0.08));
    }

    /* ตราประทับหมึกยางโปร่งแสงแบบสมจริง (ไม่บังตัวหนังสือด้านล่าง) */
    .mst-rcpt-stamp {
      position: absolute;
      top: 66px;
      right: 12px;
      z-index: 6;
      padding: 4px 10px;
      border-radius: 7px;
      border: 2px dashed currentColor;
      background: transparent;
      mix-blend-mode: multiply;
      text-align: center;
      line-height: 1.15;
      pointer-events: none;
      opacity: 0;
      transform: rotate(-11deg) scale(2.1);
      transition: transform 0.32s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
    }

    .mst-rcpt-stage.is-resetting .mst-rcpt-stamp {
      transition: none !important;
      opacity: 0 !important;
      transform: rotate(-11deg) scale(2.1) !important;
    }

    .mst-rcpt-stage.is-stamped .mst-rcpt-stamp {
      opacity: 0.88;
      transform: rotate(-11deg) scale(1);
    }

    .mst-rcpt-stamp--crimson { color: #DC2626; }
    .mst-rcpt-stamp--emerald { color: #059669; }
    .mst-rcpt-stamp--purple { color: #4C1D95; }
    .mst-rcpt-stamp--amber { color: #D97706; }

    .mst-rcpt-modal {
      position: fixed;
      inset: 0;
      z-index: 99990;
      background: rgba(255, 255, 255, 0.95);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      overflow-y: auto;
      padding: 1.25rem 1rem 2rem;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      opacity: 0;
      transition: opacity 0.26s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .mst-rcpt-modal.is-visible {
      opacity: 1;
    }
  `;
  document.head.appendChild(style);
}

/**
 * ยิงพลุกระดาษ (Canvas Confetti 60 FPS) แบบไร้ Library ภายนอก
 */
export function launchCelebrationConfetti({ burst = 'full' } = {}) {
  if (typeof window === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  const canvas = document.createElement('canvas');
  canvas.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:100000;';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  document.body.appendChild(canvas);

  const colors = ['#4C1D95', '#7C3AED', '#FBBF24', '#10B981', '#EC4899', '#18181B'];
  const particles = [];

  const spawnBurst = (originX, originY, count, spreadRad, baseAngle, speedMul = 1) => {
    for (let i = 0; i < count; i++) {
      const angle = baseAngle + (Math.random() - 0.5) * spreadRad;
      const speed = (6 + Math.random() * 10) * speedMul;
      particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2,
        w: 6 + Math.random() * 5,
        h: 4 + Math.random() * 7,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.25,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 0,
        maxLife: 85 + Math.random() * 45,
        shape: Math.random() > 0.35 ? 'rect' : 'circle'
      });
    }
  };

  if (burst === 'subtle') {
    spawnBurst(w * 0.5, h * 0.45, 34, Math.PI * 1.4, -Math.PI / 2, 0.85);
  } else {
    spawnBurst(w * 0.12, h * 0.68, 42, Math.PI * 0.45, -Math.PI * 0.32, 1.15);
    spawnBurst(w * 0.88, h * 0.68, 42, Math.PI * 0.45, -Math.PI * 0.68, 1.15);
    setTimeout(() => {
      spawnBurst(w * 0.5, h * 0.28, 36, Math.PI * 1.3, -Math.PI / 2, 0.9);
    }, 280);
  }

  let rafId = 0;
  const tick = () => {
    ctx.clearRect(0, 0, w, h);
    let alive = 0;
    for (const p of particles) {
      p.life += 1;
      if (p.life >= p.maxLife) continue;
      alive += 1;
      p.vy += 0.24; // gravity
      p.vx *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vRot;
      const alpha = Math.max(0, 1 - Math.max(0, p.life - p.maxLife * 0.65) / (p.maxLife * 0.35));

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, p.w * 0.45, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }

    if (alive > 0) {
      rafId = requestAnimationFrame(tick);
    } else {
      cancelAnimationFrame(rafId);
      canvas.remove();
    }
  };
  rafId = requestAnimationFrame(tick);
}

/**
 * สร้าง HTML ของซองจดหมายประกาศผล 3 มิติ + การ์ดผลที่ซ่อนอยู่ (Admission Web & LINE LIFF)
 */
export function buildAdmissionEnvelopeHtml({
  uid,
  applicantName,
  appNumber,
  isPassed,
  isPresident,
  statusLabel,
  alreadyOpened = false,
  compact = false
}) {
  ensureCeremonyStyles();
  const safeName = escapeHTML(applicantName || 'ผู้สมัคร');
  const safeApp = escapeHTML(appNumber || '-');
  const safeLabel = escapeHTML(statusLabel || '');

  const resultCardHtml = isPassed
    ? `
      <div class="bg-emerald-50/75 border border-emerald-200 ${compact ? 'p-4' : 'p-5 sm:p-6'} rounded-2xl text-center space-y-2.5">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-xl">
          <i class="fa-solid ${isPresident ? 'fa-crown text-amber-300' : 'fa-award'}"></i>
        </div>
        <div>
          <p class="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-700">OFFICIAL SELECTION RESULT</p>
          <h5 class="font-extrabold text-zinc-950 ${compact ? 'text-sm' : 'text-base sm:text-lg'} mt-0.5">ขอแสดงความยินดีด้วย! (${safeLabel})</h5>
          <p class="text-xs text-zinc-600 mt-1 leading-relaxed">
            ${isPresident
              ? 'คุณได้รับความไว้วางใจและได้รับตำแหน่งประธานนักเรียน โรงเรียนเมืองสุราษฎร์ธานี'
              : 'คุณผ่านการคัดเลือกเป็นคณะกรรมการสภานักเรียน กรุณาดำเนินการรายงานตัวผ่านปุ่มด้านล่าง'}
          </p>
        </div>
        <div class="pt-1">
          <a href="https://regis.mstcouncil.org/" target="_blank" rel="noopener noreferrer" class="bg-zinc-950 hover:bg-[#4C1D95] text-white px-5 py-2.5 rounded-full text-xs font-bold transition inline-flex items-center gap-1.5">
            <i class="fa-solid fa-arrow-up-right-from-square"></i> ไปยังระบบรายงานตัวสภานักเรียน
          </a>
        </div>
      </div>`
    : `
      <div class="bg-red-50/70 border border-red-200/90 ${compact ? 'p-4' : 'p-5'} rounded-2xl text-center space-y-2">
        <div class="w-11 h-11 mx-auto rounded-2xl bg-white border border-red-200 text-red-600 flex items-center justify-center text-lg">
          <i class="fa-solid fa-heart"></i>
        </div>
        <h5 class="font-extrabold text-red-700 ${compact ? 'text-sm' : 'text-base'}">ขอแสดงความเสียใจ คุณไม่ผ่านการคัดเลือกในรอบนี้</h5>
        <p class="text-xs text-zinc-600 leading-relaxed">
          ขอขอบคุณในความตั้งใจ ความเสียสละ และความมุ่งมั่นที่เข้าร่วมการคัดเลือกคณะกรรมการสภานักเรียน โรงเรียนเมืองสุราษฎร์ธานี
        </p>
      </div>`;

  return `
    <div id="${escapeHTML(uid)}" class="mt-3.5" data-ceremony-envelope="1" data-is-passed="${isPassed ? '1' : '0'}">
      <!-- 1. ซองจดหมาย 3 มิติ -->
      <div class="mst-env-wrap ${alreadyOpened ? 'hidden' : ''}">
        <div class="mst-env-stage">
          <div class="mst-env-body" role="button" tabindex="0" aria-label="แตะที่ซองเพื่อเปิดดูผลการคัดเลือก">
            <!-- หน้าซอง -->
            <div class="mst-env-face mst-env-front">
              <div class="mst-env-front-inner">
                <div class="flex items-start justify-between gap-2 relative z-10">
                  <div class="text-left leading-tight">
                    <p class="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#4C1D95]">MSTSC OFFICIAL</p>
                    <p class="text-[10.5px] font-bold text-zinc-800 mt-0.5">คณะกรรมการสภานักเรียน<br>โรงเรียนเมืองสุราษฎร์ธานี</p>
                  </div>
                  <div class="mst-env-stamp shrink-0">
                    <img src="/logo.webp" alt="MSTSC" class="w-7 h-7 object-contain">
                    <span class="text-[7px] font-extrabold text-zinc-500 tracking-wider mt-0.5">MSTSC</span>
                  </div>
                </div>

                <div class="text-center my-auto relative z-10 px-2">
                  <p class="text-[11px] font-semibold text-zinc-600">ถึง</p>
                  <p class="text-sm sm:text-base font-extrabold text-zinc-950 truncate">${safeName}</p>
                  <div class="h-px bg-amber-900/20 my-1.5 w-3/4 mx-auto"></div>
                  <p class="text-[10.5px] font-bold text-zinc-700 whitespace-nowrap">ประกาศผลการคัดเลือกสภานักเรียน</p>
                </div>

                <div class="flex items-center justify-between text-[9px] font-mono font-bold text-amber-950/60 relative z-10">
                  <span>REF: ${safeApp}</span>
                  <span>CONFIDENTIAL</span>
                </div>
              </div>
            </div>

            <!-- หลังซอง + ฝาเปิด + จดหมายเลื่อนขึ้น -->
            <div class="mst-env-face mst-env-back">
              <div class="mst-env-letter">
                <img src="/logo.webp" alt="MSTSC" class="w-9 h-9 object-contain mb-1.5">
                <p class="text-[9px] font-extrabold uppercase tracking-[0.14em] text-[#4C1D95]">OFFICIAL RESULT</p>
                <div class="w-3/4 h-1.5 bg-zinc-100 rounded-full mt-2"></div>
                <div class="w-1/2 h-1.5 bg-zinc-100 rounded-full mt-1.5"></div>
              </div>
              <div class="mst-env-pocket"></div>
              <div class="mst-env-flap">
                <div class="mst-env-flap-shape"></div>
              </div>
              <div class="mst-env-seal">
                <img src="/logo.webp" alt="" class="w-6 h-6 object-contain">
              </div>
            </div>
          </div>
        </div>
        <p class="mst-tap-hint text-center text-xs font-bold text-[#4C1D95] mt-2.5 flex items-center justify-center gap-1.5">
          <i class="fa-solid fa-hand-pointer"></i>
          <span>แตะที่ซองจดหมายเพื่อเปิดดูผลการคัดเลือก</span>
        </p>
      </div>

      <!-- 2. การ์ดผลที่เฉลยแล้ว -->
      <div class="mst-env-result ${alreadyOpened ? '' : 'hidden'} space-y-2">
        ${resultCardHtml}
        <div class="text-right">
          <button type="button" data-action="replay-envelope" class="text-[11px] font-semibold text-zinc-400 hover:text-zinc-950 transition inline-flex items-center gap-1 cursor-pointer">
            <i class="fa-solid fa-envelope-open-text text-[10px]"></i>
            <span>เปิดซองประกาศผลอีกครั้ง</span>
          </button>
        </div>
      </div>
    </div>
  `;
}

/**
 * ผูกแอนิเมชันเปิดซอง 3 มิติ (180° Flip -> Break Seal & Flap Open -> Letter Rise -> Grand Reveal + Confetti)
 */
export function bindAdmissionEnvelopeReveal({
  containerEl,
  uid,
  storageKey,
  isPassed,
  onRevealed
}) {
  if (!containerEl) return;
  const root = containerEl.querySelector(`#${uid}`);
  if (!root) return;

  const envWrap = root.querySelector('.mst-env-wrap');
  const envStage = root.querySelector('.mst-env-stage');
  const envBody = root.querySelector('.mst-env-body');
  const tapHint = root.querySelector('.mst-tap-hint');
  const resultBox = root.querySelector('.mst-env-result');
  const replayBtn = root.querySelector('[data-action="replay-envelope"]');
  let isAnimating = false;

  const triggerOpen = () => {
    if (isAnimating || !envBody) return;
    isAnimating = true;
    try {
      navigator?.vibrate?.(25);
    } catch {
      // ignore
    }

    if (tapHint) {
      tapHint.innerHTML = '<i class="fa-solid fa-envelope-open fa-fade"></i> <span>กำลังเปิดซองประกาศผล...</span>';
    }

    envBody.classList.add('is-flipped');

    setTimeout(() => {
      envStage?.classList.add('is-opening');
      envBody.classList.add('is-open');
    }, 620);

    // สเต็ป 3: กระดาษจดหมายพุ่งขึ้นมาจากในซอง
    setTimeout(() => {
      envBody.classList.add('is-letter-out');
    }, 1080);

    // สเต็ป 4: ซองเลือนหายและเฉลยผลอย่างเป็นทางการ
    setTimeout(() => {
      envBody.classList.add('is-exiting');
    }, 1820);

    setTimeout(() => {
      envWrap?.classList.add('hidden');
      if (resultBox) {
        resultBox.classList.remove('hidden');
        resultBox.classList.add('mst-reveal-pop');
      }
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, '1');
        } catch {
          // ignore
        }
      }
      if (isPassed) {
        launchCelebrationConfetti({ burst: 'full' });
      }
      if (typeof onRevealed === 'function') onRevealed();
      isAnimating = false;
    }, 2200);
  };

  envBody?.addEventListener('click', triggerOpen);
  envBody?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      triggerOpen();
    }
  });

  replayBtn?.addEventListener('click', () => {
    if (isAnimating || !envBody) return;
    resultBox?.classList.add('hidden');
    resultBox?.classList.remove('mst-reveal-pop');
    envStage?.classList.remove('is-opening');
    envBody.classList.remove('is-flipped', 'is-open', 'is-letter-out', 'is-exiting');
    if (tapHint) {
      tapHint.innerHTML = '<i class="fa-solid fa-hand-pointer"></i> <span>แตะที่ซองจดหมายเพื่อเปิดดูผลการคัดเลือก</span>';
    }
    envWrap?.classList.remove('hidden');
    envWrap?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

/**
 * แอนิเมชันพิธีหย่อนบัตรลงหีบ 3 มิติ (สำหรับระบบ e-Voting เว็บ + LINE LIFF)
 * คืนค่า Promise ที่ resolve เมื่อแอนิเมชันจบพร้อมตัดเข้าหน้าใบเสร็จ
 */
export function startBallotDropCeremony({ campaignTitle = '', isEn = false } = {}) {
  ensureCeremonyStyles();

  const overlay = document.createElement('div');
  overlay.className = 'mst-ballot-overlay';
  overlay.innerHTML = `
    <div class="w-full max-w-xs text-center space-y-5">
      <div class="mst-ballot-stage mx-auto">
        <div class="mst-ballot-paper">
          <div class="flex items-center justify-between">
            <img src="/logo.webp" alt="" class="w-5 h-5 object-contain">
            <span class="text-[8px] font-extrabold uppercase tracking-widest text-zinc-400">SECRET BALLOT</span>
          </div>
          <div class="space-y-1.5 my-auto">
            <div class="h-1.5 w-4/5 bg-zinc-200 rounded-full"></div>
            <div class="h-1.5 w-3/5 bg-zinc-100 rounded-full"></div>
          </div>
          <div class="flex items-center gap-1 text-[8px] font-bold text-[#4C1D95]">
            <i class="fa-solid fa-lock text-[7px]"></i>
            <span>ENCRYPTED</span>
          </div>
          <span class="mst-ballot-stamp">VERIFIED</span>
        </div>

        <div class="mst-ballot-box">
          <div class="mst-ballot-lid">
            <div class="mst-ballot-slot"></div>
          </div>
          <div class="mst-ballot-front">
            <div class="mst-ballot-brand">
              <img src="/logo.webp" alt="MSTSC" class="w-8 h-8 object-contain opacity-90">
              <p class="text-[10px] font-extrabold tracking-[0.2em] text-amber-300 uppercase">MSTSC BALLOT BOX</p>
            </div>
            <div class="mst-ballot-ring"></div>
            <div class="mst-ballot-seal-badge">
              <i class="fa-solid fa-check"></i>
            </div>
          </div>
        </div>
      </div>

      <div class="space-y-1">
        <p class="mst-ballot-status-title text-base font-extrabold text-zinc-950 tracking-tight">
          ${isEn ? 'Sending your secret ballot...' : 'กำลังส่งบัตรลงคะแนนเข้าสู่ระบบ...'}
        </p>
        <p class="text-xs text-zinc-500 truncate px-3">
          ${escapeHTML(campaignTitle || (isEn ? 'MSTSC Electronic Voting' : 'ระบบลงคะแนนอิเล็กทรอนิกส์ สภานักเรียน'))}
        </p>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  const stage = overlay.querySelector('.mst-ballot-stage');
  const titleEl = overlay.querySelector('.mst-ballot-status-title');
  let closed = false;

  requestAnimationFrame(() => {
    overlay.classList.add('is-visible');
    stage?.classList.add('step-ready');
  });

  const cancel = () => {
    if (closed) return;
    closed = true;
    overlay.classList.remove('is-visible');
    setTimeout(() => overlay.remove(), 220);
  };

  const complete = () =>
    new Promise((resolve) => {
      if (closed) {
        resolve();
        return;
      }

      if (titleEl) {
        titleEl.textContent = isEn ? 'Sealing your ballot...' : 'กำลังหย่อนบัตรลงหีบเลือกตั้ง...';
      }

      setTimeout(() => {
        if (closed) return;
        stage?.classList.add('step-stamp');
        try {
          navigator?.vibrate?.(20);
        } catch {
          // ignore
        }
      }, 120);

      setTimeout(() => {
        if (closed) return;
        stage?.classList.add('step-drop');
      }, 540);

      setTimeout(() => {
        if (closed) return;
        stage?.classList.add('step-done');
        if (titleEl) {
          titleEl.textContent = isEn ? 'Ballot Sealed Securely!' : 'ลงคะแนนและปิดผนึกบัตรเรียบร้อย!';
        }
        try {
          navigator?.vibrate?.(35);
        } catch {
          // ignore
        }
        launchCelebrationConfetti({ burst: 'subtle' });
      }, 1180);

      setTimeout(() => {
        if (closed) return;
        closed = true;
        overlay.classList.remove('is-visible');
        setTimeout(() => {
          overlay.remove();
          resolve();
        }, 280);
      }, 2050);
    });

  return { complete, cancel };
}

export function playBallotDropCeremony(opts = {}) {
  const ceremony = startBallotDropCeremony(opts);
  return new Promise((resolve) => {
    setTimeout(() => {
      ceremony.complete().then(resolve);
    }, 240);
  });
}

/**
 * สร้าง SVG บาร์โค้ดสไตล์ใบเสร็จความร้อน (Deterministic ตามรหัสอ้างอิง)
 */
function buildReceiptBarcodeSvg(refCode) {
  const str = String(refCode || 'MSTSC-000000').trim();
  const bars = [];
  let x = 4;
  // Guard bars ซ้าย
  bars.push(`<rect x="${x}" y="0" width="2" height="36" fill="#18181B"/>`);
  x += 4;
  bars.push(`<rect x="${x}" y="0" width="1.5" height="36" fill="#18181B"/>`);
  x += 4;

  for (let i = 0; i < 42; i++) {
    const ch = str.charCodeAt(i % str.length) || 65;
    const hash = (ch * (i + 7) + i * 19) % 11;
    const w = hash < 3 ? 1.2 : hash < 7 ? 2.2 : 3.2;
    const gap = hash % 3 === 0 ? 1.5 : 2.3;
    if (x + w > 212) break;
    bars.push(`<rect x="${x.toFixed(1)}" y="0" width="${w}" height="34" fill="#18181B"/>`);
    x += w + gap;
  }

  // Guard bars ขวา
  bars.push(`<rect x="${x.toFixed(1)}" y="0" width="1.5" height="36" fill="#18181B"/>`);
  x += 3.5;
  bars.push(`<rect x="${x.toFixed(1)}" y="0" width="2" height="36" fill="#18181B"/>`);
  x += 6;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(x)} 36" preserveAspectRatio="none" class="w-full h-9 block" aria-hidden="true">${bars.join('')}</svg>`;
}

function buildSawtoothSvg() {
  const pts = ['0,0'];
  const count = 24;
  const step = 320 / count;
  for (let i = 0; i < count; i++) {
    const mid = (i + 0.5) * step;
    const end = (i + 1) * step;
    pts.push(`${mid.toFixed(1)},8`);
    pts.push(`${end.toFixed(1)},0`);
  }
  pts.push('320,0', '0,0');
  return `<svg class="mst-rcpt-sawtooth" viewBox="0 0 320 9" preserveAspectRatio="none" aria-hidden="true"><polygon points="${pts.join(' ')}" fill="#FFFFFF"/></svg>`;
}

/**
 * เรนเดอร์เครื่องพิมพ์ใบเสร็จความร้อน + แอนิเมชันกระดาษไหลออกและปั๊มตราลงใน container ที่กำหนด
 */
export function mountThermalReceipt(containerEl, config = {}) {
  if (!containerEl) return null;
  ensureCeremonyStyles();

  const {
    brandTitle = 'MST STUDENT COUNCIL',
    brandSubtitle = 'DIGITAL OFFICIAL RECEIPT',
    clientLabel = 'ผู้ทำรายการ',
    clientValue = '-',
    clientRight = '',
    heroValue = '',
    heroMeta = '',
    items = [],
    summaryRows = [],
    totalLabel = '',
    totalValue = '',
    metaRows = [],
    footerNote = 'THANK YOU · MST STUDENT COUNCIL',
    refCode = '-',
    stampText = 'VERIFIED',
    stampSub = '',
    stampTone = 'emerald', // emerald | crimson | purple | amber
    statusTitlePrinting = 'กำลังพิมพ์ใบเสร็จ...',
    statusSubPrinting = 'กรุณารอสักครู่ เครื่องพิมพ์กำลังออกหลักฐานดิจิทัล',
    statusTitleDone = 'พิมพ์ใบเสร็จสำเร็จ',
    statusSubDone = 'สามารถพิมพ์ซ้ำ คัดลอกรหัส หรือบันทึกรูปเก็บไว้ได้',
    statusTitleTorn = 'ฉีกใบเสร็จเรียบร้อย',
    statusSubTorn = 'กดปุ่ม "พิมพ์ซ้ำ" เพื่อพิมพ์สำเนาใหม่ได้ตลอดเวลา',
    primaryAction = null, // { label, icon, onClick }
    secondaryAction = null, // { label, icon, onClick }
    onSaveImage = null, // async (paperEl) => void
    showTearButton = true,
    isEn = false
  } = config;

  const itemsHtml =
    items.length > 0
      ? `<div class="space-y-1.5 py-3 border-b border-dashed border-zinc-200 text-xs">
          ${items
            .map(
              (it) => `
            <div class="flex items-start justify-between gap-2">
              <span class="text-zinc-800 font-semibold leading-snug">${escapeHTML(it.label)}</span>
              <span class="font-mono text-[11.5px] text-zinc-950 font-bold shrink-0">${escapeHTML(it.value)}</span>
            </div>`
            )
            .join('')}
        </div>`
      : '';

  const summaryHtml =
    summaryRows.length > 0
      ? `<div class="space-y-1.5 py-2.5 border-b border-dashed border-zinc-200 text-xs">
          ${summaryRows
            .map(
              (r) => `
            <div class="flex items-center justify-between gap-2">
              <span class="text-zinc-500 font-medium">${escapeHTML(r.label)}</span>
              <span class="font-semibold ${r.accent ? 'text-emerald-700' : 'font-mono text-[11.5px] text-zinc-800'}">${escapeHTML(r.value)}</span>
            </div>`
            )
            .join('')}
        </div>`
      : '';

  const totalHtml =
    totalLabel || totalValue
      ? `<div class="flex items-baseline justify-between py-2.5 border-b border-dashed border-zinc-200 font-mono">
          <span class="text-xs font-extrabold text-zinc-950 uppercase tracking-wide">${escapeHTML(totalLabel)}</span>
          <span class="text-base font-extrabold text-zinc-950">${escapeHTML(totalValue)}</span>
        </div>`
      : '';

  const metaHtml =
    metaRows.length > 0
      ? `<div class="space-y-2 py-3 border-b border-dashed border-zinc-200 text-xs">
          ${metaRows
            .map(
              (r) => `
            <div class="flex items-start justify-between gap-3">
              <span class="text-zinc-400 font-semibold shrink-0">${escapeHTML(r.label)}</span>
              <span class="font-bold text-right leading-snug ${r.mono ? 'font-mono text-[#4C1D95]' : 'text-zinc-900'}">${escapeHTML(r.value)}</span>
            </div>`
            )
            .join('')}
        </div>`
      : '';

  const safeTone = ['emerald', 'crimson', 'purple', 'amber'].includes(stampTone)
    ? stampTone
    : 'emerald';

  containerEl.innerHTML = `
    <div class="mst-rcpt-stage">
      <!-- 1. หัวเครื่องพิมพ์ความร้อน -->
      <div class="mst-rcpt-printer">
        <div class="mst-rcpt-slot"></div>
        <span class="mst-rcpt-led" aria-hidden="true"></span>
      </div>

      <!-- 2. ช่องกระดาษใบเสร็จไหลออก -->
      <div class="mst-rcpt-viewport">
        <div class="mst-rcpt-paper-wrap">
          <div class="mst-rcpt-paper" data-receipt-capture="1">
            <!-- ตราประทับหมึกเอียง -->
            <div class="mst-rcpt-stamp mst-rcpt-stamp--${safeTone}">
              <div class="text-[12px] font-black tracking-[0.14em] uppercase">${escapeHTML(stampText)}</div>
              ${stampSub ? `<div class="text-[8.5px] font-mono font-bold mt-0.5">${escapeHTML(stampSub)}</div>` : ''}
            </div>

            <!-- หัวใบเสร็จ (โทนหมึกดำเครื่องพิมพ์ความร้อน) -->
            <div class="flex items-start justify-between gap-3 pb-3 border-b border-dashed border-zinc-200">
              <div class="min-w-0">
                <p class="text-[11px] font-extrabold tracking-[0.08em] text-zinc-950 uppercase leading-tight">${escapeHTML(brandTitle)}</p>
                <p class="text-[9.5px] font-mono font-semibold text-zinc-400 uppercase tracking-wider mt-0.5">${escapeHTML(brandSubtitle)}</p>
              </div>
              <img src="/logo-bw.webp" alt="MSTSC" loading="eager" decoding="sync" class="w-9 h-9 object-contain shrink-0 opacity-90">
            </div>

            <!-- ชื่อผู้ทำรายการ -->
            <div class="flex items-center justify-between gap-2 pt-2.5 text-xs">
              <span class="text-zinc-500 font-medium truncate">${escapeHTML(clientLabel)}: <b class="text-zinc-950 font-bold">${escapeHTML(clientValue)}</b></span>
              ${clientRight ? `<span class="font-mono text-[10px] text-zinc-400 font-bold shrink-0">${escapeHTML(clientRight)}</span>` : ''}
            </div>

            ${
              heroValue
                ? `<div class="pt-2 pb-3 border-b border-dashed border-zinc-200">
                    <p class="text-2xl font-extrabold font-mono text-zinc-950 tracking-tight leading-none">${escapeHTML(heroValue)}</p>
                    ${heroMeta ? `<p class="text-[11px] font-medium text-zinc-400 mt-1.5">${escapeHTML(heroMeta)}</p>` : ''}
                  </div>`
                : ''
            }

            ${itemsHtml}
            ${summaryHtml}
            ${totalHtml}
            ${metaHtml}

            <!-- บาร์โค้ดและรหัสอ้างอิงด้านล่างใบเสร็จ -->
            <div class="pt-3.5 text-center space-y-2">
              <p class="text-[9.5px] font-mono font-semibold text-zinc-400 uppercase tracking-wider leading-relaxed">${escapeHTML(footerNote)}</p>
              <div class="px-2 pt-0.5">${buildReceiptBarcodeSvg(refCode)}</div>
              <p class="text-[10.5px] font-mono font-bold tracking-[0.18em] text-zinc-700 select-all">${escapeHTML(refCode)}</p>
            </div>
          </div>
          ${buildSawtoothSvg()}
        </div>
      </div>

      <!-- 3. ข้อความสถานะใต้ใบเสร็จ -->
      <div class="text-center space-y-1 mt-1 px-2">
        <h3 data-rcpt-status-title class="text-base font-extrabold text-zinc-950 tracking-tight">${escapeHTML(statusTitlePrinting)}</h3>
        <p data-rcpt-status-sub class="text-xs text-zinc-500">${escapeHTML(statusSubPrinting)}</p>
      </div>

      <!-- 4. แถบปุ่มเครื่องมือ (Re-print / Tear / Copy) -->
      <div class="flex flex-wrap items-center justify-center gap-2 mt-4">
        <button type="button" data-rcpt-action="reprint" class="px-3.5 py-2 rounded-full bg-white border border-zinc-200 hover:border-zinc-950 text-zinc-800 text-xs font-semibold transition inline-flex items-center gap-1.5 cursor-pointer">
          <i class="fa-solid fa-print text-[#4C1D95] text-[11px]"></i>
          <span data-rcpt-reprint-lbl>${isEn ? 'Printing...' : 'กำลังพิมพ์...'}</span>
        </button>
        ${
          showTearButton
            ? `<button type="button" data-rcpt-action="tear" class="px-3.5 py-2 rounded-full bg-white border border-zinc-200 hover:border-zinc-950 text-zinc-700 text-xs font-semibold transition inline-flex items-center gap-1.5 cursor-pointer">
                <i class="fa-solid fa-scissors text-zinc-400 text-[11px]"></i>
                <span>${isEn ? 'Tear receipt' : 'ฉีกใบเสร็จ'}</span>
              </button>`
            : ''
        }
        <button type="button" data-rcpt-action="copy" class="px-3.5 py-2 rounded-full bg-white border border-zinc-200 hover:border-zinc-950 text-zinc-700 text-xs font-semibold transition inline-flex items-center gap-1.5 cursor-pointer">
          <i class="fa-regular fa-copy text-zinc-400 text-[11px]"></i>
          <span data-rcpt-copy-lbl>${isEn ? 'Copy' : 'คัดลอกรหัส'}</span>
        </button>
      </div>

      <!-- 5. ปุ่มหลัก / บันทึกรูป / กลับหน้าหลัก -->
      <div class="mt-4 space-y-2.5">
        ${
          typeof onSaveImage === 'function'
            ? `<button type="button" data-rcpt-action="save-img" class="w-full py-3 rounded-full bg-zinc-950 hover:bg-[#4C1D95] text-white text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer">
                <i class="fa-solid fa-download"></i>
                <span>${isEn ? 'Save Receipt Image' : 'บันทึกใบเสร็จเป็นรูปภาพ'}</span>
              </button>`
            : ''
        }
        ${
          primaryAction
            ? `<button type="button" data-rcpt-action="primary" class="w-full py-3 rounded-full ${typeof onSaveImage === 'function' ? 'bg-white border border-zinc-200 hover:border-zinc-950 text-zinc-700' : 'bg-zinc-950 hover:bg-[#4C1D95] text-white'} text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer">
                ${primaryAction.icon ? `<i class="${escapeHTML(primaryAction.icon)}"></i>` : ''}
                <span>${escapeHTML(primaryAction.label)}</span>
              </button>`
            : ''
        }
        ${
          secondaryAction
            ? `<button type="button" data-rcpt-action="secondary" class="w-full py-2.5 rounded-full bg-white border border-zinc-200 hover:border-zinc-950 text-zinc-600 text-xs font-semibold transition flex items-center justify-center gap-2 cursor-pointer">
                ${secondaryAction.icon ? `<i class="${escapeHTML(secondaryAction.icon)}"></i>` : ''}
                <span>${escapeHTML(secondaryAction.label)}</span>
              </button>`
            : ''
        }
      </div>
    </div>
  `;

  const stage = containerEl.querySelector('.mst-rcpt-stage');
  const titleEl = containerEl.querySelector('[data-rcpt-status-title]');
  const subEl = containerEl.querySelector('[data-rcpt-status-sub]');
  const reprintBtn = containerEl.querySelector('[data-rcpt-action="reprint"]');
  const reprintLbl = containerEl.querySelector('[data-rcpt-reprint-lbl]');
  const copyLbl = containerEl.querySelector('[data-rcpt-copy-lbl]');
  const paperCaptureEl = containerEl.querySelector('[data-receipt-capture="1"]');

  let tearTimer = null;
  let stampTimer = null;
  let isBusyPrinting = false;

  const feedFreshReceipt = () => {
    isBusyPrinting = true;
    if (reprintBtn) reprintBtn.disabled = true;

    // 1. ปิด transition ชั่วคราวแล้วดีดกระดาษกลับไปซ่อนในปากช่องเครื่องทันที
    stage?.classList.add('is-resetting');
    stage?.classList.remove('is-printing', 'is-stamped', 'is-torn');
    if (titleEl) titleEl.textContent = statusTitlePrinting;
    if (subEl) subEl.textContent = statusSubPrinting;
    if (reprintLbl) reprintLbl.textContent = isEn ? 'Printing...' : 'กำลังพิมพ์...';

    // บังคับเบราว์เซอร์วาดเฟรมที่ซ่อนอยู่ด้านในช่องก่อน 2 เฟรม (Double rAF)
    void stage?.offsetHeight;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        stage?.classList.remove('is-resetting');
        void stage?.offsetHeight;
        stage?.classList.add('is-printing');

        stampTimer = setTimeout(() => {
          stage?.classList.add('is-stamped');
          if (titleEl) titleEl.textContent = statusTitleDone;
          if (subEl) subEl.textContent = statusSubDone;
          if (reprintLbl) reprintLbl.textContent = isEn ? 'Re-print' : 'พิมพ์ซ้ำ';
          isBusyPrinting = false;
          if (reprintBtn) reprintBtn.disabled = false;
          try {
            navigator?.vibrate?.(25);
          } catch {
            // ignore
          }
        }, 1480);
      });
    });
  };

  const runPrintSequence = (fromButton = false) => {
    if (isBusyPrinting) return;
    clearTimeout(tearTimer);
    clearTimeout(stampTimer);

    const hasVisibleReceipt =
      fromButton &&
      stage?.classList.contains('is-printing') &&
      !stage?.classList.contains('is-torn');

    if (hasVisibleReceipt) {
      // ฉีกใบเก่าหลุดออกก่อน แล้วค่อยพิมพ์ใบใหม่ไหลลงมาจากช่อง
      isBusyPrinting = true;
      if (reprintBtn) reprintBtn.disabled = true;
      stage?.classList.add('is-torn');
      try {
        navigator?.vibrate?.(15);
      } catch {
        // ignore
      }
      tearTimer = setTimeout(feedFreshReceipt, 380);
      return;
    }

    feedFreshReceipt();
  };

  reprintBtn?.addEventListener('click', () => runPrintSequence(true));

  containerEl.querySelector('[data-rcpt-action="tear"]')?.addEventListener('click', () => {
    clearTimeout(tearTimer);
    clearTimeout(stampTimer);
    isBusyPrinting = false;
    if (reprintBtn) reprintBtn.disabled = false;
    stage?.classList.remove('is-resetting');
    stage?.classList.add('is-torn');
    if (titleEl) titleEl.textContent = statusTitleTorn;
    if (subEl) subEl.textContent = statusSubTorn;
    if (reprintLbl) reprintLbl.textContent = isEn ? 'Print fresh copy' : 'พิมพ์ใบใหม่';
    try {
      navigator?.vibrate?.(18);
    } catch {
      // ignore
    }
  });

  containerEl.querySelector('[data-rcpt-action="copy"]')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard?.writeText(String(refCode || ''));
      if (copyLbl) {
        const orig = copyLbl.textContent;
        copyLbl.textContent = isEn ? 'Copied!' : 'คัดลอกแล้ว';
        setTimeout(() => {
          copyLbl.textContent = orig;
        }, 1600);
      }
    } catch {
      // ignore clipboard error
    }
  });

  if (typeof onSaveImage === 'function') {
    containerEl.querySelector('[data-rcpt-action="save-img"]')?.addEventListener('click', () => {
      onSaveImage(paperCaptureEl);
    });
  }

  if (primaryAction?.onClick) {
    containerEl.querySelector('[data-rcpt-action="primary"]')?.addEventListener('click', primaryAction.onClick);
  }

  if (secondaryAction?.onClick) {
    containerEl.querySelector('[data-rcpt-action="secondary"]')?.addEventListener('click', secondaryAction.onClick);
  }

  runPrintSequence();
  return { reprint: runPrintSequence };
}

/**
 * เปิดหน้าต่าง Modal พิมพ์ใบเสร็จความร้อนแบบเต็มจอ (ใช้ใน Shop และ Admission)
 */
export function openThermalReceiptModal(config = {}) {
  ensureCeremonyStyles();
  const modal = document.createElement('div');
  modal.className = 'mst-rcpt-modal';
  modal.innerHTML = `
    <div class="w-full max-w-md mx-auto my-auto pt-4 pb-6 relative">
      <div data-rcpt-modal-body></div>
    </div>
  `;

  const closeModal = () => {
    modal.classList.remove('is-visible');
    setTimeout(() => {
      modal.remove();
      if (typeof config.onClose === 'function') config.onClose();
    }, 240);
  };

  document.body.appendChild(modal);
  requestAnimationFrame(() => modal.classList.add('is-visible'));
  modal.addEventListener('click', (e) => {
    if (e.target === modal && !config.lockBackdrop) closeModal();
  });

  const bodyEl = modal.querySelector('[data-rcpt-modal-body]');
  mountThermalReceipt(bodyEl, {
    ...config,
    primaryAction: config.primaryAction
      ? {
          ...config.primaryAction,
          onClick: () => {
            closeModal();
            config.primaryAction.onClick?.();
          }
        }
      : {
          label: config.isEn ? 'Close' : 'ปิดหน้าต่าง',
          icon: 'fa-solid fa-check',
          onClick: closeModal
        }
  });

  return { close: closeModal };
}