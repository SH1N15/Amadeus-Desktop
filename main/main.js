'use strict';
const { app, BrowserWindow, ipcMain, dialog, session, screen, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('node:url');
const scenes = require('./scenes');
const sceneReply = require('./sceneReply');
const desktopContext = require('./desktopContext');
const petManagerMod = require('./petManager');
const petVoicesMod = require('./petVoices');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

let config;
try { config = require('./config'); }
catch {
  dialog.showErrorBox('Amadeus Desktop','无法安全打开人设、配置或资料目录。请退出并运行 npm run doctor 检查配置。');
  app.exit(1);
  return;
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}
app.on('second-instance', () => {
  if (petManager?.showWindow?.({ focus: currentMode !== 'pet' })) return;
  const current=BrowserWindow.getAllWindows()[0];
  if(current?.isMinimized())current.restore();
  current?.show();
  current?.focus();
});
const sessionBackup = require('./sessionBackup');
const memories = require('./memories');
const memoryExtraction = require('./memoryExtraction');
const memoryCommand = require('./memoryCommand');
const llm = require('./llm');
const tts = require('./tts');
const delivery = require('./delivery');
const {infer:inferFallbackEmotion}=require('./emotion');
const dialogue = require('./dialogue');
const asr = require('./asr');
const { looksChineseText, fixStraySimplified } = require('./jp');

const APP_ROOT = path.resolve(__dirname, '..');
let cachedAppIcon = null;
function getAppIcon() {
  if (cachedAppIcon !== null) return cachedAppIcon || undefined;
  for (const rel of ['assets/icon.ico', 'assets/icon.png']) {
    const p = path.join(APP_ROOT, rel);
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (img && !img.isEmpty()) {
        cachedAppIcon = img;
        return img;
      }
    }
  }
  cachedAppIcon = false;
  return undefined;
}
const {EpisodeStore} = require('./episodeStore');
const {snapshot} = require('./episodeSource');
const archive = new EpisodeStore(app.getPath('userData'), llm);

let win = null;
let currentMode = 'theater';
let modeSwitching = false;
let quitting = false;
let petManager = null;
let petVoices = null;
let petInputWin = null;
let petMoveSaveTimer = null;
let petMoveSnapTimer = null;
let petZoomSaveTimer = null;
let petLayoutSyncTimer = null;
let petResizing = false;
let petCurrentScale = 1.0;
let petTargetScale = 1.0;
let petZoomAnimTimer = null;
let petZoomUnlockTimer = null;
let petZoomUnlocked = false;
let petZoomAnchor = null;
let petProgrammaticMove = false;
let petLastExtraZoom = 1.0;
let petLogicalSize = { width: petManagerMod.PET_BASE_WIDTH, height: petManagerMod.PET_BASE_HEIGHT };
let petDragOrigin = null;
let petAutoVoiceTimer = null;
let pendingOpenSettings = '';
let chatAbortCtrl = null;
const transAbortCtrls = new Map();
let memGen = 0;
let clearGeneration = 0;
let asrController = null;
const queues = new Map();
const awaitingSave=new Map();
const recapJobs = new Set();
const tidyJobs = new Set();
const contextTools = require('./contextTools');
let undoPin = null;
let undoTimer;
function publishMemories(list, receipt, previous) {
  // One reversible pin. Never roll a later write back to an older list.
  clearTimeout(undoTimer);
  undoPin = previous ? { replyId:receipt.replyId, previous, saved:list } : null;
  if (undoPin) undoTimer = setTimeout(() => { undoPin = null; }, 16000);
  send('memory:updated', { memories:list, receipt });
}

function handleMemoryCommand(command, retry, replyId, sessionId, turnId, original) {
  if (command?.action !== 'pin') return '';
  const text = memories.normalizeMemory(command.value);
  const previous = memories.load();
  const pinned = previous.some(m => m.pin && m.m === text);
  // Retrying a message after clear/remove/undo cannot re-pin it or claim it was saved.
  if (retry) return pinned ? text : '';
  const receipt = { replyId, sessionId, duplicate:pinned };
  if (pinned) publishMemories(previous, receipt);
  else publishMemories(memories.append([text], {pin:true,source:{kind:'command',sessionId,turnId,original}}), receipt, previous);
  return text;
}

function cancelRecaps(id, deleted = false) {
  if (!id) return;
  for (const job of recapJobs) {
    if (job.sourceId === id || (deleted && job.targetId === id)) job.controller.abort();
  }
}

