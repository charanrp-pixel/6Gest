/* ============================================
   GestureBoard — Main Application Logic
   Hand Gesture Drawing with MediaPipe Hands
   ============================================ */

'use strict';

// ─── State ───────────────────────────────────────────────────────────────────
const state = {
  isDrawing: false,
  currentTool: 'pen',
  prevTool: 'pen',     // tool to restore when exiting eraser gesture
  eraserByGesture: false, // true when eraser was set by fist gesture
  brushSize: 6,
  opacity: 1.0,
  currentColor: '#ffffff',
  isRainbow: false, rainbowHue: 0,
  useGlow: true,
  smoothing: true,
  showSkeleton: true,
  showWebcam: true,
  strokeCount: 0,
  lastX: null, lastY: null,
  fps: 0, lastFrameTime: Date.now(),
  confidence: 0,
  handsDetected: 0,
  currentGesture: 'none',
  gestureHoldTime: 0,
  pinchColor: 0,   // index for pinch color cycling
  undoStack: [],
  redoStack: [],
  isRunning: false,
  mirrorMode: true,
  webcamVisible: true,
  prevPoints: [],  // for smoothing
  colorIndex: 0,
  gestureColors: ['#ffffff', '#f43f5e', '#fb923c', '#facc15', '#4ade80', '#38bdf8', '#818cf8', '#f472b6'],
};

// ─── DOM Refs ─────────────────────────────────────────────────────────────────
const $  = id => document.getElementById(id);
const webcam        = $('webcam');
const drawCanvas    = $('drawing-canvas');
const overlayCanvas = $('overlay-canvas');
const handPreview   = $('hand-preview');
const cursorDot     = $('cursor-dot');
const splashScreen  = $('splash-screen');
const loaderFill    = $('loader-fill');
const statusDot     = document.querySelector('.status-dot');
const statusText    = $('status-text');
const gestureIcon   = $('gesture-icon');
const gestureName   = $('gesture-name');
const gestureLabel  = document.querySelector('.gesture-label');
const toastCont     = $('toast-container');

const drawCtx    = drawCanvas.getContext('2d');
const overlayCtx = overlayCanvas.getContext('2d');
const previewCtx = handPreview.getContext('2d');

// ─── Canvas Sizing ────────────────────────────────────────────────────────────
function resizeCanvases() {
  const wrapper = $('canvas-wrapper');
  const w = wrapper.clientWidth;
  const h = wrapper.clientHeight;

  // Save drawing first
  const imgData = drawCtx.getImageData(0, 0, drawCanvas.width, drawCanvas.height);

  drawCanvas.width = w;    drawCanvas.height = h;
  overlayCanvas.width = w; overlayCanvas.height = h;

  // Restore drawing
  drawCtx.putImageData(imgData, 0, 0);
}
window.addEventListener('resize', resizeCanvases);
setTimeout(resizeCanvases, 100);

// ─── Particles ────────────────────────────────────────────────────────────────
(function spawnParticles() {
  const cont = $('particles-container');
  const colors = ['#6366f1','#06b6d4','#a78bfa','#38bdf8','#f472b6'];
  for (let i = 0; i < 25; i++) {
    const p = document.createElement('div');
    p.className = 'particle';
    const sz = Math.random() * 4 + 2;
    p.style.cssText = `
      width:${sz}px; height:${sz}px;
      left:${Math.random()*100}%;
      background:${colors[Math.floor(Math.random()*colors.length)]};
      animation-duration:${6+Math.random()*12}s;
      animation-delay:${-Math.random()*12}s;
    `;
    cont.appendChild(p);
  }
})();

// ─── Toast ────────────────────────────────────────────────────────────────────
function showToast(msg, type='info', duration=2500) {
  const icons = { success:'✅', error:'❌', info:'ℹ️', warn:'⚠️' };
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = `<span class="toast-icon">${icons[type]||'ℹ️'}</span><span>${msg}</span>`;
  toastCont.appendChild(t);
  setTimeout(() => { t.style.animation = 'toastIn 0.3s ease reverse'; setTimeout(() => t.remove(), 300); }, duration);
}

// ─── Tool Select ──────────────────────────────────────────────────────────────
// Tool descriptions shown in the sidebar badge
const TOOL_DESCRIPTIONS = {
  pen:         '✏️ Pen — precise, thin lines. Great for writing.',
  brush:       '🎨 Brush — thick, soft strokes. Great for painting.',
  eraser:      '🟥 Eraser — or make a Fist gesture to erase.',
  highlighter: '🟨 Highlighter — semi-transparent wide strokes.',
  move:        '⇕ Move — drag to select, then grab & drag to reposition.',
};

document.querySelectorAll('.tool-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.currentTool = btn.dataset.tool;
    // Manual click always resets the gesture-eraser flag
    const prevTool = state.currentTool; // capture BEFORE updating
    state.eraserByGesture = false;
    if (state.currentTool !== 'eraser') state.prevTool = state.currentTool;
    // Reset move state when leaving move tool
    if (prevTool === 'move' && state.currentTool !== 'move') {
      moveState.phase = 'idle';
      moveState.capturedData = null;
      moveState.bgData = null;
    }
    // Update description badge
    const desc = $('tool-desc');
    if (desc) desc.textContent = TOOL_DESCRIPTIONS[state.currentTool] || '';
    showToast(`Tool: ${state.currentTool}`, 'info', 1200);
  });
});

