"use strict";
const R = globalThis.YouTubeRemote;
let homeSite = "youtube";
let renderVersion = 0;
const HOMES = {
  douyin: "https://www.douyin.com/jingxuan",
  bilibili: "https://www.bilibili.com/",
  youku: "https://www.youku.com/ku/webhome",
  youtube: "https://www.youtube.com/"
};
const SITE_NAMES = { douyin: "抖音", bilibili: "B站", youku: "优酷", youtube: "YouTube" };
const REMOTE_BUTTONS = {
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
  Enter: "确认键", NumpadEnter: "确认键", Return: "确认键",
  Escape: "返回键", Backspace: "返回键"
};
const remoteLabel = value => REMOTE_BUTTONS[value] || R.label(value);
const SITE_ORIGINS = ["http://*/*", "https://*/*"];

async function currentPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url || "";
  const site = R.videoSite(url);
  // Ask the controller so modal players, recommendation rails and missing controls
  // follow the same rules here as when the remote is actually used.
  const controls = site && await chrome.tabs.sendMessage(tab.id, { type: "remote:page-controls" },
    { frameId: 0 }).catch(() => null);
  const actions = controls?.site === site ? controls.actions : [];
  return { site, url, actions, player: actions.includes("togglePlayback") };
}

function paintHelp(page, settings, active, granted) {
  const { site, url, actions, player } = page;
  const { bindings, doubles } = settings;
  const list = document.getElementById("shortcuts");
  list.replaceChildren();
  const row = (name, keys, times = "") => {
    if (!keys.some(Boolean)) return;
    const wrap = document.createElement("div");
    wrap.className = "shortcut";
    const dt = document.createElement("dt");
    dt.textContent = name;
    const dd = document.createElement("dd");
    dd.className = "key-combo";
    if (times) {
      const count = document.createElement("span");
      count.className = "times";
      count.textContent = times;
      dd.append(count);
    }
    for (const key of keys.filter(Boolean)) {
      const kbd = document.createElement("kbd");
      kbd.textContent = remoteLabel(key);
      dd.append(kbd);
    }
    wrap.append(dt, dd);
    list.append(wrap);
  };
  const note = document.getElementById("sequence-help");
  const help = document.getElementById("double-help");
  const directions = [bindings.up, bindings.down, bindings.left, bindings.right];
  const shorts = site === "youtube" && url.includes("/shorts/");
  const google = /^https:\/\/www\.google\.com(?:\.hk)?\/search/.test(url);
  const ordinary = /^https?:/.test(url) && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)\//.test(url);
  let description = "", extra = "";
  if (active) {
    row("切换标签 / 前进后退", directions);
    row("打开菜单 / 执行", [bindings.confirm]);
    row("逐层返回", [bindings.back]);
    description = "浏览器遥控已开启。菜单内用 ←→ 切换分类，↑↓ 选择，确认执行。";
  } else {
    if (site) {
      row(player ? "播放控制" : "选片 / 移动", directions);
      row(player ? "播放 / 暂停" : "打开 / 播放", [bindings.confirm]);
      if (actions.length) row("指令面板", [bindings.confirm], "双击");
    }
    if (site || ordinary) row("浏览器模式", [bindings.browser], site ? "三击" : "双击");
    if (site) row("逐层返回", [bindings.back]);
    if (site && actions.length && bindings.confirm) {
      const map = settings[site === "youtube" ? "sequences" : site + "Sequences"];
      const catalog = R.commandCatalog(site);
      const samples = actions.filter(action => map[action]?.length).slice(0, 3)
        .map(action => `${map[action].map(R.label).join(" ")} ${catalog[action]}`);
      description = "面板内 ↑↓ 选择，确认执行。在第一项按 ↑ 管理置顶，每站最多 4 项。";
      if (samples.length) description += "\n" + samples.join(" · ");
    } else if (site && !bindings.confirm) description = "请在设置中绑定确认键。";
    else if (site && site !== "youtube") description = "在播放器中双击确认键可打开指令面板。";
    else if (site) description = "刷新网页后可使用站点遥控。";
    else if (google) description = "双击 → 筛选搜索结果，↑↓ 选择，←→ 翻页。";
    else if (!ordinary) description = "当前页面无法接收遥控按键，请切换到普通网页。";
    else description = granted ? "进入浏览器模式后，↑↓ 切换标签，←→ 后退或前进，确认打开菜单。" : "授权访问普通网页后可使用浏览器遥控。";
    if (site === "youtube" && player) {
      extra = (shorts ? R.SHORTS_DOUBLE_ACTIONS : R.DOUBLE_ACTIONS).filter(action => doubles[action])
        .map(action => `双击 ${remoteLabel(doubles[action])} ${R.DOUBLE_LABELS[action] || R.ACTIONS[action]}`).join(" · ");
    } else if (player) {
      const vertical = site === "douyin" ? (new URL(url).searchParams.get("modal_id") ? "切换视频" : "翻页") : "调音量";
      extra = `↑↓ ${vertical} · ←→ 快进退` + (bindings.down ? ` · 双击 ${remoteLabel(bindings.down)} 右侧视频` : "");
    }
  }
  note.textContent = description;
  help.textContent = extra;
  help.hidden = !extra;
}

async function render() {
  const version = ++renderVersion;
  const [stored, page, granted, mode] = await Promise.all([
    chrome.storage.local.get("remoteSettings"),
    currentPage().catch(() => ({ site: "", url: "", actions: [] })),
    chrome.permissions.contains({ origins: SITE_ORIGINS }).catch(() => false),
    chrome.runtime.sendMessage({ type: "remote:browser-state" }).catch(() => null)
  ]);
  if (version !== renderVersion) return;
  const settings = R.normalize(stored.remoteSettings);
  const active = !!mode?.state?.active;
  const button = document.getElementById("global");
  document.getElementById("enabled").checked = settings.enabled;
  homeSite = page.site || "youtube";
  document.getElementById("home").title = `在当前标签页打开${SITE_NAMES[homeSite]}首页`;
  paintHelp(page, settings, active, granted);
  button.dataset.active = String(active);
  button.dataset.granted = String(granted);
  button.textContent = active ? "退出浏览器模式" : granted ? "浏览器全局遥控已启用 · 查看设置" : "启用浏览器全局遥控";
}
document.getElementById("global").addEventListener("click", async event => {
  const button = event.currentTarget;
  if (button.dataset.active === "true") {
    await chrome.runtime.sendMessage({ type: "remote:browser-exit" }).catch(() => null);
  } else if (button.dataset.granted === "true") {
    return chrome.runtime.openOptionsPage();
  } else if (await chrome.permissions.request({ origins: SITE_ORIGINS }).catch(() => false)) {
    await chrome.runtime.sendMessage({ type: "remote:browser-permission-sync" }).catch(() => null);
  }
  void render();
});
document.getElementById("enabled").addEventListener("change", async (event) => {
  const stored = await chrome.storage.local.get("remoteSettings"); const settings = R.normalize(stored.remoteSettings);
  settings.enabled = event.target.checked; await chrome.storage.local.set({ remoteSettings: settings });
});
document.getElementById("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.getElementById("home").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active tab");
    await chrome.tabs.update(tab.id, { url: HOMES[homeSite] || HOMES.youtube });
    window.close();
  } catch (_) {
    button.disabled = false;
    button.textContent = "重试首页";
  }
});
chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes.remoteSettings) void render(); });
void render();
