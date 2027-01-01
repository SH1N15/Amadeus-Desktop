'use strict';
// Desktop Pet window geometry, system tray, global shortcuts & cursor polling.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const PET_BASE_WIDTH = 260;
const PET_BASE_HEIGHT = 360;
const PET_DEFAULT_SCALE = 1.31;
const PET_SCALE_MIN = 0.35;
const PET_SCALE_MAX = 5.0;
const GAZE_RADIUS = 520;

const DEFAULT_SHORTCUTS = Object.freeze({
  shortcut_pet_mode: 'Alt+Shift+P',
  shortcut_toggle_visible: 'Alt+Shift+H',
  shortcut_pet_input: 'Alt+Shift+S',
  shortcut_pet_vision: 'Alt+Shift+A',
  shortcut_voice_input: 'Alt+Shift+V',
  shortcut_attach_image: 'Ctrl+Shift+P',
  shortcut_toggle_search: 'Ctrl+Shift+S',
});
const SHORTCUT_KEYS = Object.freeze(Object.keys(DEFAULT_SHORTCUTS));
const GLOBAL_SHORTCUT_KEYS = Object.freeze(['shortcut_pet_mode', 'shortcut_toggle_visible', 'shortcut_pet_input', 'shortcut_pet_vision', 'shortcut_voice_input']);

const MODIFIER_MAP = Object.freeze({
  ctrl: 'Ctrl',
  control: 'Ctrl',
  cmdorctrl: 'Ctrl',
  commandorcontrol: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  super: 'Super',
  meta: 'Super',
  win: 'Super',
  cmd: 'Super',
  command: 'Super',
});
const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Super'];
const NAMED_KEY_MAP = Object.freeze({
  space: 'Space',
  spacebar: 'Space',
  tab: 'Tab',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  insert: 'Insert',
  delete: 'Delete',
  backspace: 'Backspace',
  enter: 'Enter',
  return: 'Enter',
});
const PUNCT_KEYS = new Set(['-', '=', '[', ']', ';', '\'', ',', '.', '/', '`', '\\']);

function normalizeShortcut(raw, { isGlobal = true } = {}) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parts = trimmed.split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;

  const mods = new Set();
  let mainKey = '';
  for (const part of parts) {
    const low = part.toLowerCase();
    if (Object.hasOwn(MODIFIER_MAP, low)) {
      mods.add(MODIFIER_MAP[low]);
      continue;
    }
    if (mainKey) return null; // more than one non-modifier key
    if (/^[a-z]$/i.test(part)) mainKey = part.toUpperCase();
    else if (/^[0-9]$/.test(part)) mainKey = part;
    else if (/^f([1-9]|1[0-2])$/i.test(part)) mainKey = part.toUpperCase();
    else if (Object.hasOwn(NAMED_KEY_MAP, low)) mainKey = NAMED_KEY_MAP[low];
    else if (PUNCT_KEYS.has(part)) mainKey = part;
    else return null;
  }

  if (!mainKey) return null;
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey);
  const hasPrimaryMod = mods.has('Ctrl') || mods.has('Alt') || mods.has('Super');
  // Never allow bare typing keys or Shift+letter that would steal text input
  if (!hasPrimaryMod && !isFunctionKey) return null;
  if (isGlobal && !hasPrimaryMod && !isFunctionKey) return null;

  const orderedMods = MODIFIER_ORDER.filter((m) => mods.has(m));
  return [...orderedMods, mainKey].join('+');
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function clampScale(scale) {
  const n = Number(scale);
  if (!Number.isFinite(n)) return 1.0;
  return Math.round(clamp(n, PET_SCALE_MIN, PET_SCALE_MAX) * 100) / 100;
}

const PET_EXTRA_ZOOM_MAX = 1.42;

function getPetDragLimits(workArea, width, height) {
  const wa = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const w = Math.max(88, Number(width) || PET_BASE_WIDTH);
  const h = Math.max(120, Number(height) || PET_BASE_HEIGHT);
  // Allow natural peeking partway below taskbar or near side edges while keeping head + pearls reachable
  const minX = wa.x - Math.round(w * 0.32);
  const maxX = Math.max(minX, wa.x + wa.width - Math.round(w * 0.68));
  const minY = wa.y;
  const minVisibleH = Math.min(h, Math.max(180, Math.round(h * 0.42)));
  const maxY = Math.max(minY, wa.y + wa.height - minVisibleH);
  return { minX, maxX, minY, maxY };
}

