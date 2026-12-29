(function () {
  "use strict";
  const R = globalThis.YouTubeRemote;
  if (!R) return;
  const top = window === window.top;
  // The supported video sites reserve the confirm key's double tap for page-specific actions and
  // command panels. Require a third tap across all of their pages so a double tap can never enter
  // browser mode there; every other page still enters on a double tap.
  const site = R.videoSite(location.href);
  const onYouTube = site === "youtube";
  const entryTaps = () => site ? 3 : 2;
  // The background reinjects these files into tabs that were open before the extension was
  // installed, updated or reloaded. A live controller simply reconnects; a stale one (its runtime
  // is gone but its page listeners still run) is disposed so it stops swallowing remote keys.
  const previous = globalThis.__remoteBrowserController;
  if (previous && globalThis.__youtubeRemoteForceInit !== true) { previous.reconnect(); return; }
  delete globalThis.__youtubeRemoteForceInit;
  try { previous?.dispose?.(); } catch (_) { /* Older controllers have no disposal. */ }
  // An invalidated controller cannot clean up after itself, but its panel lives in the page DOM
  // that this fresh context shares, so it is removed here before a new one is drawn.
  if (top) { try { document.getElementById("youtube-remote-browser")?.remove(); } catch (_) { /* Detached document. */ } }

  const settingsChanged = () => void chrome.storage.local.get("remoteSettings").then((stored) => {
    settings = R.normalize(stored.remoteSettings);
    loaded = true;
    entry.reset();
  }).catch(() => { loaded = true; });

  let settings = R.cloneDefaults();
  let loaded = false;
  let disposed = false;
  let hostActive = false;
  let requestSeq = 0;
  const entry = R.createTapCounter();
  let entryRoute = "";
  // On the three-tap sites the second tap opens the command panel, so the tap that actually
  // completes the gesture lands on an open panel and usually comes after the double interval
  // (the panel is already on screen). That last press gets its own, longer window; any other key
  // pressed in the panel cancels it so panel commands keep their single-confirm meaning.
  const entryPanelWindow = () => Math.max(settings.doubleInterval * 3, 1200);
  let entryPanelUntil = 0;
  const consumed = new Set();
  const states = { active: false, revision: -1, sessionId: "", phase: "direct",
    position: 0, total: 0, activeTabId: null, selectedTabId: null, selectedAction: "", selectedItemId: "", menuGroup: "common", menuItems: [], closeArmed: false, tabs: [] };
  const PAGE_ACTIONS = { focus: "网页焦点模式", input: "定位输入框", googleSearch: "谷歌搜索", reload: "刷新当前页面", close: "关闭当前标签页" };
  let hud = null;
  let hudParts = null;
  // What the menu needs to pick the right motion: whether this tab started the mode, which way a
  // group was turned, whether the key is held, and what is on screen at the moment.
  let entering = false;
  let turn = 1;
  let held = false;
  let shownView = "";
  let shownGroup = "";
  // Page interaction is local to this tab's top frame: focus traversal, text entry and the
  // two-step close never need to leave the page.
  let pageMode = null; // null | { kind: "focus", index, total } | { kind: "input", element } | { kind: "search" }
  let closePending = null;
  let markedElement = null;
  let markedStyle = null;
  let pageNotice = "";
  let searchDraft = "";
  let noticeTimer = null;
  let entrySuppressedUntil = 0;
  let lastScroll = 0;
  const handledPageActions = new Set();
  const FOCUSABLE = "a[href],area[href],button,input:not([type='hidden']),select,textarea,summary," +
    "[contenteditable]:not([contenteditable='false']),[tabindex]:not([tabindex='-1'])," +
    "[role='button'],[role='link'],[role='textbox'],[role='menuitem'],[role='option'],[role='tab']";
  const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", "number",
    "date", "datetime-local", "month", "week", "time"]);

  const host = () => globalThis.__youtubeRemoteHost;
  // After an extension update or reload the old content script keeps its page listeners but loses
  // its runtime. Such a listener must not consume keys, or it would starve the controller that
  // replaced it. A live context always has an extension id.
  function runtimeAlive() {
    try { return !!(chrome.runtime && chrome.runtime.id); } catch (_) { return false; }
  }
  function send(message) {
    try { return chrome.runtime.sendMessage(message).catch(() => null); }
    catch (_) { return Promise.resolve(null); }
  }
  function editable(target) {
    return target instanceof Element &&
      !!target.closest("input,textarea,select,[contenteditable]:not([contenteditable='false']),[role='textbox']");
  }
  // Enter activates links, buttons and form controls on ordinary pages. Keep that native meaning
  // instead of turning the first tap of the entry gesture into a click.
  function activatable(target) {
    return target instanceof Element && !!target.closest("button,a[href],summary,label," +
      "[role='button'],[role='link'],[role='menuitem'],[role='option'],[role='tab']");
  }
  function consume(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    consumed.add(event.code || event.key);
  }
  const nextRequestId = () => `${Date.now().toString(36)}-${(++requestSeq).toString(36)}`;

  function isVisible(el) {
    if (!(el instanceof Element) || el.closest("[inert]") || el.closest("#youtube-remote-browser")) return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    if (!el.getClientRects().length) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse";
  }
  function focusables() {
    // Editing hosts (contenteditable) can take focus without joining the default tab order.
    return [...document.querySelectorAll(FOCUSABLE)].filter(el =>
      (el.tabIndex >= 0 || el.isContentEditable) && isVisible(el));
  }
  function isTextTarget(el) {
    if (!(el instanceof Element) || el.disabled || !isVisible(el)) return false;
    if (el instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(el.type) && !el.readOnly;
    if (el instanceof HTMLTextAreaElement) return !el.readOnly;
    return el.isContentEditable || el.getAttribute("role") === "textbox";
  }
  function inViewport(el) {
    const rect = el.getBoundingClientRect();
    return rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  }
  function textTargets() {
    return [...document.querySelectorAll("input,textarea,[contenteditable]:not([contenteditable='false']),[role='textbox']")]
      .filter(isTextTarget);
  }
  function firstTextTarget() {
    const targets = textTargets();
    return targets.find(inViewport) || targets[0] || null;
  }
  function labelOf(el) {
    if (!(el instanceof Element)) return "";
    const text = el.getAttribute("aria-label") || el.getAttribute("placeholder") ||
      (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.textContent) ||
      el.getAttribute("title") || el.tagName.toLowerCase();
    return String(text).replace(/\s+/g, " ").trim().slice(0, 60) || el.tagName.toLowerCase();
  }
  function unmark() {
    if (!markedElement) return;
    if (markedStyle) {
      for (const [name, value, priority] of markedStyle) {
        if (value) markedElement.style.setProperty(name, value, priority);
        else markedElement.style.removeProperty(name);
      }
    }
    markedElement.removeAttribute("data-youtube-remote-focus");
    markedElement = null;
    markedStyle = null;
  }
  function mark(el) {
    if (markedElement === el) return;
    unmark();
    markedElement = el;
    markedStyle = ["outline", "outline-offset"].map(name =>
      [name, el.style.getPropertyValue(name), el.style.getPropertyPriority(name)]);
    // Inline styles survive pages whose CSP blocks injected stylesheets.
    el.setAttribute("data-youtube-remote-focus", "");
    el.style.setProperty("outline", "2px solid #0059bd", "important");
    el.style.setProperty("outline-offset", "2px", "important");
  }
  function reveal(el) {
    if (!(el instanceof Element)) return;
    el.scrollIntoView({ block: "center", inline: "nearest" });
    try { el.focus({ preventScroll: true }); } catch (_) { /* Element cannot take focus. */ }
  }
  function selectContent(el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      try { el.select(); } catch (_) { /* Number and date inputs may reject select(). */ }
      return;
    }
    if (el.isContentEditable) {
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      } catch (_) { /* A detached editor can throw. */ }
    }
  }
  function notifyPage(text) {
    const errors = { OPERATION_FAILED: "操作失败，请重试", NOT_AUTHORIZED: "请先授权访问该网站", STALE_SELECTION: "列表已更新，请重新选择", NO_HISTORY: "没有可跳转的历史页面", CONFIRM_REQUIRED: "请在页面菜单中确认关闭" };
    pageNotice = typeof text === "string" ? text : text?.message || errors[text?.code] || "操作未完成，请重试";
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      pageNotice = "";
      if (states.active) render();
    }, 1600);
    render();
  }
  function cancelClose() {
    if (!closePending) return;
    clearTimeout(closePending);
    closePending = null;
  }
  function closeHint() {
    const key = R.label(settings.bindings.browserClose);
    return `再按一次 ${key || "关闭键"} 关闭当前标签页 · 其他键取消`;
  }
  function resetPageState(renderNow = true) {
    pageMode = null;
    searchDraft = "";
    unmark();
    cancelClose();
    clearTimeout(noticeTimer);
    noticeTimer = null;
    pageNotice = "";
    clearPendingDirect();
    // Do not reset the entry tap counter here: an ordinary state reply can arrive between the
    // two taps of the entry gesture (for example right after bringToFront) and would eat it.
    if (renderNow && states.active) render();
  }
  function enterFocusMode() {
    const items = focusables();
    if (!items.length) { notifyPage("页面上没有可聚焦的元素"); return; }
    const active = document.activeElement;
    const start = items.includes(active) ? active : items.find(inViewport) || items[0];
    pageMode = { kind: "focus", index: items.indexOf(start), total: items.length };
    mark(start);
    reveal(start);
    render();
  }
  function moveFocus(step) {
    if (pageMode?.kind !== "focus") return;
    const items = focusables();
    if (!items.length) { resetPageState(false); notifyPage("页面上没有可聚焦的元素"); return; }
    const current = items.indexOf(document.activeElement);
    const base = current >= 0 ? current : Math.min(pageMode.index, items.length - 1);
    const index = (base + step + items.length) % items.length;
    pageMode = { kind: "focus", index, total: items.length };
    mark(items[index]);
    reveal(items[index]);
    render();
  }
  function enterInputMode(el) {
    if (!(el instanceof Element)) return;
    pageMode = { kind: "input", element: el };
    mark(el);
    reveal(el);
    selectContent(el);
    render();
  }
  function focusInputShortcut() {
    const target = firstTextTarget();
    if (!target) { notifyPage("页面上没有找到可输入的文本框"); return; }
    enterInputMode(target);
  }
  function enterInputPick(preferred) {
    const items = textTargets();
    if (!items.length) { notifyPage("页面上没有找到可输入的文本框"); return; }
    const target = items.includes(preferred) ? preferred : items.includes(document.activeElement) ? document.activeElement : items.find(inViewport) || items[0];
    pageMode = { kind: "inputPick", index: items.indexOf(target), total: items.length, element: target };
    mark(target);
    reveal(target);
    render();
  }
  // The panel's search box lives in the HUD, so the remote's voice/text input lands there
  // without touching the page. Confirming turns the query into a Google search in this tab.
  function enterSearchMode() {
    pageMode = { kind: "search" };
    searchDraft = "";
    render();
    hudParts?.searchField.focus({ preventScroll: true });
  }
  function submitSearch() {
    const query = String(searchDraft || "").replace(/\s+/g, " ").trim();
    if (!query) { notifyPage("请输入搜索关键词"); return; }
    if (query.length > 200) { notifyPage("搜索关键词过长"); return; }
    location.assign(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
  }
  function moveInputPick(step) {
    const items = textTargets();
    if (!items.length) { leavePageMode(); notifyPage("页面上没有找到可输入的文本框"); return; }
    const current = items.indexOf(pageMode.element);
    const index = (Math.max(0, current) + step + items.length) % items.length;
    pageMode = { kind: "inputPick", index, total: items.length, element: items[index] };
    mark(items[index]);
    reveal(items[index]);
    render();
  }
  function scrollPage(logical) {
    if (Date.now() - lastScroll < 90) return;
    lastScroll = Date.now();
    const vertical = logical === "up" || logical === "down";
    let target = document.activeElement;
    while (target && target !== document.body && target !== document.documentElement) {
      const style = getComputedStyle(target);
      const overflow = vertical ? style.overflowY : style.overflowX;
      const size = vertical ? target.scrollHeight - target.clientHeight : target.scrollWidth - target.clientWidth;
      if (size > 0 && /auto|scroll|overlay/.test(overflow)) break;
      target = target.parentElement;
    }
    if (!target || target === document.body || target === document.documentElement) target = document.scrollingElement;
    if (!target) return;
    const amount = (vertical ? target.clientHeight : target.clientWidth) * (vertical ? .2 : .8);
    const delta = (logical === "up" || logical === "left" ? -1 : 1) * amount;
    const before = vertical ? target.scrollTop : target.scrollLeft;
    target.scrollBy({ top: vertical ? delta : 0, left: vertical ? 0 : delta, behavior: "instant" });
    if ((vertical ? target.scrollTop : target.scrollLeft) === before) notifyPage("已经到达滚动边界");
  }
  function runPageAction(action) {
    if (!top || !states.active || !action || action.sessionId !== states.sessionId || !action.requestId ||
        handledPageActions.has(action.requestId)) return;
    handledPageActions.add(action.requestId);
    if (handledPageActions.size > 200) handledPageActions.delete(handledPageActions.values().next().value);
    if (action.action === "focus") enterFocusMode();
    else if (action.action === "input") enterInputPick();
    else if (action.action === "googleSearch") enterSearchMode();
    else if (action.action === "scroll") { pageMode = { kind: "scroll" }; render(); }
    else if (action.action === "scrollTop" || action.action === "scrollBottom") {
      const target = document.scrollingElement;
      if (target) target.scrollTo({ top: action.action === "scrollTop" ? 0 : target.scrollHeight, behavior: "instant" });
    }
  }
  function activateFocused() {
    if (pageMode?.kind !== "focus") return;
    const el = document.activeElement;
    if (!(el instanceof Element)) return;
    if (isTextTarget(el)) { enterInputMode(el); return; }
    try { el.click(); } catch (_) { /* The page may reject the activation. */ }
    if (el.isConnected) {
      const items = focusables();
      const index = items.indexOf(el);
      if (index >= 0) pageMode = { kind: "focus", index, total: items.length };
    }
    render();
  }
  function armClose() {
    cancelClose();
    closePending = setTimeout(() => {
      closePending = null;
      if (states.active) render();
    }, settings.doubleInterval);
    render();
  }

  function applyState(state) {
    if (disposed || !state || typeof state !== "object") return;
    // An idle controller accepts a freshly started session even if the worker's revision counter
    // restarted; an active one still rejects anything older than what it already applied.
    const newSession = state.active === true && !!state.sessionId && state.sessionId !== states.sessionId && !states.active;
    const stale = Number.isFinite(state.revision) && Number.isFinite(states.revision) && state.revision < states.revision;
    if (stale && !newSession) return;
    const previousSessionId = states.sessionId;
    const previousTabId = states.activeTabId;
    states.active = state.active === true;
    if (!states.active) clearPendingDirect();
    states.revision = Number.isFinite(state.revision) ? state.revision : states.revision;
    states.sessionId = typeof state.sessionId === "string" ? state.sessionId : "";
    states.phase = state.phase === "titles" ? "titles" : "direct";
    states.position = Number(state.position) || 0;
    states.total = Number(state.total) || 0;
    states.activeTabId = Number.isFinite(state.activeTabId) ? state.activeTabId : null;
    states.selectedTabId = Number.isFinite(state.selectedTabId) ? state.selectedTabId : null;
    states.selectedAction = states.active && typeof state.selectedAction === "string" &&
      Object.hasOwn(PAGE_ACTIONS, state.selectedAction) ? state.selectedAction : "";
    states.menuGroup = state.menuGroup || "common";
    states.selectedItemId = state.selectedItemId || "";
    states.menuItems = Array.isArray(state.menuItems) ? state.menuItems : [];
    states.closeArmed = states.active && state.closeArmed === true;
    states.tabs = states.active && Array.isArray(state.tabs) ? state.tabs.slice(0, 200) : [];
    // Page focus/entry belongs to one tab and one session. Ordinary title pushes keep it, so a
    // pending close confirmation is not silently cancelled by background updates.
    if (!states.active || states.phase === "titles" || states.sessionId !== previousSessionId ||
      states.activeTabId !== previousTabId) resetPageState(false);
    syncHost();
    render();
  }
  // YouTube keeps its own keyboard controller. The bridge cancels delayed confirms on the first
  // entry press and suspends focus/selection recovery while the browser mode owns the keys.
  function syncHost() {
    const bridge = host();
    if (!bridge) return;
    if (states.active && !hostActive) { hostActive = true; bridge.activate?.(); }
    else if (!states.active && hostActive) { hostActive = false; bridge.deactivate?.(); }
  }

  function sendInput(input, extra = {}) {
    if (!states.active) return;
    const message = { type: "remote:browser-input", sessionId: states.sessionId, input, requestId: nextRequestId(), ...extra };
    if (input === "activateSelected") message.expectedItemId = states.selectedItemId;
    return send(message).then((result) => {
      if (result?.state) applyState(result.state);
      if (result?.pageAction) runPageAction(result.pageAction);
      if (result && result.ok === false) notifyPage(result.error || result.message || "操作失败");
    });
  }
  function enter() {
    entry.reset();
    entryPanelUntil = 0;
    // Only the tab that starts the mode plays the entrance; tabs reached inside it just show the menu.
    entering = true;
    send({ type: "remote:browser-enter", requestId: nextRequestId() }).then((result) => {
      if (result?.state) applyState(result.state);
      entering = false;
    });
  }

  const literal = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "confirm", Escape: "back" };
  function logicalKey(chord) {
    const recorded = R.resolve(settings, chord);
    return ["up", "down", "left", "right", "confirm", "back"].includes(recorded) ? recorded : literal[chord] || null;
  }
  let pendingDirect = null;
  function clearPendingDirect() { if (pendingDirect) { clearTimeout(pendingDirect); pendingDirect = null; } }
  function directInput(chord) {
    const logical = logicalKey(chord);
    if (logical === "up") return "previousTab";
    if (logical === "down") return "nextTab";
    if (logical === "left") return "back";
    if (logical === "right") return "forward";
    if (logical === "confirm") return "openTitles";
    if (logical === "back") return "escape";
    return null;
  }
  function onKeyDown(event) {
    if (disposed || !runtimeAlive()) return;
    // A tap sequence belongs to one page. SPA navigation can replace the page without a blur,
    // so never let two taps before navigation combine with a third tap on the destination.
    if (entry.waiting && entryRoute !== location.href) {
      entry.reset();
      entryPanelUntil = 0;
      entryRoute = "";
    }
    if (event.isComposing || event.keyCode === 229 || event.key === "Process") { entry.reset(); return; }
    const chord = R.chord(event);
    if (states.active) { modeKey(event, chord); return; }
    if (!loaded || !settings.enabled) { entry.reset(); return; }
    const bridge = host();
    if (!chord || chord !== settings.bindings.browser) { entry.reset(); entryPanelUntil = 0; return; }
    if (editable(event.target)) { entry.reset(); return; }
    if (!onYouTube && activatable(event.target)) { entry.reset(); return; }
    // A command panel keeps its own key grammar. Only the tap that completes the entry gesture
    // reaches it: on video sites the second tap may open a panel and the third one enters the mode.
    const panelOpen = !!bridge?.entryAllowed && !bridge.entryAllowed();
    if (panelOpen && (event.repeat || bridge?.managingPins?.())) return;
    const panelAvailable = bridge?.entryHasPanel?.() !== false;
    const required = entryTaps();
    // Completing the gesture on an already-open panel: the press may come after the double
    // interval, because the panel has been visible since the second tap. Enter the mode instead
    // of running the panel's selected command while that window lasts.
    if (panelOpen && required === 3 && chord === settings.bindings.confirm &&
      performance.now() <= entryPanelUntil) {
      entry.reset();
      consume(event);
      bridge?.entryPressed?.();
      enter();
      return;
    }
    if (panelOpen && entry.count < required - 1) { entry.reset(); entryPanelUntil = 0; return; }
    if (!entry.waiting) entryRoute = location.href;
    const taps = entry.press(event, settings.doubleInterval);
    if (taps < required) {
      // The second tap of a three-tap entry arms the longer window for the completing press.
      if (required === 3 && taps === 2 && chord === settings.bindings.confirm) entryPanelUntil = performance.now() + entryPanelWindow();
      // A non-confirm entry key still cancels a delayed single confirm on its first tap.
      if (taps === 1 && chord !== settings.bindings.confirm) bridge?.entryPressed?.();
      return;
    }
    // Where the site has a command panel, a three-tap gesture must pass through that panel. A
    // stale pair of taps must not combine with a later confirm after the panel has already closed.
    if (required === 3 && !panelOpen && chord === settings.bindings.confirm && panelAvailable) {
      entry.reset();
      entryPanelUntil = 0;
      return;
    }
    // Three taps are the complete gesture on every supported video-site page, including list pages
    // that have no command panel. The site controller has already cancelled its delayed action.
    entry.reset();
    consume(event);
    bridge?.entryPressed?.();
    enter();
  }
  function handleFocusModeKey(event, chord) {
    // Modifier-only keys have no chord; browser shortcuts still belong to the browser.
    if (!chord || event.ctrlKey || event.altKey || event.metaKey) return;
    const logical = logicalKey(chord);
    if (logical === "back") {
      consume(event);
      if (!event.repeat) leavePageMode();
      return;
    }
    if (logical === "confirm") {
      consume(event);
      if (!event.repeat) activateFocused();
      return;
    }
    if (chord === "Tab" || logical === "down" || logical === "right") {
      consume(event);
      moveFocus(1);
      return;
    }
    if (chord === "Shift+Tab" || logical === "up" || logical === "left") {
      consume(event);
      moveFocus(-1);
      return;
    }
    consume(event);
  }
  function leavePageMode() {
    // The direct handler ignores repeated Esc, so a held back key cannot leave the browser mode
    // right after leaving focus or text entry.
    resetPageState();
  }
  function modeKey(event, chord) {
    if (!chord) return;
    // Text entry hands every key back to the page except the back key. Backspace must keep
    // editing instead of arming the close confirmation.
    if (pageMode?.kind === "input") {
      if (isTextTarget(document.activeElement)) {
        if (logicalKey(chord) === "back" && !["Backspace", "Enter", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
          consume(event);
          if (!event.repeat) enterInputPick(pageMode.element);
        }
        return;
      }
      leavePageMode();
    }
    // The HUD's own search box owns the keys: they type into it instead of reaching the page.
    if (pageMode?.kind === "search") {
      if (event.isComposing || event.keyCode === 229) return;
      const logical = logicalKey(chord);
      if (logical === "back" && !["Backspace", "Enter", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
        consume(event);
        if (!event.repeat) { leavePageMode(); sendInput("openTitles"); }
        return;
      }
      if (chord === "Enter" || logical === "confirm") {
        consume(event);
        if (!event.repeat) submitSearch();
        return;
      }
      // Arrows stay native so a keyboard can move the caret; the remote types with its own keys.
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Backspace", "Delete", "Tab"].includes(event.key)) return;
      return;
    }
    if (pageMode?.kind === "inputPick" || pageMode?.kind === "scroll") {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const logical = logicalKey(chord);
      if (!["up", "down", "left", "right", "confirm", "back"].includes(logical)) return;
      consume(event);
      if (logical === "back") { if (!event.repeat) { const pick = pageMode.kind === "inputPick"; leavePageMode(); if (pick) sendInput("openTitles"); } }
      else if (pageMode.kind === "inputPick") {
        if (logical === "confirm") { if (!event.repeat) enterInputMode(pageMode.element); }
        else moveInputPick(logical === "up" || logical === "left" ? -1 : 1);
      } else if (logical === "confirm") { if (!event.repeat) { leavePageMode(); sendInput("openTitles"); } }
      else scrollPage(logical);
      return;
    }
    // The second close press must land inside the confirmation window; held keys never close.
    if (closePending) {
      if (chord === settings.bindings.browserClose) {
        consume(event);
        if (event.repeat) return;
        cancelClose();
        sendInput("closeTab");
        return;
      }
      cancelClose();
      if (states.active) render();
    }
    // Page controls are checked before the modifier guard so remapped Alt+Shift chords work.
    if (top && states.phase === "direct" && chord === settings.bindings.focusInput) {
      clearPendingDirect();
      entry.reset();
      consume(event);
      if (!event.repeat) focusInputShortcut();
      return;
    }
    if (top && states.phase === "direct" && chord === settings.bindings.browserClose) {
      clearPendingDirect();
      entry.reset();
      if (event.repeat) { consume(event); return; }
      // A text field focused with the mouse keeps Backspace native even outside input mode.
      if (isTextTarget(document.activeElement)) return;
      consume(event);
      armClose();
      return;
    }
    // Focus traversal owns the keyboard, including the entry key and Tab.
    if (pageMode?.kind === "focus") {
      clearPendingDirect();
      entry.reset();
      handleFocusModeKey(event, chord);
      return;
    }
    // A single confirm opens the menu. Ignore the rest of that key burst so the
    // second tap of the familiar entry gesture cannot activate its first item.
    if ((chord === settings.bindings.browser || logicalKey(chord) === "confirm") && Date.now() < entrySuppressedUntil) {
      consume(event);
      return;
    }
    if (states.phase === "direct" && chord === settings.bindings.browser) {
      consume(event);
      if (event.repeat) return;
      if ((logicalKey(chord)) === "confirm") {
        entrySuppressedUntil = Date.now() + settings.doubleInterval;
        sendInput("openTitles");
      } else if (entry.press(event, settings.doubleInterval) >= 2) {
        entry.reset();
        entrySuppressedUntil = Date.now() + settings.doubleInterval;
        sendInput("openTitles");
      }
      return;
    }
    // Any other key wins over a waiting entry press.
    clearPendingDirect();
    entry.reset();
    if (top && chord === settings.bindings.focusMode) {
      consume(event);
      // While the title list is open the key is a no-op so the page focus does not move under it.
      if (states.phase === "direct" && !event.repeat) enterFocusMode();
      return;
    }
    // Browser and OS shortcuts still belong to the browser while the mode is active.
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const logical = logicalKey(chord);
    const direct = states.phase === "direct";
    let input = null;
    let control = true;
    if (direct) { input = directInput(chord); control = input !== null; }
    else if (logical === "up") input = "selectionPrevious";
    else if (logical === "down") input = "selectionNext";
    else if (logical === "confirm") input = "activateSelected";
    else if (logical === "back") input = "escape";
    else if (logical === "left") input = "groupPrevious";
    else if (logical === "right") input = "groupNext";
    else control = false;
    if (!control) {
      if (states.closeArmed) sendInput("cancelConfirm");
      return;
    }
    consume(event);
    if (!input) return;
    if (event.repeat && input !== "selectionPrevious" && input !== "selectionNext") return;
    if (!direct) respondToKey(logical, event.repeat);
    if (input === "openTitles") entrySuppressedUntil = Date.now() + settings.doubleInterval;
    if (states.closeArmed && input !== "activateSelected") sendInput("cancelConfirm").then(() => sendInput(input));
    else sendInput(input);
  }
  // The background owns the selection. This only gives the key its immediate visual answer.
  function respondToKey(logical, repeat) {
    held = repeat;
    if (logical === "left") turn = -1;
    else if (logical === "right") turn = 1;
    else if (logical === "confirm") hudParts?.list.press();
    else if (logical === "up" || logical === "down") {
      const step = logical === "up" ? -1 : 1;
      const index = states.menuItems.findIndex(item => item.id === states.selectedItemId);
      if (!states.menuItems[index + step]) hudParts?.list.bounce(step, repeat);
    }
  }
  function onKeyUp(event) {
    if (disposed || !runtimeAlive() || !consumed.delete(event.code || event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function onKeyPress(event) {
    if (disposed || !runtimeAlive() || !consumed.has(event.code || event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function refresh() {
    if (disposed) return;
    send({ type: "remote:browser-state" }).then((result) => { if (result?.state) applyState(result.state); });
  }

  const STYLE = R.PANEL_STYLE + `
    .current{flex:none;margin:14px 4px 0;padding:10px 16px;border-radius:18px;background:var(--chip);
      overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .groups{position:relative;flex:none;display:grid;grid-template-columns:repeat(4,1fr);margin:14px 4px 0;padding:4px;
      border-radius:99px;background:var(--chip);font-size:18px;line-height:40px;font-weight:600}
    .groups span{position:relative;text-align:center;transition:color .2s}
    .groups [aria-current=true]{color:#0b1424}
    .thumb{position:absolute;top:4px;bottom:4px;left:4px;width:calc((100% - 8px)/4);border-radius:99px;background:rgba(255,255,255,.94);
      box-shadow:0 3px 10px rgba(0,0,0,.18),inset 0 1px 0 #fff;transition:translate ${R.SLIDE.duration}ms ${R.SLIDE.easing}}
    .search{flex:none;display:flex;margin:12px 4px 0}
    .search input{flex:1;min-width:0;height:46px;padding:0 18px;border:0;border-radius:99px;box-shadow:inset 0 0 0 1px var(--line);
      background:var(--chip);color:inherit;font:inherit;font-size:18px;outline:none;pointer-events:auto}
    .search input::placeholder{color:var(--soft);opacity:1}
    .search input:focus{box-shadow:0 0 0 3px #4c9bff}
    .stage{display:flex;flex-direction:column;justify-content:center;flex:0 1 auto;height:calc(var(--row)*6 + 28px);min-height:0;margin-top:4px}
    .stage .rows{flex:1 1 auto}
    .stage .rows.tabs{flex:0 1 auto}
    .stage .track{padding-top:8px}
    .stage .tabs .track{padding-top:20px}
    .label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .label:first-child{margin-left:8px}
    .ordinal{flex:none;margin-left:auto;color:var(--soft);font-size:16px;font-variant-numeric:tabular-nums}
    .row.selected .ordinal{color:#fff}
    .fav-icon{margin:0 8px;box-shadow:0 0 0 8px var(--chip)}
    .tabs .row{transition:color .16s,filter .2s}
    .footer{white-space:pre-line}
    .hints{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 12px}
    .hints b{margin-right:5px;color:var(--ink);font-weight:700}
    @media(forced-colors:active){.thumb{forced-color-adjust:none;background:Highlight}
      .groups [aria-current=true]{forced-color-adjust:none;color:HighlightText}}
    @media(max-width:440px),(max-height:580px){
      .current{margin-top:8px;padding:8px 14px}.search{margin-top:8px}.stage{margin-top:2px}
      .groups{margin-top:6px;padding:3px;font-size:16px;line-height:32px}
      .thumb{top:3px;bottom:3px;left:3px;width:calc((100% - 6px)/4)}
      .fav-icon{margin:0 6px;box-shadow:0 0 0 6px var(--chip)}
    }
  `;
  function ensureHud() {
    if (!top) return null;
    if (hud) return hud;
    hud = document.createElement("div");
    hud.id = "youtube-remote-browser";
    hud.setAttribute("role", "status");
    hud.hidden = true;
    const shadow = hud.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("aria-label", "浏览器模式");
    const title = document.createElement("h2");
    title.textContent = "浏览器遥控";
    const meta = document.createElement("p");
    meta.className = "meta counter";
    const header = document.createElement("header");
    header.append(title, meta);
    const groups = document.createElement("div");
    groups.className = "groups";
    groups.setAttribute("role", "group");
    groups.setAttribute("aria-label", "菜单分类");
    const thumb = document.createElement("i");
    thumb.className = "thumb";
    thumb.setAttribute("aria-hidden", "true");
    groups.append(thumb);
    for (const group of R.BROWSER_GROUPS) {
      const item = document.createElement("span");
      item.textContent = group.title;
      item.dataset.group = group.id;
      groups.append(item);
    }
    const current = document.createElement("p");
    current.className = "current";
    // The search box belongs to the HUD so the remote's text or voice input never has to fight
    // the page for focus. `pointer-events:auto` is the only clickable part of the panel.
    const search = document.createElement("div");
    search.className = "search";
    search.hidden = true;
    const searchField = document.createElement("input");
    searchField.type = "search";
    searchField.name = "google-search";
    searchField.autocomplete = "off";
    searchField.setAttribute("placeholder", "输入关键词后按确认搜索");
    searchField.setAttribute("aria-label", "谷歌搜索关键词");
    search.append(searchField);
    searchField.addEventListener("input", () => {
      searchDraft = searchField.value;
      hud.dataset.query = searchDraft;
    });
    searchField.addEventListener("keydown", (event) => {
      // The page-level key handler already forwards confirm/back while the search mode is open;
      // stop the keystroke from also reaching the page's own listeners.
      if (event.key === "Enter") event.preventDefault();
    });
    const rows = document.createElement("div");
    rows.className = "rows";
    rows.setAttribute("role", "listbox");
    rows.setAttribute("aria-label", "页面操作与标签页");
    // The list area keeps one height for every group, so turning a group never moves the panel.
    const stage = document.createElement("div");
    stage.className = "stage";
    stage.append(rows);
    const footer = document.createElement("p");
    footer.className = "footer";
    panel.append(header, groups, current, search, stage, footer);
    shadow.append(style, panel);
    const glass = R.createGlass(hud, shadow, panel, "36px 0");
    hudParts = { meta, thumb, groups, current, search, searchField, stage, rows, footer, glass, list: R.createList(rows, glass) };
    return hud;
  }
  function render() {
    if (disposed || !top) return;
    if (!states.active) {
      if (hud) { hudParts.glass.leave(); hud.dataset.active = "false"; }
      return;
    }
    ensureHud();
    const parent = document.fullscreenElement || document.documentElement;
    if (hud.parentElement !== parent) parent.append(hud);
    const { glass } = hudParts;
    const appearing = glass.reveal();
    const view = pageMode ? pageMode.kind : states.phase;
    const switched = appearing || view !== shownView;
    paintHud(switched);
    shownView = view;
    shownGroup = states.menuGroup;
    if (appearing) {
      glass.enter(entering);
      entering = false;
    } else if (glass.fit() && switched) glass.pop();
  }
  function paintHud(switched) {
    hud.dataset.active = "true";
    hud.dataset.phase = states.phase;
    hud.dataset.page = pageMode ? pageMode.kind : "";
    hud.dataset.close = closePending ? "pending" : "";
    hud.dataset.focusIndex = pageMode?.kind === "focus" ? String(pageMode.index + 1) : "";
    hud.dataset.focusTotal = pageMode?.kind === "focus" ? String(pageMode.total) : "";
    hud.dataset.position = String(states.position);
    hud.dataset.total = String(states.total);
    hud.dataset.activeTab = states.activeTabId == null ? "" : String(states.activeTabId);
    hud.dataset.selected = states.selectedTabId == null ? "" : String(states.selectedTabId);
    hud.dataset.tabs = String(states.tabs.length);
    hud.dataset.group = states.menuGroup;
    hud.dataset.item = states.selectedItemId;
    hud.dataset.action = states.phase === "titles" ? states.selectedItemId : "";
    hud.dataset.closeArmed = states.phase === "titles" && states.closeArmed ? "true" : "";
    hud.dataset.icons = states.phase === "titles" ? String(states.menuItems.filter(item => typeof item.icon === "string" && item.icon).length) : "";
    const active = states.tabs.find(tab => tab.active);
    const searching = pageMode?.kind === "search";
    const inMenu = !pageMode && states.phase === "titles";
    hudParts.groups.hidden = !inMenu;
    hudParts.current.hidden = inMenu;
    hudParts.stage.hidden = !inMenu;
    hudParts.search.hidden = !searching;
    if (searching) {
      if (hudParts.searchField.value !== searchDraft) hudParts.searchField.value = searchDraft;
      if (document.activeElement !== hudParts.searchField) hudParts.searchField.focus({ preventScroll: true });
    }
    if (pageMode) {
      hudParts.list.draw([]);
      const focus = pageMode.kind === "focus";
      const pick = pageMode.kind === "inputPick";
      const scroll = pageMode.kind === "scroll";
      hudParts.meta.textContent = focus ? `焦点 ${pageMode.index + 1} / ${pageMode.total}` :
        pick ? `输入框 ${pageMode.index + 1} / ${pageMode.total}` :
          scroll ? "滚动网页" : searching ? "谷歌搜索" : "文字输入";
      hudParts.current.textContent = scroll ? "方向键滚动当前网页"
        : searching ? (searchDraft ? `搜索：${searchDraft}` : "输入关键词后按确认搜索")
          : labelOf(focus ? document.activeElement : pageMode.element) || "页面元素";
      hudParts.footer.textContent = pageNotice || (focus ? "方向键移动焦点 · Enter 激活 · Esc 返回直控" :
        pick ? "方向键选择输入框 · Enter 输入 · Esc 返回菜单" :
          scroll ? "↑↓ 小步滚动 · ←→ 翻屏 · 确认返回菜单 · Esc 返回直控" :
            searching ? "直接输入或语音 · 确认搜索 · Esc 返回菜单" : "直接输入或语音 · Esc 返回输入框选择");
      hudParts.footer.className = pageNotice ? "footer error" : "footer";
      return;
    }
    hudParts.meta.textContent = `标签页 ${states.position} / ${states.total}`;
    hudParts.current.textContent = active?.title || "当前页面无法显示标题";
    if (states.phase !== "titles") {
      hudParts.list.draw([]);
      const extras = [["focusMode", "焦点模式"], ["focusInput", "定位输入框"], ["browserClose", "关闭标签页"]]
        .filter(([action]) => settings.bindings[action])
        .map(([action, name]) => `${R.label(settings.bindings[action])} ${name}`);
      hudParts.footer.textContent = closePending ? closeHint() : pageNotice ||
        `↑↓ 切换标签 · 确认打开菜单 · ←→ 后退/前进\n再次双击入口键也可打开菜单${extras.length ? ` · ${extras.join(" · ")}` : ""} · Esc 退出`;
      hudParts.footer.className = pageNotice ? "footer error" : "footer";
      return;
    }
    const turned = !switched && states.menuGroup !== shownGroup;
    paintGroups(turned);
    // Only the tabs group is a wheel; the other groups start at the top of the list area.
    const tabsGroup = states.menuGroup === "tabs";
    const { rows, list } = hudParts;
    if (switched) list.reset();
    const nodes = states.menuItems.map(menuRow);
    list.draw(nodes);
    rows.classList.toggle("tabs", tabsGroup);
    if (tabsGroup) sizeTabsWindow(nodes);
    else {
      rows.classList.remove("overflowing");
      rows.style.height = "";
    }
    const position = states.menuItems.findIndex(item => item.id === states.selectedItemId);
    hudParts.meta.textContent = `${position + 1} / ${states.menuItems.length}`;
    list.select(nodes[position], { center: tabsGroup, held, still: switched || turned });
    if (tabsGroup) blurTabs(nodes);
    if (turned) list.slide(turn);
    const notice = pageNotice || (states.closeArmed ? "再按确认关闭当前标签页 · 其他键取消" : "");
    hudParts.footer.className = pageNotice ? "footer error" : notice ? "footer" : "footer hints";
    if (notice) hudParts.footer.textContent = notice;
    else hudParts.footer.replaceChildren(...[["←→", "分类"], ["↑↓", "选择"], ["确认", "执行"], ["返回", "直控"]].map(([key, text]) => {
      const hint = document.createElement("span");
      const name = document.createElement("b");
      name.textContent = key;
      hint.append(name, text);
      return hint;
    }));
  }
  function paintGroups(turned) {
    const { groups, thumb } = hudParts;
    for (const item of groups.children) {
      if (item !== thumb) item.setAttribute("aria-current", String(item.dataset.group === states.menuGroup));
    }
    const index = Math.max(0, R.BROWSER_GROUPS.findIndex(group => group.id === states.menuGroup));
    thumb.style.translate = `${index * 100}% 0`;
    if (turned) hudParts.list.stretch([thumb], "1.16 .92", ".98 1.02");
  }
  function menuRow(item) {
    const text = item.id === "close" && states.closeArmed ? "再按确认关闭" : item.title || "无标题";
    const icon = typeof item.icon === "string" ? item.icon : "";
    const optional = item.iconOptional === true;
    return hudParts.list.part(String(item.id), JSON.stringify([text, item.hint, icon, optional]), row => {
      row.classList.add("row");
      row.setAttribute("role", "option");
      row.dataset.itemId = String(item.id);
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = text;
      row.replaceChildren(label);
      // Sites and tabs show their own icon, and a tab without one reserves no space for it.
      if (icon) row.prepend(R.buildIcon(document, icon, text, { optional }));
      else if (!optional) row.prepend(R.glyph(String(item.id).split(":")[0]));
      if (!item.hint) return;
      const hint = document.createElement("span");
      hint.className = "ordinal";
      hint.textContent = item.hint;
      row.append(hint);
    });
  }
  // Three tabs stay fully readable, the next ones peek in half and blur out towards the edges, and
  // the list scrolls the selected tab to the middle so ↑↓ always keeps its position on screen.
  function sizeTabsWindow(nodes) {
    const { rows } = hudParts;
    const overflowing = nodes.length > 3;
    rows.classList.toggle("overflowing", overflowing);
    if (!nodes.length) { rows.style.height = ""; return; }
    const rowHeight = nodes[0].offsetHeight || 56;
    // Two half rows of context make it obvious that the list continues in either direction.
    const spare = overflowing ? Math.round(rowHeight * 0.64) : 40;
    rows.style.height = `${Math.min(3, nodes.length) * rowHeight + spare}px`;
  }
  function blurTabs(nodes) {
    const { rows } = hudParts;
    const rowHeight = nodes[0]?.offsetHeight || 56;
    const center = rows.scrollTop + rows.clientHeight / 2;
    for (const row of nodes) {
      const distance = Math.abs(row.offsetTop + row.offsetHeight / 2 - center);
      const blur = Math.min(1.2, Math.max(0, (distance - rowHeight) / rowHeight) * 1.2);
      row.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : "";
    }
  }

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("keypress", onKeyPress, true);
  window.addEventListener("blur", () => { consumed.clear(); entry.reset(); entryRoute = ""; entryPanelUntil = 0; resetPageState(); });
  window.addEventListener("focus", refresh);
  window.addEventListener("pageshow", () => { resetPageState(false); refresh(); });
  window.addEventListener("popstate", () => resetPageState());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
    else resetPageState();
  });
  document.addEventListener("fullscreenchange", () => {
    if (!states.active) return;
    render();
    hudParts?.glass.judge();
  });
  window.addEventListener("resize", () => {
    if (!states.active) return;
    if (pageMode) hudParts?.glass.fit();
    else render();
    hudParts?.glass.judge();
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!message) return;
    // The background pings a tab before reinjecting: an answer proves this controller is live.
    if (message.type === "remote:browser-ping") { if (!disposed) respond({ ok: true }); return; }
    if (message.type === "remote:page-controls" && !disposed && top) {
      const bridge = host();
      const groups = bridge?.entryHasPanel?.() ? bridge.panelGroups?.() : [];
      respond({ site, actions: (groups || []).filter(g => !g.secondary).flatMap(g => g.actions.map(a => a.action)) });
      return;
    }
    if (message.type === "remote:browser-state-changed") applyState(message.state);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (disposed || area !== "local" || !changes.remoteSettings) return;
    settings = R.normalize(changes.remoteSettings.newValue);
    loaded = true;
    entry.reset();
    resetPageState();
    // Disabling the takeover or removing the binding ends the global mode everywhere.
    if (states.active && (!settings.enabled || !settings.bindings.browser)) send({ type: "remote:browser-exit" });
  });
  // A reinjection replaces a controller whose extension context is gone. Its page listeners stay
  // attached for the lifetime of the document, so it has to go inert instead of being removed.
  function dispose() {
    if (disposed) return;
    disposed = true;
    entry.reset();
    entryPanelUntil = 0;
    consumed.clear();
    clearTimeout(noticeTimer);
    clearPendingDirect();
    resetPageState(false);
    if (hostActive) { hostActive = false; host()?.deactivate?.(); }
    hud?.remove();
    hud = null;
    hudParts = null;
  }
  // A late injection after the permission grant may find the controller already active.
  globalThis.__remoteBrowserController = { reconnect() { refresh(); render(); }, dispose };

  settingsChanged();
  if (top) refresh();
})();