// ─── Color Palette ───────────────────────────────────────────────────────────
document.querySelectorAll('.color-swatch').forEach(s => {
  s.addEventListener('click', () => {
    document.querySelectorAll('.color-swatch').forEach(x => x.classList.remove('active'));
    s.classList.add('active');
    if (s.id === 'color-rainbow') {
      state.isRainbow = true;
      $('toggle-rainbow').checked = true;
      showToast('🌈 Rainbow mode ON!', 'success', 1500);
    } else {
      state.isRainbow = false;
      $('toggle-rainbow').checked = false;
      state.currentColor = s.dataset.color;
    }
  });
});
$('custom-color').addEventListener('input', e => {
  state.isRainbow = false;
  state.currentColor = e.target.value;
  document.querySelectorAll('.color-swatch').forEach(x => x.classList.remove('active'));
});

// ─── Brush Size ───────────────────────────────────────────────────────────────
document.querySelectorAll('.brush-size-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.brush-size-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.brushSize = parseInt(btn.dataset.size);
    $('brush-size-slider').value = state.brushSize;
    $('brush-size-label').textContent = state.brushSize + 'px';
  });
});
$('brush-size-slider').addEventListener('input', e => {
  state.brushSize = parseInt(e.target.value);
  $('brush-size-label').textContent = state.brushSize + 'px';
});

// ─── Opacity ─────────────────────────────────────────────────────────────────
$('opacity-slider').addEventListener('input', e => {
  state.opacity = parseInt(e.target.value) / 100;
  $('opacity-label').textContent = e.target.value + '%';
});

// ─── Settings Toggles ────────────────────────────────────────────────────────
$('toggle-smooth').addEventListener('change', e => state.smoothing = e.target.checked);
$('toggle-webcam').addEventListener('change', e => {
  state.showWebcam = e.target.checked;
  webcam.classList.toggle('hidden', !state.showWebcam);
});
$('toggle-skeleton').addEventListener('change', e => state.showSkeleton = e.target.checked);
$('toggle-rainbow').addEventListener('change', e => {
  state.isRainbow = e.target.checked;
  if (!e.target.checked) state.currentColor = '#ffffff';
});
$('toggle-glow').addEventListener('change', e => state.useGlow = e.target.checked);

// ─── Buttons ──────────────────────────────────────────────────────────────────
$('btn-clear').addEventListener('click', clearCanvas);
$('btn-save').addEventListener('click', saveCanvas);
$('btn-undo').addEventListener('click', undo);
$('btn-redo').addEventListener('click', redo);
$('btn-mirror').addEventListener('click', () => {
  state.mirrorMode = !state.mirrorMode;
  $('btn-mirror').classList.toggle('active', state.mirrorMode);
  showToast(`Mirror: ${state.mirrorMode ? 'ON' : 'OFF'}`, 'info', 1200);
});
$('btn-webcam-toggle').addEventListener('click', () => {
  state.showWebcam = !state.showWebcam;
  webcam.classList.toggle('hidden', !state.showWebcam);
  $('toggle-webcam').checked = state.showWebcam;
  $('btn-webcam-toggle').classList.toggle('active', state.showWebcam);
});

// ─── Canvas Ops ───────────────────────────────────────────────────────────────
function saveToUndo() {
  state.undoStack.push(drawCanvas.toDataURL());
  if (state.undoStack.length > 20) state.undoStack.shift();
  state.redoStack = [];
}
function clearCanvas() {
  saveToUndo();
  addHistoryThumb();
  drawCtx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
  state.strokeCount = 0;
  $('stat-strokes').textContent = '0';
  showToast('Canvas cleared', 'info');
}
function saveCanvas() {
  const link = document.createElement('a');
  link.download = `gestureboard_${Date.now()}.png`;
  link.href = drawCanvas.toDataURL('image/png');
  link.click();
  showToast('Drawing saved!', 'success');
}
function undo() {
  if (!state.undoStack.length) return;
  state.redoStack.push(drawCanvas.toDataURL());
  const img = new Image();
  img.src = state.undoStack.pop();
  img.onload = () => {
    drawCtx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
    drawCtx.drawImage(img, 0, 0);
  };
  showToast('Undone', 'info', 1000);
}
function redo() {
  if (!state.redoStack.length) return;
  state.undoStack.push(drawCanvas.toDataURL());
  const img = new Image();
  img.src = state.redoStack.pop();
  img.onload = () => {
    drawCtx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
    drawCtx.drawImage(img, 0, 0);
  };
  showToast('Redone', 'info', 1000);
}
function addHistoryThumb() {
  const strip = $('history-strip');
  const noH = strip.querySelector('.no-history');
  if (noH) noH.remove();
  const img = new Image();
  img.src = drawCanvas.toDataURL();
  img.className = 'history-thumb';
  img.title = 'Click to restore';
  const snapshot = drawCanvas.toDataURL();
  img.onclick = () => {
    saveToUndo();
    const restoreImg = new Image();
    restoreImg.src = snapshot;
    restoreImg.onload = () => {
      drawCtx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
      drawCtx.drawImage(restoreImg, 0, 0);
    };
    showToast('Snapshot restored', 'success');
  };
  strip.insertBefore(img, strip.firstChild);
  // Max 5 in history
  const thumbs = strip.querySelectorAll('.history-thumb');
  if (thumbs.length > 5) thumbs[thumbs.length-1].remove();
}

