(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.YouTubeRemote = api;
})(globalThis, function () {
  "use strict";
  const ACTIONS = {
    up: "向上", down: "向下", left: "向左", right: "向右", confirm: "确认",
    back: "逐层返回", home: "首页", search: "搜索", guide: "左侧导航", toggleGuide: "展开 / 收起左侧导航",
    sidebar: "右侧列表", player: "播放器",
    togglePlayback: "播放 / 暂停", fullscreen: "视频全屏", restorePlayback: "恢复正常播放", historyBack: "直接返回上一页",
    browser: "浏览器模式（普通页面双击，视频网站三击）",
    focusMode: "焦点模式（可选快捷键，浏览器模式内）", focusInput: "定位输入框（可选快捷键，浏览器模式内）",
    browserClose: "关闭标签页（可选快捷键，浏览器模式内）"
  };
  const DOUBLE_ACTIONS = ["search", "sidebar", "player", "togglePlayback", "fullscreen"];
  // Shorts reuses the direction keys for video switching, so its doubles are scoped to that page.
  const SHORTS_DOUBLE_ACTIONS = ["shortsComments", "shortsCloseComments", "shortsLike"];
  const DOUBLE_LABELS = { shortsComments: "展开评论并聚焦", shortsCloseComments: "关闭评论", shortsLike: "点赞" };
  const SEQUENCE_GROUPS = [
    { id: "common", title: "常用", actions: { togglePlayback: "播放 / 暂停", historyBack: "返回上一页",
      search: "定位搜索框", sidebar: "右侧列表", home: "返回首页", guide: "左侧导航",
      toggleGuide: "展开 / 收起左侧导航" } },
    { id: "player", title: "播放器", actions: { mute: "静音 / 取消静音", captions: "字幕开关",
      fullscreen: "视频全屏", theater: "影院模式", playerSettings: "播放器设置",
      pipComments: "画中画看评论", restorePlayback: "恢复正常播放" } },
    { id: "page", title: "页面", actions: { reload: "刷新当前页面", closeTab: "关闭当前标签页", scrollTop: "回到页面顶部" } }
  ];
  const SEQUENCE_ACTIONS = Object.assign({}, ...SEQUENCE_GROUPS.map(group => group.actions));
  // The Douyin playback page owns a separate sequence namespace: its commands differ from
  // YouTube's, and a shared tree would have no room left for new prefixes. Every default starts
  // with ← or → and no sequence is a prefix of another, so typing narrows the list deterministically.
  const DOUYIN_SEQUENCE_GROUPS = [
    { id: "common", title: "常用", actions: {
      togglePlayback: "播放 / 暂停", seekBackward: "后退 5 秒", seekForward: "前进 5 秒",
      mute: "静音 / 取消静音", fullscreen: "全屏", pageFullscreen: "网页全屏" } },
    { id: "interact", title: "互动", actions: {
      like: "点赞", collect: "收藏", share: "分享", comments: "评论区", follow: "关注作者" } },
    { id: "pick", title: "选片", actions: {
      rail: "右侧推荐视频", nextVideo: "下一条视频", prevVideo: "上一条视频",
      pageDown: "向下翻页", pageUp: "向上翻页" } },
    { id: "nav", title: "导航", actions: {
      search: "搜索", guide: "左侧导航", home: "抖音精选", historyBack: "返回上一页", scrollTop: "回到顶部" } }
  ];
  const DOUYIN_SEQUENCE_ACTIONS = Object.assign({}, ...DOUYIN_SEQUENCE_GROUPS.map(group => group.actions));
  // Bilibili and Youku are playback pages with the same remote-facing actions (Bilibili adds
  // like/coin/favorite/share). They share one prefix-free catalog so the panel grammar and the
  // default tree stay identical; each site still saves its own copy of the keys.
  const VIDEO_SEQUENCE_GROUPS = [
    { id: "common", title: "常用", actions: {
      togglePlayback: "播放 / 暂停", seekBackward: "后退 5 秒", seekForward: "前进 5 秒",
      mute: "静音 / 取消静音", fullscreen: "全屏", pageFullscreen: "网页全屏",
      danmaku: "弹幕开关" } },
    { id: "interact", title: "互动", actions: {
      like: "点赞", coin: "投币", fav: "收藏", share: "分享", comments: "评论区" } },
    { id: "pick", title: "选片", actions: {
      rail: "右侧推荐视频", nextEpisode: "下一集", pageDown: "向下翻页", pageUp: "向上翻页" } },
    { id: "nav", title: "导航", actions: {
      search: "搜索", home: "返回首页", historyBack: "返回上一页", scrollTop: "回到顶部" } }
  ];
  const VIDEO_SEQUENCE_ACTIONS = Object.assign({}, ...VIDEO_SEQUENCE_GROUPS.map(group => group.actions));
  const PIN_LIMIT = 4;
  const pinKey = site => `remote:pins:${site}`;
  // The site controls the global entry gesture even on routes without a player.
  function videoSite(url) {
    const match = /^https:\/\/(?:www\.(youtube|douyin|bilibili)\.com|(?:www\.|v\.)?(youku)\.com)\//.exec(url);
    return match ? match[1] || match[2] : "";
  }
  function commandCatalog(site) {
    if (site === "youtube") return SEQUENCE_ACTIONS;
    if (site === "douyin") return DOUYIN_SEQUENCE_ACTIONS;
    if (site === "bilibili" || site === "youku") return VIDEO_SEQUENCE_ACTIONS;
    return {};
  }
  function normalizePins(site, value) {
    const catalog = commandCatalog(site);
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter(id => typeof id === "string" && Object.hasOwn(catalog, id)))].slice(0, PIN_LIMIT);
  }
  const legacySequences = {
    closeTab: ["ArrowDown", "ArrowRight"], reload: ["ArrowLeft", "ArrowRight"],
    home: ["ArrowUp", "ArrowUp"], search: ["ArrowUp", "ArrowRight"],
    historyBack: ["ArrowDown", "ArrowLeft"], togglePlayback: ["ArrowRight", "ArrowRight"],
    fullscreen: ["ArrowRight", "ArrowUp"], sidebar: ["ArrowRight", "ArrowDown"]
  };
  // A preset is upgraded as a whole, so new commands can reuse the space behind its prefixes.
  const previousSequences = {
    closeTab: ["ArrowLeft", "ArrowRight", "ArrowRight"], reload: ["ArrowLeft", "ArrowRight", "ArrowLeft"],
    home: ["ArrowLeft", "ArrowUp"], search: ["ArrowLeft", "ArrowLeft"],
    historyBack: ["ArrowRight", "ArrowLeft"], togglePlayback: ["ArrowRight", "ArrowRight"],
    fullscreen: ["ArrowRight", "ArrowUp"], sidebar: ["ArrowRight", "ArrowDown"],
    mute: ["ArrowLeft", "ArrowDown", "ArrowLeft"], captions: ["ArrowLeft", "ArrowDown", "ArrowRight"],
    theater: ["ArrowLeft", "ArrowDown", "ArrowUp"], playerSettings: ["ArrowLeft", "ArrowDown", "ArrowDown"],
    guide: ["ArrowLeft", "ArrowRight", "ArrowUp"], toggleGuide: ["ArrowLeft", "ArrowRight", "ArrowDown"]
  };
  const videoSequencePreset = {
    togglePlayback: ["ArrowRight", "ArrowRight"], seekBackward: ["ArrowLeft", "ArrowLeft"],
    seekForward: ["ArrowRight", "ArrowLeft"], mute: ["ArrowLeft", "ArrowDown"],
    fullscreen: ["ArrowRight", "ArrowUp", "ArrowLeft"], pageFullscreen: ["ArrowRight", "ArrowUp", "ArrowRight"],
    danmaku: ["ArrowRight", "ArrowDown", "ArrowLeft"],
    like: ["ArrowRight", "ArrowUp", "ArrowUp"], coin: ["ArrowRight", "ArrowUp", "ArrowDown"],
    fav: ["ArrowLeft", "ArrowUp", "ArrowLeft"], share: ["ArrowLeft", "ArrowUp", "ArrowRight"],
    comments: ["ArrowLeft", "ArrowUp", "ArrowUp"], rail: ["ArrowLeft", "ArrowUp", "ArrowDown"],
    nextEpisode: ["ArrowRight", "ArrowDown", "ArrowRight"],
    pageDown: ["ArrowRight", "ArrowDown", "ArrowUp"], pageUp: ["ArrowRight", "ArrowDown", "ArrowDown"],
    search: ["ArrowLeft", "ArrowRight", "ArrowLeft"], home: ["ArrowLeft", "ArrowRight", "ArrowRight"],
    historyBack: ["ArrowLeft", "ArrowRight", "ArrowUp"], scrollTop: ["ArrowLeft", "ArrowRight", "ArrowDown"]
  };
  const defaults = {
    enabled: true, showStatus: true, doubleInterval: 400,
    bindings: { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", confirm: "Enter",
      back: "Escape", home: "Alt+Shift+KeyH", search: "Alt+Shift+KeyS", guide: "Alt+Shift+KeyG", toggleGuide: "Alt+Shift+KeyN",
      sidebar: "Alt+Shift+KeyY", player: "Alt+Shift+KeyP",
      togglePlayback: "Alt+Shift+KeyK", fullscreen: "Alt+Shift+KeyF", restorePlayback: "Alt+Shift+KeyR", historyBack: "Alt+Shift+KeyB",
      browser: "Enter", focusMode: "", focusInput: "", browserClose: "" },
    doubles: { search: "ArrowUp", sidebar: "ArrowDown", player: "", togglePlayback: "", fullscreen: "",
      shortsComments: "ArrowRight", shortsCloseComments: "ArrowLeft", shortsLike: "ArrowUp" },
    sequences: {
      closeTab: ["ArrowLeft", "ArrowRight", "ArrowRight", "ArrowRight"], reload: ["ArrowLeft", "ArrowRight", "ArrowLeft"],
      home: ["ArrowLeft", "ArrowUp"], search: ["ArrowLeft", "ArrowLeft"],
      historyBack: ["ArrowRight", "ArrowLeft"], togglePlayback: ["ArrowRight", "ArrowRight"],
      fullscreen: ["ArrowRight", "ArrowUp"], sidebar: ["ArrowRight", "ArrowDown"],
      mute: ["ArrowLeft", "ArrowDown", "ArrowLeft"], captions: ["ArrowLeft", "ArrowDown", "ArrowRight"],
      theater: ["ArrowLeft", "ArrowDown", "ArrowUp"], playerSettings: ["ArrowLeft", "ArrowDown", "ArrowDown"],
      guide: ["ArrowLeft", "ArrowRight", "ArrowUp"], toggleGuide: ["ArrowLeft", "ArrowRight", "ArrowDown"],
      pipComments: ["ArrowLeft", "ArrowRight", "ArrowRight", "ArrowLeft"],
      restorePlayback: ["ArrowLeft", "ArrowRight", "ArrowRight", "ArrowUp"],
      scrollTop: ["ArrowLeft", "ArrowRight", "ArrowRight", "ArrowDown"]
    },
    douyinSequences: {
      togglePlayback: ["ArrowRight", "ArrowRight"], seekBackward: ["ArrowLeft", "ArrowLeft"],
      seekForward: ["ArrowRight", "ArrowLeft"], mute: ["ArrowLeft", "ArrowDown"],
      fullscreen: ["ArrowRight", "ArrowUp", "ArrowLeft"], pageFullscreen: ["ArrowRight", "ArrowUp", "ArrowRight"],
      like: ["ArrowRight", "ArrowUp", "ArrowUp"], collect: ["ArrowRight", "ArrowUp", "ArrowDown"],
      share: ["ArrowLeft", "ArrowUp", "ArrowLeft"], comments: ["ArrowLeft", "ArrowUp", "ArrowRight"],
      follow: ["ArrowLeft", "ArrowUp", "ArrowUp"], rail: ["ArrowLeft", "ArrowUp", "ArrowDown"],
      nextVideo: ["ArrowRight", "ArrowDown", "ArrowLeft"], prevVideo: ["ArrowRight", "ArrowDown", "ArrowRight"],
      pageDown: ["ArrowRight", "ArrowDown", "ArrowUp"], pageUp: ["ArrowRight", "ArrowDown", "ArrowDown"],
      search: ["ArrowLeft", "ArrowRight", "ArrowLeft"], home: ["ArrowLeft", "ArrowRight", "ArrowRight"],
      // Every branch under ← is already a complete command, so the guide entry hangs off the
      // nav branch (← → …) and uses a letter instead of a fourth arrow.
      guide: ["ArrowLeft", "ArrowRight", "KeyG"],
      historyBack: ["ArrowLeft", "ArrowRight", "ArrowUp"], scrollTop: ["ArrowLeft", "ArrowRight", "ArrowDown"]
    },
    bilibiliSequences: { ...videoSequencePreset },
    youkuSequences: { ...videoSequencePreset }
  };
  const cloneDefaults = () => JSON.parse(JSON.stringify(defaults));
  const canonicalChord = value => typeof value === "string" ? value.replace(/(^|\+)(Return|NumpadEnter)$/, "$1Enter") : value;
  function chord(event) {
    if (["Shift", "Control", "Alt", "Meta", "AltGraph", "Process", "Dead"].includes(event.key)) return "";
    const unknown = value => !value || value === "Unidentified";
    const enter = [event.key, event.code].some(value => ["Enter", "Return", "NumpadEnter"].includes(value)) ||
      unknown(event.key) && unknown(event.code) && (event.keyCode === 13 || event.which === 13);
    let code = enter ? "Enter" : unknown(event.code) ? event.key : event.code;
    if (code === " ") code = "Space";
    if (/^[a-z]$/i.test(code)) code = `Key${code.toUpperCase()}`;
    if (/^\d$/.test(code)) code = `Digit${code}`;
    if (unknown(code)) return "";
    return [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta", code].filter(Boolean).join("+");
  }
  function label(value) {
    return value ? value.replace(/Key([A-Z])/g, "$1").replace(/Digit(\d)/g, "$1")
      .replace("ArrowUp", "↑").replace("ArrowDown", "↓").replace("ArrowLeft", "←").replace("ArrowRight", "→").replace("Escape", "Esc") : "未绑定";
  }
  const validChord = (value) => typeof value === "string" && /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?[A-Za-z0-9]+$/.test(value);
  const reservedChord = (value) => /^(Ctrl|Meta)\+(?:Shift\+)?(Key[LNTRW]|Tab)$/.test(value) || value === "Alt+F4";
  function candidatesIn(catalog, sequences, prefix) {
    const candidates = Object.keys(catalog).filter(action => sequences[action]?.length &&
      prefix.every((key, index) => sequences[action][index] === key))
      .map(action => ({ action, keys: sequences[action] }));
    return { candidates, action: candidates.find(item => item.keys.length === prefix.length)?.action || null };
  }
  function sequenceCandidates(sequences, prefix) {
    return candidatesIn(SEQUENCE_ACTIONS, sequences, prefix);
  }
  function douyinSequenceCandidates(sequences, prefix) {
    return candidatesIn(DOUYIN_SEQUENCE_ACTIONS, sequences, prefix);
  }
  function videoSequenceCandidates(sequences, prefix) {
    return candidatesIn(VIDEO_SEQUENCE_ACTIONS, sequences, prefix);
  }
  function validateSequenceMap(map, catalog, back) {
    const list = [];
    for (const action of Object.keys(catalog)) {
      const keys = map?.[action];
      if (!Array.isArray(keys) || keys.length && (keys.length < 2 || keys.length > 4) || keys.some(key => !validChord(key)))
        return { error: `「${catalog[action]}」需要录制 2–4 个按键，或清空以禁用`, list };
      if (!keys.length) continue;
      if (keys.some(key => ["Escape", "Backspace", back].includes(key))) return { error: "复合键不能使用返回键、Esc 或 Backspace", list };
      if (keys.some(reservedChord)) return { error: "复合键不能使用浏览器或系统保留快捷键", list };
      if (list.some(other => keys.every((key, index) => other[index] === key) || other.every((key, index) => keys[index] === key)))
        return { error: "复合键存在重复或前缀冲突，请修改按键顺序", list };
      list.push(keys);
    }
    return { error: "", list };
  }
  function validate(settings) {
    if (!settings || typeof settings.enabled !== "boolean" || typeof settings.showStatus !== "boolean") return "设置格式不正确";
    if (!Number.isInteger(settings.doubleInterval) || settings.doubleInterval < 200 || settings.doubleInterval > 1000) return "双击间隔应为 200–1000 毫秒";
    const used = new Map();
    for (const action of Object.keys(ACTIONS)) {
      const value = settings.bindings?.[action];
      if (typeof value !== "string" || (value && !validChord(value))) return `请重新录制「${ACTIONS[action]}」`;
      if (!value) continue;
      if (used.has(value)) {
        // The browser entry deliberately shares the confirm key: a double tap enters the mode on
        // ordinary pages, and a third tap is needed on supported video sites, where the confirm
        // key also drives selection and playback panels.
        const other = used.get(value);
        if (!(action === "browser" && other === "confirm")) return `「${ACTIONS[action]}」与「${ACTIONS[other]}」使用了同一个按键`;
        continue;
      }
      if (reservedChord(value)) return `${label(value)} 是浏览器或系统保留快捷键`;
      used.set(value, action);
    }
    for (const actions of [DOUBLE_ACTIONS, SHORTS_DOUBLE_ACTIONS]) {
      const doubles = new Set();
      for (const action of actions) {
        const value = settings.doubles?.[action];
        if (typeof value !== "string" || (value && !validChord(value))) return "请重新录制双击按键";
        if (!value) continue;
        if (doubles.has(value)) return "两个双击操作不能使用同一个按键";
        const single = used.get(value);
        if (single && !["up", "down", "left", "right"].includes(single)) return "双击按键只能与方向操作共用，避免重复确认或返回";
        doubles.add(value);
      }
    }
    // The two pages have separate namespaces, so conflicts are checked per map.
    const youtube = validateSequenceMap(settings.sequences, SEQUENCE_ACTIONS, settings.bindings.back);
    if (youtube.error) return youtube.error;
    const douyin = validateSequenceMap(settings.douyinSequences, DOUYIN_SEQUENCE_ACTIONS, settings.bindings.back);
    if (douyin.error) return douyin.error;
    const bilibili = validateSequenceMap(settings.bilibiliSequences, VIDEO_SEQUENCE_ACTIONS, settings.bindings.back);
    if (bilibili.error) return bilibili.error;
    const youku = validateSequenceMap(settings.youkuSequences, VIDEO_SEQUENCE_ACTIONS, settings.bindings.back);
    if (youku.error) return youku.error;
    if (![youtube, douyin, bilibili, youku].some(map => map.list.length)) return "请至少保留一条有效复合键";
    return "";
  }
  function normalize(value) {
    if (!value || typeof value !== "object") return cloneDefaults();
    const normalizeGroup = group => Object.fromEntries(Object.entries(group || {}).map(([action, keys]) =>
      [action, Array.isArray(keys) ? keys.map(canonicalChord) : canonicalChord(keys)]));
    const settings = { ...value, bindings: normalizeGroup(value.bindings), doubles: normalizeGroup(value.doubles) };
    if (Object.hasOwn(value, "sequences")) {
      settings.sequences = normalizeGroup(value.sequences);
      // Upgrade an untouched preset as a whole so that custom sequences never acquire prefix conflicts.
      const presetMatches = preset => Object.keys(preset).every(action => {
        const keys = settings.sequences[action];
        return Array.isArray(keys) && (!keys.length || JSON.stringify(keys) === JSON.stringify(preset[action]));
      }) && Object.entries(settings.sequences).every(([action, keys]) => Object.hasOwn(preset, action) ||
        Array.isArray(keys) && (!keys.length || JSON.stringify(keys) === JSON.stringify(defaults.sequences[action])));
      if (presetMatches(legacySequences) || presetMatches(previousSequences)) {
        for (const action of Object.keys(SEQUENCE_ACTIONS)) {
          if (!Object.hasOwn(settings.sequences, action) || settings.sequences[action].length) settings.sequences[action] = [...defaults.sequences[action]];
          if (settings.sequences[action].includes(settings.bindings.back)) settings.sequences[action] = [];
        }
      }
      // Add new commands without overwriting custom or disabled sequences. Conflicting presets stay disabled.
      for (const action of Object.keys(SEQUENCE_ACTIONS)) {
        if (Object.hasOwn(settings.sequences, action)) continue;
        const keys = defaults.sequences[action];
        const conflict = keys.includes(settings.bindings.back) || Object.values(settings.sequences).some(other =>
          Array.isArray(other) && other.length && (keys.every((key, i) => other[i] === key) || other.every((key, i) => keys[i] === key)));
        settings.sequences[action] = conflict ? [] : [...keys];
      }
    }
    for (const action of ["home", "guide", "toggleGuide", "restorePlayback", "browser",
      "focusMode", "focusInput", "browserClose"]) {
      if (Object.hasOwn(settings.bindings, action)) continue;
      const shortcut = defaults.bindings[action];
      const used = [...Object.values(settings.bindings), ...Object.values(settings.doubles || {})];
      // The browser entry is allowed to share the confirm key; everything else stays unbound when
      // its default is already taken.
      const shared = action === "browser" && shortcut === settings.bindings.confirm;
      settings.bindings[action] = used.includes(shortcut) && !shared ? "" : shortcut;
    }
    // Shorts doubles were added later. Keep existing remotes working and leave a default unbound
    // when it would collide with another double on the same page or a non-directional single key.
    for (const action of [...DOUBLE_ACTIONS, ...SHORTS_DOUBLE_ACTIONS]) {
      if (Object.hasOwn(settings.doubles, action)) continue;
      const shortcut = defaults.doubles[action];
      const group = SHORTS_DOUBLE_ACTIONS.includes(action) ? SHORTS_DOUBLE_ACTIONS : DOUBLE_ACTIONS;
      const used = group.filter(name => Object.hasOwn(settings.doubles, name)).map(name => settings.doubles[name]);
      const single = shortcut && Object.keys(ACTIONS).find(name => settings.bindings[name] === shortcut);
      const directional = single && ["up", "down", "left", "right"].includes(single);
      settings.doubles[action] = shortcut && used.includes(shortcut) || single && !directional ? "" : shortcut;
    }
    if (!Object.hasOwn(settings, "sequences")) {
      settings.sequences = cloneDefaults().sequences;
      // Old remotes may use an arrow as Back. Keep that mapping and avoid creating reserved sequences.
      for (const action of Object.keys(SEQUENCE_ACTIONS)) {
        if (settings.sequences[action].includes(settings.bindings.back)) settings.sequences[action] = [];
      }
    }
    // Playback-page sequence maps were added later. Seed each one on upgrade and never overwrite
    // existing entries; a command whose preset conflicts with the current Back key stays disabled.
    function seedSequenceMap(key, catalog) {
      const target = settings[key] = normalizeGroup(value[key]);
      // An arrow used as Back makes any sequence containing it unreachable; disable just those.
      for (const [action, keys] of Object.entries(target)) {
        if (Array.isArray(keys) && keys.includes(settings.bindings.back)) target[action] = [];
      }
      for (const action of Object.keys(catalog)) {
        if (Object.hasOwn(target, action)) continue;
        const keys = defaults[key][action];
        const conflict = keys.includes(settings.bindings.back) || Object.values(target).some(other =>
          Array.isArray(other) && other.length && (keys.every((key, i) => other[i] === key) || other.every((key, i) => keys[i] === key)));
        target[action] = conflict ? [] : [...keys];
      }
      return target;
    }
    seedSequenceMap("douyinSequences", DOUYIN_SEQUENCE_ACTIONS);
    seedSequenceMap("bilibiliSequences", VIDEO_SEQUENCE_ACTIONS);
    seedSequenceMap("youkuSequences", VIDEO_SEQUENCE_ACTIONS);
    return validate(settings) ? cloneDefaults() : JSON.parse(JSON.stringify(settings));
  }
  function resolve(settings, value) { return Object.keys(ACTIONS).find((action) => settings.bindings[action] === value && value) || null; }
  function createMatcher() {
    let previous = null;
    return {
      reset() { previous = null; },
      match(event, settings, region, page = "watch") {
        const value = chord(event);
        let action = resolve(settings, value);
        const shorts = page === "shorts";
        const doubles = shorts ? SHORTS_DOUBLE_ACTIONS : DOUBLE_ACTIONS;
        const doubleRegion = region === "player" || (shorts && region === "shortsComments");
        // ↑↓ browse the comment list; a quick second tap must not like the video behind it.
        const doubleAction = doubleRegion && doubles.find((name) =>
          settings.doubles[name] === value && value && !(shorts && region === "shortsComments" && name === "shortsLike"));
        if (!doubleAction) previous = null;
        else if (!event.repeat) {
          if (previous?.value === value && event.timeStamp >= previous.time && event.timeStamp - previous.time <= settings.doubleInterval) {
            previous = null;
            return doubleAction;
          }
          previous = { value, time: event.timeStamp };
        }
        if (event.repeat && !["up", "down", "left", "right"].includes(action)) action = null;
        return action;
      }
    };
  }
  // A press-and-release tap count. Unlike createMatcher() this is not region bound: it drives
  // global mode entry, ignores held keys and restarts when taps fall outside the interval.
  function createTapCounter() {
    let pending = null;
    return {
      reset() { pending = null; },
      press(event, interval) {
        if (event.repeat) return 0;
        const time = Number(event.timeStamp) || 0;
        pending = pending !== null && time >= pending.time && time - pending.time <= interval
          ? { count: pending.count + 1, time } : { count: 1, time };
        return pending.count;
      },
      get count() { return pending ? pending.count : 0; },
      get waiting() { return pending !== null; }
    };
  }
  const FAVORITES_KEY = "remoteFavorites";
  const SYSTEM_MAP_KEY = "remoteSystemMap";
  const SYSTEM_LIMITS = { profiles: 8, bindings: 32 };
  // One-click profiles for the Windows helper. Targets follow each app's own shortcuts and stay
  // editable, because vendors rename them between versions.
  const SYSTEM_PRESETS = [{
    id: "douyin", label: "抖音电脑版",
    profile: {
      name: "抖音电脑版", process: "douyin.exe", title: "", enabled: true,
      bindings: [
        { source: "Enter", target: "Space" },
        { source: "Home", target: "KeyZ" },
        { source: "PageUp", target: "ArrowUp" },
        { source: "PageDown", target: "ArrowDown" }
      ]
    }
  }];
  const SYSTEM_MODIFIERS = ["Ctrl", "Alt", "Shift", "Meta"];
  // KeyboardEvent.code names understood by the Windows helper. Keep this list in sync with
  // VkFromCode() in native/RemoteKeysBridge.ps1.
  const SYSTEM_KEYS = [
    "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Space", "Tab",
    "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown",
    ...Array.from({ length: 26 }, (_, i) => `Key${String.fromCharCode(65 + i)}`),
    ...Array.from({ length: 10 }, (_, i) => `Digit${i}`),
    ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
    "Backquote", "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash",
    "Semicolon", "Quote", "Comma", "Period", "Slash",
    "CapsLock", "NumLock", "ScrollLock", "PrintScreen", "Pause",
    ...Array.from({ length: 10 }, (_, i) => `Numpad${i}`),
    "NumpadMultiply", "NumpadAdd", "NumpadSubtract", "NumpadDecimal", "NumpadDivide",
    "AudioVolumeMute", "AudioVolumeDown", "AudioVolumeUp",
    "MediaTrackNext", "MediaTrackPrevious", "MediaStop", "MediaPlayPause",
    "BrowserBack", "BrowserForward", "BrowserRefresh", "BrowserStop",
    "BrowserSearch", "BrowserFavorites", "BrowserHome"
  ];
  const SYSTEM_KEY_LOOKUP = new Map(SYSTEM_KEYS.map(key => [key.toLowerCase(), key]));
  const SYSTEM_ALIASES = {
    return: "Enter", enter: "Enter", esc: "Escape", spacebar: "Space",
    pgup: "PageUp", pgdn: "PageDown", del: "Delete", ins: "Insert",
    up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight",
    "↑": "ArrowUp", "↓": "ArrowDown", "←": "ArrowLeft", "→": "ArrowRight",
    control: "Ctrl", ctrl: "Ctrl", alt: "Alt", option: "Alt", shift: "Shift",
    win: "Meta", windows: "Meta", meta: "Meta", cmd: "Meta", super: "Meta",
    volumeup: "AudioVolumeUp", volumedown: "AudioVolumeDown", volumemute: "AudioVolumeMute",
    mute: "AudioVolumeMute", playpause: "MediaPlayPause", nexttrack: "MediaTrackNext",
    prevtrack: "MediaTrackPrevious", previous: "MediaTrackPrevious", next: "MediaTrackNext", stop: "MediaStop"
  };
  const SYSTEM_LABELS = {
    Space: "空格", Backspace: "退格", Delete: "Delete", Insert: "Insert", Home: "Home", End: "End",
    PageUp: "Page Up", PageDown: "Page Down", CapsLock: "Caps Lock", NumLock: "Num Lock",
    ScrollLock: "Scroll Lock", PrintScreen: "Print Screen", Pause: "Pause",
    Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]",
    Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
    AudioVolumeMute: "音量静音", AudioVolumeDown: "音量−", AudioVolumeUp: "音量+",
    MediaTrackNext: "下一曲", MediaTrackPrevious: "上一曲", MediaStop: "停止",
    MediaPlayPause: "播放/暂停", BrowserBack: "浏览器后退", BrowserForward: "浏览器前进",
    BrowserRefresh: "刷新", BrowserStop: "停止加载", BrowserSearch: "浏览器搜索",
    BrowserFavorites: "收藏夹", BrowserHome: "浏览器主页",
    NumpadMultiply: "小键盘 *", NumpadAdd: "小键盘 +", NumpadSubtract: "小键盘 −",
    NumpadDecimal: "小键盘 .", NumpadDivide: "小键盘 /"
  };
  const BROWSER_GROUPS = [
    { id: "common", title: "常用", items: [
      { id: "previousRecent", title: "返回上个标签" },
      { id: "googleSearch", title: "谷歌搜索", hint: "输入关键词" },
      { id: "scroll", title: "滚动网页" },
      { id: "input", title: "选择输入框" }, { id: "focus", title: "网页焦点模式" },
      { id: "restore", title: "恢复上次关闭" }] },
    { id: "sites", title: "网站", items: [] },
    { id: "tabs", title: "标签", items: [] },
    { id: "page", title: "页面", items: [
      { id: "scroll", title: "滚动网页" }, { id: "scrollTop", title: "回到顶部" },
      { id: "scrollBottom", title: "到底部" }, { id: "reload", title: "刷新当前页面" },
      { id: "close", title: "关闭当前标签页" }] }
  ];
  function safeWebUrl(value) {
    if (typeof value !== "string" || value.length > 4096) return "";
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
    } catch (_) { return ""; }
  }
  function safeIconUrl(value) {
    if (typeof value !== "string" || value.length > 2048) return "";
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
    } catch (_) { return ""; }
  }
  // Saved page icon first, then the site's conventional /favicon.ico. Callers fall back to a letter badge on load errors.
  function faviconUrl(item) {
    const saved = safeIconUrl(item?.icon);
    if (saved) return saved;
    const page = safeWebUrl(item?.url);
    return page ? `${new URL(page).origin}/favicon.ico` : "";
  }
  function iconLetter(title) {
    return (Array.from(String(title || "").trim())[0] || "•").toUpperCase();
  }
  // With `optional`, nothing is shown (and no space is reserved) until the image has actually loaded.
  function buildIcon(doc, src, title, { optional = false } = {}) {
    const badge = doc.createElement("span");
    badge.setAttribute("aria-hidden", "true");
    badge.className = "fav-icon";
    Object.assign(badge.style, { position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center",
      flex: "0 0 auto", width: "20px", height: "20px", borderRadius: "5px", overflow: "hidden", boxSizing: "border-box",
      background: "rgba(120,130,150,.2)", color: "inherit", font: "600 11px/1 system-ui,sans-serif" });
    if (!optional) badge.textContent = iconLetter(title);
    else badge.style.display = "none";
    const safe = safeIconUrl(src);
    if (safe) {
      const img = doc.createElement("img");
      img.alt = ""; img.referrerPolicy = "no-referrer"; img.decoding = "async"; img.draggable = false;
      img.src = safe;
      Object.assign(img.style, { position: "absolute", inset: "0", width: "100%", height: "100%", objectFit: "contain", background: "#fff" });
      if (optional) {
        img.addEventListener("load", () => { if (img.naturalWidth > 0) badge.style.display = "inline-flex"; else badge.remove(); });
        img.addEventListener("error", () => badge.remove());
      } else img.addEventListener("error", () => img.remove());
      badge.append(img);
    }
    return badge;
  }
  function normalizeFavorites(value) {
    if (!Array.isArray(value)) return [];
    const result = [], urls = new Set(), ids = new Set();
    for (const item of value) {
      const url = safeWebUrl(item?.url);
      if (!url || urls.has(url)) continue;
      let id = typeof item.id === "string" && /^[a-zA-Z0-9_-]{1,60}$/.test(item.id) ? item.id : `site-${result.length + 1}`;
      let suffix = 0;
      while (ids.has(id)) id = `site-${result.length + 1}-${++suffix}`;
      const title = typeof item.title === "string" ? item.title.trim().slice(0, 80) : "";
      const icon = safeIconUrl(item.icon);
      result.push(icon ? { id, title: title || new URL(url).hostname, url, icon } : { id, title: title || new URL(url).hostname, url });
      urls.add(url); ids.add(id);
      if (result.length === 8) break;
    }
    return result;
  }
  function canonicalSystemToken(value) {
    const text = String(value || "").trim();
    if (!text) return "";
    const named = SYSTEM_KEY_LOOKUP.get(text.toLowerCase()) || SYSTEM_ALIASES[text.toLowerCase()];
    if (named) return named;
    if (/^[a-z]$/i.test(text)) return `Key${text.toUpperCase()}`;
    if (/^\d$/.test(text)) return `Digit${text}`;
    if (/^f([1-9]|1\d|2[0-4])$/i.test(text)) return text.toUpperCase();
    const numpad = /^numpad([0-9])$/i.exec(text);
    if (numpad) return `Numpad${numpad[1]}`;
    const numpadNamed = /^numpad(add|subtract|multiply|divide|decimal)$/i.exec(text);
    if (numpadNamed) return "Numpad" + numpadNamed[1][0].toUpperCase() + numpadNamed[1].slice(1).toLowerCase();
    return "";
  }
  // "ctrl + shift + s" -> "Ctrl+Shift+KeyS"; unknown tokens make the whole chord invalid.
  function normalizeSystemChord(value) {
    if (typeof value !== "string") return "";
    const parts = value.trim().replace(/\s*\+\s*/g, "+").split("+").filter(Boolean);
    if (!parts.length) return "";
    const key = canonicalSystemToken(parts.pop());
    if (!key || SYSTEM_MODIFIERS.includes(key)) return "";
    const mods = [];
    for (const part of parts) {
      const mod = canonicalSystemToken(part);
      if (!SYSTEM_MODIFIERS.includes(mod)) return "";
      if (!mods.includes(mod)) mods.push(mod);
    }
    mods.sort((a, b) => SYSTEM_MODIFIERS.indexOf(a) - SYSTEM_MODIFIERS.indexOf(b));
    return [...mods, key].join("+");
  }
  function validSystemSource(value) {
    const normalized = normalizeSystemChord(value);
    return !!normalized && SYSTEM_KEYS.includes(normalized);
  }
  function validSystemTarget(value) {
    const normalized = normalizeSystemChord(value);
    if (!normalized) return false;
    const parts = normalized.split("+");
    return SYSTEM_KEYS.includes(parts[parts.length - 1]) && parts.slice(0, -1).every(mod => SYSTEM_MODIFIERS.includes(mod));
  }
  function systemLabel(value) {
    const normalized = normalizeSystemChord(value);
    if (!normalized) return String(value || "").trim() || "未录制";
    return normalized.split("+").map(part => SYSTEM_LABELS[part] || label(part)).join(" + ");
  }
  // Returns a fresh copy so callers can assign their own ids without mutating the preset.
  function systemPreset(id) {
    const preset = SYSTEM_PRESETS.find(item => item.id === id);
    return preset ? JSON.parse(JSON.stringify(preset.profile)) : null;
  }
  function normalizeSystemMap(value) {
    const source = value && typeof value === "object" ? value : {};
    const profiles = [], ids = new Set();
    for (const item of (Array.isArray(source.profiles) ? source.profiles : []).slice(0, SYSTEM_LIMITS.profiles)) {
      if (!item || typeof item !== "object") continue;
      let id = typeof item.id === "string" && /^[a-zA-Z0-9_-]{1,60}$/.test(item.id) ? item.id : `system-${profiles.length + 1}`;
      let suffix = 0;
      while (ids.has(id)) id = `system-${profiles.length + 1}-${++suffix}`;
      ids.add(id);
      const bindings = [], bindingIds = new Set();
      for (const row of (Array.isArray(item.bindings) ? item.bindings : []).slice(0, SYSTEM_LIMITS.bindings)) {
        if (!row || typeof row !== "object") continue;
        let bid = typeof row.id === "string" && /^[a-zA-Z0-9_-]{1,60}$/.test(row.id) ? row.id : `keys-${bindings.length + 1}`;
        let rowSuffix = 0;
        while (bindingIds.has(bid)) bid = `keys-${bindings.length + 1}-${++rowSuffix}`;
        bindingIds.add(bid);
        const rawSource = typeof row.source === "string" ? row.source.trim().slice(0, 80) : "";
        const rawTarget = typeof row.target === "string" ? row.target.trim().replace(/\s+/g, " ").slice(0, 80) : "";
        bindings.push({
          id: bid,
          source: validSystemSource(rawSource) ? normalizeSystemChord(rawSource) : rawSource,
          target: validSystemTarget(rawTarget) ? normalizeSystemChord(rawTarget) : rawTarget
        });
      }
      profiles.push({
        id,
        name: typeof item.name === "string" ? item.name.trim().slice(0, 80) : "",
        process: typeof item.process === "string" ? item.process.trim().slice(0, 260) : "",
        title: typeof item.title === "string" ? item.title.trim().slice(0, 200) : "",
        enabled: item.enabled !== false,
        bindings
      });
    }
    return { enabled: source.enabled !== false, profiles };
  }
  function validateSystemMap(value) {
    const rawProfiles = value && typeof value === "object" && Array.isArray(value.profiles) ? value.profiles : [];
    if (rawProfiles.length > SYSTEM_LIMITS.profiles) return `最多添加 ${SYSTEM_LIMITS.profiles} 个软件配置`;
    for (const raw of rawProfiles) {
      if (Array.isArray(raw?.bindings) && raw.bindings.length > SYSTEM_LIMITS.bindings) {
        return `每个软件最多 ${SYSTEM_LIMITS.bindings} 条按键映射`;
      }
    }
    const map = normalizeSystemMap(value);
    let globals = 0;
    for (let i = 0; i < map.profiles.length; i++) {
      const profile = map.profiles[i];
      const name = profile.name || profile.process || profile.title || `配置 ${i + 1}`;
      if (!profile.process && !profile.title) {
        globals++;
        if (globals > 1) return "只能有一个全局配置（进程名和窗口标题都留空）";
      }
      if (profile.process && /[*?"<>|\u0000-\u001f]/.test(profile.process)) return `「${name}」的进程名包含无效字符`;
      const sources = new Set();
      for (const row of profile.bindings) {
        const source = normalizeSystemChord(row.source);
        const target = normalizeSystemChord(row.target);
        if (!row.source && !row.target) continue;
        if (!row.source) return `「${name}」有一行缺少遥控按键`;
        if (!row.target) return `「${name}」有一行缺少目标快捷键`;
        if (!validSystemSource(source)) return `「${name}」的遥控按键「${systemLabel(row.source)}」不受支持`;
        if (!validSystemTarget(target)) return `「${name}」的目标快捷键「${row.target}」不受支持`;
        if (source === target) return `「${name}」中的 ${systemLabel(source)} 不能映射到自身`;
        if (sources.has(source)) return `「${name}」中遥控按键重复：${systemLabel(source)}`;
        sources.add(source);
      }
    }
    return "";
  }
  function systemMapConfig(value) {
    const map = normalizeSystemMap(value);
    return {
      version: 1,
      generatedAt: new Date().toISOString(),
      enabled: map.enabled,
      profiles: map.profiles.filter(profile => profile.enabled).map(profile => ({
        name: profile.name,
        process: profile.process,
        title: profile.title,
        bindings: profile.bindings
          .map(row => ({ source: normalizeSystemChord(row.source), target: normalizeSystemChord(row.target) }))
          .filter(row => row.source && row.target)
      })).filter(profile => profile.bindings.length > 0)
    };
  }
  function systemMapConfigJson(value) {
    return JSON.stringify(systemMapConfig(value), null, 2);
  }

  // ---- Liquid Glass ----
  // The command panel, the browser menu and the status pill share one material, one pair of springs
  // and one list motion. They live in this file because sites that were already granted keep the
  // script list they were registered with. The service worker and Node load it as well, so the DOM
  // is only touched inside functions.
  const SLIDE = spring(.27, .72), ENTER = spring(.36, .78);
  const HELD = { duration: 110, easing: "cubic-bezier(.2,.7,.3,1)" };
  const LEAVE = 180;
  const SVG = "http://www.w3.org/2000/svg";
  // Single-stroke illustrations inherit the row's foreground, including forced colors.
  const GLYPHS = {
    togglePlayback: "M3 5l9 7-9 7zM16 5v14m5-14v14",
    mute: "M3 9h4l6-5v16l-6-5H3zM17 10l5 5m0-5-5 5",
    seekBackward: "M9 4L4 9l5 5M4 9h10a6 6 0 010 12h-3",
    seekForward: "M15 4l5 5-5 5m5-5H10a6 6 0 000 12h3",
    captions: "M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2zM6 11h3m4 0h5M6 15h6m3 0h3",
    fullscreen: "M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6",
    pageFullscreen: "M3 4h18v16H3zM3 9h18M6 6.5h.5",
    theater: "M2 5h20v14H2zM2 8h20M2 16h20",
    pipComments: "M20 10V4H3v14h6m3-5h10v8H12z",
    restorePlayback: "M3 10a9 9 0 119 11 9 9 0 01-8-5M3 4v6h6m1-2 6 4-6 4z",
    playerSettings: "M3 6h4m4 0h10M3 12h10m4 0h4M3 18h5m4 0h9M7 4v4h4V4zM13 10v4h4v-4zM8 16v4h4v-4z",
    historyBack: "M10 5l-7 7 7 7M4 12h17",
    search: "M18 10.5a7.5 7.5 0 11-15 0 7.5 7.5 0 0115 0zM16 16l5 5",
    sidebar: "M3 4h18v16H3zM14 4v16m3-12h1m-1 4h1m-1 4h1",
    home: "M3 10l9-7 9 7v10h-6v-7H9v7H3z",
    guide: "M3 4h18v16H3zM10 4v16M6 8h1m-1 4h1m-1 4h1",
    toggleGuide: "M3 5h18M3 12h9M3 19h18m-5-10 4 3-4 3",
    reload: "M20 9a8.5 8.5 0 10.2 6M21 3v7h-7",
    closeTab: "M3 4h18v16H3zM9 9l6 6m0-6-6 6",
    scrollTop: "M4 4h16M5 14l7-6 7 6M12 9v12",
    scrollBottom: "M4 20h16M5 10l7 6 7-6M12 15V3",
    star: "M12 2l3 6.5 7 .9-5.2 5 1.4 7-6.2-3.5-6.2 3.5 1.4-7-5.2-5 7-.9z",
    like: "M12 21L4 13C-2 6 7 0 12 6c5-6 14 0 8 7z",
    coin: "M21 12a9 9 0 11-18 0 9 9 0 0118 0zM9 8l3 4 3-4m-6 5h6m-3-1v5",
    share: "M14 4l8 7-8 7v-4q-8-1-12 6Q3 8 14 8z",
    comments: "M4 4h16q2 0 2 2v9q0 2-2 2H10l-5 4v-4H4q-2 0-2-2V6q0-2 2-2zM7 9h10m-10 4h6",
    follow: "M12 7a4 4 0 11-8 0 4 4 0 018 0zM2 20q0-6 6-6t6 6m2-10h6m-3-3v6",
    danmaku: "M3 4h18v16H3zM6 9h5m4 0h3M9 14h9",
    nextVideo: "M4 5l11 7-11 7zM19 5v14",
    prevVideo: "M20 5L9 12l11 7zM5 5v14",
    pageUp: "M5 12l7-7 7 7M5 20l7-7 7 7",
    pageDown: "M5 4l7 7 7-7M5 12l7 7 7-7",
    checked: "M21 12a9 9 0 11-18 0 9 9 0 0118 0zM8 12l3 3 5-6",
    unchecked: "M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
    scroll: "M12 3v18M7 8l5-5 5 5M7 16l5 5 5-5",
    input: "M3 7h18v10H3zM7 10v4",
    focus: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M12 9v6m-3-3h6",
    restore: "M3 10a9 9 0 119 11 9 9 0 01-8-5M3 4v6h6"
  };
  Object.assign(GLYPHS, {
    collect: GLYPHS.star, fav: GLYPHS.star, favoriteCurrent: GLYPHS.star, removeFavorite: GLYPHS.closeTab,
    nextEpisode: GLYPHS.nextVideo, rail: GLYPHS.sidebar, close: GLYPHS.closeTab,
    previousRecent: GLYPHS.historyBack, googleSearch: GLYPHS.search
  });

  // Dark glass sits on video and dark pages, light glass on light pages. Only the outer shell bends
  // and blurs what is behind it; everything inside is a plain translucent fill.
  // The host lives in the page's own tree, where a rule as broad as `div{font-size:14px}` would win
  // over `:host`. Important declarations of a shadow tree beat every rule of the page instead.
  const GLASS_STYLE = `
    :host{all:initial!important;direction:ltr!important;display:block!important;position:fixed!important;
      z-index:2147483647!important;pointer-events:none!important;
      font:500 20px/1.4 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif!important;-webkit-font-smoothing:antialiased!important}
    :host([hidden]:not([data-leaving])),[hidden]{display:none!important}
    :host([data-leaving]){display:block!important}
    *{box-sizing:border-box}
    .optics{position:absolute;width:0;height:0}
    .glass{--ink:#fff;--soft:rgba(255,255,255,.93);--chip:rgba(255,255,255,.06);--line:rgba(255,255,255,.2);
      --next:#fff;--next-ink:#0a48a8;--solid:#1a1d2b;
      --tint:linear-gradient(160deg,rgba(255,255,255,.07),rgba(255,255,255,.01) 45%),rgba(28,30,44,.38);
      --optics:saturate(1.35) brightness(.56);
      --rim:linear-gradient(135deg,rgba(255,255,255,.9),rgba(255,255,255,.22) 26%,rgba(255,255,255,.07) 52%,rgba(255,255,255,.2) 78%,rgba(255,255,255,.62));
      --glow:inset 0 0 26px rgba(255,255,255,.09),inset 0 1px 1px rgba(255,255,255,.28);
      --cast:0 24px 70px rgba(0,0,0,.42),0 4px 16px rgba(0,0,0,.24);
      position:relative;isolation:isolate;color:var(--ink);color-scheme:dark;background:var(--tint);
      border-radius:calc(var(--radius)*1px);box-shadow:var(--cast),var(--glow);
      backdrop-filter:blur(5px) url(#shell) var(--optics)}
    .glass[data-tone=light]{--ink:#0b1424;--soft:rgba(11,20,36,.86);--chip:rgba(255,255,255,.66);--line:rgba(18,40,82,.13);
      --next:#075dcc;--next-ink:#fff;--solid:#f4f7fd;
      --tint:rgba(247,250,255,.56);
      --optics:saturate(1.6) contrast(.78) brightness(1.18);
      --rim:linear-gradient(135deg,#fff,rgba(255,255,255,.6) 30%,rgba(255,255,255,.25) 55%,rgba(255,255,255,.95));
      --glow:inset 0 0 26px rgba(255,255,255,.55),inset 0 1px 1px #fff;
      --cast:0 24px 64px rgba(20,38,74,.26),0 3px 12px rgba(20,38,74,.12);color-scheme:light}
    .glass::after{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.5px;pointer-events:none;background:var(--rim);
      -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;
      mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
    :host([data-rehearsal]) .glass{opacity:.004}
    @supports not (backdrop-filter:blur(1px)){.glass{background:var(--solid)}}
    @media(prefers-reduced-transparency:reduce),(prefers-contrast:more),(forced-colors:active){
      .glass{background:var(--solid);backdrop-filter:none}}
    @media(prefers-contrast:more){.glass,.glass[data-tone=light]{--soft:var(--ink);--line:currentColor;outline:2px solid var(--ink)}}
    @media(forced-colors:active){.glass{outline:2px solid CanvasText}.glass::after{display:none}}
  `;
  const PANEL_STYLE = GLASS_STYLE + `
    :host{right:clamp(12px,2vw,32px)!important;top:50%!important;transform:translateY(-50%)!important}
    .panel{--radius:36;--bezel:32;--depth:52;--row:56px;--side:12px;display:flex;flex-direction:column;
      width:min(clamp(360px,31vw,400px),calc(100vw - 24px));max-height:calc(100vh - 32px);padding:20px var(--side) 14px;
      transform-origin:100% 50%}
    header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0;padding:0 8px 0 14px;flex:none}
    h2{margin:0;font-size:25px;line-height:34px;letter-spacing:.02em;font-weight:700}
    .counter{flex:none;margin:0;padding:3px 12px;border-radius:99px;background:var(--chip);
      font-size:16px;line-height:22px;font-weight:600;font-variant-numeric:tabular-nums}
    .rows{position:relative;min-height:0;margin:0 calc(-1*var(--side));padding:0 var(--side);overflow:hidden;outline:none;overflow-anchor:none;
      -webkit-mask:linear-gradient(transparent,#000 var(--top,0px),#000 calc(100% - var(--bottom,0px)),transparent);
      mask:linear-gradient(transparent,#000 var(--top,0px),#000 calc(100% - var(--bottom,0px)),transparent)}
    .track{position:relative;padding-bottom:20px}
    .row{position:relative;z-index:1;display:flex;align-items:center;gap:12px;min-height:var(--row);padding:7px 12px 7px 10px;
      overflow-wrap:anywhere;transition:color .16s}
    .row>span{min-width:0}
    svg{flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
    .row>svg{width:36px;height:36px;padding:7px;border-radius:50%;background:var(--chip);transition:background .16s}
    .row.selected{color:#fff;font-weight:600}
    .row.selected>svg{background:rgba(0,24,84,.26);box-shadow:inset 0 0 0 1px rgba(255,255,255,.26)}
    .selection-glass,.lens{position:absolute;top:0;left:0;right:0;border-radius:24px;pointer-events:none;
      transition:translate var(--time) var(--ease),height var(--time) var(--ease)}
    .selection-glass{background:linear-gradient(180deg,#0868df,#075dcc);
      box-shadow:0 8px 20px -8px rgba(6,84,200,.8),inset 0 1px 0 rgba(255,255,255,.5),
        inset 0 -8px 16px -8px rgba(255,255,255,.28),inset 0 0 0 .5px rgba(255,255,255,.4)}
    .lens{z-index:2;opacity:0;backdrop-filter:url(#pill);
      box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.5),inset 0 0 14px rgba(255,255,255,.35)}
    .footer{flex:none;margin:8px 4px 0;padding:4px 10px;border-radius:14px;color:var(--soft);font-size:16px;line-height:24px;
      overflow-wrap:anywhere}
    .error{color:#fff;background:#b3261e}
    @media(prefers-reduced-motion:reduce){*{transition:none!important}}
    @media(prefers-reduced-transparency:reduce),(prefers-contrast:more),(forced-colors:active){.lens{display:none}}
    @media(forced-colors:active){
      .selection-glass{forced-color-adjust:none;background:Highlight;box-shadow:none}
      .row.selected{forced-color-adjust:none;color:HighlightText}}
    @media(max-width:440px),(max-height:580px){
      :host{font-size:18px!important}
      .panel{--radius:24;--bezel:20;--depth:28;--row:44px;--side:10px;padding:12px var(--side) 10px;max-height:calc(100vh - 20px)}
      h2{font-size:21px;line-height:28px}.counter{font-size:15px;line-height:20px}
      .row{gap:10px;padding:4px 10px 4px 8px}.row>svg{width:32px;height:32px;padding:6px}
      .footer{margin-top:4px;padding:2px 10px;font-size:14px;line-height:22px}
    }
  `;
  const STATUS_STYLE = GLASS_STYLE + `
    :host{right:20px!important;bottom:20px!important}
    .glass{--radius:27;--bezel:20;--depth:16;max-width:min(550px,calc(100vw - 40px));padding:13px 22px;
      font-size:17px;line-height:1.6;transform-origin:100% 100%;overflow-wrap:anywhere}
    strong{margin-right:12px;font-weight:700;white-space:nowrap}
    span{color:var(--soft)}
  `;

  // A damped spring as a CSS easing, so every motion runs without a script per frame.
  function spring(response, damping, points = 36) {
    const omega = 2 * Math.PI / response, decay = damping * omega, wave = omega * Math.sqrt(1 - damping ** 2);
    const seconds = Math.log(400) / decay;
    const stops = Array.from({ length: points + 1 }, (_, i) => {
      const t = seconds * i / points;
      return i === points ? 1 : +(1 - Math.exp(-decay * t) * (Math.cos(wave * t) + decay / wave * Math.sin(wave * t))).toFixed(4);
    });
    return { duration: Math.round(seconds * 1000), easing: `linear(${stops.join(",")})` };
  }
  // Reduced motion and invisible tabs go straight to the final state.
  const quiet = () => document.hidden || matchMedia("(prefers-reduced-motion:reduce)").matches;
  const solidGlass = () => matchMedia("(prefers-reduced-transparency:reduce),(prefers-contrast:more),(forced-colors:active)").matches;

  function svgNode(tag, values, ...children) {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(values)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  }
  function glyph(name) {
    return svgNode("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" },
      svgNode("path", { d: GLYPHS[name] || GLYPHS.toggleGuide }));
  }
  const lensFilter = id => svgNode("filter", { id, x: 0, y: 0, width: 1, height: 1, filterUnits: "userSpaceOnUse",
    primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" },
  svgNode("feImage", { x: 0, y: 0, width: 1, height: 1, preserveAspectRatio: "none", result: "map" }),
  svgNode("feDisplacementMap", { in: "SourceGraphic", in2: "map", scale: 0, xChannelSelector: "R", yChannelSelector: "G" }));

  // How far a ray is bent by the rounded edge of a glass slab (Snell's law), from rim to flat.
  function refraction(bezel, depth, ior = 1.5) {
    const surface = x => Math.pow(1 - Math.pow(1 - x, 4), .25);
    const profile = Array.from({ length: 96 }, (_, i) => {
      const x = (i + .5) / 96, step = .002;
      const slope = (surface(Math.min(1, x + step)) - surface(Math.max(0, x - step))) / (2 * step);
      const size = Math.hypot(slope, 1), nx = -slope / size, ny = -1 / size, eta = 1 / ior;
      const bend = eta * ny + Math.sqrt(1 - eta * eta * (1 - ny * ny));
      return Math.abs(-bend * nx / (eta - bend * ny)) * (surface(x) * bezel + depth);
    });
    const max = Math.max(...profile);
    return { max, at: x => profile[Math.min(95, Math.floor(x * 96))] / max };
  }
  // The displacement map: red and green push pixels sideways, neutral grey leaves them alone. Only
  // one quarter of the rim is computed, the rest is mirrored.
  function lensMap(width, height, radius, bezel, depth) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const image = context.createImageData(width, height), curve = refraction(bezel, depth);
    const pixels = new Uint32Array(image.data.buffer).fill(0xff808080);
    const put = (x, y, red, green) => { pixels[y * width + x] = (0xff800000 | green << 8 | red) >>> 0; };
    for (let y = 0; y < Math.ceil(height / 2); y++) for (let x = 0; x < Math.ceil(width / 2); x++) {
      if (x >= radius && y >= bezel) break;
      const qx = radius - x - .5, qy = radius - y - .5, corner = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = radius - corner - Math.min(Math.max(qx, qy), 0);
      if (inside >= bezel) continue;
      const power = curve.at(Math.max(0, inside) / bezel) * 127;
      const sx = Math.round((corner ? Math.max(qx, 0) / corner : qx > qy ? 1 : 0) * power);
      const sy = Math.round((corner ? Math.max(qy, 0) / corner : qx > qy ? 0 : 1) * power);
      const right = width - 1 - x, below = height - 1 - y;
      put(x, y, 128 + sx, 128 + sy); put(right, y, 128 - sx, 128 + sy);
      put(x, below, 128 + sx, 128 - sy); put(right, below, 128 - sx, 128 - sy);
    }
    context.putImageData(image, 0, 0);
    return { href: canvas.toDataURL(), scale: (curve.max * 2).toFixed(1) };
  }
  const lensMaps = new Map();
  // A handful of sizes come back all the time, so their maps are kept.
  function fitLens(filter, width, height, radius, bezel, depth) {
    const key = [width, height, radius, bezel, depth].join("x");
    if (!width || !height || filter.dataset.key === key) return;
    const map = lensMaps.get(key) || lensMap(width, height, Math.min(radius, height / 2), bezel, depth);
    lensMaps.delete(key);
    lensMaps.set(key, map);
    if (lensMaps.size > 16) lensMaps.delete(lensMaps.keys().next().value);
    const [image, displacement] = filter.children;
    for (const node of [filter, image]) { node.setAttribute("width", width); node.setAttribute("height", height); }
    image.setAttribute("href", map.href);
    displacement.setAttribute("scale", map.scale);
    filter.dataset.key = key;
  }

  // Brightness (0–1) and opacity of a computed colour. Notations other than rgb() go through a pixel.
  function shade(color) {
    let values = /^rgba?\(/.test(color) ? color.match(/[\d.]+/g).map(Number) : null;
    if (!values) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      values = [...context.getImageData(0, 0, 1, 1).data];
      values[3] /= 255;
    }
    const [red, green, blue, alpha = 1] = values;
    return { light: (red * .2126 + green * .7152 + blue * .0722) / 255, alpha };
  }
  // What shows where no element paints a background.
  function canvasLight() {
    if (document.fullscreenElement) return 0;
    for (const node of [document.documentElement, document.body]) {
      const { light, alpha } = node ? shade(getComputedStyle(node).backgroundColor) : { alpha: 0 };
      if (alpha > .5) return light;
    }
    // Before the page has a body its colours are unknown, so follow the system for the moment.
    const scheme = document.body ? getComputedStyle(document.documentElement).colorScheme : "light dark";
    const dark = /dark/.test(scheme) && (!/light/.test(scheme) || matchMedia("(prefers-color-scheme:dark)").matches);
    return dark ? 0 : 1;
  }
  function toneBehind(box) {
    const canvas = canvasLight();
    let dark = 0;
    for (const x of [.15, .5, .85]) for (const y of [.1, .35, .65, .9]) {
      let light = 0, left = 1;
      for (const node of document.elementsFromPoint(box.left + box.width * x, box.top + box.height * y)) {
        if (/^(video|canvas)$/i.test(node.tagName)) { left = 0; break; }
        const paint = shade(getComputedStyle(node).backgroundColor);
        light += left * paint.alpha * paint.light;
        left *= 1 - paint.alpha;
        if (left < .05) break;
      }
      if (light + left * canvas < .5) dark++;
    }
    return dark < 6 ? "light" : "dark";
  }

  // One sheet of glass: `host` is the positioned element, `box` the visible part in its shadow root.
  // `hidden` keeps its meaning for scripts and is set the moment something closes; `data-leaving`
  // only keeps the pixels on screen while they fade.
  function createGlass(host, shadow, box, from) {
    const shell = lensFilter("shell");
    const optics = svgNode("svg", { class: "optics", "aria-hidden": "true" }, shell);
    shadow.append(optics);
    box.classList.add("glass");
    box.lang = "zh-CN";
    let timer = 0, size = "";
    // The tone is settled when the glass appears and stays while it is open. Only a page that was
    // still loading at that point is judged again once its own colours are there.
    if (document.readyState !== "complete") {
      const settle = () => { if (!host.hidden) judge(); };
      document.addEventListener("DOMContentLoaded", settle, { once: true });
      window.addEventListener("load", settle, { once: true });
    }
    function judge() { box.dataset.tone = toneBehind(host.getBoundingClientRect()); }
    // Bends the rim to the current size. Returns whether that size changed.
    function fit() {
      const { offsetWidth: width, offsetHeight: height } = box, style = getComputedStyle(box), before = size;
      size = `${width}x${height}`;
      if (style.backdropFilter !== "none") {
        fitLens(shell, width, height, ...["--radius", "--bezel", "--depth"].map(name => parseFloat(style.getPropertyValue(name))));
      }
      return size !== before;
    }
    function clear() {
      clearTimeout(timer);
      for (const animation of box.getAnimations()) animation.cancel();
      host.removeAttribute("data-leaving");
    }
    // Makes the host measurable again. Draw its content next, then call enter().
    function reveal() {
      if (!host.hidden) return false;
      clear();
      host.hidden = false;
      return true;
    }
    function enter(animate = true) {
      fit();
      judge();
      if (!animate || quiet()) return;
      box.animate([{ opacity: 0, offset: 0 }], { duration: LEAVE, easing: "ease-out" });
      box.animate([{ scale: .86, translate: from }, { scale: 1, translate: "0 0" }], ENTER);
    }
    function leave(animate = true) {
      if (host.hidden) return;
      const fade = animate && host.isConnected && !quiet();
      if (fade) host.dataset.leaving = "";
      host.hidden = true;
      if (!fade) { clear(); return; }
      box.animate([{ opacity: 0, scale: .95 }], { duration: LEAVE, easing: "ease-in", fill: "forwards" });
      timer = setTimeout(clear, LEAVE);
    }
    function pop() { if (!quiet()) box.animate([{ scale: .94 }, { scale: 1 }], ENTER); }
    return { optics, judge, fit, reveal, enter, leave, pop };
  }

  // The highlight, the reusable rows and the scrolling shared by both lists. The highlight element
  // lives as long as the list, and rows are reused by id, so a redraw never restarts their motion.
  function createList(rows, glass) {
    const track = document.createElement("div"), fill = document.createElement("div"), lens = document.createElement("div");
    track.className = "track";
    track.setAttribute("role", "none");
    fill.className = "selection-glass";
    lens.className = "lens";
    for (const node of [fill, lens]) node.setAttribute("aria-hidden", "true");
    track.append(fill, lens);
    rows.append(track);
    const pill = lensFilter("pill");
    glass.optics.append(pill);
    const parts = new Map();
    let active = null, measured = "", glide = null, bounced = false;
    pace(SLIDE);

    function pace({ duration, easing }) {
      rows.style.setProperty("--time", `${duration}ms`);
      rows.style.setProperty("--ease", easing);
    }
    // A reusable node by id; `build` fills it again only when its signature changed.
    function part(id, signature, build) {
      let entry = parts.get(id);
      if (!entry) parts.set(id, entry = { node: document.createElement("div"), signature: null });
      if (entry.signature !== signature) { entry.signature = signature; build(entry.node); }
      return entry.node;
    }
    // Reinserting a node would cancel its transitions, so nodes already in order stay untouched.
    function arrange(parent, nodes) {
      const wanted = new Set(nodes);
      for (const child of [...parent.children]) if (!wanted.has(child)) child.remove();
      let next = parent.firstChild;
      for (const node of nodes) {
        if (node === next) next = next.nextSibling;
        else parent.insertBefore(node, next);
      }
    }
    function draw(nodes) {
      arrange(track, [fill, ...nodes, lens]);
      for (const [id, { node }] of parts) if (!track.contains(node)) parts.delete(id);
    }
    // The scroll position is final at once, so an interrupted move, a hit test or a screen reader
    // always sees the real place. The track then glides in from where it was, in step with the
    // highlight, which uses the same duration and easing.
    function select(node, { held = false, still = false, center = false } = {}) {
      const moved = node !== active;
      for (const row of track.querySelectorAll(".row")) {
        row.classList.toggle("selected", row === node);
        row.setAttribute("aria-selected", String(row === node));
      }
      fill.hidden = lens.hidden = !node;
      if (!node) { active = null; measured = ""; return; }
      const top = node.offsetTop, height = node.offsetHeight, width = node.offsetWidth;
      const view = rows.clientHeight, end = Math.max(0, track.offsetHeight - view);
      const place = [top, height, width, view, end].join();
      if (!moved && place === measured) return;
      const jump = still || !moved || !active || quiet();
      active = node;
      measured = place;
      bounced = false;
      const before = rows.scrollTop;
      const lag = jump ? 0 : parseFloat(getComputedStyle(track).translate.split(" ")[1]) || 0;
      glide?.cancel();
      // Keep a glimpse of the neighbour, and the heading above the first row.
      const room = Math.min(height + 18, Math.max(0, (view - height) / 2));
      let target = before;
      if (center) target = top - (view - height) / 2;
      else if (node === track.querySelector(".row")) target = 0;
      else if (top - room < before) target = top - room;
      else if (top + height + room > before + view) target = top + height + room - view;
      target = Math.round(Math.max(0, Math.min(end, target)));
      pace(held ? HELD : SLIDE);
      for (const layer of [fill, lens]) {
        if (jump) layer.style.transition = "none";
        layer.style.translate = `0 ${top}px`;
        layer.style.height = `${height}px`;
      }
      rows.scrollTop = target;
      rows.style.setProperty("--top", target > 1 ? "18px" : "0px");
      rows.style.setProperty("--bottom", target < end - 1 ? "18px" : "0px");
      if (jump) {
        fill.getBoundingClientRect();
        fill.style.transition = lens.style.transition = "";
        fitLens(pill, width, height, 24, 16, 10);
        return;
      }
      const shift = rows.scrollTop - before + lag;
      if (shift) glide = track.animate([{ translate: `0 ${shift}px` }, { translate: "0 0" }], held ? HELD : SLIDE);
      if (held) return;
      fitLens(pill, width, height, 24, 16, 10);
      stretch([fill, lens], ".97 1.17", "1.012 .96");
      lens.animate([{ opacity: 0 }, { opacity: 1, offset: .12 }, { opacity: 1, offset: .5 }, { opacity: 0 }], SLIDE.duration);
    }
    // A moving drop gets longer `along` its way, overshoots a little while `settling` and rests.
    function stretch(layers, along, settling) {
      if (quiet()) return;
      for (const layer of layers) {
        layer.animate([{ scale: "1 1" }, { scale: along, offset: .24 }, { scale: settling, offset: .58 }, { scale: "1 1" }],
          { duration: SLIDE.duration, easing: "ease-out" });
      }
    }
    // A held key reports the end of the list once, not on every repeat.
    function bounce(step, repeat) {
      if (repeat && bounced) return;
      bounced = true;
      if (quiet() || !active) return;
      for (const node of [fill, active]) {
        node.animate([{ transform: "none" }, { transform: `translateY(${step * 8}px)`, offset: .35 }, { transform: "none" }],
          { duration: 240, easing: "ease-out" });
      }
    }
    function press() {
      if (quiet() || !active) return;
      fill.animate([{ scale: 1 }, { scale: .95, filter: "brightness(1.25)", offset: .4 }, { scale: 1 }], { duration: 200, easing: "ease-out" });
    }
    function fade() { if (!quiet()) track.animate([{ opacity: 0, offset: 0 }], { duration: LEAVE, easing: "ease-out" }); }
    function slide(direction) {
      if (quiet()) return;
      fade();
      track.animate([{ transform: `translateX(${direction * 34}px)` }, { transform: "none" }], ENTER);
    }
    function reset() { active = null; measured = ""; }
    return { part, arrange, draw, select, stretch, bounce, press, fade, slide, reset };
  }

  // The hint in the lower right corner of every supported page.
  function createStatus(id) {
    const host = document.createElement("div");
    host.id = id;
    host.hidden = true;
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STATUS_STYLE;
    const box = document.createElement("div");
    box.setAttribute("role", "status");
    const title = document.createElement("strong");
    const detail = document.createElement("span");
    box.append(title, detail);
    shadow.append(style, box);
    const glass = createGlass(host, shadow, box, "0 16px");
    const born = performance.now();
    // Saved settings arrive moments after the page starts; correcting the hint must not animate.
    const settled = () => document.readyState === "complete" && performance.now() - born > ENTER.duration;
    window.addEventListener("resize", () => { if (!host.hidden) { glass.fit(); glass.judge(); } });
    function paint(name, text, hidden) {
      const parent = document.fullscreenElement || document.documentElement;
      const moved = host.parentElement !== parent, renamed = title.textContent !== name;
      if (moved) parent.append(host);
      if (renamed) title.textContent = name;
      const changed = renamed || detail.textContent !== text;
      if (detail.textContent !== text) detail.textContent = text;
      if (hidden) glass.leave(settled());
      else if (glass.reveal()) glass.enter(settled());
      else {
        if (changed) glass.fit();
        if (moved || renamed) glass.judge();
      }
    }
    return { host, paint };
  }

  return { ACTIONS, DOUBLE_ACTIONS, SHORTS_DOUBLE_ACTIONS, DOUBLE_LABELS, SEQUENCE_ACTIONS, SEQUENCE_GROUPS,
    PANEL_STYLE, SLIDE, ENTER, LEAVE, glyph, solidGlass, toneBehind, createGlass, createList, createStatus,
    PIN_LIMIT, pinKey, videoSite, commandCatalog, normalizePins,
    DOUYIN_SEQUENCE_ACTIONS, DOUYIN_SEQUENCE_GROUPS, VIDEO_SEQUENCE_ACTIONS, VIDEO_SEQUENCE_GROUPS, BROWSER_GROUPS, FAVORITES_KEY,
    SYSTEM_MAP_KEY, SYSTEM_LIMITS, SYSTEM_KEYS, SYSTEM_MODIFIERS, SYSTEM_LABELS, SYSTEM_PRESETS,
    safeWebUrl, safeIconUrl, faviconUrl, iconLetter, buildIcon, normalizeFavorites, cloneDefaults, chord, label, validate, normalize,
    resolve, createMatcher, sequenceCandidates, douyinSequenceCandidates, videoSequenceCandidates, createTapCounter,
    normalizeSystemChord, validSystemSource, validSystemTarget, systemLabel, systemPreset, normalizeSystemMap, validateSystemMap,
    systemMapConfig, systemMapConfigJson };
});
