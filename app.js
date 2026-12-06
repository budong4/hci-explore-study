(function () {
  'use strict';

  var CFG = window.HCI_CONFIG || null;
  var IS_STATIC = Boolean(CFG && CFG.feishuFormUrl);
  var CDN_BASES =
    IS_STATIC && Array.isArray(CFG.cdnBases) && CFG.cdnBases.length > 0
      ? CFG.cdnBases.slice()
      : [''];

  var LATIN_ORDERS = ['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA'];
  var ROUND_LABELS = ['版本一', '版本二', '版本三'];
  var UNLOCK_SECONDS = 60;
  var UNLOCK_EXPOSED = 10;
  var SESSION_STORAGE_KEY = 'hci_v3_session_state';
  var GUARD_TOAST_TEXT =
    '实验进行中，已拦截侧滑防误退；如需提前结束当前版本请点右上角「切回正常推荐」';
  var AVATAR_PALETTE = [
    '#e11d48',
    '#2563eb',
    '#7c3aed',
    '#0891b2',
    '#059669',
    '#d97706',
    '#dc2626',
    '#4f46e5'
  ];

  var LIKERT_ITEMS = [
    {
      key: 'q1_ease',
      construct: '筛选体验',
      title: '1. 快速锁定目标',
      desc: '在这一版里，我能很快挑出想看的视频，不用费劲逐条试错'
    },
    {
      key: 'q2_annoyance',
      construct: '筛选体验',
      reverse: true,
      reverseTag: '反向题 · 请留意方向',
      title: '2. 频繁撞见无聊内容',
      desc: '刷这一版时，我经常被迫看到完全提不起兴趣的视频，让人有点烦躁'
    },
    {
      key: 'q3_quality',
      construct: '内容质量',
      title: '3. 内容制作水准',
      desc: '这一版推送的视频整体制作精良、有看点，不像凑数的低质视频'
    },
    {
      key: 'q4_appeal',
      construct: '内容质量',
      title: '4. 观看与互动吸引力',
      desc: '这一版里有不少真正勾起我兴趣、让我愿意停下来看完或点赞的视频'
    },
    {
      key: 'q5_diversity',
      construct: '多元与惊喜',
      title: '5. 题材丰富多元',
      desc: '这一版的视频类型丰富多样，没有被单一套路（如搞笑段子）刷屏'
    },
    {
      key: 'q6_serendipity',
      construct: '多元与惊喜',
      title: '6. 意外发现惊喜',
      desc: '这一版让我偶遇了平时很少刷到、但点开后意外觉得很有意思的新领域内容'
    },
    {
      key: 'q7_decocoon',
      construct: '破茧与意愿',
      title: '7. 跳出推荐局限',
      desc: '我觉得这一版能真正帮我走出日常的同质化推荐、拓宽眼界'
    },
    {
      key: 'q8_reuse',
      construct: '破茧与意愿',
      title: '8. 持续使用与满意',
      desc: '如果常用短视频软件提供这一版探索模式，刷腻时我愿意经常切过来用，整体体验令我满意'
    }
  ];

  var state = {
    currentStep: 'step-intro',
    sessionId: null,
    receiptId: null,
    orderCode: null,
    hotSwap: 0,
    baselineCategoryOptions: [],
    balancedCategories: [],
    videoById: {},
    demographics: {
      gender: '',
      grade_role: '',
      daily_hours: '',
      ever_disabled_rec: '',
      b1_fatigue: 0,
      b2_openness: 0
    },
    baselineFavorites: [],
    roundGuideSeen: false,
    roundsPlan: [],
    activeRoundIdx: 0,
    completedRounds: [],
    pendingRoundMetrics: null,
    ranking: {
      rank_1: '',
      rank_2: '',
      rank_3: ''
    },
    top1Reasons: [],
    rank3Reasons: [],
    openFeedback: '',
    doneData: null,
    round: null
  };

  var currentRatings = {};
  var tickTimer = null;
  var lastTickTs = 0;
  var lastSaveTs = 0;
  var dualObserver = null;
  var singleObserver = null;
  var toastTimer = null;
  var wheelLockUntil = 0;
  var localCommentSeq = 0;

  var audioUnlocked = false;
  var globalMuted = false;
  var autoplayMutedFallback = false;

  // HistoryGuard state
  var historySeq = 0;
  var overlayStack = [];
  var isPopHandling = false;
  var pendingBackTokens = [];

  function $(id) {
    return document.getElementById(id);
  }

  function formatMMSS(totalSeconds) {
    var sec = Math.max(0, Math.floor(totalSeconds || 0));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? '0' + m : String(m)) + ':' + (s < 10 ? '0' + s : String(s));
  }

  function normalizeRelPath(rawUrl) {
    var s = String(rawUrl || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    return s.replace(/^\.\//, '').replace(/^\/+/, '');
  }

  function buildMediaUrl(base, rawRelPath, cacheBustToken) {
    var rel = normalizeRelPath(rawRelPath);
    if (!rel) return '';
    if (/^https?:\/\//i.test(rel)) return rel;
    var url;
    if (!base) {
      url = '/' + rel;
    } else if (base === '.') {
      url = './' + rel;
    } else {
      url = base.replace(/\/+$/, '') + '/' + rel;
    }
    if (cacheBustToken) {
      url += (url.indexOf('?') >= 0 ? '&' : '?') + '_r=' + encodeURIComponent(cacheBustToken);
    }
    return url;
  }

  function isPortraitVideo(video) {
    if (!video) return true;
    if (video.orientation === 'portrait') return true;
    if (video.orientation === 'landscape') return false;
    var w = Number(video.width) || 480;
    var h = Number(video.height) || 640;
    return w / h < 0.85;
  }

  function svgIcon(name, size) {
    var s = size || 20;
    switch (name) {
      case 'heart-solid':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="currentColor">' +
          '<path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>' +
          '</svg>'
        );
      case 'heart-outline':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
          '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>' +
          '</svg>'
        );
      case 'star-solid':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="currentColor">' +
          '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>' +
          '</svg>'
        );
      case 'comment':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="currentColor">' +
          '<path d="M20 2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4V4c0-1.1-.9-2-2-2z"/>' +
          '</svg>'
        );
      case 'volume-on':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
          '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/>' +
          '<path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>' +
          '</svg>'
        );
      case 'volume-off':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
          '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/>' +
          '<line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>' +
          '</svg>'
        );
      case 'play-mini':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="currentColor">' +
          '<polygon points="7,4 20,12 7,20"/>' +
          '</svg>'
        );
      case 'broken-image':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
          '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>' +
          '</svg>'
        );
      case 'refresh':
        return (
          '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
          '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>' +
          '</svg>'
        );
      default:
        return '';
    }
  }

  function showScreen(screenId) {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) {
      screens[i].classList.remove('active');
    }
    var target = $(screenId);
    if (target) {
      target.classList.add('active');
    }
    state.currentStep = screenId;
  }

  function showError(bannerId, message) {
    var el = $(bannerId);
    if (!el) return;
    if (!message) {
      el.textContent = '';
      el.classList.add('hidden');
      return;
    }
    el.textContent = message;
    el.classList.remove('hidden');
  }

  function showToast(message, durationMs) {
    var el = $('feed-toast');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, durationMs || 2400);
  }

  // -------------------- HistoryGuard & Session Persistence --------------------

  function pushHistoryState(tag) {
    historySeq += 1;
    try {
      history.pushState({ hci: tag, seq: historySeq }, '', window.location.href);
    } catch (err) {}
  }

  function pushOverlayHistory(name) {
    if (overlayStack[overlayStack.length - 1] !== name) {
      overlayStack.push(name);
      pushHistoryState(name);
    }
  }

  function consumeProgrammaticBack() {
    if (pendingBackTokens.length > 0) {
      pendingBackTokens.shift();
      return true;
    }
    return false;
  }

  function popOverlayHistory(name, fromPopstate) {
    var idx = overlayStack.lastIndexOf(name);
    if (idx >= 0) {
      overlayStack.splice(idx, 1);
    }
    if (!fromPopstate && idx >= 0 && !isPopHandling) {
      var tok = ++historySeq;
      pendingBackTokens.push(tok);
      setTimeout(function () {
        var pos = pendingBackTokens.indexOf(tok);
        if (pos >= 0) {
          pendingBackTokens.splice(pos, 1);
        }
      }, 450);
      try {
        history.back();
      } catch (err) {}
    }
  }

  function clearOverlayStack() {
    overlayStack = [];
  }

  function initHistoryGuard() {
    window.addEventListener('popstate', function () {
      if (consumeProgrammaticBack()) {
        return;
      }
      isPopHandling = true;
      try {
        if ($('round-guide-modal') && !$('round-guide-modal').classList.contains('hidden')) {
          closeRoundGuideModal(true);
          return;
        }
        if (!$('exit-confirm-modal').classList.contains('hidden')) {
          closeExitConfirmModal(true);
          return;
        }
        if (!$('detail-modal').classList.contains('hidden')) {
          closeDualDetail(true);
          return;
        }
        if (!$('single-comments-drawer').classList.contains('hidden')) {
          closeSingleDrawer(true);
          return;
        }
        if (state.currentStep === 'step-presurvey') {
          showScreen('step-intro');
          saveSessionProgress(true);
          return;
        }
        if (
          state.currentStep === 'step-feed' ||
          state.currentStep === 'step-rating' ||
          state.currentStep === 'step-final' ||
          state.currentStep === 'step-done'
        ) {
          pushHistoryState(state.currentStep);
          showToast(GUARD_TOAST_TEXT, 3200);
        }
      } finally {
        isPopHandling = false;
      }
    });
  }

  function saveSessionProgress(force) {
    var now = Date.now();
    if (!force && now - lastSaveTs < 900) return;
    lastSaveTs = now;

    if (!state.sessionId || state.currentStep === 'step-intro') {
      if (state.currentStep === 'step-intro') {
        try {
          var existingRaw = sessionStorage.getItem(SESSION_STORAGE_KEY);
          if (existingRaw) {
            var existingObj = JSON.parse(existingRaw);
            existingObj.currentStep = 'step-intro';
            sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(existingObj));
          }
        } catch (err) {}
      }
      return;
    }

    var catalogList = [];
    var vidKeys = Object.keys(state.videoById);
    for (var i = 0; i < vidKeys.length; i++) {
      catalogList.push(state.videoById[vidKeys[i]]);
    }

    var roundPlansCompact = [];
    for (var p = 0; p < state.roundsPlan.length; p++) {
      var rp = state.roundsPlan[p];
      roundPlansCompact.push({
        round_index: rp.round_index,
        label: rp.label,
        condition: rp.condition,
        layout: rp.layout,
        pool: rp.pool,
        videoIds: rp.videos.map(function (v) {
          return v.id;
        })
      });
    }

    var roundSnapshot = null;
    if (state.round) {
      var r = state.round;
      roundSnapshot = {
        exposedIds: r.exposedIds.slice(),
        engagedIds: r.engagedIds.slice(),
        likedIds: r.likedIds.slice(),
        favoritedIds: r.favoritedIds.slice(),
        detailOpensCount: r.detailOpensCount,
        commentActionsCount: r.commentActionsCount || 0,
        nudgeShown: Boolean(r.nudgeShown),
        likedCommentsMap: r.likedCommentsMap || {},
        localCommentsByVideo: r.localCommentsByVideo || {},
        dwellMsByVideo: r.dwellMsByVideo,
        activeElapsedMs: r.activeElapsedMs,
        finishUnlocked: r.finishUnlocked,
        singleIdx: r.singleIdx,
        dualScrollTop: $('dual-scroll') ? $('dual-scroll').scrollTop : 0
      };
    }

    var payload = {
      v: 3,
      urlQuery: window.location.search || '',
      currentStep: state.currentStep,
      sessionId: state.sessionId,
      receiptId: state.receiptId,
      orderCode: state.orderCode,
      hotSwap: state.hotSwap,
      baselineCategoryOptions: state.baselineCategoryOptions,
      balancedCategories: state.balancedCategories,
      catalogList: catalogList,
      demographics: state.demographics,
      baselineFavorites: state.baselineFavorites,
      roundGuideSeen: Boolean(state.roundGuideSeen),
      roundsPlanCompact: roundPlansCompact,
      activeRoundIdx: state.activeRoundIdx,
      completedRounds: state.completedRounds,
      pendingRoundMetrics: state.pendingRoundMetrics,
      currentRatings: currentRatings,
      ranking: state.ranking,
      top1Reasons: state.top1Reasons.slice(),
      rank3Reasons: state.rank3Reasons.slice(),
      openFeedback: $('open-feedback') ? $('open-feedback').value : state.openFeedback,
      doneData: state.doneData,
      roundSnapshot: roundSnapshot
    };

    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {}
  }

  function clearSessionProgress() {
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch (err) {}
  }

  function tryRestoreSession() {
    var raw = null;
    try {
      raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    } catch (err) {
      return false;
    }
    if (!raw) return false;

    var saved = null;
    try {
      saved = JSON.parse(raw);
    } catch (err) {
      return false;
    }
    if (!saved || saved.v !== 3 || !saved.sessionId || !saved.roundsPlanCompact || saved.roundsPlanCompact.length !== 3) {
      return false;
    }

    // If URL query explicitly specifies a different order/seq, don't override with stale session
    var curQuery = window.location.search || '';
    if (curQuery && saved.urlQuery !== curQuery) {
      clearSessionProgress();
      return false;
    }
    if (!saved.currentStep || saved.currentStep === 'step-intro') {
      return false;
    }

    var videoById = {};
    var catList = saved.catalogList || [];
    for (var i = 0; i < catList.length; i++) {
      videoById[catList[i].id] = catList[i];
    }

    var restoredPlans = [];
    for (var p = 0; p < saved.roundsPlanCompact.length; p++) {
      var rp = saved.roundsPlanCompact[p];
      var vids = [];
      for (var k = 0; k < rp.videoIds.length; k++) {
        var vObj = videoById[rp.videoIds[k]];
        if (!vObj) return false;
        vids.push(vObj);
      }
      restoredPlans.push({
        round_index: rp.round_index,
        label: rp.label,
        condition: rp.condition,
        layout: rp.layout,
        pool: rp.pool,
        videos: vids
      });
    }

    state.sessionId = saved.sessionId;
    state.receiptId = saved.receiptId || String(saved.sessionId).slice(0, 8).toUpperCase();
    state.orderCode = saved.orderCode;
    state.hotSwap = saved.hotSwap || 0;
    state.baselineCategoryOptions = saved.baselineCategoryOptions || [];
    state.balancedCategories = saved.balancedCategories || [];
    state.videoById = videoById;
    state.roundsPlan = restoredPlans;
    state.demographics = saved.demographics || {
      gender: '',
      grade_role: '',
      daily_hours: '',
      ever_disabled_rec: '',
      b1_fatigue: 0,
      b2_openness: 0
    };
    state.baselineFavorites = saved.baselineFavorites || [];
    state.roundGuideSeen = Boolean(saved.roundGuideSeen);
    state.activeRoundIdx = saved.activeRoundIdx || 0;
    state.completedRounds = saved.completedRounds || [];
    state.pendingRoundMetrics = saved.pendingRoundMetrics || null;
    state.ranking = saved.ranking || { rank_1: '', rank_2: '', rank_3: '' };
    state.top1Reasons = Array.isArray(saved.top1Reasons) ? saved.top1Reasons.slice() : [];
    state.rank3Reasons = Array.isArray(saved.rank3Reasons) ? saved.rank3Reasons.slice() : [];
    state.openFeedback = saved.openFeedback || '';
    state.doneData = saved.doneData || null;
    currentRatings = saved.currentRatings || {};

    if ($('round-guide-modal')) {
      $('round-guide-modal').classList.add('hidden');
    }

    try {
      history.replaceState({ hci: 'guard-root', seq: 0 }, '', window.location.href);
    } catch (err) {}

    $('consent-checkbox').checked = true;
    $('btn-start').disabled = false;
    renderBaselineCategories(state.baselineFavorites);
    restorePresurveySelections();

    if (saved.currentStep === 'step-presurvey') {
      showScreen('step-presurvey');
      pushHistoryState('step-presurvey');
      preloadCovers(state.roundsPlan[0].videos.slice(0, 6));
    } else if (saved.currentStep === 'step-feed') {
      startRound(state.activeRoundIdx, saved.roundSnapshot, true);
      pushHistoryState('step-feed');
    } else if (saved.currentStep === 'step-rating' && state.pendingRoundMetrics) {
      openRatingStep(Boolean(state.pendingRoundMetrics.early_exit), currentRatings, true);
      pushHistoryState('step-rating');
    } else if (saved.currentStep === 'step-final') {
      openFinalStep(true);
      $('open-feedback').value = state.openFeedback || '';
      pushHistoryState('step-final');
    } else if (saved.currentStep === 'step-done') {
      applyDoneUI(state.doneData);
      showScreen('step-done');
      pushHistoryState('step-done');
    } else {
      return false;
    }

    if (saved.currentStep !== 'step-done') {
      $('resume-banner').classList.remove('hidden');
    }
    return true;
  }

  // -------------------- Resilient Image & Video Loading --------------------

  function loadResilientImage(imgEl, rawRelPath, wrapEl) {
    if (!imgEl) return;
    var relPath = normalizeRelPath(rawRelPath);
    var token = (imgEl._imgLoadToken || 0) + 1;
    imgEl._imgLoadToken = token;

    imgEl.classList.remove('is-loaded');
    imgEl.classList.add('img-fade');
    if (wrapEl) {
      wrapEl.classList.add('media-skeleton');
      wrapEl.classList.remove('is-loaded');
      wrapEl.classList.remove('img-failed');
    }

    var attempts = [];
    for (var b = 0; b < CDN_BASES.length; b++) {
      attempts.push({ base: CDN_BASES[b], retry: 0 });
      attempts.push({ base: CDN_BASES[b], retry: 1 });
      attempts.push({ base: CDN_BASES[b], retry: 2 });
    }

    var attemptIdx = 0;

    function markLoaded() {
      if (imgEl._imgLoadToken !== token) return;
      imgEl.classList.add('is-loaded');
      if (wrapEl) {
        wrapEl.classList.add('is-loaded');
        wrapEl.classList.remove('img-failed');
      }
    }

    function tryNext() {
      if (imgEl._imgLoadToken !== token) return;
      if (attemptIdx >= attempts.length) {
        if (wrapEl) {
          wrapEl.classList.remove('media-skeleton');
          wrapEl.classList.add('img-failed');
        }
        return;
      }
      var cur = attempts[attemptIdx++];
      var cacheBust = cur.retry > 0 ? cur.retry + '_' + Date.now() : null;
      imgEl.src = buildMediaUrl(cur.base, relPath, cacheBust);
    }

    imgEl.onload = markLoaded;
    imgEl.onerror = tryNext;

    tryNext();
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      markLoaded();
    }
  }

  function preloadCovers(videos) {
    if (!videos || videos.length === 0) return;
    for (var i = 0; i < videos.length; i++) {
      (function (v) {
        var rel = normalizeRelPath(v.cover_url);
        if (!rel) return;
        var img = new Image();
        var baseIdx = 0;
        img.onerror = function () {
          baseIdx += 1;
          if (baseIdx < CDN_BASES.length) {
            img.src = buildMediaUrl(CDN_BASES[baseIdx], rel, null);
          }
        };
        img.src = buildMediaUrl(CDN_BASES[0], rel, null);
      })(videos[i]);
    }
  }

  function applyVideoAttributes(videoEl) {
    videoEl.setAttribute('playsinline', '');
    videoEl.setAttribute('webkit-playsinline', '');
    videoEl.setAttribute('x5-playsinline', '');
    videoEl.setAttribute('x5-video-player-type', 'h5-page');
    videoEl.setAttribute('x5-video-player-fullscreen', 'false');
    videoEl.playsInline = true;
    videoEl.loop = true;
    videoEl.preload = 'auto';
  }

  function unloadVideoEl(videoEl) {
    if (!videoEl) return;
    if (typeof videoEl._cleanupResilience === 'function') {
      videoEl._cleanupResilience();
      videoEl._cleanupResilience = null;
    }
    videoEl._boundVideoId = null;
    videoEl._isPreload = false;
    videoEl._loadFailed = false;
    videoEl._activateFromPreload = null;
    videoEl._retryLoad = null;
    try {
      videoEl.pause();
    } catch (err) {}
    if (videoEl.hasAttribute('src')) {
      videoEl.removeAttribute('src');
      try {
        videoEl.load();
      } catch (err) {}
    }
  }

  function attemptPlayVideo(videoEl, unlockBtnEl) {
    if (!videoEl) return;
    videoEl.muted = globalMuted;
    var playPromise;
    try {
      playPromise = videoEl.play();
    } catch (err) {
      return;
    }
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(function () {
          if (!videoEl.muted && unlockBtnEl) {
            unlockBtnEl.classList.add('hidden');
          }
          syncAllMuteButtons();
        })
        .catch(function (err) {
          if (err && err.name === 'AbortError') return;
          // Autoplay with sound rejected -> fallback to muted autoplay & surface unlock pill
          videoEl.muted = true;
          autoplayMutedFallback = true;
          if (unlockBtnEl) {
            unlockBtnEl.classList.remove('hidden');
          }
          syncAllMuteButtons();
          try {
            var p2 = videoEl.play();
            if (p2 && typeof p2.catch === 'function') {
              p2.catch(function () {});
            }
          } catch (e2) {}
        });
    }
  }

  function loadResilientVideo(videoEl, rawRelPath, rawPosterPath, opts) {
    if (!videoEl) return;
    opts = opts || {};
    if (typeof videoEl._cleanupResilience === 'function') {
      videoEl._cleanupResilience();
    }

    applyVideoAttributes(videoEl);
    var relPath = normalizeRelPath(rawRelPath);
    var posterPath = normalizeRelPath(rawPosterPath);
    if (posterPath) {
      videoEl.poster = buildMediaUrl(CDN_BASES[0], posterPath, null);
    }

    var token = (videoEl._videoToken || 0) + 1;
    videoEl._videoToken = token;
    videoEl._boundVideoId = opts.videoId || relPath;
    videoEl._isPreload = Boolean(opts.isPreload);
    videoEl._loadFailed = false;

    var candidates = [];
    for (var b = 0; b < CDN_BASES.length; b++) {
      candidates.push(buildMediaUrl(CDN_BASES[b], relPath, null));
    }
    for (var b2 = 0; b2 < CDN_BASES.length; b2++) {
      candidates.push(buildMediaUrl(CDN_BASES[b2], relPath, 'r_' + Date.now()));
    }

    var candIdx = 0;
    var hasLoadedData = false;
    var stallTimer = null;

    function isAlive() {
      return videoEl._videoToken === token;
    }

    function clearStallTimer() {
      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }
    }

    function startStallTimer() {
      clearStallTimer();
      if (videoEl._isPreload || hasLoadedData) return;
      if (typeof opts.isUserPaused === 'function' && opts.isUserPaused()) return;
      stallTimer = setTimeout(function () {
        if (!isAlive() || hasLoadedData || videoEl._isPreload) return;
        if (typeof opts.isUserPaused === 'function' && opts.isUserPaused()) return;
        if (videoEl.readyState >= 2) {
          hasLoadedData = true;
          if (opts.onLoadingChange) opts.onLoadingChange(false);
          return;
        }
        failoverNext();
      }, 7000);
    }

    function failoverNext() {
      if (!isAlive()) return;
      clearStallTimer();
      if (candIdx >= candidates.length) {
        videoEl._loadFailed = true;
        if (opts.onLoadingChange) opts.onLoadingChange(false);
        if (opts.onErrorOverlay) opts.onErrorOverlay(true);
        return;
      }
      var nextUrl = candidates[candIdx++];
      hasLoadedData = false;
      if (opts.onErrorOverlay) opts.onErrorOverlay(false);
      if (!videoEl._isPreload && opts.onLoadingChange) {
        opts.onLoadingChange(true);
      }
      videoEl.src = nextUrl;
      try {
        videoEl.load();
      } catch (err) {}
      if (!videoEl._isPreload && opts.autoplay) {
        attemptPlayVideo(videoEl, opts.unlockBtnEl);
        startStallTimer();
      }
    }

    function onLoadStart() {
      if (!isAlive() || videoEl._isPreload) return;
      if (!hasLoadedData && opts.onLoadingChange) {
        opts.onLoadingChange(true);
      }
    }

    function onWaiting() {
      if (!isAlive() || videoEl._isPreload) return;
      if (opts.onLoadingChange) {
        opts.onLoadingChange(true);
      }
    }

    function onReadyEvt() {
      if (!isAlive()) return;
      if (videoEl.readyState >= 2) {
        hasLoadedData = true;
      }
      clearStallTimer();
      if (opts.onLoadingChange) opts.onLoadingChange(false);
      if (opts.onErrorOverlay) opts.onErrorOverlay(false);
      if (opts.onReady) opts.onReady();
    }

    function onTimeUpdate() {
      if (!isAlive()) return;
      if (videoEl.readyState >= 2) {
        hasLoadedData = true;
        clearStallTimer();
      }
      if (opts.onTimeProgress) {
        opts.onTimeProgress(videoEl);
      }
    }

    function onErrorEvt() {
      if (!isAlive()) return;
      failoverNext();
    }

    videoEl.addEventListener('loadstart', onLoadStart);
    videoEl.addEventListener('waiting', onWaiting);
    videoEl.addEventListener('loadeddata', onReadyEvt);
    videoEl.addEventListener('canplay', onReadyEvt);
    videoEl.addEventListener('playing', onReadyEvt);
    videoEl.addEventListener('timeupdate', onTimeUpdate);
    videoEl.addEventListener('error', onErrorEvt);

    videoEl._cleanupResilience = function () {
      videoEl._videoToken = token + 1;
      clearStallTimer();
      videoEl.removeEventListener('loadstart', onLoadStart);
      videoEl.removeEventListener('waiting', onWaiting);
      videoEl.removeEventListener('loadeddata', onReadyEvt);
      videoEl.removeEventListener('canplay', onReadyEvt);
      videoEl.removeEventListener('playing', onReadyEvt);
      videoEl.removeEventListener('timeupdate', onTimeUpdate);
      videoEl.removeEventListener('error', onErrorEvt);
    };

    videoEl._activateFromPreload = function (activeOpts) {
      if (!isAlive()) return;
      if (activeOpts) {
        opts.unlockBtnEl = activeOpts.unlockBtnEl || opts.unlockBtnEl;
        opts.isUserPaused = activeOpts.isUserPaused || opts.isUserPaused;
        opts.onLoadingChange = activeOpts.onLoadingChange || opts.onLoadingChange;
        opts.onErrorOverlay = activeOpts.onErrorOverlay || opts.onErrorOverlay;
        opts.onTimeProgress = activeOpts.onTimeProgress || opts.onTimeProgress;
        opts.autoplay = activeOpts.autoplay !== undefined ? activeOpts.autoplay : true;
      }
      videoEl._isPreload = false;
      if (videoEl._loadFailed) {
        if (opts.onLoadingChange) opts.onLoadingChange(false);
        if (opts.onErrorOverlay) opts.onErrorOverlay(true);
        return;
      }
      if (opts.onErrorOverlay) opts.onErrorOverlay(false);
      if (videoEl.readyState >= 2) {
        hasLoadedData = true;
        if (opts.onLoadingChange) opts.onLoadingChange(false);
      } else {
        if (opts.onLoadingChange) opts.onLoadingChange(true);
        startStallTimer();
      }
      if (opts.autoplay) {
        attemptPlayVideo(videoEl, opts.unlockBtnEl);
      }
    };

    videoEl._retryLoad = function () {
      if (!isAlive()) return;
      candIdx = 0;
      hasLoadedData = false;
      videoEl._loadFailed = false;
      videoEl._isPreload = false;
      failoverNext();
    };

    if (videoEl._isPreload) {
      videoEl.muted = true;
    }
    failoverNext();
  }

  function getActiveVideoEl() {
    var r = state.round;
    if (!r || state.currentStep !== 'step-feed') return null;
    if (r.layout === 'single') {
      var slide = document.querySelector('#single-scroller .single-slide[data-idx="' + r.singleIdx + '"]');
      return slide ? slide.querySelector('video') : null;
    }
    if (r.detailVideo && !$('detail-modal').classList.contains('hidden')) {
      return $('detail-video');
    }
    return null;
  }

  function getActiveUnlockPill() {
    var r = state.round;
    if (!r) return null;
    return r.layout === 'single' ? $('btn-single-audio-unlock') : $('btn-detail-audio-unlock');
  }

  function syncAllMuteButtons() {
    var mutedNow = globalMuted || autoplayMutedFallback;
    var iconMarkup = svgIcon(mutedNow ? 'volume-off' : 'volume-on', 24);
    var detailIcon = svgIcon(mutedNow ? 'volume-off' : 'volume-on', 16);

    var muteBtns = document.querySelectorAll('.js-mute-btn');
    for (var i = 0; i < muteBtns.length; i++) {
      var iconWrap = muteBtns[i].querySelector('.js-mute-icon');
      var lbl = muteBtns[i].querySelector('.js-mute-label');
      if (iconWrap) iconWrap.innerHTML = iconMarkup;
      if (lbl) lbl.textContent = mutedNow ? '静音' : '声音';
    }
    var detailMute = $('btn-detail-mute');
    if (detailMute) {
      detailMute.innerHTML = detailIcon;
    }
  }

  function unlockAudioFromUserGesture() {
    audioUnlocked = true;
    globalMuted = false;
    autoplayMutedFallback = false;
    $('btn-single-audio-unlock').classList.add('hidden');
    $('btn-detail-audio-unlock').classList.add('hidden');

    var activeV = getActiveVideoEl();
    if (activeV) {
      activeV.muted = false;
      if (activeV.paused && state.round && !state.round.userPausedVideo) {
        attemptPlayVideo(activeV, getActiveUnlockPill());
      }
    }
    syncAllMuteButtons();
  }

  function toggleGlobalMute() {
    audioUnlocked = true;
    if (autoplayMutedFallback) {
      globalMuted = false;
      autoplayMutedFallback = false;
    } else {
      globalMuted = !globalMuted;
    }
    if (!globalMuted) {
      $('btn-single-audio-unlock').classList.add('hidden');
      $('btn-detail-audio-unlock').classList.add('hidden');
    }
    var activeV = getActiveVideoEl();
    if (activeV) {
      activeV.muted = globalMuted;
      if (!globalMuted && activeV.paused && state.round && !state.round.userPausedVideo) {
        attemptPlayVideo(activeV, getActiveUnlockPill());
      }
    }
    syncAllMuteButtons();
  }

  // -------------------- Deterministic RNG, Balancing & Metrics --------------------

  function secureRandomInt(maxExclusive) {
    if (window.crypto && window.crypto.getRandomValues) {
      var buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      return buf[0] % maxExclusive;
    }
    return Math.floor(Math.random() * maxExclusive);
  }

  function generateSessionId() {
    if (window.crypto && window.crypto.getRandomValues) {
      var bytes = new Uint8Array(8);
      window.crypto.getRandomValues(bytes);
      var hex = '';
      for (var i = 0; i < bytes.length; i++) {
        hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
      }
      return hex;
    }
    var fallback = '';
    for (var k = 0; k < 16; k++) {
      fallback += Math.floor(Math.random() * 16).toString(16);
    }
    return fallback;
  }

  function xmur3(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }

  function mulberry32(seedInt) {
    var a = seedInt >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleInPlace(arr, rngFn) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rngFn() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function conditionConfig(condition, hotSwap) {
    if (condition === 'A') {
      return { layout: 'single', pool: hotSwap === 0 ? 'hot_1' : 'hot_2' };
    }
    if (condition === 'B') {
      return { layout: 'dual', pool: hotSwap === 0 ? 'hot_2' : 'hot_1' };
    }
    return { layout: 'dual', pool: 'balanced' };
  }

  function buildRoundVideos(videosByPool, balancedCategories, pool, seedStr) {
    var seedGen = xmur3(seedStr);
    var rng = mulberry32(seedGen());
    var poolVideos = (videosByPool[pool] || []).slice().sort(function (a, b) {
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    if (pool === 'hot_1' || pool === 'hot_2') {
      return shuffleInPlace(poolVideos, rng);
    }

    var grouped = {};
    for (var c = 0; c < balancedCategories.length; c++) {
      grouped[balancedCategories[c]] = [];
    }
    for (var i = 0; i < poolVideos.length; i++) {
      var v = poolVideos[i];
      if (grouped[v.category]) {
        grouped[v.category].push(v);
      }
    }
    for (var k = 0; k < balancedCategories.length; k++) {
      shuffleInPlace(grouped[balancedCategories[k]], rng);
    }

    var blockCount = balancedCategories.length > 0 ? grouped[balancedCategories[0]].length : 0;
    var catsOrder = shuffleInPlace(balancedCategories.slice(), rng);
    var interleaved = [];
    for (var b = 0; b < blockCount; b++) {
      for (var ci = 0; ci < catsOrder.length; ci++) {
        if (grouped[catsOrder[ci]][b]) {
          interleaved.push(grouped[catsOrder[ci]][b]);
        }
      }
    }
    return interleaved;
  }

  function dedupePreserveOrder(arr) {
    var seen = {};
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      if (!seen[arr[i]]) {
        seen[arr[i]] = true;
        out.push(arr[i]);
      }
    }
    return out;
  }

  function computeDiversity(categories) {
    var n = categories.length;
    if (n === 0) return { h: 0, eff: 0 };
    var counts = {};
    for (var i = 0; i < n; i++) {
      counts[categories[i]] = (counts[categories[i]] || 0) + 1;
    }
    var h = 0;
    var keys = Object.keys(counts);
    for (var k = 0; k < keys.length; k++) {
      var p = counts[keys[k]] / n;
      if (p > 0) {
        h -= p * Math.log(p);
      }
    }
    return {
      h: Number(h.toFixed(6)),
      eff: Number(Math.exp(h).toFixed(6))
    };
  }

  function utf8ToBase64Url(str) {
    var b64;
    if (typeof TextEncoder !== 'undefined') {
      var bytes = new TextEncoder().encode(str);
      var bin = '';
      for (var i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
      }
      b64 = btoa(bin);
    } else {
      b64 = btoa(unescape(encodeURIComponent(str)));
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function encodeReceiptV1(payloadObj) {
    var jsonStr = JSON.stringify(payloadObj);
    if (typeof TextEncoder !== 'undefined') {
      var bytes = new TextEncoder().encode(jsonStr);
      var bin = '';
      for (var i = 0; i < bytes.length; i++) {
        bin += String.fromCharCode(bytes[i]);
      }
      return 'HCI1:' + btoa(bin);
    }
    return 'HCI1:' + btoa(unescape(encodeURIComponent(jsonStr)));
  }

  function encodePoolBitmask(idList, pool) {
    var prefix =
      pool === 'hot_1'
        ? 'h1_'
        : pool === 'hot_2'
          ? 'h2_'
          : pool === 'balanced'
            ? 'b_'
            : '';
    var mask = 0;
    if (!Array.isArray(idList)) return '0';
    for (var i = 0; i < idList.length; i++) {
      var vid = String(idList[i] || '').trim();
      if (!vid) continue;
      if (prefix && vid.indexOf(prefix) !== 0) continue;
      var numStr = prefix ? vid.slice(prefix.length) : vid.split('_').pop();
      var num = parseInt(numStr, 10);
      if (!isNaN(num) && num >= 1 && num <= 24) {
        mask = (mask | (1 << (num - 1))) >>> 0;
      }
    }
    return (mask >>> 0).toString(16);
  }

  function resolveSessionOrder() {
    var search = window.location.search || '';
    var params = typeof URLSearchParams !== 'undefined' ? new URLSearchParams(search) : null;
    if (params) {
      var orderParam = (params.get('order') || '').toUpperCase().trim();
      var seqParam = params.get('seq');
      if (LATIN_ORDERS.indexOf(orderParam) >= 0) {
        return {
          orderCode: orderParam,
          hotSwap: secureRandomInt(2)
        };
      }
      if (seqParam !== null && /^\d+$/.test(seqParam)) {
        var seqNum = parseInt(seqParam, 10);
        return {
          orderCode: LATIN_ORDERS[seqNum % 6],
          hotSwap: Math.floor(seqNum / 6) % 2
        };
      }
    }
    var rndSeq = secureRandomInt(12);
    return {
      orderCode: LATIN_ORDERS[rndSeq % 6],
      hotSwap: Math.floor(rndSeq / 6) % 2
    };
  }

  function getCommentAvatarColor(name) {
    var s = String(name || '');
    if (s === '我（匿名参与者）') return '#fe2c55';
    var h = 0;
    for (var i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) % 1000003;
    }
    return AVATAR_PALETTE[Math.abs(h) % AVATAR_PALETTE.length];
  }

  function renderCommentsForVideo(container, video) {
    container.innerHTML = '';
    if (!video) return;
    var r = state.round;
    var localList =
      r && r.localCommentsByVideo && Array.isArray(r.localCommentsByVideo[video.id])
        ? r.localCommentsByVideo[video.id]
        : [];
    var sampleList = Array.isArray(video.sample_comments) ? video.sample_comments : [];

    var combined = [];
    for (var l = 0; l < localList.length; l++) {
      combined.push({
        comment: localList[l],
        key: video.id + '::' + (localList[l]._localId || 'loc_' + l)
      });
    }
    for (var i = 0; i < sampleList.length; i++) {
      combined.push({
        comment: sampleList[i],
        key: video.id + '::orig_' + i
      });
    }

    if (combined.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'muted-note';
      empty.textContent = '暂无评论';
      container.appendChild(empty);
      return;
    }

    for (var k = 0; k < combined.length; k++) {
      (function (entry) {
        var c = entry.comment || {};
        var commentKey = entry.key;
        var isLiked = Boolean(r && r.likedCommentsMap && r.likedCommentsMap[commentKey]);
        var baseLikes = Number(c.likes !== undefined ? c.likes : 0) || 0;

        var item = document.createElement('div');
        item.className = 'comment-item';

        var avatar = document.createElement('span');
        avatar.className = 'avatar-dot comment-avatar';
        var userName = c.user || '网友';
        avatar.style.backgroundColor = getCommentAvatarColor(userName);
        avatar.textContent = userName.slice(0, 1);

        var main = document.createElement('div');
        main.className = 'comment-main';

        var head = document.createElement('div');
        head.className = 'comment-head';

        var meta = document.createElement('div');
        meta.className = 'comment-meta';

        var userSpan = document.createElement('span');
        userSpan.className = 'comment-user';
        userSpan.textContent = userName;
        meta.appendChild(userSpan);

        if (c.time_tag) {
          var timeSpan = document.createElement('span');
          timeSpan.className = 'comment-time';
          timeSpan.textContent = String(c.time_tag);
          meta.appendChild(timeSpan);
        }

        var likeBtn = document.createElement('button');
        likeBtn.type = 'button';
        likeBtn.className = 'comment-like-btn' + (isLiked ? ' liked active' : '');
        likeBtn.setAttribute('aria-label', '赞评论');

        function renderLikeBtnContent(likedNow) {
          var count = baseLikes + (likedNow ? 1 : 0);
          likeBtn.classList.toggle('liked', likedNow);
          likeBtn.classList.toggle('active', likedNow);
          likeBtn.innerHTML =
            svgIcon(likedNow ? 'heart-solid' : 'heart-outline', 13) +
            '<span>' +
            String(count) +
            '</span>';
        }
        renderLikeBtnContent(isLiked);

        likeBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          var curRound = state.round;
          if (!curRound) return;
          var nextLiked = !curRound.likedCommentsMap[commentKey];
          if (nextLiked) {
            curRound.likedCommentsMap[commentKey] = true;
          } else {
            delete curRound.likedCommentsMap[commentKey];
          }
          renderLikeBtnContent(nextLiked);
          markEngaged(video.id);
          curRound.commentActionsCount = (curRound.commentActionsCount || 0) + 1;
          saveSessionProgress(true);
        });

        head.appendChild(meta);
        head.appendChild(likeBtn);

        var bodyDiv = document.createElement('div');
        bodyDiv.className = 'comment-body';

        var rawReply = String(c.reply_to || '').trim();
        if (rawReply) {
          var replyPill = document.createElement('span');
          replyPill.className = 'comment-reply-pill';
          replyPill.textContent = rawReply.charAt(0) === '@' ? '回复 ' + rawReply : '回复 @' + rawReply;
          bodyDiv.appendChild(replyPill);
        }

        var textSpan = document.createElement('span');
        textSpan.className = 'comment-text';
        textSpan.textContent = c.text || '';
        bodyDiv.appendChild(textSpan);

        main.appendChild(head);
        main.appendChild(bodyDiv);

        item.appendChild(avatar);
        item.appendChild(main);
        container.appendChild(item);
      })(combined[k]);
    }
  }

  function submitLocalComment(inputEl, listContainer, video, scrollContainer) {
    var r = state.round;
    if (!r || !video || !inputEl || !listContainer) return;
    var rawText = (inputEl.value || '').trim();
    if (!rawText) {
      showToast('请先输入评论内容');
      inputEl.focus();
      return;
    }
    var clipped = rawText.slice(0, 80);
    localCommentSeq += 1;
    var newComment = {
      _localId: 'loc_' + Date.now() + '_' + localCommentSeq,
      user: '我（匿名参与者）',
      text: clipped,
      likes: 0,
      time_tag: '刚刚',
      reply_to: ''
    };
    if (!Array.isArray(r.localCommentsByVideo[video.id])) {
      r.localCommentsByVideo[video.id] = [];
    }
    r.localCommentsByVideo[video.id].unshift(newComment);
    inputEl.value = '';
    markEngaged(video.id);
    r.commentActionsCount = (r.commentActionsCount || 0) + 1;
    renderCommentsForVideo(listContainer, video);
    if (scrollContainer) {
      scrollContainer.scrollTop = Math.max(0, listContainer.offsetTop - 44);
    }
    saveSessionProgress(true);
    showToast('评论已发送');
  }

  function fetchResilientVideosJson() {
    var idx = 0;
    function attemptNext(lastErr) {
      if (idx >= CDN_BASES.length) {
        return Promise.reject(lastErr || new Error('所有素材源均加载失败'));
      }
      var url = buildMediaUrl(CDN_BASES[idx++], 'data/videos.json', null);
      return fetch(url)
        .then(function (resp) {
          if (!resp.ok) {
            throw new Error('HTTP ' + resp.status);
          }
          return resp.json();
        })
        .catch(function (err) {
          return attemptNext(err);
        });
    }
    return attemptNext(null);
  }

  // -------------------- Shared Stage Interactions (Tap / Double-Tap / Scrub) --------------------

  function spawnHeartBurst(layerEl, localX, localY) {
    if (!layerEl) return;
    var heart = document.createElement('div');
    heart.className = 'heart-burst-icon';
    heart.style.left = localX + 'px';
    heart.style.top = localY + 'px';
    heart.innerHTML = svgIcon('heart-solid', 82);
    layerEl.appendChild(heart);
    setTimeout(function () {
      if (heart.parentNode) {
        heart.parentNode.removeChild(heart);
      }
    }, 740);
  }

  function bindStageTapAndDoubleTap(stageEl, heartLayerEl, opts) {
    var lastTapTime = 0;
    var singleTapTimer = null;
    var downX = 0;
    var downY = 0;
    var moved = false;

    stageEl.addEventListener(
      'pointerdown',
      function (e) {
        downX = e.clientX;
        downY = e.clientY;
        moved = false;
      },
      { passive: true }
    );

    stageEl.addEventListener(
      'pointermove',
      function (e) {
        if (Math.abs(e.clientX - downX) > 10 || Math.abs(e.clientY - downY) > 10) {
          moved = true;
        }
      },
      { passive: true }
    );

    stageEl.addEventListener('click', function (e) {
      if (moved) return;
      if (opts.shouldIgnore && opts.shouldIgnore(e.target)) return;
      if (
        e.target.closest(
          'button, .slide-rail, .scrub-wrap, .video-retry-overlay, .audio-unlock-pill, .drawer-backdrop'
        )
      ) {
        return;
      }

      var now = Date.now();
      var rect = stageEl.getBoundingClientRect();
      var localX = e.clientX ? e.clientX - rect.left : rect.width / 2;
      var localY = e.clientY ? e.clientY - rect.top : rect.height / 2;

      if (now - lastTapTime < 260) {
        if (singleTapTimer) {
          clearTimeout(singleTapTimer);
          singleTapTimer = null;
        }
        lastTapTime = 0;
        spawnHeartBurst(heartLayerEl, localX, localY);
        if (opts.onDoubleTap) opts.onDoubleTap();
      } else {
        lastTapTime = now;
        singleTapTimer = setTimeout(function () {
          singleTapTimer = null;
          lastTapTime = 0;
          if (opts.onSingleTap) opts.onSingleTap();
        }, 250);
      }
    });
  }

  function attachScrubber(wrapEl, fillEl, getVideoEl, onSeekCb) {
    if (!wrapEl || !fillEl) return;
    var dragging = false;

    function applyClientX(clientX) {
      var rect = wrapEl.getBoundingClientRect();
      var ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      fillEl.style.width = (ratio * 100).toFixed(2) + '%';
      var v = getVideoEl();
      if (v && isFinite(v.duration) && v.duration > 0) {
        v.currentTime = ratio * v.duration;
      }
      if (onSeekCb) onSeekCb(v, ratio);
    }

    wrapEl.addEventListener('click', function (e) {
      e.stopPropagation();
    });

    wrapEl.addEventListener('pointerdown', function (e) {
      e.stopPropagation();
      dragging = true;
      wrapEl.classList.add('scrubbing');
      if (wrapEl.setPointerCapture) {
        try {
          wrapEl.setPointerCapture(e.pointerId);
        } catch (err) {}
      }
      applyClientX(e.clientX);
    });

    wrapEl.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      e.stopPropagation();
      applyClientX(e.clientX);
    });

    function endScrub(e) {
      if (!dragging) return;
      e.stopPropagation();
      dragging = false;
      wrapEl.classList.remove('scrubbing');
    }

    wrapEl.addEventListener('pointerup', endScrub);
    wrapEl.addEventListener('pointercancel', endScrub);
  }

  // -------------------- Step 1: Intro & Session Start --------------------

  function initIntro() {
    var consentBox = $('consent-checkbox');
    var startBtn = $('btn-start');

    consentBox.addEventListener('change', function () {
      startBtn.disabled = !consentBox.checked;
      showError('intro-error', '');
    });

    startBtn.addEventListener('click', function () {
      if (!consentBox.checked) {
        showError('intro-error', '请先勾选同意参与说明。');
        return;
      }

      // If user went back to Step 1 from Step 2, enter Step 2 without losing session
      if (state.sessionId && state.roundsPlan.length === 3) {
        showScreen('step-presurvey');
        pushHistoryState('step-presurvey');
        saveSessionProgress(true);
        return;
      }

      startBtn.disabled = true;
      startBtn.textContent = '正在加载实验内容...';
      showError('intro-error', '');

      var initPromise;
      if (IS_STATIC) {
        initPromise = fetchResilientVideosJson().then(function (catalog) {
          var verStr = catalog && catalog.version ? String(catalog.version) : '';
          var minRequired = verStr.indexOf('3') === 0 ? 72 : 48;
          if (!catalog || !Array.isArray(catalog.videos) || catalog.videos.length < minRequired) {
            throw new Error('视频素材数据不完整');
          }

          var videosByPool = { hot_1: [], hot_2: [], balanced: [] };
          var videoById = {};
          for (var i = 0; i < catalog.videos.length; i++) {
            var v = catalog.videos[i];
            videoById[v.id] = v;
            if (videosByPool[v.pool]) {
              videosByPool[v.pool].push(v);
            }
          }

          var assign = resolveSessionOrder();
          var sessionId = generateSessionId();
          var seedBase = generateSessionId();

          var rounds = [];
          for (var idx = 0; idx < 3; idx++) {
            var cond = assign.orderCode.charAt(idx);
            var cfg = conditionConfig(cond, assign.hotSwap);
            var roundVideos = buildRoundVideos(
              videosByPool,
              catalog.balanced_categories || [],
              cfg.pool,
              seedBase + ':' + (idx + 1) + ':' + cond + ':' + cfg.pool
            );
            rounds.push({
              round_index: idx + 1,
              label: ROUND_LABELS[idx],
              condition: cond,
              layout: cfg.layout,
              pool: cfg.pool,
              videos: roundVideos
            });
          }

          return {
            sessionId: sessionId,
            orderCode: assign.orderCode,
            hotSwap: assign.hotSwap,
            baselineCategoryOptions: catalog.baseline_category_options || [],
            balancedCategories: catalog.balanced_categories || [],
            videoById: videoById,
            rounds: rounds
          };
        });
      } else {
        initPromise = fetch('/api/session/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        })
          .then(function (resp) {
            if (!resp.ok) {
              throw new Error('服务器返回异常 (' + resp.status + ')');
            }
            return resp.json();
          })
          .then(function (data) {
            if (!data || !data.session_id || !data.rounds || data.rounds.length !== 3) {
              throw new Error('实验初始化数据不完整');
            }
            var videoById = {};
            for (var r = 0; r < data.rounds.length; r++) {
              var vids = data.rounds[r].videos || [];
              for (var k = 0; k < vids.length; k++) {
                videoById[vids[k].id] = vids[k];
              }
            }
            return {
              sessionId: data.session_id,
              orderCode: data.order_code,
              hotSwap: data.hot_swap || 0,
              baselineCategoryOptions: data.baseline_category_options || [],
              balancedCategories: [],
              videoById: videoById,
              rounds: data.rounds
            };
          });
      }

      initPromise
        .then(function (res) {
          state.sessionId = res.sessionId;
          state.receiptId = String(res.sessionId).slice(0, 8).toUpperCase();
          state.orderCode = res.orderCode;
          state.hotSwap = res.hotSwap;
          state.baselineCategoryOptions = res.baselineCategoryOptions;
          state.balancedCategories = res.balancedCategories;
          state.videoById = res.videoById;
          state.roundsPlan = res.rounds;

          renderBaselineCategories([]);
          preloadCovers(state.roundsPlan[0].videos.slice(0, 6));
          showScreen('step-presurvey');
          pushHistoryState('step-presurvey');
          saveSessionProgress(true);
        })
        .catch(function (err) {
          var prefix = IS_STATIC ? '无法加载实验素材，请刷新页面重试：' : '无法连接实验服务器，请稍后重试：';
          showError('intro-error', prefix + err.message);
        })
        .finally(function () {
          startBtn.disabled = !consentBox.checked;
          startBtn.textContent = '开始参与';
        });
    });
  }

  // -------------------- Step 2: Pre-survey --------------------

  function renderBaselineCategories(selectedInitial) {
    var container = $('baseline-categories');
    container.innerHTML = '';
    state.baselineFavorites = Array.isArray(selectedInitial) ? selectedInitial.slice() : [];
    updateFavCounter();

    for (var i = 0; i < state.baselineCategoryOptions.length; i++) {
      (function (catName) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chip';
        if (state.baselineFavorites.indexOf(catName) >= 0) {
          btn.classList.add('selected');
        }
        btn.textContent = catName;
        btn.setAttribute('data-cat', catName);
        btn.addEventListener('click', function () {
          var idx = state.baselineFavorites.indexOf(catName);
          if (idx >= 0) {
            state.baselineFavorites.splice(idx, 1);
            btn.classList.remove('selected');
            showError('presurvey-error', '');
          } else {
            if (state.baselineFavorites.length >= 3) {
              showError('presurvey-error', '最常刷的内容最多选择 3 类，可先点选取消一项再替换。');
              return;
            }
            state.baselineFavorites.push(catName);
            btn.classList.add('selected');
            showError('presurvey-error', '');
          }
          updateFavCounter();
          saveSessionProgress(true);
        });
        container.appendChild(btn);
      })(state.baselineCategoryOptions[i]);
    }
  }

  function restorePresurveySelections() {
    var singleGroups = document.querySelectorAll('#step-presurvey .chip-grid[data-field]');
    for (var g = 0; g < singleGroups.length; g++) {
      var field = singleGroups[g].getAttribute('data-field');
      var val = state.demographics[field] || '';
      var buttons = singleGroups[g].querySelectorAll('.chip');
      for (var b = 0; b < buttons.length; b++) {
        if (buttons[b].getAttribute('data-value') === val && val !== '') {
          buttons[b].classList.add('selected');
        } else {
          buttons[b].classList.remove('selected');
        }
      }
    }

    var likertGroups = document.querySelectorAll('#step-presurvey .likert-row[data-likert-field]');
    for (var lg = 0; lg < likertGroups.length; lg++) {
      var lField = likertGroups[lg].getAttribute('data-likert-field');
      var lScore = Number(state.demographics[lField]) || 0;
      var lBtns = likertGroups[lg].querySelectorAll('.likert-btn');
      for (var lb = 0; lb < lBtns.length; lb++) {
        if (Number(lBtns[lb].getAttribute('data-score')) === lScore && lScore >= 1 && lScore <= 7) {
          lBtns[lb].classList.add('selected');
        } else {
          lBtns[lb].classList.remove('selected');
        }
      }
    }
  }

  function updateFavCounter() {
    $('fav-counter').textContent = '已选 ' + state.baselineFavorites.length + ' / 3';
  }

  function openRoundGuideModal() {
    var modal = $('round-guide-modal');
    if (!modal) {
      state.roundGuideSeen = true;
      startRound(0, null, false);
      return;
    }
    modal.classList.remove('hidden');
    pushOverlayHistory('round-guide-modal');
  }

  function closeRoundGuideModal(fromPopstate) {
    var modal = $('round-guide-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    popOverlayHistory('round-guide-modal', Boolean(fromPopstate));
  }

  function initRoundGuideModal() {
    var startBtn = $('btn-round-guide-start');
    if (!startBtn) return;
    startBtn.addEventListener('click', function () {
      audioUnlocked = true;
      state.roundGuideSeen = true;
      var modal = $('round-guide-modal');
      if (modal) {
        modal.classList.add('hidden');
      }
      var idx = overlayStack.lastIndexOf('round-guide-modal');
      if (idx >= 0) {
        overlayStack.splice(idx, 1);
      }
      try {
        history.replaceState({ hci: 'step-feed', seq: historySeq }, '', window.location.href);
      } catch (err) {}
      startRound(0, null, true);
    });
  }

  function initPresurvey() {
    var singleGroups = document.querySelectorAll('#step-presurvey .chip-grid[data-field]');
    for (var g = 0; g < singleGroups.length; g++) {
      (function (group) {
        var field = group.getAttribute('data-field');
        var buttons = group.querySelectorAll('.chip');
        for (var b = 0; b < buttons.length; b++) {
          (function (btn) {
            btn.addEventListener('click', function () {
              for (var k = 0; k < buttons.length; k++) {
                buttons[k].classList.remove('selected');
              }
              btn.classList.add('selected');
              state.demographics[field] = btn.getAttribute('data-value') || '';
              showError('presurvey-error', '');
              saveSessionProgress(true);
            });
          })(buttons[b]);
        }
      })(singleGroups[g]);
    }

    var likertGroups = document.querySelectorAll('#step-presurvey .likert-row[data-likert-field]');
    for (var lg = 0; lg < likertGroups.length; lg++) {
      (function (group) {
        var field = group.getAttribute('data-likert-field');
        var buttons = group.querySelectorAll('.likert-btn');
        for (var b = 0; b < buttons.length; b++) {
          (function (btn) {
            btn.addEventListener('click', function () {
              for (var k = 0; k < buttons.length; k++) {
                buttons[k].classList.remove('selected');
              }
              btn.classList.add('selected');
              state.demographics[field] = parseInt(btn.getAttribute('data-score'), 10) || 0;
              showError('presurvey-error', '');
              saveSessionProgress(true);
            });
          })(buttons[b]);
        }
      })(likertGroups[lg]);
    }

    $('btn-presurvey-next').addEventListener('click', function () {
      if (!state.demographics.gender) {
        showError('presurvey-error', '请选择您的性别。');
        return;
      }
      if (!state.demographics.grade_role) {
        showError('presurvey-error', '请选择您目前的年级或身份。');
        return;
      }
      if (!state.demographics.daily_hours) {
        showError('presurvey-error', '请选择平均每天刷短视频时长。');
        return;
      }
      if (!state.demographics.ever_disabled_rec) {
        showError('presurvey-error', '请回答是否曾关闭过个性化推荐。');
        return;
      }
      var b1 = Number(state.demographics.b1_fatigue);
      if (!b1 || b1 < 1 || b1 > 7) {
        showError('presurvey-error', '请为第 5 题（推荐内容容易看腻的程度）选择 1–7 评分。');
        return;
      }
      var b2 = Number(state.demographics.b2_openness);
      if (!b2 || b2 < 1 || b2 > 7) {
        showError('presurvey-error', '请为第 6 题（希望看到新领域内容的程度）选择 1–7 评分。');
        return;
      }
      if (state.baselineFavorites.length < 1 || state.baselineFavorites.length > 3) {
        showError('presurvey-error', '请选择 1 至 3 类您平时最常刷的内容。');
        return;
      }
      showError('presurvey-error', '');
      audioUnlocked = true;
      state.activeRoundIdx = 0;
      state.completedRounds = [];
      if (!state.roundGuideSeen) {
        openRoundGuideModal();
      } else {
        startRound(0, null, false);
      }
    });
  }

  // -------------------- Step 3: Three-Version Feed Experience --------------------

  function markExposed(videoId) {
    var r = state.round;
    if (!r || !videoId) return;
    if (!r.exposedSet[videoId]) {
      r.exposedSet[videoId] = true;
      r.exposedIds.push(videoId);
      if (
        r.layout === 'dual' &&
        !r.nudgeShown &&
        r.exposedIds.length >= 8 &&
        r.detailOpensCount === 0
      ) {
        r.nudgeShown = true;
        showToast('提示：看到好奇的封面请点进去看几秒真视频，觉得不错可顺手点赞或看热评', 3600);
      }
      checkCompletionUnlock();
      saveSessionProgress(false);
    }
  }

  function markEngaged(videoId) {
    var r = state.round;
    if (!r || !videoId) return;
    markExposed(videoId);
    if (!r.engagedSet[videoId]) {
      r.engagedSet[videoId] = true;
      r.engagedIds.push(videoId);
      saveSessionProgress(false);
    }
  }

  function toggleLike(videoId, forceLikeOnly) {
    var r = state.round;
    if (!r || !videoId) return false;
    if (r.likedSet[videoId]) {
      if (forceLikeOnly) return true;
      delete r.likedSet[videoId];
      r.likedIds = r.likedIds.filter(function (id) {
        return id !== videoId;
      });
      saveSessionProgress(true);
      return false;
    }
    r.likedSet[videoId] = true;
    r.likedIds.push(videoId);
    markEngaged(videoId);
    saveSessionProgress(true);
    return true;
  }

  function toggleFavorite(videoId) {
    var r = state.round;
    if (!r || !videoId) return false;
    if (r.favoritedSet[videoId]) {
      delete r.favoritedSet[videoId];
      r.favoritedIds = r.favoritedIds.filter(function (id) {
        return id !== videoId;
      });
      saveSessionProgress(true);
      return false;
    }
    r.favoritedSet[videoId] = true;
    r.favoritedIds.push(videoId);
    markEngaged(videoId);
    saveSessionProgress(true);
    return true;
  }

  function checkCompletionUnlock() {
    var r = state.round;
    if (!r || r.finishUnlocked) return;
    var elapsedSec = r.activeElapsedMs / 1000;
    if (elapsedSec >= UNLOCK_SECONDS || r.exposedIds.length >= UNLOCK_EXPOSED) {
      r.finishUnlocked = true;
      $('btn-finish-round').classList.remove('hidden');
      $('step-feed').classList.add('has-finish-pill');
    }
  }

  function startRound(idx, restoredSnapshot, skipHistoryPush) {
    var plan = state.roundsPlan[idx];
    cleanupRoundResources();

    var snap = restoredSnapshot || {};
    var exposedIds = Array.isArray(snap.exposedIds) ? snap.exposedIds.slice() : [];
    var engagedIds = Array.isArray(snap.engagedIds) ? snap.engagedIds.slice() : [];
    var likedIds = Array.isArray(snap.likedIds) ? snap.likedIds.slice() : [];
    var favoritedIds = Array.isArray(snap.favoritedIds) ? snap.favoritedIds.slice() : [];

    function toSet(arr) {
      var s = {};
      for (var i = 0; i < arr.length; i++) s[arr[i]] = true;
      return s;
    }

    state.round = {
      plan: plan,
      videos: plan.videos,
      layout: plan.layout,
      exposedSet: toSet(exposedIds),
      exposedIds: exposedIds,
      engagedSet: toSet(engagedIds),
      engagedIds: engagedIds,
      likedSet: toSet(likedIds),
      likedIds: likedIds,
      favoritedSet: toSet(favoritedIds),
      favoritedIds: favoritedIds,
      detailOpensCount: snap.detailOpensCount || 0,
      commentActionsCount: snap.commentActionsCount || 0,
      nudgeShown: Boolean(snap.nudgeShown),
      likedCommentsMap: snap.likedCommentsMap || {},
      localCommentsByVideo: snap.localCommentsByVideo || {},
      dwellMsByVideo: snap.dwellMsByVideo || {},
      activeElapsedMs: snap.activeElapsedMs || 0,
      paused: false,
      userPausedVideo: false,
      finishUnlocked: Boolean(snap.finishUnlocked),
      singleIdx: snap.singleIdx || 0,
      drawerVideo: null,
      detailVideo: null,
      savedDualScrollTop: snap.dualScrollTop || 0
    };

    var feedScreen = $('step-feed');
    feedScreen.classList.remove('is-single', 'is-dual', 'has-finish-pill');
    feedScreen.classList.add(plan.layout === 'single' ? 'is-single' : 'is-dual');

    $('feed-version-label').textContent = '探索 · ' + plan.label;
    $('feed-timer').textContent = formatMMSS(state.round.activeElapsedMs / 1000);
    if (state.round.finishUnlocked) {
      $('btn-finish-round').classList.remove('hidden');
      feedScreen.classList.add('has-finish-pill');
    } else {
      $('btn-finish-round').classList.add('hidden');
    }
    $('exit-confirm-modal').classList.add('hidden');
    $('detail-modal').classList.add('hidden');
    $('single-comments-drawer').classList.add('hidden');
    $('btn-single-audio-unlock').classList.add('hidden');
    $('btn-detail-audio-unlock').classList.add('hidden');
    clearOverlayStack();

    showScreen('step-feed');
    if (!skipHistoryPush) {
      pushHistoryState('step-feed');
    }

    if (plan.layout === 'single') {
      $('dual-view').classList.add('hidden');
      $('single-view').classList.remove('hidden');
      renderSingleFeed(plan.videos, state.round.singleIdx);
    } else {
      $('single-view').classList.add('hidden');
      $('dual-view').classList.remove('hidden');
      renderDualFeed(plan.videos, state.round.savedDualScrollTop);
    }

    syncAllMuteButtons();
    checkCompletionUnlock();
    saveSessionProgress(true);

    lastTickTs = Date.now();
    tickTimer = setInterval(onRoundTick, 250);
  }

  function cleanupRoundResources() {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (dualObserver) {
      dualObserver.disconnect();
      dualObserver = null;
    }
    if (singleObserver) {
      singleObserver.disconnect();
      singleObserver = null;
    }
    var singleVideos = document.querySelectorAll('#single-scroller video');
    for (var i = 0; i < singleVideos.length; i++) {
      unloadVideoEl(singleVideos[i]);
    }
    unloadVideoEl($('detail-video'));
  }

  function onRoundTick() {
    var r = state.round;
    if (!r || state.currentStep !== 'step-feed') return;
    var now = Date.now();
    var dt = now - lastTickTs;
    lastTickTs = now;
    if (r.paused || document.hidden) return;
    if (dt < 0 || dt > 1000) {
      dt = 250;
    }

    r.activeElapsedMs += dt;
    $('feed-timer').textContent = formatMMSS(r.activeElapsedMs / 1000);

    if (r.layout === 'single') {
      var curVideo = r.videos[r.singleIdx];
      if (curVideo) {
        var prevDwell = r.dwellMsByVideo[curVideo.id] || 0;
        var nextDwell = prevDwell + dt;
        r.dwellMsByVideo[curVideo.id] = nextDwell;
        if (nextDwell >= 5000) {
          markEngaged(curVideo.id);
        }
      }
    }

    checkCompletionUnlock();
    saveSessionProgress(false);
  }

  // ---- Version A: Native CSS Scroll-Snap Full-Screen Feed ----

  function syncSlideActionButtons(slideEl, video) {
    var r = state.round;
    if (!r || !slideEl || !video) return;
    var likeBtn = slideEl.querySelector('.js-slide-like');
    var favBtn = slideEl.querySelector('.js-slide-fav');
    if (likeBtn) {
      likeBtn.classList.toggle('liked', Boolean(r.likedSet[video.id]));
    }
    if (favBtn) {
      favBtn.classList.toggle('favorited', Boolean(r.favoritedSet[video.id]));
    }
  }

  function ensureSlideBackdropLoaded(slideEl, video) {
    if (!slideEl || !video || slideEl._backdropLoaded) return;
    slideEl._backdropLoaded = true;
    var backdrop = slideEl.querySelector('.media-backdrop');
    loadResilientImage(backdrop, video.cover_url, slideEl);
  }

  function makeSlideVideoOpts(slideRef, vidRef, isPreload) {
    var spinner = slideRef.querySelector('.video-spinner');
    var retryWrap = slideRef.querySelector('.video-retry-overlay');
    return {
      videoId: vidRef.id,
      isPreload: Boolean(isPreload),
      autoplay: !isPreload,
      unlockBtnEl: $('btn-single-audio-unlock'),
      isUserPaused: function () {
        return Boolean(state.round && (state.round.paused || state.round.userPausedVideo));
      },
      onLoadingChange: function (loading) {
        if (spinner) spinner.classList.toggle('hidden', !loading);
      },
      onErrorOverlay: function (show) {
        if (retryWrap) retryWrap.classList.toggle('hidden', !show);
      },
      onTimeProgress: function (vidNode) {
        var dur =
          isFinite(vidNode.duration) && vidNode.duration > 0
            ? vidNode.duration
            : Number(vidRef.duration_sec) || 20;
        var pct = Math.min(100, Math.max(0, (vidNode.currentTime / dur) * 100));
        var fill = slideRef.querySelector('.scrub-fill');
        var timeHint = slideRef.querySelector('.slide-time-hint');
        if (fill) fill.style.width = pct.toFixed(2) + '%';
        if (timeHint) {
          timeHint.textContent = formatMMSS(vidNode.currentTime) + ' / ' + formatMMSS(dur);
        }
      }
    };
  }

  function activateSingleSlide(targetIdx) {
    var r = state.round;
    if (!r || r.layout !== 'single') return;
    if (targetIdx < 0 || targetIdx >= r.videos.length) return;

    r.singleIdx = targetIdx;
    r.userPausedVideo = false;

    var slides = $('single-scroller').querySelectorAll('.single-slide');
    for (var i = 0; i < slides.length; i++) {
      var sEl = slides[i];
      var vidObj = r.videos[i];
      var vEl = sEl.querySelector('video');
      var spinner = sEl.querySelector('.video-spinner');
      var retryWrap = sEl.querySelector('.video-retry-overlay');
      var pauseIcon = sEl.querySelector('.center-pause-icon');

      if (Math.abs(i - targetIdx) <= 2) {
        ensureSlideBackdropLoaded(sEl, vidObj);
      }

      if (i === targetIdx) {
        if (pauseIcon) pauseIcon.classList.add('hidden');
        var activeOpts = makeSlideVideoOpts(sEl, vidObj, false);
        if (vEl._boundVideoId === vidObj.id && typeof vEl._activateFromPreload === 'function') {
          vEl._activateFromPreload(activeOpts);
        } else {
          loadResilientVideo(vEl, vidObj.video_url, vidObj.cover_url, activeOpts);
        }
        markExposed(vidObj.id);
      } else if (i === targetIdx + 1) {
        // Preload next slide cleanly (muted, paused)
        if (pauseIcon) pauseIcon.classList.add('hidden');
        if (spinner) spinner.classList.add('hidden');
        if (vEl._boundVideoId !== vidObj.id) {
          loadResilientVideo(
            vEl,
            vidObj.video_url,
            vidObj.cover_url,
            makeSlideVideoOpts(sEl, vidObj, true)
          );
        } else {
          vEl._isPreload = true;
          try {
            vEl.pause();
            vEl.muted = true;
          } catch (err) {}
        }
      } else {
        // Memory safety: actively clear <video src> on slides outside {active, active + 1}
        unloadVideoEl(vEl);
        if (spinner) spinner.classList.add('hidden');
        if (retryWrap) retryWrap.classList.add('hidden');
        if (pauseIcon) pauseIcon.classList.add('hidden');
      }
    }

    $('btn-single-prev').disabled = targetIdx === 0;
    $('btn-single-next').disabled = targetIdx === r.videos.length - 1;
    syncAllMuteButtons();
    saveSessionProgress(false);
  }

  function renderSingleFeed(videos, initialIdx) {
    var scroller = $('single-scroller');
    scroller.innerHTML = '';

    for (var i = 0; i < videos.length; i++) {
      (function (video, idx) {
        var slide = document.createElement('article');
        slide.className = 'single-slide media-skeleton';
        slide.setAttribute('data-idx', String(idx));
        slide.setAttribute('data-vid', video.id);

        var portrait = isPortraitVideo(video);

        var backdrop = document.createElement('img');
        backdrop.className = 'media-backdrop img-fade' + (portrait ? '' : ' is-ambient');
        backdrop.alt = '';
        backdrop.setAttribute('aria-hidden', 'true');

        var videoEl = document.createElement('video');
        videoEl.className = 'slide-video ' + (portrait ? 'is-portrait' : 'is-landscape');
        applyVideoAttributes(videoEl);

        var scrimBottom = document.createElement('div');
        scrimBottom.className = 'slide-scrim-bottom';

        var spinner = document.createElement('div');
        spinner.className = 'video-spinner hidden';
        spinner.setAttribute('aria-hidden', 'true');

        var pauseIcon = document.createElement('div');
        pauseIcon.className = 'center-pause-icon hidden';
        pauseIcon.setAttribute('aria-hidden', 'true');
        pauseIcon.innerHTML = svgIcon('play-mini', 28);

        var retryOverlay = document.createElement('div');
        retryOverlay.className = 'video-retry-overlay hidden';
        var retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'video-retry-btn';
        retryBtn.innerHTML = svgIcon('refresh', 16) + '<span>加载失败，点击重试</span>';
        retryBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          audioUnlocked = true;
          if (typeof videoEl._retryLoad === 'function') {
            videoEl._retryLoad();
          }
        });
        retryOverlay.appendChild(retryBtn);

        var heartLayer = document.createElement('div');
        heartLayer.className = 'heart-burst-layer';
        heartLayer.setAttribute('aria-hidden', 'true');

        // Clean Douyin bottom-left: @author + 2-line title ONLY (no grey summary box)
        var info = document.createElement('div');
        info.className = 'slide-info';

        var authorEl = document.createElement('div');
        authorEl.className = 'slide-author';
        authorEl.textContent = '@' + (video.author || '');

        var titleEl = document.createElement('h2');
        titleEl.className = 'slide-title';
        titleEl.textContent = video.title || '';

        var timeHint = document.createElement('div');
        timeHint.className = 'slide-time-hint';
        timeHint.textContent = '00:00 / ' + formatMMSS(video.duration_sec || 20);

        info.appendChild(authorEl);
        info.appendChild(titleEl);
        info.appendChild(timeHint);

        // Right vertical SVG action rail
        var rail = document.createElement('div');
        rail.className = 'slide-rail';

        var avatar = document.createElement('div');
        avatar.className = 'rail-avatar';
        avatar.style.backgroundColor = video.avatar_color || '#4A90E2';
        avatar.textContent = (video.author || 'U').slice(0, 1);
        rail.appendChild(avatar);

        var likeBtn = document.createElement('button');
        likeBtn.type = 'button';
        likeBtn.className = 'rail-btn js-slide-like';
        likeBtn.setAttribute('aria-label', '点赞');
        likeBtn.innerHTML =
          svgIcon('heart-solid', 28) +
          '<span class="rail-label">' + (video.likes_display || '0') + '</span>';
        likeBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          toggleLike(video.id, false);
          syncSlideActionButtons(slide, video);
        });
        rail.appendChild(likeBtn);

        var favBtn = document.createElement('button');
        favBtn.type = 'button';
        favBtn.className = 'rail-btn js-slide-fav';
        favBtn.setAttribute('aria-label', '收藏');
        favBtn.innerHTML = svgIcon('star-solid', 27) + '<span class="rail-label">收藏</span>';
        favBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          toggleFavorite(video.id);
          syncSlideActionButtons(slide, video);
        });
        rail.appendChild(favBtn);

        var commentBtn = document.createElement('button');
        commentBtn.type = 'button';
        commentBtn.className = 'rail-btn js-slide-comments';
        commentBtn.setAttribute('aria-label', '评论');
        commentBtn.innerHTML =
          svgIcon('comment', 26) +
          '<span class="rail-label">' + (video.comments_display || '0') + '</span>';
        commentBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          openSingleDrawer(video);
        });
        rail.appendChild(commentBtn);

        var muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = 'rail-btn js-mute-btn';
        muteBtn.setAttribute('aria-label', '切换声音');
        muteBtn.innerHTML =
          '<span class="js-mute-icon"></span><span class="rail-label js-mute-label">声音</span>';
        muteBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          toggleGlobalMute();
        });
        rail.appendChild(muteBtn);

        // Scrubbable progress bar
        var scrubWrap = document.createElement('div');
        scrubWrap.className = 'scrub-wrap';
        var scrubTrack = document.createElement('div');
        scrubTrack.className = 'scrub-track';
        var scrubFill = document.createElement('div');
        scrubFill.className = 'scrub-fill';
        scrubTrack.appendChild(scrubFill);
        scrubWrap.appendChild(scrubTrack);

        attachScrubber(
          scrubWrap,
          scrubFill,
          function () {
            return videoEl;
          },
          function (vNode, ratio) {
            if (!vNode) return;
            var dur =
              isFinite(vNode.duration) && vNode.duration > 0
                ? vNode.duration
                : Number(video.duration_sec) || 20;
            timeHint.textContent = formatMMSS(ratio * dur) + ' / ' + formatMMSS(dur);
          }
        );

        bindStageTapAndDoubleTap(slide, heartLayer, {
          onSingleTap: function () {
            if (!state.round || state.round.singleIdx !== idx) return;
            if (videoEl.paused) {
              state.round.userPausedVideo = false;
              pauseIcon.classList.add('hidden');
              attemptPlayVideo(videoEl, $('btn-single-audio-unlock'));
            } else {
              state.round.userPausedVideo = true;
              videoEl.pause();
              pauseIcon.classList.remove('hidden');
            }
          },
          onDoubleTap: function () {
            toggleLike(video.id, true);
            syncSlideActionButtons(slide, video);
          }
        });

        slide.appendChild(backdrop);
        slide.appendChild(videoEl);
        slide.appendChild(scrimBottom);
        slide.appendChild(spinner);
        slide.appendChild(pauseIcon);
        slide.appendChild(retryOverlay);
        slide.appendChild(heartLayer);
        slide.appendChild(info);
        slide.appendChild(rail);
        slide.appendChild(scrubWrap);

        syncSlideActionButtons(slide, video);
        scroller.appendChild(slide);
      })(videos[i], i);
    }

    var startIdx = Math.max(0, Math.min(videos.length - 1, initialIdx || 0));
    if ('IntersectionObserver' in window) {
      singleObserver = new IntersectionObserver(
        function (entries) {
          if (!state.round || state.round.layout !== 'single') return;
          for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
              var sIdx = Number(entry.target.getAttribute('data-idx'));
              if (!isNaN(sIdx) && sIdx !== state.round.singleIdx) {
                activateSingleSlide(sIdx);
              }
            }
          }
        },
        {
          root: scroller,
          threshold: [0.65]
        }
      );
      var allSlides = scroller.querySelectorAll('.single-slide');
      for (var s = 0; s < allSlides.length; s++) {
        singleObserver.observe(allSlides[s]);
      }
    }

    requestAnimationFrame(function () {
      if (startIdx > 0 && scroller.clientHeight > 0) {
        scroller.scrollTop = startIdx * scroller.clientHeight;
      } else {
        scroller.scrollTop = 0;
      }
      activateSingleSlide(startIdx);
    });
  }

  function goToSingleSlide(nextIdx) {
    var r = state.round;
    if (!r || r.layout !== 'single') return;
    if (nextIdx < 0) {
      showToast('已经是第一条了');
      return;
    }
    if (nextIdx >= r.videos.length) {
      showToast('已是最后一条，可点击底部去评分');
      return;
    }
    var targetSlide = document.querySelector(
      '#single-scroller .single-slide[data-idx="' + nextIdx + '"]'
    );
    if (targetSlide) {
      targetSlide.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    activateSingleSlide(nextIdx);
  }

  function openSingleDrawer(video) {
    var r = state.round;
    if (!r || !video) return;
    r.detailOpensCount += 1;
    r.commentActionsCount = (r.commentActionsCount || 0) + 1;
    r.drawerVideo = video;
    markEngaged(video.id);

    $('drawer-title').textContent = '内容简介与热门评论（' + (video.comments_display || '0') + '）';
    $('drawer-summary').textContent = video.preview_summary || '';
    if ($('drawer-comment-input')) {
      $('drawer-comment-input').value = '';
    }
    renderCommentsForVideo($('drawer-comments-list'), video);
    if ($('drawer-body')) {
      $('drawer-body').scrollTop = 0;
    }
    $('single-comments-drawer').classList.remove('hidden');
    pushOverlayHistory('single-comments-drawer');
    saveSessionProgress(true);
  }

  function closeSingleDrawer(fromPopstate) {
    if ($('single-comments-drawer').classList.contains('hidden')) return;
    if (state.round) {
      state.round.drawerVideo = null;
    }
    $('single-comments-drawer').classList.add('hidden');
    popOverlayHistory('single-comments-drawer', Boolean(fromPopstate));
  }

  function initSingleInteractions() {
    var scroller = $('single-scroller');
    var scrollEndTimer = null;

    scroller.addEventListener(
      'scroll',
      function () {
        if (!state.round || state.round.layout !== 'single') return;
        if (scrollEndTimer) clearTimeout(scrollEndTimer);
        scrollEndTimer = setTimeout(function () {
          if (!state.round || state.round.layout !== 'single') return;
          var h = scroller.clientHeight;
          if (h <= 0) return;
          var idx = Math.round(scroller.scrollTop / h);
          if (idx >= 0 && idx < state.round.videos.length && idx !== state.round.singleIdx) {
            activateSingleSlide(idx);
          }
        }, 120);
      },
      { passive: true }
    );

    scroller.addEventListener(
      'wheel',
      function (e) {
        if (!state.round || state.round.layout !== 'single') return;
        if (!$('single-comments-drawer').classList.contains('hidden')) return;
        if (!$('exit-confirm-modal').classList.contains('hidden')) return;
        var now = Date.now();
        if (Math.abs(e.deltaY) >= 28) {
          e.preventDefault();
          if (now < wheelLockUntil) return;
          wheelLockUntil = now + 380;
          if (e.deltaY > 0) {
            goToSingleSlide(state.round.singleIdx + 1);
          } else {
            goToSingleSlide(state.round.singleIdx - 1);
          }
        }
      },
      { passive: false }
    );

    $('btn-single-prev').addEventListener('click', function (e) {
      e.stopPropagation();
      if (!state.round) return;
      goToSingleSlide(state.round.singleIdx - 1);
    });

    $('btn-single-next').addEventListener('click', function (e) {
      e.stopPropagation();
      if (!state.round) return;
      goToSingleSlide(state.round.singleIdx + 1);
    });

    $('btn-single-audio-unlock').addEventListener('click', function (e) {
      e.stopPropagation();
      unlockAudioFromUserGesture();
    });

    $('btn-close-drawer').addEventListener('click', function () {
      closeSingleDrawer(false);
    });

    $('single-comments-drawer').addEventListener('click', function (e) {
      if (e.target === $('single-comments-drawer')) {
        closeSingleDrawer(false);
      }
    });

    if ($('btn-drawer-comment-send') && $('drawer-comment-input')) {
      $('btn-drawer-comment-send').addEventListener('click', function () {
        var r = state.round;
        if (!r || !r.drawerVideo) return;
        submitLocalComment(
          $('drawer-comment-input'),
          $('drawer-comments-list'),
          r.drawerVideo,
          $('drawer-body')
        );
      });
      $('drawer-comment-input').addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          var r = state.round;
          if (!r || !r.drawerVideo) return;
          submitLocalComment(
            $('drawer-comment-input'),
            $('drawer-comments-list'),
            r.drawerVideo,
            $('drawer-body')
          );
        }
      });
    }
  }

  // ---- Version B & C: Two-Column Masonry & Full-Screen Real Video Modal ----

  function scanVisibleDualCards() {
    var r = state.round;
    if (!r || r.layout !== 'dual') return;
    var scrollEl = $('dual-scroll');
    var containerRect = scrollEl.getBoundingClientRect();
    if (containerRect.height <= 0) return;

    var cards = $('dual-grid').querySelectorAll('.dual-card');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      var vid = card.getAttribute('data-vid');
      if (r.exposedSet[vid]) continue;
      var rect = card.getBoundingClientRect();
      if (rect.height <= 0) continue;
      var visibleTop = Math.max(rect.top, containerRect.top);
      var visibleBottom = Math.min(rect.bottom, containerRect.bottom);
      var overlap = Math.max(0, visibleBottom - visibleTop);
      if (overlap / rect.height >= 0.35) {
        markExposed(vid);
      }
    }
  }

  function renderDualFeed(videos, restoreScrollTop) {
    var grid = $('dual-grid');
    var scrollEl = $('dual-scroll');
    grid.innerHTML = '';
    scrollEl.scrollTop = 0;

    var colLeft = document.createElement('div');
    colLeft.className = 'masonry-col';
    var colRight = document.createElement('div');
    colRight.className = 'masonry-col';
    grid.appendChild(colLeft);
    grid.appendChild(colRight);

    var cols = [colLeft, colRight];
    var colHeights = [0, 0];

    for (var i = 0; i < videos.length; i++) {
      (function (video, idx) {
        var w = Number(video.width) || 480;
        var h = Number(video.height) || 640;
        var hOverW = Math.max(0.72, Math.min(1.45, h / w));
        var targetColIdx = colHeights[0] <= colHeights[1] ? 0 : 1;
        colHeights[targetColIdx] += hOverW + 0.42;

        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'dual-card';
        card.setAttribute('data-vid', video.id);

        var coverWrap = document.createElement('div');
        coverWrap.className = 'dual-cover-wrap media-skeleton';
        coverWrap.style.aspectRatio = (1 / hOverW).toFixed(4);

        var img = document.createElement('img');
        img.className = 'dual-cover-img img-fade';
        img.alt = video.title || '视频封面';
        img.decoding = 'async';
        if (idx >= 10) {
          img.loading = 'lazy';
        }
        loadResilientImage(img, video.cover_url, coverWrap);

        var fallbackBox = document.createElement('div');
        fallbackBox.className = 'cover-fallback';
        fallbackBox.innerHTML = svgIcon('broken-image', 22) + '<span>封面暂不可用</span>';

        var durSpan = document.createElement('span');
        durSpan.className = 'dual-duration';
        durSpan.innerHTML =
          svgIcon('play-mini', 10) + '<span>' + formatMMSS(video.duration_sec || 20) + '</span>';

        coverWrap.appendChild(img);
        coverWrap.appendChild(fallbackBox);
        coverWrap.appendChild(durSpan);

        var meta = document.createElement('div');
        meta.className = 'dual-meta';

        var titleEl = document.createElement('h3');
        titleEl.className = 'dual-title';
        titleEl.textContent = video.title || '';

        var footer = document.createElement('div');
        footer.className = 'dual-footer';

        var authorBox = document.createElement('div');
        authorBox.className = 'dual-author';

        var dot = document.createElement('span');
        dot.className = 'avatar-dot';
        dot.style.backgroundColor = video.avatar_color || '#4A90E2';
        dot.textContent = (video.author || 'U').slice(0, 1);

        var authorName = document.createElement('span');
        authorName.className = 'dual-author-text';
        authorName.textContent = video.author || '';

        authorBox.appendChild(dot);
        authorBox.appendChild(authorName);

        var likesSpan = document.createElement('span');
        likesSpan.className = 'dual-likes';
        likesSpan.setAttribute('data-like-badge', video.id);
        if (state.round && state.round.likedSet[video.id]) {
          likesSpan.classList.add('liked');
        }
        likesSpan.innerHTML =
          svgIcon('heart-outline', 12) + '<span>' + (video.likes_display || '0') + '</span>';

        footer.appendChild(authorBox);
        footer.appendChild(likesSpan);

        meta.appendChild(titleEl);
        meta.appendChild(footer);

        card.appendChild(coverWrap);
        card.appendChild(meta);

        card.addEventListener('click', function () {
          audioUnlocked = true;
          openDualDetail(video);
        });

        cols[targetColIdx].appendChild(card);
      })(videos[i], i);
    }

    if ('IntersectionObserver' in window) {
      dualObserver = new IntersectionObserver(
        function (entries) {
          for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
              markExposed(entry.target.getAttribute('data-vid'));
            }
          }
        },
        {
          root: scrollEl,
          threshold: [0.35, 0.65]
        }
      );

      var cardEls = grid.querySelectorAll('.dual-card');
      for (var c = 0; c < cardEls.length; c++) {
        dualObserver.observe(cardEls[c]);
      }
    }

    requestAnimationFrame(function () {
      if (restoreScrollTop && restoreScrollTop > 0) {
        scrollEl.scrollTop = restoreScrollTop;
      }
      scanVisibleDualCards();
    });
    setTimeout(scanVisibleDualCards, 180);
  }

  function syncDetailActionButtons(video) {
    var r = state.round;
    if (!r || !video) return;
    var likeBtn = $('btn-detail-like');
    var favBtn = $('btn-detail-fav');
    var cardLikeBadge = document.querySelector('[data-like-badge="' + video.id + '"]');

    $('detail-like-icon').innerHTML = svgIcon('heart-solid', 17);
    $('detail-fav-icon').innerHTML = svgIcon('star-solid', 17);

    if (r.likedSet[video.id]) {
      likeBtn.classList.add('liked');
      $('detail-like-label').textContent = '已赞 (' + (video.likes_display || '0') + ')';
      if (cardLikeBadge) {
        cardLikeBadge.classList.add('liked');
        cardLikeBadge.innerHTML =
          svgIcon('heart-solid', 12) + '<span>' + (video.likes_display || '0') + '</span>';
      }
    } else {
      likeBtn.classList.remove('liked');
      $('detail-like-label').textContent = '点赞 (' + (video.likes_display || '0') + ')';
      if (cardLikeBadge) {
        cardLikeBadge.classList.remove('liked');
        cardLikeBadge.innerHTML =
          svgIcon('heart-outline', 12) + '<span>' + (video.likes_display || '0') + '</span>';
      }
    }

    if (r.favoritedSet[video.id]) {
      favBtn.classList.add('favorited');
      $('detail-fav-label').textContent = '已收藏';
    } else {
      favBtn.classList.remove('favorited');
      $('detail-fav-label').textContent = '收藏';
    }
  }

  function openDualDetail(video) {
    var r = state.round;
    if (!r || r.layout !== 'dual') return;

    r.savedDualScrollTop = $('dual-scroll').scrollTop;
    r.detailOpensCount += 1;
    r.userPausedVideo = false;
    markEngaged(video.id);
    r.detailVideo = video;

    var avatar = $('detail-avatar');
    avatar.style.backgroundColor = video.avatar_color || '#4A90E2';
    avatar.textContent = (video.author || 'U').slice(0, 1);
    $('detail-author').textContent = '@' + (video.author || '');
    $('detail-title').textContent = video.title || '';
    $('detail-summary').textContent = video.preview_summary || '';
    $('detail-pause-icon').classList.add('hidden');
    $('detail-retry-overlay').classList.add('hidden');
    $('btn-detail-audio-unlock').classList.add('hidden');
    $('detail-playback-fill').style.width = '0%';
    $('detail-playback-time').textContent = '00:00 / ' + formatMMSS(video.duration_sec || 20);
    $('detail-comments-heading').textContent = '热门评论（' + (video.comments_display || '0') + '）';
    if ($('detail-comment-input')) {
      $('detail-comment-input').value = '';
    }
    renderCommentsForVideo($('detail-comments-list'), video);

    var backdrop = $('detail-backdrop');
    backdrop.className = 'media-backdrop img-fade is-ambient';
    loadResilientImage(backdrop, video.cover_url, $('detail-stage'));

    var detailVideoEl = $('detail-video');
    loadResilientVideo(detailVideoEl, video.video_url, video.cover_url, {
      videoId: video.id,
      isPreload: false,
      autoplay: true,
      unlockBtnEl: $('btn-detail-audio-unlock'),
      isUserPaused: function () {
        return Boolean(state.round && (state.round.paused || state.round.userPausedVideo));
      },
      onLoadingChange: function (loading) {
        $('detail-spinner').classList.toggle('hidden', !loading);
      },
      onErrorOverlay: function (show) {
        $('detail-retry-overlay').classList.toggle('hidden', !show);
      },
      onTimeProgress: function (vidNode) {
        var dur =
          isFinite(vidNode.duration) && vidNode.duration > 0
            ? vidNode.duration
            : Number(video.duration_sec) || 20;
        var pct = Math.min(100, Math.max(0, (vidNode.currentTime / dur) * 100));
        $('detail-playback-fill').style.width = pct.toFixed(2) + '%';
        $('detail-playback-time').textContent = formatMMSS(vidNode.currentTime) + ' / ' + formatMMSS(dur);
      }
    });

    syncDetailActionButtons(video);
    syncAllMuteButtons();
    $('detail-scroll').scrollTop = 0;
    $('detail-modal').classList.remove('hidden');
    pushOverlayHistory('detail-modal');
    saveSessionProgress(true);
  }

  function closeDualDetail(fromPopstate) {
    if ($('detail-modal').classList.contains('hidden')) return;
    var r = state.round;
    var savedTop = r ? r.savedDualScrollTop || 0 : 0;

    unloadVideoEl($('detail-video'));
    $('detail-spinner').classList.add('hidden');
    $('detail-retry-overlay').classList.add('hidden');
    $('detail-pause-icon').classList.add('hidden');
    $('btn-detail-audio-unlock').classList.add('hidden');

    if (r) {
      r.detailVideo = null;
      r.userPausedVideo = false;
    }

    $('detail-modal').classList.add('hidden');
    if (savedTop > 0) {
      $('dual-scroll').scrollTop = savedTop;
      requestAnimationFrame(function () {
        $('dual-scroll').scrollTop = savedTop;
      });
    }

    popOverlayHistory('detail-modal', Boolean(fromPopstate));
  }

  function initDualInteractions() {
    var scrollTimer = null;
    $('dual-scroll').addEventListener(
      'scroll',
      function () {
        if (state.round && $('detail-modal').classList.contains('hidden')) {
          state.round.savedDualScrollTop = $('dual-scroll').scrollTop;
        }
        if (scrollTimer) return;
        scrollTimer = setTimeout(function () {
          scrollTimer = null;
          scanVisibleDualCards();
        }, 120);
      },
      { passive: true }
    );

    $('btn-detail-back').addEventListener('click', function () {
      closeDualDetail(false);
    });
    $('btn-detail-bottom-back').addEventListener('click', function () {
      closeDualDetail(false);
    });

    $('btn-detail-mute').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleGlobalMute();
    });

    $('btn-detail-audio-unlock').addEventListener('click', function (e) {
      e.stopPropagation();
      unlockAudioFromUserGesture();
    });

    $('btn-detail-retry').addEventListener('click', function (e) {
      e.stopPropagation();
      audioUnlocked = true;
      var dv = $('detail-video');
      if (typeof dv._retryLoad === 'function') {
        dv._retryLoad();
      }
    });

    attachScrubber(
      $('detail-progress-wrap'),
      $('detail-playback-fill'),
      function () {
        return $('detail-video');
      },
      function (vNode, ratio) {
        if (!vNode || !state.round || !state.round.detailVideo) return;
        var dur =
          isFinite(vNode.duration) && vNode.duration > 0
            ? vNode.duration
            : Number(state.round.detailVideo.duration_sec) || 20;
        $('detail-playback-time').textContent = formatMMSS(ratio * dur) + ' / ' + formatMMSS(dur);
      }
    );

    bindStageTapAndDoubleTap($('detail-stage'), $('detail-heart-layer'), {
      onSingleTap: function () {
        var r = state.round;
        if (!r || !r.detailVideo) return;
        var dv = $('detail-video');
        if (dv.paused) {
          r.userPausedVideo = false;
          $('detail-pause-icon').classList.add('hidden');
          attemptPlayVideo(dv, $('btn-detail-audio-unlock'));
        } else {
          r.userPausedVideo = true;
          dv.pause();
          $('detail-pause-icon').classList.remove('hidden');
        }
      },
      onDoubleTap: function () {
        var r = state.round;
        if (!r || !r.detailVideo) return;
        toggleLike(r.detailVideo.id, true);
        syncDetailActionButtons(r.detailVideo);
      }
    });

    $('btn-detail-like').addEventListener('click', function () {
      var r = state.round;
      if (!r || !r.detailVideo) return;
      toggleLike(r.detailVideo.id, false);
      syncDetailActionButtons(r.detailVideo);
    });

    $('btn-detail-fav').addEventListener('click', function () {
      var r = state.round;
      if (!r || !r.detailVideo) return;
      toggleFavorite(r.detailVideo.id);
      syncDetailActionButtons(r.detailVideo);
    });

    if ($('btn-detail-comment-send') && $('detail-comment-input')) {
      $('btn-detail-comment-send').addEventListener('click', function () {
        var r = state.round;
        if (!r || !r.detailVideo) return;
        submitLocalComment(
          $('detail-comment-input'),
          $('detail-comments-list'),
          r.detailVideo,
          null
        );
      });
      $('detail-comment-input').addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          var r = state.round;
          if (!r || !r.detailVideo) return;
          submitLocalComment(
            $('detail-comment-input'),
            $('detail-comments-list'),
            r.detailVideo,
            null
          );
        }
      });
    }
  }

  function openExitConfirmModal() {
    if (!state.round) return;
    state.round.paused = true;
    var activeV = getActiveVideoEl();
    if (activeV && !activeV.paused) {
      try {
        activeV.pause();
      } catch (err) {}
    }
    $('exit-confirm-modal').classList.remove('hidden');
    pushOverlayHistory('exit-confirm-modal');
  }

  function closeExitConfirmModal(fromPopstate) {
    if ($('exit-confirm-modal').classList.contains('hidden')) return;
    $('exit-confirm-modal').classList.add('hidden');
    if (state.round) {
      lastTickTs = Date.now();
      state.round.paused = false;
      var activeV = getActiveVideoEl();
      if (activeV && !state.round.userPausedVideo) {
        attemptPlayVideo(activeV, getActiveUnlockPill());
      }
    }
    popOverlayHistory('exit-confirm-modal', Boolean(fromPopstate));
  }

  function finishCurrentRound(earlyExitFlag) {
    var r = state.round;
    if (!r) return;
    if (r.layout === 'dual') {
      scanVisibleDualCards();
    } else {
      var curVideo = r.videos[r.singleIdx];
      if (curVideo && (r.dwellMsByVideo[curVideo.id] || 0) >= 5000) {
        markEngaged(curVideo.id);
      }
    }

    cleanupRoundResources();
    clearOverlayStack();
    $('detail-modal').classList.add('hidden');
    $('single-comments-drawer').classList.add('hidden');
    $('exit-confirm-modal').classList.add('hidden');

    var exposedIds = dedupePreserveOrder(r.exposedIds);
    var likedIds = dedupePreserveOrder(r.likedIds);
    var favoritedIds = dedupePreserveOrder(r.favoritedIds);
    var engagedIds = dedupePreserveOrder(r.engagedIds.concat(likedIds, favoritedIds));

    state.pendingRoundMetrics = {
      round_index: r.plan.round_index,
      label: r.plan.label,
      condition: r.plan.condition,
      layout: r.plan.layout,
      pool: r.plan.pool,
      duration_sec: Number((r.activeElapsedMs / 1000).toFixed(2)),
      early_exit: earlyExitFlag ? 1 : 0,
      items_exposed_ids: exposedIds,
      items_engaged_ids: engagedIds,
      liked_ids: likedIds,
      favorited_ids: favoritedIds,
      detail_opens_count: r.detailOpensCount,
      comment_actions_count: r.commentActionsCount || 0
    };
    state.round = null;

    openRatingStep(earlyExitFlag, null, false);
  }

  function initFeedHeaderAndControls() {
    var mutedTabs = document.querySelectorAll('.tab-muted');
    for (var i = 0; i < mutedTabs.length; i++) {
      mutedTabs[i].addEventListener('click', function () {
        showToast('当前处于实验探索模式，点击右上角可随时切回');
      });
    }

    $('btn-early-exit').addEventListener('click', openExitConfirmModal);

    $('btn-exit-cancel').addEventListener('click', function () {
      closeExitConfirmModal(false);
    });

    $('btn-exit-confirm').addEventListener('click', function () {
      finishCurrentRound(1);
    });

    $('btn-finish-round').addEventListener('click', function () {
      finishCurrentRound(0);
    });

    document.addEventListener('visibilitychange', function () {
      if (state.currentStep !== 'step-feed' || !state.round) return;
      var activeV = getActiveVideoEl();
      if (document.hidden) {
        if (activeV && !activeV.paused) {
          try {
            activeV.pause();
          } catch (err) {}
        }
      } else {
        lastTickTs = Date.now();
        if (activeV && !state.round.paused && !state.round.userPausedVideo) {
          attemptPlayVideo(activeV, getActiveUnlockPill());
        }
      }
    });

    document.addEventListener('keydown', function (e) {
      if (
        e.key === 'Escape' &&
        $('round-guide-modal') &&
        !$('round-guide-modal').classList.contains('hidden')
      ) {
        closeRoundGuideModal(false);
        return;
      }
      if (state.currentStep !== 'step-feed' || !state.round) return;
      if (e.key === 'Escape') {
        if (!$('exit-confirm-modal').classList.contains('hidden')) {
          closeExitConfirmModal(false);
        } else if (!$('detail-modal').classList.contains('hidden')) {
          closeDualDetail(false);
        } else if (!$('single-comments-drawer').classList.contains('hidden')) {
          closeSingleDrawer(false);
        }
        return;
      }
      if (
        state.round.layout === 'single' &&
        $('exit-confirm-modal').classList.contains('hidden') &&
        $('single-comments-drawer').classList.contains('hidden')
      ) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          goToSingleSlide(state.round.singleIdx + 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          goToSingleSlide(state.round.singleIdx - 1);
        }
      }
    });
  }

  // -------------------- Step 4: Per-Round Ratings --------------------

  function openRatingStep(isEarlyExit, restoredScores, skipHistoryPush) {
    var pm = state.pendingRoundMetrics;
    currentRatings = restoredScores ? Object.assign({}, restoredScores) : {};
    $('rating-round-tag').textContent = '第 ' + pm.round_index + ' / 3 轮评分';
    $('rating-title').textContent = '请为「' + pm.label + '」的体验评分';

    if (isEarlyExit) {
      $('rating-early-note').classList.remove('hidden');
    } else {
      $('rating-early-note').classList.add('hidden');
    }

    var nextLabel =
      pm.round_index < 3
        ? '继续体验' + state.roundsPlan[pm.round_index].label
        : '前往最终排序';
    $('btn-rating-next').textContent = nextLabel;
    showError('rating-error', '');

    if (pm.round_index < 3 && state.roundsPlan[pm.round_index]) {
      preloadCovers(state.roundsPlan[pm.round_index].videos.slice(0, 6));
    }

    var listEl = $('rating-questions');
    listEl.innerHTML = '';

    var groupByConstruct = {};
    var groupOrder = [];
    for (var i = 0; i < LIKERT_ITEMS.length; i++) {
      var curItem = LIKERT_ITEMS[i];
      if (!groupByConstruct[curItem.construct]) {
        groupByConstruct[curItem.construct] = [];
        groupOrder.push(curItem.construct);
      }
      groupByConstruct[curItem.construct].push(curItem);
    }

    for (var g = 0; g < groupOrder.length; g++) {
      var constructName = groupOrder[g];
      var groupEl = document.createElement('div');
      groupEl.className = 'rating-group';

      var groupHeader = document.createElement('div');
      groupHeader.className = 'rating-group-title';
      groupHeader.textContent = constructName;
      groupEl.appendChild(groupHeader);

      var groupItems = groupByConstruct[constructName];
      for (var j = 0; j < groupItems.length; j++) {
        (function (item) {
          var card = document.createElement('div');
          card.className = 'rating-card' + (item.reverse ? ' is-reverse' : '');

          var metaRow = document.createElement('div');
          metaRow.className = 'rating-card-meta';

          var badge = document.createElement('span');
          badge.className = 'construct-badge';
          badge.textContent = item.construct;
          metaRow.appendChild(badge);

          if (item.reverse && item.reverseTag) {
            var revPill = document.createElement('span');
            revPill.className = 'reverse-pill';
            revPill.textContent = item.reverseTag;
            metaRow.appendChild(revPill);
          }

          var title = document.createElement('div');
          title.className = 'rating-q-title';
          title.textContent = item.title;

          var desc = document.createElement('div');
          desc.className = 'rating-q-desc';
          desc.textContent = item.desc;

          var row = document.createElement('div');
          row.className = 'likert-row';

          for (var val = 1; val <= 7; val++) {
            (function (score) {
              var btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'likert-btn';
              if (currentRatings[item.key] === score) {
                btn.classList.add('selected');
              }
              btn.textContent = String(score);
              btn.setAttribute('data-q', item.key);
              btn.setAttribute('data-score', String(score));
              btn.addEventListener('click', function () {
                var siblings = row.querySelectorAll('.likert-btn');
                for (var s = 0; s < siblings.length; s++) {
                  siblings[s].classList.remove('selected');
                }
                btn.classList.add('selected');
                currentRatings[item.key] = score;
                showError('rating-error', '');
                saveSessionProgress(true);
              });
              row.appendChild(btn);
            })(val);
          }

          var anchors = document.createElement('div');
          anchors.className = 'likert-anchors';
          var leftAnchor = document.createElement('span');
          leftAnchor.textContent = '1 = 非常不同意';
          var rightAnchor = document.createElement('span');
          rightAnchor.textContent = '7 = 非常同意';
          anchors.appendChild(leftAnchor);
          anchors.appendChild(rightAnchor);

          card.appendChild(metaRow);
          card.appendChild(title);
          card.appendChild(desc);
          card.appendChild(row);
          card.appendChild(anchors);
          groupEl.appendChild(card);
        })(groupItems[j]);
      }

      listEl.appendChild(groupEl);
    }

    showScreen('step-rating');
    $('step-rating').querySelector('.scroll-page').scrollTop = 0;
    if (!skipHistoryPush) {
      pushHistoryState('step-rating');
    }
    saveSessionProgress(true);
  }

  function initRatingStep() {
    $('btn-rating-next').addEventListener('click', function () {
      for (var i = 0; i < LIKERT_ITEMS.length; i++) {
        var key = LIKERT_ITEMS[i].key;
        if (!currentRatings[key]) {
          showError('rating-error', '请先完成全部 8 项评分再继续。');
          return;
        }
      }

      var pm = state.pendingRoundMetrics;
      pm.ratings = {
        q1_ease: currentRatings.q1_ease,
        q2_annoyance: currentRatings.q2_annoyance,
        q3_quality: currentRatings.q3_quality,
        q4_appeal: currentRatings.q4_appeal,
        q5_diversity: currentRatings.q5_diversity,
        q6_serendipity: currentRatings.q6_serendipity,
        q7_decocoon: currentRatings.q7_decocoon,
        q8_reuse: currentRatings.q8_reuse
      };
      state.completedRounds.push(pm);
      state.pendingRoundMetrics = null;
      currentRatings = {};

      audioUnlocked = true;
      if (state.activeRoundIdx + 1 < state.roundsPlan.length) {
        state.activeRoundIdx += 1;
        startRound(state.activeRoundIdx, null, false);
      } else {
        openFinalStep(false);
      }
    });
  }

  // -------------------- Step 5 & 6: Final Submission (Static Feishu & Server API) --------------------

  function summarizeRoundMetrics(rd, baselineSet) {
    function idsToCats(idList) {
      var cats = [];
      for (var i = 0; i < idList.length; i++) {
        var vid = idList[i];
        if (state.videoById[vid]) {
          cats.push(state.videoById[vid].category);
        }
      }
      return cats;
    }

    var exposedCats = idsToCats(rd.items_exposed_ids);
    var engagedCats = idsToCats(rd.items_engaged_ids);
    var divExp = computeDiversity(exposedCats);
    var divEng = computeDiversity(engagedCats);

    var newExpSet = {};
    var newExpItems = 0;
    for (var i = 0; i < exposedCats.length; i++) {
      if (!baselineSet[exposedCats[i]]) {
        newExpSet[exposedCats[i]] = true;
        newExpItems += 1;
      }
    }

    var newEngSet = {};
    var newEngItems = 0;
    for (var j = 0; j < engagedCats.length; j++) {
      if (!baselineSet[engagedCats[j]]) {
        newEngSet[engagedCats[j]] = true;
        newEngItems += 1;
      }
    }

    return {
      exposedCount: rd.items_exposed_ids.length,
      engagedCount: rd.items_engaged_ids.length,
      likesCount: rd.liked_ids.length,
      favoritesCount: rd.favorited_ids.length,
      hExp: divExp.h,
      effExp: divExp.eff,
      hEng: divEng.h,
      effEng: divEng.eff,
      newCatExp: Object.keys(newExpSet).length,
      newCatEng: Object.keys(newEngSet).length,
      newItemsExp: newExpItems,
      newItemsEng: newEngItems
    };
  }

  function buildEncodedPayload(r1, r2, r3) {
    var nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    var demoArr = [
      state.demographics.gender,
      state.demographics.grade_role,
      state.demographics.daily_hours,
      state.demographics.ever_disabled_rec,
      Number(state.demographics.b1_fatigue) || 0,
      Number(state.demographics.b2_openness) || 0
    ];

    var fullObj = {
      v: 3,
      id: state.sessionId,
      o: state.orderCode,
      hs: state.hotSwap,
      t: nowIso,
      d: demoArr,
      fav: state.baselineFavorites.slice(),
      rk: [r1, r2, r3],
      r1w: state.top1Reasons.slice(),
      r3w: state.rank3Reasons.slice(),
      r: state.completedRounds.map(function (rd) {
        return [
          rd.round_index,
          rd.condition,
          rd.pool,
          rd.duration_sec,
          rd.early_exit,
          rd.detail_opens_count,
          rd.comment_actions_count || 0,
          encodePoolBitmask(rd.items_exposed_ids, rd.pool),
          encodePoolBitmask(rd.items_engaged_ids, rd.pool),
          encodePoolBitmask(rd.liked_ids, rd.pool),
          encodePoolBitmask(rd.favorited_ids, rd.pool),
          [
            rd.ratings.q1_ease,
            rd.ratings.q2_annoyance,
            rd.ratings.q3_quality,
            rd.ratings.q4_appeal,
            rd.ratings.q5_diversity,
            rd.ratings.q6_serendipity,
            rd.ratings.q7_decocoon,
            rd.ratings.q8_reuse
          ]
        ];
      })
    };

    var fullStr = 'HCI3:' + utf8ToBase64Url(JSON.stringify(fullObj));

    var baselineSet = {};
    for (var i = 0; i < state.baselineFavorites.length; i++) {
      baselineSet[state.baselineFavorites[i]] = true;
    }
    var summaryObj = {
      v: 3,
      id: state.sessionId,
      o: state.orderCode,
      hs: state.hotSwap,
      t: nowIso,
      d: demoArr,
      fav: state.baselineFavorites.slice(),
      rk: [r1, r2, r3],
      r1w: state.top1Reasons.slice(),
      r3w: state.rank3Reasons.slice(),
      r: state.completedRounds.map(function (rd) {
        var m = summarizeRoundMetrics(rd, baselineSet);
        return [
          rd.round_index,
          rd.condition,
          rd.pool,
          rd.duration_sec,
          rd.early_exit,
          rd.detail_opens_count,
          rd.comment_actions_count || 0,
          m.exposedCount,
          m.engagedCount,
          m.likesCount,
          m.favoritesCount,
          m.hExp,
          m.effExp,
          m.hEng,
          m.effEng,
          m.newCatExp,
          m.newCatEng,
          m.newItemsExp,
          m.newItemsEng,
          [
            rd.ratings.q1_ease,
            rd.ratings.q2_annoyance,
            rd.ratings.q3_quality,
            rd.ratings.q4_appeal,
            rd.ratings.q5_diversity,
            rd.ratings.q6_serendipity,
            rd.ratings.q7_decocoon,
            rd.ratings.q8_reuse
          ]
        ];
      })
    };
    var summaryStr = 'HCI3S:' + utf8ToBase64Url(JSON.stringify(summaryObj));

    return {
      fullStr: fullStr,
      summaryStr: summaryStr
    };
  }

  function buildFeishuUrl(receiptId, dataStr, feedbackText) {
    var cfg = CFG || {};
    var baseUrl = cfg.feishuFormUrl || '';
    var fields = cfg.fields || { receipt: '回执编号', data: '实验数据', feedback: '开放反馈' };
    var url =
      baseUrl +
      '?prefill_' +
      encodeURIComponent(fields.receipt) +
      '=' +
      encodeURIComponent(receiptId) +
      '&prefill_' +
      encodeURIComponent(fields.data) +
      '=' +
      encodeURIComponent(dataStr);
    if (feedbackText) {
      url += '&prefill_' + encodeURIComponent(fields.feedback) + '=' + encodeURIComponent(feedbackText);
    }
    return url;
  }

  function fitFeishuUrl(receiptId, encoded, rawFeedback) {
    var dataToSend =
      encoded.fullStr.length <= encoded.summaryStr.length ? encoded.fullStr : encoded.summaryStr;
    var chars =
      typeof Array.from === 'function'
        ? Array.from(String(rawFeedback || '').slice(0, 200))
        : String(rawFeedback || '').slice(0, 200).split('');
    var feedbackForUrl = chars.join('');
    var feishuUrl = buildFeishuUrl(receiptId, dataToSend, feedbackForUrl);

    if (feishuUrl.length > 1950 && encoded.summaryStr.length < dataToSend.length) {
      dataToSend = encoded.summaryStr;
      feishuUrl = buildFeishuUrl(receiptId, dataToSend, feedbackForUrl);
    }
    while (feishuUrl.length > 1950 && chars.length > 0) {
      chars.pop();
      feedbackForUrl = chars.join('');
      feishuUrl = buildFeishuUrl(receiptId, dataToSend, feedbackForUrl);
    }
    return {
      feishuUrl: feishuUrl,
      dataToSend: dataToSend,
      feedbackForUrl: feedbackForUrl
    };
  }

  function syncRankingButtons() {
    var rows = document.querySelectorAll('#step-final .rank-row');
    for (var i = 0; i < rows.length; i++) {
      var rankKey = rows[i].getAttribute('data-rank');
      var chosen = state.ranking[rankKey];
      var btns = rows[i].querySelectorAll('.rank-btn');
      for (var b = 0; b < btns.length; b++) {
        if (btns[b].getAttribute('data-val') === chosen) {
          btns[b].classList.add('selected');
        } else {
          btns[b].classList.remove('selected');
        }
      }
    }
    if ($('top1-reasons-label')) {
      $('top1-reasons-label').textContent = state.ranking.rank_1
        ? '您把「' + state.ranking.rank_1 + '」排第 1 名的主要原因'
        : '您把第 1 名排在最前的主要原因';
    }
    if ($('rank3-reasons-label')) {
      $('rank3-reasons-label').textContent = state.ranking.rank_3
        ? '您把「' + state.ranking.rank_3 + '」排第 3 名的主要原因'
        : '您把第 3 名排在最后的主要原因';
    }
  }

  function syncFinalReasonChips() {
    var top1Grid = $('top1-reasons-grid');
    if (top1Grid) {
      var tBtns = top1Grid.querySelectorAll('.chip');
      for (var i = 0; i < tBtns.length; i++) {
        var code = tBtns[i].getAttribute('data-code');
        tBtns[i].classList.toggle('selected', state.top1Reasons.indexOf(code) >= 0);
      }
    }
    if ($('top1-reasons-counter')) {
      $('top1-reasons-counter').textContent = '已选 ' + state.top1Reasons.length + ' / 3';
    }

    var rank3Grid = $('rank3-reasons-grid');
    if (rank3Grid) {
      var rBtns = rank3Grid.querySelectorAll('.chip');
      for (var j = 0; j < rBtns.length; j++) {
        var rCode = rBtns[j].getAttribute('data-code');
        rBtns[j].classList.toggle('selected', state.rank3Reasons.indexOf(rCode) >= 0);
      }
    }
    if ($('rank3-reasons-counter')) {
      $('rank3-reasons-counter').textContent = '已选 ' + state.rank3Reasons.length + ' / 2';
    }
  }

  function openFinalStep(skipHistoryPush) {
    if (!skipHistoryPush) {
      state.ranking = { rank_1: '', rank_2: '', rank_3: '' };
      state.top1Reasons = [];
      state.rank3Reasons = [];
      $('open-feedback').value = '';
    }
    syncRankingButtons();
    syncFinalReasonChips();
    showError('final-error', '');
    $('offline-fallback').classList.add('hidden');
    showScreen('step-final');
    $('step-final').querySelector('.scroll-page').scrollTop = 0;
    if (!skipHistoryPush) {
      pushHistoryState('step-final');
    }
    saveSessionProgress(true);
  }

  function copyTextToClipboard(text, btnEl, doneLabel) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(function () {
          if (btnEl && doneLabel) btnEl.textContent = doneLabel;
        })
        .catch(function () {
          try {
            document.execCommand('copy');
            if (btnEl && doneLabel) btnEl.textContent = doneLabel;
          } catch (err) {}
        });
    } else {
      try {
        document.execCommand('copy');
        if (btnEl && doneLabel) btnEl.textContent = doneLabel;
      } catch (err) {}
    }
  }

  function applyDoneUI(doneData) {
    var recId = (doneData && doneData.receiptId) || state.receiptId || '--';
    $('done-receipt-id').textContent = recId;

    if (IS_STATIC && doneData) {
      $('done-title').textContent = '体验已完成，还差最后一步提交！';
      $('done-local-lead').classList.add('hidden');
      $('feishu-handoff-card').classList.remove('hidden');
      $('feishu-manual-box').classList.remove('hidden');
      $('done-footer-note').textContent = '本实验不会对您的真实短视频账号推荐偏好产生任何影响。';
      $('btn-open-feishu').setAttribute('href', doneData.feishuUrl || '#');
      $('done-data-text').value = doneData.fullStr || '';
      $('btn-copy-feishu-data').textContent = '一键复制实验数据';
    } else {
      $('done-title').textContent = '感谢您的认真参与！';
      $('done-local-lead').classList.remove('hidden');
      $('feishu-handoff-card').classList.add('hidden');
      $('feishu-manual-box').classList.add('hidden');
      $('done-footer-note').textContent = '现在可以安全关闭当前页面。';
    }
  }

  function initFinalStep() {
    var rows = document.querySelectorAll('#step-final .rank-row');
    for (var i = 0; i < rows.length; i++) {
      (function (row) {
        var rankKey = row.getAttribute('data-rank');
        var btns = row.querySelectorAll('.rank-btn');
        for (var b = 0; b < btns.length; b++) {
          (function (btn) {
            btn.addEventListener('click', function () {
              var val = btn.getAttribute('data-val');
              var keys = ['rank_1', 'rank_2', 'rank_3'];
              for (var k = 0; k < keys.length; k++) {
                if (keys[k] !== rankKey && state.ranking[keys[k]] === val) {
                  state.ranking[keys[k]] = '';
                }
              }
              state.ranking[rankKey] = val;
              syncRankingButtons();
              showError('final-error', '');
              saveSessionProgress(true);
            });
          })(btns[b]);
        }
      })(rows[i]);
    }

    function bindReasonGroup(gridId, targetArrName, maxPick, limitMsg) {
      var grid = $(gridId);
      if (!grid) return;
      var btns = grid.querySelectorAll('.chip');
      for (var i = 0; i < btns.length; i++) {
        (function (btn) {
          btn.addEventListener('click', function () {
            var code = btn.getAttribute('data-code') || '';
            if (!code) return;
            var arr = state[targetArrName];
            var idx = arr.indexOf(code);
            if (idx >= 0) {
              arr.splice(idx, 1);
              showError('final-error', '');
            } else {
              if (arr.length >= maxPick) {
                showError('final-error', limitMsg);
                return;
              }
              arr.push(code);
              showError('final-error', '');
            }
            syncFinalReasonChips();
            saveSessionProgress(true);
          });
        })(btns[i]);
      }
    }

    bindReasonGroup(
      'top1-reasons-grid',
      'top1Reasons',
      3,
      '第 1 名原因最多选择 3 项，可先取消一项再改选。'
    );
    bindReasonGroup(
      'rank3-reasons-grid',
      'rank3Reasons',
      2,
      '第 3 名原因最多选择 2 项，可先取消一项再改选。'
    );

    $('open-feedback').addEventListener('input', function () {
      state.openFeedback = $('open-feedback').value || '';
      saveSessionProgress(false);
    });

    $('btn-copy-feishu-data').addEventListener('click', function () {
      var box = $('done-data-text');
      box.select();
      box.setSelectionRange(0, box.value.length);
      copyTextToClipboard(box.value, $('btn-copy-feishu-data'), '已复制实验数据 ✓');
    });

    $('btn-copy-receipt').addEventListener('click', function () {
      var box = $('offline-receipt-text');
      box.select();
      box.setSelectionRange(0, box.value.length);
      copyTextToClipboard(box.value, $('btn-copy-receipt'), '已复制回执码 ✓');
    });

    $('btn-final-submit').addEventListener('click', function () {
      var r1 = state.ranking.rank_1;
      var r2 = state.ranking.rank_2;
      var r3 = state.ranking.rank_3;
      if (!r1 || !r2 || !r3) {
        showError('final-error', '请为第 1 名、第 2 名、第 3 名分别选择不同版本。');
        return;
      }
      if (r1 === r2 || r1 === r3 || r2 === r3) {
        showError('final-error', '三个名次必须对应不同的版本，请检查后重选。');
        return;
      }
      if (state.top1Reasons.length < 1 || state.top1Reasons.length > 3) {
        showError('final-error', '请选择 1 至 3 项您把第 1 名排在最前的主要原因。');
        return;
      }
      if (state.rank3Reasons.length < 1 || state.rank3Reasons.length > 2) {
        showError('final-error', '请选择 1 至 2 项您把第 3 名排在最后的主要原因。');
        return;
      }

      if (IS_STATIC) {
        var rawFeedback = ($('open-feedback').value || '').trim();
        var encoded = buildEncodedPayload(r1, r2, r3);
        var fitted = fitFeishuUrl(state.receiptId, encoded, rawFeedback);

        try {
          localStorage.setItem(
            'hci_last_submission',
            JSON.stringify({
              receipt_id: state.receiptId,
              data: encoded.fullStr,
              feedback: rawFeedback
            })
          );
        } catch (storageErr) {}

        state.doneData = {
          receiptId: state.receiptId,
          feishuUrl: fitted.feishuUrl,
          fullStr: encoded.fullStr
        };
        applyDoneUI(state.doneData);

        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(encoded.fullStr).catch(function () {});
        }

        showScreen('step-done');
        $('step-done').querySelector('.scroll-page').scrollTop = 0;
        pushHistoryState('step-done');
        saveSessionProgress(true);
        return;
      }

      // Local server.py submission mode
      var serverFeedback = ($('open-feedback').value || '').trim();
      var payload = {
        session_id: state.sessionId,
        consent_agreed: true,
        demographics: {
          gender: state.demographics.gender,
          grade_role: state.demographics.grade_role,
          daily_hours: state.demographics.daily_hours,
          ever_disabled_rec: state.demographics.ever_disabled_rec,
          b1_fatigue: Number(state.demographics.b1_fatigue) || 0,
          b2_openness: Number(state.demographics.b2_openness) || 0
        },
        baseline_favorites: state.baselineFavorites.slice(),
        rounds: state.completedRounds,
        ranking: {
          rank_1: r1,
          rank_2: r2,
          rank_3: r3
        },
        top1_reasons: state.top1Reasons.slice(),
        rank3_reasons: state.rank3Reasons.slice(),
        open_feedback: serverFeedback
      };

      try {
        localStorage.setItem('hci_pending_submission', JSON.stringify(payload));
      } catch (storageErr) {}

      var submitBtn = $('btn-final-submit');
      submitBtn.disabled = true;
      submitBtn.textContent = '正在提交数据...';
      showError('final-error', '');

      fetch('/api/session/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
        .then(function (resp) {
          return resp.json().then(function (body) {
            return { ok: resp.ok, status: resp.status, body: body };
          });
        })
        .then(function (res) {
          if (!res.ok || !res.body || !res.body.ok) {
            var msg = res.body && res.body.error ? res.body.error : '提交失败 (' + res.status + ')';
            throw new Error(msg);
          }
          try {
            localStorage.removeItem('hci_pending_submission');
          } catch (e) {}
          state.doneData = {
            receiptId: String(state.sessionId || '').slice(0, 8).toUpperCase()
          };
          applyDoneUI(state.doneData);
          showScreen('step-done');
          $('step-done').querySelector('.scroll-page').scrollTop = 0;
          pushHistoryState('step-done');
          saveSessionProgress(true);
        })
        .catch(function (err) {
          showError('final-error', '网络提交失败：' + err.message + '。请重试或复制下方离线回执码。');
          $('offline-receipt-text').value = encodeReceiptV1(payload);
          $('offline-fallback').classList.remove('hidden');
          submitBtn.textContent = '重试提交实验数据';
        })
        .finally(function () {
          submitBtn.disabled = false;
        });
    });
  }

  function applyModeLabels() {
    if (IS_STATIC) {
      $('intro-step-3-static').innerHTML =
        '<strong>提交到收集表</strong>：最后完成排序与原因勾选并点击提交，跳转至飞书收集表确认提交（数据会自动填好）。';
      $('btn-final-submit').textContent = '生成数据并前往提交';
    } else {
      $('intro-step-3-static').innerHTML =
        '<strong>整体对比排序</strong>：最后选出您对三个版本的偏好排序与原因即可完成。';
      $('btn-final-submit').textContent = '提交实验数据';
    }
    applyDoneUI(state.doneData);
  }

  function initResumeBanner() {
    $('btn-resume-dismiss').addEventListener('click', function () {
      $('resume-banner').classList.add('hidden');
    });
    $('btn-resume-restart').addEventListener('click', function () {
      clearSessionProgress();
      window.location.reload();
    });
  }

  function bootstrap() {
    applyModeLabels();
    initHistoryGuard();
    initResumeBanner();
    initIntro();
    initRoundGuideModal();
    initPresurvey();
    initFeedHeaderAndControls();
    initSingleInteractions();
    initDualInteractions();
    initRatingStep();
    initFinalStep();

    if (!tryRestoreSession()) {
      try {
        history.replaceState({ hci: 'step-intro', seq: 0 }, '', window.location.href);
      } catch (err) {}
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
