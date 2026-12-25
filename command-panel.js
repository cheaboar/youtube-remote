(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RemoteCommandPanel = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";

  const STYLE = `
    .subtitle,.progress,.footer{flex:none;margin:0;padding:0 10px}
    .row,.progress,.keys,.check,.footer,.group-title{display:flex;align-items:center}
    .counter{color:var(--blue);font-size:17px;font-variant-numeric:tabular-nums;font-weight:600}
    .subtitle,.progress,.footer,.group-title,.check,.empty{color:var(--muted);font-size:16px}
    .subtitle,.progress{margin:5px 0 8px;line-height:28px;overflow-wrap:anywhere}
    .subtitle.error{color:#a12a18}
    .progress{flex-wrap:wrap;gap:6px}
    .progress .empty{margin-left:auto}
    .rows{position:relative;min-height:0;overflow:auto;overscroll-behavior:contain;isolation:isolate;outline:none;
      scrollbar-width:none;overflow-anchor:none}
    .rows::-webkit-scrollbar{display:none}
    .group-title{height:34px;margin:0 10px;gap:7px;font-size:15px;font-weight:600;letter-spacing:.05em}
    .group-title:after{content:"";flex:1;height:1px;background:#526c8a30}
    .group[data-group="pinned"] .group-title{color:var(--blue)}
    svg{width:24px;height:24px;flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
    .group-title svg{width:18px;height:18px;fill:currentColor}
    .selection-glass{position:absolute;top:0;left:0;right:0;border-radius:14px;pointer-events:none;
      background:linear-gradient(110deg,#0868df,var(--blue));box-shadow:inset 0 1px 0 #ffffff4d;
      transition:transform .16s cubic-bezier(.22,1,.36,1),height .16s ease}
    .row{position:relative;min-height:56px;gap:10px;padding:7px 10px;overflow-wrap:anywhere}
    .row>svg{color:var(--muted)}
    .row>span{min-width:0}
    .keys,.check{margin-left:auto;flex-shrink:0;justify-content:flex-end;flex-wrap:wrap;gap:4px;max-width:48%}
    kbd{display:inline-flex;align-items:center;justify-content:center;min-width:27px;min-height:28px;max-width:100%;padding:2px 5px;
      background:#ffffffa6;border:1px solid #43618826;border-radius:7px;color:var(--muted);
      font-family:inherit;font-size:16px;line-height:1.25;font-weight:600;overflow-wrap:anywhere}
    kbd.arrow{font-family:"Segoe UI Symbol",sans-serif;font-size:18px;font-weight:700;line-height:1}
    .used{opacity:.62}
    .progress kbd,.keys.active .next{color:var(--blue);border-color:#075dcc80;background:white}
    .secondary .row{color:var(--muted);font-size:18px}
    .check svg{width:22px;height:22px}
    .check.on{color:var(--blue);font-weight:600}
    .row.selected,.row.selected>svg,.row.selected .check,.row.selected .empty{color:#fff;font-weight:600}
    .row.selected kbd{color:#fff;background:#ffffff17;border-color:#ffffff57}
    .row.selected .keys.active .next{background:white;color:var(--blue)}
    .footer{border-top:1px solid #526c8a38;margin:10px 6px 0;padding:12px 2px 0;justify-content:space-between;gap:6px 12px;
      flex-wrap:wrap;font-size:15px;line-height:22px;overflow-wrap:anywhere}
    .footer b{color:var(--blue);font-weight:600;margin-right:4px}
    @media(prefers-reduced-motion:reduce){.selection-glass{transition:none}}
    @media(prefers-contrast:more){.selection-glass{background:var(--blue)}.used{opacity:.85}kbd{border-color:currentColor}}
    @media(forced-colors:active){.row.selected{outline:3px solid Highlight;outline-offset:-3px}.check.on{font-weight:bold}}
    @media(max-width:440px),(max-height:580px){
      .row{min-height:44px;gap:8px;padding:5px 8px}
      .secondary .row{font-size:17px}.group-title{height:28px}
      .subtitle,.progress{margin:2px 0 4px;font-size:15px;line-height:24px}.footer{font-size:14px;margin-top:6px;padding-top:8px;gap:4px 8px}
      kbd{min-width:24px;min-height:25px;font-size:15px;padding:2px 4px}svg{width:21px;height:21px}
    }
  `;

  const STATUS_STYLE = `
    :host{position:fixed;bottom:20px;right:20px;z-index:2147483647;pointer-events:none;color-scheme:light}
    :host([hidden]){display:none!important}
    div{box-sizing:border-box;max-width:min(550px,calc(100vw - 40px));padding:11px 17px;border:1px solid #ffffffdf;
      border-radius:16px;background:rgba(245,249,255,.92);backdrop-filter:blur(24px) saturate(140%);
      color:#172b46;box-shadow:0 6px 24px #14294a29,inset 0 1px 0 white;
      font:500 16px/1.6 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
    strong{color:#0654b9;font-weight:700;margin-right:12px;white-space:nowrap}
    @media(prefers-reduced-transparency:reduce),(prefers-contrast:more){div{background:white;border-color:#455873;backdrop-filter:none}}
  `;

  function createStatus(id) {
    const host = document.createElement("div");
    host.id = id;
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STATUS_STYLE;
    const box = document.createElement("div");
    box.setAttribute("role", "status");
    const title = document.createElement("strong");
    const detail = document.createElement("span");
    box.append(title, detail);
    shadow.append(style, box);
    return { host, title, detail };
  }

  // Single-stroke illustrations inherit the row's foreground, including forced colors.
  const paths = {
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
    unchecked: "M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
  };
  paths.collect = paths.fav = paths.star;
  paths.nextEpisode = paths.nextVideo;
  paths.rail = paths.sidebar;
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", paths[name] || paths.toggleGuide);
    svg.append(path);
    return svg;
  }

  function panelGroups(groups, pins, managing, catalog) {
    const available = new Map(groups.filter(group => !group.secondary)
      .flatMap(group => group.actions.map(item => [item.action, item])));
    if (managing) {
      // Keep rows in their original order while the user checks several commands in a row.
      const missing = pins.filter(action => !available.has(action)).map(action => ({ action, label: catalog[action] }));
      const list = groups.filter(group => !group.secondary);
      if (missing.length) list.push({ id: "unavailable", title: "本页不可用 · 可取消置顶", actions: missing });
      return list;
    }
    const pinned = pins.map(action => available.get(action)).filter(Boolean);
    if (!pinned.length) return groups;
    return [{ id: "pinned", title: "已置顶", actions: pinned },
      ...groups.map(group => ({ ...group, actions: group.actions.filter(item => !pinned.includes(item)) }))
        .filter(group => group.actions.length)];
  }

  function create({ id, ariaLabel, site }) {
    const R = globalThis.YouTubeRemote;
    const catalog = R.commandCatalog(site);
    const key = R.pinKey(site);
    let pins = [];
    let storageRevision = 0;
    let groups = [];
    let choices = [];
    let prefix = [];
    let selected = "";
    let title, bindings, ui, host;
    let followFirst = true;
    let error = "";
    let open = false;
    let managing = false;
    const saving = new Set();

    function syncPins(value) {
      const next = R.normalizePins(site, value);
      if (next.length === pins.length && next.every((id, i) => pins[i] === id)) return;
      pins = next;
      if (open) {
        if (followFirst && !managing && !prefix.length) selected = "";
        render();
      }
    }
    chrome.storage.local.get(key).then(stored => {
      if (!storageRevision) syncPins(stored[key]);
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[key]) return;
      storageRevision++;
      syncPins(changes[key].newValue);
    });

    async function togglePin(action) {
      if (saving.has(action)) return;
      const pinned = !pins.includes(action);
      const revision = storageRevision;
      saving.add(action);
      let result;
      try {
        result = await chrome.runtime.sendMessage({ type: "remote:pin-command", action, pinned });
      } catch (_) { /* Keep the last saved state visible on failure. */ }
      finally { saving.delete(action); }
      // A storage notification from a newer write in another tab wins over a late reply.
      if (result?.pins && revision === storageRevision) syncPins(result.pins);
      if (!open) return;
      error = result?.ok ? "" : result?.error === "limit" ? "已满，请先取消一个置顶" : "置顶未保存，请重试";
      updateSelection();
    }

    function make(tag, text, className = "") {
      const element = document.createElement(tag);
      if (text) element.textContent = text;
      if (className) element.className = className;
      return element;
    }
    function ensure() {
      if (host) return;
      host = make("div");
      host.id = id;
      host.hidden = true;
      const shadow = host.attachShadow({ mode: "open" });
      const style = make("style", R.PANEL_FRAME + STYLE);
      const panel = make("section", "", "panel");
      panel.setAttribute("aria-label", ariaLabel);
      const header = make("header");
      const heading = make("h2");
      const counter = make("span", "", "counter");
      header.append(heading, counter);
      const subtitle = make("p", "", "subtitle");
      subtitle.setAttribute("role", "status");
      const progress = make("div", "", "progress");
      const rows = make("div", "", "rows");
      rows.setAttribute("role", "listbox");
      rows.setAttribute("aria-label", ariaLabel);
      rows.tabIndex = -1;
      const glass = make("div", "", "selection-glass");
      glass.setAttribute("aria-hidden", "true");
      const footer = make("div", "", "footer");
      panel.append(header, subtitle, progress, rows, footer);
      shadow.append(style, panel);
      ui = { heading, counter, subtitle, progress, rows, glass, footer };
      window.addEventListener("resize", () => { if (open) layout(); });
      document.addEventListener("fullscreenchange", () => { if (open) { mount(); layout(); } });
    }
    function mount() {
      const parent = document.fullscreenElement || document.documentElement;
      if (host.parentElement !== parent) parent.append(host);
    }
    function renderHelp() {
      ui.heading.textContent = managing ? "管理置顶" : title;
      ui.progress.hidden = !prefix.length;
      ui.subtitle.hidden = !!prefix.length;
      if (prefix.length) {
        ui.progress.replaceChildren(make("span", "已输入"),
          ...prefix.map(value => make("kbd", R.label(value))), make("span", `剩余 ${choices.length} 项`, "empty"));
      }
      const help = (value, text) => {
        const hint = make("span");
        hint.append(make("b", value), text);
        return hint;
      };
      const confirm = !bindings.confirm || bindings.confirm === "Enter" ? "确认" : R.label(bindings.confirm);
      const back = !bindings.back || bindings.back === "Escape" ? "返回" : R.label(bindings.back);
      ui.footer.replaceChildren();
      if (prefix.length) ui.footer.append(help("Backspace", "撤销"));
      else ui.footer.append(help("↑↓", "选择"));
      if (!managing && !prefix.length) ui.footer.append(help("←→", "组合"));
      ui.footer.append(help(confirm, managing ? "置顶 / 取消" : "执行"), help(back, managing ? "完成" : "关闭"));
    }
    function renderRow(item) {
      const row = make("div", "", "row");
      row.dataset.action = item.action;
      row.id = `${id}-${item.action}`;
      row.setAttribute("role", "option");
      row.append(icon(item.action), make("span", item.label));
      if (managing) {
        const rank = pins.indexOf(item.action) + 1;
        row.setAttribute("aria-checked", String(!!rank));
        const check = make("div", rank ? `置顶 ${rank}` : "", rank ? "check on" : "check");
        check.append(icon(rank ? "checked" : "unchecked"));
        row.append(check);
      } else {
        const keys = make("div", "", prefix.length ? "keys active" : "keys");
        if (item.keys?.length) item.keys.forEach((key, index) => {
          const badge = make("kbd", R.label(key), index < prefix.length ? "used" : index === prefix.length ? "next" : "");
          if (key.startsWith("Arrow")) badge.classList.add("arrow");
          keys.append(badge);
        });
        else if (item.hint) keys.append(make("kbd", item.hint));
        else keys.append(make("span", "菜单选择", "empty"));
        row.append(keys);
      }
      return row;
    }
    function render() {
      const visible = panelGroups(groups, pins, managing, catalog);
      const sections = [];
      choices = [];
      for (const group of visible) {
        const items = group.actions.filter(item => prefix.every((key, i) => item.keys?.[i] === key));
        if (!items.length) continue;
        choices.push(...items);
        const section = make("div", "", group.secondary ? "group secondary" : "group");
        section.dataset.group = group.id;
        section.setAttribute("role", "group");
        section.setAttribute("aria-label", group.title);
        const heading = make("div", group.title, "group-title");
        if (group.id === "pinned") heading.prepend(icon("star"));
        heading.setAttribute("aria-hidden", "true");
        section.append(heading, ...items.map(renderRow));
        sections.push(section);
      }
      if (!choices.some(item => item.action === selected)) selected = choices[0]?.action || "";
      host.dataset.managing = String(managing);
      host.dataset.prefix = prefix.join(",");
      host.dataset.candidates = String(choices.length);
      ui.rows.replaceChildren(ui.glass, ...sections);
      renderHelp();
      layout();
    }
    // Fit six complete commands, including any intervening group headings.
    function layout() {
      const sixth = ui.rows.querySelectorAll(".row")[5];
      ui.rows.style.maxHeight = sixth ? `${sixth.offsetTop + sixth.offsetHeight}px` : "";
      ui.glass.style.transition = "none";
      updateSelection();
      ui.glass.getBoundingClientRect();
      ui.glass.style.removeProperty("transition");
    }
    function updateSelection() {
      host.dataset.selected = selected;
      const index = choices.findIndex(item => item.action === selected);
      ui.counter.textContent = managing ? `已置顶 ${pins.length} / ${R.PIN_LIMIT}` : `${index + 1} / ${choices.length}`;
      ui.subtitle.textContent = error || (managing ? `按勾选顺序排列，最多置顶 ${R.PIN_LIMIT} 项`
        : index === 0 ? "↑ 管理置顶" : "回到首项按 ↑ 管理置顶");
      ui.subtitle.classList.toggle("error", !!error);
      let active;
      for (const row of ui.rows.querySelectorAll(".row")) {
        const chosen = row.dataset.action === selected;
        row.classList.toggle("selected", chosen);
        row.setAttribute("aria-selected", String(chosen));
        if (chosen) active = row;
      }
      ui.glass.hidden = !active;
      if (!active) {
        ui.rows.removeAttribute("aria-activedescendant");
        return;
      }
      ui.rows.setAttribute("aria-activedescendant", active.id);
      ui.glass.style.height = `${active.offsetHeight}px`;
      ui.glass.style.transform = `translateY(${active.offsetTop}px)`;
      const list = ui.rows;
      if (!index) list.scrollTop = 0;
      else if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
      else if (active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight)
        list.scrollTop = active.offsetTop + active.offsetHeight - list.clientHeight;
      // Don't leave a fragment of a label at either edge of a short viewport.
      const top = list.scrollTop, bottom = top + list.clientHeight;
      for (const node of list.querySelectorAll(".row,.group-title")) {
        const start = node.offsetTop, end = start + node.offsetHeight;
        const partial = (start < top && end > top) || (start < bottom && end > bottom);
        node.style.visibility = node !== active && partial ? "hidden" : "";
      }
    }
    function openPanel(nextGroups, settings, heading = "播放控制") {
      groups = nextGroups.filter(group => group.actions.length);
      if (!groups.length) return false;
      bindings = settings.bindings;
      title = heading;
      prefix = [];
      selected = error = "";
      followFirst = true;
      managing = false;
      open = true;
      ensure();
      host.dataset.open = "1";
      host.dataset.total = String(groups.reduce((sum, group) => sum + group.actions.length, 0));
      host.hidden = false;
      mount();
      render();
      ui.rows.focus({ preventScroll: true });
      return true;
    }
    function close() {
      open = managing = false;
      prefix = [];
      error = "";
      if (!host) return;
      host.shadowRoot.activeElement?.blur();
      host.dataset.open = "0";
      host.dataset.managing = "false";
      host.hidden = true;
    }
    function move(delta, repeat) {
      const index = choices.findIndex(item => item.action === selected);
      error = "";
      if (!managing && index === 0 && delta < 0 && !repeat) {
        managing = true;
        render();
        return;
      }
      selected = choices[index + delta]?.action || selected;
      followFirst = false;
      if (repeat) layout();
      else updateSelection();
    }
    // The site handles only dismissal and actual command execution. A prefix owns all
    // subsequent direction keys, while pin management never emits a playback action.
    function handleKey(event) {
      if (!open) return;
      const value = R.chord(event);
      if (!value) return;
      if (event.key === "Escape" || value === bindings.back) {
        if (event.repeat) return;
        if (!managing) return { close: true };
        managing = false;
        followFirst = true;
        selected = error = "";
        render();
        return;
      }
      const direction = R.resolve({ bindings }, value);
      if (!prefix.length && (direction === "up" || (!direction && value === "ArrowUp"))) return move(-1, event.repeat);
      if (!prefix.length && (direction === "down" || (!direction && value === "ArrowDown"))) return move(1, event.repeat);
      if (event.repeat) return;
      if (value === "Enter" || value === bindings.confirm) {
        if (managing) { if (selected) void togglePin(selected); return; }
        return { action: selected };
      }
      if (managing) return;
      error = "";
      followFirst = false;
      if (event.key === "Backspace") {
        prefix.pop();
        render();
        return;
      }
      // An explicitly recorded step takes precedence over a direction alias.
      const matches = step => choices.filter(item => item.keys?.[prefix.length] === step);
      let step = value;
      let next = matches(step);
      if (!next.length && ["left", "right", "up", "down"].includes(direction)) {
        step = "Arrow" + direction[0].toUpperCase() + direction.slice(1);
        next = matches(step);
      }
      const exact = next.find(item => item.keys.length === prefix.length + 1);
      if (exact) return { action: exact.action };
      if (next.length) prefix.push(step);
      else {
        prefix = [];
        error = "没有匹配，已重置，请重试";
      }
      render();
    }
    return { open: openPanel, close, handleKey, managing: () => managing };
  }

  return { create, createStatus, panelGroups };
});
