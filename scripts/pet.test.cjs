'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeWindowContext, isSensitiveWindow } = require('../main/desktopContext');
const { shouldAutoSearch, extractSearchQuery, extractWeatherCity, wmoWeatherLabel, parseBingRss } = require('../main/contextTools');
const { decorateTextForFish } = require('../main/speechPlan');
const { parseCombinedTranslation, isUntranslatedJa, isMisparsedAsideZh } = require('../main/translationParser');
const {
  PET_BASE_WIDTH,
  PET_BASE_HEIGHT,
  PET_SCALE_MIN,
  PET_SCALE_MAX,
  DEFAULT_SHORTCUTS,
  normalizeShortcut,
  computePetBounds,
  computeZoomedBounds,
  computeVisibleToolbarOffsets,
  computeInputPillBounds,
  computeGlobalGaze,
  getToolbarHitRect,
  isPointInRect,
  isCursorInShellZone,
  buildTrayIconPng,
} = require('../main/petManager');
const { ALL_REACTIONS, byId, classifyTouchZone, pickReaction } = require('../main/petReactions');
const { cacheKey, getCacheDir, inspectStatus } = require('../main/petVoices');

test('desktop window privacy filter blocks sensitive apps, incognito, auth & redacts secrets', () => {
  assert.equal(isSensitiveWindow('1Password', 'Vault'), true);
  assert.equal(isSensitiveWindow('msedge', '登录 - 招商银行网银'), true);
  assert.equal(isSensitiveWindow('chrome', 'InPrivate - Test'), true);
  assert.equal(isSensitiveWindow('Game', 'Steins;Gate'), false);
  assert.equal(sanitizeWindowContext('1Password', 'Vault'), null);
  assert.equal(sanitizeWindowContext('Bitwarden', 'Logins'), null);
  assert.equal(sanitizeWindowContext('msedge', 'GitHub - InPrivate'), null);
  assert.equal(sanitizeWindowContext('chrome', '某银行网银登录页面'), null);
  assert.equal(sanitizeWindowContext('chrome', '支付宝收银台'), null);
  assert.equal(sanitizeWindowContext('electron', 'Amadeus Desktop · 牧瀬紅莉栖'), null);
  assert.equal(sanitizeWindowContext('electron', 'Amadeus Community · 牧瀬紅莉栖'), null);
  assert.equal(sanitizeWindowContext('explorer', 'Program Manager'), null);
  assert.equal(sanitizeWindowContext('LockApp', 'Windows Default Lock Screen'), null);

  const ok = sanitizeWindowContext('Code.exe', 'main.js - MyProject https://example.com/docs?a=1 sk-1234567890abcdef');
  assert.ok(ok);
  assert.equal(ok.appName, 'Code');
  assert.ok(!ok.title.includes('https://'));
  assert.ok(!ok.title.includes('sk-1234567890abcdef'));
  assert.ok(ok.label.length <= 96);
});

test('pet bounds use compact 260x360 default docked bottom-right and clamp saved coordinates', () => {
  assert.equal(PET_BASE_WIDTH, 260);
  assert.equal(PET_BASE_HEIGHT, 360);
  assert.equal(PET_SCALE_MIN, 0.35);
  assert.equal(PET_SCALE_MAX, 5.0);
  const wa = { x: 0, y: 0, width: 1920, height: 1040 };
  const initial = computePetBounds({ workArea: wa, savedX: -1, savedY: -1, scale: 1.0 });
  assert.equal(initial.width, PET_BASE_WIDTH);
  assert.equal(initial.height, PET_BASE_HEIGHT);
  assert.equal(initial.x, 1920 - PET_BASE_WIDTH - 12);
  assert.equal(initial.y, 1040 - PET_BASE_HEIGHT);

  const shrunk = computePetBounds({ workArea: wa, savedX: 100, savedY: 100, scale: 0.2 });
  assert.equal(shrunk.scale, 0.35);

  const capped = computePetBounds({ workArea: wa, savedX: 99999, savedY: -999, scale: 6.0 });
  assert.ok(capped.height <= wa.height);
  assert.ok(capped.width <= wa.width);
  assert.ok(capped.extraZoom > 1.0 && capped.extraZoom <= 1.42);
  assert.ok(capped.y >= wa.y);

  // Peeking partway below taskbar or past right edge is allowed while keeping >=42% visible
  const peeking = computePetBounds({ workArea: wa, savedX: 1800, savedY: 900, scale: 1.0 });
  assert.ok(peeking.y + peeking.height > wa.height);
  assert.ok(wa.height - peeking.y >= 150);

  // Floating toolbar offsets automatically lift pearls above taskbar & pull inside right edge!
  const tbPeek = computeVisibleToolbarOffsets({ x: 1750, y: 840, width: 260, height: 360 }, wa);
  assert.ok(tbPeek.bottom >= 160); // lifted above taskbar (wa.height=1040, window bottom=1200 -> +160px)
  assert.ok(tbPeek.right >= 90);   // pulled inside right edge (window right=2010 -> +90px)
  assert.ok(tbPeek.hitRect.top >= 0 && tbPeek.hitRect.bottom <= 360);

  const tallWa = { x: 0, y: 0, width: 2560, height: 1400 };
  const maxed = computePetBounds({ workArea: tallWa, savedX: 100, savedY: 100, scale: 6.0 });
  assert.equal(maxed.scale, 5.0);
  assert.ok(maxed.height <= tallWa.height);
  assert.ok(maxed.width <= tallWa.width);
  assert.ok(maxed.extraZoom > 1.0 && maxed.extraZoom <= 1.42);
});

