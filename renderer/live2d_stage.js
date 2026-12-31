'use strict';
// Amadeus Community Live2D 剧场控制器：
window.StageL2D = (() => {
  const DEFAULT_EMO_EXPR = {};
  const DEFAULT_EMO_MOTION = {};

  // 情绪 → 垂手(false) / 抱胸(true) 自然倾向（带冷却，不覆盖用户手动切换）
  const EMO_ARMS_PREF = {
    thinking: true,
    serious: true,
    serious_speaking: true,
    angry: true,
    unhappy: true,
    smug: true,
    shy: true,
    tsundere: true,
    blush: true,
    flustered: true,
    soft_blush: false,
    smile: false,
    happy: false,
    joy: false,
    surprise: false,
    puzzled: false,
    sad: false,
    nod: false,
    wink: false,
    closed: false,
    glare: true,
    furious: true,
    frown: true,
    annoyed: true,
    irritated: true,
    argue: true,
    bashful: true,
    troubled: true,
    helpless: true,
    sleepy: false,
    laugh: false,
    gentle: false,
    downcast: false,
    grin: false,
    chuckle: false,
    shock: false,
    delighted: false,
    speechless: false,
    stunned: false,
    cheerful: false,
  };

  // 非标准近义词归一化（防止 AI 临时造词跌成面瘫，且不与 54 条正式标签冲突）
  const EMO_ALIAS = {
    embarrassed: 'bashful',
    embarrass: 'bashful',
    nervous: 'flustered',
    panic: 'flustered',
    panicked: 'flustered',
    fluster: 'flustered',
    love: 'soft_blush',
    loving: 'soft_blush',
    affection: 'soft_blush',
    affectionate: 'soft_blush',
    tender: 'gentle',
    warm: 'gentle',
    fond: 'soft_blush',
    soft: 'gentle',
    relieved: 'gentle',
    relief: 'gentle',
    excited: 'delighted',
    amazed: 'delighted',
    tease: 'smug',
    teasing: 'smug',
    playful: 'wink',
    mad: 'furious',
    defensive: 'argue',
    pout: 'tsundere',
    pouting: 'tsundere',
    stern: 'frown',
    focused: 'frown',
    confused: 'puzzled',
    curious: 'puzzled',
    question: 'puzzled',
    shocked: 'shock',
    startled: 'stunned',
    sigh: 'downcast',
    tired: 'sleepy',
    worried: 'troubled',
    awkward: 'troubled',
    apologetic: 'downcast',
    wry: 'helpless',
  };

  // 同情绪族反重复轮换池（仅在实时对话参数演技模式下、大模型重复输出粗粒度标签时启用）
  const EMO_VARIETY_POOLS = {
    smile: ['smile', 'gentle', 'chuckle', 'grin', 'nod'],
    happy: ['happy', 'cheerful', 'laugh', 'delighted', 'grin'],
    joy: ['joy', 'laugh', 'cheerful', 'delighted'],
    shy: ['shy', 'soft_blush', 'bashful', 'tsundere'],
    blush: ['blush', 'bashful', 'flustered', 'soft_blush'],
    thinking: ['thinking', 'frown', 'doubt', 'serious'],
    puzzled: ['puzzled', 'doubt', 'troubled', 'helpless'],
    surprise: ['surprise', 'shock', 'speechless', 'stunned'],
    angry: ['angry', 'argue', 'glare', 'irritated', 'furious'],
    unhappy: ['unhappy', 'annoyed', 'glare', 'frown', 'helpless'],
    sad: ['sad', 'downcast', 'troubled', 'closed'],
    serious: ['serious', 'serious_speaking', 'frown', 'argue'],
  };

  function resolveVariedEmotion(key, opts = {}) {
    if (opts.preview || opts.exact || opts.tone) return key;
    if (opts.continuation && key === state.lastRequestedEmo && state.activeEmoTag) {
      return state.activeEmoTag;
    }
    let chosen = key;
    if (Object.hasOwn(EMO_VARIETY_POOLS, key)) {
      const recent = state.recentEmos.slice(-3);
      if (recent.includes(key)) {
        const pool = EMO_VARIETY_POOLS[key];
        const start = (state.poolCursor[key] || 0) % pool.length;
        let pickIdx = (start + 1) % pool.length;
        for (let i = 0; i < pool.length; i++) {
          const idx = (start + i) % pool.length;
          if (!recent.includes(pool[idx])) {
            pickIdx = idx;
            break;
          }
        }
        chosen = pool[pickIdx];
        state.poolCursor[key] = (pickIdx + 1) % pool.length;
      }
    }
    state.recentEmos.push(chosen);
    if (state.recentEmos.length > 6) state.recentEmos.shift();
    state.lastRequestedEmo = key;
    return chosen;
  }

  function normalizeEmotionTag(raw) {
    const k = String(raw || 'neutral').trim().toLowerCase().replace(/[\s-]+/g, '_');
    return Object.hasOwn(EMO_ALIAS, k) ? EMO_ALIAS[k] : k;
  }

  const MOTION_DURATIONS = [];
  const EXPR_META = Object.create(null);
  const POSE_KEYS = ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamBodyAngleX', 'ParamBodyAngleY', 'ParamBodyAngleZ', 'ParamEyeBallX', 'ParamEyeBallY'];
  const EXPR_POSE_DELTA = Object.create(null);

  function zeroPoseMap() {
    const o = {};
    for (const k of POSE_KEYS) o[k] = 0;
    return o;
  }

  const state = {
    app: null,
    model: null,
    paths: null,
    canvas: null,
    holder: null,
    emoExprMap: { ...DEFAULT_EMO_EXPR },
    emoMotionMap: { ...DEFAULT_EMO_MOTION },
    onArmsChange: null,
    outfit: 'normal',
    camera: 'bust',
    zoomFactor: 1.0,
    panX: 0,
    panY: 0,
    camTween: null, // 平滑运镜补间：{ token, startAt, durationMs, from: { scale, x, y }, camera, zoomFactor, panX, panY }
    camTweenToken: 0,
    hasAppliedCamera: false,
    armsCrossed: false,
    renderedArmPose: 0.0,
    armTrans: null,
    manualArmLockUntil: 0,
    lastAutoArmAt: 0,
    mouseEnabled: true,
    petMode: false,
    activeExpr: null,
    activeEmoTag: 'neutral',
    recentEmos: [],
    poolCursor: Object.create(null),
    lastRequestedEmo: '',
    exprOffset: zeroPoseMap(), // 表情切换头身微倾平滑过渡抵消量
    activeOneShotUntil: 0,
    lastMotionIdx: null,
    lastMotionAt: -Infinity,
    bindings: {},
    lips: {},
    newTurnPending: false,
    turnStartExpr: undefined,
    pendingBlinkAt: 0,
    mouseBlend: 1.0,
    loadToken: 0,

    // 低延迟眼动主导鼠标跟随
    ptrTargetX: 0,
    ptrTargetY: 0,
    ptrSmoothX: 0,
    ptrSmoothY: 0,

    // 待机自然微扫视（Micro-saccade）
    saccadeTargetX: 0,
    saccadeTargetY: 0,
    saccadeSmoothX: 0,
    saccadeSmoothY: 0,
    saccadeNextAt: performance.now() + 2200,

    // Amadeus 拟口型 × 停顿闸门 + 说话伴随微律动
    speaking: false,
    betweenClips: false,
    mouth: 0,
    gate: 1,
    lipBlend: 0,
    lastShape: null,
    speakFollowWeight: 0.65,
    talkGain: 0,
    mouthLevelFn: null,
    recover: null,
    linkCues: false,
    cue: null,
    manualFace: false,
    pointerAt: 0,
    headX: 0,
    headY: 0,

    // E-mote 自然眨眼（55ms 闭 / 25ms 停 / 65ms 开）
    blinkNextAt: performance.now() + 2600,
    blinkStartAt: 0,
    blinkActive: false,
    lastTickMs: performance.now(),
  };

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('无法加载 Live2D 本地依赖: ' + src));
      document.head.appendChild(s);
    });
  }

  async function init(paths, canvasEl, holderEl, opts = {}) {
    state.paths = paths;
    state.canvas = canvasEl;
    state.holder = holderEl;
    state.mouthLevelFn = opts.getMouthLevel || null;
    state.onArmsChange = typeof opts.onArmsChange === 'function' ? opts.onArmsChange : null;
    state.onCanvasTap = typeof opts.onCanvasTap === 'function' ? opts.onCanvasTap : null;
    state.petMode = Boolean(opts.petMode);

    // 优先采用当前角色的 Live2D 配置中定义的表情与动作映射
    const charL2d = opts.character?.live2d || {};
    state.bindings=charL2d;
    if (opts.parameterActing) setParameterActing(true);
    state.lips={rate:1,gain:1,threshold:0.018,...charL2d.lip_sync};
    if (charL2d && charL2d.expressions && typeof charL2d.expressions === 'object') {
      state.emoExprMap = { ...DEFAULT_EMO_EXPR, ...charL2d.expressions };
    }
    if (charL2d && charL2d.motions && typeof charL2d.motions === 'object') {
      state.emoMotionMap = { ...DEFAULT_EMO_MOTION, ...charL2d.motions };
    }
    for (const key of ['closed','wink']) {
      const name=state.emoExprMap[key];
      if (name) EXPR_META[name]={skipBlink:true};
    }
    for(const name of charL2d.skip_blink||[])EXPR_META[name]={skipBlink:true};
    for (const [name,values] of Object.entries(charL2d?.expression_offsets||{})) {
      EXPR_POSE_DELTA[name]=Object.fromEntries(POSE_KEYS.filter(k=>Number.isFinite(values?.[k])).map(k=>[k,values[k]]));
    }
    for (const [index,ms] of Object.entries(charL2d?.motion_durations||{})) {
      if (/^\d{1,4}$/.test(index) && Number.isFinite(ms)) MOTION_DURATIONS[index]=clamp(ms,100,30000);
    }
    if (opts.camera) state.camera = opts.camera;

    await loadScript(paths.vendorUrl + '/live2dcubismcore.min.js');
    await loadScript(paths.vendorUrl + '/pixi.min.js');
    await loadScript(paths.vendorUrl + '/cubism4.min.js');
    if (!window.PIXI || !window.PIXI.live2d) throw new Error('Live2D Cubism4 引擎未正确加载');

    window.PIXI = PIXI;
    PIXI.live2d.Live2DModel.registerTicker(PIXI.Ticker);

    state.app = new PIXI.Application({
      view: canvasEl,
      resizeTo: holderEl,
      transparent: true,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      preserveDrawingBuffer: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });

    new ResizeObserver(() => {
      if (!state.app) return;
      state.lastActiveAt = performance.now();
      state.app.resize();
      if (!state.camTween) applyCameraImmediate();
      try { state.app.render(); } catch (_) {}
    }).observe(holderEl);

    bindPointerEvents(canvasEl);
    setPowerSave(Boolean(opts.powerSave));

    state.app.ticker.add(() => tick());
    const initOutfit = opts.outfit || (charL2d && charL2d.default_outfit) || 'normal';
    await loadOutfit(initOutfit);
  }

  function computeCameraPose(mode, zoomFactor, panX, panY) {
    if (!state.app || !state.model) return null;
    const sw = state.holder.clientWidth || 960;
    const sh = state.holder.clientHeight || 720;
    const mw = state.model.internalModel.width || 1500;
    const mh = state.model.internalModel.height || 4926;

    let baseScale, baseY;
    if (mode === 'pet') {
      // 方案 A 智能桌宠构图：常规尺寸预留 ~118px 气泡空间；放大至接近全屏时收敛顶部无效留白，让本体铺满屏幕高度
      const targetHeadTop = sh <= 380
        ? sh * 0.327
        : Math.min(sh * 0.327, Math.max(88, 118 - (sh - 380) * 0.04));
      const bodySpan = 0.431;
      baseScale = Math.min((sh - targetHeadTop) / (bodySpan * mh), (sw * 1.12) / mw);
      baseY = targetHeadTop + mh * baseScale * 0.415;
    } else if (mode === 'closeup') {
      baseScale = Math.min((sw * 1.45) / mw, (sh * 2.75) / mh);
      baseY = sh * 0.42 + mh * baseScale * 0.305;
    } else if (mode === 'full') {
      baseScale = Math.min((sw * 0.88) / mw, (sh * 0.94) / mh);
      baseY = sh * 0.51;
    } else {
      // bust 半身剧场黄金取景：眉眼清晰且不遮挡房间桌面细节
      baseScale = Math.min((sw * 1.15) / mw, (sh * 2.08) / mh);
      baseY = sh * 0.46 + mh * baseScale * 0.252;
    }

    // Keep the face in the close-up while zooming. The model origin is at half height.
    const focus = mode === 'closeup' ? .32 : mode === 'full' ? .5 : mode === 'pet' ? .36 : .34;
    baseY += (baseY - sh * focus) * (zoomFactor - 1);
    const finalScale = baseScale * zoomFactor;
    if (mode === 'pet') {
      // Hair crown sits 0.415 * mh * finalScale above model center -> guarantee >= 16px top margin so head is NEVER sliced!
      const minBaseY = 16 + mh * finalScale * 0.415;
      if (baseY < minBaseY) baseY = minBaseY;
    }
    return {
      scale: finalScale,
      x: sw * 0.5 + panX,
      y: baseY + panY,
      baseScale,
      baseX: sw * 0.5,
      baseY,
    };
  }

  function applyCameraImmediate() {
    const pose = computeCameraPose(state.camera, state.zoomFactor, state.panX, state.panY);
    if (!pose || !state.model) return;
    state.model.anchor.set(0.5, 0.5);
    state.model.scale.set(pose.scale);
    state.model.x = pose.x;
    state.model.y = pose.y;
    state.hasAppliedCamera = true;
  }

  function cancelCameraTween(syncFromCurrent = false) {
    state.camTweenToken++;
    if (!state.camTween) return;
    state.camTween = null;
    if (syncFromCurrent && state.model) {
      const base = computeCameraPose(state.camera, 1.0, 0, 0);
      if (base && base.baseScale > 0) {
        state.zoomFactor = clamp(state.model.scale.x / base.baseScale, 0.45, 3.0);
        state.panX = state.model.x - base.baseX;
        state.panY = state.model.y - computeCameraPose(state.camera,state.zoomFactor,0,0).baseY;
      }
    }
  }

  function setCamera(mode, opts = {}) {
    const nextMode = ['bust', 'closeup', 'full', 'pet'].includes(mode) ? mode : state.camera;
    const nextZoom = Number.isFinite(opts.zoom) ? clamp(opts.zoom, 0.45, 3.0) : 1.0;
    const nextPanX = Number.isFinite(opts.panX) ? opts.panX : 0;
    const nextPanY = Number.isFinite(opts.panY) ? opts.panY : 0;
    const durationMs = Number.isFinite(opts.durationMs) ? Math.max(0, opts.durationMs) : 540;
    const instant = Boolean(opts.instant) || durationMs <= 16;

    const token = ++state.camTweenToken;
    const from = (state.model && state.hasAppliedCamera)
      ? { scale: state.model.scale.x, x: state.model.x, y: state.model.y }
      : null;

    state.camera = nextMode;
    state.zoomFactor = nextZoom;
    state.panX = nextPanX;
    state.panY = nextPanY;

    if (instant || !state.model || !from) {
      state.camTween = null;
      applyCameraImmediate();
      return;
    }

    const dest = computeCameraPose(nextMode, nextZoom, nextPanX, nextPanY);
    if (!dest) {
      state.camTween = null;
      return;
    }
    const unchanged = Math.abs(from.scale - dest.scale) < 1e-4 &&
      Math.abs(from.x - dest.x) < 0.5 &&
      Math.abs(from.y - dest.y) < 0.5;
    if (unchanged) {
      state.camTween = null;
      applyCameraImmediate();
      return;
    }

    state.camTween = {
      token,
      startAt: performance.now(),
      durationMs,
      from,
      camera: nextMode,
      zoomFactor: nextZoom,
      panX: nextPanX,
      panY: nextPanY,
    };
  }

  function triggerBlink(nowMs = performance.now()) {
    const meta = state.activeExpr ? EXPR_META[state.activeExpr] : null;
    if (meta && meta.skipBlink) return;
    if (!state.blinkActive) {
      state.blinkActive = true;
      state.blinkStartAt = nowMs;
    }
  }

  function setArms(crossed, opts = {}) {
    if(!state.bindings.parameters?.ParamArmPose)return;
    const next = !!crossed;
    const nowMs = performance.now();
    if (opts.manual !== false) {
      // 用户手动点按钮或台本显式指定姿态时，12s 内自动联动不反向覆盖
      state.manualArmLockUntil = nowMs + 12000;
    }
    const changed = next !== state.armsCrossed;
    state.armsCrossed = next;

    if (opts.instant || !state.model) {
      state.renderedArmPose = next ? 1.0 : 0.0;
      state.armTrans = null;
    } else if (changed || Math.abs(state.renderedArmPose - (next ? 1.0 : 0.0)) > 0.01) {

      state.armTrans = {
        startAt: nowMs,
        durationMs: 260,
        swapAt: 105,
        target: next ? 1.0 : 0.0,
        swapped: false,
      };
      state.pendingBlinkAt = nowMs + 28;
    }

    if (changed && state.onArmsChange) {
      try { state.onArmsChange(state.armsCrossed); } catch (_) {}
    }
  }

  function setMouseEnabled(on) {
    state.mouseEnabled = !!on;
    if (!on) {
      state.ptrTargetX = 0;
      state.ptrTargetY = 0;
    }
  }

  // Cubism's resetExpression clears playback but leaves currentExpression cached.
  // Preload without starting playback, then commit only the last request for this model.
  let expressionRequest = null;
  function setExpressionRaw(exprName) {
    const prevName = state.activeExpr;
    const nextName = exprName || null;
    if (prevName !== nextName) {
      const oldD = (prevName && EXPR_POSE_DELTA[prevName]) || {};
      const newD = (nextName && EXPR_POSE_DELTA[nextName]) || {};
      for (const k of POSE_KEYS) {
        state.exprOffset[k] += (oldD[k] || 0) - (newD[k] || 0);
      }
    }
    state.activeExpr = nextName;
    const model = state.model;
    if (!model) return;
    const em = model.internalModel.motionManager.expressionManager;
    if (!em) return;
    if (expressionRequest?.model === model && expressionRequest.name === nextName) return;
    const request = expressionRequest = { model, name: nextName };
    if (!nextName) {
      em.resetExpression();
      em.currentExpression = em.defaultExpression;
      return;
    }
    const index = em.getExpressionIndex(nextName);
    const current = () => expressionRequest === request && model === state.model && !em.destroyed;
    const failed = () => {
      if (!current()) return;
      expressionRequest = null;
      if (index >= 0 && em.expressions[index] === null) em.expressions[index] = undefined;
      setExpressionRaw(null);
    };
    if (index < 0) return failed();
    const commit = loaded => {
      if (!current()) return;
      if (!loaded) return failed();
      if (em.currentExpression === loaded) return;
      // Use the bundled manager's synchronous restore. setExpression would await a second load.
      em.resetExpression();
      em.currentExpression = loaded;
      em.restoreExpression();
    };
    if (em.expressions[index]) commit(em.expressions[index]);
    else em.loadExpression(index).then(commit).catch(failed);
  }

  function playMotion(value, opts = {}) {
    const spec=window.StageBindings.motion(value);
    const definitions=state.model?.internalModel.motionManager?.definitions;
    if(!spec || !definitions || !Object.hasOwn(definitions,spec.group) ||
        !definitions[spec.group]?.[spec.index])return;
    const nowMs=performance.now();
    const idle=Boolean(opts.idle);
    if(!idle && !opts.force && nowMs-state.lastMotionAt<1400)return;
    if(!idle){
      const ms=spec.duration_ms ?? (spec.group==='Default'?MOTION_DURATIONS[spec.index]:null) ?? 2000;
      state.activeOneShotUntil=nowMs+ms;
      state.lastMotionIdx=value;
      state.lastMotionAt=nowMs;
      if(value===state.emoMotionMap.nod)state.pendingBlinkAt=nowMs+220;
    }
    state.model.motion(spec.group,spec.index,idle?1:3).catch(()=>{});
  }

  // Numeric controls own only the bound axes. Never stack a baked face or a talk
  // motion on them. A model without the extension continues using the old path.
  function createActor() {
    return window.FaceActing.create({...state.bindings?.performance, slots:state.slots});
  }

  function setParameterActing(enabled) {
    if (Boolean(state.actor) === Boolean(enabled)) return;
    state.manualFace = false;
    state.pinned = false;
    state.cue = state.recover = state.track = state.shape = null;
    state.newTurnPending = false;
    state.gate = state.mouth = 0;
    setExpressionRaw(null);
    state.exprOffset = zeroPoseMap();
    state.actor = enabled ? createActor() : null;
    if (state.speaking) applyEmotionTag(state.activeEmoTag);
    else if (!enabled) playMotion(state.bindings?.idle_motion, {idle:true});
  }

  function previewParameter(id, code) {
    if (!state.actor || state.speaking) return false;
    state.cue = state.recover = null;
    const now = performance.now();
    state.pinned = Number.isInteger(id);
    if (state.pinned) state.actor.still(id, now);
    else {
      const [face, tone] = String(code || 'neutral').split('__');
      state.actor.start(face, tone, now);
      // Let a manual reaction decay like a short text-only turn.
      state.actor.end(now + 1200);
    }
    return true;
  }

  function prepareSpeech(item, buffer) {
    if (!state.actor || !state.model) return null;
    return window.SpeechShape.prepare(item, buffer, {
      ...state.lips, readings:state.bindings.performance?.readings
    });
  }

  function applyEmotionTag(tag, opts = {}) {
    if (state.pinned || (state.linkCues && state.manualFace)) return;
    // 上一句的余韵只属于原表情，新台词预览时立即取消。
    state.recover = null;
    const nowMs = performance.now();
    const key = normalizeEmotionTag(tag);
    const isPreview = Boolean(opts.preview);
    const prevExpr = state.activeExpr;
    const isFreshTurn = state.newTurnPending;
    const baseTurnExpr = isFreshTurn
      ? (state.turnStartExpr !== undefined ? state.turnStartExpr : prevExpr)
      : prevExpr;
    const prevEmo = state.activeEmoTag;
    if (!isPreview) {
      state.newTurnPending = false;
      state.turnStartExpr = undefined;
      state.activeEmoTag = key;
    }

    if (state.actor) {
      const effectiveKey = resolveVariedEmotion(key, opts);
      if (!isPreview) state.activeEmoTag = effectiveKey;
      state.actor.start(effectiveKey, opts.tone || '', nowMs, opts);
      return;
    }

    let expr = Object.prototype.hasOwnProperty.call(state.emoExprMap, key)
      ? state.emoExprMap[key]
      : null;
    let motion = Object.prototype.hasOwnProperty.call(state.emoMotionMap, key)
      ? state.emoMotionMap[key]
      : null;

    setExpressionRaw(expr);
    // 同表情新回合重触发时补一次自然轻眨眼增强活人感反馈
    if (!isPreview && expr && expr === baseTurnExpr && isFreshTurn) {
      state.pendingBlinkAt = nowMs + 40;
    }

    // 显式指定 arms 优先；否则按情绪倾向在冷却外自然联动垂手/抱胸
    if (typeof opts.arms === 'boolean') {
      setArms(opts.arms, { manual: true, instant: !!opts.instantArms });
    } else if (opts.autoArms !== false && Object.prototype.hasOwnProperty.call(EMO_ARMS_PREF, key)) {
      const pref = EMO_ARMS_PREF[key];
      if (pref !== state.armsCrossed && nowMs >= state.manualArmLockUntil && nowMs - state.lastAutoArmAt >= 4500) {
        state.lastAutoArmAt = nowMs;
        setArms(pref, { manual: false });
      }
    }

    if (motion != null && !opts.skipMotion) {
      // neutral 仅在说话中或明确要求时偶尔触发日常轻晃，避免纯归位时乱动
      if (key !== 'neutral' || opts.allowNeutralMotion) {
        // Repeating the same reaction does not require restarting the same large gesture.
        if (!(state.linkCues && isFreshTurn && expr === baseTurnExpr && state.lastMotionIdx === motion &&
            nowMs < state.activeOneShotUntil)) playMotion(motion, { force: !!opts.forceMotion || isFreshTurn });
      }
    }
  }

  function cueAside(note) {
    if (!state.linkCues || state.manualFace) return;
    const kind = window.StageCues.identify(note);
    const now = performance.now();
    if (!kind || (kind === 'nod' && ((state.lastMotionIdx !== state.emoMotionMap.neutral && now < state.activeOneShotUntil) || state.armTrans))) return;
    if (kind !== 'nod' && EXPR_META[state.activeExpr]?.skipBlink) return;
    state.cue = { kind, at:now };
  }

  function finishText(note) {
    if (state.actor) {
      if (!state.pinned) {
        cueAside(note);
        state.actor.end(performance.now());
      }
      return;
    }
    if (!state.linkCues || state.manualFace) return;
    cueAside(note);
    state.recover = { startAt:performance.now() + 2800 };
  }

  function cancelCues(resetFace = false) {
    state.cue = null;
    if (state.actor && resetFace && !state.pinned) {
      state.activeEmoTag = 'neutral';
      state.actor.start('neutral', '', performance.now());
    }
    if (!state.linkCues) return;
    state.pendingBlinkAt = 0;
    if (resetFace && !state.manualFace) {
      state.recover = null;
      state.newTurnPending = false;
      state.activeEmoTag = 'neutral';
      setExpressionRaw(null);
    }
  }

  function setSpeaking(on, emotionTag, opts = {}) {
    state.lastActiveAt = performance.now();
    const wasSpeaking = state.speaking;
    const continuing = wasSpeaking || Boolean(opts.continuation);
    state.speaking = !!on;
    if (state.actor) {
      state.track = on ? opts.track : null;
      state.shape = state.track?.() || null;
      state.voiceTone = state.shape?.tone || opts.tone || '';
      state.betweenClips = !on && !!opts.more;
      if (on) {
        applyEmotionTag(emotionTag || 'neutral', {tone:state.voiceTone, continuation:continuing});
      } else if (!opts.more && !state.pinned) {
        state.actor.end(performance.now());
        state.gate = 0;
        // Return warm eye contact right after finishing a spoken line
        state.saccadeTargetX = 0;
        state.saccadeTargetY = 0;
        state.saccadeNextAt = performance.now() + 2600;
      }
      return;
    }
    if (on) {
      state.recover = null;
      state.betweenClips = false;
      const normTag = emotionTag ? normalizeEmotionTag(emotionTag) : '';
      if (normTag) {
        // 长句连播中途遇到 neutral 分句时保留当前已激活表情，绝不把神态清空成面瘫
        const keepActiveExpr = continuing && normTag === 'neutral' && Boolean(state.activeExpr);
        if (keepActiveExpr) {
          if (performance.now() >= state.activeOneShotUntil) {
            playMotion(state.emoMotionMap.neutral);
          }
        } else {
          const emoChanged = normTag !== state.activeEmoTag;
          if (continuing && !emoChanged && !state.newTurnPending && !opts.forceMotion) return;
          applyEmotionTag(normTag, {
            skipMotion: !!opts.skipMotion,
            allowNeutralMotion: true,
            forceMotion: Boolean(opts.forceMotion) || (continuing && emoChanged),
          });
        }
      } else if (!wasSpeaking && performance.now() >= state.activeOneShotUntil) {
        playMotion(state.emoMotionMap.neutral);
      }
    } else if (wasSpeaking || state.betweenClips) {
      state.betweenClips = Boolean(opts.more);
      state.recover = opts.more || (state.linkCues && state.manualFace) ? null : { startAt: performance.now() + 2800 };
    }
  }

  function computeBlinkMul(nowMs) {
    const meta = state.activeExpr ? EXPR_META[state.activeExpr] : null;
    if (meta && meta.skipBlink) {
      state.blinkActive = false;
      return 1.0;
    }

    if (state.pendingBlinkAt > 0 && nowMs >= state.pendingBlinkAt) {
      state.pendingBlinkAt = 0;
      triggerBlink(nowMs);
    }

    if (!state.blinkActive) {
      // 仅在非剧烈惊讶期自动随机眨眼
      if (nowMs >= state.blinkNextAt && (nowMs >= state.activeOneShotUntil || state.lastMotionIdx !== state.emoMotionMap.surprise)) {
        state.blinkActive = true;
        state.blinkStartAt = nowMs;
      } else {
        return 1.0;
      }
    }
    const elapsed = (nowMs - state.blinkStartAt) / 1000;
    if (elapsed < 0.055) return 1.0 - elapsed / 0.055;
    if (elapsed < 0.080) return 0.0;
    if (elapsed < 0.145) return (elapsed - 0.080) / 0.065;
    state.blinkActive = false;
    state.blinkNextAt = nowMs + 2600 + Math.random() * 2900;
    return 1.0;
  }

  function syncTickerFps(nowMs) {
    if (!state.app?.ticker) return;
    let target = 0;
    if (state.powerSave) {
      const active = state.speaking || Boolean(state.camTween) ||
        (nowMs - (state.lastActiveAt || 0) < 2000) ||
        (nowMs - (state.pointerAt || 0) < 1400);
      target = active ? 45 : 24;
    }
    if (state.appliedMaxFps !== target) {
      state.appliedMaxFps = target;
      state.app.ticker.maxFPS = target;
    }
  }

  function setPowerSave(enabled) {
    state.powerSave = Boolean(enabled);
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('pet-power-save', state.powerSave);
    }
    syncTickerFps(performance.now());
  }

  function tick() {
    const nowMs = performance.now();
    syncTickerFps(nowMs);
    const dtSec = clamp((nowMs - state.lastTickMs) / 1000, 0.001, 0.05);
    state.lastTickMs = nowMs;

    // 电影感平滑运镜补间（带取消令牌防连续快切漂移，窗口缩放时自动贴合新目标坐标）
    if (state.camTween && state.model) {
      const tw = state.camTween;
      if (tw.token !== state.camTweenToken) {
        state.camTween = null;
      } else {
        const p = clamp((nowMs - tw.startAt) / tw.durationMs, 0, 1);
        const e = tw.durationMs >= 650
          ? (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2)
          : (1 - Math.pow(1 - p, 3));
        const dest = computeCameraPose(tw.camera, tw.zoomFactor, tw.panX, tw.panY);
        if (dest) {
          state.model.anchor.set(0.5, 0.5);
          state.model.scale.set(tw.from.scale + (dest.scale - tw.from.scale) * e);
          state.model.x = tw.from.x + (dest.x - tw.from.x) * e;
          state.model.y = tw.from.y + (dest.y - tw.from.y) * e;
        }
        if (p >= 1) state.camTween = null;
      }
    }

    // 鼠标平滑跟随（光标远离后柔和回中，避免突兀弹回）
    const follow = state.linkCues || state.actor ? Math.exp(-Math.max(0, nowMs - state.pointerAt - 2200) / 2200) : 1;
    const tx = state.mouseEnabled ? state.ptrTargetX * follow : 0;
    const ty = state.mouseEnabled ? state.ptrTargetY * follow : 0;
    const alpha = 1.0 - Math.exp(-15.0 * dtSec);
    state.ptrSmoothX += (tx - state.ptrSmoothX) * alpha;
    state.ptrSmoothY += (ty - state.ptrSmoothY) * alpha;
    const head = state.linkCues || state.actor ? 1 - Math.exp(-5.5 * dtSec) : 1;
    state.headX += (state.ptrSmoothX - state.headX) * head;
    state.headY += (state.ptrSmoothY - state.headY) * head;

    // 动作期间柔化鼠标权重而非硬切断（防止动作结束瞬间弹跳）
    const inOneShot = nowMs < state.activeOneShotUntil;
    const targetMouseBlend = inOneShot ? 0.22 : 1.0;
    state.mouseBlend += (targetMouseBlend - state.mouseBlend) * (1.0 - Math.exp(-9.0 * dtSec));
    const targetSpeakFollow = state.speaking ? 0.32 : 0.65;
    state.speakFollowWeight += (targetSpeakFollow - state.speakFollowWeight) * (1.0 - Math.exp(-3.5 * dtSec));

    // 表情切换头身微倾平滑衰减（~0.36s 电影感柔和转头，避免快速闪切）
    const exprDecay = Math.exp(-6.5 * dtSec);
    for (const k of POSE_KEYS) {
      if (Math.abs(state.exprOffset[k]) > 0.002) {
        state.exprOffset[k] *= exprDecay;
      } else {
        state.exprOffset[k] = 0;
      }
    }

    // 待机与说话自然微扫视（Micro-saccade：说话时更灵动、待机时柔和）
    if (nowMs >= state.saccadeNextAt) {
      const speaking = state.speaking;
      state.saccadeNextAt = nowMs + (speaking ? (950 + Math.random() * 1100) : (1900 + Math.random() * 2500));
      if (Math.random() < (speaking ? 0.34 : 0.30)) {
        state.saccadeTargetX = 0;
        state.saccadeTargetY = 0;
      } else {
        const rx = speaking ? 0.40 : 0.22;
        const ry = speaking ? 0.20 : 0.12;
        state.saccadeTargetX = (Math.random() * 2 - 1) * rx;
        state.saccadeTargetY = (Math.random() * 2 - 1) * ry;
      }
    }
    const sacK = 1.0 - Math.exp(-(state.speaking ? 15.0 : 12.0) * dtSec);
    state.saccadeSmoothX += (state.saccadeTargetX - state.saccadeSmoothX) * sacK;
    state.saccadeSmoothY += (state.saccadeTargetY - state.saccadeSmoothY) * sacK;
    if (state.saccadeTargetX === 0 && Math.abs(state.saccadeSmoothX) < 1e-4) state.saccadeSmoothX = 0;
    if (state.saccadeTargetY === 0 && Math.abs(state.saccadeSmoothY) < 1e-4) state.saccadeSmoothY = 0;

    // Amadeus 停顿闸门拟口型（非振幅驱动——静音归零、发声平滑节奏开合）
    let targetMouth = 0;
    let targetTalkGain = 0;
    if (state.speaking) {
      const t = nowMs / 1000;
      if (state.actor && state.track) {
        state.shape = state.track();
        if (state.shape?.voiced) state.lastShape = state.shape;
        if (!state.pinned && state.shape?.voiced && state.voiceTone !== state.shape.tone) {
          state.voiceTone = state.shape.tone;
          state.actor.start(state.activeEmoTag, state.voiceTone, nowMs, {continuation:true});
        }
      }
      const flap = state.shape?.open ?? (0.58 - 0.48 * Math.abs(Math.sin(t * 10.5 * state.lips.rate)));
      let gate = state.gate;
      if (typeof state.mouthLevelFn === 'function') {
        const lvl = state.mouthLevelFn();
        const targetGate = state.shape && !state.shape.voiced ? 0
          : lvl === null ? 1 : (lvl > state.lips.threshold ? 1 : 0);
        const gk = 1 - Math.exp(-(targetGate > gate ? 18 : 7) * dtSec);
        state.gate += (targetGate - state.gate) * gk;
        gate = state.gate;
      }
      targetMouth = clamp(flap * gate * state.lips.gain, 0, 1);
      // 说话伴随微律动：发声时充分展现，句间短停顿保留 30% 柔和余波不僵住
      targetTalkGain = (0.30 + 0.70 * gate) * (inOneShot ? 0.35 : 1.0);
    }
    const mk = 1 - Math.exp(-(state.speaking ? 22 : 14) * dtSec);
    state.mouth += (targetMouth - state.mouth) * mk;
    if (!state.speaking && state.mouth < 0.001) state.mouth = 0;
    const targetLipBlend = state.speaking ? (state.gate * (state.lips.gain || 1)) : 0;
    const lk = 1 - Math.exp(-(targetLipBlend > state.lipBlend ? 20 : 10) * dtSec);
    state.lipBlend += (targetLipBlend - state.lipBlend) * lk;
    if (!state.speaking && state.lipBlend < 0.001) {
      state.lipBlend = 0;
      if (state.mouth === 0) state.lastShape = null;
    }
    const tk = 1 - Math.exp(-(targetTalkGain > state.talkGain ? 6.5 : 3.2) * dtSec);
    state.talkGain += (targetTalkGain - state.talkGain) * tk;

    // 说话结束 2.8s 余韵后柔和降半格留余温（仅传统模式调用 expressionManager）
    if (state.recover && !state.recover.done && nowMs >= state.recover.startAt) {
      state.recover.done = true;
      state.recover = null;
      if (!state.actor) setExpressionRaw(null);
    }

    if (!state.actor && state.model && state.model.internalModel) {
      const mm = state.model.internalModel.motionManager;
      if (mm && mm.isFinished()) {
        if (state.speaking && nowMs - state.lastMotionAt >= 2600) {
          // 长句朗读中途动作播完后持续衔接温和情绪动作 / Talk_Sway，避免后半段僵住没神态
          const emoMotion = state.emoMotionMap[state.activeEmoTag];
          const nextIdx = (emoMotion != null && state.lastMotionIdx !== emoMotion)
            ? emoMotion : state.emoMotionMap.neutral;
          if(nextIdx!=null)playMotion(nextIdx, { force: true });
          else playMotion(state.bindings.idle_motion,{idle:true});
        } else {
          playMotion(state.bindings.idle_motion,{idle:true});
        }
      }
    }
  }

  async function loadOutfit(outfitKey) {
    const token = ++state.loadToken;
    const key = Object.hasOwn(state.paths.models, outfitKey) ? outfitKey : 'normal';
    const url = state.paths.models[key];
    const newModel = await PIXI.live2d.Live2DModel.from(url, { autoInteract: false });
    if (token !== state.loadToken) {
      newModel.destroy();
      return false;
    }
    if (state.model) {
      expressionRequest = null;
      state.app.stage.removeChild(state.model);
      state.model.destroy({ children: true, texture: false, baseTexture: false });
    }

    const core = window.StageBindings.bind(newModel.internalModel.coreModel,state.bindings);
    state.axes = core.available();
    if (state.slots !== core.slots) {
      state.slots = core.slots;
      state.pinned = false;
      if (state.actor) {
        state.actor = createActor();
        if (state.speaking) state.actor.start(state.activeEmoTag, state.voiceTone, performance.now());
      }
    }
    state.activeOneShotUntil=0;
    state.lastMotionIdx=null;
    state.lastMotionAt=-Infinity;
    if (newModel.internalModel.focusController) {
      newModel.internalModel.focusController.targetX = 0;
      newModel.internalModel.focusController.targetY = 0;
      newModel.internalModel.focusController.x = 0;
      newModel.internalModel.focusController.y = 0;
    }

    state.renderedArmPose = state.armsCrossed ? 1.0 : 0.0;
    state.armTrans = null;
    state.lastAutoArmAt = 0;
    state.exprOffset = zeroPoseMap();

    newModel.internalModel.on('beforeModelUpdate', () => {
      const nowMs = performance.now();
      const t = nowMs / 1000;

      // 1. 叠加表情切换平滑抵消量（消除 0-fade 头部瞬跳）
      const eo = state.exprOffset;
      let dAx = eo.ParamAngleX;
      let dAy = eo.ParamAngleY;
      let dAz = eo.ParamAngleZ;
      let dBx = eo.ParamBodyAngleX;
      let dBy = eo.ParamBodyAngleY;
      let dBz = eo.ParamBodyAngleZ;
      let dEx = eo.ParamEyeBallX;
      let dEy = eo.ParamEyeBallY;
      let dBreath = 0;

      // 2. 鼠标跟随（平滑权重，不与动作硬冲突）+ 待机微扫视
      const mb = state.mouseBlend;
      const sx = state.headX * mb;
      const sy = state.headY * mb;
      const mouseBusy = Math.abs(state.ptrSmoothX) > 0.25 || Math.abs(state.ptrSmoothY) > 0.25;
      const sacWeight = (mouseBusy ? 0.28 : 1.0) * mb;

      dEx += state.ptrSmoothX * mb * 0.85 + state.saccadeSmoothX * sacWeight;
      dEy += state.ptrSmoothY * mb * 0.65 + state.saccadeSmoothY * sacWeight;
      dAx += sx * 12.2;
      dAy += sy * 7.8;
      dAz += -sx * 4.4;
      dBx += sx * 2.5;
      dBy += sy * 1.4;

      // 3. 说话伴随头肩微律动（让开口说话自带真人语调节拍，告别站桩）
      if (state.talkGain > 0.005) {
        const g = state.talkGain;
        dAy += (-2.2 + 4.6 * Math.sin(t * 2.85) * Math.cos(t * 1.15)) * g;
        dAx += (3.8 * Math.sin(t * 1.65 + 0.7)) * g;
        dAz += (4.4 * Math.sin(t * 1.35 + 1.9)) * g;
        dBy += (1.6 * Math.sin(t * 2.85 - 0.35)) * g;
        dBz += (1.4 * Math.sin(t * 1.35 + 0.4)) * g;
        dBx += (1.2 * Math.sin(t * 1.65 + 0.2)) * g;
      }


      if (state.armTrans) {
        const tr = state.armTrans;
        const el = nowMs - tr.startAt;
        if (!tr.swapped && el >= tr.swapAt) {
          tr.swapped = true;
          state.renderedArmPose = tr.target;
        }
        if (el >= tr.durationMs) {
          state.renderedArmPose = tr.target;
          state.armTrans = null;
        } else {
          const p = clamp(el / tr.durationMs, 0, 1);
          const swapFrac = tr.swapAt / tr.durationMs;
          let dip;
          if (p <= swapFrac) {
            // 快速下沉借力
            dip = Math.sin((p / swapFrac) * Math.PI * 0.5);
          } else {
            // 柔和回弹带极微过冲
            const q = (p - swapFrac) / (1 - swapFrac);
            dip = Math.cos(q * Math.PI * 0.5) - 0.14 * Math.sin(q * Math.PI);
          }
          const dir = tr.target > 0.5 ? 1 : -1;
          dBy -= 6.8 * dip;
          dAy -= 5.8 * dip;
          dBz += 2.6 * dir * dip;
          dAz -= 4.5 * dir * dip;
          dBreath -= 0.22 * dip;
        }
      }

      if (state.actor) {
        const {values, locked, skipBlink} = state.actor.sample(nowMs);
        // Absolute destinations prevent drift even when the SDK reuses the last frame.
        if (!locked) {
          const follow = state.mouseBlend * state.speakFollowWeight;
          const ptrMag = Math.max(Math.abs(state.ptrSmoothX), Math.abs(state.ptrSmoothY));
          const sacW = 1.0 - 0.68 * clamp((ptrMag - 0.08) / 0.28, 0, 1);
          values.ParamEyeBallX = clamp(
            values.ParamEyeBallX + state.ptrSmoothX * follow * 1.1 + state.saccadeSmoothX * sacW,
            -1, 1
          );
          values.ParamEyeBallY = clamp(
            values.ParamEyeBallY + state.ptrSmoothY * follow * .85 + state.saccadeSmoothY * sacW,
            -1, 1
          );
          values.ParamAngleX += state.headX * follow * 16.5 + state.saccadeSmoothX * sacW * 4.5;
          values.ParamAngleY += state.headY * follow * 11.5 + state.saccadeSmoothY * sacW * 3.0;
          values.ParamAngleZ += -state.headX * follow * 6.2;
          // Calm, natural chest breathing (coupled via Rot_Breath_Lift) + subtle body follow
          const breath = 0.25 + 0.25 * Math.sin(t * 1.15);
          values.ParamBreath = clamp(breath + dBreath, 0, 1);
          values.ParamBodyAngleX = clamp(
            values.ParamBodyAngleX + state.headX * follow * 2.2 + 0.65 * Math.sin(t * 0.55),
            -10, 10
          );
          values.ParamBodyAngleY = clamp(
            values.ParamBodyAngleY + state.headY * follow * 0.9 + dBy * 0.35,
            -10, 10
          );
          values.ParamBodyAngleZ = clamp(
            values.ParamBodyAngleZ - state.headX * follow * 1.6 + 0.60 * Math.sin(t * 0.45 + 0.8),
            -10, 10
          );
          if (state.talkGain > 0.005) {
            const g = state.talkGain;
            const phrase = Math.sin(t * 2.85) * Math.cos(t * 1.15);
            const emphasis = Math.max(0, Math.sin(t * 3.7 + 0.4)) * state.gate;
            values.ParamAngleY += (-1.2 + 4.2 * phrase) * g;
            values.ParamAngleX += (4.4 * Math.sin(t * 1.65 + 0.7)) * g;
            values.ParamAngleZ += (4.6 * Math.sin(t * 1.35 + 1.9)) * g;
            values.ParamBodyAngleX = clamp(values.ParamBodyAngleX + 0.95 * Math.sin(t * 1.65 + 0.2) * g, -10, 10);
            values.ParamBodyAngleY = clamp(values.ParamBodyAngleY + 0.50 * Math.sin(t * 2.85 - 0.35) * g, -10, 10);
            values.ParamBodyAngleZ = clamp(values.ParamBodyAngleZ + 1.00 * Math.sin(t * 1.35 + 0.4) * g, -10, 10);
            // Living speech micro-expressions: expressive brow punctuation, lively eye focus & phrase-pause blink
            const browLift = (0.26 * emphasis + 0.10 * Math.sin(t * 2.2)) * g;
            values.ParamBrowLY = clamp(values.ParamBrowLY + browLift, -1, 1);
            values.ParamBrowRY = clamp(values.ParamBrowRY + browLift * 0.88, -1, 1);
            values.ParamBrowLAngle = clamp(values.ParamBrowLAngle + 0.15 * Math.sin(t * 1.9 + 0.5) * g, -1, 1);
            values.ParamBrowRAngle = clamp(values.ParamBrowRAngle + 0.15 * Math.sin(t * 1.9 + 0.5) * g, -1, 1);
            values.ParamIrisSize = clamp(values.ParamIrisSize + 0.12 * emphasis * g, -1, 1);
            if (!state.blinkActive && state.gate < 0.15 && (nowMs - state.blinkStartAt) > 1500 && state.blinkNextAt > nowMs + 300) {
              state.blinkNextAt = nowMs + 40;
            }
          }
          if (state.cue) {
            const pose = window.StageCues.sample(state.cue.kind, nowMs - state.cue.at);
            if (!pose) state.cue = null;
            else {
              values.ParamAngleY += pose.pitch;
              const kind = state.cue.kind;
              if (kind === 'down') values.ParamEyeBallY += (-.32 - values.ParamEyeBallY) * pose.look;
              if (kind === 'away') {
                state.cue.side ??= values.ParamEyeBallX < -.04 ? -1 : 1;
                values.ParamEyeBallX += (.4 * state.cue.side - values.ParamEyeBallX) * pose.look;
              }
              if (kind === 'back') {
                values.ParamEyeBallX *= 1 - pose.look;
                values.ParamEyeBallY *= 1 - pose.look;
              }
            }
          }
        }
        const blink = skipBlink ? 1 : computeBlinkMul(nowMs);
        values.ParamEyeLOpen *= blink;
        values.ParamEyeROpen *= blink;
        values.ParamArmPose = state.renderedArmPose;
        if (!locked && (state.speaking || state.mouth > 0.001 || state.lipBlend > 0.001)) {
          const lipShape = state.shape || state.lastShape;
          const lipMix = state.speaking ? (state.gate * state.lips.gain) : state.lipBlend;
          window.FaceActing.lips(values, lipShape, state.mouth, lipMix);
        }
        for (const [name,value] of Object.entries(values)) core.setParameterValueById(name,value);
        return;
      }

      // Blend once, after the motion and pointer offsets. No extra expression or arm change.
      let eyeX = core.getParameterValueById('ParamEyeBallX') + dEx;
      let eyeY = core.getParameterValueById('ParamEyeBallY') + dEy;
      if (state.cue) {
        const {kind, at} = state.cue;
        const pose = window.StageCues.sample(kind, nowMs - at);
        if (!pose) state.cue = null;
        else {
          dAy += pose.pitch;
          if (kind === 'down') eyeY += (Math.min(eyeY, -.46) - eyeY) * pose.look;
          if (kind === 'away') {
            state.cue.side ??= eyeX < -.04 ? -1 : 1;
            eyeX += (state.cue.side * .58 - eyeX) * pose.look;
          }
          if (kind === 'back') { eyeX *= 1 - pose.look; eyeY *= 1 - pose.look; }
        }
      }
      core.setParameterValueById('ParamEyeBallX', clamp(eyeX, -1.0, 1.0));
      core.setParameterValueById('ParamEyeBallY', clamp(eyeY, -1.0, 1.0));
      core.setParameterValueById('ParamAngleX', clamp(core.getParameterValueById('ParamAngleX') + dAx, -30.0, 30.0));
      core.setParameterValueById('ParamAngleY', clamp(core.getParameterValueById('ParamAngleY') + dAy, -30.0, 30.0));
      core.setParameterValueById('ParamAngleZ', clamp(core.getParameterValueById('ParamAngleZ') + dAz, -30.0, 30.0));
      core.setParameterValueById('ParamBodyAngleX', clamp(core.getParameterValueById('ParamBodyAngleX') + dBx, -10.0, 10.0));
      core.setParameterValueById('ParamBodyAngleY', clamp(core.getParameterValueById('ParamBodyAngleY') + dBy, -10.0, 10.0));
      core.setParameterValueById('ParamBodyAngleZ', clamp(core.getParameterValueById('ParamBodyAngleZ') + dBz, -10.0, 10.0));
      if (dBreath !== 0) {
        core.setParameterValueById('ParamBreath', clamp(core.getParameterValueById('ParamBreath') + dBreath, 0.0, 1.0));
      }

      // 5. E-mote 自然眨眼
      const bmul = computeBlinkMul(nowMs);
      if (bmul < 0.999) {
        core.setParameterValueById('ParamEyeLOpen', core.getParameterValueById('ParamEyeLOpen') * bmul);
        core.setParameterValueById('ParamEyeROpen', core.getParameterValueById('ParamEyeROpen') * bmul);
      }

      // 6. 末环口型写入（严守不变量：说话时拟口型必赢，静音交还表情嘴型）
      if (state.speaking || state.mouth > 0.015) {
        core.setParameterValueById('ParamMouthOpenY', clamp(state.mouth, 0.0, 1.0));
      }

      // 7. 阶跃写入手臂姿态（零半透明叠影）
      core.setParameterValueById('ParamArmPose', state.renderedArmPose);
    });

    state.model = newModel;
    state.outfit = key;
    state.app.stage.addChild(newModel);
    state.camTween = null;
    applyCameraImmediate();
    if (!state.actor) playMotion(state.bindings.idle_motion,{idle:true});
    if (state.activeExpr) setExpressionRaw(state.activeExpr);
    return true;
  }

  const hitPixel = new Uint8Array(4);

  function getPetHitInfo(clientX, clientY) {
    if (!state.app || !state.model || !state.canvas) {
      return { opaque: false, inBounds: false, relX: 0, relY: 0 };
    }
    const rect = state.canvas.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return { opaque: false, inBounds: false, relX: 0, relY: 0 };
    }
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const b = state.model.getBounds();
    const inBounds = b.width > 1 && b.height > 1 && lx >= b.x && lx <= b.x + b.width && ly >= b.y && ly <= b.y + b.height;
    const relX = b.width > 1 ? ((lx - (b.x + b.width * 0.5)) / b.width) : 0;
    const relY = b.height > 1 ? ((ly - b.y) / b.height) : 0;
    if (!inBounds) return { opaque: false, inBounds: false, relX, relY };

    try {
      const gl = state.app.renderer.gl;
      if (gl && typeof gl.readPixels === 'function') {
        const res = state.app.renderer.resolution || 1;
        const px = clamp(Math.floor(lx * res), 0, Math.max(0, gl.drawingBufferWidth - 1));
        const py = clamp(Math.floor((rect.height - 1 - ly) * res), 0, Math.max(0, gl.drawingBufferHeight - 1));
        gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, hitPixel);
        const r = hitPixel[0], g = hitPixel[1], bl = hitPixel[2], a = hitPixel[3];
        const isRedTie = a > 18 && r > 72 && g < 62 && bl < 62 && r > g * 1.85 && r > bl * 1.85;
        return { opaque: a > 18, inBounds: true, relX, relY, outfit: state.outfit, isRedTie };
      }
    } catch (_) {}
    return { opaque: true, inBounds: true, relX, relY, outfit: state.outfit, isRedTie: false };
  }

  function setExternalPointer(nx, ny) {
    if (!state.mouseEnabled) return;
    state.pointerAt = performance.now();
    state.ptrTargetX = clamp(Number(nx) || 0, -1.0, 1.0);
    state.ptrTargetY = clamp(Number(ny) || 0, -1.0, 1.0);
  }

  function setPetExtraZoom(z) {
    if (!state.petMode) return;
    const next = clamp(Number(z) || 1.0, 1.0, 1.42);
    if (Math.abs(next - state.zoomFactor) < 0.002) return;
    state.zoomFactor = next;
    cancelCameraTween(true);
    applyCameraImmediate();
    try { state.app?.render(); } catch (_) {}
  }

  function getPetLayoutMetrics() {
    if (!state.app || !state.model || !state.canvas) {
      return { headTopY: 96, shoulderY: 192, bodyLeft: 60, bodyRight: 200, bottomY: 360, centerX: 130 };
    }
    const rect = state.canvas.getBoundingClientRect();
    const cw = Math.max(1, rect.width);
    const ch = Math.max(1, rect.height);
    const b = state.model.getBounds();
    const cx = clamp(b.width > 1 ? b.x + b.width * 0.5 : cw * 0.5, 20, cw - 20);
    let headTopY = clamp(b.y + Math.max(0, b.height * 0.04), 24, ch * 0.65);

    // 扫描中心竖带找真实头发最高点（精度 1px，避免 getBounds 含透明留白导致气泡脱离）
    try {
      const gl = state.app.renderer.gl;
      if (gl && typeof gl.readPixels === 'function') {
        const res = state.app.renderer.resolution || 1;
        const gw = gl.drawingBufferWidth;
        const gh = gl.drawingBufferHeight;
        const stripW = Math.max(8, Math.round(cw * 0.34 * res));
        const startX = clamp(Math.round(cx * res - stripW * 0.5), 0, Math.max(0, gw - stripW));
        const maxScanCssY = Math.min(ch * 0.72, ch - 4);
        const stripH = Math.max(10, Math.round(maxScanCssY * res));
        const startY = Math.max(0, gh - stripH);
        const buf = new Uint8Array(stripW * stripH * 4);
        gl.readPixels(startX, startY, stripW, stripH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        // GL 坐标 Y 自底向上，故从 row = stripH - 1 往下扫即屏幕从顶到底
        let found = -1;
        const stride = Math.max(1, Math.floor(stripW / 24));
        for (let row = stripH - 1; row >= 0; row--) {
          const rowOff = row * stripW * 4;
          for (let col = 0; col < stripW; col += stride) {
            if (buf[rowOff + col * 4 + 3] > 28) {
              found = (gh - 1 - (startY + row)) / res;
              break;
            }
          }
          if (found >= 0) break;
        }
        if (found >= 0) headTopY = clamp(Math.round(found), 12, Math.round(ch * 0.70));
      }
    } catch (_) {}

    const bodyH = Math.max(80, ch - headTopY);
    const shoulderY = Math.round(clamp(headTopY + bodyH * 0.44, headTopY + 72, ch - 48));
    const halfW = clamp(b.width > 1 ? b.width * 0.34 : cw * 0.30, 52, cw * 0.45);
    const bodyLeft = Math.round(clamp(cx - halfW, 4, cw - 80));
    const bodyRight = Math.round(clamp(cx + halfW, bodyLeft + 60, cw - 4));
    return {
      headTopY: Math.round(headTopY),
      shoulderY,
      bodyLeft,
      bodyRight,
      bottomY: Math.round(ch),
      centerX: Math.round(cx),
    };
  }

  function triggerPetReaction(emoTag) {
    const nowMs = performance.now();
    state.lastActiveAt = nowMs;
    applyEmotionTag(emoTag || 'shy', { fromSpeech: true });
    triggerBlink(nowMs);
    if (state.actor) {
      state.recover = null;
      if (!state.pinned) state.actor.end(nowMs + 2600);
    } else {
      state.recover = { startAt: nowMs + 3200, done: false };
    }
  }

  function bindPointerEvents(canvasEl) {
    if (state.petMode) return;
    let dragging = false;
    let moved = false;
    let lastCursorCheckAt = 0;
    let lastX = 0, lastY = 0;
    let downX = 0, downY = 0, downAt = 0;

    function isOverCharacter(clientX, clientY) {
      return Boolean(getPetHitInfo(clientX, clientY).opaque);
    }

    canvasEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      cancelCameraTween(true);
      dragging = true;
      moved = false;
      lastX = downX = e.clientX;
      lastY = downY = e.clientY;
      downAt = performance.now();
      canvasEl.setPointerCapture(e.pointerId);
    });

    canvasEl.addEventListener('pointermove', (e) => {
      if (dragging) {
        if (!moved && Math.hypot(e.clientX - downX, e.clientY - downY) > 4) {
          moved = true;
          canvasEl.style.cursor = 'grabbing';
        }
        state.panX += e.clientX - lastX;
        state.panY += e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        applyCameraImmediate();
      } else {
        const now = performance.now();
        if (state.mouseEnabled) {
          state.pointerAt = now;
          const rect = canvasEl.getBoundingClientRect();
          const cx = rect.left + rect.width * 0.5;
          const cy = rect.top + rect.height * (state.camera === 'full' ? 0.24 : 0.30);
          const rx = Math.max(120, rect.width * 0.45);
          const ry = Math.max(120, rect.height * 0.45);
          state.ptrTargetX = clamp((e.clientX - cx) / rx, -1.0, 1.0);
          state.ptrTargetY = clamp((cy - e.clientY) / ry, -1.0, 1.0);
        }
        if (now - lastCursorCheckAt >= 32) {
          lastCursorCheckAt = now;
          canvasEl.style.cursor = isOverCharacter(e.clientX, e.clientY) ? 'pointer' : 'default';
        }
      }
    });

    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      moved = false;
      canvasEl.style.cursor = (e && e.type === 'pointerup' && isOverCharacter(e.clientX, e.clientY)) ? 'pointer' : 'default';
      if (e && e.type === 'pointerup' && state.onCanvasTap && state.model) {
        const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
        const elapsed = performance.now() - downAt;
        if (dist <= 6 && elapsed < 360) {
          const hit = getPetHitInfo(e.clientX, e.clientY);
          if (hit.opaque) {
            state.onCanvasTap({ relX: hit.relX, relY: hit.relY, outfit: hit.outfit, isRedTie: hit.isRedTie });
          }
        }
      }
    };
    canvasEl.addEventListener('pointerup', endDrag);
    canvasEl.addEventListener('pointercancel', endDrag);
    canvasEl.addEventListener('pointerleave', () => {
      if (!dragging) {
        state.ptrTargetX = 0;
        state.ptrTargetY = 0;
        canvasEl.style.cursor = 'default';
      }
    });

    canvasEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      cancelCameraTween(true);
      state.zoomFactor = clamp(state.zoomFactor * (e.deltaY < 0 ? 1.08 : 0.92), 0.45, 3.0);
      applyCameraImmediate();
    }, { passive: false });
  }

  return {
    init,
    loadOutfit,
    cancelOutfitLoad: () => { state.loadToken++; },
    setCamera,
    setArms,
    setMouseEnabled,
    setPowerSave,
    renderNow: () => { try { state.app?.render?.(); } catch (_) {} },
    setExternalPointer,
    setPetExtraZoom,
    getPetHitInfo,
    getPetLayoutMetrics,
    triggerPetReaction,
    setParameterActing, previewParameter, prepareSpeech,
    setExpressionRaw,
    playMotion,
    applyEmotionTag,
    setSpeaking,
    setLinkCues(on) {
      state.linkCues = !!on;
      state.cue = null;
      state.manualFace = false;
    },
    cueAside, finishText, cancelCues,
    lookBack() {
      if (state.cue && !window.StageCues.sample(state.cue.kind, performance.now() - state.cue.at)) state.cue = null;
      if (state.linkCues && !state.manualFace && !state.speaking && !state.cue && !EXPR_META[state.activeExpr]?.skipBlink) {
        state.cue = {kind:'back', at:performance.now()};
      }
    },
    manualPose() {
      if (!state.linkCues) return;
      state.cue = null;
      state.manualFace = true;
      state.recover = null;
    },
    onNewUserTurn: () => {
      if (state.pinned) {
        state.pinned = false;
        state.actor.start('neutral', '', performance.now());
      }
      state.cue = null;
      state.manualFace = false;
      state.betweenClips = false;
      state.lastRequestedEmo = '';
      state.lastAutoArmAt = 0;
      state.newTurnPending = true;
      state.turnStartExpr = state.activeExpr;
      state.recover = null;
    },
    inspectRig() {
      const model = state.model?.internalModel?.coreModel;
      return model ? window.RigPlan.inspect(window.StageBindings.bind(model,state.bindings),state.bindings.performance) : null;
    },
    getState: () => ({
      outfit: state.outfit,
      camera: state.camera,
      zoomFactor: state.zoomFactor,
      panX: state.panX,
      panY: state.panY,
      cameraTweening: Boolean(state.camTween),
      modelScale: state.model ? state.model.scale.x : 0,
      modelX: state.model ? state.model.x : 0,
      modelY: state.model ? state.model.y : 0,
      armsCrossed: state.armsCrossed,
      activeExpr: state.activeExpr,
      activeEmoTag: state.activeEmoTag,
      parameterActing: Boolean(state.actor),
      axes: state.axes || [],
      slots: state.slots || 39,
      cue: state.cue?.kind || '',
      lastMotionIdx: state.lastMotionIdx,
      recoverPending: Boolean(state.recover && !state.recover.done),
    }),
  };
})();
