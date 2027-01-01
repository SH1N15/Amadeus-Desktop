'use strict';
// 麦克风采集库：设备探测/记忆、可中断采集、WAV 编码。聊天页 🎤 与电话模式共用。
// 本机常有多个音频端点（Realtek 本体 + AMD/NVIDIA 虚拟设备），Chromium 的"默认录音
// 设备"可能落在虚拟哑端点上——系统测试正常、应用却采到全零。所以首次使用前把所有输入
// 设备各试录一小段，挑真正有声的那个并记住（localStorage）。
window.MicLib = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const state = {
    deviceId: localStorage.getItem('vnm_mic_device') || null,
    raw: localStorage.getItem('vnm_mic_raw') === '1', // 是否需要关闭浏览器音频处理
    stream: null,
    probing: false,
    probeToken: 0,
  };

  // deviceId 用 'default' 哨兵记忆"系统默认"：直接存 null/'' 会被 `if (state.deviceId)` 当未记住，
  // 每次开麦都重跑全设备探测（数秒延迟且探测期语音丢失）
  function constraints() {
    const c = {};
    if (state.deviceId && state.deviceId !== 'default') c.deviceId = { exact: state.deviceId };
    if (state.raw) Object.assign(c, { echoCancellation: false, noiseSuppression: false, autoGainControl: false });
    return Object.keys(c).length ? { audio: c } : { audio: true };
  }

  function resetDevice() {
    state.deviceId = null;
    localStorage.removeItem('vnm_mic_device');
    if (state.stream) {
      try { state.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
      state.stream = null;
    }
  }

  function encodeWav(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const wstr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    wstr(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); wstr(8, 'WAVE');
    wstr(12, 'fmt '); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    wstr(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    let off = 44;
    for (let i = 0; i < samples.length; i++, off += 2) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return buffer;
  }

  async function decodeTo16k(chunks, mime) {
    if (!Array.isArray(chunks) || !chunks.length) return new Float32Array(0);
    const blob = new Blob(chunks, { type: mime || 'audio/webm' });
    if (!blob.size) return new Float32Array(0);
    const ctx = new AudioContext();
    try {
      const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
      const frames = Math.max(1, Math.ceil((audio.length / audio.sampleRate) * 16000));
      const off = new OfflineAudioContext(1, frames, 16000);
      const src = off.createBufferSource();
      src.buffer = audio;
      src.connect(off.destination);
      src.start();
      const rendered = await off.startRendering();
      return rendered.getChannelData(0);
    } finally {
      // 解码失败也要关掉 ctx：AudioContext 不 close 会一直占资源，多次失败可能耗尽配额
      try { await ctx.close(); } catch (_) {}
    }
  }

  async function capturePeak(deviceId, ms, raw) {
    // 某些虚拟声卡端点 getUserMedia 会挂起不返回，3.5s 超时直接跳过该端点；
    // raw=true 时关掉浏览器端回声消除/降噪/自动增益——带 DSP 的麦克风阵列与
    // 浏览器处理栈叠加时可能采到全零
    const audioCtx = raw
      ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      : true;
    const gum = navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { deviceId: { exact: deviceId }, ...audioCtx } : audioCtx,
    });
    let stream;
    try {
      stream = await Promise.race([
        gum,
        new Promise((_, rej) => setTimeout(() => rej(new Error('getUserMedia timeout')), 3500)),
      ]);
    } catch (err) {
      // 超时后 getUserMedia 仍可能稍后成功：拿到流必须停掉，否则麦克风设备被白白占用
      gum.then((s) => { try { s.getTracks().forEach((t) => t.stop()); } catch (_) {} }).catch(() => {});
      throw err;
    }
    try {
      const rec = new MediaRecorder(stream);
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      const stopped = new Promise((r) => { rec.onstop = r; });
      rec.start();
      await sleep(ms);
      rec.stop();
      await stopped;
      const samples = await decodeTo16k(chunks, rec.mimeType);
      let peak = 0;
      for (const v of samples) { const a = Math.abs(v); if (a > peak) peak = a; }
      return peak;
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }
  }

  async function pickDevice(expectedToken = state.probeToken) {
    // 有记忆就直接用——逐次点击都探测会把交互时序打乱（探测期说完话，真录音只录到静音尾）
    if (state.deviceId) return state.deviceId === 'default' ? null : state.deviceId;
    const candidates = [null]; // 系统默认
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    if (expectedToken !== state.probeToken) return null;
    for (const d of inputs) {
      if (d.deviceId && !candidates.includes(d.deviceId)) candidates.push(d.deviceId);
    }
    // 两轮：先按记住的处理模式试，全静音再换关处理模式试一遍
    for (const raw of (state.raw ? [true, false] : [false, true])) {
      for (const id of candidates) {
        if (expectedToken !== state.probeToken) return null;
        try {
          const peak = await capturePeak(id, id === null ? 1600 : 1100, raw);
          if (expectedToken !== state.probeToken) return null;
          if (peak > 0.01) {
            state.deviceId = id === null ? 'default' : id; // null（系统默认）以哨兵记忆，防下次再探测
            state.raw = raw;
            localStorage.setItem('vnm_mic_device', state.deviceId);
            localStorage.setItem('vnm_mic_raw', raw ? '1' : '0');
            return id;
          }
          console.log('[mic] 静音端点，跳过:', id || '(default)', 'raw=' + raw, 'peak', peak.toFixed(4));
        } catch (err) {
          console.log('[mic] 端点打不开:', id || '(default)', 'raw=' + raw, err.message);
        }
      }
    }
    return null; // 全部静音——交给上层报"音量为 0"
  }

  // 裁掉首尾静音段（保留 160ms 前后余量防切字头字尾），显著缩小上传体积并加快云端 ASR 推理速度
  function trimSilence(samples, sampleRate) {
    if (!samples || !samples.length) return samples;
    const thresh = 0.008;
    let start = 0;
    let end = samples.length - 1;
    while (start < end && Math.abs(samples[start]) < thresh) start++;
    while (end > start && Math.abs(samples[end]) < thresh) end--;
    if (end <= start) return samples;
    const pad = Math.floor(sampleRate * 0.16);
    const s = Math.max(0, start - pad);
    const e = Math.min(samples.length, end + pad);
    return samples.subarray(s, e);
  }

  // 自适应底噪端点检测（VAD）：检测到开口后，连续静音约 silenceMs 自动结束录音；
  // 若长时间未检测到人声（noSpeechTimeoutMs）或超长录音（maxDurationMs）也会自动收尾，避免忘关麦。
  function createSilenceMonitor(stream, {
    silenceMs = 1500,
    noSpeechTimeoutMs = 9000,
    maxDurationMs = 60000,
    onSpeechStart = null,
    onAutoStop = null,
  } = {}) {
    let closed = false;
    let timer = null;
    let audioCtx = null;
    let source = null;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (timer) { clearInterval(timer); timer = null; }
      try { source?.disconnect(); } catch (_) {}
      source = null;
      if (audioCtx) {
        const ctx = audioCtx;
        audioCtx = null;
        try { ctx.close().catch(() => {}); } catch (_) {}
      }
    };
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return { stop: cleanup };
      audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);

      const startedAt = performance.now();
      let noiseFloor = 0.005;
      let floorSamples = 0;
      let speechDetected = false;
      let hotStreak = 0;
      let lastSpeechAt = startedAt;

      timer = setInterval(() => {
        if (closed) return;
        const now = performance.now();
        const elapsed = now - startedAt;
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
        const rms = Math.sqrt(sumSq / buf.length);

        if (!speechDetected) {
          // 前 300ms 校准环境底噪（风扇/空调等稳定背景声），之后慢速跟踪
          if (elapsed < 320) {
            const capped = Math.min(rms, 0.045);
            noiseFloor = floorSamples === 0 ? Math.max(0.002, capped) : (noiseFloor * 0.7 + capped * 0.3);
            floorSamples++;
          } else {
            const speechThresh = Math.max(0.015, noiseFloor * 2.8);
            if (rms >= speechThresh) {
              hotStreak++;
              if (hotStreak >= 3) {
                speechDetected = true;
                lastSpeechAt = now;
                try { onSpeechStart?.(); } catch (_) {}
              }
            } else {
              hotStreak = Math.max(0, hotStreak - 1);
              noiseFloor = Math.max(0.002, Math.min(0.045, noiseFloor * 0.94 + Math.min(rms, noiseFloor * 1.6) * 0.06));
            }
          }
          if (!speechDetected && elapsed >= noSpeechTimeoutMs) {
            cleanup();
            try { onAutoStop?.({ reason: 'timeout' }); } catch (_) {}
          }
          return;
        }

        const silenceThresh = Math.max(0.010, noiseFloor * 1.85);
        if (rms >= silenceThresh) {
          lastSpeechAt = now;
        } else if (now - lastSpeechAt >= silenceMs) {
          cleanup();
          try { onAutoStop?.({ reason: 'silence' }); } catch (_) {}
          return;
        }

        if (elapsed >= maxDurationMs) {
          cleanup();
          try { onAutoStop?.({ reason: 'max_duration' }); } catch (_) {}
        }
      }, 50);
    } catch (_) {
      cleanup();
    }
    return { stop: cleanup };
  }

  // 开启一次采集：直接即时打开已记住设备或系统默认麦克风（避免开麦前逐个枚举试录造成 10+ 秒卡顿）
  // 仅当确实采到全零哑端点时才重置设备记忆并触发备用探测。
  async function startCapture(captureOpts = {}) {
    // 用户主动开麦时立即取消在途后台设备探测，防止与当前录音并发抢占麦克风
    state.probeToken++;
    state.probing = false;
    if (!state.stream || !state.stream.active) {
      try {
        state.stream = await navigator.mediaDevices.getUserMedia(constraints());
      } catch (_) {
        resetDevice();
        state.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    }
    const stream = state.stream;
    const generation = state.probeToken;
    let rec;
    try { rec = new MediaRecorder(stream); }
    catch (err) { resetDevice(); throw err; }
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const onStopped = new Promise((r) => { rec.onstop = r; });
    try { rec.start(); }
    catch (err) { resetDevice(); throw err; }
    const monitor = captureOpts.autoStop
      ? createSilenceMonitor(stream, {
        silenceMs: captureOpts.silenceMs,
        noSpeechTimeoutMs: captureOpts.noSpeechTimeoutMs,
        maxDurationMs: captureOpts.maxDurationMs,
        onSpeechStart: captureOpts.onSpeechStart,
        onAutoStop: captureOpts.onAutoStop,
      })
      : null;
    return {
      stop: async (opts = {}) => {
        monitor?.stop();
        try { rec.stop(); } catch (_) {}
        if (!opts.keepStream && state.stream === stream) state.stream = null;
        await Promise.race([onStopped, sleep(800)]);
        if (!opts || !opts.keepStream) {
          stream.getTracks().forEach((t) => t.stop());
        }
        if (opts && opts.discard) {
          return { buf: encodeWav(new Float32Array(0), 16000), peak: 0, frames: 0 };
        }
        const samples = await decodeTo16k(chunks, rec.mimeType);
        let peak = 0;
        for (const v of samples) { const a = Math.abs(v); if (a > peak) peak = a; }
        if (generation !== state.probeToken) return { peak: 0, frames: 0 };
        if (peak >= 0.008 && !state.deviceId) {
          state.deviceId = 'default';
          localStorage.setItem('vnm_mic_device', 'default');
        } else if (peak < 0.002) {
          // 遇到虚拟哑端点，后台异步探测有效输入供下次使用，不阻塞当前交互
          resetDevice();
          if (!state.probing) {
            const probeToken = ++state.probeToken;
            state.probing = true;
            pickDevice(probeToken).catch(() => {}).finally(() => {
              if (state.probeToken === probeToken) state.probing = false;
            });
          }
        }
        const trimmed = peak >= 0.008 ? trimSilence(samples, 16000) : samples;
        return { buf: encodeWav(trimmed, 16000), peak, frames: trimmed.length };
      },
    };
  }

  return {
    sleep,
    state,
    constraints,
    resetDevice,
    pickDevice,
    capturePeak,
    decodeTo16k,
    encodeWav,
    startCapture,
  };
})();