// ─── Drawing ──────────────────────────────────────────────────────────────────
function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1,3),16);
  const g = parseInt(hex.slice(3,5),16);
  const b = parseInt(hex.slice(5,7),16);
  return `rgba(${r},${g},${b},${alpha})`;
}
function getRainbowColor() {
  state.rainbowHue = (state.rainbowHue + 2) % 360;
  return `hsl(${state.rainbowHue}, 100%, 65%)`;
}

// ─── Erase at Point (Fist gesture — large circle erase) ─────────────────────
const FIST_ERASER_RADIUS = 60;

function eraseAtPoint(cx, cy) {
  drawCtx.save();
  drawCtx.globalCompositeOperation = 'destination-out';
  drawCtx.beginPath();
  drawCtx.arc(cx, cy, FIST_ERASER_RADIUS, 0, Math.PI * 2);
  drawCtx.fillStyle = 'rgba(0,0,0,1)';
  drawCtx.fill();
  drawCtx.restore();
}

function drawEraserRing(ctx, cx, cy) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, FIST_ERASER_RADIUS, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(239,68,68,0.85)';
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 5]);
  ctx.shadowBlur = 14;
  ctx.shadowColor = '#ef4444';
  ctx.stroke();
  // inner fill hint
  ctx.beginPath();
  ctx.arc(cx, cy, FIST_ERASER_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(239,68,68,0.08)';
  ctx.fill();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;
  ctx.restore();
}

// ─── Move Tool ──────────────────────────────────────────────────────────────────
const moveState = {
  phase: 'idle',      // idle | selecting | selected | moving
  rawX: 0, rawY: 0,  // drag origin
  selX: 0, selY: 0,  // normalised selection top-left
  selW: 0, selH: 0,  // selection size
  capturedData: null, // ImageData cut from canvas
  bgData: null,       // canvas-with-hole snapshot (for live preview)
  moveX: 0, moveY: 0, // current floating position
  dragOfsX: 0, dragOfsY: 0, // grab-point offset inside selection
};

function isInsideSel(px, py) {
  const { selX, selY, selW, selH } = moveState;
  return selW > 4 && selH > 4 &&
    px >= selX && px <= selX + selW &&
    py >= selY && py <= selY + selH;
}

function grabSelection() {
  const { selX, selY, selW, selH } = moveState;
  const cw = drawCanvas.width, ch = drawCanvas.height;
  const cx = Math.max(0, Math.round(selX));
  const cy = Math.max(0, Math.round(selY));
  const rw = Math.min(Math.round(selW), cw - cx);
  const rh = Math.min(Math.round(selH), ch - cy);
  if (rw < 4 || rh < 4) return false;
  moveState.capturedData = drawCtx.getImageData(cx, cy, rw, rh);
  drawCtx.clearRect(cx, cy, rw, rh);
  moveState.bgData = drawCtx.getImageData(0, 0, cw, ch);
  moveState.selX = cx; moveState.selY = cy;
  moveState.selW = rw; moveState.selH = rh;
  moveState.moveX = cx; moveState.moveY = cy;
  return true;
}

function placeSelection(px, py) {
  if (!moveState.bgData || !moveState.capturedData) return;
  moveState.moveX = Math.round(px - moveState.dragOfsX);
  moveState.moveY = Math.round(py - moveState.dragOfsY);
  drawCtx.putImageData(moveState.bgData, 0, 0);
  drawCtx.putImageData(moveState.capturedData, moveState.moveX, moveState.moveY);
}

let _dashOfs = 0;
function drawMoveOverlay(ctx) {
  if (state.currentTool !== 'move' || moveState.phase === 'idle') return;
  const { selX, selY, selW, selH, phase, moveX, moveY } = moveState;
  _dashOfs = (_dashOfs + 0.6) % 20;
  ctx.save();

  if (phase === 'selecting') {
    ctx.strokeStyle = 'rgba(99,102,241,0.9)';
    ctx.fillStyle   = 'rgba(99,102,241,0.07)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 4]); ctx.lineDashOffset = -_dashOfs;
    ctx.fillRect(selX, selY, selW, selH);
    ctx.strokeRect(selX, selY, selW, selH);

  } else if (phase === 'selected') {
    ctx.strokeStyle = 'rgba(6,182,212,0.95)';
    ctx.fillStyle   = 'rgba(6,182,212,0.05)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 4]); ctx.lineDashOffset = -_dashOfs;
    ctx.fillRect(selX, selY, selW, selH);
    ctx.strokeRect(selX, selY, selW, selH);
    ctx.setLineDash([]);
    // Corner handles
    const hs = 8; ctx.fillStyle = '#06b6d4';
    [[selX,selY],[selX+selW,selY],[selX,selY+selH],[selX+selW,selY+selH]]
      .forEach(([hx,hy]) => ctx.fillRect(hx-hs/2, hy-hs/2, hs, hs));
    // Hint label
    if (selW > 60 && selH > 30) {
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = '12px Outfit, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('Grab to move', selX + selW/2, selY + selH/2);
    }

  } else if (phase === 'moving') {
    ctx.strokeStyle = 'rgba(250,204,21,0.95)';
    ctx.fillStyle   = 'rgba(250,204,21,0.04)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 4]); ctx.lineDashOffset = -_dashOfs;
    ctx.fillRect(moveX, moveY, selW, selH);
    ctx.strokeRect(moveX, moveY, selW, selH);
    ctx.setLineDash([]);
    const hs = 8; ctx.fillStyle = '#facc15';
    [[moveX,moveY],[moveX+selW,moveY],[moveX,moveY+selH],[moveX+selW,moveY+selH]]
      .forEach(([hx,hy]) => ctx.fillRect(hx-hs/2, hy-hs/2, hs, hs));
  }
  ctx.restore();
}