test('toolbar hit-rect covers bottom-right drag handle and pearl stack at every zoom level', () => {
  const r1 = getToolbarHitRect(260, 360);
  assert.equal(isPointInRect(240, 240, r1), true);
  assert.equal(isPointInRect(240, 340, r1), true);
  assert.equal(isPointInRect(130, 240, r1), false);

  const r2 = getToolbarHitRect(520, 720);
  assert.equal(isPointInRect(500, 600, r2), true);
  assert.equal(isPointInRect(500, 700, r2), true);
  assert.equal(isPointInRect(260, 600, r2), false);
});

test('input pill centers horizontally on character axis directly below pet', () => {
  const wa = { x: 0, y: 0, width: 1920, height: 1040 };
  const rightPet = { x: 1648, y: 680, width: 260, height: 360 };
  const pill = computeInputPillBounds(rightPet, wa, 288, 48);
  assert.equal(pill.side, 'bottom');
  assert.equal(pill.x + pill.width, wa.x + wa.width - 8); // clamped cleanly inside right edge
  assert.ok(pill.y >= wa.y + 8 && pill.y + pill.height <= wa.y + wa.height - 8);

  const midPet = { x: 700, y: 400, width: 260, height: 360 };
  const midPill = computeInputPillBounds(midPet, wa, 288, 48);
  assert.ok(Math.abs((midPill.x + midPill.width / 2) - (midPet.x + midPet.width / 2)) <= 1);
  assert.equal(midPill.y, midPet.y + midPet.height + 4);
});

test('wheel zoom anchors bottom-center so character stays planted above taskbar', () => {
  const wa = { x: 0, y: 0, width: 1920, height: 1040 };
  const cur = { x: 1400, y: 650, width: PET_BASE_WIDTH, height: PET_BASE_HEIGHT };
  const zoomed = computeZoomedBounds(cur, 1.2, wa);
  assert.equal(zoomed.scale, 1.2);
  assert.equal(zoomed.y + zoomed.height, cur.y + cur.height);
  assert.ok(Math.abs((zoomed.x + zoomed.width / 2) - (cur.x + cur.width / 2)) <= 2);
});

test('global cursor gaze normalizes relative to face anchor and clamps to [-1, 1]', () => {
  const bounds = { x: 1000, y: 600, width: PET_BASE_WIDTH, height: PET_BASE_HEIGHT };
  const faceX = 1000 + PET_BASE_WIDTH * 0.5;
  const faceY = 600 + PET_BASE_HEIGHT * 0.42;
  const center = computeGlobalGaze({ x: faceX, y: faceY }, bounds);
  assert.equal(center.x, 0);
  assert.equal(center.y, 0);

  const leftUp = computeGlobalGaze({ x: 0, y: 0 }, bounds);
  assert.equal(leftUp.x, -1);
  assert.ok(leftUp.y > 0 && leftUp.y <= 1);

  const rightDown = computeGlobalGaze({ x: 3000, y: 2000 }, bounds);
  assert.equal(rightDown.x, 1);
  assert.equal(rightDown.y, -1);
});

test('body drag hit-rect accurately detects cursor inside torso zone', () => {
  const rect = { left: 60, top: 190, right: 200, bottom: 358 };
  assert.equal(isPointInRect(130, 260, rect), true);
  assert.equal(isPointInRect(60, 190, rect), true);
  assert.equal(isPointInRect(130, 140, rect), false); // head stays clickable
  assert.equal(isPointInRect(20, 260, rect), false);  // outside transparent space
});