function computePetBounds({ workArea, savedX = -1, savedY = -1, scale = 1.0 }) {
  const wa = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const s = clampScale(scale);
  const maxWinH = Math.max(200, wa.height || 1080);
  const maxWinW = Math.max(160, wa.width || 1920);
  const winScaleCap = Math.min(maxWinH / PET_BASE_HEIGHT, maxWinW / PET_BASE_WIDTH);
  const winScale = clamp(Math.min(s, winScaleCap), PET_SCALE_MIN, PET_SCALE_MAX);
  const height = Math.min(maxWinH, Math.round(PET_BASE_HEIGHT * winScale));
  const extraZoom = s > winScaleCap ? clamp(s / winScaleCap, 1.0, PET_EXTRA_ZOOM_MAX) : 1.0;
  const maxEffectiveScale = Math.min(PET_SCALE_MAX, winScaleCap * PET_EXTRA_ZOOM_MAX);
  const effectiveScale = Math.round(clamp(s, PET_SCALE_MIN, maxEffectiveScale) * 100) / 100;
  const width = Math.min(maxWinW, Math.round(PET_BASE_WIDTH * Math.min(effectiveScale, winScaleCap * extraZoom)));

  let x, y;
  if (!Number.isFinite(savedX) || !Number.isFinite(savedY) || savedX < wa.x - width || savedY < wa.y - height || (savedX === -1 && savedY === -1)) {
    x = Math.max(wa.x, wa.x + wa.width - width - 12);
    y = Math.max(wa.y, wa.y + wa.height - height);
  } else {
    const { minX, maxX, minY, maxY } = getPetDragLimits(wa, width, height);
    x = Math.round(clamp(savedX, minX, maxX));
    y = Math.round(clamp(savedY, minY, maxY));
  }

  return { x, y, width, height, scale: effectiveScale, extraZoom: Math.round(extraZoom * 1000) / 1000 };
}

function computeZoomedBounds(currentBounds, nextScale, workArea) {
  const wa = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const preview = computePetBounds({ workArea: wa, savedX: 0, savedY: 0, scale: nextScale });
  const anchorCenterX = currentBounds.x + currentBounds.width * 0.5;
  const anchorBottomY = currentBounds.y + currentBounds.height;
  const savedX = Math.round(anchorCenterX - preview.width * 0.5);
  const savedY = Math.round(anchorBottomY - preview.height);
  return computePetBounds({ workArea: wa, savedX, savedY, scale: nextScale });
}

function computeVisibleToolbarOffsets(winBounds, workArea) {
  const b = winBounds || { x: 0, y: 0, width: PET_BASE_WIDTH, height: PET_BASE_HEIGHT };
  const wa = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const w = Math.max(88, Number(b.width) || PET_BASE_WIDTH);
  const h = Math.max(120, Number(b.height) || PET_BASE_HEIGHT);
  // Keep all 4 pearls strictly inside the visible screen workArea (10px above taskbar, 8px inside right edge)
  const visBottom = Math.min(h, Math.max(134, (wa.y + wa.height) - b.y));
  const visRight = Math.min(w, Math.max(40, (wa.x + wa.width) - b.x));
  const maxBottom = Math.max(10, h - 134);
  const maxRight = Math.max(8, w - 36);
  const bottom = Math.round(clamp(h - visBottom + 10, 10, maxBottom));
  const right = Math.round(clamp(w - visRight + 8, 8, maxRight));
  const hitRect = {
    left: Math.max(0, w - right - 44),
    top: Math.max(0, h - bottom - 142),
    right: Math.min(w, w - right + 8),
    bottom: Math.min(h, h - bottom + 10),
  };
  return { right, bottom, hitRect };
}

