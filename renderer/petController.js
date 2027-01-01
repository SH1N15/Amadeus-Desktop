'use strict';
// Desktop Pet Controller (Plan A):
// - Native Windows DWM dragging via dedicated right-side #petDragBtn pearl (-webkit-app-region: drag) -> zero flicker, zero DPI growth, 100% clickable & wheel-zoomable body!
// - Per-pixel alpha click-through via StageL2D.getPetHitInfo()
// - Pixel-locked headTopY syncing (--pet-head-y) so warm-ivory speech bubble hugs Kurisu's hair!
// - Head/face/tie/body reactions with cached local voice pack, double-click opens standalone input pill.
(function expose(factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.PetController = api;
})(function () {
  const reactions = (typeof module === 'object' && module.exports)
    ? require('../main/petReactions')
    : (window.PetReactions || {
      classifyTouchZone: () => 'body',
      pickReaction: () => ({ id: 'body_0', zone: 'body', ja: 'ん？', zh: '嗯？', emo: 'puzzled' }),
      TOUCH_REACTIONS: {},
      ALL_REACTIONS: [],
    });

  function create(opts) {
    const stage = opts.stage;
    const api = opts.api;
    const getSettings = opts.getSettings || (() => ({}));
    const isBusy = opts.isBusy || (() => false);
    const onTouchLine = opts.onTouchLine || (() => {});
    const onToggleInput = opts.onToggleInput || (() => {});
    const onProactive = opts.onProactive || (() => {});

    let destroyed = false;
    let ignoreState = null;
    let lastHitMoveAt = 0;
    let lastWheelAt = 0;
    let lastTouchAt = 0;
    let headStreak = 0;
    let headStreakTimer = null;
    let bubbleHover = false;
    let toolbarHover = false;
    let bubbleHideTimer = null;
    let lastActivityAt = Date.now();
    let lastProactiveAt = Date.now();
    let proactiveTimer = null;
    let hoverTimer = null;
    let lastLayout = { headTopY: 96, shoulderY: 192, bodyLeft: 60, bodyRight: 200, bottomY: 360, centerX: 130 };

    const toolbar = document.getElementById('petToolbar');
    const canvas = document.getElementById('l2d');
    const subtitle = document.getElementById('subtitle');
    const statusBadge = document.getElementById('statusBadge');

    function setIgnore(ignore) {
      const next = Boolean(ignore);
      if (ignoreState === next) return;
      ignoreState = next;
      api.petSetIgnoreMouse(next);
    }

    function syncLayout() {
      if (destroyed || typeof stage.getPetLayoutMetrics !== 'function') return lastLayout;
      const m = stage.getPetLayoutMetrics();
      lastLayout = m;
      document.documentElement.style.setProperty('--pet-head-y', `${m.headTopY}px`);
      api.petUpdateLayout?.({
        left: m.bodyLeft,
        top: m.headTopY,
        right: m.bodyRight,
        bottom: m.bottomY,
        headTopY: m.headTopY,
      });
      return m;
    }

    function setToolbarVisible(vis) {
      if (!toolbar) return;
      clearTimeout(hoverTimer);
      if (vis) {
        toolbar.classList.add('visible');
      } else {
        hoverTimer = setTimeout(() => {
          if (!toolbarHover) toolbar.classList.remove('visible');
        }, 650);
      }
    }

    function showBubbleTemporarily(ms = 8500) {
      syncLayout();
      document.body.classList.add('pet-bubble-visible');
      const ct = document.getElementById('captionText');
      if (ct && ct.scrollHeight > ct.clientHeight) {
        ct.scrollTop = ct.scrollHeight;
      }
      clearTimeout(bubbleHideTimer);
      if (ms > 0) {
        bubbleHideTimer = setTimeout(() => {
          if (!bubbleHover && !isBusy()) {
            document.body.classList.remove('pet-bubble-visible');
          }
        }, ms);
      }
    }

    function hideBubbleNow() {
      clearTimeout(bubbleHideTimer);
      document.body.classList.remove('pet-bubble-visible');
    }

    function isOverUi(el) {
      if (!el || typeof el.closest !== 'function') return false;
      const inToolbar = toolbar && toolbar.classList.contains('visible') && el.closest('#petToolbar');
      const inBubble = subtitle && document.body.classList.contains('pet-bubble-visible') && !subtitle.classList.contains('empty') && el.closest('#subtitle');
      const inBadge = statusBadge && !statusBadge.hidden && el.closest('#statusBadge');
      return Boolean(inToolbar || inBubble || inBadge);
    }

    function checkHitAt(clientX, clientY, target) {
      if (bubbleHover || toolbarHover) {
        setIgnore(false);
        return;
      }
      if (isOverUi(target)) {
        setIgnore(false);
        setToolbarVisible(true);
        return;
      }
      const hit = stage.getPetHitInfo(clientX, clientY);
      if (hit.opaque) {
        setIgnore(false);
        setToolbarVisible(true);
        if (canvas) canvas.style.cursor = 'pointer';
      } else {
        setIgnore(true);
        setToolbarVisible(false);
        if (canvas) canvas.style.cursor = 'default';
      }
    }

    function onMouseMove(e) {
      if (destroyed) return;
      const now = performance.now();
      if (now - lastHitMoveAt < 32) return;
      lastHitMoveAt = now;
      checkHitAt(e.clientX, e.clientY, e.target);
    }

    function handleTap(relX, relY, hitOpts = null) {
      const ui = getSettings();
      if (ui.pet_touch_enabled === false) return;
      const now = Date.now();
      if (now - lastTouchAt < 260) return;
      lastTouchAt = now;
      lastActivityAt = now;

      const zone = reactions.classifyTouchZone(relX, relY, hitOpts);
      if (zone === 'head') {
        headStreak++;
        clearTimeout(headStreakTimer);
        headStreakTimer = setTimeout(() => { headStreak = 0; }, 12000);
      } else {
        headStreak = 0;
      }
      const reaction = reactions.pickReaction(zone, headStreak);
      stage.triggerPetReaction(reaction.emo);
      onTouchLine(reaction, zone);
      showBubbleTemporarily(8500);
    }

    function onPointerDown(e) {
      if (destroyed || e.button !== 0 || isOverUi(e.target)) return;
      const hit = stage.getPetHitInfo(e.clientX, e.clientY);
      if (!hit.opaque || isBusy()) return;
      handleTap(hit.relX, hit.relY, { outfit: hit.outfit, isRedTie: hit.isRedTie });
    }

    function onWheel(e) {
      if (destroyed) return;
      if (e.target && e.target.closest && e.target.closest('#subtitle')) return;
      const overToolbar = Boolean(e.target && e.target.closest && e.target.closest('#petToolbar'));
      const overChar = stage.getPetHitInfo(e.clientX, e.clientY).opaque;
      if (!overChar && !overToolbar) return;
      e.preventDefault();
      const now = performance.now();
      if (now - lastWheelAt < 16) return;
      lastWheelAt = now;
      api.petZoom(e.deltaY);
    }

    function onKeyDown(e) {
      if (destroyed || !(e.ctrlKey || e.metaKey)) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); api.petZoom(-1); }
      else if (e.key === '-') { e.preventDefault(); api.petZoom(1); }
      else if (e.key === '0') { e.preventDefault(); api.petZoom(0); }
    }

    function onContextMenu(e) {
      if (destroyed) return;
      if (isOverUi(e.target) || stage.getPetHitInfo(e.clientX, e.clientY).opaque) {
        e.preventDefault();
        api.petOpenContextMenu();
      }
    }

    function onMouseLeave() {
      if (!bubbleHover && !toolbarHover) {
        setIgnore(true);
        setToolbarVisible(false);
        if (canvas) canvas.style.cursor = 'default';
      }
    }

    function startProactiveLoop() {
      clearInterval(proactiveTimer);
      proactiveTimer = setInterval(() => {
        if (destroyed) return;
        const ui = getSettings();
        const mins = Number(ui.pet_proactive_minutes ?? 45);
        if (!Number.isFinite(mins) || mins <= 0) return;
        if (isBusy()) return;
        const now = Date.now();
        const intervalMs = mins * 60 * 1000;
        if (now - lastActivityAt < intervalMs || now - lastProactiveAt < intervalMs) return;
        lastProactiveAt = now;
        onProactive();
      }, 30000);
    }

    if (subtitle) {
      subtitle.addEventListener('mouseenter', () => {
        if (!document.body.classList.contains('pet-bubble-visible')) return;
        bubbleHover = true;
        clearTimeout(bubbleHideTimer);
        setIgnore(false);
      });
      subtitle.addEventListener('mouseleave', () => {
        bubbleHover = false;
        if (document.body.classList.contains('pet-bubble-visible')) {
          showBubbleTemporarily(3600);
        }
      });
    }
    if (toolbar) {
      toolbar.addEventListener('mouseenter', () => {
        toolbarHover = true;
        clearTimeout(hoverTimer);
        setIgnore(false);
      });
      toolbar.addEventListener('mouseleave', () => {
        toolbarHover = false;
        setToolbarVisible(false);
      });
    }
    const offBodyHover = api.onPetBodyHover?.(({ over }) => {
      if (destroyed) return;
      setToolbarVisible(Boolean(over));
    });

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('resize', syncLayout);
    document.addEventListener('mouseleave', onMouseLeave);

    setIgnore(true);
    syncLayout();
    startProactiveLoop();

    return {
      syncLayout,
      getLayout: () => lastLayout,
      showBubbleTemporarily,
      hideBubbleNow,
      noteActivity: () => { lastActivityAt = Date.now(); },
      triggerZoneTap: (zone) => {
        const fakeCoords = zone === 'head' ? [0, 0.08] : zone === 'face' ? [0, 0.19] : zone === 'tie' ? [0, 0.31] : [0.22, 0.56];
        handleTap(fakeCoords[0], fakeCoords[1]);
      },
      destroy() {
        destroyed = true;
        if (typeof offBodyHover === 'function') offBodyHover();
        clearInterval(proactiveTimer);
        clearTimeout(bubbleHideTimer);
        clearTimeout(headStreakTimer);
        clearTimeout(hoverTimer);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('wheel', onWheel);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('contextmenu', onContextMenu);
        window.removeEventListener('resize', syncLayout);
        document.removeEventListener('mouseleave', onMouseLeave);
      },
    };
  }

  return {
    classifyTouchZone: reactions.classifyTouchZone,
    pickReaction: reactions.pickReaction,
    TOUCH_REACTIONS: reactions.TOUCH_REACTIONS,
    create,
  };
});
