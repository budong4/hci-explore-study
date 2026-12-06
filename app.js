(function () {
  'use strict';

  var LATIN_ORDERS = ['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA'];
  var ROUND_LABELS = ['版本一', '版本二', '版本三'];

  var LIKERT_ITEMS = [
    {
      key: 'q1_quality',
      title: '1. 内容质量与有趣度',
      desc: '我觉得这一版刷到的视频整体有质量、有意思'
    },
    {
      key: 'q2_novelty',
      title: '2. 探索新鲜感',
      desc: '这一版让我看到了平时很少刷到的新领域内容'
    },
    {
      key: 'q3_ease',
      title: '3. 筛选轻松度',
      desc: '这一版挑到想看的内容很轻松，不会一直撞见无聊视频而烦躁'
    },
    {
      key: 'q4_reuse',
      title: '4. 持续使用意愿',
      desc: '以后刷腻了想换口味时，我愿意用这一版探索模式'
    },
    {
      key: 'q5_satisfaction',
      title: '5. 整体满意度',
      desc: '总体上我对这一版的体验感到满意'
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
      ever_disabled_rec: ''
    },
    baselineFavorites: [],
    roundsPlan: [],
    activeRoundIdx: 0,
    completedRounds: [],
    pendingRoundMetrics: null,
    ranking: {
      rank_1: '',
      rank_2: '',
      rank_3: ''
    },
    round: null
  };

  var tickTimer = null;
  var lastTickTs = 0;
  var dualObserver = null;
  var toastTimer = null;
  var wheelLockUntil = 0;

  function $(id) {
    return document.getElementById(id);
  }

  function formatMMSS(totalSeconds) {
    var sec = Math.max(0, Math.floor(totalSeconds));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? '0' + m : String(m)) + ':' + (s < 10 ? '0' + s : String(s));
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

  function showToast(message) {
    var el = $('feed-toast');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, 2200);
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
    var poolVideos = videosByPool[pool].slice().sort(function (a, b) {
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

    var blockCount = grouped[balancedCategories[0]].length;
    var catsOrder = shuffleInPlace(balancedCategories.slice(), rng);
    var interleaved = [];
    for (var b = 0; b < blockCount; b++) {
      for (var ci = 0; ci < catsOrder.length; ci++) {
        interleaved.push(grouped[catsOrder[ci]][b]);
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

  function renderCommentsInto(container, comments) {
    container.innerHTML = '';
    if (!comments || comments.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'muted-note';
      empty.textContent = '暂无评论';
      container.appendChild(empty);
      return;
    }
    for (var i = 0; i < comments.length; i++) {
      var c = comments[i];
      var item = document.createElement('div');
      item.className = 'comment-item';

      var head = document.createElement('div');
      head.className = 'comment-head';

      var userSpan = document.createElement('span');
      userSpan.className = 'comment-user';
      userSpan.textContent = c.user || '网友';

      var likesSpan = document.createElement('span');
      likesSpan.textContent = '♥ ' + String(c.likes !== undefined ? c.likes : 0);

      head.appendChild(userSpan);
      head.appendChild(likesSpan);

      var textDiv = document.createElement('div');
      textDiv.className = 'comment-text';
      textDiv.textContent = c.text || '';

      item.appendChild(head);
      item.appendChild(textDiv);
      container.appendChild(item);
    }
  }

  // -------------------- Step 1: Intro & Local Session Init --------------------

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
      startBtn.disabled = true;
      startBtn.textContent = '正在加载实验内容...';
      showError('intro-error', '');

      fetch('./data/videos.json')
        .then(function (resp) {
          if (!resp.ok) {
            throw new Error('素材加载异常 (' + resp.status + ')');
          }
          return resp.json();
        })
        .then(function (catalog) {
          if (!catalog || !catalog.videos || catalog.videos.length < 72) {
            throw new Error('视频素材数据不完整');
          }

          var videosByPool = { hot_1: [], hot_2: [], balanced: [] };
          var videoById = {};
          for (var i = 0; i < catalog.videos.length; i++) {
            var raw = catalog.videos[i];
            var v = {};
            var keys = Object.keys(raw);
            for (var k = 0; k < keys.length; k++) {
              v[keys[k]] = raw[keys[k]];
            }
            // Convert root-relative /covers/ to ./covers/ for GitHub Pages subpath hosting
            if (typeof v.cover_url === 'string' && v.cover_url.charAt(0) === '/') {
              v.cover_url = '.' + v.cover_url;
            }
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

          state.sessionId = sessionId;
          state.receiptId = sessionId.slice(0, 8).toUpperCase();
          state.orderCode = assign.orderCode;
          state.hotSwap = assign.hotSwap;
          state.baselineCategoryOptions = catalog.baseline_category_options || [];
          state.balancedCategories = catalog.balanced_categories || [];
          state.videoById = videoById;
          state.roundsPlan = rounds;

          renderBaselineCategories();
          showScreen('step-presurvey');
        })
        .catch(function (err) {
          showError('intro-error', '无法加载实验素材，请刷新页面重试：' + err.message);
        })
        .finally(function () {
          startBtn.disabled = !consentBox.checked;
          startBtn.textContent = '开始参与';
        });
    });
  }

  // -------------------- Step 2: Pre-survey --------------------

  function renderBaselineCategories() {
    var container = $('baseline-categories');
    container.innerHTML = '';
    state.baselineFavorites = [];
    updateFavCounter();

    for (var i = 0; i < state.baselineCategoryOptions.length; i++) {
      (function (catName) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chip';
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
        });
        container.appendChild(btn);
      })(state.baselineCategoryOptions[i]);
    }
  }

  function updateFavCounter() {
    $('fav-counter').textContent = '已选 ' + state.baselineFavorites.length + ' / 3';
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
            });
          })(buttons[b]);
        }
      })(singleGroups[g]);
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
      if (state.baselineFavorites.length < 1 || state.baselineFavorites.length > 3) {
        showError('presurvey-error', '请选择 1 至 3 类您平时最常刷的内容。');
        return;
      }
      showError('presurvey-error', '');
      state.activeRoundIdx = 0;
      state.completedRounds = [];
      startRound(0);
    });
  }

  // -------------------- Step 3: Three-Version Feed Experience --------------------

  function markExposed(videoId) {
    var r = state.round;
    if (!r || !videoId) return;
    if (!r.exposedSet[videoId]) {
      r.exposedSet[videoId] = true;
      r.exposedIds.push(videoId);
      checkCompletionUnlock();
    }
  }

  function markEngaged(videoId) {
    var r = state.round;
    if (!r || !videoId) return;
    markExposed(videoId);
    if (!r.engagedSet[videoId]) {
      r.engagedSet[videoId] = true;
      r.engagedIds.push(videoId);
    }
  }

  function toggleLike(videoId) {
    var r = state.round;
    if (!r || !videoId) return false;
    if (r.likedSet[videoId]) {
      delete r.likedSet[videoId];
      r.likedIds = r.likedIds.filter(function (id) { return id !== videoId; });
      return false;
    }
    r.likedSet[videoId] = true;
    r.likedIds.push(videoId);
    markEngaged(videoId);
    return true;
  }

  function toggleFavorite(videoId) {
    var r = state.round;
    if (!r || !videoId) return false;
    if (r.favoritedSet[videoId]) {
      delete r.favoritedSet[videoId];
      r.favoritedIds = r.favoritedIds.filter(function (id) { return id !== videoId; });
      return false;
    }
    r.favoritedSet[videoId] = true;
    r.favoritedIds.push(videoId);
    markEngaged(videoId);
    return true;
  }

  function checkCompletionUnlock() {
    var r = state.round;
    if (!r || r.finishUnlocked) return;
    var elapsedSec = r.activeElapsedMs / 1000;
    if (elapsedSec >= 75 || r.exposedIds.length >= 12) {
      r.finishUnlocked = true;
      $('btn-finish-round').classList.remove('hidden');
    }
  }

  function startRound(idx) {
    var plan = state.roundsPlan[idx];
    cleanupRoundResources();

    state.round = {
      plan: plan,
      videos: plan.videos,
      layout: plan.layout,
      exposedSet: {},
      exposedIds: [],
      engagedSet: {},
      engagedIds: [],
      likedSet: {},
      likedIds: [],
      favoritedSet: {},
      favoritedIds: [],
      detailOpensCount: 0,
      dwellMsByVideo: {},
      activeElapsedMs: 0,
      paused: false,
      finishUnlocked: false,
      singleIdx: 0,
      singlePlaying: true,
      singlePlaybackSec: 0,
      singleSummaryExpanded: false,
      detailVideo: null,
      detailPlaying: true,
      detailPlaybackSec: 0
    };

    $('feed-version-label').textContent = '探索 · ' + plan.label;
    $('feed-timer').textContent = '00:00';
    $('btn-finish-round').classList.add('hidden');
    $('exit-confirm-modal').classList.add('hidden');
    $('detail-modal').classList.add('hidden');
    $('single-comments-drawer').classList.add('hidden');
    $('feed-toast').classList.add('hidden');

    showScreen('step-feed');

    if (plan.layout === 'single') {
      $('dual-view').classList.add('hidden');
      $('single-view').classList.remove('hidden');
      renderSingleSlide(0);
    } else {
      $('single-view').classList.add('hidden');
      $('dual-view').classList.remove('hidden');
      renderDualFeed(plan.videos);
    }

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
  }

  function onRoundTick() {
    var r = state.round;
    if (!r || state.currentStep !== 'step-feed') return;
    var now = Date.now();
    var dt = now - lastTickTs;
    lastTickTs = now;
    if (r.paused) return;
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
        if (r.singlePlaying) {
          var dur = Math.max(5, Number(curVideo.duration_sec) || 30);
          r.singlePlaybackSec = (r.singlePlaybackSec + dt / 1000) % dur;
          updateSinglePlaybackUI(curVideo);
        }
      }
    } else if (r.detailVideo && r.detailPlaying) {
      var dv = r.detailVideo;
      var dDur = Math.max(5, Number(dv.duration_sec) || 30);
      r.detailPlaybackSec = (r.detailPlaybackSec + dt / 1000) % dDur;
      updateDetailPlaybackUI(dv);
    }

    checkCompletionUnlock();
  }

  // ---- Version A (single) ----

  function updateSinglePlaybackUI(video) {
    var r = state.round;
    var dur = Math.max(5, Number(video.duration_sec) || 30);
    var pct = Math.min(100, Math.max(0, (r.singlePlaybackSec / dur) * 100));
    $('single-playback-fill').style.width = pct.toFixed(1) + '%';
    $('single-playback-time').textContent = formatMMSS(r.singlePlaybackSec) + ' / ' + formatMMSS(dur);
  }

  function syncSingleActionButtons(video) {
    var r = state.round;
    var likeBtn = $('btn-single-like');
    var favBtn = $('btn-single-fav');
    if (r.likedSet[video.id]) {
      likeBtn.classList.add('liked');
    } else {
      likeBtn.classList.remove('liked');
    }
    if (r.favoritedSet[video.id]) {
      favBtn.classList.add('favorited');
    } else {
      favBtn.classList.remove('favorited');
    }
    $('single-likes-count').textContent = video.likes_display || '0';
    $('single-comments-count').textContent = video.comments_display || '0';
  }

  function renderSingleSlide(index) {
    var r = state.round;
    if (!r || index < 0 || index >= r.videos.length) return;
    r.singleIdx = index;
    r.singlePlaying = true;
    r.singlePlaybackSec = 0;
    r.singleSummaryExpanded = false;

    var video = r.videos[index];
    markExposed(video.id);

    $('single-cover').src = video.cover_url;
    $('single-index-pill').textContent = (index + 1) + ' / ' + r.videos.length;
    $('single-play-state').classList.add('hidden');
    $('single-pause-icon').classList.add('hidden');

    var avatar = $('single-avatar');
    avatar.style.backgroundColor = video.avatar_color || '#4A90E2';
    avatar.textContent = (video.author || 'U').slice(0, 1);
    $('single-author').textContent = '@' + (video.author || '');
    $('single-title').textContent = video.title || '';

    var summaryText = $('single-summary-text');
    summaryText.textContent = video.preview_summary || '';
    summaryText.classList.add('clamped');
    $('btn-toggle-summary').textContent = '展开简介';

    $('btn-single-prev').disabled = index === 0;
    $('btn-single-next').disabled = index === r.videos.length - 1;

    syncSingleActionButtons(video);
    updateSinglePlaybackUI(video);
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
    renderSingleSlide(nextIdx);
  }

  function toggleSinglePlay() {
    var r = state.round;
    if (!r || r.layout !== 'single') return;
    r.singlePlaying = !r.singlePlaying;
    if (r.singlePlaying) {
      $('single-play-state').classList.add('hidden');
      $('single-pause-icon').classList.add('hidden');
    } else {
      $('single-play-state').classList.remove('hidden');
      $('single-pause-icon').classList.remove('hidden');
    }
  }

  function initSingleInteractions() {
    var stage = $('single-stage');
    var touchStartX = 0;
    var touchStartY = 0;
    var touchDragging = false;
    var ignoreTouch = false;
    var lastTouchHandledTs = 0;

    function isInteractiveChild(target) {
      return !!(
        target.closest('.single-actions') ||
        target.closest('.summary-card') ||
        target.closest('.drawer-backdrop')
      );
    }

    stage.addEventListener(
      'touchstart',
      function (e) {
        if (!state.round || state.round.layout !== 'single') return;
        if (isInteractiveChild(e.target)) {
          ignoreTouch = true;
          return;
        }
        ignoreTouch = false;
        touchDragging = true;
        var t = e.touches[0];
        touchStartX = t.clientX;
        touchStartY = t.clientY;
      },
      { passive: true }
    );

    stage.addEventListener(
      'touchmove',
      function (e) {
        if (!touchDragging || ignoreTouch) return;
        var t = e.touches[0];
        var dx = t.clientX - touchStartX;
        var dy = t.clientY - touchStartY;
        if (Math.abs(dy) > 6 && Math.abs(dy) >= Math.abs(dx)) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    stage.addEventListener(
      'touchend',
      function (e) {
        if (!touchDragging || ignoreTouch) return;
        touchDragging = false;
        if (!state.round || state.round.layout !== 'single') return;
        lastTouchHandledTs = Date.now();
        var t = e.changedTouches[0];
        var dx = t.clientX - touchStartX;
        var dy = t.clientY - touchStartY;
        if (dy < -42 && Math.abs(dy) > Math.abs(dx)) {
          goToSingleSlide(state.round.singleIdx + 1);
        } else if (dy > 42 && Math.abs(dy) > Math.abs(dx)) {
          goToSingleSlide(state.round.singleIdx - 1);
        } else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
          toggleSinglePlay();
        }
      },
      { passive: true }
    );

    stage.addEventListener('click', function (e) {
      if (!state.round || state.round.layout !== 'single') return;
      if (isInteractiveChild(e.target)) return;
      if (Date.now() - lastTouchHandledTs < 450) return;
      toggleSinglePlay();
    });

    stage.addEventListener(
      'wheel',
      function (e) {
        if (!state.round || state.round.layout !== 'single') return;
        if (!$('single-comments-drawer').classList.contains('hidden')) return;
        var now = Date.now();
        if (now < wheelLockUntil) return;
        if (Math.abs(e.deltaY) >= 24) {
          wheelLockUntil = now + 420;
          if (e.deltaY > 0) {
            goToSingleSlide(state.round.singleIdx + 1);
          } else {
            goToSingleSlide(state.round.singleIdx - 1);
          }
        }
      },
      { passive: true }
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

    $('btn-toggle-summary').addEventListener('click', function (e) {
      e.stopPropagation();
      var r = state.round;
      if (!r) return;
      var video = r.videos[r.singleIdx];
      r.singleSummaryExpanded = !r.singleSummaryExpanded;
      var txt = $('single-summary-text');
      if (r.singleSummaryExpanded) {
        txt.classList.remove('clamped');
        $('btn-toggle-summary').textContent = '收起简介';
        r.detailOpensCount += 1;
        markEngaged(video.id);
      } else {
        txt.classList.add('clamped');
        $('btn-toggle-summary').textContent = '展开简介';
      }
    });

    $('btn-single-like').addEventListener('click', function (e) {
      e.stopPropagation();
      var r = state.round;
      if (!r) return;
      var video = r.videos[r.singleIdx];
      toggleLike(video.id);
      syncSingleActionButtons(video);
    });

    $('btn-single-fav').addEventListener('click', function (e) {
      e.stopPropagation();
      var r = state.round;
      if (!r) return;
      var video = r.videos[r.singleIdx];
      toggleFavorite(video.id);
      syncSingleActionButtons(video);
    });

    $('btn-single-comments').addEventListener('click', function (e) {
      e.stopPropagation();
      var r = state.round;
      if (!r) return;
      var video = r.videos[r.singleIdx];
      r.detailOpensCount += 1;
      markEngaged(video.id);

      $('drawer-title').textContent = '内容详情与热门评论（' + (video.comments_display || 0) + '）';
      $('drawer-summary').textContent = video.preview_summary || '';
      renderCommentsInto($('drawer-comments-list'), video.sample_comments || []);
      $('single-comments-drawer').classList.remove('hidden');
    });

    $('btn-close-drawer').addEventListener('click', function () {
      $('single-comments-drawer').classList.add('hidden');
    });

    $('single-comments-drawer').addEventListener('click', function (e) {
      if (e.target === $('single-comments-drawer')) {
        $('single-comments-drawer').classList.add('hidden');
      }
    });
  }

  // ---- Version B & C (dual) ----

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

  function renderDualFeed(videos) {
    var grid = $('dual-grid');
    var scrollEl = $('dual-scroll');
    grid.innerHTML = '';
    scrollEl.scrollTop = 0;

    for (var i = 0; i < videos.length; i++) {
      (function (video, idx) {
        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'dual-card';
        card.setAttribute('data-vid', video.id);

        var coverWrap = document.createElement('div');
        coverWrap.className = 'dual-cover-wrap';

        var img = document.createElement('img');
        img.className = 'dual-cover-img';
        img.src = video.cover_url;
        img.alt = video.title || '视频封面';
        img.decoding = 'async';
        if (idx >= 8) {
          img.loading = 'lazy';
        }

        var durSpan = document.createElement('span');
        durSpan.className = 'dual-duration';
        durSpan.textContent = formatMMSS(video.duration_sec || 30);

        coverWrap.appendChild(img);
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
        likesSpan.textContent = '♥ ' + (video.likes_display || '0');

        footer.appendChild(authorBox);
        footer.appendChild(likesSpan);

        meta.appendChild(titleEl);
        meta.appendChild(footer);

        card.appendChild(coverWrap);
        card.appendChild(meta);

        card.addEventListener('click', function () {
          openDualDetail(video);
        });

        grid.appendChild(card);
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
      scanVisibleDualCards();
    });
    setTimeout(scanVisibleDualCards, 150);
  }

  function updateDetailPlaybackUI(video) {
    var r = state.round;
    var dur = Math.max(5, Number(video.duration_sec) || 30);
    var pct = Math.min(100, Math.max(0, (r.detailPlaybackSec / dur) * 100));
    $('detail-playback-fill').style.width = pct.toFixed(1) + '%';
    $('detail-playback-time').textContent = formatMMSS(r.detailPlaybackSec) + ' / ' + formatMMSS(dur);
  }

  function syncDetailActionButtons(video) {
    var r = state.round;
    var likeBtn = $('btn-detail-like');
    var favBtn = $('btn-detail-fav');
    var cardLikeBadge = document.querySelector('[data-like-badge="' + video.id + '"]');

    if (r.likedSet[video.id]) {
      likeBtn.classList.add('liked');
      $('detail-like-label').textContent = '已赞 (' + (video.likes_display || '0') + ')';
      if (cardLikeBadge) cardLikeBadge.classList.add('liked');
    } else {
      likeBtn.classList.remove('liked');
      $('detail-like-label').textContent = '点赞 (' + (video.likes_display || '0') + ')';
      if (cardLikeBadge) cardLikeBadge.classList.remove('liked');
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

    r.detailOpensCount += 1;
    markEngaged(video.id);
    r.detailVideo = video;
    r.detailPlaying = true;
    r.detailPlaybackSec = 0;

    var avatar = $('detail-avatar');
    avatar.style.backgroundColor = video.avatar_color || '#4A90E2';
    avatar.textContent = (video.author || 'U').slice(0, 1);
    $('detail-author').textContent = '@' + (video.author || '');
    $('detail-cover').src = video.cover_url;
    $('detail-title').textContent = video.title || '';
    $('detail-summary').textContent = video.preview_summary || '';
    $('detail-pause-icon').classList.add('hidden');
    $('detail-comments-heading').textContent = '热门评论（' + (video.comments_display || 0) + '）';
    renderCommentsInto($('detail-comments-list'), video.sample_comments || []);

    syncDetailActionButtons(video);
    updateDetailPlaybackUI(video);
    $('detail-modal').querySelector('.detail-scroll').scrollTop = 0;
    $('detail-modal').classList.remove('hidden');
  }

  function closeDualDetail() {
    if (state.round) {
      state.round.detailVideo = null;
    }
    $('detail-modal').classList.add('hidden');
  }

  function initDualInteractions() {
    var scrollTimer = null;
    $('dual-scroll').addEventListener(
      'scroll',
      function () {
        if (scrollTimer) return;
        scrollTimer = setTimeout(function () {
          scrollTimer = null;
          scanVisibleDualCards();
        }, 120);
      },
      { passive: true }
    );

    $('btn-detail-back').addEventListener('click', closeDualDetail);
    $('btn-detail-bottom-back').addEventListener('click', closeDualDetail);

    $('detail-stage').addEventListener('click', function () {
      var r = state.round;
      if (!r || !r.detailVideo) return;
      r.detailPlaying = !r.detailPlaying;
      if (r.detailPlaying) {
        $('detail-pause-icon').classList.add('hidden');
      } else {
        $('detail-pause-icon').classList.remove('hidden');
      }
    });

    $('btn-detail-like').addEventListener('click', function () {
      var r = state.round;
      if (!r || !r.detailVideo) return;
      toggleLike(r.detailVideo.id);
      syncDetailActionButtons(r.detailVideo);
    });

    $('btn-detail-fav').addEventListener('click', function () {
      var r = state.round;
      if (!r || !r.detailVideo) return;
      toggleFavorite(r.detailVideo.id);
      syncDetailActionButtons(r.detailVideo);
    });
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
      detail_opens_count: r.detailOpensCount
    };

    openRatingStep(earlyExitFlag);
  }

  function initFeedHeaderAndControls() {
    var mutedTabs = document.querySelectorAll('.tab-muted');
    for (var i = 0; i < mutedTabs.length; i++) {
      mutedTabs[i].addEventListener('click', function () {
        showToast('当前处于实验探索模式，点击右上角可随时切回');
      });
    }

    $('btn-early-exit').addEventListener('click', function () {
      if (!state.round) return;
      state.round.paused = true;
      $('exit-confirm-modal').classList.remove('hidden');
    });

    $('btn-exit-cancel').addEventListener('click', function () {
      $('exit-confirm-modal').classList.add('hidden');
      if (state.round) {
        lastTickTs = Date.now();
        state.round.paused = false;
      }
    });

    $('btn-exit-confirm').addEventListener('click', function () {
      finishCurrentRound(1);
    });

    $('btn-finish-round').addEventListener('click', function () {
      finishCurrentRound(0);
    });

    document.addEventListener('keydown', function (e) {
      if (state.currentStep !== 'step-feed' || !state.round) return;
      if (e.key === 'Escape') {
        if (!$('exit-confirm-modal').classList.contains('hidden')) {
          $('exit-confirm-modal').classList.add('hidden');
          lastTickTs = Date.now();
          state.round.paused = false;
        } else if (!$('detail-modal').classList.contains('hidden')) {
          closeDualDetail();
        } else if (!$('single-comments-drawer').classList.contains('hidden')) {
          $('single-comments-drawer').classList.add('hidden');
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

  var currentRatings = {};

  function openRatingStep(isEarlyExit) {
    var pm = state.pendingRoundMetrics;
    currentRatings = {};
    $('rating-round-tag').textContent = '第 ' + pm.round_index + ' / 3 轮评分';
    $('rating-title').textContent = '请为「' + pm.label + '」的体验评分';

    if (isEarlyExit) {
      $('rating-early-note').classList.remove('hidden');
    } else {
      $('rating-early-note').classList.add('hidden');
    }

    var nextLabel = pm.round_index < 3
      ? '继续体验' + state.roundsPlan[pm.round_index].label
      : '前往最终排序';
    $('btn-rating-next').textContent = nextLabel;
    showError('rating-error', '');

    var listEl = $('rating-questions');
    listEl.innerHTML = '';

    for (var i = 0; i < LIKERT_ITEMS.length; i++) {
      (function (item) {
        var card = document.createElement('div');
        card.className = 'rating-card';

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

        card.appendChild(title);
        card.appendChild(desc);
        card.appendChild(row);
        card.appendChild(anchors);
        listEl.appendChild(card);
      })(LIKERT_ITEMS[i]);
    }

    showScreen('step-rating');
    $('step-rating').querySelector('.scroll-page').scrollTop = 0;
  }

  function initRatingStep() {
    $('btn-rating-next').addEventListener('click', function () {
      for (var i = 0; i < LIKERT_ITEMS.length; i++) {
        var key = LIKERT_ITEMS[i].key;
        if (!currentRatings[key]) {
          showError('rating-error', '请先完成全部 5 项评分再继续。');
          return;
        }
      }

      var pm = state.pendingRoundMetrics;
      pm.ratings = {
        q1_quality: currentRatings.q1_quality,
        q2_novelty: currentRatings.q2_novelty,
        q3_ease: currentRatings.q3_ease,
        q4_reuse: currentRatings.q4_reuse,
        q5_satisfaction: currentRatings.q5_satisfaction
      };
      state.completedRounds.push(pm);
      state.pendingRoundMetrics = null;

      if (state.activeRoundIdx + 1 < state.roundsPlan.length) {
        state.activeRoundIdx += 1;
        startRound(state.activeRoundIdx);
      } else {
        openFinalStep();
      }
    });
  }

  // -------------------- Step 5 & 6: Encoding & Feishu Prefill Handoff --------------------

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
      state.demographics.ever_disabled_rec
    ];

    var fullObj = {
      v: 2,
      id: state.sessionId,
      o: state.orderCode,
      hs: state.hotSwap,
      t: nowIso,
      d: demoArr,
      fav: state.baselineFavorites.slice(),
      rk: [r1, r2, r3],
      r: state.completedRounds.map(function (rd) {
        return [
          rd.round_index,
          rd.condition,
          rd.pool,
          rd.duration_sec,
          rd.early_exit,
          rd.detail_opens_count,
          rd.items_exposed_ids.join(','),
          rd.items_engaged_ids.join(','),
          rd.liked_ids.join(','),
          rd.favorited_ids.join(','),
          [
            rd.ratings.q1_quality,
            rd.ratings.q2_novelty,
            rd.ratings.q3_ease,
            rd.ratings.q4_reuse,
            rd.ratings.q5_satisfaction
          ]
        ];
      })
    };

    var fullStr = 'HCI2:' + utf8ToBase64Url(JSON.stringify(fullObj));

    var baselineSet = {};
    for (var i = 0; i < state.baselineFavorites.length; i++) {
      baselineSet[state.baselineFavorites[i]] = true;
    }
    var summaryObj = {
      v: 2,
      id: state.sessionId,
      o: state.orderCode,
      hs: state.hotSwap,
      t: nowIso,
      d: demoArr,
      fav: state.baselineFavorites.slice(),
      rk: [r1, r2, r3],
      r: state.completedRounds.map(function (rd) {
        var m = summarizeRoundMetrics(rd, baselineSet);
        return [
          rd.round_index,
          rd.condition,
          rd.pool,
          rd.duration_sec,
          rd.early_exit,
          rd.detail_opens_count,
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
            rd.ratings.q1_quality,
            rd.ratings.q2_novelty,
            rd.ratings.q3_ease,
            rd.ratings.q4_reuse,
            rd.ratings.q5_satisfaction
          ]
        ];
      })
    };
    var summaryStr = 'HCI2S:' + utf8ToBase64Url(JSON.stringify(summaryObj));

    return {
      fullStr: fullStr,
      summaryStr: summaryStr
    };
  }

  function buildFeishuUrl(receiptId, dataStr, feedbackText) {
    var cfg = window.HCI_CONFIG || {};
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
  }

  function openFinalStep() {
    state.ranking = { rank_1: '', rank_2: '', rank_3: '' };
    syncRankingButtons();
    $('open-feedback').value = '';
    showError('final-error', '');
    showScreen('step-final');
    $('step-final').querySelector('.scroll-page').scrollTop = 0;
  }

  function copyTextToClipboard(text, btnEl, doneLabel) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        if (btnEl && doneLabel) btnEl.textContent = doneLabel;
      }).catch(function () {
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
            });
          })(btns[b]);
        }
      })(rows[i]);
    }

    $('btn-copy-feishu-data').addEventListener('click', function () {
      var box = $('done-data-text');
      box.select();
      box.setSelectionRange(0, box.value.length);
      copyTextToClipboard(box.value, $('btn-copy-feishu-data'), '已复制实验数据 ✓');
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

      var feedback = ($('open-feedback').value || '').trim().slice(0, 200);
      var encoded = buildEncodedPayload(r1, r2, r3);
      var dataToSend = encoded.fullStr;
      var feishuUrl = buildFeishuUrl(state.receiptId, dataToSend, feedback);

      if (feishuUrl.length > 1950) {
        dataToSend = encoded.summaryStr;
        feishuUrl = buildFeishuUrl(state.receiptId, dataToSend, feedback.slice(0, 120));
      }

      try {
        localStorage.setItem(
          'hci_last_submission',
          JSON.stringify({
            receipt_id: state.receiptId,
            data: encoded.fullStr,
            feedback: feedback
          })
        );
      } catch (storageErr) {
        // Ignore private-mode storage restrictions
      }

      $('done-receipt-id').textContent = state.receiptId;
      $('btn-open-feishu').setAttribute('href', feishuUrl);
      $('done-data-text').value = encoded.fullStr;
      $('btn-copy-feishu-data').textContent = '一键复制实验数据';

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(encoded.fullStr).catch(function () {});
      }

      showScreen('step-done');
      $('step-done').querySelector('.scroll-page').scrollTop = 0;
    });
  }

  function bootstrap() {
    initIntro();
    initPresurvey();
    initFeedHeaderAndControls();
    initSingleInteractions();
    initDualInteractions();
    initRatingStep();
    initFinalStep();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