let strokeStarted = false;
function drawPoint(x, y) {
  // ── Move tool: intercept drawing ──
  if (state.currentTool === 'move') {
    if (moveState.phase === 'idle') {
      moveState.rawX = x; moveState.rawY = y;
      moveState.selX = x; moveState.selY = y;
      moveState.selW = 0; moveState.selH = 0;
      moveState.phase = 'selecting';
    } else if (moveState.phase === 'selecting') {
      moveState.selX = Math.min(moveState.rawX, x);
      moveState.selY = Math.min(moveState.rawY, y);
      moveState.selW = Math.abs(x - moveState.rawX);
      moveState.selH = Math.abs(y - moveState.rawY);
    } else if (moveState.phase === 'selected') {
      if (isInsideSel(x, y)) {
        moveState.dragOfsX = x - moveState.selX;
        moveState.dragOfsY = y - moveState.selY;
        if (grabSelection()) { moveState.phase = 'moving'; placeSelection(x, y); }
      } else {
        // Clicked outside — start a fresh selection
        moveState.phase = 'idle';
        moveState.capturedData = null; moveState.bgData = null;
        moveState.rawX = x; moveState.rawY = y;
        moveState.selX = x; moveState.selY = y;
        moveState.selW = 0; moveState.selH = 0;
        moveState.phase = 'selecting';
      }
    } else if (moveState.phase === 'moving') {
      placeSelection(x, y);
    }
    return; // never draw strokes in move mode
  }

  // Smooth
  if (state.smoothing && state.prevPoints.length > 0) {
    const prev = state.prevPoints[state.prevPoints.length-1];
    x = prev.x * 0.4 + x * 0.6;
    y = prev.y * 0.4 + y * 0.6;
  }
  state.prevPoints.push({x, y});
  if (state.prevPoints.length > 5) state.prevPoints.shift();

  const color = state.isRainbow ? getRainbowColor() : state.currentColor;
  drawCtx.lineCap = 'round';
  drawCtx.lineJoin = 'round';

  if (state.currentTool === 'eraser') {
    drawCtx.globalCompositeOperation = 'destination-out';
    drawCtx.lineWidth = state.brushSize * 3;
    drawCtx.strokeStyle = 'rgba(0,0,0,1)';
    drawCtx.shadowBlur = 0;

  } else if (state.currentTool === 'pen') {
    // ── PEN: thin, sharp, precise — ideal for handwriting ──
    drawCtx.globalCompositeOperation = 'source-over';
    drawCtx.lineWidth = Math.max(1, state.brushSize * 0.4); // thin — stays sharp
    drawCtx.strokeStyle = color;
    drawCtx.globalAlpha = state.opacity;
    drawCtx.shadowBlur = 0; // no glow for pen

  } else if (state.currentTool === 'brush') {
    // ── BRUSH: thick, soft, painterly ──
    drawCtx.globalCompositeOperation = 'source-over';
    drawCtx.lineWidth = Math.max(6, state.brushSize * 1.6); // thick
    drawCtx.strokeStyle = color;
    drawCtx.globalAlpha = state.opacity * 0.85; // slightly translucent for painterly feel
    if (state.useGlow) {
      drawCtx.shadowBlur = state.brushSize * 3;
      drawCtx.shadowColor = color;
    } else {
      drawCtx.shadowBlur = 4;
      drawCtx.shadowColor = color;
    }

  } else if (state.currentTool === 'highlighter') {
    drawCtx.globalCompositeOperation = 'source-over';
    drawCtx.lineWidth = state.brushSize * 4;
    drawCtx.strokeStyle = hexToRgba(state.isRainbow ? '#facc15' : color, 0.25);
    drawCtx.shadowBlur = 0;

  } else {
    // Fallback — pen-like
    drawCtx.globalCompositeOperation = 'source-over';
    drawCtx.lineWidth = state.brushSize;
    drawCtx.strokeStyle = color;
    drawCtx.globalAlpha = state.opacity;
    if (state.useGlow) {
      drawCtx.shadowBlur = state.brushSize * 2.5;
      drawCtx.shadowColor = color;
    } else {
      drawCtx.shadowBlur = 0;
    }
  }

  if (!strokeStarted || state.lastX === null) {
    drawCtx.beginPath();
    drawCtx.moveTo(x, y);
    strokeStarted = true;
  } else {
    drawCtx.lineTo(x, y);
    drawCtx.stroke();
  }
  state.lastX = x;
  state.lastY = y;

  // Reset composite
  drawCtx.globalCompositeOperation = 'source-over';
  drawCtx.globalAlpha = 1;
  drawCtx.shadowBlur = 0;
}