function getToolbarHitRect(winW, winH) {
  const w = Math.max(120, Number(winW) || PET_BASE_WIDTH);
  const h = Math.max(120, Number(winH) || PET_BASE_HEIGHT);
  return {
    left: Math.max(0, w - 56),
    top: Math.max(0, h - 152),
    right: w,
    bottom: h,
  };
}

function computeInputPillBounds(petBounds, workArea, pillW = 288, pillH = 48) {
  const wa = workArea || { x: 0, y: 0, width: 1920, height: 1080 };
  const pb = petBounds || { x: wa.x + wa.width - PET_BASE_WIDTH - 12, y: wa.y + wa.height - PET_BASE_HEIGHT, width: PET_BASE_WIDTH, height: PET_BASE_HEIGHT };
  // Strictly center horizontally on the character axis (never drift far to the left)
  let x = Math.round(pb.x + pb.width * 0.5 - pillW * 0.5);
  let y = Math.round(pb.y + pb.height + 4);
  if (y + pillH > wa.y + wa.height - 6) {
    y = Math.round(wa.y + wa.height - pillH - 8);
  }
  const minX = wa.x + 8;
  const maxX = Math.max(minX, wa.x + wa.width - pillW - 8);
  const minY = wa.y + 8;
  const maxY = Math.max(minY, wa.y + wa.height - pillH - 8);
  x = Math.round(clamp(x, minX, maxX));
  y = Math.round(clamp(y, minY, maxY));
  return { x, y, width: pillW, height: pillH, side: 'bottom' };
}

function computeGlobalGaze(cursorPt, winBounds) {
  if (!cursorPt || !winBounds || winBounds.width <= 0 || winBounds.height <= 0) {
    return { x: 0, y: 0 };
  }
  const faceX = winBounds.x + winBounds.width * 0.5;
  const faceY = winBounds.y + winBounds.height * 0.42;
  return {
    x: clamp((cursorPt.x - faceX) / GAZE_RADIUS, -1, 1),
    y: clamp((faceY - cursorPt.y) / GAZE_RADIUS, -1, 1),
  };
}

function isCursorInShellZone(pt, displayBounds, workArea, shellYieldActive = false) {
  if (!pt || !displayBounds) return false;
  const bottom = displayBounds.y + displayBounds.height;
  const taskbarTop = workArea
    ? Math.min(workArea.y + workArea.height, bottom - 52)
    : (bottom - 52);
  // Cursor on bottom taskbar / auto-hide trigger strip: always yield topmost to taskbar & tray
  if (pt.y >= taskbarTop - 4) return true;
  // Once yielded via taskbar, keep yielding while interacting with popped-up tray / Start / quick settings
  if (shellYieldActive && pt.y >= bottom - 420) return true;
  return false;
}

// Pure Node PNG generator for the 32x32 Amadeus tray icon (crimson circle + warm white "A").
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-6) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function buildTrayIconPng(size = 32) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const c = (size - 1) * 0.5;
  const radius = size * 0.44;
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const d = Math.hypot(x - c, y - c);
      if (d > radius + 0.8) {
        raw[idx] = 0; raw[idx + 1] = 0; raw[idx + 2] = 0; raw[idx + 3] = 0;
        continue;
      }
      const edgeA = clamp((radius + 0.8 - d) / 1.2, 0, 1);
      // Warm crimson disc (#b55359) with soft inner ring
      let r = 181, g = 83, b = 89;
      if (d > radius - 1.6) { r = 148; g = 60; b = 66; }

      // Minimalist "A" glyph in warm ivory (#f6efe8)
      const nx = (x - c) / (size * 0.5);
      const ny = (y - c) / (size * 0.5);
      const dl = distToSeg(nx, ny, 0, -0.44, -0.34, 0.40);
      const dr = distToSeg(nx, ny, 0, -0.44, 0.34, 0.40);
      const db = distToSeg(nx, ny, -0.20, 0.12, 0.20, 0.12);
      const da = Math.min(dl, dr, db);
      const glyphA = clamp((0.105 - da) / 0.045, 0, 1);

      r = Math.round(r + (246 - r) * glyphA);
      g = Math.round(g + (239 - g) * glyphA);
      b = Math.round(b + (232 - b) * glyphA);
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = Math.round(255 * edgeA);
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function isPointInRect(lx, ly, rect) {
  if (!rect || !Number.isFinite(lx) || !Number.isFinite(ly)) return false;
  return lx >= rect.left && lx <= rect.right && ly >= rect.top && ly <= rect.bottom;
}