test('tray icon PNG generator outputs a valid 32x32 RGBA PNG', () => {
  const png = buildTrayIconPng(32);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(png.readUInt32BE(16), 32);
  assert.equal(png.readUInt32BE(20), 32);
  assert.equal(png[25], 6); // RGBA
  assert.ok(png.includes(Buffer.from('IEND', 'ascii')));
});

test('touch reactions have 15 unique stable IDs, valid zones & streak variants', () => {
  assert.equal(ALL_REACTIONS.length, 15);
  const ids = new Set(ALL_REACTIONS.map((r) => r.id));
  assert.equal(ids.size, 15);
  assert.equal(byId('head_0')?.zone, 'head');
  assert.equal(byId('missing'), null);

  assert.equal(classifyTouchZone(0.0, 0.08), 'head');
  assert.equal(classifyTouchZone(0.05, 0.19), 'face');
  assert.equal(classifyTouchZone(0.0, 0.31), 'tie');
  assert.equal(classifyTouchZone(0.22, 0.23), 'body'); // shoulder MUST be body, never face!
  assert.equal(classifyTouchZone(0.11, 0.31), 'body'); // hand/chest beside tie MUST be body, never tie!
  assert.equal(classifyTouchZone(0.32, 0.56), 'body');

  // Outfit-aware + pixel-color calibrated assertions for both c_normal (3/4 right) and normal (3/4 left)
  assert.equal(classifyTouchZone(0.12, 0.19, { outfit: 'c_normal' }), 'face');
  assert.equal(classifyTouchZone(0.14, 0.28, { outfit: 'c_normal', isRedTie: true }), 'tie');
  assert.equal(classifyTouchZone(0.04, 0.28, { outfit: 'c_normal', isRedTie: false }), 'body'); // hand holding collar
  assert.equal(classifyTouchZone(-0.11, 0.18, { outfit: 'normal' }), 'face');
  assert.equal(classifyTouchZone(-0.10, 0.28, { outfit: 'normal', isRedTie: true }), 'tie');

  const r1 = pickReaction('head', 1, () => 0);
  const r3 = pickReaction('head', 3, () => 0);
  assert.notEqual(r1.id, r3.id);
});