function endStroke() {
  // ── Move tool phase transitions ──
  if (state.currentTool === 'move') {
    if (moveState.phase === 'selecting') {
      if (moveState.selW > 5 && moveState.selH > 5) {
        moveState.phase = 'selected';
        showToast('🟦 Selected! Grab inside to move', 'info', 1800);
      } else { moveState.phase = 'idle'; }
    } else if (moveState.phase === 'moving') {
      // Drop—content already placed by placeSelection
      moveState.selX = moveState.moveX; moveState.selY = moveState.moveY;
      moveState.bgData = null;
      moveState.phase = 'selected';
      saveToUndo();
      showToast('📌 Dropped! Grab again to reposition', 'success', 1500);
    }
    state.prevPoints = [];
    return;
  }
  if (strokeStarted) {
    saveToUndo();
    state.strokeCount++;
    $('stat-strokes').textContent = state.strokeCount;
    strokeStarted = false;
  }
  state.lastX = null; state.lastY = null;
  state.prevPoints = [];
}

// ─── Gesture Detection ───────────────────────────────────────────────────────
const FINGER_TIPS = [8,12,16,20]; // index,mid,ring,pinky tips
const FINGER_PIPS = [6,10,14,18]; // finger PIP joints (for bent check)

function fingerIsUp(lm, tip, pip) {
  return lm[tip].y < lm[pip].y - 0.02;
}
function fingerIsDown(lm, tip, pip) {
  return lm[tip].y > lm[pip].y + 0.02;
}
function distance(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  return Math.sqrt(dx*dx + dy*dy);
}

function detectGesture(landmarks) {
  // Fingers: index=8, mid=12, ring=16, pinky=20
  const indexUp  = fingerIsUp(landmarks, 8, 6);
  const midUp    = fingerIsUp(landmarks, 12, 10);
  const ringDown = fingerIsDown(landmarks, 16, 14);
  const pinkyDown= fingerIsDown(landmarks, 20, 18);
  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];

  // Pinch: thumb close to index
  const pinchDist = distance(thumbTip, indexTip);
  if (pinchDist < 0.05) return 'pinch';

  // Open hand: all 4 fingers up
  if (indexUp && midUp && fingerIsUp(landmarks, 16, 14) && fingerIsUp(landmarks, 20, 18)) return 'open';

  // Fist: all down
  if (!indexUp && !midUp && ringDown && pinkyDown) return 'fist';

  // Peace: index + mid up, ring + pinky down
  if (indexUp && midUp && ringDown && pinkyDown) return 'peace';

  // Index only: drawing mode
  if (indexUp && !midUp && ringDown && pinkyDown) return 'index';

  return 'other';
}

// Gesture → action mapping
let lastGesture = null;
let gestureCooldown = 0;
let openHandTimer = 0;

