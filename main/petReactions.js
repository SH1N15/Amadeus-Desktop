'use strict';
// Shared fixed touch reactions & hit-zone classifier for Amadeus Desktop Pet.
// UMD compatible so both Electron main (petVoices.js) and renderer (petController.js) share exact IDs.
(function expose(factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.PetReactions = api;
})(function () {
  function classifyTouchZone(relX, relY, opts = null) {
    if (!Number.isFinite(relX) || !Number.isFinite(relY)) return 'body';
    // Direct crimson pixel detection on the tie strip (100% accurate across all poses & outfits)
    if (opts && opts.isRedTie && relY >= 0.20 && relY <= 0.42) return 'tie';

    const outfit = String(opts?.outfit || '').toLowerCase();
    if (outfit.startsWith('c_')) {
      // Collared outfits (c_normal / c_labcoat) face 3/4 right: face & tie sit slightly right of bounds center
      if (relY >= 0.02 && relY <= 0.155 && relX >= -0.18 && relX <= 0.21) return 'head';
      if (relY > 0.155 && relY <= 0.222 && relX >= -0.10 && relX <= 0.15) return 'face';
      if (relY > 0.24 && relY <= 0.37 && relX >= 0.10 && relX <= 0.18) return 'tie';
      return 'body';
    }
    if (outfit) {
      // Regular outfits (normal / labcoat) face 3/4 left: face & tie sit slightly left of bounds center
      if (relY >= 0.02 && relY <= 0.155 && relX >= -0.20 && relX <= 0.16) return 'head';
      if (relY > 0.155 && relY <= 0.222 && relX >= -0.16 && relX <= 0.07) return 'face';
      if (relY > 0.235 && relY <= 0.37 && relX >= -0.15 && relX <= -0.06) return 'tie';
      return 'body';
    }
    // Generic fallback when called without outfit metadata
    const ax = Math.abs(relX);
    if (relY >= 0.02 && relY <= 0.155 && ax <= 0.22) return 'head';
    if (relY > 0.155 && relY <= 0.222 && ax <= 0.14) return 'face';
    if (relY > 0.24 && relY <= 0.37 && ax <= 0.07) return 'tie';
    return 'body';
  }

  const TOUCH_REACTIONS = {
    head: [
      { id: 'head_0', zone: 'head', ja: 'っ……いきなり撫でないでよ。子どもじゃないんだから。', zh: '呜……别突然摸头啊。我又不是小孩子。', emo: 'shy__flustered' },
      { id: 'head_1', zone: 'head', ja: 'ちょっと、髪が乱れるでしょ……まあ、嫌じゃないけど。', zh: '喂，头发会被你弄乱的……算了，我也不是讨厌就是了。', emo: 'gentle' },
      { id: 'head_2', zone: 'head', ja: 'な、なに急に。頭を撫でて満足した？', zh: '突、突然干嘛啊。摸完头就满意了吗？', emo: 'tsundere' },
      { id: 'head_3', zone: 'head', ja: '……手、あったかいね。……って、今のなし！忘れて！', zh: '……你的手，还挺暖的。……不对，刚才那句作废！忘掉！', emo: 'bashful' },
    ],
    headStreak: [
      { id: 'headStreak_0', zone: 'headStreak', ja: 'もう何回撫でるのよ……！実験対象じゃないんだから、少しは遠慮しなさいよ。', zh: '你到底要摸多少次啊……！我又不是实验对象，稍微收敛点啦。', emo: 'argue' },
      { id: 'headStreak_1', zone: 'headStreak', ja: 'ば、ばか……そんなに続けられたら、さすがに落ち着かないじゃない。', zh: '笨、笨蛋……你一直这样摸下去，我会冷静不下来的。', emo: 'shy__flustered' },
    ],
    face: [
      { id: 'face_0', zone: 'face', ja: 'むっ……ほっぺをツンツンしないの。', zh: '唔……不准戳我的脸啦。', emo: 'tsundere' },
      { id: 'face_1', zone: 'face', ja: 'ちょっと、集中してるんだから邪魔しないでよ。', zh: '喂，我在专注呢，别打扰我。', emo: 'glare' },
      { id: 'face_2', zone: 'face', ja: '……そこ、くすぐったいってば。', zh: '……那里很痒的说。', emo: 'bashful' },
    ],
    tie: [
      { id: 'tie_0', zone: 'tie', ja: 'わっ、ネクタイ引っ張らないで！首が絞まるじゃない！', zh: '哇，别拉领带啊！要勒住脖子了！', emo: 'shock' },
      { id: 'tie_1', zone: 'tie', ja: 'こら、ネクタイで遊ぶな。……直してくれるなら、別にいいけど。', zh: '喂，别拿领带玩。……不过要帮我理好的话倒也不是不行。', emo: 'irritated' },
      { id: 'tie_2', zone: 'tie', ja: '変なとこ触らないの。科学者としての威厳が台無しでしょ。', zh: '别乱碰奇怪的地方啊，作为科学家的威严都要没了。', emo: 'shy' },
    ],
    body: [
      { id: 'body_0', zone: 'body', ja: 'ん？どうしたの、何か用？', zh: '嗯？怎么了，找我有事？', emo: 'puzzled' },
      { id: 'body_1', zone: 'body', ja: 'こっちはちゃんと見てるわよ。休憩が必要なら言いなさいね。', zh: '我一直有在看着你哦。要是需要休息就说一声。', emo: 'smile__warm' },
      { id: 'body_2', zone: 'body', ja: 'またつついたわね。話があるなら普通に呼べばいいのに。', zh: '又戳我了。有话要说的话正常叫我就行嘛。', emo: 'grin' },
    ],
  };

  const ALL_REACTIONS = Object.values(TOUCH_REACTIONS).flat();
  const BY_ID = new Map(ALL_REACTIONS.map((r) => [r.id, r]));

  function byId(id) {
    return BY_ID.get(String(id || '')) || null;
  }

  function pickReaction(zone, headStreak = 0, rand = Math.random) {
    const key = zone === 'head' && headStreak >= 3
      ? 'headStreak'
      : (Object.hasOwn(TOUCH_REACTIONS, zone) ? zone : 'body');
    const pool = TOUCH_REACTIONS[key];
    const idx = Math.floor(rand() * pool.length) % pool.length;
    return pool[idx];
  }

  return { TOUCH_REACTIONS, ALL_REACTIONS, byId, classifyTouchZone, pickReaction };
});
