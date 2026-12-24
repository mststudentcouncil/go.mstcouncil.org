/**
 * @file campus-3d.ui.js
 * @description Interactive 3D Campus Map Engine — MST Real Satellite Alignment (Zero-dependency Canvas 3D, 60fps, Strict CSP)
 */

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function shadeHex(hex, amount) {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex || '') ? hex.slice(1) : '4C1D95';
  const num = parseInt(clean, 16);
  const r = clamp(((num >> 16) & 255) + amount, 0, 255);
  const g = clamp(((num >> 8) & 255) + amount, 0, 255);
  const b = clamp((num & 255) + amount, 0, 255);
  return `rgb(${r},${g},${b})`;
}

function pointInPoly(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function getBoxFootprint(item) {
  const cx = Number(item.pin_x ?? 50);
  const cy = Number(item.pin_y ?? 50);
  const w = Math.max(1.5, Number(item.width_pct ?? 10));
  const d = Math.max(1.2, Number(item.depth_pct ?? 5));
  const rad = ((Number(item.rotation_deg ?? 0)) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hw = w / 2;
  const hd = d / 2;
  const local = [
    { x: -hw, y: -hd },
    { x: hw, y: -hd },
    { x: hw, y: hd },
    { x: -hw, y: hd }
  ];
  return local.map((p) => ({
    x: cx + p.x * c - p.y * s,
    y: cy + p.x * s + p.y * c
  }));
}

function makeLocalToWorld(item) {
  const cx = Number(item.pin_x ?? 50);
  const cy = Number(item.pin_y ?? 50);
  const rad = ((Number(item.rotation_deg ?? 0)) * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  return (lx, ly) => ({
    x: cx + lx * cosR - ly * sinR,
    y: cy + lx * sinR + ly * cosR
  });
}

// มุมหมุนของแผนที่เทียบกับทิศเหนือจริง (+141 องศา เพื่อให้ประตูถนนอำเภออยู่ด้านหน้าล่าง)
const MAP_NORTH_OFFSET_RAD = (141 * Math.PI) / 180;

export class Campus3DViewer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.options = options;

    this.items = [];
    this.draftItem = null;
    this.selectedId = '';
    this.highlightFloorNo = 0;

    // มุมกล้องเริ่มต้น: มองเฉียง 3D เข้ามาจากทางเข้าหลักถนนอำเภอ
    this.cam = { yaw: -0.22, pitch: 0.72, zoom: 1.04, panX: 0, panY: 5 };
    this.target = { yaw: -0.22, pitch: 0.72, zoom: 1.04, panX: 0, panY: 5 };

    this.width = 640;
    this.height = 420;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.hitPolys = [];
    this.hoveredId = '';
    this.pointers = new Map();
    this.dragState = null;
    this.pinchState = null;
    this.pulsePhase = 0;
    this.rafId = 0;
    this.destroyed = false;

    this._onResize = this.resize.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onWheel = this._handleWheel.bind(this);
    this._onContextMenu = (e) => e.preventDefault();

    this._bindEvents();
    this.resize();
    this._loop();
  }

  _bindEvents() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    c.addEventListener('wheel', this._onWheel, { passive: false });
    c.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('resize', this._onResize);
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(this._onResize);
      this._ro.observe(c.parentElement || c);
    }
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    const c = this.canvas;
    c.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    c.removeEventListener('wheel', this._onWheel);
    c.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('resize', this._onResize);
    this._ro?.disconnect();
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
  }

  setData(items, { selectedId = '', highlightFloorNo = 0, draftItem = null } = {}) {
    this.items = Array.isArray(items) ? items : [];
    this.selectedId = selectedId || '';
    this.highlightFloorNo = Number(highlightFloorNo) || 0;
    this.draftItem = draftItem || null;
  }

  focusBuilding(id, floorNo = 0) {
    this.selectedId = id || '';
    this.highlightFloorNo = Number(floorNo) || 0;
    const item = this.items.find((it) => it.id === id);
    if (!item) return;
    this.target.panX = Number(item.pin_x ?? 50) - 50;
    this.target.panY = Number(item.pin_y ?? 50) - 50;
    this.target.zoom = Math.max(this.target.zoom, 1.5);
  }

  resetView() {
    this.target = { yaw: -0.22, pitch: 0.72, zoom: 1.04, panX: 0, panY: 5 };
  }

  zoomBy(factor) {
    this.target.zoom = clamp(this.target.zoom * factor, 0.55, 2.8);
  }

  rotateBy(deltaRad) {
    this.target.yaw += deltaRad;
  }

  toggle2D3D() {
    const is2D = this.target.pitch > 1.25;
    if (is2D) {
      this.target.pitch = 0.72;
      this.target.yaw = -0.22;
    } else {
      this.target.pitch = 1.54;
      this.target.yaw = 0;
    }
    return !is2D;
  }

  // =========================================================================
  // 3D PROJECTION & INVERSE GROUND PICKING
  // =========================================================================
  _getScale() {
    const base = Math.min(this.width / 106, this.height / 82);
    return base * this.cam.zoom;
  }

  project(wx, wy, wz = 0) {
    const scale = this._getScale();
    const rx = wx - 50 - this.cam.panX;
    const ry = wy - 50 - this.cam.panY;
    const cy = Math.cos(this.cam.yaw);
    const sy = Math.sin(this.cam.yaw);
    const x1 = rx * cy - ry * sy;
    const y1 = rx * sy + ry * cy;
    const sp = Math.sin(this.cam.pitch);
    const cp = Math.cos(this.cam.pitch);
    return {
      x: this.width * 0.5 + x1 * scale,
      y: this.height * 0.5 + (y1 * sp - wz * cp) * scale,
      depth: y1 * cp + wz * sp
    };
  }

  screenToGround(sx, sy) {
    const scale = this._getScale();
    const sp = Math.max(0.25, Math.sin(this.cam.pitch));
    const x1 = (sx - this.width * 0.5) / scale;
    const y1 = (sy - this.height * 0.5) / (scale * sp);
    const cy = Math.cos(this.cam.yaw);
    const syYaw = Math.sin(this.cam.yaw);
    const rx = x1 * cy + y1 * syYaw;
    const ry = -x1 * syYaw + y1 * cy;
    return {
      x: clamp(50 + this.cam.panX + rx, 2, 98),
      y: clamp(50 + this.cam.panY + ry, 2, 98)
    };
  }

  // =========================================================================
  // POINTER & TOUCH INTERACTION
  // =========================================================================
  _getLocalPos(ev) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  _hitTest(sx, sy) {
    for (let i = this.hitPolys.length - 1; i >= 0; i--) {
      const h = this.hitPolys[i];
      for (const poly of h.polys) {
        if (pointInPoly(sx, sy, poly)) return h.id;
      }
    }
    return '';
  }

  _handlePointerDown(ev) {
    const pos = this._getLocalPos(ev);
    this.pointers.set(ev.pointerId, pos);

    if (this.pointers.size === 2) {
      const [p1, p2] = Array.from(this.pointers.values());
      this.pinchState = {
        dist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
        angle: Math.atan2(p2.y - p1.y, p2.x - p1.x),
        zoom: this.target.zoom,
        yaw: this.target.yaw
      };
      this.dragState = null;
      return;
    }

    const isOrbit = ev.button === 2 || ev.shiftKey;
    this.dragState = {
      pointerId: ev.pointerId,
      mode: isOrbit ? 'orbit' : 'pan',
      startX: pos.x,
      startY: pos.y,
      lastX: pos.x,
      lastY: pos.y,
      moved: 0
    };
  }

  _handlePointerMove(ev) {
    const pos = this._getLocalPos(ev);
    if (this.pointers.has(ev.pointerId)) this.pointers.set(ev.pointerId, pos);

    if (this.pointers.size === 2 && this.pinchState) {
      const [p1, p2] = Array.from(this.pointers.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      if (this.pinchState.dist > 10) {
        this.target.zoom = clamp(this.pinchState.zoom * (dist / this.pinchState.dist), 0.55, 2.8);
      }
      this.target.yaw = this.pinchState.yaw + (angle - this.pinchState.angle) * 0.85;
      return;
    }

    if (this.dragState && this.dragState.pointerId === ev.pointerId) {
      const dx = pos.x - this.dragState.lastX;
      const dy = pos.y - this.dragState.lastY;
      this.dragState.moved += Math.hypot(dx, dy);
      this.dragState.lastX = pos.x;
      this.dragState.lastY = pos.y;

      if (this.dragState.mode === 'orbit') {
        this.target.yaw += dx * 0.008;
        this.target.pitch = clamp(this.target.pitch + dy * 0.006, 0.45, 1.54);
      } else {
        const scale = this._getScale();
        const sp = Math.max(0.3, Math.sin(this.cam.pitch));
        const wx = -dx / scale;
        const wy = -dy / (scale * sp);
        const cy = Math.cos(this.cam.yaw);
        const sy = Math.sin(this.cam.yaw);
        this.target.panX = clamp(this.target.panX + wx * cy + wy * sy, -48, 48);
        this.target.panY = clamp(this.target.panY - wx * sy + wy * cy, -48, 48);
      }
      return;
    }

    if (ev.target === this.canvas) {
      const hit = this._hitTest(pos.x, pos.y);
      this.hoveredId = hit;
      this.canvas.style.cursor = this.options.editMode ? 'crosshair' : hit ? 'pointer' : 'grab';
    }
  }

  _handlePointerUp(ev) {
    const pos = this._getLocalPos(ev);
    const wasClick = this.dragState && this.dragState.pointerId === ev.pointerId && this.dragState.moved < 7;

    this.pointers.delete(ev.pointerId);
    if (this.pointers.size < 2) this.pinchState = null;
    if (this.dragState?.pointerId === ev.pointerId) this.dragState = null;

    if (!wasClick) return;
    if (this.options.editMode) {
      this.options.onGroundClick?.(this.screenToGround(pos.x, pos.y));
      return;
    }
    const hitId = this._hitTest(pos.x, pos.y);
    if (hitId) this.options.onSelectBuilding?.(hitId);
  }

  _handleWheel(ev) {
    ev.preventDefault();
    this.zoomBy(ev.deltaY < 0 ? 1.12 : 0.89);
  }

  // =========================================================================
  // RENDERING LOOP
  // =========================================================================
  _loop() {
    if (this.destroyed) return;
    const ease = 0.16;
    this.cam.yaw += (this.target.yaw - this.cam.yaw) * ease;
    this.cam.pitch += (this.target.pitch - this.cam.pitch) * ease;
    this.cam.zoom += (this.target.zoom - this.cam.zoom) * ease;
    this.cam.panX += (this.target.panX - this.cam.panX) * ease;
    this.cam.panY += (this.target.panY - this.cam.panY) * ease;
    this.pulsePhase = (this.pulsePhase + 0.05) % (Math.PI * 2);

    this.render();
    this.rafId = requestAnimationFrame(() => this._loop());
  }

  _drawPoly(pts, fill, stroke = null, lineWidth = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  _drawCampusBase() {
    const ctx = this.ctx;
    const bgGrad = ctx.createLinearGradient(0, 0, this.width, this.height);
    bgGrad.addColorStop(0, '#ECFDF5');
    bgGrad.addColorStop(0.5, '#F0FDF4');
    bgGrad.addColorStop(1, '#F8FAFC');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // แนวรั้วจริงของโรงเรียนเมืองสุราษฎร์ธานีจากภาพดาวเทียม (คลุมโซนอาคารวะตะด้านขวาบน)
    const boundary = [
      { x: 15.5, y: 21.5 }, // มุมถนนลูกเสือ ตัด ถนนโรงเรียนเมือง
      { x: 98.5, y: 22.2 }, // มุมบนขวาฝั่งถนนลูกเสือ (คลุมอาคารวะตะ)
      { x: 98.5, y: 37.5 }, // ขอบขวาอาคารวะตะ
      { x: 90.0, y: 41.0 }, // แนวโค้งเข้าข้างสนามวอลเลย์บอล
      { x: 90.0, y: 56.5 }, // ขอบขวาหลังสนามเทนนิส
      { x: 85.0, y: 69.0 }, // มุมขวาล่างหลังอาคารโยธวาทิต
      { x: 66.5, y: 86.5 }, // หลังหอประชุมใหญ่
      { x: 53.0, y: 90.8 }, // ซุ้มประตูหลักถนนอำเภอ
      { x: 45.0, y: 84.0 }, // แนวถนนอำเภอ
      { x: 15.5, y: 56.5 }, // แนวถนนอำเภอตัดถนนโรงเรียนเมือง
      { x: 8.5, y: 52.0 },  // หลังโรงฝึกงานช่าง
      { x: 9.8, y: 36.0 }   // แนวถนนโรงเรียนเมือง
    ].map((p) => this.project(p.x, p.y, 0));

    ctx.save();
    ctx.shadowColor = 'rgba(21, 128, 61, 0.14)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 6;
    this._drawPoly(boundary, '#FAFDF9', '#EAB308', 2.4);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(boundary[0].x, boundary[0].y);
    for (let i = 1; i < boundary.length; i++) ctx.lineTo(boundary[i].x, boundary[i].y);
    ctx.closePath();
    ctx.clip();

    // Subtle ground grid
    ctx.strokeStyle = 'rgba(228, 228, 231, 0.45)';
    ctx.lineWidth = 0.75;
    for (let g = 10; g <= 90; g += 10) {
      const a = this.project(g, 18, 0);
      const b = this.project(g, 92, 0);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      const c = this.project(8, g, 0);
      const d = this.project(94, g, 0);
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();
    }

    // ถนนหลักภายในโรงเรียน (ตรงจากซุ้มประตูถนนอำเภอ ขึ้นไปประตูถนนลูกเสือ)
    const mainDrive = [
      { x: 49.0, y: 21.5 },
      { x: 53.8, y: 21.5 },
      { x: 53.8, y: 90.8 },
      { x: 49.0, y: 90.8 }
    ].map((p) => this.project(p.x, p.y, 0));
    this._drawPoly(mainDrive, '#E5E7EB', '#D4D4D8', 0.8);

    // ทางรถวิ่งเชื่อมระหว่างอาคารสุนีย์ - โดมธงธน - อาคารนรินทร์
    const crossDrive = [
      { x: 20.5, y: 30.8 },
      { x: 53.8, y: 30.8 },
      { x: 53.8, y: 32.8 },
      { x: 20.5, y: 32.8 }
    ].map((p) => this.project(p.x, p.y, 0));
    this._drawPoly(crossDrive, '#E5E7EB');
    ctx.restore();

    // 1. ถนนลูกเสือ (Top horizontal road)
    const roadTop = [
      { x: 6, y: 18.0 },
      { x: 96, y: 18.6 },
      { x: 96, y: 21.8 },
      { x: 6, y: 21.2 }
    ].map((p) => this.project(p.x, p.y, 0));
    this._drawPoly(roadTop, '#CBD5E1', '#94A3B8', 1);

    // 2. ถนนอำเภอ (Bottom-left main entrance road)
    const roadAmphoe = [
      { x: 6, y: 51.0 },
      { x: 54.5, y: 91.5 },
      { x: 51.5, y: 94.8 },
      { x: 3.5, y: 54.5 }
    ].map((p) => this.project(p.x, p.y, 0));
    this._drawPoly(roadAmphoe, '#CBD5E1', '#94A3B8', 1);

    // 3. ถนนโรงเรียนเมือง (Left road behind อาคารนรินทร์)
    const roadSchool = [
      { x: 11.8, y: 20.8 },
      { x: 14.6, y: 20.8 },
      { x: 8.6, y: 53.5 },
      { x: 5.8, y: 52.8 }
    ].map((p) => this.project(p.x, p.y, 0));
    this._drawPoly(roadSchool, '#CBD5E1', '#94A3B8', 1);

    // เส้นประสีเหลืองกลางถนน
    ctx.save();
    ctx.strokeStyle = '#FACC15';
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.1;
    const rt1 = this.project(8, 19.6, 0.02);
    const rt2 = this.project(94, 20.2, 0.02);
    ctx.beginPath();
    ctx.moveTo(rt1.x, rt1.y);
    ctx.lineTo(rt2.x, rt2.y);
    ctx.stroke();

    const ra1 = this.project(5.5, 53.2, 0.02);
    const ra2 = this.project(52.5, 92.8, 0.02);
    ctx.beginPath();
    ctx.moveTo(ra1.x, ra1.y);
    ctx.lineTo(ra2.x, ra2.y);
    ctx.stroke();
    ctx.restore();

    // ชื่อถนนรอบโรงเรียน
    ctx.font = '700 10px Anuphan, sans-serif';
    ctx.fillStyle = '#475569';
    ctx.textAlign = 'center';
    const lblTop = this.project(51, 16.5, 0);
    const lblAmphoe = this.project(27, 76.5, 0);
    const lblLeft = this.project(5.2, 34, 0);
    ctx.fillText('ถนนลูกเสือ', lblTop.x, lblTop.y);
    ctx.fillText('ถนนอำเภอ (ทางเข้าหลัก)', lblAmphoe.x, lblAmphoe.y);
    ctx.fillText('ถนน รร.เมือง', lblLeft.x, lblLeft.y);

    // แนวต้นอโศกอินเดียและต้นไม้รอบรั้ว + ขอบสนามฟุตบอล
    const trees = [
      [54.2, 36], [54.2, 41], [54.2, 46], [54.2, 51], [54.2, 56], [54.2, 61],
      [80.2, 35], [80.2, 42], [80.2, 49], [80.2, 56],
      [68, 76], [73, 73], [66, 82],
      [25, 62], [31, 69], [37, 75]
    ];
    for (const [tx, ty] of trees) {
      const baseP = this.project(tx, ty, 0);
      const topP = this.project(tx, ty, 2.2);
      const r = Math.max(2.3, this._getScale() * 0.8);
      ctx.fillStyle = 'rgba(21, 128, 61, 0.16)';
      ctx.beginPath();
      ctx.arc(baseP.x + 1.8, baseP.y + 1.2, r * 1.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#15803D';
      ctx.beginPath();
      ctx.moveTo(topP.x, topP.y);
      ctx.lineTo(baseP.x - r, baseP.y);
      ctx.lineTo(baseP.x + r, baseP.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#22C55E';
      ctx.beginPath();
      ctx.arc(baseP.x, (baseP.y + topP.y) * 0.52, r * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // =========================================================================
  // 1. DOME: อาคารโดมหลังคาโค้งเปิดโล่ง (อาคารธงธน สิทธิคุณ)
  // =========================================================================
  _drawDomePavilion(item, isSelected, isDraft) {
    const ctx = this.ctx;
    const w = Math.max(4, Number(item.width_pct ?? 26));
    const d = Math.max(4, Number(item.depth_pct ?? 10));
    const toWorld = makeLocalToWorld(item);
    const pt = (lx, ly, z) => {
      const wp = toWorld(lx, ly);
      return this.project(wp.x, wp.y, z);
    };

    const hw = w / 2;
    const hd = d / 2;
    const pillarH = 3.2;
    const archRise = 2.4;

    const floorPts = [pt(-hw, -hd, 0.04), pt(hw, -hd, 0.04), pt(hw, hd, 0.04), pt(-hw, hd, 0.04)];
    const shadowPts = [pt(-hw + 1.6, -hd + 1.4, 0.02), pt(hw + 1.6, -hd + 1.4, 0.02), pt(hw + 1.6, hd + 1.4, 0.02), pt(-hw + 1.6, hd + 1.4, 0.02)];
    this._drawPoly(shadowPts, 'rgba(17, 24, 39, 0.12)');
    this._drawPoly(floorPts, '#F8FAFC', '#CBD5E1', 1);

    // เสาโครงเหล็กสีขาวรอบโดม
    const cols = 5;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = Math.max(1.8, this._getScale() * 0.35);
    for (let i = 0; i < cols; i++) {
      const lx = -hw + 0.6 + ((w - 1.2) * i) / (cols - 1);
      for (const ly of [-hd + 0.35, hd - 0.35]) {
        const b = pt(lx, ly, 0.04);
        const t = pt(lx, ly, pillarH);
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(t.x, t.y);
        ctx.stroke();
      }
    }

    const isThongthon = item.code === 'HALL1' || String(item.name || '').includes('ธงธน');
    const isBasketDome = item.code === 'DOME_WATA' || /บาส|วะตะ|กีฬา/.test(String(item.name || ''));

    if (isThongthon) {
      // ผนังป้ายชื่อสีเทาเข้มด้านหน้า (หันเข้าหาถนนหลักฝั่งขวา) + องค์พระยืนสีทอง
      const wallX = hw - 0.4;
      const wallQuad = [
        pt(wallX, -hd * 0.52, 0.04),
        pt(wallX, hd * 0.52, 0.04),
        pt(wallX, hd * 0.52, 2.2),
        pt(wallX, -hd * 0.52, 2.2)
      ];
      this._drawPoly(wallQuad, '#334155', '#FBBF24', 1.1);

      const statueBase = pt(wallX + 0.55, hd * 0.28, 0.85);
      const statueTop = pt(wallX + 0.55, hd * 0.28, 2.45);
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(statueBase.x, statueBase.y);
      ctx.lineTo(statueTop.x, statueTop.y);
      ctx.stroke();
    } else if (isBasketDome) {
      // พื้นสนามบาสเกตบอลใต้โดม (คอร์ตสีน้ำเงิน-ส้ม + เส้นกลางและวงกลม)
      const cw = hw * 0.82;
      const cd = hd * 0.78;
      this._drawPoly(
        [pt(-cw, -cd, 0.06), pt(cw, -cd, 0.06), pt(cw, cd, 0.06), pt(-cw, cd, 0.06)],
        '#EA580C',
        '#FFFFFF',
        1.1
      );
      const m1 = pt(0, -cd, 0.08);
      const m2 = pt(0, cd, 0.08);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(m1.x, m1.y);
      ctx.lineTo(m2.x, m2.y);
      ctx.stroke();

      const cPts = [];
      const cr = Math.min(cw, cd) * 0.34;
      for (let a = 0; a < 14; a++) {
        const ang = (a / 14) * Math.PI * 2;
        cPts.push(pt(Math.cos(ang) * cr, Math.sin(ang) * cr, 0.08));
      }
      this._drawPoly(cPts, '#2563EB', '#FFFFFF', 1);
    }

    // หลังคาโค้งเมทัลชีทสีเงิน-เทา
    const segs = 7;
    const baseHex = item.pin_color || '#64748B';
    const roofPolys = [];
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const y0 = -hd + t0 * d;
      const y1 = -hd + t1 * d;
      const z0 = pillarH + Math.sin(t0 * Math.PI) * archRise;
      const z1 = pillarH + Math.sin(t1 * Math.PI) * archRise;

      const strip = [pt(-hw, y0, z0), pt(hw, y0, z0), pt(hw, y1, z1), pt(-hw, y1, z1)];
      const shadeAmt = Math.round(Math.sin(((t0 + t1) * 0.5) * Math.PI) * 58) - 5;
      const fill = isDraft
        ? '#F59E0B'
        : isSelected
          ? shadeHex('#4C1D95', shadeAmt + 15)
          : shadeHex(baseHex, shadeAmt + 35);
      this._drawPoly(strip, fill, isSelected || isDraft ? '#FBBF24' : 'rgba(255,255,255,0.55)', isSelected ? 1.5 : 0.8);
      roofPolys.push(strip);
    }

    const bounce = isSelected ? Math.sin(this.pulsePhase) * 0.4 : 0;
    return {
      polys: [floorPts, ...roofPolys],
      labelPt: pt(0, 0, pillarH + archRise + 1.1 + bounce)
    };
  }

  // =========================================================================
  // 2. GATE: ซุ้มประตูโค้งหลัก (width >= 6) หรือ ประตูรั้วปกติ (width < 6)
  // =========================================================================
  _drawArchedGate(item, isSelected, isDraft) {
    const ctx = this.ctx;
    const w = Math.max(3.5, Number(item.width_pct ?? 7));
    const isMainArch = w >= 6;
    const toWorld = makeLocalToWorld(item);
    const pt = (lx, ly, z) => {
      const wp = toWorld(lx, ly);
      return this.project(wp.x, wp.y, z);
    };

    const hw = w / 2;

    if (!isMainArch) {
      // ประตูปกติ (เช่น ประตูฝั่งถนนลูกเสือ): เสารั้ว 2 ข้าง + รั้วบานเลื่อน
      const leftP = [pt(-hw, -0.4, 0), pt(-hw + 0.8, -0.4, 0), pt(-hw + 0.8, -0.4, 1.9), pt(-hw, -0.4, 1.9)];
      const rightP = [pt(hw - 0.8, -0.4, 0), pt(hw, -0.4, 0), pt(hw, -0.4, 1.9), pt(hw - 0.8, -0.4, 1.9)];
      const gateBar = [pt(-hw + 0.8, -0.4, 0.2), pt(hw - 0.8, -0.4, 0.2), pt(hw - 0.8, -0.4, 1.4), pt(-hw + 0.8, -0.4, 1.4)];
      this._drawPoly(leftP, '#4C1D95', '#FFFFFF', 1);
      this._drawPoly(rightP, '#4C1D95', '#FFFFFF', 1);
      this._drawPoly(gateBar, isSelected || isDraft ? '#FBBF24' : 'rgba(148,163,184,0.45)', '#475569', 1.1);
      return {
        polys: [leftP, rightP, gateBar],
        labelPt: pt(0, 0, 2.8)
      };
    }

    // ซุ้มประตูโค้งสีขาว-ม่วง (ประตูหลักฝั่งถนนอำเภอ) + ป้ายโรงเรียนสีดำ-ทอง
    const pillarH = 2.6;
    const archH = 4.3;
    const leftP = [pt(-hw, -0.5, 0), pt(-hw + 1, -0.5, 0), pt(-hw + 1, -0.5, pillarH), pt(-hw, -0.5, pillarH)];
    const rightP = [pt(hw - 1, -0.5, 0), pt(hw, -0.5, 0), pt(hw, -0.5, pillarH), pt(hw - 1, -0.5, pillarH)];
    this._drawPoly(leftP, '#4C1D95', '#FBBF24', 1);
    this._drawPoly(rightP, '#4C1D95', '#FBBF24', 1);

    const segs = 6;
    const archPolys = [];
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const x0 = -hw + 0.5 + t0 * (w - 1);
      const x1 = -hw + 0.5 + t1 * (w - 1);
      const z0 = pillarH + Math.sin(t0 * Math.PI) * (archH - pillarH);
      const z1 = pillarH + Math.sin(t1 * Math.PI) * (archH - pillarH);
      const band = [pt(x0, -0.4, z0), pt(x1, -0.4, z1), pt(x1, -0.4, z1 + 0.65), pt(x0, -0.4, z0 + 0.65)];
      this._drawPoly(band, isSelected || isDraft ? '#FBBF24' : '#FFFFFF', '#4C1D95', 1.1);
      archPolys.push(band);
    }

    const signWall = [pt(-hw - 3.6, -0.4, 0), pt(-hw - 0.3, -0.4, 0), pt(-hw - 0.3, -0.4, 1.7), pt(-hw - 3.6, -0.4, 1.7)];
    this._drawPoly(signWall, '#27272A', '#FBBF24', 1.1);

    const logoP = pt(-hw + 0.5, -0.5, 1.2);
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.arc(logoP.x, logoP.y, 2.5, 0, Math.PI * 2);
    ctx.fill();

    return {
      polys: [leftP, rightP, signWall, ...archPolys],
      labelPt: pt(0, 0, archH + 1.4)
    };
  }

  // =========================================================================
  // 3. FIELD & COURT: สนามฟุตบอล (+ซุ้มม้านั่งริมสนาม), เทนนิส, วอลเลย์บอล
  // =========================================================================
  _drawSportsField(item, isSelected, isDraft) {
    const ctx = this.ctx;
    const base = getBoxFootprint(item);
    const proj = base.map((p) => this.project(p.x, p.y, 0.05));
    const isField = item.object_type === 'FIELD';
    const baseColor = isField ? '#22C55E' : item.pin_color || '#2563EB';

    this._drawPoly(
      proj,
      isSelected ? shadeHex(baseColor, 16) : baseColor,
      isSelected || isDraft ? '#FBBF24' : '#FFFFFF',
      isSelected || isDraft ? 2.5 : 1.6
    );

    const w = Math.max(2, Number(item.width_pct ?? 12));
    const d = Math.max(2, Number(item.depth_pct ?? 12));
    const toWorld = makeLocalToWorld(item);
    const pt = (lx, ly, z = 0.08) => {
      const wp = toWorld(lx, ly);
      return this.project(wp.x, wp.y, z);
    };

    ctx.strokeStyle = 'rgba(255,255,255,0.88)';
    ctx.lineWidth = 1.2;

    const hw = w * 0.44;
    const hd = d * 0.44;
    if (isField) {
      const stripes = 8;
      for (let s = 0; s < stripes; s += 2) {
        const y0 = -d / 2 + (d * s) / stripes;
        const y1 = -d / 2 + (d * (s + 1)) / stripes;
        this._drawPoly(
          [pt(-w / 2, y0, 0.06), pt(w / 2, y0, 0.06), pt(w / 2, y1, 0.06), pt(-w / 2, y1, 0.06)],
          'rgba(22, 163, 74, 0.34)'
        );
      }
    }
    this._drawPoly([pt(-hw, -hd), pt(hw, -hd), pt(hw, hd), pt(-hw, hd)], null, 'rgba(255,255,255,0.92)', 1.3);

    if (d >= w) {
      const m1 = pt(-hw, 0);
      const m2 = pt(hw, 0);
      ctx.beginPath();
      ctx.moveTo(m1.x, m1.y);
      ctx.lineTo(m2.x, m2.y);
      ctx.stroke();

      if (isField) {
        const pbW = hw * 0.55;
        const pbD = hd * 0.22;
        this._drawPoly([pt(-pbW, -hd), pt(pbW, -hd), pt(pbW, -hd + pbD), pt(-pbW, -hd + pbD)], null, 'rgba(255,255,255,0.85)', 1);
        this._drawPoly([pt(-pbW, hd), pt(pbW, hd), pt(pbW, hd - pbD), pt(-pbW, hd - pbD)], null, 'rgba(255,255,255,0.85)', 1);

        // แถวซุ้มเต็นท์ม้านั่งหลากสีริมขอบสนามฟุตบอลฝั่งถนนหลัก
        const canopyColors = ['#FACC15', '#38BDF8', '#4ADE80', '#F8FAFC', '#FACC15', '#A78BFA'];
        for (let i = 0; i < canopyColors.length; i++) {
          const ly = -hd + 2.2 + ((d * 0.82) * i) / canopyColors.length;
          const cxL = -hw - 1.5;
          const cPts = [
            pt(cxL - 0.8, ly - 1.3, 1.05),
            pt(cxL + 0.8, ly - 1.3, 1.05),
            pt(cxL + 0.8, ly + 1.3, 1.05),
            pt(cxL - 0.8, ly + 1.3, 1.05)
          ];
          this._drawPoly(cPts, canopyColors[i], 'rgba(15,23,42,0.22)', 0.7);
        }
      }
    } else {
      const m1 = pt(0, -hd);
      const m2 = pt(0, hd);
      ctx.beginPath();
      ctx.moveTo(m1.x, m1.y);
      ctx.lineTo(m2.x, m2.y);
      ctx.stroke();
    }

    if (isField) {
      const centerPts = [];
      const r = Math.min(w, d) * 0.14;
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        centerPts.push(pt(Math.cos(ang) * r, Math.sin(ang) * r));
      }
      this._drawPoly(centerPts, null, 'rgba(255,255,255,0.88)', 1.1);
    }

    return { polys: [proj], labelPt: pt(0, 0, 1.2) };
  }

  // =========================================================================
  // 4. WALKWAY: ทางเดินหลังคาโค้งชั้นล่าง (floors=1) หรือ ทางเชื่อมลอยชั้น 2 (floors>=2)
  // =========================================================================
  _drawWalkway(item, isSelected, isDraft) {
    const ctx = this.ctx;
    const base = getBoxFootprint(item);
    const w = Math.max(1.5, Number(item.width_pct ?? 4));
    const d = Math.max(1.5, Number(item.depth_pct ?? 10));
    const isSkybridge = Number(item.floor_count) >= 2;
    const toWorld = makeLocalToWorld(item);
    const pt = (lx, ly, z) => {
      const wp = toWorld(lx, ly);
      return this.project(wp.x, wp.y, z);
    };

    const zDeck = isSkybridge ? 1.45 : 0.03;
    const zBot = isSkybridge ? 2.75 : 1.6;
    const zCrown = isSkybridge ? 3.2 : 2.15;

    const groundPts = base.map((p) => this.project(p.x, p.y, 0.03));
    const deckPts = base.map((p) => this.project(p.x, p.y, zDeck));
    const botPts = base.map((p) => this.project(p.x, p.y, zBot));

    // Ground shadow
    this._drawPoly(groundPts, 'rgba(15, 23, 42, 0.14)');

    // Support pillars
    ctx.strokeStyle = isSkybridge ? '#64748B' : '#94A3B8';
    ctx.lineWidth = isSkybridge ? 1.8 : 1.35;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(groundPts[i].x, groundPts[i].y);
      ctx.lineTo(botPts[i].x, botPts[i].y);
      ctx.stroke();
    }

    // Elevated deck + safety railing for 2nd-floor Skybridge
    if (isSkybridge) {
      this._drawPoly(deckPts, '#E2E8F0', '#475569', 1.2);
      const railPts = base.map((p) => this.project(p.x, p.y, zDeck + 0.55));
      ctx.strokeStyle = '#6D28D9';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(railPts[0].x, railPts[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(railPts[i].x, railPts[i].y);
      ctx.closePath();
      ctx.stroke();
    }

    const color = item.pin_color || '#FACC15';
    const hw = w / 2;
    const hd = d / 2;
    let roofPolys = [];

    if (d >= w) {
      const pL = [pt(-hw, -hd, zBot), pt(0, -hd, zCrown), pt(0, hd, zCrown), pt(-hw, hd, zBot)];
      const pR = [pt(0, -hd, zCrown), pt(hw, -hd, zBot), pt(hw, hd, zBot), pt(0, hd, zCrown)];
      this._drawPoly(pL, isSelected ? '#4C1D95' : shadeHex(color, 18), isSelected || isDraft ? '#FBBF24' : shadeHex(color, -25), 1);
      this._drawPoly(pR, isSelected ? '#6D28D9' : shadeHex(color, -6), isSelected || isDraft ? '#FBBF24' : shadeHex(color, -25), 1);
      roofPolys = [pL, pR];
    } else {
      const pT = [pt(-hw, -hd, zBot), pt(hw, -hd, zBot), pt(hw, 0, zCrown), pt(-hw, 0, zCrown)];
      const pB = [pt(-hw, 0, zCrown), pt(hw, 0, zCrown), pt(hw, hd, zBot), pt(-hw, hd, zBot)];
      this._drawPoly(pT, isSelected ? '#4C1D95' : shadeHex(color, 18), isSelected || isDraft ? '#FBBF24' : shadeHex(color, -25), 1);
      this._drawPoly(pB, isSelected ? '#6D28D9' : shadeHex(color, -6), isSelected || isDraft ? '#FBBF24' : shadeHex(color, -25), 1);
      roofPolys = [pT, pB];
    }

    return { polys: [...roofPolys, deckPts], labelPt: pt(0, 0, zCrown + 0.95) };
  }

  // =========================================================================
  // 5. SHRINE: ลานพระ & ศาลพระภูมิ ทรงไทยสีทอง
  // =========================================================================
  _drawShrine(item, isSelected, isDraft) {
    const base = getBoxFootprint(item);
    const cx = Number(item.pin_x ?? 50);
    const cy = Number(item.pin_y ?? 50);
    const ground = base.map((p) => this.project(p.x, p.y, 0.05));
    this._drawPoly(ground, '#FEF3C7', isSelected || isDraft ? '#4C1D95' : '#F59E0B', isSelected ? 2.2 : 1.2);

    const shrink = (ratio, z) =>
      base.map((p) => this.project(cx + (p.x - cx) * ratio, cy + (p.y - cy) * ratio, z));
    const plinth = shrink(0.65, 0.9);
    const tier1 = shrink(0.72, 2.2);
    const tier2 = shrink(0.42, 3.3);
    const spire = this.project(cx, cy, 4.6);

    const ctx = this.ctx;
    this._drawPoly(plinth, '#FFFFFF', '#D97706', 1);
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(plinth[i].x, plinth[i].y);
      ctx.lineTo(tier1[i].x, tier1[i].y);
      ctx.stroke();
    }
    this._drawPoly(tier1, '#D97706', '#FEF3C7', 1);
    this._drawPoly(tier2, '#F59E0B', '#FEF3C7', 1);

    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      this._drawPoly([tier2[i], tier2[next], spire], i % 2 === 0 ? '#FBBF24' : '#D97706');
    }

    return { polys: [ground, tier1], labelPt: this.project(cx, cy, 5.2) };
  }

  _drawPlaza(item, isSelected, isDraft) {
    const ctx = this.ctx;
    const base = getBoxFootprint(item);
    const proj = base.map((p) => this.project(p.x, p.y, 0.05));
    const cx = Number(item.pin_x ?? 50);
    const cy = Number(item.pin_y ?? 50);

    this._drawPoly(
      proj,
      isSelected ? '#EDE9FE' : '#FEF9C3',
      isSelected || isDraft ? '#4C1D95' : '#F59E0B',
      isSelected || isDraft ? 2 : 1.2
    );

    if (item.code === 'FLAG1' || String(item.name || '').includes('เสาธง')) {
      const pBot = this.project(cx, cy, 0.2);
      const pTop = this.project(cx, cy, 5.4);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(pBot.x, pBot.y);
      ctx.lineTo(pTop.x, pTop.y);
      ctx.stroke();

      // ธงชาติไทย 5 แถบ (แดง-ขาว-น้ำเงิน-ขาว-แดง)
      const fW = Math.max(12, this._getScale() * 2.1);
      const fH = fW * 0.62;
      const bands = [
        { h: 1 / 6, col: '#DC2626' },
        { h: 1 / 6, col: '#FFFFFF' },
        { h: 2 / 6, col: '#1D4ED8' },
        { h: 1 / 6, col: '#FFFFFF' },
        { h: 1 / 6, col: '#DC2626' }
      ];
      let fy = pTop.y;
      for (const b of bands) {
        ctx.fillStyle = b.col;
        ctx.fillRect(pTop.x, fy, fW, fH * b.h + 0.4);
        fy += fH * b.h;
      }
      ctx.strokeStyle = 'rgba(15,23,42,0.22)';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(pTop.x, pTop.y, fW, fH);
      return { polys: [proj], labelPt: this.project(cx, cy, 6.2) };
    }

    return { polys: [proj], labelPt: this.project(cx, cy, 1.1) };
  }

  // =========================================================================
  // 6. BUILDING & HALL: อาคารเรียนโทนสีจริง / หอประชุมจั่วม่วง-เหลือง
  // =========================================================================
  _draw3DBoxStructure(item, isSelected, isDraft) {
    const ctx = this.ctx;
    if (item.code === 'HOUSE_TEACHER') {
      const toWorld = makeLocalToWorld(item);
      const w = Math.max(6, Number(item.width_pct ?? 12.5));
      const d = Math.max(2.5, Number(item.depth_pct ?? 4.2));
      const pt = (lx, ly, z) => {
        const wp = toWorld(lx, ly);
        return this.project(wp.x, wp.y, z);
      };
      const lawn = [pt(-w / 2, -d / 2, 0.04), pt(w / 2, -d / 2, 0.04), pt(w / 2, d / 2, 0.04), pt(-w / 2, d / 2, 0.04)];
      this._drawPoly(lawn, '#BBF7D0', isSelected || isDraft ? '#4C1D95' : '#4ADE80', isSelected ? 2 : 1);

      const polys = [lawn];
      const hw = w * 0.13;
      const hd = d * 0.34;
      for (const offset of [-w * 0.32, 0, w * 0.32]) {
        const bot = [pt(offset - hw, -hd, 0.06), pt(offset + hw, -hd, 0.06), pt(offset + hw, hd, 0.06), pt(offset - hw, hd, 0.06)];
        const mid = [pt(offset - hw, -hd, 1.15), pt(offset + hw, -hd, 1.15), pt(offset + hw, hd, 1.15), pt(offset - hw, hd, 1.15)];
        const apex = pt(offset, 0, 2.25);
        this._drawPoly([bot[3], bot[2], mid[2], mid[3]], '#FEF3C7', '#D6D3D1', 0.8);
        this._drawPoly([bot[1], bot[2], mid[2], mid[1]], '#FDE68A', '#D6D3D1', 0.8);
        for (let s = 0; s < 4; s++) {
          const nxt = (s + 1) % 4;
          const roofCol = isSelected ? '#4C1D95' : s % 2 === 0 ? '#A16207' : '#854D0E';
          const tri = [mid[s], mid[nxt], apex];
          this._drawPoly(tri, roofCol, 'rgba(255,255,255,0.45)', 0.7);
          polys.push(tri);
        }
      }
      return { polys, labelPt: pt(0, 0, 3.1) };
    }

    const type = item.object_type || 'BUILDING';
    const floors = Math.max(1, Number(item.floor_count) || 1);
    const floorH = type === 'HALL' ? 2.1 : 1.38;
    const height = floors * floorH;

    const base = getBoxFootprint(item);
    const botPts = base.map((p) => this.project(p.x, p.y, 0));
    const topPts = base.map((p) => this.project(p.x, p.y, height));

    const shadowPts = base.map((p) => this.project(p.x + height * 0.28, p.y + height * 0.24, 0.02));
    this._drawPoly(shadowPts, 'rgba(17, 24, 39, 0.12)');

    const baseHex = item.pin_color || '#6D28D9';
    const isHovered = this.hoveredId === item.id;
    const hitPolys = [];
    const cyYaw = Math.cos(this.cam.yaw);
    const syYaw = Math.sin(this.cam.yaw);

    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      const ex = base[next].x - base[i].x;
      const ey = base[next].y - base[i].y;
      const len = Math.hypot(ex, ey) || 1;
      const nx = ey / len;
      const ny = -ex / len;
      const nyCam = nx * syYaw + ny * cyYaw;

      if (nyCam > 0.001) {
        const quad = [botPts[i], botPts[next], topPts[next], topPts[i]];
        const nxCam = nx * cyYaw - ny * syYaw;
        const shade = nxCam > 0 ? -22 : -4;
        const isLightPurpleBld = baseHex.toUpperCase() === '#A78BFA';
        const facadeBase = type === 'HALL' ? '#FEF08A' : isLightPurpleBld ? '#F3E8FF' : '#FEFCE8';
        const wallFill = isSelected
          ? shadeHex(baseHex, shade + 24)
          : isHovered
            ? shadeHex(baseHex, shade + 35)
            : shadeHex(facadeBase, shade);

        this._drawPoly(quad, wallFill, isSelected ? '#4C1D95' : '#D4D4D8', 0.9);
        hitPolys.push(quad);

        for (let fl = 1; fl <= floors; fl++) {
          const z0 = (fl - 1) * floorH;
          const z1 = fl * floorH;
          const isTargetFloor = isSelected && this.highlightFloorNo === fl;

          if (isTargetFloor) {
            const fQuad = [
              this.project(base[i].x, base[i].y, z0 + 0.08),
              this.project(base[next].x, base[next].y, z0 + 0.08),
              this.project(base[next].x, base[next].y, z1 - 0.08),
              this.project(base[i].x, base[i].y, z1 - 0.08)
            ];
            this._drawPoly(fQuad, '#FBBF24', '#B45309', 1.2);
          } else if (type === 'BUILDING') {
            const wQuad = [
              this.project(base[i].x, base[i].y, z0 + floorH * 0.36),
              this.project(base[next].x, base[next].y, z0 + floorH * 0.36),
              this.project(base[next].x, base[next].y, z0 + floorH * 0.74),
              this.project(base[i].x, base[i].y, z0 + floorH * 0.74)
            ];
            this._drawPoly(wQuad, isSelected ? 'rgba(255,255,255,0.28)' : 'rgba(109,40,217,0.22)');
          }

          if (fl < floors) {
            const l1 = this.project(base[i].x, base[i].y, z1);
            const l2 = this.project(base[next].x, base[next].y, z1);
            ctx.strokeStyle = isSelected ? 'rgba(255,255,255,0.5)' : 'rgba(161,161,170,0.55)';
            ctx.lineWidth = 0.85;
            ctx.beginPath();
            ctx.moveTo(l1.x, l1.y);
            ctx.lineTo(l2.x, l2.y);
            ctx.stroke();
          }
        }
      }
    }

    const roofFill = isDraft ? '#F59E0B' : isSelected ? shadeHex(baseHex, 12) : baseHex;
    this._drawPoly(topPts, roofFill, isSelected || isDraft ? '#FBBF24' : shadeHex(baseHex, -18), isSelected || isDraft ? 2.2 : 1.1);
    hitPolys.push(topPts);

    const cx = Number(item.pin_x ?? 50);
    const cy = Number(item.pin_y ?? 50);
    const ridgeH = type === 'HALL' ? 1.35 : 0.65;
    const ridgePts = base.map((p) =>
      this.project(cx + (p.x - cx) * 0.68, cy + (p.y - cy) * 0.68, height + ridgeH)
    );
    this._drawPoly(ridgePts, shadeHex(baseHex, 26), 'rgba(255,255,255,0.45)', 0.9);

    const bounce = isSelected ? Math.sin(this.pulsePhase) * 0.45 : 0;
    return {
      polys: hitPolys,
      labelPt: this.project(cx, cy, height + ridgeH + 1.1 + bounce)
    };
  }

  _drawFloatingLabel(pt, item, isSelected, isDraft) {
    const ctx = this.ctx;
    const text = String(item.short_name || item.code || '').trim();
    if (!text) return;

    const isLowPriority = ['WALKWAY', 'PLAZA'].includes(item.object_type) && !isSelected && !isDraft;
    if (isLowPriority && this.cam.zoom < 1.25) return;

    ctx.font = `${isSelected || isDraft ? '800 11px' : '700 10px'} Anuphan, sans-serif`;
    const padX = isSelected || isDraft ? 9 : 7;
    const h = isSelected || isDraft ? 22 : 19;
    const w = ctx.measureText(text).width + padX * 2;
    const x = pt.x - w / 2;
    const y = pt.y - h - 4;
    const r = h / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(17, 24, 39, 0.16)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = isDraft ? '#F59E0B' : isSelected ? '#18181B' : 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.strokeStyle = isSelected || isDraft ? '#FBBF24' : 'rgba(228, 228, 231, 0.95)';
    ctx.lineWidth = isSelected || isDraft ? 1.6 : 1;
    ctx.stroke();

    ctx.fillStyle = isSelected || isDraft ? '#FFFFFF' : '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pt.x, y + h / 2 + 0.5);
  }

  _drawCompass() {
    const ctx = this.ctx;
    const cx = this.width - 30;
    const cy = 32;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeStyle = '#E4E4E7';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const northAng = this.cam.yaw + MAP_NORTH_OFFSET_RAD;
    ctx.rotate(northAng);
    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(4, 0);
    ctx.lineTo(-4, 0);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#D4D4D8';
    ctx.beginPath();
    ctx.moveTo(0, 11);
    ctx.lineTo(4, 0);
    ctx.lineTo(-4, 0);
    ctx.closePath();
    ctx.fill();

    ctx.rotate(-northAng);
    const nx = Math.sin(northAng) * 23;
    const ny = -Math.cos(northAng) * 23;
    ctx.font = '800 8px Anuphan, sans-serif';
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    ctx.restore();
  }

  render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    this._drawCampusBase();

    const allItems = [...this.items];
    if (this.draftItem) {
      const idx = allItems.findIndex((it) => it.id && it.id === this.draftItem.id);
      if (idx >= 0) allItems[idx] = { ...allItems[idx], ...this.draftItem, _isDraft: true };
      else allItems.push({ ...this.draftItem, _isDraft: true });
    }

    const flatTypes = new Set(['FIELD', 'COURT', 'PLAZA']);
    const sorted = allItems
      .map((item) => {
        const p = this.project(Number(item.pin_x ?? 50), Number(item.pin_y ?? 50), 0);
        const layerBias = flatTypes.has(item.object_type)
          ? -1000
          : item.object_type === 'WALKWAY' && Number(item.floor_count) >= 2
            ? 8
            : item.object_type === 'WALKWAY'
              ? -8
              : 0;
        return { item, sortKey: layerBias + p.depth };
      })
      .sort((a, b) => a.sortKey - b.sortKey);

    this.hitPolys = [];
    const labelsToDraw = [];

    for (const { item } of sorted) {
      const isSelected = Boolean(this.selectedId && item.id === this.selectedId);
      const isDraft = Boolean(item._isDraft);
      let res;

      switch (item.object_type) {
        case 'DOME':
          res = this._drawDomePavilion(item, isSelected, isDraft);
          break;
        case 'GATE':
          res = this._drawArchedGate(item, isSelected, isDraft);
          break;
        case 'FIELD':
        case 'COURT':
          res = this._drawSportsField(item, isSelected, isDraft);
          break;
        case 'WALKWAY':
          res = this._drawWalkway(item, isSelected, isDraft);
          break;
        case 'SHRINE':
          res = this._drawShrine(item, isSelected, isDraft);
          break;
        case 'PLAZA':
          res = this._drawPlaza(item, isSelected, isDraft);
          break;
        default:
          res = this._draw3DBoxStructure(item, isSelected, isDraft);
          break;
      }

      if (item.id) this.hitPolys.push({ id: item.id, polys: res.polys });
      labelsToDraw.push({ pt: res.labelPt, item, isSelected, isDraft });
    }

    labelsToDraw
      .sort((a, b) => Number(a.isSelected || a.isDraft) - Number(b.isSelected || b.isDraft))
      .forEach((l) => this._drawFloatingLabel(l.pt, l.item, l.isSelected, l.isDraft));

    this._drawCompass();
    ctx.restore();
  }
}