function applyGesture(gesture, landmarks, canvasW, canvasH) {
  const indexTip = landmarks[8];
  // Map landmark to canvas (mirror if needed)
  let cx = state.mirrorMode ? (1 - indexTip.x) * canvasW : indexTip.x * canvasW;
  let cy = indexTip.y * canvasH;

  // Move cursor
  cursorDot.style.display = 'block';
  cursorDot.style.left = cx + 'px';
  cursorDot.style.top  = cy + 'px';

  // Gesture HUD
  const gestureMap = {
    index: { icon:'☝️', name:'Drawing!' },
    peace: { icon:'✌️', name:'Paused' },
    fist:  { icon:'✊', name:'Eraser Mode' },
    open:  { icon:'🖐️', name:'Open Hand (Clearing...)' },
    pinch: { icon:'🤏', name:'Color Cycle' },
    other: { icon:'🤙', name:'Idle' },
  };
  const gInfo = gestureMap[gesture] || { icon:'🤙', name:'Gesture...' };
  gestureIcon.textContent = gInfo.icon;
  gestureName.textContent = gInfo.name;
  $('info-gesture').textContent = gesture;
  $('info-finger').textContent = gesture === 'index' ? 'Index' : '—';

  if (gesture !== 'index') {
    cursorDot.classList.remove('drawing');
  }

  if (gesture === 'index') {
    // ── Move tool: draw selection box or drag inside selection ──
    if (state.currentTool === 'move') {
      drawPoint(cx, cy); // intercepted by move logic
      state.isDrawing = true;
      gestureLabel.classList.add('active');
      cursorDot.classList.add('drawing');
      $('info-draw').textContent = 'MOVE';
      gestureIcon.textContent = moveState.phase === 'moving' ? '↔️' : '🔲';
      gestureName.textContent = moveState.phase === 'moving' ? 'Dragging...' :
        moveState.phase === 'selected' ? 'Grab inside to move' : 'Selecting…';
      openHandTimer = 0;
    } else {
      // Restore previous tool if coming back from gesture-eraser
      if (state.eraserByGesture) {
        const toolToRestore = state.prevTool || 'pen';
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        const restoreBtn = document.querySelector(`[data-tool="${toolToRestore}"]`);
        if (restoreBtn) restoreBtn.classList.add('active');
        state.currentTool = toolToRestore;
        state.eraserByGesture = false;
        showToast(`✏️ Back to ${toolToRestore}`, 'info', 900);
      }
      gestureLabel.classList.add('active');
      cursorDot.classList.add('drawing');
      $('info-draw').textContent = 'ON';
      drawPoint(cx, cy);
      state.isDrawing = true;
      openHandTimer = 0;
    }
  } else {
    if (state.isDrawing) endStroke();
    state.isDrawing = false;
    gestureLabel.classList.remove('active');
    $('info-draw').textContent = 'OFF';

    if (gesture === 'fist') {
      // If Move tool is selected, fist GRABS the selection instead of erasing
      if (state.currentTool === 'move' && moveState.phase === 'selected') {
        const palmLMs = [0, 5, 9, 13, 17];
        let gx = 0, gy = 0;
        palmLMs.forEach(i => {
          gx += state.mirrorMode ? (1 - landmarks[i].x) * canvasW : landmarks[i].x * canvasW;
          gy += landmarks[i].y * canvasH;
        });
        gx /= palmLMs.length; gy /= palmLMs.length;
        moveState.dragOfsX = gx - moveState.selX;
        moveState.dragOfsY = gy - moveState.selY;
        if (grabSelection()) {
          moveState.phase = 'moving';
          placeSelection(gx, gy);
          showToast('✊ Grabbed! Move fist to drag', 'info', 1500);
        }
        return;
      }
      if (state.currentTool === 'move' && moveState.phase === 'moving') {
        const palmLMs = [0, 5, 9, 13, 17];
        let gx = 0, gy = 0;
        palmLMs.forEach(i => {
          gx += state.mirrorMode ? (1 - landmarks[i].x) * canvasW : landmarks[i].x * canvasW;
          gy += landmarks[i].y * canvasH;
        });
        gx /= palmLMs.length; gy /= palmLMs.length;
        placeSelection(gx, gy);
        cursorDot.style.left = gx + 'px'; cursorDot.style.top = gy + 'px';
        cursorDot.style.display = 'block';
        return;
      }
      // ── Actively erase every frame at the palm center ──
      // Use palm center = average of landmarks 0, 5, 9, 13, 17
      const palmLMs = [0, 5, 9, 13, 17];
      let px = 0, py = 0;
      palmLMs.forEach(i => {
        px += state.mirrorMode ? (1 - landmarks[i].x) * canvasW : landmarks[i].x * canvasW;
        py += landmarks[i].y * canvasH;
      });
      px /= palmLMs.length;
      py /= palmLMs.length;

      // Erase circle at palm
      eraseAtPoint(px, py);

      // Show ring on overlay
      drawEraserRing(overlayCtx, px, py);

      // Move cursor dot to palm
      cursorDot.style.left = px + 'px';
      cursorDot.style.top  = py + 'px';
      cursorDot.style.width  = (FIST_ERASER_RADIUS * 2) + 'px';
      cursorDot.style.height = (FIST_ERASER_RADIUS * 2) + 'px';
      cursorDot.style.background = 'rgba(239,68,68,0.12)';
      cursorDot.style.border = '2px dashed rgba(239,68,68,0.7)';
      cursorDot.style.boxShadow = '0 0 14px rgba(239,68,68,0.5)';
      cursorDot.style.borderRadius = '50%';
      cursorDot.style.display = 'block';

      // Remember prev tool once
      if (!state.eraserByGesture) {
        state.prevTool = (state.currentTool !== 'eraser') ? state.currentTool : (state.prevTool || 'pen');
        state.eraserByGesture = true;
        // Highlight eraser btn in UI
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        document.getElementById('tool-eraser').classList.add('active');
        showToast('✊ Eraser active — move fist to erase!', 'info', 1800);
      }
      openHandTimer = 0;
      return; // skip the default cursor reset below
    } else if (gesture === 'open') {
      openHandTimer++;
      if (openHandTimer > 40) { // hold for ~1.5 seconds
        clearCanvas();
        showToast('🖐️ Open hand — canvas cleared!', 'info');
        openHandTimer = 0;
      }
    } else {
      // Reset cursor dot to small dot style when not fist
      cursorDot.style.width  = '18px';
      cursorDot.style.height = '18px';
      cursorDot.style.background = 'radial-gradient(circle, rgba(255,255,255,0.9), rgba(99,102,241,0.4))';
      cursorDot.style.border = 'none';
      cursorDot.style.boxShadow = '0 0 12px rgba(99,102,241,0.8), 0 0 4px white';
      // Restore pen UI if coming from fist eraser
      if (state.eraserByGesture) {
        state.eraserByGesture = false;
        const toolToRestore = state.prevTool || 'pen';
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        const restoreBtn = document.querySelector(`[data-tool="${toolToRestore}"]`);
        if (restoreBtn) restoreBtn.classList.add('active');
      }
      openHandTimer = 0;
    }

    if (gesture === 'pinch' && gesture !== lastGesture) {
      // Cycle color
      state.colorIndex = (state.colorIndex + 1) % state.gestureColors.length;
      state.currentColor = state.gestureColors[state.colorIndex];
      state.isRainbow = false;
      document.querySelectorAll('.color-swatch').forEach(x => x.classList.remove('active'));
      showToast(`Color: ${state.currentColor}`, 'success', 1000);
    }

    if (gesture === 'peace' && gesture !== lastGesture) {
      // If Move tool is dragging, peace sign drops the selection
      if (state.currentTool === 'move' && moveState.phase === 'moving') {
        moveState.selX = moveState.moveX; moveState.selY = moveState.moveY;
        moveState.bgData = null;
        moveState.phase = 'selected';
        saveToUndo();
        showToast('📌 Dropped!', 'success', 1200);
      } else {
        showToast('✌️ Drawing paused', 'info', 1000);
      }
    }
  }
  lastGesture = gesture;
}

