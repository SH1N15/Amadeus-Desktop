'use strict';
// Local cached MP3 voice pack for fixed desktop-pet touch reactions.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ALL_REACTIONS, byId } = require('./petReactions');

const MIN_VALID_BYTES = 512;

function cacheKey(referenceId, model) {
  return crypto.createHash('sha256')
    .update(`${String(referenceId || '').trim()}:${String(model || '').trim()}`)
    .digest('hex')
    .slice(0, 10);
}

function getCacheDir(userDataDir, referenceId, model) {
  return path.join(userDataDir, 'pet-voices', cacheKey(referenceId, model));
}

function isValidClipFile(filePath) {
  try {
    const st = fs.statSync(filePath);
    return st.isFile() && st.size > MIN_VALID_BYTES;
  } catch (_) {
    return false;
  }
}

function inspectStatus(userDataDir, fishConf) {
  const refId = String(fishConf?.reference_id || '').trim();
  const model = String(fishConf?.model || '').trim();
  const configured = Boolean(fishConf?.api_key && refId);
  const total = ALL_REACTIONS.length;
  if (!refId || !model) {
    return { total, ready: 0, configured, dir: '' };
  }
  const dir = getCacheDir(userDataDir, refId, model);
  let ready = 0;
  for (const r of ALL_REACTIONS) {
    if (isValidClipFile(path.join(dir, `${r.id}.mp3`))) ready++;
  }
  return { total, ready, configured, dir };
}

function createPetVoiceCache({ getUserDataDir, config, tts, send }) {
  let generating = false;
  let activePromise = null;
  let activeAbort = null;

  function fishConf() {
    return config.load().fish || {};
  }

  function getStatus() {
    const s = inspectStatus(getUserDataDir(), fishConf());
    return { total: s.total, ready: s.ready, generating, configured: s.configured };
  }

  function emitProgress() {
    send && send('pet:voice-progress', getStatus());
  }

  function writeAtomic(filePath, buf) {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, filePath);
  }

  async function ensureOne(reaction) {
    const f = fishConf();
    if (!f.api_key || !String(f.reference_id || '').trim()) return false;
    const dir = getCacheDir(getUserDataDir(), f.reference_id, f.model);
    fs.mkdirSync(dir, { recursive: true });
    const fp = path.join(dir, `${reaction.id}.mp3`);
    if (isValidClipFile(fp)) return true;
    const b64 = await tts.synthesizeClip(reaction.ja, reaction.emo);
    if (!b64) return false;
    const buf = Buffer.from(b64, 'base64');
    if (buf.length <= MIN_VALID_BYTES) return false;
    writeAtomic(fp, buf);
    return true;
  }

  async function getClip(id) {
    const meta = byId(id);
    if (!meta) return { cached: false, id: String(id || '') };
    const f = fishConf();
    const refId = String(f.reference_id || '').trim();
    if (!refId || !f.model) return { cached: false, id: meta.id };
    const dir = getCacheDir(getUserDataDir(), refId, f.model);
    const fp = path.join(dir, `${meta.id}.mp3`);
    if (isValidClipFile(fp)) {
      const b64 = fs.readFileSync(fp).toString('base64');
      return {
        cached: true,
        id: meta.id,
        b64,
        text: meta.ja,
        emotion: meta.emo,
      };
    }
    // Opportunistically synthesize missing clip in background so next tap is instant
    if (f.api_key && !generating) {
      ensureOne(meta).then((ok) => { if (ok) emitProgress(); }).catch(() => {});
    }
    return { cached: false, id: meta.id };
  }

  function pregenerateAll({ delayMs = 250 } = {}) {
    if (activePromise) return activePromise;
    const f = fishConf();
    if (!f.api_key || !String(f.reference_id || '').trim()) {
      return Promise.resolve({ ...getStatus(), failed: 0, skipped: 'unconfigured' });
    }
    const dir = getCacheDir(getUserDataDir(), f.reference_id, f.model);
    fs.mkdirSync(dir, { recursive: true });
    generating = true;
    activeAbort = new AbortController();
    const sig = activeAbort.signal;
    emitProgress();

    activePromise = (async () => {
      let failed = 0;
      let lastError = '';
      try {
        for (let i = 0; i < ALL_REACTIONS.length; i++) {
          if (sig.aborted) break;
          const r = ALL_REACTIONS[i];
          const fp = path.join(dir, `${r.id}.mp3`);
          if (isValidClipFile(fp)) continue;
          try {
            const b64 = await tts.synthesizeClip(r.ja, r.emo, sig);
            if (b64) {
              const buf = Buffer.from(b64, 'base64');
              if (buf.length > MIN_VALID_BYTES) writeAtomic(fp, buf);
              else failed++;
            } else {
              failed++;
            }
          } catch (err) {
            failed++;
            lastError = String(err?.message || '合成失败');
            if (err?.deterministic) break;
          }
          emitProgress();
          if (delayMs > 0 && i + 1 < ALL_REACTIONS.length && !sig.aborted) {
            await new Promise((res) => setTimeout(res, delayMs));
          }
        }
      } finally {
        generating = false;
        activeAbort = null;
        activePromise = null;
        emitProgress();
      }
      return { ...getStatus(), failed, lastError };
    })();
    return activePromise;
  }

  function cancel() {
    try { activeAbort?.abort(); } catch (_) {}
  }

  return { getStatus, getClip, pregenerateAll, cancel };
}

module.exports = {
  MIN_VALID_BYTES,
  cacheKey,
  getCacheDir,
  inspectStatus,
  createPetVoiceCache,
};
