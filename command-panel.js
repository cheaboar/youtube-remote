(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RemoteCommandPanel = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";

  const STYLE = `
    .subtitle,.progress{flex:none;margin:6px 4px 4px;padding:0 10px;min-height:28px;border-radius:14px;color:var(--soft);
      font-size:16px;line-height:28px;overflow-wrap:anywhere}
    .progress{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
    .progress .empty{margin-left:auto}
    .subtitle.error{color:#fff}
    .locked .rows{flex:1 1 auto;max-height:none!important}
    .group-title{display:flex;align-items:center;gap:7px;height:34px;padding:0 14px;color:var(--soft);
      font-size:15px;font-weight:600;letter-spacing:.05em}
    .group[data-group=pinned] .group-title{color:var(--ink)}
    .group-title svg{width:16px;height:16px;fill:currentColor}
    .keys,.check{display:flex;flex:none;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px;max-width:48%;margin-left:auto}
    kbd{display:grid;place-items:center;min-width:28px;min-height:28px;max-width:100%;padding:2px 6px;border-radius:9px;
      background:var(--chip);box-shadow:inset 0 0 0 1px var(--line);transition:background .16s;
      font-family:inherit;font-size:16px;line-height:1.25;font-weight:600;overflow-wrap:anywhere}
    kbd.arrow{font-family:"Segoe UI Symbol",sans-serif;font-size:17px;font-weight:700;line-height:1}
    .empty{color:var(--soft);font-size:15px}
    .check{gap:8px;color:var(--soft);font-size:16px}
    .check svg{width:24px;height:24px}
    .check.on{color:var(--ink);font-weight:600}
    .row.selected .check,.row.selected .empty{color:#fff}
    .row.selected kbd{background:rgba(0,24,84,.26);box-shadow:inset 0 0 0 1px rgba(255,255,255,.26)}
    .keys .used,.row.selected .keys .used{background:none;box-shadow:none}
    .progress kbd,.keys.active .next{color:var(--next-ink);background:var(--next);box-shadow:none}
    .row.selected .keys.active .next{color:#075dcc;background:#fff;box-shadow:none}
    .secondary .row{font-size:18px}
    .secondary .row:not(.selected){color:var(--soft)}
    .footer{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 12px}
    .footer b{margin-right:5px;color:var(--ink);font-weight:700}
    @media(max-width:440px),(max-height:580px){
      .subtitle,.progress{margin:2px 4px;min-height:24px;font-size:15px;line-height:24px}
      .group-title{height:28px}.secondary .row{font-size:17px}
      kbd{min-width:25px;min-height:25px;padding:1px 4px;font-size:15px}
    }
  `;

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

  function create({ id, ariaLabel, site, rehearsal = false }) {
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
    if (!rehearsal) {
      chrome.storage.local.get(key).then(stored => {
        if (!storageRevision) syncPins(stored[key]);
      }).catch(() => {});
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[key]) return;
        storageRevision++;
        syncPins(changes[key].newValue);
      });
    }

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
      host.hidden = true;
      if (rehearsal) {
        host.dataset.rehearsal = "";
        host.setAttribute("aria-hidden", "true");
      } else host.id = id;
      const shadow = host.attachShadow({ mode: "open" });
      const style = make("style", R.PANEL_STYLE + STYLE);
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
      const footer = make("div", "", "footer");
      panel.append(header, subtitle, progress, rows, footer);
      shadow.append(style, panel);
      const glass = R.createGlass(host, shadow, panel, "36px 0");
      ui = { panel, heading, counter, subtitle, progress, rows, footer, glass, list: R.createList(rows, glass) };
      if (rehearsal) return;
      window.addEventListener("resize", () => { if (open) adapt(); });
      document.addEventListener("fullscreenchange", () => { if (open) { mount(); adapt(); } });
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
      const rank = managing ? pins.indexOf(item.action) + 1 : 0;
      const signature = JSON.stringify([item.label, managing, rank, item.keys, item.hint, prefix.length]);
      return ui.list.part(item.action, signature, row => {
        row.classList.add("row");
        row.dataset.action = item.action;
        row.id = `${id}-${item.action}`;
        row.setAttribute("role", "option");
        row.replaceChildren(R.glyph(item.action), make("span", item.label));
        if (managing) {
          row.setAttribute("aria-checked", String(!!rank));
          const check = make("div", rank ? `置顶 ${rank}` : "", rank ? "check on" : "check");
          check.append(R.glyph(rank ? "checked" : "unchecked"));
          row.append(check);
          return;
        }
        row.removeAttribute("aria-checked");
        const keys = make("div", "", prefix.length ? "keys active" : "keys");
        if (item.keys?.length) item.keys.forEach((key, index) => {
          const badge = make("kbd", R.label(key), index < prefix.length ? "used" : index === prefix.length ? "next" : "");
          if (key.startsWith("Arrow")) badge.classList.add("arrow");
          keys.append(badge);
        });
        else if (item.hint) keys.append(make("kbd", item.hint));
        else keys.append(make("span", "菜单选择", "empty"));
        row.append(keys);
      });
    }
    function renderGroup(group, items) {
      const section = ui.list.part(`group:${group.id}`, `${group.title}/${!!group.secondary}`, node => {
        node.className = group.secondary ? "group secondary" : "group";
        node.dataset.group = group.id;
        node.setAttribute("role", "group");
        node.setAttribute("aria-label", group.title);
      });
      const heading = ui.list.part(`title:${group.id}`, group.title, node => {
        node.className = "group-title";
        node.textContent = group.title;
        if (group.id === "pinned") node.prepend(R.glyph("star"));
        node.setAttribute("aria-hidden", "true");
      });
      ui.list.arrange(section, [heading, ...items.map(renderRow)]);
      return section;
    }
    function render() {
      const sections = [];
      choices = [];
      for (const group of panelGroups(groups, pins, managing, catalog)) {
        const items = group.actions.filter(item => prefix.every((key, i) => item.keys?.[i] === key));
        if (!items.length) continue;
        choices.push(...items);
        sections.push(renderGroup(group, items));
      }
      if (!choices.some(item => item.action === selected)) selected = choices[0]?.action || "";
      host.dataset.managing = String(managing);
      host.dataset.prefix = prefix.join(",");
      host.dataset.candidates = String(choices.length);
      ui.list.draw(sections);
      renderHelp();
      return layout();
    }
    // Six complete commands stay in view, including any group headings between them. The strip
    // below fades into the next one. Returns whether the panel changed its size.
    function layout() {
      if (!prefix.length) {
        unlock();
        const sixth = ui.rows.querySelectorAll(".row")[5];
        ui.rows.style.maxHeight = sixth ? `${sixth.offsetTop + sixth.offsetHeight + 20}px` : "";
      }
      updateSelection({ still: true });
      return ui.glass.fit();
    }
    // While a combination is typed the panel keeps the height it was opened with; only the list
    // inside it gets shorter.
    function lock() {
      ui.panel.style.height = getComputedStyle(ui.panel).height;
      ui.panel.classList.add("locked");
    }
    function unlock() {
      ui.panel.style.height = "";
      ui.panel.classList.remove("locked");
    }
    // The window or the fullscreen element changed: measure the complete list again first.
    function adapt() {
      const typed = prefix;
      if (typed.length) {
        prefix = [];
        render();
        lock();
        prefix = typed;
        render();
      } else layout();
      ui.glass.judge();
    }
    function updateSelection(motion) {
      host.dataset.selected = selected;
      const index = choices.findIndex(item => item.action === selected);
      ui.counter.textContent = managing ? `已置顶 ${pins.length} / ${R.PIN_LIMIT}` : `${index + 1} / ${choices.length}`;
      ui.subtitle.textContent = error || (managing ? `按勾选顺序排列，最多置顶 ${R.PIN_LIMIT} 项`
        : index === 0 ? "↑ 管理置顶" : "回到首项按 ↑ 管理置顶");
      ui.subtitle.classList.toggle("error", !!error);
      const active = [...ui.rows.querySelectorAll(".row")].find(row => row.dataset.action === selected);
      ui.list.select(active, motion);
      if (active) ui.rows.setAttribute("aria-activedescendant", active.id);
      else ui.rows.removeAttribute("aria-activedescendant");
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
      mount();
      const appearing = ui.glass.reveal();
      ui.list.reset();
      render();
      if (appearing) ui.glass.enter();
      if (!rehearsal) ui.rows.focus({ preventScroll: true });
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
      ui.glass.leave();
    }
    function manage(on) {
      managing = on;
      error = "";
      if (!on) {
        followFirst = true;
        selected = "";
      }
      if (render()) ui.glass.pop();
      ui.list.fade();
    }
    function move(delta, repeat) {
      const index = choices.findIndex(item => item.action === selected);
      error = "";
      if (!managing && index === 0 && delta < 0 && !repeat) return manage(true);
      const next = choices[index + delta];
      if (next) selected = next.action;
      else ui.list.bounce(delta, repeat);
      followFirst = false;
      updateSelection({ held: repeat });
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
        manage(false);
        return;
      }
      const direction = R.resolve({ bindings }, value);
      if (!prefix.length && (direction === "up" || (!direction && value === "ArrowUp"))) return move(-1, event.repeat);
      if (!prefix.length && (direction === "down" || (!direction && value === "ArrowDown"))) return move(1, event.repeat);
      if (event.repeat) return;
      if (value === "Enter" || value === bindings.confirm) {
        ui.list.press();
        if (managing) { if (selected) void togglePin(selected); return; }
        return { action: selected };
      }
      if (managing) return;
      error = "";
      followFirst = false;
      if (event.key === "Backspace") {
        prefix.pop();
        render();
        ui.list.fade();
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
      if (next.length) {
        if (!prefix.length) lock();
        prefix.push(step);
      } else {
        prefix = [];
        error = "没有匹配，已重置，请重试";
      }
      render();
      ui.list.fade();
    }
    function discard() { open = false; host?.remove(); }
    if (!rehearsal) rehearse(R, site);
    return { open: openPanel, close, handleKey, managing: () => managing, discard };
  }

  // The first refraction makes the browser compile shaders, which can hold a frame for a quarter of
  // a second. Play a panel nobody can see once while the page is idle, so that pause does not land
  // in the first double tap. It never takes focus, and any key ends it for good.
  function rehearse(R, site) {
    let timer = 0, panel = null, done = false;
    const later = (step, delay) => { timer = setTimeout(step, delay); };
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      panel?.discard();
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("visibilitychange", wait);
    }
    function onKey() { if (panel) finish(); else wait(); }
    function wait() {
      clearTimeout(timer);
      if (document.hidden) { if (panel) finish(); return; }
      if (!panel && document.readyState === "complete") later(() => requestIdleCallback(play, { timeout: 2000 }), 1000);
    }
    function play() {
      if (done || panel || document.hidden) return;
      if (R.solidGlass()) return finish();
      panel = create({ id: "remote-rehearsal", ariaLabel: "", site, rehearsal: true });
      const actions = Object.entries(R.commandCatalog(site)).map(([action, label]) => ({ action, label, keys: ["ArrowLeft", "ArrowRight"] }));
      const groups = [{ id: "common", title: "常用", actions }], settings = R.cloneDefaults();
      const down = { key: "ArrowDown", code: "ArrowDown" };
      // The first round loses frames to the compiler, and a phase as short as the fade can get lost
      // with them. The second round is cheap and draws every phase.
      let rounds = 2;
      (function round() {
        panel.open(groups, settings);
        later(() => {
          panel.handleKey(down);
          later(() => {
            panel.close();
            later(--rounds ? round : finish, R.LEAVE + 50);
          }, R.SLIDE.duration + 50);
        }, R.ENTER.duration + 50);
      })();
    }
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("visibilitychange", wait);
    if (document.readyState === "complete") wait();
    else window.addEventListener("load", wait, { once: true });
  }

  return { create, panelGroups };
});