// ─── Draw Hand Skeleton ───────────────────────────────────────────────────────
const HAND_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],         // Thumb
  [0,5],[5,6],[6,7],[7,8],         // Index
  [9,10],[10,11],[11,12],          // Mid
  [13,14],[14,15],[15,16],         // Ring
  [0,17],[17,18],[18,19],[19,20],  // Pinky
  [5,9],[9,13],[13,17],            // Palm
];

function drawSkeleton(ctx, landmarks, w, h, mirror) {
  if (!state.showSkeleton) return;
  ctx.clearRect(0, 0, w, h);

  // Connections
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(99,102,241,0.6)';
  ctx.shadowBlur = 6; ctx.shadowColor = '#6366f1';
  for (const [a, b] of HAND_CONNECTIONS) {
    const ax = mirror ? (1-landmarks[a].x)*w : landmarks[a].x*w;
    const ay = landmarks[a].y * h;
    const bx = mirror ? (1-landmarks[b].x)*w : landmarks[b].x*w;
    const by = landmarks[b].y * h;
    ctx.beginPath(); ctx.moveTo(ax,ay); ctx.lineTo(bx,by); ctx.stroke();
  }

  // Landmark dots
  landmarks.forEach((lm, i) => {
    const x = mirror ? (1-lm.x)*w : lm.x*w;
    const y = lm.y * h;
    ctx.beginPath();
    ctx.arc(x, y, i === 8 ? 8 : 4, 0, Math.PI*2);
    ctx.fillStyle = i === 8
      ? `rgba(6,182,212,0.9)`
      : i === 4
        ? `rgba(244,63,94,0.8)`
        : `rgba(167,139,250,0.7)`;
    ctx.shadowColor = i === 8 ? '#06b6d4' : '#a78bfa';
    ctx.shadowBlur = i === 8 ? 14 : 6;
    ctx.fill();
  });
  ctx.shadowBlur = 0;
}

function drawPreviewSkeleton(landmarks) {
  const w = handPreview.width;
  const h = handPreview.height;
  previewCtx.clearRect(0, 0, w, h);
  previewCtx.fillStyle = 'rgba(0,0,0,0.4)';
  previewCtx.fillRect(0, 0, w, h);

  // Re-map to preview canvas
  for (const [a, b] of HAND_CONNECTIONS) {
    const ax = landmarks[a].x * w;
    const ay = landmarks[a].y * h;
    const bx = landmarks[b].x * w;
    const by = landmarks[b].y * h;
    previewCtx.beginPath();
    previewCtx.moveTo(ax, ay);
    previewCtx.lineTo(bx, by);
    previewCtx.strokeStyle = 'rgba(99,102,241,0.5)';
    previewCtx.lineWidth = 1.5;
    previewCtx.stroke();
  }
  landmarks.forEach((lm, i) => {
    previewCtx.beginPath();
    previewCtx.arc(lm.x*w, lm.y*h, i===8?6:3, 0, Math.PI*2);
    previewCtx.fillStyle = i===8 ? '#06b6d4' : '#a78bfa';
    previewCtx.fill();
  });
}

// ─── FPS Counter ─────────────────────────────────────────────────────────────
let frameCount = 0;
let fpsTimer = Date.now();
function updateFPS() {
  frameCount++;
  const now = Date.now();
  if (now - fpsTimer >= 1000) {
    state.fps = frameCount;
    frameCount = 0;
    fpsTimer = now;
    $('stat-fps').textContent = state.fps;
  }
}

// ─── MediaPipe Setup ──────────────────────────────────────────────────────────
let hands;
let camera;

async function setupMediaPipe() {
  // Fake progress
  let progress = 0;
  const progressTimer = setInterval(() => {
    progress = Math.min(progress + Math.random()*15, 85);
    loaderFill.style.width = progress + '%';
  }, 200);

  try {
    hands = new Hands({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
    });

    hands.setOptions({
      maxNumHands: 1,
      modelComplexity: 1,
      minDetectionConfidence: 0.72,
      minTrackingConfidence: 0.65,
    });

    hands.onResults(onHandResults);

    camera = new Camera(webcam, {
      onFrame: async () => {
        await hands.send({ image: webcam });
        updateFPS();
      },
      width: 1280, height: 720,
    });

    await camera.start();

    // Done loading
    clearInterval(progressTimer);
    loaderFill.style.width = '100%';
    setTimeout(() => {
      splashScreen.classList.add('hide');
      setTimeout(() => splashScreen.remove(), 700);
      statusDot.classList.add('active');
      statusText.textContent = 'Camera Active';
      showToast('👋 6Gest ready! Raise your index finger to draw!', 'success', 3000);
    }, 400);

    state.isRunning = true;
    resizeCanvases();

  } catch(err) {
    clearInterval(progressTimer);
    loaderFill.style.width = '100%';
    loaderFill.style.background = 'linear-gradient(to right, #ef4444, #f97316)';
    statusText.textContent = 'Camera Error';
    document.querySelector('.splash-subtitle').textContent = '❌ Camera access denied or not found.';
    document.querySelector('.splash-tip').textContent = 'Please allow camera access and refresh.';
    console.error('Camera/MediaPipe error:', err);
    showToast('Camera access needed for gestures!', 'error', 5000);

    // Hide splash after 3 sec even on error so user can use UI manually
    setTimeout(() => {
      splashScreen.classList.add('hide');
      setTimeout(() => splashScreen.remove(), 700);
    }, 3000);
  }
}