test('petVoices cache directory isolates by voice+model and counts valid clips', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amadeus-pv-'));
  try {
    const k1 = cacheKey('voiceA', 's2.1-pro-free');
    const k2 = cacheKey('voiceB', 's2.1-pro-free');
    assert.notEqual(k1, k2);
    const dir = getCacheDir(tmp, 'voiceA', 's2.1-pro-free');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'head_0.mp3'), Buffer.alloc(1024, 1));
    fs.writeFileSync(path.join(dir, 'head_1.mp3'), Buffer.alloc(100, 1)); // too small -> invalid
    const st = inspectStatus(tmp, { api_key: 'x', reference_id: 'voiceA', model: 's2.1-pro-free' });
    assert.equal(st.total, 15);
    assert.equal(st.ready, 1);
    assert.equal(st.configured, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('normalizeShortcut canonicalizes modifiers, allows F-keys, disables on empty, and rejects bare typing keys', () => {
  assert.equal(DEFAULT_SHORTCUTS.shortcut_pet_mode, 'Alt+Shift+P');
  assert.equal(DEFAULT_SHORTCUTS.shortcut_toggle_visible, 'Alt+Shift+H');
  assert.equal(DEFAULT_SHORTCUTS.shortcut_voice_input, 'Alt+Shift+V');
  assert.equal(normalizeShortcut('shift + alt + p'), 'Alt+Shift+P');
  assert.equal(normalizeShortcut('CommandOrControl+Shift+s'), 'Ctrl+Shift+S');
  assert.equal(normalizeShortcut('meta+ctrl+f9'), 'Ctrl+Super+F9');
  assert.equal(normalizeShortcut('f8'), 'F8');
  assert.equal(normalizeShortcut(''), '');
  assert.equal(normalizeShortcut('   '), '');
  assert.equal(normalizeShortcut('a'), null);
  assert.equal(normalizeShortcut('Shift+A'), null);
  assert.equal(normalizeShortcut('Ctrl+Alt'), null);
  assert.equal(normalizeShortcut('Ctrl+A+B'), null);
  assert.equal(normalizeShortcut('Ctrl+UnknownKey'), null);
  assert.equal(normalizeShortcut(null), null);
});

test('auto web search detector triggers on live/factual queries, ignores casual chat & parses Bing RSS', () => {
  assert.equal(shouldAutoSearch('今天北京天气怎么样？'), true);
  assert.equal(shouldAutoSearch('帮我查一下命运石之门重制版发售日'), true);
  assert.equal(shouldAutoSearch('最近比特币多少钱'), true);
  assert.equal(shouldAutoSearch('早安'), false);
  assert.equal(shouldAutoSearch('今天好累啊'), false);
  assert.equal(shouldAutoSearch('你今天怎么样'), false);
  assert.equal(shouldAutoSearch('帮我查一下 sk-1234567890abcdef'), false); // sensitive blocked

  assert.equal(extractSearchQuery('红莉栖帮我查一下命运石之门重制版发售日！'), '命运石之门重制版发售日');
  assert.equal(extractWeatherCity('助手帮我查一下今天的广州天气。'), '广州');
  assert.equal(extractWeatherCity('明天北京市会下雨吗'), '北京');
  assert.equal(extractWeatherCity('最近比特币多少钱'), '');
  assert.equal(wmoWeatherLabel(2), '多云');

  const sampleXml = `<?xml version="1.0"?><rss><channel>
    <item><title>Steins;Gate &amp; Reboot</title><link>https://example.com/sg</link><description><![CDATA[官方发售情报 <b>2026</b>]]></description></item>
  </channel></rss>`;
  const items = parseBingRss(sampleXml);
  assert.equal(items.length, 1);
  assert.equal(items[0].domain, 'example.com');
  assert.equal(items[0].title, 'Steins;Gate & Reboot');
  assert.equal(items[0].summary, '官方发售情报 2026');
});

test('TTS speech sanitizer replaces hard-to-read Steins;Gate kanji names with exact official kana readings', () => {
  const spoken = decorateTextForFish('私は牧瀬紅莉栖よ。紅莉栖って呼んで。岡部倫太郎も鳳凰院凶真も呆れるわ。', 'angry', 's2.1-pro-free');
  assert.ok(spoken.includes('まきせクリス'));
  assert.ok(spoken.includes('クリスって呼んで'));
  assert.ok(spoken.includes('おかべりんたろう'));
  assert.ok(spoken.includes('ほうおういんきょうま'));
  assert.ok(!spoken.includes('紅莉栖'));
});

test('isCursorInShellZone yields topmost on taskbar edge and popped-up tray area, resumes in main workspace', () => {
  const bounds = { x: 0, y: 0, width: 1707, height: 1067 };
  const autoHideWorkArea = { x: 0, y: 0, width: 1707, height: 1067 };
  assert.equal(isCursorInShellZone({ x: 900, y: 500 }, bounds, autoHideWorkArea, false), false);
  assert.equal(isCursorInShellZone({ x: 1520, y: 1040 }, bounds, autoHideWorkArea, false), true);
  assert.equal(isCursorInShellZone({ x: 1520, y: 800 }, bounds, autoHideWorkArea, true), true);
  assert.equal(isCursorInShellZone({ x: 900, y: 400 }, bounds, autoHideWorkArea, true), false);
});

test('parseCombinedTranslation filters Japanese echoes, supports markdown labels, and keeps ¦ dialogue out of asideZh', () => {
  const spokenJa = 'まず名前の整理からいきましょうか。¦アガメムノンはミュケナイの王よ。';
  const asideJa = '本を閉じて、机の上で指を組む';

  // Case 1: Model echoes Japanese on line 1, then outputs Chinese dialogue + aside without labels
  const echoed = `${spokenJa}\n先把名字理一理吧。¦阿伽门农是迈锡尼之王。\n合上书，在桌上把手指交叉握在一起。`;
  const r1 = parseCombinedTranslation(echoed, spokenJa, asideJa);
  assert.equal(r1.zh, '先把名字理一理吧。¦阿伽门农是迈锡尼之王。');
  assert.equal(r1.asideZh, '合上书，在桌上把手指交叉握在一起。');

  // Case 2: Model uses Markdown bold prefixes
  const md = '**台词**：先把名字理一理吧。¦阿伽门农是迈锡尼之王。\n**旁白**：合上书，在桌上把手指交叉握在一起。';
  const r2 = parseCombinedTranslation(md, spokenJa, asideJa);
  assert.equal(r2.zh, '先把名字理一理吧。¦阿伽门农是迈锡尼之王。');
  assert.equal(r2.asideZh, '合上书，在桌上把手指交叉握在一起。');

  // Case 3: Untranslated Japanese detection does not false-positive on Chinese with katakana names
  assert.equal(isUntranslatedJa(spokenJa, spokenJa), true);
  assert.equal(isUntranslatedJa('好啦，クリス知道了。', spokenJa), false);
  assert.equal(isMisparsedAsideZh('先把名字理一理吧。¦阿伽门农是迈锡尼之王。', asideJa, spokenJa), true);
});
