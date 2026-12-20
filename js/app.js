/* ==========================================================================
   猫猫数独 · 应用层
   ========================================================================== */
(function () {
  "use strict";

  const Core = window.AnimalSudokuCore;
  if (!Core) {
    throw new Error("AnimalSudokuCore 未加载：请确认 js/core.js 与 index.html 在同一目录下。");
  }

  const STORAGE_KEY = "maomao-sudoku-v1";
  const MAX_LEVEL = 600;
  const LEVELS_PER_PAGE = 30;
  const DIFF_ORDER = ["easy", "medium", "hard"];
  const DIFF_META = Core.DIFFICULTIES;

  const ANIMALS = [
    { id: "cat", name: "橘猫", emoji: "🐱", tint: "#ffd799" },
    { id: "dog", name: "柴犬", emoji: "🐶", tint: "#e7c19a" },
    { id: "fox", name: "小狐狸", emoji: "🦊", tint: "#ffb36b" },
    { id: "rabbit", name: "小白兔", emoji: "🐰", tint: "#f8c9da" },
    { id: "panda", name: "熊猫", emoji: "🐼", tint: "#e6e3dd" },
    { id: "frog", name: "小青蛙", emoji: "🐸", tint: "#a9de8d" },
    { id: "tiger", name: "小老虎", emoji: "🐯", tint: "#ffd071" },
    { id: "bear", name: "小熊", emoji: "🐻", tint: "#d2a27b" },
    { id: "koala", name: "考拉", emoji: "🐨", tint: "#b9c9d8" },
    { id: "owl", name: "猫头鹰", emoji: "🦉", tint: "#cda780" },
    { id: "penguin", name: "小企鹅", emoji: "🐧", tint: "#a8bed5" },
    { id: "pig", name: "小猪", emoji: "🐷", tint: "#ffc0ce" },
  ];
  const ANIMAL_MAP = new Map(
    ANIMALS.map(function (animal) {
      return [animal.id, animal];
    })
  );

  const state = {
    store: null,
    settings: null,
    progress: null,
    puzzle: null,
    difficulty: "easy",
    level: 1,
    n: 0,
    regions: null,
    solution: null,
    solutionSet: new Set(),
    board: null,
    cells: [],
    status: "idle",
    loading: false,
    loadingToken: 0,
    runId: 0,
    hearts: 0,
    maxHearts: 0,
    hintsLeft: 0,
    findsLeft: 0,
    totalSeconds: 0,
    secondsLeft: 0,
    lastTick: 0,
    history: [],
    mistakes: 0,
    hintsUsed: 0,
    findsUsed: 0,
    modalOpen: false,
    currentModal: null,
    lastFocusedElement: null,
    currentAnimal: null,
    hintTarget: null,
    findXMarks: new Map(),
    cellCooldown: null,
    dragState: null,
    pendingClick: null,
    pointerClickIgnoreUntil: 0,
    lastPointerEndAt: 0,
    lastPointerType: null,
    pendingTimers: [],
    toastTimer: null,
    lastFailReason: null,
    outcomePending: false,
    levelPicker: { difficulty: "easy", page: 1 },
    initialized: false,
  };

  const els = {};
  const puzzleCache = new Map();
  const reducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pointerEventsSupported = typeof window.PointerEvent === "function";
  const POINTER_CLICK_IGNORE_MS = 200;
  // 同一格的第二次激活在这个窗口内会按双击处理；第一次单击已立即生效。
  const DOUBLE_CLICK_WINDOW_MS = 300;

  let audioContext = null;

  // ---------------------------------------------------------------------------
  // 存储
  // ---------------------------------------------------------------------------

  function createDefaultStore() {
    return {
      version: 2,
      settings: {
        animal: "cat",
        randomAnimal: true,
        sound: true,
        theme: "light",
        colorblind: false,
      },
      progress: { easy: {}, medium: {}, hard: {} },
      // 新访客默认进入简单第 1 关，先走新手引导；之后以本地缓存中的 current 为准。
      current: { difficulty: "easy", level: 1 },
      seenTip: false,
      seenGuide: false,
      guideTipsSeen: {},
    };
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function loadStore() {
    const defaults = createDefaultStore();
    let parsed = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch (error) {
      parsed = null;
    }
    if (!parsed || typeof parsed !== "object") return defaults;

    if (parsed.settings && typeof parsed.settings === "object") {
      const settings = parsed.settings;
      if (typeof settings.animal === "string" && ANIMAL_MAP.has(settings.animal)) {
        defaults.settings.animal = settings.animal;
      }
      ["randomAnimal", "sound", "colorblind"].forEach(function (key) {
        if (typeof settings[key] === "boolean") defaults.settings[key] = settings[key];
      });
      if (settings.theme === "dark" || settings.theme === "light") {
        defaults.settings.theme = settings.theme;
      }
      // 旧版本默认关闭随机动物；升级到 v2 时把这项默认值改为开启。
      // 之后玩家手动关闭会以 version 2 保存，不再被迁移覆盖。
      if (!parsed.version || Number(parsed.version) < 2) {
        defaults.settings.randomAnimal = true;
      }
    }

    if (parsed.progress && typeof parsed.progress === "object") {
      DIFF_ORDER.forEach(function (difficulty) {
        const source = parsed.progress[difficulty];
        if (!source || typeof source !== "object") return;
        Object.keys(source).forEach(function (levelKey) {
          const level = Number(levelKey);
          const record = source[levelKey];
          if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) return;
          if (!record || typeof record !== "object") return;
          const stars = Number(record.stars);
          const bestTime = Number(record.bestTime);
          if (!Number.isFinite(stars) || stars < 1) return;
          defaults.progress[difficulty][String(level)] = {
            stars: clamp(Math.round(stars), 1, 3),
            bestTime: Number.isFinite(bestTime) ? Math.max(0, Math.round(bestTime)) : 0,
          };
        });
      });
    }

    if (parsed.current && typeof parsed.current === "object") {
      const difficulty = parsed.current.difficulty;
      const level = Number(parsed.current.level);
      if (DIFF_META[difficulty] && Number.isInteger(level) && level >= 1 && level <= MAX_LEVEL) {
        defaults.current = { difficulty: difficulty, level: level };
      }
    }

    defaults.seenTip = parsed.seenTip === true;
    defaults.seenGuide = parsed.seenGuide === true;
    if (parsed.guideTipsSeen && typeof parsed.guideTipsSeen === "object") {
      Object.keys(parsed.guideTipsSeen).forEach(function (levelKey) {
        const level = Number(levelKey);
        if (
          Number.isInteger(level) &&
          level >= 1 &&
          level <= MAX_LEVEL &&
          parsed.guideTipsSeen[levelKey] === true
        ) {
          defaults.guideTipsSeen[String(level)] = true;
        }
      });
    }
    return defaults;
  }

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.store));
    } catch (error) {
      // 离线或隐私模式下 localStorage 可能不可用，游戏本身仍可继续。
    }
  }

  // ---------------------------------------------------------------------------
  // DOM 收集与通用工具
  // ---------------------------------------------------------------------------

  function cacheElements() {
    const ids = {
      app: "app",
      board: "board",
      hearts: "hearts",
      btnSettings: "btn-settings",
      btnHelp: "btn-help",
      btnAnimals: "btn-animals",
      btnTheme: "btn-theme",
      topAnimal: "top-animal",
      themeIcon: "theme-icon",
      btnLevels: "btn-levels",
      levelText: "level-text",
      btnDifficulty: "btn-difficulty",
      patternPill: "pattern-pill",
      progressTrack: "progress-track",
      progressFill: "progress-fill",
      placedCount: "placed-count",
      totalCount: "total-count",
      timerPill: "timer-pill",
      timer: "timer",
      avatarAnimal: "avatar-animal",
      toolbar: null,
      btnUndo: "btn-undo",
      btnFind: "btn-find",
      btnHint: "btn-hint",
      btnColorblind: "btn-colorblind",
      badgeFind: "badge-find",
      badgeHint: "badge-hint",
      loadingVeil: "loading-veil",
      loadingAnimal: "loading-animal",
      loadingTitle: "loading-title",
      loadingSub: "loading-sub",
      toast: "toast",
      srLive: "sr-live",
      confettiLayer: "confetti-layer",
      modalRoot: "modal-root",
      modalPanel: "modal-panel",
      modalClose: "modal-close",
      modalContent: "modal-content",
    };
    Object.keys(ids).forEach(function (key) {
      els[key] = document.getElementById(ids[key]);
    });
    els.miniAnimals = Array.from(document.querySelectorAll("[data-mini-animal]"));
    els.metaTheme = document.querySelector('meta[name="theme-color"]');
    els.toolbar = document.querySelector(".toolbar");
  }

  function icon(name, extraClass) {
    return (
      '<svg class="icon' +
      (extraClass ? " " + extraClass : "") +
      '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#i-' +
      name +
      '"></use></svg>'
    );
  }

  function starMarkup(stars, className) {
    let out = "";
    for (let i = 0; i < 3; i += 1) {
      out +=
        '<svg class="' +
        className +
        (i < stars ? " is-on" : "") +
        '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#i-star"></use></svg>';
    }
    return out;
  }

  function formatDuration(totalSeconds) {
    const seconds = Math.max(0, Math.round(totalSeconds));
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return minutes + ":" + String(rest).padStart(2, "0");
  }

  function formatTimer(seconds) {
    return String(Math.max(0, Math.ceil(seconds)));
  }

  function normalizeAnimal(value) {
    return ANIMAL_MAP.get(value) || ANIMALS[0];
  }

  function getAnimalFor(difficulty, level) {
    if (state.settings && state.settings.randomAnimal) {
      const index = Core.hashString("animal:" + difficulty + ":" + level) % ANIMALS.length;
      return ANIMALS[index];
    }
    return normalizeAnimal(state.settings ? state.settings.animal : "cat");
  }

  function getCell(r, c) {
    return els.board.children[r * state.n + c];
  }

  function announce(message) {
    if (!els.srLive) return;
    els.srLive.textContent = "";
    window.setTimeout(function () {
      if (els.srLive) els.srLive.textContent = message;
    }, 20);
  }

  function cancelPendingClick() {
    const pending = state.pendingClick;
    if (!pending) return;
    if (pending.timer) window.clearTimeout(pending.timer);
    state.pendingClick = null;
  }

  function clearPendingTimers() {
    for (let i = 0; i < state.pendingTimers.length; i += 1) {
      window.clearTimeout(state.pendingTimers[i]);
    }
    state.pendingTimers = [];
    cancelPendingClick();
  }

  function rememberTimer(id) {
    state.pendingTimers.push(id);
    return id;
  }

  function syncAppInert() {
    if (!els.app) return;
    if (state.modalOpen || state.loading) {
      els.app.setAttribute("inert", "");
    } else {
      els.app.removeAttribute("inert");
    }
  }

  function afterPaint() {
    return new Promise(function (resolve) {
      window.requestAnimationFrame(function () {
        window.requestAnimationFrame(function () {
          resolve();
        });
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 音效
  // ---------------------------------------------------------------------------

  function getAudioContext() {
    if (audioContext) return audioContext;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioContext = new Ctor();
      return audioContext;
    } catch (error) {
      audioContext = null;
      return null;
    }
  }

  function audioTone(freq, startOffset, duration, type, volume) {
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
      if (ctx.state === "suspended") ctx.resume();
      const start = ctx.currentTime + Math.max(0, startOffset);
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = type || "sine";
      oscillator.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume || 0.03, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.03);
    } catch (error) {
      // 音效失败不影响游戏。
    }
  }

  function playSound(name) {
    if (!state.settings || !state.settings.sound) return;
    if (name === "mark") {
      audioTone(520, 0, 0.045, "triangle", 0.02);
    } else if (name === "remove") {
      audioTone(300, 0, 0.055, "sine", 0.022);
    } else if (name === "place") {
      audioTone(523.25, 0, 0.11, "sine", 0.04);
      audioTone(783.99, 0.075, 0.14, "sine", 0.033);
    } else if (name === "wrong") {
      audioTone(210, 0, 0.15, "sawtooth", 0.022);
      audioTone(160, 0.12, 0.18, "sawtooth", 0.022);
    } else if (name === "tool") {
      audioTone(740, 0, 0.07, "triangle", 0.03);
      audioTone(988, 0.06, 0.09, "triangle", 0.022);
    } else if (name === "hint") {
      audioTone(587.33, 0, 0.1, "sine", 0.035);
      audioTone(880, 0.08, 0.14, "sine", 0.03);
    } else if (name === "win") {
      [523.25, 659.25, 783.99, 1046.5].forEach(function (freq, index) {
        audioTone(freq, index * 0.11, 0.25, "sine", 0.04);
      });
      audioTone(1318.51, 0.5, 0.42, "triangle", 0.026);
    } else if (name === "fail") {
      [392, 329.63, 261.63].forEach(function (freq, index) {
        audioTone(freq, index * 0.14, 0.25, "sine", 0.03);
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 提示条 / 彩纸
  // ---------------------------------------------------------------------------

  function hideToast() {
    if (!els.toast) return;
    els.toast.classList.remove("is-visible");
    if (state.toastTimer) {
      window.clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
  }

  function positionToast() {
    if (!els.toast || !els.toolbar) return;
    const rect = els.toolbar.getBoundingClientRect();
    if (rect.top > 0 && rect.top < window.innerHeight) {
      // 固定定位的提示条要避开底部道具栏，否则会挡住道具名称。
      els.toast.style.bottom = Math.max(12, window.innerHeight - rect.top + 10) + "px";
    } else {
      els.toast.style.bottom = "";
    }
  }

  function showToast(message, duration) {
    if (!els.toast) return;
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add("is-visible");
    positionToast();
    state.toastTimer = window.setTimeout(function () {
      els.toast.classList.remove("is-visible");
      state.toastTimer = null;
    }, duration || 2300);
  }

  function spawnConfetti() {
    if (reducedMotion || !els.confettiLayer) return;
    els.confettiLayer.innerHTML = "";
    const colors = Core.REGION_COLORS;
    const emojis = [state.currentAnimal ? state.currentAnimal.emoji : "🐱", "✨", "⭐", "🎉"];
    const total = 28;
    for (let i = 0; i < total; i += 1) {
      const piece = document.createElement("span");
      const isDot = Math.random() < 0.58;
      piece.className = "confetti" + (isDot ? " is-dot" : "");
      piece.style.left = Math.random() * 100 + "%";
      const size = isDot ? 7 + Math.random() * 10 : 16 + Math.random() * 16;
      piece.style.setProperty("--size", size.toFixed(1) + "px");
      piece.style.setProperty("--duration", (2.3 + Math.random() * 1.2).toFixed(2) + "s");
      piece.style.setProperty("--delay", (Math.random() * 0.45).toFixed(2) + "s");
      piece.style.setProperty("--drift", (Math.random() * 180 - 90).toFixed(1) + "px");
      piece.style.setProperty("--rotate", (Math.random() * 160 - 80).toFixed(1) + "deg");
      if (isDot) {
        piece.style.setProperty("--color", colors[Math.floor(Math.random() * colors.length)]);
      } else {
        piece.textContent = emojis[Math.floor(Math.random() * emojis.length)];
        piece.style.setProperty("--size", size.toFixed(1) + "px");
      }
      els.confettiLayer.appendChild(piece);
    }
    window.setTimeout(function () {
      if (els.confettiLayer) els.confettiLayer.innerHTML = "";
    }, 4200);
  }

  // ---------------------------------------------------------------------------
  // 主题 / 动物 / 色盲
  // ---------------------------------------------------------------------------

  function updateThemeIcon() {
    const use = els.themeIcon ? els.themeIcon.querySelector("use") : null;
    if (!use) return;
    use.setAttribute("href", state.settings.theme === "dark" ? "#i-moon" : "#i-sun");
    if (els.btnTheme) {
      els.btnTheme.setAttribute(
        "aria-label",
        state.settings.theme === "dark" ? "切换到日间模式" : "切换到夜间模式"
      );
      els.btnTheme.title = state.settings.theme === "dark" ? "切换到日间模式" : "切换到夜间模式";
    }
  }

  function setTheme(theme, options) {
    const opts = options || {};
    const value = theme === "dark" ? "dark" : "light";
    state.settings.theme = value;
    document.documentElement.dataset.theme = value;
    if (els.metaTheme) els.metaTheme.setAttribute("content", value === "dark" ? "#1d1814" : "#fbf3e7");
    updateThemeIcon();
    const checkbox = document.getElementById("pref-theme");
    if (checkbox) checkbox.checked = value === "dark";
    if (opts.persist !== false) saveStore();
  }

  function setColorblind(value, options) {
    const opts = options || {};
    const on = !!value;
    state.settings.colorblind = on;
    document.body.classList.toggle("colorblind", on);
    if (els.btnColorblind) {
      els.btnColorblind.setAttribute("aria-pressed", on ? "true" : "false");
      els.btnColorblind.setAttribute(
        "aria-label",
        on ? "色盲模式已开启，点击关闭" : "切换色盲模式"
      );
      els.btnColorblind.title = on ? "色盲模式已开启" : "色盲模式";
    }
    const checkbox = document.getElementById("pref-colorblind");
    if (checkbox) checkbox.checked = on;
    if (opts.persist !== false) saveStore();
    if (!opts.silent && state.puzzle) {
      showToast(on ? "色盲模式已开启：每个格子显示区域编号" : "色盲模式已关闭");
    }
  }

  function updateAnimalSelectionInModal() {
    if (!state.currentAnimal) return;
    const options = els.modalContent ? els.modalContent.querySelectorAll(".animal-option") : [];
    options.forEach(function (button) {
      const selected = button.dataset.animalId === state.currentAnimal.id;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", selected ? "true" : "false");
    });
    const note = els.modalContent ? els.modalContent.querySelector(".animal-options__note") : null;
    if (note) {
      note.textContent =
        "点击即可替换棋盘上的棋子；当前是 " +
        state.currentAnimal.emoji +
        " " +
        state.currentAnimal.name +
        "。";
    }
    const randomInput = document.getElementById("pref-random");
    if (randomInput) randomInput.checked = !!state.settings.randomAnimal;
  }

  function applyAnimalVisuals() {
    const animal = state.currentAnimal || normalizeAnimal(state.settings.animal);
    if (!animal) return;
    if (els.topAnimal) els.topAnimal.textContent = animal.emoji;
    if (els.avatarAnimal) els.avatarAnimal.textContent = animal.emoji;
    if (els.loadingAnimal) els.loadingAnimal.textContent = animal.emoji;
    if (els.app) els.app.style.setProperty("--animal-tint", animal.tint);
    if (els.btnAnimals) {
      els.btnAnimals.setAttribute("aria-label", "切换动物伙伴，当前" + animal.name);
      els.btnAnimals.title = "动物伙伴：" + animal.name;
    }
    els.miniAnimals.forEach(function (span) {
      span.textContent = animal.emoji;
    });
    if (els.board) {
      const animalSpans = els.board.querySelectorAll(".cell-animal");
      animalSpans.forEach(function (span) {
        span.textContent = animal.emoji;
      });
    }
    updateAllCellAria();
    updateAnimalSelectionInModal();
  }

  // ---------------------------------------------------------------------------
  // 顶部标题 / 爱心 / 进度 / 倒计时 / 道具按钮
  // ---------------------------------------------------------------------------

  function updateLevelHeader() {
    if (!els.levelText) return;
    const cfg = DIFF_META[state.difficulty] || DIFF_META.easy;
    const n = Core.nForLevel(state.difficulty, state.level);
    els.levelText.textContent = "第 " + state.level + " 关";
    els.btnLevels.setAttribute(
      "aria-label",
      "选择关卡，当前第 " + state.level + " 关，" + cfg.label + "难度"
    );
    els.btnDifficulty.textContent = cfg.label;
    els.btnDifficulty.dataset.difficulty = state.difficulty;
    els.btnDifficulty.setAttribute(
      "aria-label",
      "难度：" + cfg.label + "，棋盘 " + n + "×" + n + "，点击切换"
    );
    if (els.patternPill) {
      const pattern = state.puzzle && state.puzzle.meta && state.puzzle.meta.pattern;
      if (pattern === "center" || pattern === "spiral") {
        els.patternPill.hidden = false;
        els.patternPill.dataset.pattern = pattern;
        els.patternPill.textContent = pattern === "spiral" ? "螺旋" : "中心对称";
        els.patternPill.setAttribute(
          "aria-label",
          "本关区域图案：" + (pattern === "spiral" ? "螺旋" : "中心对称")
        );
      } else {
        els.patternPill.hidden = true;
        els.patternPill.dataset.pattern = "";
        els.patternPill.textContent = "";
        els.patternPill.setAttribute("aria-label", "");
      }
    }
    document.title = "第 " + state.level + " 关 · " + cfg.label + " · 猫猫数独";
  }

  function renderHearts() {
    if (!els.hearts) return;
    if (!state.puzzle) {
      els.hearts.innerHTML = "";
      return;
    }
    let markup = "";
    for (let i = 0; i < state.maxHearts; i += 1) {
      const lost = i >= state.hearts;
      markup +=
        '<span class="heart' +
        (lost ? " is-lost" : "") +
        '" data-heart-index="' +
        i +
        '">' +
        icon("heart", "icon--solid") +
        "</span>";
    }
    els.hearts.innerHTML = markup;
    els.hearts.setAttribute(
      "aria-label",
      "剩余 " + state.hearts + " 颗爱心，共 " + state.maxHearts + " 颗"
    );
    if (state.hearts < state.maxHearts) {
      const lostHeart = els.hearts.children[state.hearts];
      if (lostHeart) lostHeart.classList.add("is-breaking");
    }
  }

  function countPlacedAnimals() {
    if (!state.board) return 0;
    let count = 0;
    for (let r = 0; r < state.n; r += 1) {
      for (let c = 0; c < state.n; c += 1) {
        if (state.board[r][c] === 1) count += 1;
      }
    }
    return count;
  }

  function updateProgressUI() {
    if (!els.progressFill) return;
    if (!state.puzzle) {
      els.progressFill.style.width = "0%";
      els.placedCount.textContent = "0";
      els.totalCount.textContent = "--";
      return;
    }
    const placed = countPlacedAnimals();
    const ratio = state.n > 0 ? placed / state.n : 0;
    els.progressFill.style.width = Math.round(ratio * 100) + "%";
    els.placedCount.textContent = String(placed);
    els.totalCount.textContent = String(state.n);
    els.progressTrack.setAttribute("aria-valuemax", String(state.n));
    els.progressTrack.setAttribute("aria-valuenow", String(placed));
    els.progressTrack.setAttribute(
      "aria-valuetext",
      "已放置 " + placed + " / " + state.n + " 只" + state.currentAnimal.name
    );
  }

  function updateTimerUI() {
    if (!els.timer) return;
    if (!state.puzzle) {
      els.timer.textContent = "--";
      els.timerPill.classList.remove("is-low");
      return;
    }
    els.timer.textContent = formatTimer(state.secondsLeft);
    els.timerPill.classList.toggle(
      "is-low",
      state.status === "playing" && Math.ceil(state.secondsLeft) <= 30
    );
  }

  function setBadge(element, value) {
    if (!element) return;
    element.textContent = String(value);
    element.classList.toggle("is-empty", value <= 0);
  }

  function updateTools() {
    if (!els.btnUndo) return;
    const active = state.status === "playing" && !state.loading && !!state.puzzle;
    els.btnUndo.disabled = !(active && state.history.length > 0);
    els.btnFind.disabled = !(active && state.findsLeft > 0);
    els.btnHint.disabled = !(active && state.hintsLeft > 0);
    els.btnColorblind.disabled = !active;
    setBadge(els.badgeFind, state.findsLeft);
    setBadge(els.badgeHint, state.hintsLeft);
    els.btnUndo.title = "撤回上一步（Ctrl+Z）";
    els.btnFind.title = active
      ? "查找一步能推断的打叉格并说明依据（剩余 " + state.findsLeft + " 次）"
      : "查找一步能推断的打叉格并说明依据";
    els.btnHint.title = active
      ? "提示一只正确动物的位置和判断（剩余 " + state.hintsLeft + " 次）"
      : "提示一只正确动物的位置和判断";
  }

  // ---------------------------------------------------------------------------
  // 棋盘绘制与尺寸
  // ---------------------------------------------------------------------------

  function regionColor(region) {
    return Core.REGION_COLORS[region % Core.REGION_COLORS.length];
  }

  function cellStateText(value) {
    if (value === 1) return "一只" + state.currentAnimal.name;
    if (value === 2) return "叉号";
    return "空白";
  }

  function updateCellAria(cell) {
    if (!cell) return;
    const r = Number(cell.dataset.r);
    const c = Number(cell.dataset.c);
    const region = Number(cell.dataset.region) + 1;
    const value = state.board ? state.board[r][c] : 0;
    cell.setAttribute(
      "aria-label",
      "第 " + (r + 1) + " 行，第 " + (c + 1) + " 列，第 " + region + " 区域，" + cellStateText(value)
    );
    cell.setAttribute("aria-rowindex", String(r + 1));
    cell.setAttribute("aria-colindex", String(c + 1));
  }

  function updateAllCellAria() {
    if (!els.board) return;
    const cells = els.board.querySelectorAll(".cell");
    cells.forEach(updateCellAria);
  }

  function updateBoardSizing() {
    if (!els.board || !state.puzzle || !state.n) return;
    const width = els.board.clientWidth;
    if (!width) return;
    const style = window.getComputedStyle(els.board);
    const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const gap = parseFloat(style.columnGap) || 3;
    const inner = width - padding;
    const cellSize = (inner - gap * (state.n - 1)) / state.n;
    const fontSize = clamp(cellSize * 0.64, 11, 38);
    els.board.style.setProperty("--cell-animal-size", fontSize.toFixed(2) + "px");
  }

  function renderBoard() {
    if (!els.board) return;
    const n = state.n;
    const fragment = document.createDocumentFragment();
    state.cells = [];
    els.board.style.setProperty("--n", String(n));
    els.board.setAttribute("aria-rowcount", String(n));
    els.board.setAttribute("aria-colcount", String(n));
    els.board.innerHTML = "";
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        const region = state.regions[r][c];
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "cell enter";
        cell.id = "cell-" + r + "-" + c;
        cell.dataset.r = String(r);
        cell.dataset.c = String(c);
        cell.dataset.region = String(region);
        cell.dataset.state = "empty";
        cell.style.setProperty("--region-color", regionColor(region));
        cell.style.setProperty("--i", String(r * n + c));
        cell.tabIndex = r === 0 && c === 0 ? 0 : -1;
        cell.setAttribute("role", "gridcell");

        const x = document.createElement("span");
        x.className = "cell-x";
        x.setAttribute("aria-hidden", "true");

        const animal = document.createElement("span");
        animal.className = "cell-animal";
        animal.setAttribute("aria-hidden", "true");
        animal.textContent = state.currentAnimal.emoji;

        const number = document.createElement("span");
        number.className = "cell-no";
        number.setAttribute("aria-hidden", "true");
        number.textContent = String(region + 1);

        cell.appendChild(x);
        cell.appendChild(animal);
        cell.appendChild(number);
        updateCellAria(cell);
        fragment.appendChild(cell);
        state.cells.push(cell);
      }
    }
    els.board.appendChild(fragment);
    updateBoardSizing();
    // animationend 是主清理路径；这个定时器只作为低性能/异常环境下的兜底。
    window.setTimeout(function () {
      const entering = els.board.querySelectorAll(".cell.enter");
      entering.forEach(function (cell) {
        cell.classList.remove("enter");
      });
    }, 1300);
  }

  function clearHintTarget() {
    if (!state.hintTarget) return;
    const key = state.hintTarget.r + "-" + state.hintTarget.c;
    const cell = document.getElementById("cell-" + key);
    if (cell) cell.classList.remove("hint-target");
    state.hintTarget = null;
  }

  function clearFindXMarks() {
    if (!state.findXMarks || state.findXMarks.size === 0) return;
    state.findXMarks.forEach(function (cell) {
      const node = getCell(cell.r, cell.c);
      if (node) node.classList.remove("find-x-target");
    });
    state.findXMarks.clear();
  }

  function removeFindXMark(r, c) {
    const key = r + "-" + c;
    const item = state.findXMarks.get(key);
    if (!item) return;
    const node = getCell(item.r, item.c);
    if (node) node.classList.remove("find-x-target");
    state.findXMarks.delete(key);
  }

  function highlightFindXMarks(targets) {
    clearFindXMarks();
    targets.forEach(function (target) {
      const key = target.r + "-" + target.c;
      const node = getCell(target.r, target.c);
      if (!node) return;
      node.classList.add("find-x-target");
      state.findXMarks.set(key, { r: target.r, c: target.c });
    });
  }

  function paintCell(r, c, value) {
    state.board[r][c] = value;
    const cell = getCell(r, c);
    if (!cell) return;
    cell.dataset.state = value === 1 ? "animal" : value === 2 ? "x" : "empty";
    if (value === 1) {
      const animalSpan = cell.querySelector(".cell-animal");
      if (animalSpan) animalSpan.textContent = state.currentAnimal.emoji;
    }
    updateCellAria(cell);
  }

  function renderBoardFromModel() {
    for (let r = 0; r < state.n; r += 1) {
      for (let c = 0; c < state.n; c += 1) {
        const cell = getCell(r, c);
        if (!cell) continue;
        const value = state.board[r][c];
        cell.dataset.state = value === 1 ? "animal" : value === 2 ? "x" : "empty";
        if (value === 1) {
          const animalSpan = cell.querySelector(".cell-animal");
          if (animalSpan) animalSpan.textContent = state.currentAnimal.emoji;
        }
        updateCellAria(cell);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 玩家操作
  // ---------------------------------------------------------------------------

  function pushHistory() {
    state.history.push(Core.cloneMatrix(state.board));
    if (state.history.length > 250) state.history.shift();
  }

  function placedStars() {
    const list = [];
    if (!state.board) return list;
    for (let r = 0; r < state.n; r += 1) {
      for (let c = 0; c < state.n; c += 1) {
        if (state.board[r][c] === 1) list.push({ r: r, c: c });
      }
    }
    return list;
  }

  function afterBoardChange() {
    updateProgressUI();
    updateTools();
  }

  function cellOnCooldown(r, c, now) {
    return !!(
      state.cellCooldown &&
      state.cellCooldown.r === r &&
      state.cellCooldown.c === c &&
      now < state.cellCooldown.until
    );
  }

  function handleCellTap(r, c) {
    if (state.status !== "playing" || state.loading || state.modalOpen) return;
    const now = performance.now();
    if (cellOnCooldown(r, c, now)) return;

    const pending = state.pendingClick;
    const canMergeDouble =
      pending &&
      pending.runId === state.runId &&
      pending.r === r &&
      pending.c === c &&
      now - pending.at <= DOUBLE_CLICK_WINDOW_MS &&
      pending.snapshot &&
      state.history.length > 0 &&
      state.history[state.history.length - 1] === pending.snapshot;

    if (canMergeDouble) {
      const originalState = pending.originalState;
      cancelPendingClick();
      clearHintTarget();
      clearFindXMarks();

      // 双击动物：第一次单击已经清除了动物，这就是双击的最终结果。
      if (originalState === 1) return;

      // 双击空格但位置错误：保留第一次单击生成的 ×，只扣爱心。
      if (originalState === 0 && !state.solutionSet.has(Core.cellKey(r, c))) {
        loseHeartForMistake(r, c);
        return;
      }

      // 其余双击：先撤掉第一次双击的中间状态，再按一次完整的“放动物”执行。
      state.history.pop();
      state.board = pending.snapshot;
      renderBoardFromModel();
      attemptAnimalPlacement(r, c);
      return;
    }

    // 上一格的一次单击已经生效；结束双击判定后，把本次当新的单击处理。
    if (pending) cancelPendingClick();

    clearHintTarget();
    const current = state.board[r][c];
    let action = null;
    if (current === 0) action = "mark";
    else if (current === 2) action = "unmark";
    else if (current === 1) action = "remove-animal";
    if (!action) return;

    const clickedFindX = state.findXMarks.has(r + "-" + c);
    // 玩家把查找高亮的格子逐个标成 × 时保留其余高亮；
    // 其他棋盘操作会结束这组查找结果。
    if (!(action === "mark" && clickedFindX)) {
      clearFindXMarks();
    }

    pushHistory();
    if (action === "mark") {
      paintCell(r, c, 2);
      removeFindXMark(r, c);
      playSound("mark");
    } else {
      paintCell(r, c, 0);
      playSound("remove");
    }
    afterBoardChange();

    const pendingClick = {
      r: r,
      c: c,
      at: now,
      originalState: current,
      snapshot: state.history[state.history.length - 1],
      runId: state.runId,
      timer: 0,
    };
    pendingClick.timer = window.setTimeout(function () {
      if (state.pendingClick === pendingClick) {
        state.pendingClick = null;
      }
    }, DOUBLE_CLICK_WINDOW_MS);
    state.pendingClick = pendingClick;
  }

  function handleCellContext(r, c) {
    if (state.status !== "playing" || state.loading || state.modalOpen) return;
    const now = performance.now();
    if (cellOnCooldown(r, c, now)) return;
    cancelPendingClick();
    clearHintTarget();
    clearFindXMarks();
    const current = state.board[r][c];
    if (current === 1) {
      pushHistory();
      paintCell(r, c, 0);
      playSound("remove");
      afterBoardChange();
      return;
    }
    if (current === 0) {
      pushHistory();
      if (state.solutionSet.has(Core.cellKey(r, c))) {
        paintCell(r, c, 1);
        markDirectExclusions(r, c);
        playSound("place");
        afterBoardChange();
        checkForWin();
        return;
      }
      paintCell(r, c, 2);
      loseHeartForMistake(r, c, true);
      return;
    }
    attemptAnimalPlacement(r, c, false);
  }

  // ---------------------------------------------------------------------------
  // 按住滑动连续标 ×
  // ---------------------------------------------------------------------------

  function boardIsInteractive() {
    return state.status === "playing" && !state.loading && !state.modalOpen;
  }

  function cellAtClientPoint(clientX, clientY) {
    const element = document.elementFromPoint(clientX, clientY);
    if (!element || typeof element.closest !== "function") return null;
    const cell = element.closest(".cell");
    if (!cell || !els.board.contains(cell)) return null;
    return cell;
  }

  function addDragX(cell, drag) {
    const r = Number(cell.dataset.r);
    const c = Number(cell.dataset.c);
    if (!state.board || state.board[r][c] !== 0) return;
    if (!drag.snapshotPushed) {
      pushHistory();
      drag.snapshotPushed = true;
    }
    paintCell(r, c, 2);
    drag.changed = true;
    drag.paintedCount += 1;
    if (!drag.soundPlayed) {
      drag.soundPlayed = true;
      playSound("mark");
    }
  }

  function paintDragPath(drag, x0, y0, x1, y1) {
    const distance = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.min(80, Math.ceil(distance / 4)));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const cell = cellAtClientPoint(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      if (cell) addDragX(cell, drag);
    }
  }

  function clearBoardDrag(drag) {
    if (!drag) return;
    els.board.classList.remove("is-x-painting");
    if (state.dragState === drag) state.dragState = null;
  }

  function cancelBoardDrag() {
    cancelPendingClick();
    const drag = state.dragState;
    if (!drag) return;
    clearBoardDrag(drag);
  }

  function handleBoardPointerDown(event) {
    state.lastPointerType = event.pointerType || "mouse";
    if (!pointerEventsSupported) return;
    if (event.isPrimary === false) return;
    if (!boardIsInteractive()) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // Mac 的 Ctrl + 点击代表右键菜单，不进入滑动模式。
    if (event.ctrlKey) return;
    if (state.dragState) return;
    const cell =
      event.target && typeof event.target.closest === "function"
        ? event.target.closest(".cell")
        : null;
    if (!cell || !els.board.contains(cell)) return;

    const drag = {
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      startCell: cell,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      dragging: false,
      changed: false,
      snapshotPushed: false,
      soundPlayed: false,
      paintedCount: 0,
      disabledByContextMenu: false,
      startedAt: performance.now(),
      threshold: event.pointerType === "mouse" ? 4 : event.pointerType === "pen" ? 8 : 12,
    };
    state.dragState = drag;
  }

  function handleBoardPointerMove(event) {
    const drag = state.dragState;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!boardIsInteractive()) {
      cancelBoardDrag();
      return;
    }
    if (!drag.dragging) {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (dx * dx + dy * dy < drag.threshold * drag.threshold) return;
      drag.dragging = true;
      cancelPendingClick();
      clearHintTarget();
      clearFindXMarks();
      els.board.classList.add("is-x-painting");
    }
    paintDragPath(drag, drag.lastX, drag.lastY, event.clientX, event.clientY);
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (event.cancelable) event.preventDefault();
  }

  function handleBoardPointerEnd(event, cancelled) {
    const drag = state.dragState;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.pointerType) state.lastPointerType = event.pointerType;

    // 指针交互产生的原生 click 不应再次触发格子的点击循环。
    state.lastPointerEndAt = performance.now();
    state.pointerClickIgnoreUntil = state.lastPointerEndAt + POINTER_CLICK_IGNORE_MS;

    if (drag.dragging) {
      if (!cancelled && typeof event.clientX === "number") {
        paintDragPath(drag, drag.lastX, drag.lastY, event.clientX, event.clientY);
      }
      const changed = drag.changed;
      const paintedCount = drag.paintedCount;
      clearBoardDrag(drag);
      if (changed) {
        afterBoardChange();
        announce("已连续标记 " + paintedCount + " 个叉号");
      }
      if (event.cancelable) event.preventDefault();
      return;
    }

    const startCell = drag.startCell;
    const wasLongPress =
      performance.now() - drag.startedAt > 650 || drag.disabledByContextMenu;
    clearBoardDrag(drag);
    if (
      !cancelled &&
      !wasLongPress &&
      boardIsInteractive() &&
      startCell
    ) {
      handleCellTap(Number(startCell.dataset.r), Number(startCell.dataset.c));
    }
  }

  function chooseWrongMessage(r, c) {
    const stars = placedStars();
    const conflict = Core.conflictsWith(state.regions, stars, r, c);
    const name = state.currentAnimal.name;
    if (conflict === "row") return "这一行已经有" + name + "了，换个位置吧";
    if (conflict === "col") return "这一列已经有" + name + "了，换个位置吧";
    if (conflict === "region") return "这个颜色区域已经有" + name + "了";
    if (conflict === "touch") return "两只" + name + "不能挨在一起";
    return "这里还不是" + name + "该在的位置";
  }

  function loseHeartForMistake(r, c) {
    state.mistakes += 1;
    state.hearts = Math.max(0, state.hearts - 1);
    renderHearts();
    const cell = getCell(r, c);
    const message = chooseWrongMessage(r, c);
    if (cell) {
      cell.classList.remove("is-shaking");
      // 强制重启动画。
      void cell.offsetWidth;
      cell.classList.add("is-shaking");
      window.setTimeout(function () {
        cell.classList.remove("is-shaking");
      }, 420);
    }
    state.cellCooldown = { r: r, c: c, until: performance.now() + 700 };
    afterBoardChange();
    showToast(message + "（爱心 -1）");
    playSound("wrong");
    announce("放错位置，剩余 " + state.hearts + " 颗爱心");
    if (state.hearts <= 0) {
      failGame("hearts");
    }
  }

  function attemptAnimalPlacement(r, c) {
    if (state.status !== "playing") return;
    if (!state.solutionSet.has(Core.cellKey(r, c))) {
      loseHeartForMistake(r, c);
      return;
    }
    pushHistory();
    paintCell(r, c, 1);
    markDirectExclusions(r, c);
    playSound("place");
    afterBoardChange();
    checkForWin();
  }

  function checkForWin() {
    if (state.status !== "playing") return;
    if (countPlacedAnimals() !== state.n) return;
    const stars = placedStars();
    if (!Core.isValidSolution(state.regions, stars, state.n)) return;
    finishWin();
  }

  function computeStars() {
    let stars = 3;
    if (state.mistakes > 0) stars -= 1;
    if (state.hintsUsed + state.findsUsed > 0) stars -= 1;
    return Math.max(1, stars);
  }

  function finishWin() {
    if (state.status !== "playing") return;
    cancelBoardDrag();
    state.status = "won";
    state.outcomePending = true;
    clearHintTarget();
    els.board.classList.add("is-locked");
    if (state.hearts < 0) state.hearts = 0;

    // 通关时把所有非动物格补成 ×，让棋盘像完成态一样干净。
    for (let r = 0; r < state.n; r += 1) {
      for (let c = 0; c < state.n; c += 1) {
        if (state.board[r][c] === 0) paintCell(r, c, 2);
      }
    }
    afterBoardChange();
    updateTimerUI();

    const usedSeconds = Math.max(0, Math.round(state.totalSeconds - state.secondsLeft));
    const stars = computeStars();
    const recordKey = String(state.level);
    const existing = state.progress[state.difficulty][recordKey];
    const nextRecord = {
      stars: existing ? Math.max(existing.stars, stars) : stars,
      bestTime: existing && existing.bestTime > 0
        ? Math.min(existing.bestTime, usedSeconds)
        : usedSeconds,
    };
    state.progress[state.difficulty][recordKey] = nextRecord;
    saveStore();

    playSound("win");
    announce("通关成功，获得 " + stars + " 颗星");
    updateTools();

    const runId = state.runId;
    rememberTimer(
      window.setTimeout(function () {
        if (state.runId === runId && state.status === "won") {
          showResultModal(stars, usedSeconds);
        }
      }, 430)
    );
  }

  function failGame(reason) {
    if (state.status !== "playing") return;
    cancelBoardDrag();
    state.status = "lost";
    state.outcomePending = true;
    state.lastFailReason = reason;
    clearHintTarget();
    els.board.classList.add("is-locked");
    if (reason === "time") {
      state.secondsLeft = 0;
      updateTimerUI();
    }
    updateTools();
    playSound("fail");
    announce(reason === "time" ? "时间到，挑战失败" : "爱心用尽，挑战失败");
    const runId = state.runId;
    rememberTimer(
      window.setTimeout(function () {
        if (state.runId === runId && state.status === "lost") {
          showFailModal(reason);
        }
      }, 480)
    );
  }

  function undoMove() {
    if (state.status !== "playing" || state.loading || state.modalOpen) return;
    cancelPendingClick();
    if (state.history.length === 0) return;
    const previous = state.history.pop();
    state.board = previous;
    clearHintTarget();
    clearFindXMarks();
    state.cellCooldown = null;
    renderBoardFromModel();
    playSound("remove");
    afterBoardChange();
  }

  // ---------------------------------------------------------------------------
  // 道具
  // ---------------------------------------------------------------------------

  function findUnitCells(kind, index) {
    const n = state.n;
    const cells = [];
    if (kind === "row") {
      for (let c = 0; c < n; c += 1) cells.push([index, c]);
      return cells;
    }
    if (kind === "col") {
      for (let r = 0; r < n; r += 1) cells.push([r, index]);
      return cells;
    }
    return Core.regionCells(state.regions, n)[index] || [];
  }

  function findUnitLabel(kind, index) {
    if (kind === "row") return "第 " + (index + 1) + " 行";
    if (kind === "col") return "第 " + (index + 1) + " 列";
    return "这个颜色区域";
  }

  // 只有当某个排除分组能直接从当前盘面看出来时，才用具体规则解释。
  function findGroupDirectCells(group) {
    if (!group) return null;
    const n = state.n;
    function openCell(r, c) {
      return state.board[r][c] === 0 && !state.solutionSet.has(Core.cellKey(r, c));
    }
    if (group.type === "unit-has-animal") {
      const cells = findUnitCells(group.unitKind, group.unitIndex);
      const hasAnimal = cells.some(function (cell) {
        return state.board[cell[0]][cell[1]] === 1;
      });
      if (!hasAnimal) return null;
      const out = [];
      cells.forEach(function (cell) {
        if (openCell(cell[0], cell[1])) out.push({ r: cell[0], c: cell[1] });
      });
      return out.length > 0 ? out : null;
    }
    if (group.type === "neighbor") {
      if (state.board[group.animalR][group.animalC] !== 1) return null;
      const out = [];
      Core.neighbors8(group.animalR, group.animalC, n).forEach(function (cell) {
        if (openCell(cell[0], cell[1])) out.push({ r: cell[0], c: cell[1] });
      });
      return out.length > 0 ? out : null;
    }
    if (group.type === "subset") {
      const unitsA = findUnitCells(group.aKind, group.aIndex);
      const unitsB = findUnitCells(group.bKind, group.bIndex);
      let aHasAnimal = false;
      const aCandidates = [];
      const aKeys = new Set();
      unitsA.forEach(function (cell) {
        if (state.board[cell[0]][cell[1]] === 1) aHasAnimal = true;
        else if (state.board[cell[0]][cell[1]] === 0) {
          const key = cell[0] + "," + cell[1];
          aCandidates.push(cell);
          aKeys.add(key);
        }
      });
      if (aHasAnimal || aCandidates.length === 0) return null;
      const bKeys = new Set(
        unitsB.map(function (cell) {
          return cell[0] + "," + cell[1];
        })
      );
      const allInside = aCandidates.every(function (cell) {
        return bKeys.has(cell[0] + "," + cell[1]);
      });
      if (!allInside) return null;
      const out = [];
      unitsB.forEach(function (cell) {
        if (openCell(cell[0], cell[1]) && !aKeys.has(cell[0] + "," + cell[1])) {
          out.push({ r: cell[0], c: cell[1] });
        }
      });
      return out.length > 0 ? out : null;
    }
    return null;
  }

  function findPlacementForCell(r, c, logic) {
    const placements =
      logic && Array.isArray(logic.placements) ? logic.placements : [];
    for (let i = 0; i < placements.length; i += 1) {
      if (placements[i].r === r && placements[i].c === c) return placements[i];
    }
    return null;
  }

  function findUnitAnimalInLogic(unitKind, unitIndex, logic) {
    const cells = findUnitCells(unitKind, unitIndex);
    for (let i = 0; i < cells.length; i += 1) {
      const r = cells[i][0];
      const c = cells[i][1];
      if (logic && logic.board && logic.board[r][c] === 1) return { r: r, c: c };
    }
    return null;
  }

  function findPlacementUnitLabel(animal, placement) {
    if (placement.unitKind === "row") return "第 " + (animal.r + 1) + " 行";
    if (placement.unitKind === "col") return "第 " + (animal.c + 1) + " 列";
    return "这个颜色区域";
  }

  function findGroupReason(group, direct, logic) {
    if (!direct) {
      if (group.type === "unit-has-animal") {
        const label = findUnitLabel(group.unitKind, group.unitIndex);
        const animal = findUnitAnimalInLogic(
          group.unitKind,
          group.unitIndex,
          logic
        );
        const placement = animal
          ? findPlacementForCell(animal.r, animal.c, logic)
          : null;
        if (animal && placement) {
          const placementLabel = findPlacementUnitLabel(animal, placement);
          if (placement.unitKind === group.unitKind) {
            return (
              "继续按基础排除后，" +
              placementLabel +
              "只剩一个能放动物的位置，所以" +
              label +
              "的其他格子可以打叉。"
            );
          }
          return (
            "继续按基础排除后，" +
            placementLabel +
            "只剩一个能放动物的位置，这只动物位于" +
            label +
            "，所以" +
            label +
            "的其他格子可以打叉。"
          );
        }
        return (
          "继续按基础排除后，" +
          label +
          "已经有动物，所以" +
          label +
          "的其他格子可以打叉。"
        );
      }
      if (group.type === "neighbor") {
        const animal = { r: group.animalR, c: group.animalC };
        const placement = findPlacementForCell(animal.r, animal.c, logic);
        if (placement) {
          return (
            "继续按基础排除后，" +
            findPlacementUnitLabel(animal, placement) +
            "只剩一个能放动物的位置，动物确定后，它周围八格可以打叉。"
          );
        }
        return "继续按基础排除后，这只动物周围八格可以打叉。";
      }
      if (group.type === "subset") {
        const labelA = findUnitLabel(group.aKind, group.aIndex);
        const labelB = findUnitLabel(group.bKind, group.bIndex);
        return (
          "继续按基础排除后，" +
          labelA +
          "的候选都落在" +
          labelB +
          "，所以" +
          labelB +
          "的其他格子可以打叉。"
        );
      }
      return "继续按基础排除后，这些格子可以打叉。";
    }
    if (group.type === "unit-has-animal") {
      const label = findUnitLabel(group.unitKind, group.unitIndex);
      return label + "已经有动物，所以" + label + "的其他格子可以打叉。";
    }
    if (group.type === "subset") {
      const labelA = findUnitLabel(group.aKind, group.aIndex);
      const labelB = findUnitLabel(group.bKind, group.bIndex);
      return (
        labelA +
        "的候选都在" +
        labelB +
        "，所以" +
        labelB +
        "的其他格子可以打叉。"
      );
    }
    if (group.type === "neighbor") {
      return (
        "第 " +
        (group.animalR + 1) +
        " 行第 " +
        (group.animalC + 1) +
        " 列的动物周围八格不能放动物，所以这些格子可以打叉。"
      );
    }
    return "按当前盘面的基础排除，这些格子可以打叉。";
  }

  function useFind() {
    if (state.status !== "playing" || state.loading || state.modalOpen) return;
    cancelPendingClick();
    if (state.findsLeft <= 0) {
      showToast("查找次数用完了，试试提示吧");
      return;
    }
    clearHintTarget();
    clearFindXMarks();
    const logic = Core.propagateLogic(state.regions, state.n, state.board);
    if (logic.contradiction) {
      showToast("现在的标记有矛盾，先撤回几步看看吧");
      return;
    }
    // 只取一组排除，并优先选择当前盘面能直接说明理由的那一组。
    const groups = Array.isArray(logic.eliminationGroups)
      ? logic.eliminationGroups
      : [];
    let fallback = null;
    let chosen = null;
    for (let i = 0; i < groups.length; i += 1) {
      const group = groups[i];
      if (!group || !Array.isArray(group.cells)) continue;
      const cells = group.cells.filter(function (cell) {
        return (
          state.board[cell.r][cell.c] === 0 &&
          !state.solutionSet.has(Core.cellKey(cell.r, cell.c))
        );
      });
      if (cells.length === 0) continue;
      if (!fallback) fallback = { group: group, cells: cells, direct: false };
      const directCells = findGroupDirectCells(group);
      if (directCells && directCells.length > 0) {
        chosen = { group: group, cells: directCells, direct: true };
        break;
      }
    }
    if (!chosen) chosen = fallback;
    if (!chosen) {
      showToast("暂时没有下一步能推断的打叉格，可以试试提示");
      return;
    }
    const targets = chosen.cells;
    const reason = findGroupReason(chosen.group, chosen.direct, logic);
    highlightFindXMarks(targets);
    state.findsLeft -= 1;
    state.findsUsed += 1;
    afterBoardChange();
    showToast(
      "查找：已高亮 " + targets.length + " 个可以打叉的格子。" + reason,
      6000
    );
    playSound("tool");
    announce("查找：" + reason);
  }

  function hintSingleReasons(r, c, board) {
    if (board[r][c] !== 0) return [];
    const n = state.n;
    const groups = Core.regionCells(state.regions, n);
    const reasons = [];
    function check(kind, cells) {
      let open = 0;
      let animals = 0;
      for (let i = 0; i < cells.length; i += 1) {
        const value = board[cells[i][0]][cells[i][1]];
        if (value === 1) animals += 1;
        else if (value === 0) open += 1;
      }
      if (animals === 0 && open === 1) reasons.push({ kind: kind });
    }
    const rowCells = [];
    const colCells = [];
    for (let i = 0; i < n; i += 1) {
      rowCells.push([r, i]);
      colCells.push([i, c]);
    }
    check("row", rowCells);
    check("col", colCells);
    check("region", groups[state.regions[r][c]]);
    return reasons;
  }

  function chooseHintTarget(available, logic) {
    const availableKeys = new Set(
      available.map(function (item) {
        return Core.cellKey(item.r, item.c);
      })
    );
    const contradiction = !!(logic && logic.contradiction);
    if (!contradiction) {
      const immediate = [];
      available.forEach(function (item) {
        if (state.board[item.r][item.c] !== 0) return;
        const reasons = hintSingleReasons(item.r, item.c, state.board);
        if (reasons.length > 0) {
          immediate.push({
            r: item.r,
            c: item.c,
            reasonType: "single",
            reasons: reasons,
          });
        }
      });
      if (immediate.length > 0) {
        immediate.sort(function (a, b) {
          return (
            b.reasons.length - a.reasons.length ||
            a.r - b.r ||
            a.c - b.c
          );
        });
        return immediate[0];
      }
      if (logic && Array.isArray(logic.placements)) {
        for (let i = 0; i < logic.placements.length; i += 1) {
          const placement = logic.placements[i];
          const key = Core.cellKey(placement.r, placement.c);
          if (!availableKeys.has(key)) continue;
          if (!state.solutionSet.has(key)) continue;
          return {
            r: placement.r,
            c: placement.c,
            reasonType: "logic",
            reasons: [{ kind: placement.unitKind }],
          };
        }
      }
    }
    return {
      r: available[0].r,
      c: available[0].c,
      reasonType: "solution",
      contradiction: contradiction,
    };
  }

  function hintUnitName(r, c, kind) {
    if (kind === "row") return "第 " + (r + 1) + " 行";
    if (kind === "col") return "第 " + (c + 1) + " 列";
    return "这个颜色区域";
  }

  function hintReasonText(choice) {
    if (choice.contradiction) {
      return "当前标记有矛盾，这一格按本关唯一解给出；建议先撤回几步检查 ×。";
    }
    if (choice.reasonType === "single") {
      return (
        hintUnitName(choice.r, choice.c, choice.reasons[0].kind) +
        "只剩这一格能放动物。"
      );
    }
    if (choice.reasonType === "logic") {
      return (
        "按当前盘面做基础排除后，" +
        hintUnitName(choice.r, choice.c, choice.reasons[0].kind) +
        "只剩这一格能放动物。"
      );
    }
    return "如果该格不是正确位置的话，此关没有正确解。";
  }

  // 提示只高亮正确位置并说明判断，不直接落子。
  function useHint() {
    if (state.status !== "playing" || state.loading || state.modalOpen) return;
    cancelPendingClick();
    if (state.hintsLeft <= 0) {
      showToast("提示次数用完了，可以试试查找");
      return;
    }
    const available = [];
    for (let r = 0; r < state.n; r += 1) {
      const c = state.solution[r];
      if (state.board[r][c] !== 1) available.push({ r: r, c: c });
    }
    if (available.length === 0) return;
    const logic = Core.propagateLogic(state.regions, state.n, state.board);
    const choice = chooseHintTarget(available, logic);
    const target = { r: choice.r, c: choice.c };
    const reason = hintReasonText(choice);
    clearHintTarget();
    clearFindXMarks();
    state.hintTarget = target;
    const cell = getCell(target.r, target.c);
    if (cell) cell.classList.add("hint-target");
    state.hintsLeft -= 1;
    state.hintsUsed += 1;
    afterBoardChange();
    showToast(
      "提示：第 " +
        (target.r + 1) +
        " 行第 " +
        (target.c + 1) +
        " 列是" +
        state.currentAnimal.name +
        "。" +
        reason,
      5200
    );
    playSound("hint");
    announce(
      "提示：第 " +
        (target.r + 1) +
        " 行第 " +
        (target.c + 1) +
        " 列是" +
        state.currentAnimal.name +
        "。" +
        reason
    );
  }

  function markDirectExclusions(r, c) {
    const cells = new Set();
    // 同一行、同一列的其他格子。
    for (let i = 0; i < state.n; i += 1) {
      cells.add(r * state.n + i);
      cells.add(i * state.n + c);
    }
    // 同一颜色区域的其他格子。
    const groups = Core.regionCells(state.regions, state.n);
    groups[state.regions[r][c]].forEach(function (cell) {
      cells.add(cell[0] * state.n + cell[1]);
    });
    // 周围八格（含斜角）。
    const neighbors = Core.neighbors8(r, c, state.n);
    neighbors.forEach(function (cell) {
      cells.add(cell[0] * state.n + cell[1]);
    });
    cells.forEach(function (index) {
      const rr = Math.floor(index / state.n);
      const cc = index % state.n;
      if (state.board[rr][cc] === 0 && !state.solutionSet.has(Core.cellKey(rr, cc))) {
        paintCell(rr, cc, 2);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 弹窗框架
  // ---------------------------------------------------------------------------

  function showModal(options) {
    const opts = options || {};
    cancelBoardDrag();
    const wasOpen = !els.modalRoot.hidden;
    if (!wasOpen) {
      state.lastFocusedElement = document.activeElement;
      state.modalOpen = true;
      document.body.classList.add("modal-open");
      hideToast();
      state.lastTick = performance.now();
    }
    els.app.setAttribute("inert", "");
    els.modalRoot.hidden = false;
    els.modalContent.innerHTML = opts.html || "";
    els.modalContent.onclick = null;
    els.modalContent.onchange = null;
    const dismissible = opts.dismissible !== false;
    els.modalClose.hidden = !dismissible;
    state.currentModal = {
      dismissible: dismissible,
      onClose: typeof opts.onClose === "function" ? opts.onClose : null,
    };
    els.modalPanel.scrollTop = 0;
    if (!wasOpen) {
      els.modalPanel.focus({ preventScroll: true });
    }
    if (typeof opts.onMount === "function") opts.onMount(els.modalContent);
    if (opts.focusSelector) {
      const target = els.modalContent.querySelector(opts.focusSelector);
      if (target) target.focus({ preventScroll: false });
    }
    syncAppInert();
  }

  function closeModal(options) {
    const opts = options || {};
    if (els.modalRoot.hidden) return;
    const closingModal = state.currentModal;
    const lastFocused = state.lastFocusedElement;
    els.modalRoot.hidden = true;
    els.modalContent.innerHTML = "";
    els.modalContent.onclick = null;
    els.modalContent.onchange = null;
    state.modalOpen = false;
    state.currentModal = null;
    state.lastFocusedElement = null;
    document.body.classList.remove("modal-open");
    syncAppInert();
    if (state.status === "playing" && !state.loading) {
      state.lastTick = performance.now();
    }
    if (opts.restoreFocus !== false && lastFocused && document.contains(lastFocused)) {
      try {
        lastFocused.focus({ preventScroll: true });
      } catch (error) {
        // 被焦点元素可能已失效。
      }
    }
    updateTools();
    updateBoardSizing();
    if (
      !opts.skipOnClose &&
      closingModal &&
      typeof closingModal.onClose === "function"
    ) {
      closingModal.onClose();
    }
  }

  function focusModalTarget(selector) {
    const target = els.modalContent.querySelector(selector);
    if (target) target.focus({ preventScroll: false });
  }

  function trapModalFocus(event) {
    if (els.modalRoot.hidden) return;
    if (event.key === "Escape") {
      if (state.currentModal && state.currentModal.dismissible) {
        event.preventDefault();
        closeModal();
      }
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(
      els.modalPanel.querySelectorAll(
        'button:not([disabled]):not([hidden]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter(function (element) {
      return element.offsetParent !== null;
    });
    if (focusables.length === 0) {
      event.preventDefault();
      els.modalPanel.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!els.modalPanel.contains(active)) {
      event.preventDefault();
      first.focus();
      return;
    }
    if (event.shiftKey) {
      if (active === first || active === els.modalPanel) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // 偏好设置弹窗
  // ---------------------------------------------------------------------------

  function openPreferences(source) {
    if (!canOpenMenu()) return;
    const isAnimalSource = source === "animals";
    const title = isAnimalSource ? "换一位动物伙伴" : "设置";
    const kicker = isAnimalSource ? "ANIMAL FRIEND" : "PREFERENCES";
    const lead = isAnimalSource
      ? "每一位动物朋友都只是棋盘上的外观，玩法完全相同。"
      : "把游戏调整成你喜欢的样子。所有设置和通关进度只会保存在这台设备上。";

    const animalButtons = ANIMALS.map(function (animal) {
      const selected = state.currentAnimal && state.currentAnimal.id === animal.id;
      return (
        '<button class="animal-option' +
        (selected ? " is-selected" : "") +
        '" type="button" data-animal-id="' +
        animal.id +
        '" aria-pressed="' +
        (selected ? "true" : "false") +
        '" title="' +
        animal.name +
        '">' +
        '<span class="animal-option__emoji" aria-hidden="true">' +
        animal.emoji +
        "</span>" +
        '<span class="animal-option__name">' +
        animal.name +
        "</span>" +
        "</button>"
      );
    }).join("");

    const prefRows =
      preferenceRow(
        "pref-random",
        "每关随机动物",
        "开启后，每次进入新关卡都会换一位动物朋友",
        state.settings.randomAnimal
      ) +
      preferenceRow(
        "pref-sound",
        "音效",
        "标记、放置、提示和通关时播放轻量音效",
        state.settings.sound
      ) +
      preferenceRow(
        "pref-theme",
        "夜间模式",
        "换成更柔和的深色棋盘环境",
        state.settings.theme === "dark"
      ) +
      preferenceRow(
        "pref-colorblind",
        "色盲模式",
        "在每个格子里显示颜色区域编号，不只靠颜色分辨",
        state.settings.colorblind
      );

    const dataSection = isAnimalSource
      ? ""
      : '<section class="modal-section settings-data">' +
        '<div class="modal-section-title">数据</div>' +
        '<div class="data-reset">' +
        '<div class="data-reset__text">' +
        '<div class="data-reset__title">清除本机游戏数据</div>' +
        '<div class="data-reset__desc">删除通关进度、当前关卡、设置和引导记录，且无法恢复。清除后会回到简单第 1 关。</div>' +
        "</div>" +
        '<button class="btn btn--danger" type="button" data-action="clear-data">清除数据</button>' +
        "</div>" +
        "</section>";

    const html =
      '<header class="modal-header">' +
      '<div class="modal-kicker">' +
      kicker +
      "</div>" +
      '<h2 class="modal-title" id="modal-title">' +
      title +
      "</h2>" +
      '<p class="modal-lead">' +
      lead +
      "</p>" +
      "</header>" +
      '<section class="modal-section">' +
      '<div class="modal-section-title">动物伙伴</div>' +
      '<div class="animal-grid" role="group" aria-label="选择动物伙伴">' +
      animalButtons +
      "</div>" +
      '<p class="animal-options__note">点击即可替换棋盘上的棋子；当前是 ' +
      state.currentAnimal.emoji +
      " " +
      state.currentAnimal.name +
      "。</p>" +
      "</section>" +
      '<section class="modal-section">' +
      '<div class="pref-list">' +
      prefRows +
      "</div>" +
      "</section>" +
      dataSection;

    showModal({
      html: html,
      dismissible: true,
      onMount: mountPreferences,
    });
  }

  function preferenceRow(id, title, description, checked) {
    return (
      '<label class="pref-row">' +
      '<span class="pref-row__text">' +
      '<span class="pref-row__title">' +
      title +
      "</span>" +
      '<span class="pref-row__desc">' +
      description +
      "</span>" +
      "</span>" +
      '<input type="checkbox" id="' +
      id +
      '"' +
      (checked ? " checked" : "") +
      ">" +
      '<span class="switch" aria-hidden="true"></span>' +
      "</label>"
    );
  }

  function mountPreferences(content) {
    content.onclick = function (event) {
      const clearButton = event.target.closest('[data-action="clear-data"]');
      if (clearButton) {
        openClearDataConfirm();
        return;
      }
      const option = event.target.closest(".animal-option");
      if (!option) return;
      const id = option.dataset.animalId;
      if (!ANIMAL_MAP.has(id)) return;
      state.settings.animal = id;
      state.settings.randomAnimal = false;
      state.currentAnimal = getAnimalFor(state.difficulty, state.level);
      saveStore();
      applyAnimalVisuals();
      updateAnimalSelectionInModal();
      playSound("tool");
    };

    content.onchange = function (event) {
      const input = event.target;
      if (!input || !input.id) return;
      if (input.id === "pref-random") {
        state.settings.randomAnimal = input.checked;
        state.currentAnimal = getAnimalFor(state.difficulty, state.level);
        saveStore();
        applyAnimalVisuals();
        updateAnimalSelectionInModal();
        playSound("tool");
      } else if (input.id === "pref-sound") {
        state.settings.sound = input.checked;
        saveStore();
        if (input.checked) playSound("tool");
      } else if (input.id === "pref-theme") {
        setTheme(input.checked ? "dark" : "light");
        updateThemeIcon();
        playSound("tool");
      } else if (input.id === "pref-colorblind") {
        setColorblind(input.checked, { silent: true });
        playSound("tool");
      }
    };
  }

  function openClearDataConfirm() {
    const html =
      '<header class="modal-header">' +
      '<div class="modal-kicker">RESET DATA</div>' +
      '<h2 class="modal-title" id="modal-title">清除本机游戏数据？</h2>' +
      '<p class="modal-lead">清除后无法恢复，并且会回到简单第 1 关，重新显示新手引导。</p>' +
      "</header>" +
      '<section class="modal-section">' +
      '<div class="modal-note">将清除：通关记录与最佳星级、当前关卡与难度、动物与偏好设置、新手引导与策略提示的观看记录。</div>' +
      "</section>" +
      '<div class="modal-actions">' +
      '<button class="btn btn--secondary" type="button" data-action="cancel-clear-data">取消</button>' +
      '<button class="btn btn--danger" type="button" data-action="confirm-clear-data">确认清除</button>' +
      "</div>";
    showModal({
      html: html,
      dismissible: true,
      onClose: function () {
        openPreferences("settings");
      },
      focusSelector: '[data-action="cancel-clear-data"]',
      onMount: function (content) {
        content.onclick = function (event) {
          if (event.target.closest('[data-action="confirm-clear-data"]')) {
            clearAllGameData();
            return;
          }
          if (event.target.closest('[data-action="cancel-clear-data"]')) {
            closeModal();
          }
        };
      },
    });
  }

  function clearAllGameData() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      // 存储被浏览器禁用时，重新加载后读不到旧存档，等价于回到默认状态。
    }
    const baseUrl = window.location.href.split(/[?#]/)[0];
    if (baseUrl !== window.location.href) {
      // 清掉 URL 里的难度/关卡参数，确保回到新的默认入口。
      window.location.href = baseUrl;
    } else {
      window.location.reload();
    }
  }

  // ---------------------------------------------------------------------------
  // 玩法说明
  // ---------------------------------------------------------------------------

  function openHelp() {
    if (!canOpenMenu()) return;
    const animal = state.currentAnimal.emoji;
    const hasTutorial = !!(state.puzzle && state.puzzle.tutorial);
    const html =
      '<header class="modal-header">' +
      '<div class="modal-kicker">HOW TO PLAY</div>' +
      '<h2 class="modal-title" id="modal-title">把动物朋友们安顿好</h2>' +
      '<p class="modal-lead">每一行、每一列、每一个颜色区域，正好住进一只动物。它们彼此不能接触，包括斜着也不行。</p>' +
      "</header>" +
      '<section class="modal-section">' +
      '<div class="help-rule">' +
      '<span class="help-rule__num">1</span>' +
      '<p class="help-rule__text"><strong>一种颜色，一只动物。</strong>颜色相同的一片格子是同一个区域，区域里的动物只能有一只。</p>' +
      "</div>" +
      '<div class="help-rule">' +
      '<span class="help-rule__num">2</span>' +
      '<p class="help-rule__text"><strong>每行每列，各一只。</strong>把棋盘上全部 <em>N</em> 只动物放完，行、列、区域都刚好各一只。</p>' +
      "</div>" +
      '<div class="help-rule">' +
      '<span class="help-rule__num">3</span>' +
      '<p class="help-rule__text"><strong>动物之间不能相邻。</strong>上下左右和斜角都算相邻。放下正确的 ' +
      animal +
      " 后，同行、同列、同色区域和周围八格都会自动标 ×。</p>" +
      "</div>" +
      "</section>" +
      '<section class="modal-section">' +
      '<div class="modal-section-title">怎么操作</div>' +
      '<div class="help-tools">' +
      helpTool("search", "查找", "消耗 1 次，只高亮下一步或某一步推理能得出的打叉格，并说明这组格可以打叉的依据；需要先确定动物时，会说明是哪一行、列或颜色区域只剩一个位置。不会一次显示全部，不直接放动物，也不自动打叉。") +
      helpTool("bulb", "提示", "消耗 1 次，高亮一只正确动物的位置并说明判断，不自动落子；双击高亮格可以自行放置。") +
      helpTool("undo", "撤回", "撤销上一步棋盘变化。撤回不会退回已经消耗的提示次数和爱心。") +
      helpTool("eye", "色盲模式", "在每个格子里显示区域编号，不只靠颜色分辨区域。") +
      "</div>" +
      "</section>" +
      '<section class="modal-section">' +
      '<div class="modal-section-title">三个常用推理技巧</div>' +
      '<div class="help-tools">' +
      helpTool("search", "看同一行/列", "某个颜色的全部格子都在同一行或同一列时，这一行/列的其他格子可以先排除。") +
      helpTool("bulb", "看两个候选", "只剩两个候选格的颜色可以锁住一行或一列；这两格周围八格也不能放别的动物。若另一个颜色只出现在相邻两行或两列，还能把两色一起锁进这两行或两列，排除其中的其他颜色。") +
      helpTool("wand", "看两行/两列", "两行或两列里只出现两种颜色时，这两色的动物都被锁在这两行或两列里，外面的同色格可以先排除。") +
      "</div>" +
      "</section>" +
      '<div class="help-callout">' +
      icon("paw", "icon--solid") +
      '<p><strong>操作方式：</strong>单击空白格标 ×，再单击 × 取消；双击空白格或 × 尝试放动物；单击动物可以清除。按住一个格子滑动，可以连续给滑过的空白格标 ×（不会覆盖动物），整段滑动可用撤回一次撤销。电脑上也可以在空格子上点右键，直接尝试放动物；键盘上快速按两次 Enter 或空格键等同于双击。<br>放对动物后，会自动把所在行、列、同色区域以及周围八格的其他格子标成 ×；放错动物会消耗 1 颗爱心。爱心用尽或倒计时归零，就会挑战失败。每一关都可以立即重试。</p>' +
      "</div>" +
      '<div class="modal-note">每关只有唯一解。首次生成会用求解器反复验证；棋盘上的颜色区域、钥匙布局和初始可推格都来自同一套生成规则。</div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn--secondary" type="button" data-action="replay-guide">重看新手引导</button>' +
      (hasTutorial
        ? '<button class="btn btn--secondary" type="button" data-action="replay-tutorial">重看本关提示</button>'
        : "") +
      '<button class="btn btn--primary" type="button" data-action="close-help">知道啦，开始寻找</button>' +
      "</div>";
    showModal({
      html: html,
      dismissible: true,
      onMount: function (content) {
        content.onclick = function (event) {
          const closeButton = event.target.closest('[data-action="close-help"]');
          if (closeButton) {
            closeModal();
            return;
          }
          const replayTipButton = event.target.closest('[data-action="replay-tutorial"]');
          if (replayTipButton && state.puzzle && state.puzzle.tutorial) {
            closeModal({ restoreFocus: false, skipOnClose: true });
            showGuideTip(state.level, state.puzzle.tutorial);
            return;
          }
          const replayButton = event.target.closest('[data-action="replay-guide"]');
          if (replayButton) {
            closeModal({ restoreFocus: false, skipOnClose: true });
            showGuideIntro(0);
          }
        };
      },
    });
  }

  function helpTool(iconName, title, text) {
    return (
      '<div class="help-tool">' +
      '<span class="help-tool__badge">' +
      icon(iconName, iconName === "star" ? "icon--solid" : "") +
      "</span>" +
      '<p class="help-tool__text"><strong>' +
      title +
      "：</strong>" +
      text +
      "</p>" +
      "</div>"
    );
  }

  // ---------------------------------------------------------------------------
  // 新手引导与关卡策略提示
  // ---------------------------------------------------------------------------

  function guideKey(r, c) {
    return r + "," + c;
  }

  function guideSet(cells) {
    const set = new Set();
    if (!cells) return set;
    for (let i = 0; i < cells.length; i += 1) {
      set.add(guideKey(cells[i][0], cells[i][1]));
    }
    return set;
  }

  function guideBoardHtml(options) {
    const opts = options || {};
    const n = opts.n;
    const regions = opts.regions;
    const cat = opts.cat || null;
    const highlight = opts.highlight || new Set();
    const marked = opts.marked || new Set();
    const showNumbers = !!(state.settings && state.settings.colorblind);
    const animalEmoji = (state.currentAnimal && state.currentAnimal.emoji) || "🐱";
    const catFont = Math.max(18, Math.min(34, Math.round(200 / n)));
    const xFont = Math.max(18, Math.min(40, Math.round(220 / n)));
    let html =
      '<div class="guide-diagram" role="img" aria-label="' +
      (opts.label || "规则示意棋盘") +
      '"><div class="guide-board" style="--guide-n:' +
      n +
      ";--guide-cat:" +
      catFont +
      "px;--guide-x:" +
      xFont +
      'px">';
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        const g = regions[r][c];
        const key = guideKey(r, c);
        const isCat = !!(cat && cat[0] === r && cat[1] === c);
        const isMarked = !isCat && marked.has(key);
        const classes = ["guide-cell"];
        if (isCat) classes.push("has-cat");
        else if (isMarked) classes.push("has-x");
        if (highlight.has(key)) classes.push("is-highlight");
        let content = "";
        if (isCat) {
          content = '<span class="guide-cat" aria-hidden="true">' + animalEmoji + "</span>";
        } else if (isMarked) {
          content = '<span class="guide-x" aria-hidden="true">×</span>';
        }
        if (showNumbers) {
          content += '<span class="guide-no" aria-hidden="true">' + (g + 1) + "</span>";
        }
        html +=
          '<span class="' +
          classes.join(" ") +
          '" style="background:' +
          Core.REGION_COLORS[g % Core.REGION_COLORS.length] +
          '">' +
          content +
          "</span>";
      }
    }
    html += "</div></div>";
    return html;
  }

  function guideIntroSteps() {
    // 示意棋盘直接使用简单第 1 关的真实区域布局，因此它本身也是唯一解；
    // 不再用四象限玩具棋盘，避免玩家把开局引导误当成一个多解关卡。
    const introPuzzle = Core.getGuidePuzzle(1);
    const n = introPuzzle.n;
    const regions = introPuzzle.regions;
    const cat = [0, introPuzzle.solution[0]];
    const groups = Core.regionCells(regions, n);
    const catRegion = regions[cat[0]][cat[1]];
    const regionCells = groups[catRegion];
    const neighborX = Core.neighbors8(cat[0], cat[1], n);
    const lineX = [];
    for (let i = 0; i < n; i += 1) {
      if (i !== cat[1]) lineX.push([cat[0], i]);
      if (i !== cat[0]) lineX.push([i, cat[1]]);
    }
    // 真正放对动物时，同行、同列、同色区域和周围八格会同时标 ×。
    // 最后一张规则图应展示这个完整集合，而不是只画同行同列。
    const regionX = regionCells.filter(function (cell) {
      return cell[0] !== cat[0] || cell[1] !== cat[1];
    });
    const autoX = lineX.concat(neighborX, regionX);
    return [
      {
        title: "先放下一只动物",
        lead:
          "进入棋盘后，双击格子放下一只动物。单击空白格会标 ×，再单击 × 会取消；双击 × 格也能放动物。按住滑动可以连续标 ×。",
        board: guideBoardHtml({
          n: n,
          regions: regions,
          highlight: guideSet([cat]),
          label: "操作示意：双击高亮的格子",
        }),
      },
      {
        title: "规则 1：一种颜色，一只动物",
        lead:
          "相同颜色的格子属于同一个区域。每个区域里只能有一只动物，区域里的其他格子不能放。",
        board: guideBoardHtml({
          n: n,
          regions: regions,
          cat: cat,
          highlight: guideSet(regionCells),
          label: "规则一：同色区域只能有一只动物",
        }),
      },
      {
        title: "规则 2：动物不能相邻",
        lead:
          "上下左右和四个斜角都不能有另一只动物，所以动物周围八格要先排除；也可以按住滑动快速标 ×。",
        board: guideBoardHtml({
          n: n,
          regions: regions,
          cat: cat,
          marked: guideSet(neighborX),
          label: "规则二：周围八格不能放动物",
        }),
      },
      {
        title: "规则 3：每行每列各一只",
        lead:
          "每一行、每一列也都只能有一只动物。放对之后，同行、同列、同色区域和周围八格会一起自动标 ×；放错位置会消耗爱心。把全部动物放完就通关。",
        board: guideBoardHtml({
          n: n,
          regions: regions,
          cat: cat,
          marked: guideSet(autoX),
          label: "规则三：同行、同列、同色区域与周围八格",
        }),
      },
    ];
  }

  function markGuideSeen() {
    state.store.seenGuide = true;
    state.store.seenTip = true;
    saveStore();
  }

  function showGuideIntro(startIndex) {
    const steps = guideIntroSteps();
    const index = clamp(Number(startIndex) | 0, 0, steps.length - 1);
    const step = steps[index];
    const isLast = index === steps.length - 1;
    const html =
      '<header class="modal-header">' +
      '<div class="modal-kicker">新手引导 · ' +
      (index + 1) +
      " / " +
      steps.length +
      "</div>" +
      '<h2 class="modal-title" id="modal-title">' +
      step.title +
      "</h2>" +
      '<p class="modal-lead">' +
      step.lead +
      "</p>" +
      "</header>" +
      '<section class="modal-section">' +
      step.board +
      "</section>" +
      '<div class="modal-actions">' +
      (isLast
        ? ""
        : '<button class="btn btn--ghost" type="button" data-action="guide-skip">跳过</button>') +
      '<button class="btn btn--primary" type="button" data-action="guide-next">' +
      (isLast ? "开始第 1 关" : "下一步") +
      "</button>" +
      "</div>";
    showModal({
      html: html,
      dismissible: true,
      onClose: markGuideSeen,
      focusSelector: '[data-action="guide-next"]',
      onMount: function (content) {
        content.onclick = function (event) {
          const nextButton = event.target.closest('[data-action="guide-next"]');
          if (nextButton) {
            if (isLast) {
              closeModal();
            } else {
              closeModal({ skipOnClose: true, restoreFocus: false });
              showGuideIntro(index + 1);
            }
            return;
          }
          const skipButton = event.target.closest('[data-action="guide-skip"]');
          if (skipButton) {
            closeModal();
          }
        };
      },
    });
  }

  function guideTipContent(level, tutorial) {
    const puzzle = state.puzzle;
    const n = puzzle.n;
    const regions = puzzle.regions;
    const highlight = new Set();
    const marked = new Set();
    const axisName = tutorial.axis === "row" ? "行" : "列";
    let title = "";
    let lead = "";
    let action = "明白了";

    if (tutorial.kind === "line-key") {
      tutorial.cells.forEach(function (cell) {
        highlight.add(guideKey(cell[0], cell[1]));
      });
      for (let i = 0; i < n; i += 1) {
        const key =
          tutorial.axis === "row" ? guideKey(tutorial.line, i) : guideKey(i, tutorial.line);
        if (!highlight.has(key)) marked.add(key);
      }
      title = "新技巧：颜色全在同一" + axisName;
      lead =
        "高亮的格子属于同一种颜色，而且这个颜色的全部格子都在同一" +
        axisName +
        "。这一" +
        axisName +
        "一定有一只这样的动物，所以这一" +
        axisName +
        "其余格子可以先标成 ×。";
    } else if (tutorial.kind === "two-cell") {
      tutorial.cells.forEach(function (cell) {
        highlight.add(guideKey(cell[0], cell[1]));
      });
      tutorial.cells.forEach(function (cell) {
        const neighbors = Core.neighbors8(cell[0], cell[1], n);
        neighbors.forEach(function (neighbor) {
          if (regions[neighbor[0]][neighbor[1]] !== tutorial.region) {
            marked.add(guideKey(neighbor[0], neighbor[1]));
          }
        });
      });
      if (tutorial.lock) {
        const lock = tutorial.lock;
        const lineWord = lock.axis === "row" ? "行" : "列";
        const keyLines = new Set(
          tutorial.cells.map(function (cell) {
            return lock.axis === "row" ? cell[0] : cell[1];
          })
        );
        if (keyLines.size === 1) {
          const keyLine = keyLines.values().next().value;
          for (let i = 0; i < n; i += 1) {
            const keyLineCell = lock.axis === "row" ? [keyLine, i] : [i, keyLine];
            if (regions[keyLineCell[0]][keyLineCell[1]] !== tutorial.region) {
              marked.add(guideKey(keyLineCell[0], keyLineCell[1]));
            }
            const lockLineCell = lock.axis === "row" ? [lock.line, i] : [i, lock.line];
            if (regions[lockLineCell[0]][lockLineCell[1]] !== lock.region) {
              marked.add(guideKey(lockLineCell[0], lockLineCell[1]));
            }
          }
          title = "新技巧：两个候选，锁住两" + lineWord;
          lead =
            "高亮的两格属于同一种颜色，而且都在同一" +
            lineWord +
            "，所以这个颜色一定占这一" +
            lineWord +
            "；动物不能相邻，两格周围八格也不能再放别的动物。另一个颜色只出现在相邻两" +
            lineWord +
            "，去掉已被占的" +
            lineWord +
            "后，它只能落在另一" +
            lineWord +
            "。于是两色锁住两" +
            lineWord +
            "：这两" +
            lineWord +
            "里其他颜色的格子，以及另一个颜色在已占" +
            lineWord +
            "里的候选，都可以先排除。";
        }
      }
      if (!title) {
        title = "新技巧：两个候选，先看周围";
        lead =
          "高亮的两格属于同一种颜色，其中必有一只是动物。动物不能相邻，所以这两格周围八格都不能放别的动物；可以先把它们标成 ×。如果某个颜色因此完全没有位置，还能反过来排除这两个候选。";
      }
    } else if (tutorial.kind === "two-line") {
      for (let i = 0; i < n; i += 1) {
        const first =
          tutorial.axis === "row"
            ? guideKey(tutorial.lines[0], i)
            : guideKey(i, tutorial.lines[0]);
        const second =
          tutorial.axis === "row"
            ? guideKey(tutorial.lines[1], i)
            : guideKey(i, tutorial.lines[1]);
        highlight.add(first);
        highlight.add(second);
      }
      const regionSet = new Set(tutorial.regions);
      for (let r = 0; r < n; r += 1) {
        for (let c = 0; c < n; c += 1) {
          const inLine =
            tutorial.axis === "row"
              ? r === tutorial.lines[0] || r === tutorial.lines[1]
              : c === tutorial.lines[0] || c === tutorial.lines[1];
          if (!inLine && regionSet.has(regions[r][c])) {
            marked.add(guideKey(r, c));
          }
        }
      }
      title = "新技巧：两" + axisName + "锁住两种颜色";
      lead =
        "高亮的两" +
        axisName +
        "里只出现了两种颜色。两" +
        axisName +
        "各需要一只动物，所以这两种颜色的动物一定都在这两" +
        axisName +
        "中；它们在这两" +
        axisName +
        "以外的格子就可以先排除。";
    } else {
      title = "毕业挑战：螺旋图案";
      lead =
        "这一关的 8×8 棋盘是螺旋图案。用上前面学过的三个技巧，独立完成它吧。放对动物后仍然会自动标 ×。";
      action = "开始挑战";
    }

    return {
      title: title,
      lead: lead,
      action: action,
      board: guideBoardHtml({
        n: n,
        regions: regions,
        highlight: highlight,
        marked: marked,
        label: "第 " + level + " 关规则示意棋盘",
      }),
    };
  }

  function markGuideTipSeen(level) {
    if (!state.store.guideTipsSeen) state.store.guideTipsSeen = {};
    state.store.guideTipsSeen[String(level)] = true;
    saveStore();
  }

  function showGuideTip(level, tutorial) {
    const content = guideTipContent(level, tutorial);
    const html =
      '<header class="modal-header">' +
      '<div class="modal-kicker">引导关卡 · 第 ' +
      level +
      " 关</div>" +
      '<h2 class="modal-title" id="modal-title">' +
      content.title +
      "</h2>" +
      '<p class="modal-lead">' +
      content.lead +
      "</p>" +
      "</header>" +
      '<section class="modal-section">' +
      content.board +
      "</section>" +
      '<div class="modal-note">示意图里的 × 只用于说明推理，不会改动本关棋盘。</div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn--primary" type="button" data-action="close-guide-tip">' +
      content.action +
      "</button>" +
      "</div>";
    showModal({
      html: html,
      dismissible: true,
      onClose: function () {
        markGuideTipSeen(level);
      },
      focusSelector: '[data-action="close-guide-tip"]',
      onMount: function (modalContent) {
        modalContent.onclick = function (event) {
          if (event.target.closest('[data-action="close-guide-tip"]')) {
            closeModal();
          }
        };
      },
    });
  }

  function maybeShowGuideForLevel(difficulty, level) {
    if (state.status !== "playing" || state.loading || state.modalOpen) return;
    if (difficulty === "easy" && level === 1 && !state.store.seenGuide) {
      showGuideIntro(0);
      return;
    }
    if (
      state.puzzle &&
      state.puzzle.tutorial &&
      !state.store.guideTipsSeen[String(level)]
    ) {
      showGuideTip(level, state.puzzle.tutorial);
    }
  }

  // ---------------------------------------------------------------------------
  // 关卡选择
  // ---------------------------------------------------------------------------

  function completedCount(difficulty) {
    const map = state.progress[difficulty] || {};
    return Object.keys(map).filter(function (key) {
      return map[key] && map[key].stars > 0;
    }).length;
  }

  function totalPages() {
    return Math.ceil(MAX_LEVEL / LEVELS_PER_PAGE);
  }

  function pageForLevel(level) {
    return clamp(Math.ceil(level / LEVELS_PER_PAGE), 1, totalPages());
  }

  function openLevelPicker(difficulty, level) {
    if (state.loading) return;
    const tab = DIFF_META[difficulty] ? difficulty : state.difficulty;
    const page = pageForLevel(level || 1);
    state.levelPicker = { difficulty: tab, page: page };
    showLevelPicker(els.modalRoot.hidden ? undefined : true);
  }

  function showLevelPicker(alreadyOpen) {
    const picker = state.levelPicker;
    const total = totalPages();
    picker.page = clamp(picker.page, 1, total);
    const firstLevel = (picker.page - 1) * LEVELS_PER_PAGE + 1;
    const endLevel = Math.min(picker.page * LEVELS_PER_PAGE, MAX_LEVEL);

    const tabs = DIFF_ORDER.map(function (difficulty) {
      const active = difficulty === picker.difficulty;
      return (
        '<button class="level-tab' +
        (active ? " is-active" : "") +
        '" type="button" role="tab" aria-selected="' +
        (active ? "true" : "false") +
        '" data-level-tab="' +
        difficulty +
        '">' +
        "<span>" +
        DIFF_META[difficulty].label +
        "</span>" +
        "<small>已通 " +
        completedCount(difficulty) +
        " 关</small>" +
        "</button>"
      );
    }).join("");

    let cells = "";
    for (let level = firstLevel; level <= endLevel; level += 1) {
      const record = state.progress[picker.difficulty][String(level)];
      const stars = record && record.stars ? record.stars : 0;
      const isCurrent =
        state.puzzle &&
        state.difficulty === picker.difficulty &&
        state.level === level;
      cells +=
        '<button class="level-cell' +
        (stars > 0 ? " is-done" : "") +
        (isCurrent ? " is-current" : "") +
        '" type="button" data-level="' +
        level +
        '" aria-label="第 ' +
        level +
        " 关，" +
        DIFF_META[picker.difficulty].label +
        (stars > 0 ? "，已获得 " + stars + " 颗星" : "，尚未通关") +
        '" title="开始第 ' +
        level +
        ' 关">' +
        '<span class="level-cell__num">' +
        level +
        "</span>" +
        '<span class="level-cell__stars" aria-hidden="true">' +
        starMarkup(stars, "mini-star") +
        "</span>" +
        "</button>";
    }

    const html =
      '<header class="modal-header">' +
      '<div class="modal-kicker">LEVELS</div>' +
      '<h2 class="modal-title" id="modal-title">选择关卡</h2>' +
      '<p class="modal-lead">所有关卡都可以自由挑战。选好难度和关卡后，会使用同一套规则在本机生成并校验唯一解。</p>' +
      "</header>" +
      '<div class="level-tabs" role="tablist" aria-label="难度">' +
      tabs +
      "</div>" +
      '<div class="level-pager">' +
      '<button class="pager-btn" id="level-prev" type="button" aria-label="上一页"' +
      (picker.page <= 1 ? " disabled" : "") +
      ' data-page-delta="-1">' +
      icon("chevron-left") +
      "</button>" +
      '<div class="pager-label">第 ' +
      firstLevel +
      "–" +
      endLevel +
      ' 关<span class="pager-sub">共 ' +
      MAX_LEVEL +
      " 关</span></div>" +
      '<button class="pager-btn" id="level-next" type="button" aria-label="下一页"' +
      (picker.page >= total ? " disabled" : "") +
      ' data-page-delta="1">' +
      icon("chevron-right") +
      "</button>" +
      "</div>" +
      '<div class="level-grid" role="group" aria-label="' +
      DIFF_META[picker.difficulty].label +
      '关卡列表">' +
      cells +
      "</div>" +
      '<div class="level-footer">' +
      '<div class="level-legend">' +
      '<span><span class="legend-dot"></span>已通关</span>' +
      '<span>' +
      starMarkup(1, "mini-star") +
      "最佳星级</span>" +
      "</div>" +
      '<div class="level-loading-note">点击关卡后自动生成并验证<br>提示与倒计时会随关卡重新开始</div>' +
      "</div>";

    showModal({
      html: html,
      // 首次加载失败、还没有任何可玩棋盘时，关卡列表不能直接关掉回到空白页。
      dismissible: !!state.puzzle,
      focusSelector: alreadyOpen ? ".level-tab.is-active" : undefined,
      onMount: function (content) {
        content.onclick = function (event) {
          const tabButton = event.target.closest(".level-tab");
          if (tabButton) {
            const nextTab = tabButton.dataset.levelTab;
            if (!DIFF_META[nextTab]) return;
            picker.difficulty = nextTab;
            picker.page =
              nextTab === state.difficulty && state.puzzle ? pageForLevel(state.level) : 1;
            state.levelPicker = { difficulty: picker.difficulty, page: picker.page };
            showLevelPicker(true);
            return;
          }
          const pageButton = event.target.closest("[data-page-delta]");
          if (pageButton) {
            if (pageButton.disabled) return;
            picker.page = clamp(picker.page + Number(pageButton.dataset.pageDelta), 1, total);
            state.levelPicker = { difficulty: picker.difficulty, page: picker.page };
            showLevelPicker(true);
            const selector =
              pageButton.dataset.pageDelta === "-1" ? "#level-next" : "#level-prev";
            const target = els.modalContent.querySelector(selector);
            if (target && !target.disabled) {
              target.focus({ preventScroll: false });
            } else {
              focusModalTarget(".level-tab.is-active");
            }
            return;
          }
          const levelButton = event.target.closest(".level-cell");
          if (levelButton) {
            const level = Number(levelButton.dataset.level);
            const difficulty = picker.difficulty;
            if (!Number.isInteger(level)) return;
            closeModal({ restoreFocus: false });
            startLevel(difficulty, level);
          }
        };
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 结算 / 失败 / 生成错误
  // ---------------------------------------------------------------------------

  function showResultModal(stars, usedSeconds) {
    state.outcomePending = false;
    const animal = state.currentAnimal;
    const n = state.n;
    const usedTools = state.hintsUsed + state.findsUsed;
    const title =
      stars === 3 ? "完美通关！" : stars === 2 ? "顺利通关！" : "成功找到全部" + animal.name + "！";
    const subtitle =
      stars === 3
        ? "没有用提示，也没有放错位置。每一只" + animal.name + "都住进了正确的格子。"
        : stars === 2
          ? "找到全部 " + n + " 只" + animal.name + "！再细心一点，下一次满星就是你的。"
          : "成功找到全部 " + n + " 只" + animal.name + "，下一关继续加油。";
    const canAdvance = state.level < MAX_LEVEL;
    const starMarkupHtml = starMarkup(stars, "result-star").replace(
      /class="result-star is-on"/g,
      'class="result-star is-on is-popping"'
    );
    const html =
      '<div class="result-panel">' +
      '<div class="result-animal-wrap" style="--animal-tint:' +
      animal.tint +
      '" aria-hidden="true">' +
      '<span class="result-animal">' +
      animal.emoji +
      "</span>" +
      "</div>" +
      '<h2 class="result-title" id="modal-title">' +
      title +
      "</h2>" +
      '<p class="result-subtitle">' +
      subtitle +
      "</p>" +
      '<div class="result-stars" aria-label="获得 ' +
      stars +
      ' 颗星">' +
      starMarkupHtml +
      "</div>" +
      '<div class="result-stats">' +
      '<div class="result-stat"><span>用时</span><strong>' +
      formatDuration(usedSeconds) +
      "</strong></div>" +
      '<div class="result-stat"><span>剩余爱心</span><strong>' +
      state.hearts +
      "/" +
      state.maxHearts +
      "</strong></div>" +
      '<div class="result-stat"><span>使用道具</span><strong>' +
      usedTools +
      "</strong></div>" +
      "</div>" +
      '<div class="modal-actions">' +
      '<button class="btn btn--primary" type="button" data-action="next-level"' +
      (canAdvance ? "" : " disabled") +
      ">" +
      (canAdvance ? "下一关" : "已到最后一关") +
      "</button>" +
      '<button class="btn btn--secondary" type="button" data-action="open-levels">关卡列表</button>' +
      "</div>" +
      "</div>";
    showModal({
      html: html,
      dismissible: false,
      onMount: function (content) {
        content.onclick = function (event) {
          const next = event.target.closest('[data-action="next-level"]');
          if (next && !next.disabled) {
            closeModal({ restoreFocus: false });
            startLevel(state.difficulty, state.level + 1);
            return;
          }
          const levels = event.target.closest('[data-action="open-levels"]');
          if (levels) {
            closeModal({ restoreFocus: false });
            openLevelPicker(state.difficulty, state.level);
          }
        };
      },
    });
    spawnConfetti();
  }

  function showFailModal(reason) {
    state.outcomePending = false;
    const animal = state.currentAnimal;
    const timeText =
      reason === "time"
        ? "倒计时归零了。别担心，同一关可以马上再来一次。"
        : "两次机会都用完了。回顾一下刚才的推理，再试一次吧。";
    const title = reason === "time" ? "时间到啦" : "爱心用尽啦";
    const html =
      '<div class="result-panel">' +
      '<div class="fail-badge" style="--animal-tint:' +
      animal.tint +
      '" aria-hidden="true">' +
      '<span class="fail-animal">' +
      animal.emoji +
      "</span>" +
      "</div>" +
      '<h2 class="result-title" id="modal-title">' +
      title +
      "</h2>" +
      '<p class="result-subtitle">' +
      timeText +
      "</p>" +
      '<div class="result-stats">' +
      '<div class="result-stat"><span>已找到</span><strong>' +
      countPlacedAnimals() +
      "/" +
      state.n +
      "</strong></div>" +
      '<div class="result-stat"><span>用时</span><strong>' +
      formatDuration(state.totalSeconds - state.secondsLeft) +
      "</strong></div>" +
      '<div class="result-stat"><span>爱心</span><strong>' +
      state.hearts +
      "/" +
      state.maxHearts +
      "</strong></div>" +
      "</div>" +
      '<div class="modal-actions">' +
      '<button class="btn btn--primary" type="button" data-action="retry-level">再试一次</button>' +
      '<button class="btn btn--secondary" type="button" data-action="open-levels">选择关卡</button>' +
      "</div>" +
      "</div>";
    showModal({
      html: html,
      dismissible: false,
      onMount: function (content) {
        content.onclick = function (event) {
          if (event.target.closest('[data-action="retry-level"]')) {
            const puzzle = state.puzzle;
            closeModal({ restoreFocus: false });
            if (puzzle) applyPuzzle(puzzle);
            return;
          }
          if (event.target.closest('[data-action="open-levels"]')) {
            closeModal({ restoreFocus: false });
            openLevelPicker(state.difficulty, state.level);
          }
        };
      },
    });
  }

  function showErrorModal(targetDifficulty, targetLevel) {
    const hasPrevious = !!state.puzzle && state.status === "playing";
    const animal = getAnimalFor(targetDifficulty, targetLevel);
    const html =
      '<div class="result-panel">' +
      '<div class="error-illustration" style="--animal-tint:' +
      animal.tint +
      '" aria-hidden="true">' +
      animal.emoji +
      "</div>" +
      '<h2 class="result-title" id="modal-title">这一关暂时没有布置出来</h2>' +
      '<p class="result-subtitle">生成器没能在限定次数内找到满足所有规则的布局。可以再试一次，或者换一关继续玩。</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn--primary" type="button" data-action="retry-generation">再布置一次</button>' +
      '<button class="btn btn--secondary" type="button" data-action="open-levels-error">选择关卡</button>' +
      (hasPrevious
        ? '<button class="btn btn--ghost" type="button" data-action="return-game">回到刚才那一局</button>'
        : "") +
      "</div>" +
      "</div>";
    showModal({
      html: html,
      dismissible: false,
      onMount: function (content) {
        content.onclick = function (event) {
          if (event.target.closest('[data-action="retry-generation"]')) {
            closeModal({ restoreFocus: false });
            startLevel(targetDifficulty, targetLevel);
          } else if (event.target.closest('[data-action="open-levels-error"]')) {
            const difficulty = state.puzzle ? state.difficulty : targetDifficulty;
            const level = state.puzzle ? state.level : targetLevel;
            closeModal({ restoreFocus: false });
            openLevelPicker(difficulty, level);
          } else if (event.target.closest('[data-action="return-game"]')) {
            closeModal();
          }
        };
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 关卡启动与重置
  // ---------------------------------------------------------------------------

  function canOpenMenu() {
    if (state.loading || state.modalOpen) return false;
    if (state.status === "playing" || state.status === "idle") return true;
    // 通关 / 失败结算弹窗关闭后，仍允许从顶部重新打开关卡与设置。
    return !state.outcomePending;
  }

  function applyPuzzle(puzzle) {
    cancelBoardDrag();
    clearPendingTimers();
    hideToast();
    state.puzzle = puzzle;
    state.difficulty = puzzle.difficulty;
    state.level = puzzle.level;
    state.n = puzzle.n;
    state.regions = puzzle.regions;
    state.solution = puzzle.solution;
    state.solutionSet = new Set(
      puzzle.solution.map(function (c, r) {
        return r + "," + c;
      })
    );
    state.board = Core.makeMatrix(puzzle.n, 0);
    state.hearts = puzzle.meta.hearts;
    state.maxHearts = puzzle.meta.hearts;
    state.hintsLeft = puzzle.meta.hints;
    state.findsLeft = puzzle.meta.finds;
    state.totalSeconds = puzzle.meta.seconds;
    state.secondsLeft = puzzle.meta.seconds;
    state.history = [];
    state.mistakes = 0;
    state.hintsUsed = 0;
    state.findsUsed = 0;
    state.hintTarget = null;
    state.findXMarks = new Map();
    state.cellCooldown = null;
    state.lastFailReason = null;
    state.outcomePending = false;
    state.status = "playing";
    state.loading = false;
    state.runId += 1;
    state.currentAnimal = getAnimalFor(state.difficulty, state.level);
    state.store.current = { difficulty: state.difficulty, level: state.level };
    saveStore();

    updateLevelHeader();
    renderBoard();
    applyAnimalVisuals();
    renderHearts();
    updateProgressUI();
    updateTimerUI();
    updateTools();
    els.loadingVeil.hidden = true;
    els.board.classList.remove("is-locked");
    state.lastTick = performance.now();
    syncAppInert();
    updateBoardSizing();

    announce(
      "第 " +
        state.level +
        " 关开始，" +
        DIFF_META[state.difficulty].label +
        "难度，" +
        state.n +
        "乘" +
        state.n +
        "棋盘"
    );

    if (!state.store.seenTip) {
      const runId = state.runId;
      rememberTimer(
        window.setTimeout(function () {
          if (
            state.runId === runId &&
            state.status === "playing" &&
            !state.modalOpen &&
            !state.loading &&
            !state.store.seenTip
          ) {
            showToast("单击标 × / 取消 ×，双击放动物；按住滑动连续标 ×", 3800);
            state.store.seenTip = true;
            saveStore();
          }
        }, 1000)
      );
    }
  }

  async function startLevel(difficulty, level) {
    const safeDifficulty = DIFF_META[difficulty] ? difficulty : "easy";
    const safeLevel = clamp(Number(level) | 0, 1, MAX_LEVEL);
    const token = ++state.loadingToken;
    clearPendingTimers();
    hideToast();
    if (state.modalOpen) closeModal({ restoreFocus: false, resumeTimer: false });
    state.loading = true;
    state.loadingToken = token;

    const targetAnimal = getAnimalFor(safeDifficulty, safeLevel);
    const n = Core.nForLevel(safeDifficulty, safeLevel);
    if (els.loadingAnimal) els.loadingAnimal.textContent = targetAnimal.emoji;
    if (els.loadingTitle) {
      els.loadingTitle.textContent = "正在布置第 " + safeLevel + " 关…";
    }
    if (els.loadingSub) {
      els.loadingSub.textContent =
        DIFF_META[safeDifficulty].label + " · " + n + "×" + n + " · 正在验证唯一解";
    }
    els.loadingVeil.hidden = false;
    els.board.classList.add("is-locked");
    state.lastTick = performance.now();
    updateTools();
    syncAppInert();
    await afterPaint();
    if (token !== state.loadingToken) return;

    const cacheKey = safeDifficulty + ":" + safeLevel;
    let puzzle = puzzleCache.get(cacheKey);
    try {
      if (!puzzle) {
        puzzle = Core.generatePuzzle({ difficulty: safeDifficulty, level: safeLevel });
        puzzleCache.set(cacheKey, puzzle);
      }
    } catch (error) {
      if (token !== state.loadingToken) return;
      state.loading = false;
      els.loadingVeil.hidden = true;
      els.board.classList.remove("is-locked");
      state.lastTick = performance.now();
      updateTools();
      syncAppInert();
      showErrorModal(safeDifficulty, safeLevel);
      return;
    }
    if (token !== state.loadingToken) return;
    applyPuzzle(puzzle);
    if (state.modalOpen) closeModal({ restoreFocus: false });
    maybeShowGuideForLevel(safeDifficulty, safeLevel);
  }

  // ---------------------------------------------------------------------------
  // 计时器
  // ---------------------------------------------------------------------------

  function tickTimer() {
    if (
      !state.puzzle ||
      state.status !== "playing" ||
      state.loading ||
      state.modalOpen ||
      document.hidden
    ) {
      state.lastTick = performance.now();
      return;
    }
    const now = performance.now();
    const delta = (now - state.lastTick) / 1000;
    state.lastTick = now;
    if (delta <= 0.001) return;
    state.secondsLeft = Math.max(0, state.secondsLeft - delta);
    updateTimerUI();
    if (state.secondsLeft <= 0) failGame("time");
  }

  // ---------------------------------------------------------------------------
  // 事件绑定
  // ---------------------------------------------------------------------------

  function bindEvents() {
    els.btnSettings.addEventListener("click", function () {
      if (!canOpenMenu()) return;
      playSound("click");
      openPreferences("settings");
    });
    els.btnAnimals.addEventListener("click", function () {
      if (!canOpenMenu()) return;
      playSound("click");
      openPreferences("animals");
    });
    els.btnHelp.addEventListener("click", function () {
      if (!canOpenMenu()) return;
      playSound("click");
      openHelp();
    });
    els.btnTheme.addEventListener("click", function () {
      if (state.loading || state.modalOpen) return;
      setTheme(state.settings.theme === "dark" ? "light" : "dark");
      playSound("click");
    });

    els.btnLevels.addEventListener("click", function () {
      if (!canOpenMenu()) return;
      playSound("click");
      openLevelPicker(state.difficulty, state.level);
    });
    els.btnDifficulty.addEventListener("click", function () {
      if (!canOpenMenu()) return;
      playSound("click");
      openLevelPicker(state.difficulty, state.level);
    });

    els.btnUndo.addEventListener("click", function () {
      playSound("click");
      undoMove();
    });
    els.btnFind.addEventListener("click", function () {
      playSound("click");
      useFind();
    });
    els.btnHint.addEventListener("click", function () {
      playSound("click");
      useHint();
    });
    els.btnColorblind.addEventListener("click", function () {
      if (state.loading || state.modalOpen) return;
      setColorblind(!state.settings.colorblind, { silent: false });
      playSound("click");
    });

    if (pointerEventsSupported) {
      // 点到工具栏、标题、弹窗或棋盘外时结束待判定的双击窗口；第一次单击
      // 已经生效，这里只是不让很久之后的点击被误判成双击。
      document.addEventListener(
        "pointerdown",
        function (event) {
          if (!state.pendingClick) return;
          const target = event.target;
          const cell =
            target && typeof target.closest === "function" ? target.closest(".cell") : null;
          if (cell && els.board.contains(cell)) return;
          cancelPendingClick();
        },
        true
      );
      els.board.addEventListener("pointerdown", handleBoardPointerDown);
      // 移动与抬起挂到 window，鼠标/手指划出棋盘甚至划出棋盘按钮时也能
      // 结束本次滑动；只有按住棋盘格子的那一次 pointerdown 会进入状态。
      window.addEventListener("pointermove", handleBoardPointerMove, { passive: false });
      window.addEventListener("pointerup", function (event) {
        handleBoardPointerEnd(event, false);
      });
      window.addEventListener("pointercancel", function (event) {
        handleBoardPointerEnd(event, true);
      });
    }

    els.board.addEventListener("click", function (event) {
      // 触摸/鼠标产生的 click 已经在上面的 pointerup 中处理。原生 click 会
      // 紧跟在 pointerup 之后；短窗口覆盖同步 click，稍长窗口配合 detail 覆盖
      // 个别浏览器延迟派发的情况。键盘、读屏软件和脚本的 click 仍会保留。
      const now = performance.now();
      const recentPointerClick =
        event.detail > 0 && now - state.lastPointerEndAt < 800;
      if (
        pointerEventsSupported &&
        (now < state.pointerClickIgnoreUntil || recentPointerClick)
      ) {
        return;
      }
      const cell = event.target.closest(".cell");
      if (!cell || !els.board.contains(cell)) return;
      handleCellTap(Number(cell.dataset.r), Number(cell.dataset.c));
    });

    els.board.addEventListener("contextmenu", function (event) {
      // 触屏长按会触发 contextmenu；此时不能把它当成“右键放动物”，否则
      // 长按后滑动很容易误触。只有真正的鼠标右键才执行右键动作。
      if (state.dragState) {
        event.preventDefault();
        state.dragState.disabledByContextMenu = true;
        return;
      }
      if (state.lastPointerType && state.lastPointerType !== "mouse") {
        event.preventDefault();
        return;
      }
      const cell = event.target.closest(".cell");
      if (!cell || !els.board.contains(cell)) return;
      event.preventDefault();
      handleCellContext(Number(cell.dataset.r), Number(cell.dataset.c));
    });

    els.board.addEventListener("keydown", function (event) {
      const cell = event.target.closest(".cell");
      if (!cell) return;
      const r = Number(cell.dataset.r);
      const c = Number(cell.dataset.c);
      let nr = r;
      let nc = c;
      if (event.key === "ArrowLeft") nc = Math.max(0, c - 1);
      else if (event.key === "ArrowRight") nc = Math.min(state.n - 1, c + 1);
      else if (event.key === "ArrowUp") nr = Math.max(0, r - 1);
      else if (event.key === "ArrowDown") nr = Math.min(state.n - 1, r + 1);
      else if (event.key === "Home") {
        nr = r;
        nc = 0;
      } else if (event.key === "End") {
        nr = r;
        nc = state.n - 1;
      } else {
        return;
      }
      event.preventDefault();
      const target = getCell(nr, nc);
      if (target) {
        els.cells.forEach(function (item) {
          item.tabIndex = item === target ? 0 : -1;
        });
        target.focus({ preventScroll: false });
      }
    });

    els.board.addEventListener("focusin", function (event) {
      const cell = event.target.closest(".cell");
      if (!cell || !state.cells.length) return;
      state.cells.forEach(function (item) {
        item.tabIndex = item === cell ? 0 : -1;
      });
    });

    els.board.addEventListener("animationend", function (event) {
      if (event.animationName === "cellIn" && event.target.classList) {
        event.target.classList.remove("enter");
      }
    });

    els.modalClose.addEventListener("click", function () {
      if (state.currentModal && state.currentModal.dismissible) closeModal();
    });
    els.modalRoot.addEventListener("click", function (event) {
      if (event.target.classList.contains("modal-backdrop")) {
        if (state.currentModal && state.currentModal.dismissible) closeModal();
      }
    });
    els.modalRoot.addEventListener("keydown", trapModalFocus);

    window.addEventListener("resize", function () {
      updateBoardSizing();
      positionToast();
    });
    window.addEventListener("blur", cancelBoardDrag);
    if (window.ResizeObserver) {
      const resizeObserver = new ResizeObserver(function () {
        updateBoardSizing();
      });
      resizeObserver.observe(els.board);
    }

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) cancelBoardDrag();
      state.lastTick = performance.now();
    });

    document.addEventListener("keydown", function (event) {
      if (!state.modalOpen && state.status === "playing" && !state.loading) {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
          event.preventDefault();
          undoMove();
        }
      }
    });

    window.setInterval(tickTimer, 200);
  }

  // ---------------------------------------------------------------------------
  // 初始化
  // ---------------------------------------------------------------------------

  function init() {
    cacheElements();
    state.store = loadStore();
    state.settings = state.store.settings;
    state.progress = state.store.progress;

    const params = new URLSearchParams(window.location.search);
    const queryDifficulty = params.get("difficulty");
    const queryLevel = Number(params.get("level"));
    if (DIFF_META[queryDifficulty] && Number.isInteger(queryLevel) && queryLevel >= 1 && queryLevel <= MAX_LEVEL) {
      state.difficulty = queryDifficulty;
      state.level = queryLevel;
    } else {
      state.difficulty = state.store.current.difficulty;
      state.level = state.store.current.level;
    }

    state.currentAnimal = getAnimalFor(state.difficulty, state.level);
    setTheme(state.settings.theme, { persist: false });
    setColorblind(!!state.settings.colorblind, { persist: false, silent: true });
    applyAnimalVisuals();
    updateLevelHeader();
    updateProgressUI();
    updateTools();
    bindEvents();

    state.initialized = true;
    startLevel(state.difficulty, state.level);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  // 暴露少量只读入口，方便调试和自动化验收。
  window.CatSudoku = {
    getState: function () {
      return {
        difficulty: state.difficulty,
        level: state.level,
        n: state.n,
        status: state.status,
        loading: state.loading,
        hearts: state.hearts,
        hintsLeft: state.hintsLeft,
        findsLeft: state.findsLeft,
        secondsLeft: state.secondsLeft,
        currentAnimal: state.currentAnimal ? state.currentAnimal.id : null,
        puzzle: state.puzzle,
      };
    },
    openLevelPicker: openLevelPicker,
    startLevel: startLevel,
  };
})();