// ─── Hand Results Callback ────────────────────────────────────────────────────
function onHandResults(results) {
  const w = overlayCanvas.width;
  const h = overlayCanvas.height;
  overlayCtx.clearRect(0, 0, w, h);

  state.handsDetected = results.multiHandLandmarks ? results.multiHandLandmarks.length : 0;
  $('info-hands').textContent = state.handsDetected;

  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    const landmarks = results.multiHandLandmarks[0];
    const confidence = results.multiHandedness?.[0]?.score ?? 0;
    state.confidence = Math.round(confidence * 100);
    $('stat-confidence').textContent = state.confidence + '%';

    // Draw skeleton on overlay
    drawSkeleton(overlayCtx, landmarks, w, h, state.mirrorMode);
    // Draw move-tool selection overlay (marching ants)
    drawMoveOverlay(overlayCtx);

    // Draw preview
    drawPreviewSkeleton(landmarks);

    // Detect gesture
    const gesture = detectGesture(landmarks);
    state.currentGesture = gesture;

    // Apply gesture
    applyGesture(gesture, landmarks, w, h);

  } else {
    // No hand — stop drawing
    if (state.isDrawing) endStroke();
    state.isDrawing = false;
    $('info-draw').textContent = 'OFF';
    $('info-gesture').textContent = '—';
    $('info-hands').textContent = '0';
    $('stat-confidence').textContent = '0%';
    gestureIcon.textContent = '🖐️';
    gestureName.textContent = 'No Hand Detected';
    gestureLabel.classList.remove('active');
    cursorDot.style.display = 'none';
    openHandTimer = 0;
    lastGesture = null;
    state.prevPoints = [];
    drawMoveOverlay(overlayCtx); // keep selection visible even without hand

    // Clear preview
    previewCtx.clearRect(0, 0, handPreview.width, handPreview.height);
    previewCtx.fillStyle = 'rgba(0,0,0,0.4)';
    previewCtx.fillRect(0, 0, handPreview.width, handPreview.height);
    previewCtx.fillStyle = 'rgba(148,163,184,0.3)';
    previewCtx.font = '13px Outfit';
    previewCtx.textAlign = 'center';
    previewCtx.fillText('No hand detected', handPreview.width/2, handPreview.height/2);
  }
}

// ─── Keyboard Shortcuts ───────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); undo(); }
  if (e.key === 'y' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); redo(); }
  if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveCanvas(); }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (document.activeElement.tagName !== 'INPUT') clearCanvas();
  }
  if (e.key === 'e') { document.getElementById('tool-eraser').click(); }
  if (e.key === 'p') { document.getElementById('tool-pen').click(); }
  if (e.key === 'b') { document.getElementById('tool-brush').click(); }
  if (e.key === 'm') { document.getElementById('tool-move').click(); }
  if (e.key === 'h') { document.getElementById('tool-highlighter').click(); }
  if (e.key === ']') { state.brushSize = Math.min(state.brushSize+2, 50); $('brush-size-slider').value = state.brushSize; $('brush-size-label').textContent = state.brushSize+'px'; }
  if (e.key === '[') { state.brushSize = Math.max(state.brushSize-2, 1); $('brush-size-slider').value = state.brushSize; $('brush-size-label').textContent = state.brushSize+'px'; }
});

// ─── Mouse fallback (for desktop draw without gestures) ───────────────────────
let mouseDrawing = false;
drawCanvas.addEventListener('mousedown', e => {
  if (!state.isRunning) return; // only if cam not running, allow mouse
  mouseDrawing = true;
  const r = drawCanvas.getBoundingClientRect();
  drawPoint(e.clientX - r.left, e.clientY - r.top);
});
drawCanvas.addEventListener('mousemove', e => {
  if (!mouseDrawing) return;
  const r = drawCanvas.getBoundingClientRect();
  drawPoint(e.clientX - r.left, e.clientY - r.top);
});
drawCanvas.addEventListener('mouseup', () => { mouseDrawing = false; endStroke(); });
drawCanvas.addEventListener('mouseleave', () => { mouseDrawing = false; endStroke(); });

// Touch support
drawCanvas.addEventListener('touchstart', e => {
  e.preventDefault();
  const t = e.touches[0];
  const r = drawCanvas.getBoundingClientRect();
  drawPoint(t.clientX - r.left, t.clientY - r.top);
}, { passive: false });
drawCanvas.addEventListener('touchmove', e => {
  e.preventDefault();
  const t = e.touches[0];
  const r = drawCanvas.getBoundingClientRect();
  drawPoint(t.clientX - r.left, t.clientY - r.top);
}, { passive: false });
drawCanvas.addEventListener('touchend', () => endStroke());

// ─── Boot ─────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  // Init preview canvas
  previewCtx.fillStyle = 'rgba(0,0,0,0.4)';
  previewCtx.fillRect(0, 0, handPreview.width, handPreview.height);
  previewCtx.fillStyle = 'rgba(148,163,184,0.3)';
  previewCtx.font = '13px Outfit';
  previewCtx.textAlign = 'center';
  previewCtx.fillText('Waiting for hand...', handPreview.width/2, handPreview.height/2);

  setupMediaPipe();
});