function createPetManager({
  getWin,
  getMode,
  switchMode,
  resetPetBounds,
  zoomPet,
  setAutoStartPet,
  pregenerateVoices,
  toggleInputPill,
  hideInputPill,
  isInputPillOpen,
  config,
  send,
  quitApp,
  testing = false,
}) {
  const { Tray, Menu, nativeImage, globalShortcut, screen } = require('electron');
  let tray = null;
  let gazeTimer = null;
  let lastCursor = { x: -99999, y: -99999 };
  let readyFallbackTimer = null;
  let silentPending = false;
  let charRect = { left: 42, top: 96, right: 218, bottom: 360 };
  let ignoreMouse = true;
  let inHoverZone = false;
  let inToolbar = false;
  let lastTbRight = -1;
  let lastTbBottom = -1;
  let lastTopGuardAt = 0;
  let shellYieldActive = false;

  function isShellYielding() {
    try {
      const pt = screen.getCursorScreenPoint();
      const disp = screen.getDisplayNearestPoint(pt) || screen.getPrimaryDisplay();
      shellYieldActive = isCursorInShellZone(pt, disp?.bounds, disp?.workArea, shellYieldActive);
    } catch (_) {}
    return shellYieldActive;
  }

  function applyAlwaysOnTop(w, flag) {
    const target = w || getWin();
    if (!target || target.isDestroyed()) return;
    const on = Boolean(flag);
    try {
      if (on) target.setAlwaysOnTop(true, 'screen-saver', 0);
      else target.setAlwaysOnTop(false);
    } catch (_) {
      try { target.setAlwaysOnTop(on); } catch (_) {}
    }
  }

  function syncToolbarPosition(w) {
    if (!w || w.isDestroyed() || getMode() !== 'pet') return null;
    const b = w.getBounds();
    const disp = screen.getDisplayMatching(b) || screen.getPrimaryDisplay();
    const tb = computeVisibleToolbarOffsets(b, disp.workArea);
    if (tb.right !== lastTbRight || tb.bottom !== lastTbBottom) {
      lastTbRight = tb.right;
      lastTbBottom = tb.bottom;
      send('pet:command', { action: 'toolbar-pos', right: tb.right, bottom: tb.bottom });
    }
    return { b, tb };
  }

  function applyIgnoreMouse(ignore) {
    const w = getWin();
    const next = Boolean(ignore);
    if (!w || w.isDestroyed() || getMode() !== 'pet') return;
    if (ignoreMouse === next) return;
    ignoreMouse = next;
    try {
      w.setIgnoreMouseEvents(next, next ? { forward: true } : undefined);
    } catch (_) {}
    if (config.load().ui.pet_always_on_top && !isInputPillOpen?.() && !isShellYielding()) {
      applyAlwaysOnTop(w, true);
      lastTopGuardAt = Date.now();
    }
  }

  function setBodyRect(rect) {
    if (!rect) return;
    const left = Number(rect.left);
    const top = Number(rect.top);
    const right = Number(rect.right);
    const bottom = Number(rect.bottom);
    if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return;
    const headTopY = Number.isFinite(Number(rect.headTopY)) ? Number(rect.headTopY) : Math.max(0, top - 110);
    charRect = {
      left: Math.max(0, left - 12),
      top: Math.max(0, Math.min(top, headTopY) - 8),
      right: right + 12,
      bottom: bottom + 2,
    };
  }

  function applyRendererIgnore(ignore) {
    const next = Boolean(ignore);
    // Only protect the right-side toolbar/drag-handle from pass-through; empty pixels around Kurisu MUST pass through!
    if (next && inToolbar) return;
    applyIgnoreMouse(next);
  }

  function outfitItems() {
    const outfits = config.live2d?.outfits || {};
    const cur = config.load().ui.outfit || 'normal';
    const entries = Object.entries(outfits);
    if (!entries.length) return [{ label: '默认服装', enabled: false }];
    return entries.map(([id, meta]) => ({
      label: String(meta?.label || meta?.short || id),
      type: 'radio',
      checked: cur === id,
      click: () => {
        const win = getWin();
        if (win && !win.isDestroyed()) {
          if (!win.isVisible()) win.show();
          send('pet:command', { action: 'outfit', outfit: id });
        }
      },
    }));
  }

  function buildContextMenuTemplate() {
    const mode = getMode();
    const ui = config.load().ui;
    const win = getWin();
    const visible = Boolean(win && !win.isDestroyed() && win.isVisible());
    const scMode = typeof ui.shortcut_pet_mode === 'string' ? ui.shortcut_pet_mode : DEFAULT_SHORTCUTS.shortcut_pet_mode;
    const scToggle = typeof ui.shortcut_toggle_visible === 'string' ? ui.shortcut_toggle_visible : DEFAULT_SHORTCUTS.shortcut_toggle_visible;
    const scInput = typeof ui.shortcut_pet_input === 'string' ? ui.shortcut_pet_input : DEFAULT_SHORTCUTS.shortcut_pet_input;
    const scVision = typeof ui.shortcut_pet_vision === 'string' ? ui.shortcut_pet_vision : DEFAULT_SHORTCUTS.shortcut_pet_vision;
    const scVoice = typeof ui.shortcut_voice_input === 'string' ? ui.shortcut_voice_input : DEFAULT_SHORTCUTS.shortcut_voice_input;
    const fmtSc = (sc) => (sc ? ` (${sc})` : '');

    return [
      {
        label: mode === 'pet' ? `切回剧场模式${fmtSc(scMode)}` : `进入桌面模式${fmtSc(scMode)}`,
        click: () => switchMode(mode === 'pet' ? 'theater' : 'pet'),
      },
      {
        label: visible ? `隐藏助手${fmtSc(scToggle)}` : `显示助手${fmtSc(scToggle)}`,
        click: () => toggleVisible(),
      },
      { type: 'separator' },
      {
        label: `呼出对话输入${fmtSc(scInput)}`,
        click: () => triggerQuickInput(),
      },
      {
        label: `语音输入${fmtSc(scVoice)}`,
        click: () => triggerVoiceInput(),
      },
      {
        label: `看看我的屏幕${fmtSc(scVision)}`,
        click: () => triggerVision(),
      },
      {
        label: '换装',
        submenu: outfitItems(),
      },
      ...(mode === 'pet' ? [
        { type: 'separator' },
        {
          label: '置顶显示',
          type: 'checkbox',
          checked: Boolean(ui.pet_always_on_top),
          click: async (item) => {
            await config.save({ ui: { pet_always_on_top: Boolean(item.checked) } });
            const w = getWin();
            if (w && !w.isDestroyed()) applyAlwaysOnTop(w, Boolean(item.checked));
            refreshTray();
          },
        },
        {
          label: '全局眼神跟随',
          type: 'checkbox',
          checked: Boolean(ui.pet_gaze_global),
          click: async (item) => {
            await config.save({ ui: { pet_gaze_global: Boolean(item.checked) } });
            syncGazePolling();
            refreshTray();
          },
        },
        {
          label: '省电模式（待机降帧）',
          type: 'checkbox',
          checked: Boolean(ui.pet_power_save),
          click: async (item) => {
            const on = Boolean(item.checked);
            await config.save({ ui: { pet_power_save: on } });
            send('pet:command', { action: 'power-save', enabled: on });
            refreshTray();
          },
        },
        ...(typeof setAutoStartPet === 'function' ? [{
          label: '开机自动启动（桌面模式）',
          type: 'checkbox',
          checked: Boolean(ui.pet_autostart),
          click: async (item) => {
            await setAutoStartPet(Boolean(item.checked));
            refreshTray();
          },
        }, {
          label: '开机静默启动（仅驻留托盘）',
          type: 'checkbox',
          checked: Boolean(ui.pet_autostart_silent),
          click: async (item) => {
            await config.save({ ui: { pet_autostart_silent: Boolean(item.checked) } });
            refreshTray();
          },
        }] : []),
        {
          label: '调整大小',
          submenu: [
            { label: '放大 (+10%)', click: () => zoomPet?.('in') },
            { label: '缩小 (-10%)', click: () => zoomPet?.('out') },
            { type: 'separator' },
            { label: '恢复默认尺寸', click: () => zoomPet?.('reset') },
          ],
        },
        {
          label: '切换双臂姿势',
          click: () => send('pet:command', { action: 'toggle-arms' }),
        },
        {
          label: '重置桌面位置',
          click: async () => {
            if (typeof resetPetBounds === 'function') {
              await resetPetBounds();
              return;
            }
            const wa = screen.getPrimaryDisplay().workArea;
            const b = computePetBounds({ workArea: wa, savedX: -1, savedY: -1, scale: PET_DEFAULT_SCALE });
            const w = getWin();
            if (w && !w.isDestroyed()) w.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
            await config.save({ ui: { pet_x: b.x, pet_y: b.y, pet_scale: b.scale } });
          },
        },
        ...(typeof pregenerateVoices === 'function' ? [{
          label: '预生成触摸语音包',
          click: () => pregenerateVoices(),
        }] : []),
      ] : []),
      { type: 'separator' },
      {
        label: '打开设置',
        click: () => {
          if (getMode() === 'pet') switchMode('theater', { openSettings: 'pet' });
          else {
            const w = getWin();
            if (w && !w.isDestroyed()) { w.show(); w.focus(); }
            send('pet:command', { action: 'open-settings', page: 'pet' });
          }
        },
      },
      {
        label: '退出 Amadeus',
        click: () => quitApp(),
      },
    ];
  }

  function refreshTray() {
    if (!tray || tray.isDestroyed()) return;
    tray.setContextMenu(Menu.buildFromTemplate(buildContextMenuTemplate()));
  }

  function popupContextMenu() {
    const win = getWin();
    if (!win || win.isDestroyed()) return;
    Menu.buildFromTemplate(buildContextMenuTemplate()).popup({ window: win });
  }

  function showWindow({ focus = false } = {}) {
    const w = getWin();
    if (!w || w.isDestroyed()) return false;
    silentPending = false;
    clearTimeout(readyFallbackTimer);
    if (getMode() === 'pet') {
      if (!w.isVisible()) {
        if (!focus && typeof w.showInactive === 'function') w.showInactive();
        else w.show();
      }
      if (focus) w.focus();
      if (config.load().ui.pet_always_on_top) applyAlwaysOnTop(w, true);
      syncGazePolling();
      syncToolbarPosition(w);
    } else {
      if (!w.isVisible()) w.show();
      if (w.isMinimized()) w.restore();
      w.focus();
    }
    refreshTray();
    return true;
  }

  function hideWindow() {
    const w = getWin();
    if (!w || w.isDestroyed()) return false;
    silentPending = false;
    hideInputPill?.();
    stopGazePolling();
    if (w.isVisible()) w.hide();
    refreshTray();
    return true;
  }

  function toggleVisible() {
    const w = getWin();
    if (!w || w.isDestroyed()) return false;
    if (w.isVisible()) return hideWindow();
    return showWindow({ focus: getMode() !== 'pet' });
  }

  function triggerQuickInput() {
    const w = getWin();
    if (!w || w.isDestroyed()) return;
    if (!w.isVisible()) showWindow({ focus: false });
    if (getMode() === 'pet') {
      if (typeof toggleInputPill === 'function') {
        toggleInputPill(true);
        return;
      }
      try { w.setIgnoreMouseEvents(false); } catch (_) {}
      w.focus();
      send('pet:command', { action: 'toggle-input', open: true });
    } else {
      if (w.isMinimized()) w.restore();
      w.focus();
      send('pet:command', { action: 'focus-input' });
    }
  }

  function triggerVision() {
    const w = getWin();
    if (!w || w.isDestroyed()) return;
    if (!w.isVisible()) showWindow({ focus: false });
    send('pet:command', { action: 'vision' });
  }

  function triggerVoiceInput() {
    const w = getWin();
    if (!w || w.isDestroyed()) return;
    if (!w.isVisible()) showWindow({ focus: false });
    send('pet:command', { action: 'toggle-mic' });
  }

  function stopGazePolling() {
    if (gazeTimer) {
      clearInterval(gazeTimer);
      gazeTimer = null;
    }
    inHoverZone = false;
    inToolbar = false;
    lastTbRight = -1;
    lastTbBottom = -1;
    shellYieldActive = false;
  }

  function syncGazePolling() {
    stopGazePolling();
    if (testing) return;
    if (getMode() !== 'pet') return;
    lastCursor = { x: -99999, y: -99999 };
    gazeTimer = setInterval(() => {
      const w = getWin();
      if (!w || w.isDestroyed() || !w.isVisible()) return;
      if (getMode() !== 'pet') { stopGazePolling(); return; }
      try {
        const pt = screen.getCursorScreenPoint();
        const disp = screen.getDisplayNearestPoint(pt) || screen.getPrimaryDisplay();
        shellYieldActive = isCursorInShellZone(pt, disp?.bounds, disp?.workArea, shellYieldActive);
        const synced = syncToolbarPosition(w);
        if (!synced) return;
        const { b, tb } = synced;
        const lx = pt.x - b.x;
        const ly = pt.y - b.y;
        const nowInToolbar = isPointInRect(lx, ly, tb.hitRect);
        const nowInHover = nowInToolbar || isPointInRect(lx, ly, charRect);
        const nowOutsideWin = lx < -2 || ly < -2 || lx > b.width + 2 || ly > b.height + 2;

        inToolbar = nowInToolbar;
        if (nowInToolbar) {
          // Required so native -webkit-app-region: drag on #petDragBtn stays grabbable
          applyIgnoreMouse(false);
        } else if (nowOutsideWin && !ignoreMouse) {
          applyIgnoreMouse(true);
        }

        if (nowInHover && !inHoverZone) {
          inHoverZone = true;
          send('pet:body-hover', { over: true });
        } else if (!nowInHover && inHoverZone) {
          inHoverZone = false;
          send('pet:body-hover', { over: false });
        }

        if (config.load().ui.pet_always_on_top && !w.isFocused() && !isInputPillOpen?.() && !shellYieldActive) {
          const now = Date.now();
          if (now - lastTopGuardAt >= 1200) {
            lastTopGuardAt = now;
            applyAlwaysOnTop(w, true);
          }
        }

        if (config.load().ui.pet_gaze_global) {
          if (Math.abs(pt.x - lastCursor.x) >= 2 || Math.abs(pt.y - lastCursor.y) >= 2) {
            lastCursor = pt;
            send('pet:cursor', computeGlobalGaze(pt, b));
          }
        }
      } catch (_) {}
    }, 25);
  }

  function prepareLaunch({ silent = false } = {}) {
    clearTimeout(readyFallbackTimer);
    silentPending = Boolean(silent);
  }

  function scheduleReadyFallback(win) {
    clearTimeout(readyFallbackTimer);
    // In silent autostart, keep the window hidden in the tray until explicitly summoned
    if (silentPending) return;
    // Wait generously (20s) so cold-boot Live2D texture loading NEVER pops up a frozen unresponsive window early
    readyFallbackTimer = setTimeout(() => {
      if (win && !win.isDestroyed() && getMode() === 'pet' && !win.isVisible() && !silentPending) {
        if (typeof win.showInactive === 'function') win.showInactive();
        else win.show();
        if (config.load().ui.pet_always_on_top) applyAlwaysOnTop(win, true);
        syncGazePolling();
        syncToolbarPosition(win);
        refreshTray();
      }
    }, 20000);
  }

  function markReady() {
    clearTimeout(readyFallbackTimer);
    const w = getWin();
    if (silentPending) {
      // Model & renderer are now fully pre-warmed in background; stay silently in system tray
      refreshTray();
      return;
    }
    if (w && !w.isDestroyed() && getMode() === 'pet' && !w.isVisible()) {
      if (typeof w.showInactive === 'function') w.showInactive();
      else w.show();
    }
    if (w && !w.isDestroyed() && getMode() === 'pet' && config.load().ui.pet_always_on_top) {
      applyAlwaysOnTop(w, true);
    }
    syncGazePolling();
    if (w && !w.isDestroyed()) syncToolbarPosition(w);
    refreshTray();
  }

  function applyGlobalShortcuts() {
    if (testing) return { ok: true, failed: [] };
    const ui = config.load().ui || {};
    const readSc = (key) => {
      const raw = typeof ui[key] === 'string' ? ui[key] : DEFAULT_SHORTCUTS[key];
      const norm = normalizeShortcut(raw, { isGlobal: true });
      return norm === null ? DEFAULT_SHORTCUTS[key] : norm;
    };
    const bindings = [
      {
        key: 'shortcut_pet_mode',
        label: '切换桌面 / 剧场',
        accel: readSc('shortcut_pet_mode'),
        handler: () => switchMode(getMode() === 'pet' ? 'theater' : 'pet'),
      },
      {
        key: 'shortcut_toggle_visible',
        label: '隐藏 / 显示助手',
        accel: readSc('shortcut_toggle_visible'),
        handler: () => toggleVisible(),
      },
      {
        key: 'shortcut_pet_input',
        label: '呼出桌面对话输入',
        accel: readSc('shortcut_pet_input'),
        handler: () => triggerQuickInput(),
      },
      {
        key: 'shortcut_pet_vision',
        label: '看看我的屏幕',
        accel: readSc('shortcut_pet_vision'),
        handler: () => triggerVision(),
      },
      {
        key: 'shortcut_voice_input',
        label: '语音输入',
        accel: readSc('shortcut_voice_input'),
        handler: () => triggerVoiceInput(),
      },
    ];
    const failed = [];
    try {
      globalShortcut.unregisterAll();
      for (const item of bindings) {
        if (!item.accel) continue;
        let ok = false;
        try { ok = Boolean(globalShortcut.register(item.accel, item.handler)); } catch (_) { ok = false; }
        if (!ok) failed.push({ key: item.key, label: item.label, shortcut: item.accel });
      }
    } catch (_) {}
    return { ok: failed.length === 0, failed };
  }

  function initSystemIntegration() {
    if (testing) return;
    if (!tray) {
      try {
        const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
        let icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : null;
        if (!icon || icon.isEmpty()) icon = nativeImage.createFromBuffer(buildTrayIconPng(32));
        else icon = icon.resize({ width: 32, height: 32, quality: 'best' });
        tray = new Tray(icon);
        tray.setToolTip('Amadeus Desktop');
        tray.on('click', () => {
          const w = getWin();
          if (w && !w.isDestroyed() && !w.isVisible()) showWindow({ focus: getMode() !== 'pet' });
          else triggerQuickInput();
        });
        refreshTray();
      } catch (_) {}
    }
    applyGlobalShortcuts();
  }

  function dispose() {
    clearTimeout(readyFallbackTimer);
    stopGazePolling();
    if (!testing) {
      try { globalShortcut.unregisterAll(); } catch (_) {}
      try { if (tray && !tray.isDestroyed()) tray.destroy(); } catch (_) {}
      tray = null;
    }
  }

  return {
    initSystemIntegration,
    applyGlobalShortcuts,
    refreshTray,
    popupContextMenu,
    showWindow,
    hideWindow,
    toggleVisible,
    prepareLaunch,
    syncGazePolling,
    stopGazePolling,
    syncToolbarPosition,
    applyAlwaysOnTop,
    isShellYielding,
    setBodyRect,
    applyRendererIgnore,
    scheduleReadyFallback,
    markReady,
    dispose,
  };
}

module.exports = {
  PET_BASE_WIDTH,
  PET_BASE_HEIGHT,
  PET_DEFAULT_SCALE,
  PET_SCALE_MIN,
  PET_SCALE_MAX,
  PET_EXTRA_ZOOM_MAX,
  DEFAULT_SHORTCUTS,
  SHORTCUT_KEYS,
  GLOBAL_SHORTCUT_KEYS,
  normalizeShortcut,
  clampScale,
  getPetDragLimits,
  computePetBounds,
  computeZoomedBounds,
  computeVisibleToolbarOffsets,
  computeInputPillBounds,
  computeGlobalGaze,
  getToolbarHitRect,
  isPointInRect,
  isCursorInShellZone,
  buildTrayIconPng,
  createPetManager,
};