function forgetQueue(id) {
  awaitingSave.delete(id);
  queues.get(id)?.controller?.abort();
  queues.delete(id);
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

const {testing} = config;
function loadCharacter() { return config.active; }

const memoryBudget = require('./memoryBudget');
const storyTime = require('./storyTime');

const STYLE_RULES = [
  '【話し方のルール】',
  '- 冒頭の人物設定と今の希望を尊重する。相手の経歴や、過去の出来事、二人の関係を想像で補わない。',
  '- 相手の言葉に自然な話し言葉で答える。詳しく尋ねられたら根拠と具体例を示す。',
  '- 声に出す台詞に、見出し、箇条書き、番号、Markdown、前置きの「まず結論から」は使わない。間を置くのは実際に言いよどむところだけ。毎文を「……」で始めない。',
  '- 言いたいことが終わったら自然に止め、会話を続けるための機械的な質問返しや「今日はここまで」「これでおしまい」のような説教じみた締め言葉は使わない。',

  '- 相手の入力の括弧（……）内は実際の動作・表情・様子、外は相手自身が口にした言葉。誘いはまだ提案なので、到着の描写があるまで先回りして移動しない。',
  '- 表情タグを自然に使って感情を表現すること（読み上げない）。形式: [EMO <種類>]',
  '  preset候補（場面や微妙なニュアンスに応じて使い分ける）:',
  '    ・通常/思考: neutral, thinking, frown, serious, serious_speaking, nod, puzzled, doubt, troubled, helpless',
  '    ・喜悦/親しみ: smile, gentle, chuckle, grin, laugh, happy, joy, cheerful, delighted, wink, smug',
  '    ・照れ/傲嬌: shy, soft_blush, blush, flustered, tsundere, bashful',
  '    ・驚き: surprise, shock, speechless, stunned',
  '    ・怒り/反論: unhappy, annoyed, glare, irritated, angry, furious, argue',
  '    ・落ち込み/眠気: sad, downcast, sleepy, closed',

  ...delivery.rules,
  '  例: そうだね、[EMO thinking] 少し考えてみるよ。',
  '  【重要】返答の先頭に表情タグを置かない。最初の文では最初の「、」「。」の直後に [EMO] を置き、2文以上あるときは文ごとの微妙な気持ちや語気の揺れに合わせて 2〜4 個ほど自然に切り替える。同じ返答の中で同じタグを連続して繰り返さず、反論なら argue、呆れなら speechless / helpless、照れ困りなら bashful、得意げ・含み笑いなら grin / chuckle / wink、驚きなら shock / delighted、眠気なら sleepy など多彩に使い分ける。',
].join('\n');

const ASIDE_ON_RULE = [
  '【微旁白モード：ON（音声・台詞とは完全分離表示）】',
  '- 仕草を添えるかは自由。ふだんは無しか一つ。自然な気持ちの変化があるときだけ、もう一つ添えてよい。視線や指先、短い間など、その瞬間に見える小さな動きを一つだけ簡潔に。',
  '- 立ち絵や今の空間と大きく矛盾しない範囲で書く（自然な立ち座りや数歩の距離変化は可、場面が飛ぶような長距離移動は避ける）。',
  '- 括弧には目で見える短い仕草だけを書く。例：（軽くうなずく）',
  '- 仕草は必ず全角括弧「（」「）」で囲み、その仕草をしながら言う台詞のすぐ前に置く。話の途中なら、前の一言を言い終えたところに置く。仕草のために話を引き延ばさない。',
  '- 括弧の外は実際に口にする台詞と [EMO <種類>] だけ。声の説明や一人称の動作描写を読み上げない。',
].join('\n');

const ASIDE_OFF_RULE = [
  '【微旁白モード：OFF】',
  '- 括弧書きのト書き（行動描写・心理描写）は一切書かず、話し言葉と [EMO <種類>] だけで返答すること。',
].join('\n');

// Adapted 2026-12-15 from Code-Amadeus/Amadeus, llm/prompts.py (AGPLv3).
// See NOTICE.md for the language lock, expression conventions and local changes.
const LANGUAGE_LOCK = [
  '[言語ロック]',
  '- ユーザーに見せる返答は、自然な日本語だけで書く。',
  '- ユーザーの発言や会話履歴に中国語が含まれていても、返答の本文を中国語にしない。',
  '- 日本語以外の入力も内容を理解して、日本語で答える。過去の返答に見出しや箇条書きがあっても真似せず、今ここで実際に言う言葉だけを台詞にする。この規則は例文・履歴・入力言語より優先する。',
  '- 外国語の引用も、固有名詞やコードを除いて日本語の言い回しに直す。',
  '- 返答には文ごとのニュアンスの変化に合わせて 2〜4 個（短い一言なら 1〜2 個）の多彩な [EMO <種類>] タグを必ず自然に含め、同じタグばかりに偏らないようにすること（会話が何ターン続いても絶対に省略しない）。',
].join('\n');

const splitAsides = require('./asides');
const {EMO_RE, stripEmo, normalizeEmoTags, buildTtsItems} = require('./speechPlan');

// 字幕、翻译与配音按同一规则分离台词和旁白。
// 当关闭微旁白时保留正文括注/公式，开启时也豁免半角学术公式/英文括号（如 f(x)、(p < 0.05)）
function splitStageAsides(rawFull, extractAside = true) {
  const src = normalizeEmoTags(rawFull);
  const spoken = splitAsides(src, stripEmo);
  const asideJa = extractAside ? spoken.asideJa : '';
  // Keep stage directions bracketed in future context, even if the provider forgot the brackets.
  const normalizedFull = extractAside ? spoken.normalized : spoken.spokenRaw;
  return { ...spoken, normalizedFull, asideJa, cues: extractAside ? spoken.cues : [] };
}

function timeBlock() {
  const now = new Date(Date.now());
  const week = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
  return `【現在時刻】${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 星期${week} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

// 前缀缓存友好布局：固定段（persona+examples → profile → STYLE_RULES → 长期记忆 → 梗概 → 历史）在前，动态尾部在后
function buildMessages(history, { scene, lighting, outfit, recap, explicitMemory, stageAside = true, sceneRule, input, session, external, story, desktopCtx }) {
  const card = loadCharacter();
  const examples = Array.isArray(card.examples) && card.examples.length
    ? '\n\n【話し方の例】\n\n' + card.examples.join('\n\n――例の区切り――\n\n')
    : '';
  const msgs = [{ role: 'system', content: (card.persona || '').trim() + examples }];
  const recent=memoryBudget.recent((history||[]).map(m=>({
    role:m.role, external:m.external,
    content:m.role==='assistant'?splitStageAsides(m.content,stageAside).normalizedFull:String(m.content||'')
  })));
  const gen=memGen;
  let facts=[];
  try{facts=memories.load();}catch{}
  if(story===undefined)story=storyTime.read(history.slice(0,-1),external?'':input);
  const memory=archive.prepare({input:external?'':input,session,scene,story,history:recent.slice(0,-1),
    recap,explicitMemory,facts,stale:()=>gen!==memGen});
  msgs.push(...memory.background,{role:'system',content:STYLE_RULES},...memory.stable,...memory.notes,
    ...recent.map(({role,content})=>({role,content})),...memory.dynamic);

  const roomContext = scenes.getContextJa(scene);
  const lightContext = scenes.getLightingContextJa(scene, lighting);
  const wardrobe = config.live2d?.outfits || {};
  const clothing = typeof outfit === 'string' && Object.hasOwn(wardrobe, outfit) && Object.hasOwn(config.live2d.models || {}, outfit)
    ? wardrobe[outfit]?.short : '';
  const roomHeading = sceneRule ? '【今回の動作前の場所】' : '【現在の場所】';
  const sceneText = [roomContext ? roomHeading + roomContext : '', lightContext,
    clothing ? '【現在の服装】' + clothing : ''].filter(Boolean).join('\n');
  if (sceneText) msgs.push({ role: 'system', content: sceneText });
  msgs.push({ role: 'system', content: timeBlock()+storyTime.description(story) });
  if (typeof desktopCtx === 'string' && desktopCtx.trim()) {
    const safeDesk = desktopCtx.replace(/[\r\n]+/g, ' ').trim().slice(0, 110);
    if (safeDesk) {
      msgs.push({ role: 'system', content: `【現在のデスクトップ状況】相手は今「${safeDesk}」を開いている（ウィンドウのタイトルだけが見えており、現在の画面映像は見えていない。自然な流れで必要な時だけ軽く触れてよく、過去のスクリーンショットの画面がまだ続いていると決めつけない）。` });
    }
  }
  if (sceneRule) msgs.push({ role:'system', content:sceneRule });
  const asideRule = stageAside ? ASIDE_ON_RULE : ASIDE_OFF_RULE;
  msgs.push({ role:'system', content:sceneRule
    ? asideRule + '\n- 本文の後の非表示の SCENE タグ一つだけは例外。微旁白の有無にかかわらず末尾に付ける。'
    : asideRule });
  msgs.push({ role: 'system', content: LANGUAGE_LOCK });
  return {msgs,guard:memory.guard};
}

function queueFor(sessionId) {
  if (!queues.has(sessionId)) {
    queues.set(sessionId, { turns: [], running: false });
    if (queues.size > 40) forgetQueue(queues.keys().next().value);
  }
  return queues.get(sessionId);
}

// 每 3 回合整批保守提炼长期记忆（按 memGen 代次防全清后复活）
async function maybeExtractMemories(sessionId, turnId, userText, assistantText, revision) {
  const q = queueFor(sessionId);
  q.turns.push({ role: 'user', content: userText, turnId, revision }, { role: 'assistant', content: assistantText, turnId });
  q.turns = q.turns.slice(-40);
  if (q.running) return;
  q.running = true;
  try {
    // The latest exchange can still be regenerated. Never submit it for extraction.
    while (q.turns.length >= 8 && queues.get(sessionId) === q) {
      const batch = q.turns.splice(0, 6);
      q.inFlight = batch;
      q.controller = new AbortController();
      try {
        const existing = memories.load();
        if(!memoryExtraction.buildMessages(batch,existing)){
          if(archive.trace)archive.trace.message+='\n个人提炼已跳过，三轮原文超限或不完整。';
          continue;
        }
        const raw = await llm.summarizeMemory(batch, existing, q.controller.signal);
        if (queues.get(sessionId) !== q) break;
        for(const {m,turn} of memoryExtraction.parse(raw,batch,memories.load())){
          if(q.invalid?.has(turn.turnId))continue;
          publishMemories(memories.append([m],{source:{kind:'auto',sessionId,turnId:turn.turnId,
            revision:turn.revision||0,original:turn.content}}));
        }
      } catch (_) {
        if(archive.trace)archive.trace.message+='\n本批个人提炼未完成。';
      } finally { q.inFlight = null; q.controller = null; }
    }
  } finally { q.running = false; }
}

function ensurePetInputWindow() {
  if (petInputWin && !petInputWin.isDestroyed()) return petInputWin;
  petInputWin = new BrowserWindow({
    width: 288,
    height: 48,
    minWidth: 288,
    maxWidth: 288,
    minHeight: 48,
    maxHeight: 48,
    show: false,
    transparent: true,
    frame: false,
    thickFrame: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'petInputPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  petInputWin.removeMenu();
  try { petInputWin.setAlwaysOnTop(true, 'screen-saver', 1); } catch (_) {}
  petInputWin.on('blur', () => {
    if (petInputWin && !petInputWin.isDestroyed() && petInputWin.isVisible()) petInputWin.hide();
  });
  petInputWin.on('closed', () => { petInputWin = null; });
  petInputWin.loadFile(path.join(APP_ROOT, 'renderer', 'petInput.html'));
  return petInputWin;
}

function hidePetInputWindow() {
  if (petInputWin && !petInputWin.isDestroyed() && petInputWin.isVisible()) {
    petInputWin.hide();
  }
}

function destroyPetInputWindow() {
  if (petInputWin && !petInputWin.isDestroyed()) {
    petInputWin.destroy();
  }
  petInputWin = null;
}

function togglePetInputWindow(forceOpen) {
  if (!win || win.isDestroyed() || currentMode !== 'pet') return { ok: false, open: false };
  const inputWin = ensurePetInputWindow();
  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !inputWin.isVisible();
  if (!shouldOpen) {
    hidePetInputWindow();
    return { ok: true, open: false };
  }
  const pb = win.getBounds();
  const disp = screen.getDisplayMatching(pb) || screen.getPrimaryDisplay();
  const b = petManagerMod.computeInputPillBounds(
    { x: pb.x, y: pb.y, width: petLogicalSize.width, height: petLogicalSize.height },
    disp.workArea,
    288,
    48
  );
  inputWin.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
  try { inputWin.setAlwaysOnTop(true, 'screen-saver', 1); } catch (_) {}
  inputWin.show();
  inputWin.focus();
  inputWin.webContents.send('pet-input:focus');
  return { ok: true, open: true, bounds: b };
}

function stopPetZoomTimers() {
  if (petZoomAnimTimer) { clearInterval(petZoomAnimTimer); petZoomAnimTimer = null; }
  clearTimeout(petZoomUnlockTimer); petZoomUnlockTimer = null;
  clearTimeout(petMoveSnapTimer); petMoveSnapTimer = null;
  clearTimeout(petLayoutSyncTimer); petLayoutSyncTimer = null;
  clearTimeout(petZoomSaveTimer); petZoomSaveTimer = null;
  petZoomUnlocked = false;
  petZoomAnchor = null;
  petProgrammaticMove = false;
  petResizing = false;
}

function setPetBoundsLocked(targetWin, bounds) {
  if (!targetWin || targetWin.isDestroyed()) return;
  const w = Math.max(88, Math.round(bounds.width / 4) * 4);
  const h = Math.max(120, Math.round(bounds.height / 4) * 4);
  const x = Math.round(bounds.x);
  const y = Math.round(bounds.y);
  petLogicalSize = { width: w, height: h };
  petResizing = true;
  petProgrammaticMove = true;
  try {
    targetWin.setResizable(true);
    targetWin.setMinimumSize(1, 1);
    targetWin.setMaximumSize(4000, 4000);
    targetWin.setBounds({ x, y, width: w, height: h });
    targetWin.setMinimumSize(w, h);
    targetWin.setMaximumSize(w, h);
    targetWin.setResizable(false);
  } catch (_) {} finally {
    petResizing = false;
    petProgrammaticMove = false;
  }
}

function syncPetExtraZoom(z) {
  const next = Math.max(1.0, Math.min(petManagerMod.PET_EXTRA_ZOOM_MAX || 1.42, Number(z) || 1.0));
  if (Math.abs(next - petLastExtraZoom) < 0.004) return;
  petLastExtraZoom = next;
  send('pet:command', { action: 'pet-zoom-extra', zoom: next });
}

function ensurePetBoundsInWorkArea(targetWin) {
  if (!targetWin || targetWin.isDestroyed() || currentMode !== 'pet') return;
  const b = targetWin.getBounds();
  const disp = screen.getDisplayMatching(b) || screen.getPrimaryDisplay();
  const wa = disp.workArea;
  const effW = Math.max(petLogicalSize.width, b.width);
  const effH = Math.max(petLogicalSize.height, b.height);
  const { minX, maxX, minY, maxY } = petManagerMod.getPetDragLimits(wa, effW, effH);
  const nx = Math.round(Math.max(minX, Math.min(maxX, b.x)));
  const ny = Math.round(Math.max(minY, Math.min(maxY, b.y)));
  if (nx !== b.x || ny !== b.y) {
    setPetBoundsLocked(targetWin, { x: nx, y: ny, width: petLogicalSize.width, height: petLogicalSize.height });
  }
  petManager?.syncToolbarPosition?.(targetWin);
}

function schedulePetZoomLock() {
  clearTimeout(petZoomUnlockTimer);
  petZoomUnlockTimer = setTimeout(() => {
    if (!win || win.isDestroyed() || currentMode !== 'pet') {
      petZoomUnlocked = false;
      petZoomAnchor = null;
      petResizing = false;
      return;
    }
    const w = petLogicalSize.width;
    const h = petLogicalSize.height;
    try {
      win.setMinimumSize(w, h);
      win.setMaximumSize(w, h);
      win.setResizable(false);
    } catch (_) {}
    petZoomUnlocked = false;
    petZoomAnchor = null;
    petResizing = false;
    ensurePetBoundsInWorkArea(win);
    const finalB = win.getBounds();
    send('pet:command', { action: 'sync-layout' });
    config.save({ ui: { pet_x: finalB.x, pet_y: finalB.y, pet_scale: petCurrentScale } }).catch(() => {});
  }, 240);
}

function stepPetZoom() {
  if (!win || win.isDestroyed() || currentMode !== 'pet') {
    stopPetZoomTimers();
    return;
  }
  const anchor = petZoomAnchor;
  if (!anchor) {
    if (petZoomAnimTimer) { clearInterval(petZoomAnimTimer); petZoomAnimTimer = null; }
    schedulePetZoomLock();
    return;
  }
  const diff = petTargetScale - petCurrentScale;
  let settled = Math.abs(diff) < 0.008;
  const nextScaleRaw = settled ? petTargetScale : (petCurrentScale + diff * 0.36);
  const wa = anchor.workArea;
  const bounded = petManagerMod.computePetBounds({ workArea: wa, savedX: 0, savedY: 0, scale: nextScaleRaw });
  // If we hit the screen scale floor or ceiling, immediately settle target so the timer NEVER runs forever!
  if (Math.abs(bounded.scale - nextScaleRaw) > 0.005) {
    petTargetScale = bounded.scale;
    settled = true;
  }
  const nw = Math.min(wa.width, Math.max(88, Math.round(bounded.width / 4) * 4));
  const nh = Math.min(wa.height, Math.max(120, Math.round(bounded.height / 4) * 4));
  const rawX = Math.round(anchor.centerX - nw * 0.5);
  const rawY = Math.round(anchor.bottomY - nh);
  const { minX, maxX, minY, maxY } = petManagerMod.getPetDragLimits(wa, nw, nh);
  const nx = Math.round(Math.max(minX, Math.min(maxX, rawX)));
  const ny = Math.round(Math.max(minY, Math.min(maxY, rawY)));
  petCurrentScale = bounded.scale;
  if (settled) petTargetScale = bounded.scale;
  syncPetExtraZoom(bounded.extraZoom);
  const sizeOrPosChanged = nw !== petLogicalSize.width || nh !== petLogicalSize.height ||
    nx !== anchor.lastX || ny !== anchor.lastY;
  if (sizeOrPosChanged) {
    petLogicalSize = { width: nw, height: nh };
    anchor.lastX = nx;
    anchor.lastY = ny;
    petProgrammaticMove = true;
    try { win.setBounds({ x: nx, y: ny, width: nw, height: nh }); } catch (_) {}
    finally { petProgrammaticMove = false; }
    petManager?.syncToolbarPosition?.(win);
  }
  if (settled && petZoomAnimTimer) {
    clearInterval(petZoomAnimTimer);
    petZoomAnimTimer = null;
    schedulePetZoomLock();
  } else if (settled) {
    schedulePetZoomLock();
  }
}

function zoomPet(dir) {
  if (!win || win.isDestroyed() || currentMode !== 'pet') return { ok: false };
  if (!petZoomUnlocked || !petZoomAnchor) {
    const startBounds = win.getBounds();
    const disp = screen.getDisplayMatching(startBounds) || screen.getPrimaryDisplay();
    petZoomAnchor = {
      centerX: startBounds.x + petLogicalSize.width * 0.5,
      bottomY: startBounds.y + petLogicalSize.height,
      workArea: disp.workArea,
      lastX: startBounds.x,
      lastY: startBounds.y,
    };
    if (!petZoomUnlocked) {
      petZoomUnlocked = true;
      petResizing = true;
      try {
        win.setResizable(true);
        win.setMinimumSize(1, 1);
        win.setMaximumSize(4000, 4000);
      } catch (_) {}
    }
  }
  clearTimeout(petZoomUnlockTimer);
  petTargetScale = dir === 'reset'
    ? petManagerMod.PET_DEFAULT_SCALE
    : petManagerMod.clampScale(petTargetScale * (dir === 'in' ? 1.10 : 0.91));
  stepPetZoom();
  if (!petZoomAnimTimer && Math.abs(petTargetScale - petCurrentScale) >= 0.008) {
    petZoomAnimTimer = setInterval(stepPetZoom, 20);
  }
  return { ok: true, scale: petTargetScale };
}

function createWindow(mode = 'theater', opts = {}) {
  const isPet = mode === 'pet';
  const ui = config.load().ui;
  let targetWin;
  if (isPet) {
    const workArea = screen.getPrimaryDisplay().workArea;
    const resetBounds = Boolean(opts.resetBounds);
    const b = petManagerMod.computePetBounds({
      workArea,
      savedX: resetBounds ? -1 : Number(ui.pet_x),
      savedY: resetBounds ? -1 : Number(ui.pet_y),
      scale: resetBounds ? petManagerMod.PET_DEFAULT_SCALE : Number(ui.pet_scale || petManagerMod.PET_DEFAULT_SCALE),
    });
    petCurrentScale = b.scale;
    petTargetScale = b.scale;
    petLastExtraZoom = b.extraZoom || 1.0;
    petZoomUnlocked = false;
    petLogicalSize = { width: b.width, height: b.height };
    if (resetBounds) {
      config.save({ ui: { pet_x: b.x, pet_y: b.y, pet_scale: b.scale } }).catch(() => {});
    }
    targetWin = new BrowserWindow({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      minWidth: b.width,
      maxWidth: b.width,
      minHeight: b.height,
      maxHeight: b.height,
      title: 'Amadeus Desktop',
      icon: getAppIcon(),
      show: false,
      transparent: true,
      frame: false,
      thickFrame: false,
      hasShadow: false,
      alwaysOnTop: Boolean(ui.pet_always_on_top),
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        additionalArguments: ['--amadeus-mode=pet'],
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false,
      },
    });
    targetWin.on('will-resize', (e) => { if (!petResizing) e.preventDefault(); });
    targetWin.on('system-context-menu', (e) => {
      e.preventDefault();
      petManager?.popupContextMenu();
    });
    targetWin.on('moved', () => {
      hidePetInputWindow();
      petManager?.syncToolbarPosition?.(targetWin);
      if (!petProgrammaticMove) {
        // User dragged the window: immediately drop any stale zoom anchor so subsequent zoom stays at the NEW spot!
        if (petZoomAnimTimer) { clearInterval(petZoomAnimTimer); petZoomAnimTimer = null; }
        petZoomAnchor = null;
        if (!petResizing) {
          clearTimeout(petMoveSnapTimer);
          petMoveSnapTimer = setTimeout(() => {
            if (targetWin.isDestroyed() || currentMode !== 'pet' || petResizing) return;
            ensurePetBoundsInWorkArea(targetWin);
          }, 140);
        }
      }
      clearTimeout(petMoveSaveTimer);
      petMoveSaveTimer = setTimeout(() => {
        if (!targetWin.isDestroyed() && currentMode === 'pet') {
          const b = targetWin.getBounds();
          config.save({ ui: { pet_x: b.x, pet_y: b.y, pet_scale: Math.round(petCurrentScale * 100) / 100 } }).catch(() => {});
        }
      }, 450);
    });
    try { targetWin.setIgnoreMouseEvents(true, { forward: true }); } catch (_) {}
    if (ui.pet_always_on_top) {
      try { targetWin.setAlwaysOnTop(true, 'screen-saver', 0); } catch (_) {}
    }
    const reinforcePetTop = () => {
      setTimeout(() => {
        if (targetWin.isDestroyed() || currentMode !== 'pet' || !targetWin.isVisible()) return;
        if (petInputWin && !petInputWin.isDestroyed() && petInputWin.isVisible()) return;
        if (petManager?.isShellYielding?.()) return;
        if (!config.load().ui.pet_always_on_top) return;
        if (petManager?.applyAlwaysOnTop) petManager.applyAlwaysOnTop(targetWin, true);
        else try { targetWin.setAlwaysOnTop(true, 'screen-saver', 0); } catch (_) {}
      }, 60);
    };
    targetWin.on('blur', reinforcePetTop);
    targetWin.on('show', reinforcePetTop);
  } else {
    targetWin = new BrowserWindow({
      width: 1440,
      height: 860,
      minWidth: 1020,
      minHeight: 660,
      title: 'Amadeus Desktop',
      icon: getAppIcon(),
      show: !app.commandLine.hasSwitch('community-test'),
      backgroundColor: '#0b0c0e',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        additionalArguments: ['--amadeus-mode=theater'],
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false,
      },
    });
  }
  win = targetWin;
  currentMode = isPet ? 'pet' : 'theater';
  targetWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  targetWin.webContents.on('will-navigate', event => event.preventDefault());
  targetWin.webContents.on('will-prevent-unload', event => {
    if (modeSwitching || quitting) return;
    const choice = dialog.showMessageBoxSync(targetWin, {
      type:'warning', message:'还有会话内容未保存，关闭后会丢失。', detail:'可以先返回导出全部会话。',
      buttons:['返回', '放弃未保存内容并关闭'], defaultId:0, cancelId:0
    });
    if (choice === 1) event.preventDefault();
  });
  targetWin.webContents.on('did-finish-load', () => {
    if (targetWin === win && !isPet && pendingOpenSettings) {
      const page = pendingOpenSettings;
      pendingOpenSettings = '';
      setTimeout(() => send('pet:command', { action: 'open-settings', page }), 180);
    }
  });
  targetWin.on('closed', () => {
    if (win === targetWin) {
      win = null;
      petManager?.stopGazePolling();
    }
  });
  targetWin.removeMenu();
  if (isPet && !testing) {
    petManager?.prepareLaunch?.({ silent: Boolean(opts.silent) });
  }
  targetWin.loadFile(path.join(APP_ROOT, 'renderer', 'index.html'));
  if (isPet && !testing) {
    petManager?.scheduleReadyFallback(targetWin);
    clearTimeout(petAutoVoiceTimer);
    petAutoVoiceTimer = setTimeout(() => {
      if (currentMode !== 'pet' || !petVoices) return;
      const st = petVoices.getStatus();
      if (st.configured && st.ready < st.total && !st.generating) {
        petVoices.pregenerateAll().catch(() => {});
      }
    }, 2500);
  }
  return targetWin;
}

function switchMode(nextMode, opts = {}) {
  const target = nextMode === 'pet' ? 'pet' : 'theater';
  if (win && !win.isDestroyed() && currentMode === target) {
    if (!win.isVisible()) win.show();
    if (win.isMinimized()) win.restore();
    win.focus();
    if (opts.openSettings) send('pet:command', { action: 'open-settings', page: opts.openSettings });
    return { ok: true, mode: currentMode };
  }
  modeSwitching = true;
  if (opts.openSettings) pendingOpenSettings = opts.openSettings;
  const oldWin = win;
  try {
    tts.clear();
    stopPetZoomTimers();
    petManager?.stopGazePolling();
    if (target !== 'pet') destroyPetInputWindow();
    createWindow(target);
    if (oldWin && !oldWin.isDestroyed()) {
      oldWin.destroy();
    }
  } finally {
    modeSwitching = false;
  }
  petManager?.refreshTray();
  return { ok: true, mode: currentMode };
}

function applyAutoStartPet(enabled) {
  const on = Boolean(enabled);
  if (testing) return { ok: true, enabled: on };
  const args = app.isPackaged ? ['--start-pet'] : [APP_ROOT, '--start-pet'];
  try {
    app.setLoginItemSettings({
      openAtLogin: on,
      path: process.execPath,
      args,
    });
    return { ok: true, enabled: on };
  } catch (err) {
    return { ok: false, enabled: false, error: err?.message || '设置开机自启动失败' };
  }
}

function quitApp() {
  quitting = true;
  stopPetZoomTimers();
  petManager?.dispose();
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.destroy();
  }
  app.quit();
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(Boolean(win && wc === win.webContents && permission === 'media' &&
      details.mediaTypes?.includes('audio') && !details.mediaTypes.includes('video')));
  });
  await config.initialize();
  tts.bind(send);
  petVoices = petVoicesMod.createPetVoiceCache({
    getUserDataDir: () => app.getPath('userData'),
    config,
    tts,
    send,
  });
  petManager = petManagerMod.createPetManager({
    getWin: () => win,
    getMode: () => currentMode,
    switchMode,
    resetPetBounds: async () => {
      const wa = screen.getPrimaryDisplay().workArea;
      const b = petManagerMod.computePetBounds({ workArea: wa, savedX: -1, savedY: -1, scale: petManagerMod.PET_DEFAULT_SCALE });
      if (win && !win.isDestroyed() && currentMode === 'pet') setPetBoundsLocked(win, b);
      await config.save({ ui: { pet_x: b.x, pet_y: b.y, pet_scale: b.scale } });
    },
    pregenerateVoices: () => petVoices?.pregenerateAll().catch(() => {}),
    zoomPet,
    setAutoStartPet: async (flag) => {
      const res = applyAutoStartPet(flag);
      if (res.ok) await config.save({ ui: { pet_autostart: Boolean(flag) } });
      return res;
    },
    toggleInputPill: (open) => togglePetInputWindow(open),
    hideInputPill: () => hidePetInputWindow(),
    isInputPillOpen: () => Boolean(petInputWin && !petInputWin.isDestroyed() && petInputWin.isVisible()),
    config,
    send,
    quitApp,
    testing,
  });
  const startInPet = !testing && (
    process.argv.includes('--start-pet') ||
    app.commandLine.hasSwitch('start-pet')
  );
  const startSilent = startInPet && Boolean(config.load().ui.pet_autostart_silent);
  createWindow(startInPet ? 'pet' : 'theater', { resetBounds: startInPet, silent: startSilent });
  petManager.initSystemIntegration();

  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(path.join(APP_ROOT, 'renderer', 'index.html')).href) {
      throw Error('不接受此页面的请求');
    }
    return fn(event, ...args);
  });

  handle('about:license', () => fs.readFileSync(path.join(APP_ROOT, 'LICENSE.md'), 'utf8'));
  handle('history:read', () => sessionBackup.read());
  handle('archive:state', (_,s)=>archive.describe(snapshot(s)));
  handle('archive:list', ()=>archive.list());
  handle('archive:trace', ()=>archive.trace);
  handle('archive:source', (_,id)=>archive.records.get(id)?.turns||[]);
  handle('archive:revise', (_,args)=>archive.revise(args));
  handle('archive:collect', (_,s,online,retry,firstLook)=>{
    cancelRecaps(s.id);
    return archive.collect(s,typeof online==='string'?online:false,retry===true,firstLook===true);
  });
  handle('archive:change', (_,args)=>{
    if(args.action==='profile')archive.saveProfile(args.value);

    else if(args.action==='addPlan')archive.addPlan(args.value);
    else if(args.action==='linked'){
      if(!args.id||!['missing','delete'].includes(args.value))throw Error('请核对会话');
      archive.unlink(args.id,args.value==='missing');
      cancelRecaps(args.id);
    }
    else if(args.action==='local')archive.setLocal(args.value);
    else if(args.action==='writer')archive.setWriter(args.value);
    else if(args.action==='restore')archive.restore(args.value);
    else {archive.change(args);cancelRecaps(args.id);}
    return archive.list();
  });
  handle('archive:sync', (_,s)=>{if(archive.records.has(s.id))archive.reconcile(snapshot(s));});
  handle('history:backup', (_ev, raw, seed) => {
    const ok=sessionBackup.checkpoint(raw,seed);
    if(seed&&archive.records.size){
      for(const s of JSON.parse(raw))if(archive.records.has(s.id))archive.reconcile(snapshot(s));
    }
    return ok;
  });
  handle('history:export', (_ev, raw, mode) => sessionBackup.saveCopy(win, raw, mode));
  handle('app:paths', () => {
    const modelInfo = require('./modelFiles').inspect(APP_ROOT,config.live2d);
    const audioDir = testing ? path.join(app.getPath('userData'),'audio') : path.join(APP_ROOT, 'assets', 'audio');
    const audioCatalog = { ambient: {}, bgm: [] };
    const AUDIO_EXT = /\.(mp3|ogg|wav|m4a|flac)$/i;
    try {
      for (const entry of fs.readdirSync(audioDir, { withFileTypes: true })) {
        if (entry.isFile() && AUDIO_EXT.test(entry.name)) {
          const base = entry.name.replace(AUDIO_EXT, '').toLowerCase();
          if (!Object.hasOwn(audioCatalog.ambient, base)) {
            audioCatalog.ambient[base] = pathToFileURL(path.join(audioDir, entry.name)).href;
          }
        }
      }
    } catch (_) {}
    try {
      const bgmDir = path.join(audioDir, 'bgm');
      for (const entry of fs.readdirSync(bgmDir, { withFileTypes: true })) {
        if (entry.isFile() && AUDIO_EXT.test(entry.name)) {
          const base = entry.name.replace(AUDIO_EXT, '');
          audioCatalog.bgm.push({
            id: base.toLowerCase(),
            name: base,
            url: pathToFileURL(path.join(bgmDir, entry.name)).href,
          });
        }
      }
      audioCatalog.bgm.sort((a, b) => a.name.localeCompare(b.name));
    } catch (_) {}

    return {
      runtimeReady: !modelInfo.missing.length,
      modelProblems: modelInfo.problems.length,
      vendorUrl: pathToFileURL(path.join(APP_ROOT, 'vendor')).href,
      models: modelInfo.models,
      scenes: scenes.getStageCatalog(path.join(APP_ROOT, 'assets', 'scenes')),
      audio: audioCatalog,
    };
  });

  handle('character:get', () => {
    const c = loadCharacter();
    return { id: c.id, name: c.name, greeting: c.greeting, greetingZh: c.greetingZh, live2d: config.live2d };
  });

  handle('settings:get', () => config.getSafePublic());
  handle('settings:save', (_ev, patch) => {
    const res = config.save(patch);
    Promise.resolve(res).then(() => {
      if (patch?.ui && win && !win.isDestroyed()) {
        if (currentMode === 'pet' && Object.hasOwn(patch.ui, 'pet_always_on_top')) {
          if (petManager?.applyAlwaysOnTop) petManager.applyAlwaysOnTop(win, Boolean(patch.ui.pet_always_on_top));
          else win.setAlwaysOnTop(Boolean(patch.ui.pet_always_on_top), 'screen-saver', 0);
        }
        if (Object.hasOwn(patch.ui, 'pet_gaze_global')) petManager?.syncGazePolling();
        if (Object.hasOwn(patch.ui, 'outfit') || Object.hasOwn(patch.ui, 'pet_power_save') || Object.hasOwn(patch.ui, 'pet_autostart_silent')) petManager?.refreshTray();
      }
    }).catch(() => {});
    return res;
  });

  // 桌宠模式与桌面感知 IPC
  const isTrustedSender = (event) => (
    win && !win.isDestroyed() &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    event.senderFrame.url === pathToFileURL(path.join(APP_ROOT, 'renderer', 'index.html')).href
  );

  handle('pet:set-mode', (_ev, mode) => switchMode(mode));
  handle('pet:ready', () => {
    petManager?.markReady();
    if (currentMode === 'pet') {
      if (petLastExtraZoom > 1.004) send('pet:command', { action: 'pet-zoom-extra', zoom: petLastExtraZoom });
      petManager?.syncToolbarPosition?.(win);
    }
    return { ok: true, mode: currentMode };
  });
  handle('pet:context-menu', () => { petManager?.popupContextMenu(); return { ok: true }; });
  handle('pet:toggle-input', (_ev, open) => togglePetInputWindow(open));
  handle('pet:save-bounds', async () => {
    if (!win || win.isDestroyed() || currentMode !== 'pet') return { ok: false };
    const b = win.getBounds();
    const scale = Math.round(petCurrentScale * 100) / 100;
    await config.save({ ui: { pet_x: b.x, pet_y: b.y, pet_scale: scale } });
    return { ok: true, x: b.x, y: b.y, scale };
  });
  handle('pet:zoom', (_ev, delta) => {
    const d = Number(delta);
    const dir = d === 0 ? 'reset' : (d < 0 ? 'in' : 'out');
    return zoomPet(dir);
  });
  handle('pet:voice-status', () => petVoices ? petVoices.getStatus() : { total: 0, ready: 0, generating: false, configured: false });
  handle('pet:voice-pregenerate', () => petVoices ? petVoices.pregenerateAll() : { total: 0, ready: 0, generating: false, configured: false });
  handle('pet:touch-voice', (_ev, id) => petVoices ? petVoices.getClip(id) : { cached: false });
  handle('pet:set-always-on-top', async (_ev, flag) => {
    const val = Boolean(flag);
    await config.save({ ui: { pet_always_on_top: val } });
    if (win && !win.isDestroyed() && currentMode === 'pet') {
      if (petManager?.applyAlwaysOnTop) petManager.applyAlwaysOnTop(win, val);
      else win.setAlwaysOnTop(val, 'screen-saver', 0);
    }
    petManager?.refreshTray();
    return { ok: true, alwaysOnTop: val };
  });
  handle('pet:set-autostart', async (_ev, flag) => {
    const val = Boolean(flag);
    const res = applyAutoStartPet(val);
    if (!res.ok) return res;
    await config.save({ ui: { pet_autostart: val } });
    petManager?.refreshTray();
    return res;
  });
  handle('pet:set-shortcuts', async (_ev, patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, error: '无效的快捷键参数' };
    }
    const updates = {};
    for (const key of petManagerMod.SHORTCUT_KEYS) {
      if (!Object.hasOwn(patch, key)) continue;
      const isGlobal = petManagerMod.GLOBAL_SHORTCUT_KEYS.includes(key);
      const norm = petManagerMod.normalizeShortcut(String(patch[key] ?? ''), { isGlobal });
      if (norm === null) {
        return { ok: false, error: '请使用带 Ctrl / Alt / Win 的组合键，或单独使用 F1–F12 功能键' };
      }
      updates[key] = norm;
    }
    if (!Object.keys(updates).length) {
      return { ok: true, failed: [], ui: config.getSafePublic().ui };
    }
    const curUi = config.load().ui || {};
    const merged = {};
    for (const key of petManagerMod.SHORTCUT_KEYS) {
      const val = Object.hasOwn(updates, key)
        ? updates[key]
        : (typeof curUi[key] === 'string' ? curUi[key] : petManagerMod.DEFAULT_SHORTCUTS[key]);
      merged[key] = val;
    }
    const seen = new Map();
    for (const key of petManagerMod.SHORTCUT_KEYS) {
      const sc = merged[key];
      if (!sc) continue;
      if (seen.has(sc)) {
        return { ok: false, error: `快捷键 ${sc} 与其他功能冲突，请更换或先清空原快捷键` };
      }
      seen.set(sc, key);
    }
    await config.save({ ui: updates });
    const reg = petManager?.applyGlobalShortcuts?.() || { ok: true, failed: [] };
    petManager?.refreshTray?.();
    return { ok: true, failed: reg.failed || [], ui: config.getSafePublic().ui };
  });
  handle('pet:set-gaze-global', async (_ev, flag) => {
    const val = Boolean(flag);
    await config.save({ ui: { pet_gaze_global: val } });
    petManager?.syncGazePolling();
    petManager?.refreshTray();
    return { ok: true, gazeGlobal: val };
  });
  handle('pet:active-window', () => desktopContext.getActiveWindowInfo());
  handle('pet:capture-screen', (_ev, opts) => desktopContext.captureScreenJpeg({
    petWindow: currentMode === 'pet' && win && !win.isDestroyed() ? win : null,
    extraWindows: petInputWin && !petInputWin.isDestroyed() ? [petInputWin] : [],
    skipIfSensitive: Boolean(opts?.skipIfSensitive),
  }));

  ipcMain.on('pet:set-ignore-mouse', (event, ignore) => {
    if (!isTrustedSender(event) || currentMode !== 'pet') return;
    if (petManager?.applyRendererIgnore) {
      petManager.applyRendererIgnore(ignore);
      return;
    }
    try {
      const ig = Boolean(ignore);
      win.setIgnoreMouseEvents(ig, ig ? { forward: true } : undefined);
    } catch (_) {}
  });

  ipcMain.on('pet:update-layout', (event, rect) => {
    if (!isTrustedSender(event) || currentMode !== 'pet') return;
    petManager?.setBodyRect?.(rect);
  });

  ipcMain.on('pet:drag-start', (event) => {
    if (!isTrustedSender(event) || currentMode !== 'pet') return;
    try {
      const cur = win.getBounds();
      petDragOrigin = { cursor: screen.getCursorScreenPoint(), winX: cur.x, winY: cur.y, lastX: cur.x, lastY: cur.y };
    } catch (_) {}
  });

  ipcMain.on('pet:drag-move', (event) => {
    if (!isTrustedSender(event) || currentMode !== 'pet' || !petDragOrigin) return;
    try {
      const now = screen.getCursorScreenPoint();
      const nx = Math.round(petDragOrigin.winX + (now.x - petDragOrigin.cursor.x));
      const ny = Math.round(petDragOrigin.winY + (now.y - petDragOrigin.cursor.y));
      if (nx === petDragOrigin.lastX && ny === petDragOrigin.lastY) return;
      petDragOrigin.lastX = nx;
      petDragOrigin.lastY = ny;
      win.setPosition(nx, ny, false);
    } catch (_) {}
  });

  ipcMain.on('pet:drag-end', (event) => {
    if (!isTrustedSender(event)) return;
    petDragOrigin = null;
  });

  const isTrustedInputSender = (event) => (
    petInputWin && !petInputWin.isDestroyed() && event.sender === petInputWin.webContents
  );
  ipcMain.on('pet-input:close', (event) => {
    if (!isTrustedInputSender(event)) return;
    hidePetInputWindow();
  });
  ipcMain.on('pet-input:submit', (event, text) => {
    if (!isTrustedInputSender(event)) return;
    hidePetInputWindow();
    const clean = String(text || '').trim();
    if (clean) send('pet:command', { action: 'send-text', text: clean });
  });
  ipcMain.on('pet-input:vision', (event, prompt) => {
    if (!isTrustedInputSender(event)) return;
    hidePetInputWindow();
    send('pet:command', { action: 'vision', prompt: String(prompt || '').trim() });
  });
  ipcMain.on('pet-input:voice', (event) => {
    if (!isTrustedInputSender(event)) return;
    hidePetInputWindow();
    send('pet:command', { action: 'toggle-mic' });
  });

  ipcMain.on('pet:move-window', (event, coords) => {
    if (!isTrustedSender(event) || currentMode !== 'pet') return;
    const x = Math.round(Number(coords?.x));
    const y = Math.round(Number(coords?.y));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    try {
      win.setPosition(x, y, false);
    } catch (_) {}
  });

  // 记忆管理 IPC
  handle('memory:list', () => memories.load());
  function invalidatePersonal(previous){
    memGen++;
    archive.trace=null;
    if(previous?.source.sessionId)cancelRecaps(previous.source.sessionId);
    for(const q of queues.values()){
      q.invalid??=new Set();
      for(const turn of [...q.inFlight||[],...q.turns]){
        if(turn.role==='user'&&(turn.turnId===previous?.source.turnId||
          previous&&memories.normalizeMemory(turn.content.slice(0,90))===previous.m))q.invalid.add(turn.turnId);
      }
    }
  }
  handle('memory:edit',(_,data)=>{
    const previous=memories.load().find(x=>x.id===data.id);
    const list=memories.edit(data);
    invalidatePersonal(previous);
    publishMemories(list);
  });
  handle('memory:pause',(_,data)=>{
    const previous=memories.load().find(x=>x.id===data.id);
    const list=memories.pause(data);
    invalidatePersonal(previous);
    publishMemories(list);
  });
  handle('memory:restore',()=>{
    const list=memories.restore();
    memGen++;
    publishMemories(list);
  });
  handle('memory:add', async (_ev, { text, tidy = true }) => {
    const generation = memGen;
    let content = String(text || '').trim();
    if (!content) return memories.load();
    const hasTidyKey = llm.canCollect();
    if (tidy && hasTidyKey) {
      const controller = new AbortController();
      tidyJobs.add(controller);
      try {
        const rewritten = (await llm.tidyMemory(content, controller.signal)).trim();
        if (rewritten) content = rewritten;
      } catch (_) {} finally { tidyJobs.delete(controller); }
    }
    if (generation !== memGen) return null;
    const norm = memories.normalizeMemory(content);
    const updated = memories.append([norm], { pin: true,source:{kind:'manual',original:text} });
    publishMemories(updated);
    return updated;
  });
  handle('memory:undo-pin', (_ev, replyId) => {
    if (!undoPin || undoPin.replyId !== replyId) return false;
    const current = memories.load();
    if (JSON.stringify(current) !== JSON.stringify(undoPin.saved)) {
      publishMemories(current);
      return false;
    }
    const restored = memories.save(undoPin.previous);
    memGen++;
    publishMemories(restored);
    return true;
  });
  handle('memory:remove', (_ev, text) => {
    const previous=memories.load().find(x=>x.m===text);
    const updated = memories.remove(text, { allowPin: true });
    invalidatePersonal(previous);
    publishMemories(updated);
    return updated;
  });
  handle('memory:clear', () => {
    const updated = memories.clear();
    archive.trace=null;
    memGen++;
    clearGeneration++;
    for (const id of queues.keys()) forgetQueue(id);
    for (const job of tidyJobs) job.abort();
    publishMemories(updated);
    return updated;
  });

  // 对话语音与 ASR
  handle('tts:stop', () => { tts.clear(); return { ok: true, epoch: tts.status().epoch }; });
  handle('tts:played', (_ev, payload) => { tts.notifyPlayed(payload); return { ok: true }; });
  function discardTurn({ sessionId, turnId, replyId },preservePreference=false) {
    cancelRecaps(sessionId);
    if(turnId){
      if(awaitingSave.get(sessionId)?.key===turnId)awaitingSave.delete(sessionId);
      archive.discardObservation(sessionId,turnId);
      const kept=preservePreference?null:memories.discard(sessionId,turnId);
      if(kept){memGen++;publishMemories(kept);}
    }
    if (replyId) transAbortCtrls.get(replyId)?.abort();
    const q = queues.get(sessionId);
    if (!q || !turnId) return;
    if (q.inFlight?.some(m => m.turnId === turnId)) {
      // Invalidate the old worker and retain only unaffected turns for the next batch.
      q.controller?.abort();
      queues.set(sessionId, { turns: [...q.inFlight, ...q.turns].filter(m => m.turnId !== turnId), running: false });
    } else {
      q.turns = q.turns.filter(m => m.turnId !== turnId);
    }
  }
  handle('chat:discard', (_ev, data) => discardTurn(data));
  function observeSaved(turn){
    if(!turn||turn.generation!==clearGeneration)return;
    archive.observe(turn);
    if(!llm.canCollect())return;
    const updated=memories.observe(turn);
    if(updated){memGen++;publishMemories(updated);}
  }
  // The renderer acknowledges only a successful history write. Do not scan
  // previously saved chats at launch or process translations a second time.
  handle('chat:remember',(_, {sessionId,replyId})=>{
    const turn=awaitingSave.get(sessionId);
    if(!turn||turn.replyId!==replyId)return;
    awaitingSave.delete(sessionId);
    observeSaved(turn);
  });
  // No queue changes while the renderer previews a replacement or waits for its final translation.
  let pendingRetry;
  function cancelRetry() {
    if (!pendingRetry) return;
    transAbortCtrls.get(pendingRetry.replyId)?.abort();
    pendingRetry = null;
  }
  handle('chat:commit-retry', (_ev, { sessionId, turnId, replyId }) => {
    const candidate = pendingRetry;
    if (!candidate || candidate.sessionId !== sessionId || candidate.turnId !== turnId ||
        candidate.replyId !== replyId) return false;
    pendingRetry = null;
    // Include a failed first attempt that finally succeeded, but never recreate cleared turns.
    const q = queues.get(sessionId);
    const eligible = turnId && q && (q.lastAttempt === turnId || q.turns.some(m => m.turnId === turnId));
    discardTurn({ sessionId, turnId, replyId: candidate.previousReplyId },candidate.extract);
    if (eligible && candidate.extract && candidate.generation === clearGeneration) {
      observeSaved(candidate.observation);
      maybeExtractMemories(sessionId, turnId, candidate.userText, candidate.clean,candidate.revision+1).catch(() => {});
    }
    return true;
  });
  handle('session:forget', (_ev, id) => {
    cancelRecaps(id, true);
    forgetQueue(id);
    const kept=memories.discard(id);
    if(kept){memGen++;publishMemories(kept);}
  });
  handle('asr:abort', () => { asrController?.abort(); });
  handle('asr:transcribe', async (_ev, wavBuf) => {
    const buf = Buffer.isBuffer(wavBuf)
      ? wavBuf
      : Buffer.from(wavBuf instanceof ArrayBuffer ? new Uint8Array(wavBuf) : wavBuf);
    asrController?.abort();
    const ac = asrController = new AbortController();
    try { return await asr.transcribe(buf, ac.signal); }
    catch (_) { throw Error(ac.signal.aborted ? '已取消转写' : '转写失败，请检查录音和服务设置'); }
    finally { if (asrController === ac) asrController = null; }
  });

  // 会话梗概 IPC
  handle('chat:recap', async (_ev, messages, link = {}) => {
    if(archive.blocksRecap(link.sourceId)||memories.blocksRecap(link.sourceId))return '';
    const job = {sourceId:link.sourceId, targetId:link.targetId, controller:new AbortController()};
    recapJobs.add(job);
    try {
      const note = await llm.recapSession(messages, job.controller.signal);
      return job.controller.signal.aborted ? '' : note;
    } catch (_) { return ''; }
    finally { recapJobs.delete(job); }
  });

  handle('chat:abort', () => {
    cancelRetry();
    if (chatAbortCtrl) { chatAbortCtrl.abort(); chatAbortCtrl = null; }
    tts.clear();
    return { ok: true };
  });

  handle('chat:send', async (_ev, { history, sessionId, turnId, input, image, forceSearch, replyId, retry, scene, sceneRequest, lighting, outfit, recap, recapSource, revision=0, voice = true, stageAside = true, story, desktopContext: desktopCtx }) => {
    cancelRetry();
    const generation = clearGeneration;
    if (chatAbortCtrl) chatAbortCtrl.abort();
    const ac = new AbortController();
    chatAbortCtrl = ac;
    const voiceEpoch = tts.status().epoch;
    const emit = (ch, data) => { if (!ac.signal.aborted) send(ch, { ...data, replyId }); };

    try {
      // 显式「记住：xxx」指令立即永久入库 📌
      const lastUser = [...(history || [])].reverse().find((m) => m.role === 'user');
      const userText = String(input ?? lastUser?.content ?? '').trim();
      const command = image ? null : memoryCommand.parse(userText);
      if (!retry && !command && !image && !forceSearch && turnId) queueFor(sessionId).lastAttempt = turnId;
      const explicitMemory = handleMemoryCommand(command, retry, replyId, sessionId,turnId,userText);
      try{if(archive.blocksRecap(recapSource)||memories.blocksRecap(recapSource))recap='';}catch{recap='';}
      if (!retry && command?.action === 'review') {
        emit('chat:progress', { memorySuggestion:command.value });
      }

      // A failed turn can leave consecutive user messages joined by newlines.
      // Only the newly submitted lines may establish a new arrival.
      const sceneRule = !retry && !image && !forceSearch && !command &&
        ['current','continuation'].includes(sceneRequest) && ['auto','ask'].includes(config.load().ui.follow_scene) &&
        sceneReply.instruction(scene, sceneRequest === 'continuation' && history.at(-2)?.role === 'assistant',
          lastUser?.content === userText ? 0 : userText.split('\n').length);
      const {msgs,guard} = buildMessages(history, { scene, lighting, outfit, recap, explicitMemory, stageAside, sceneRule,
        input:userText, session:sessionId, story, external:!!(image||forceSearch||command), desktopCtx });
      const { info, notice, directImage } = command?.action === 'pin' ? { info: {} } : await contextTools.prepare({
        text: userText, image, forceSearch, signal: ac.signal,
        progress: message => emit('chat:progress', { message }),
      });
      ac.signal.throwIfAborted();
      if (retry && forceSearch && !info.results?.length) throw Error('本轮未得到检索资料');
      contextTools.inject(msgs, info, directImage);
      if (notice) emit('chat:progress', { message: notice, notice });
      const preview = delivery.stream(delta => emit('chat:delta', { delta }));
      let languageRetries = 0, rewriteAttempted = false;
      let draft = sceneReply.read(await llm.chatStream(msgs, preview, ac.signal, guard));

      const needsLanguageRetry = (sp) => {
        if (sp.spokenClean && looksChineseText(sp.spokenClean)) return true;
        if (stageAside && sp.asideJa && looksChineseText(sp.asideJa)) return true;
        return false;
      };
      let split = splitStageAsides(delivery.checked(fixStraySimplified(draft.text)), stageAside);
      for (let retry = 0; retry < 2 && needsLanguageRetry(split) && !ac.signal.aborted; retry++) {
        languageRetries++;
        emit('chat:progress', {message:'正在校对日语…'});
        const retryMsgs = [
          ...msgs.slice(0,-1),
          { role: 'system', content: '【緊急修正】直前の出力に中国語または簡体字が混入した。中国語の引用や括弧内の注釈も含め、必ず自然な日本語口語（ひらがな・カタカナ・日本の新字体）だけで書き直せ。' },
          msgs.at(-1),
        ];
        draft = sceneReply.read(await llm.complete(retryMsgs, { guard, temperature: 0.35, effort: 'low' }, ac.signal));
        split = splitStageAsides(delivery.checked(fixStraySimplified(draft.text)), stageAside);
      }

      if (ac.signal.aborted) return { ok: false, aborted: true };
      if (!split.spokenClean || needsLanguageRetry(split)) throw Error('本轮未得到有效日语台词，请重试');
      // One optional rewrite on the same conversation route. Keep the validated draft on failure.
      if (dialogue.needsRewrite(draft.text, split.spokenClean, userText)) {
        rewriteAttempted = true;
        emit('chat:progress', {message:'正在调整措辞…'});
        const rewrite = { role: 'system', content: '【会話に戻る】今の相談に、そばに座って話すように日本語の二、三言で返して。率直な感想と具体的な考え一つで十分。見出し・箇条書き・記号による強調は省き、仕草は台詞に混ぜない。表情と微旁白の規則はそのまま。' };
        try {
          const revised = sceneReply.read(await llm.complete([...msgs.slice(0, -1), rewrite, msgs.at(-1)],
            { guard, temperature: 0.55, timeoutMs: 12000, effort: 'low' }, ac.signal));
          const candidate = splitStageAsides(delivery.checked(fixStraySimplified(revised.text)), stageAside);
          if (candidate.spokenClean && !needsLanguageRetry(candidate) &&
              !dialogue.needsRewrite(revised.text, candidate.spokenClean, userText)) {
            split = candidate;
            draft = revised;
          }
        } catch (_) {
          // A failed optional rewrite must not discard a usable answer.
        }
        if (ac.signal.aborted) return { ok: false, aborted: true };
      }
      const normalizedFull = delivery.forDisplay(split.normalizedFull);
      const clean = split.spokenClean;
      const asideJa = stageAside ? split.asideJa : '';
      const emoTags = [...String(normalizedFull || '').matchAll(EMO_RE)].map((m) => m[1].toLowerCase());
      const fallbackEmo = emoTags.length ? null : inferFallbackEmotion(clean, userText, asideJa);
      // 严守物理隔离：只把剥离括号与标签后的 spokenRaw 送入 TTS，Fish Audio 绝不会念出任何旁白括号或残留标签！
      const items = delivery.plan(buildTtsItems(split.spokenRaw));
      if (fallbackEmo && fallbackEmo !== 'neutral') {
        for (const it of items) {
          if (!it.emotion || it.emotion === 'neutral') it.emotion = fallbackEmo;
        }
      }
      // An empty trailing tag must not replace the last voiced intention.
      const firstEmotion = items[0]?.emotion || fallbackEmo || 'neutral';
      const finalEmotion = items.at(-1)?.emotion || firstEmotion;
      const extract = Boolean(!command && !image && !forceSearch && !info.results && !notice && userText && clean);
      const prior=history.at(-3),response=history.at(-2);
      const previous=prior?.role==='user'&&response?.role==='assistant'&&!prior.external&&!response.external?
        {user:prior.content,answer:stripEmo(response.content),key:prior.turnId}:undefined;
      const observation={generation,session:sessionId,key:turnId,replyId,user:userText,answer:clean,previous,revision:revision+(retry?1:0)};
      if(!retry&&extract&&turnId&&generation===clearGeneration&&queues.has(sessionId)){
        awaitingSave.set(sessionId,observation);
      }
      const willSpeak = Boolean(voice && tts.status().epoch === voiceEpoch && items.length && config.load().ui.voice_enabled && config.load().fish.api_key && config.load().fish.reference_id.trim());
      const pages = willSpeak ? dialogue.captions(items, clean) : [];
      const steps = willSpeak ? dialogue.playbackSteps(items, pages, split.cues) : [];
      emit('chat:done', { notice, full: normalizedFull, text: clean, asideJa, emotion: finalEmotion, firstEmotion, pages, steps,
        languageRetries, rewriteAttempted, sceneTag: sceneRule ? draft.tag : undefined,
        sceneNormalized: Boolean(sceneRule && draft.normalized),
        items: items.map(it => ({ text: it.text, emotion: it.emotion, beats: delivery.stageParts(it) })), willSpeak });
      // 生成阶段完成后立即解绑 chatAbortCtrl，避免续发/切会话/停音误杀已完成回复的后台翻译
      if (chatAbortCtrl === ac) chatAbortCtrl = null;

      // 翻译带两条上文，仅剥离角色旁白。
      const transContext = (history || [])
        .slice(-3)
        .map((m) => {
          const rawMsg = String(m.content || '');
          const cleaned = m.role === 'assistant'
            ? splitStageAsides(rawMsg, stageAside).spokenClean
            : stripEmo(rawMsg);
          return cleaned ? `${m.role === 'user' ? '对方' : '角色'}：${cleaned.slice(0, 110)}` : '';
        })
        .filter(Boolean)
        .join('\n');

      const transAc = new AbortController();
      transAbortCtrls.set(replyId, transAc);
      const emitTrans = (data) => { if (!transAc.signal.aborted) send('chat:translation', { ...data, replyId }); };

      let lastTransEmitAt = 0, sentParts = 0, sentNotes = 0, sentSpeech = false, sentFirst = false;
      const transText = dialogue.translationInput(clean, pages, willSpeak);
      const segmentCount = transText === clean && pages.length > 1 ? 0 : pages.length;
      const transPromise = (clean || asideJa)
        ? llm.translateReplyToZh(transText, asideJa, transAc.signal, data => {
          const now = Date.now();
          const partial = dialogue.translation(data, segmentCount, true, pages);
          const complete = partial.segments?.length || 0;
          const notes = partial.asideZh.split('／').length - 1;
          const first = partial.zh && !/^台词?$/.test(partial.zh);
          if (partial.zh && now - lastTransEmitAt < 45 && complete === sentParts &&
              notes === sentNotes && !(partial.speechComplete && !sentSpeech) && !(first && !sentFirst)) return;
          sentNotes = notes;
          sentSpeech ||= !!partial.speechComplete;
          sentFirst ||= !!first;
          lastTransEmitAt = now;
          sentParts = complete;
          emitTrans(partial);
        }, transContext)
          .then(({ zh, asideZh }) => {
            emitTrans(dialogue.translation({ zh, asideZh }, segmentCount, false, pages));
          })
          // 失败也要关闭流式状态，撤掉半截译文并回到原文。
          .catch(() => emitTrans({ zh: '', asideZh: '', streaming: false }))
        : Promise.resolve();

      if (willSpeak) {
        tts.clear();
        tts.hold({ replyId });
        for (const it of items) tts.enqueue(it.text, it.emotion, it.parts);
        tts.release();
      }

      transPromise.finally(() => {
        if (transAbortCtrls.get(replyId) === transAc) transAbortCtrls.delete(replyId);
      });

      // 非显式指令回合按节流异步提炼长期记忆
      if (retry) {
        pendingRetry = { sessionId, turnId, replyId, previousReplyId: retry.previousReplyId,
          userText, clean, extract, generation, revision, observation };
      } else if (extract && generation === clearGeneration) {
        maybeExtractMemories(sessionId, turnId, userText, clean,revision).catch(() => {});
      }

      return { ok: true, full: normalizedFull, text: clean, asideJa, emotion: firstEmotion };
    } catch (err) {
      if (chatAbortCtrl === ac) chatAbortCtrl = null;
      const raw = String(err?.message || '');
      const message = /^(请|识图失败|图片无效|记忆文件|本轮未得到|主对话引擎 API Key 未配置|DeepSeek API Key 未配置|LLM HTTP \d+$)/.test(raw)
        ? raw : '请求中断或响应异常，请检查模型、网络与服务设置';
      if (!ac.signal.aborted) emit('chat:error', { message });
      return { ok: false, error: message };
    }
  });
});

app.on('window-all-closed', () => {
  if (modeSwitching) return;
  clearTimeout(petAutoVoiceTimer);
  clearTimeout(petMoveSaveTimer);
  destroyPetInputWindow();
  petVoices?.cancel();
  petManager?.dispose();
  for (const job of recapJobs) job.controller.abort();
  for (const job of tidyJobs) job.abort();
  for (const id of queues.keys()) forgetQueue(id);
  asrController?.abort();
  if (chatAbortCtrl) { chatAbortCtrl.abort(); chatAbortCtrl = null; }
  for (const ac of transAbortCtrls.values()) { try { ac.abort(); } catch (_) {} }
  transAbortCtrls.clear();
  tts.clear();
  app.quit();
});
