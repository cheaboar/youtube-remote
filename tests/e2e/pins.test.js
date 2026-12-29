const { test, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const R = require("../../remote.js");

const root = path.resolve(__dirname, "../..");
const players = {
  youtube: "https://www.youtube.com/watch?v=p0",
  douyin: "https://www.douyin.com/jingxuan?modal_id=7708049615651704083",
  bilibili: "https://www.bilibili.com/video/BV1demo",
  youku: "https://v.youku.com/video?vid=555"
};
let context, worker, extensionId;
const errors = [];
before(async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "remote-pin-tests-"));
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
    viewport: { width: 1280, height: 720 }
  });
  context.setDefaultTimeout(5000);
  worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  extensionId = new URL(worker.url()).host;
  const youtube = await fs.readFile(path.join(__dirname, "fixture.html"), "utf8");
  const bilibili = await fs.readFile(path.join(root, "store/fixtures/bilibili-video.html"), "utf8");
  const simple = '<!doctype html><video style="width:640px;height:360px"></video>';
  await context.route(/^https?:/, route => {
    const url = route.request().url();
    const body = url === players.bilibili ? bilibili : R.videoSite(url) === "youtube" ? youtube : simple;
    return route.fulfill({ contentType: "text/html; charset=utf-8", body });
  });
  context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
  await fs.mkdir("test-results", { recursive: true });
});
beforeEach(async () => {
  await worker.evaluate(async ({ keys, settings }) => {
    await chrome.storage.local.remove(keys);
    await chrome.storage.local.set({ remoteSettings: settings });
  }, { keys: Object.keys(players).map(R.pinKey), settings: R.cloneDefaults() });
});
after(async () => { await context?.close(); });
const panelId = site => site === "youtube" ? "#youtube-remote-sequences" : `#${site}-remote-panel`;
const press = (page, key) => page.keyboard.press(key);
async function player(site) {
  const page = await context.newPage();
  await page.goto(players[site]);
  await page.locator(`#${site}-remote-status[data-region=player]`).waitFor();
  return page;
}
async function open(page, site, confirm = "Enter") {
  await press(page, confirm); await press(page, confirm);
  const panel = page.locator(panelId(site));
  await panel.waitFor();
  return panel;
}
const ids = list => list.evaluateAll(nodes => nodes.map(node => node.dataset.action));
const pinned = panel => ids(panel.locator('[data-group="pinned"] .row'));
const saved = site => worker.evaluate(async key => (await chrome.storage.local.get(key))[key], R.pinKey(site));
async function toggle(page, panel, button = "Enter") {
  const row = panel.locator(".row.selected");
  const next = (await row.getAttribute("aria-checked")) !== "true";
  await press(page, button);
  await panel.locator(`.row.selected[aria-checked="${next}"]`).waitFor();
}

for (const site of Object.keys(players)) {
  test(`${site} pins stay ordered across removal, re-add, limit and reload without executing a command`, async () => {
    const page = await player(site);
    const panel = await open(page, site);
    const actions = await ids(panel.locator(".row"));
    const initial = await page.locator("video").first().evaluate(v => [v.paused, v.muted, v.volume]);
    assert.equal(actions[0], "togglePlayback");
    assert.deepEqual(await pinned(panel), []);
    await press(page, "ArrowDown");
    await page.keyboard.down("ArrowUp"); await page.keyboard.down("ArrowUp"); await page.keyboard.up("ArrowUp");
    assert.equal(await panel.getAttribute("data-managing"), "false");
    await press(page, "ArrowUp");
    assert.equal(await panel.getAttribute("data-managing"), "true");
    await press(page, "ArrowRight"); await press(page, "ArrowRight");
    assert.equal(await panel.getAttribute("data-prefix"), "");
    for (let i = 0; i < 4; i++) {
      await toggle(page, panel);
      await press(page, "ArrowDown");
    }
    await press(page, "Enter");
    await panel.getByText("已满，请先取消一个置顶").waitFor();
    assert.deepEqual(await saved(site), actions.slice(0, 4));
    for (let i = 0; i < 4; i++) await press(page, "ArrowUp");
    await toggle(page, panel); await toggle(page, panel);
    const order = [...actions.slice(1, 4), actions[0]];
    assert.deepEqual(await saved(site), order);
    assert.deepEqual(await page.locator("video").first().evaluate(v => [v.paused, v.muted, v.volume]), initial);
    assert.equal(await page.locator("#youtube-remote-browser").isVisible(), false);
    await press(page, "Escape");
    assert.deepEqual(await pinned(panel), order);
    assert.deepEqual(await ids(panel.locator(".row")), [...order, ...actions.slice(4)]);
    assert.equal(await panel.getAttribute("data-selected"), order[0]);
    await press(page, "Escape"); await panel.waitFor({ state: "hidden" });
    await page.reload();
    await page.locator(`#${site}-remote-status[data-region=player]`).waitFor();
    await open(page, site);
    assert.deepEqual(await pinned(panel), order);
    assert.equal(await panel.getAttribute("data-selected"), order[0]);
    await press(page, "ArrowLeft");
    assert.ok((await ids(panel.locator(".row"))).includes("mute"));
    await press(page, "ArrowDown");
    if (site === "youtube") await press(page, "ArrowLeft");
    await panel.waitFor({ state: "hidden" });
    assert.notEqual(await page.locator("video").first().evaluate(v => v.muted), initial[1]);
    await page.close();
  });
}

test("holding confirm cannot trigger browser entry or repeatedly toggle the highlighted pin", async () => {
  const page = await player("youtube");
  await press(page, "Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  const panel = page.locator(panelId("youtube"));
  await panel.waitFor();
  await press(page, "ArrowUp");
  await page.keyboard.down("Enter");
  await panel.locator('.row.selected[aria-checked=true]').waitFor();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await press(page, "Escape");
  assert.deepEqual(await pinned(panel), ["togglePlayback"]);
  assert.equal(await page.locator("#youtube-remote-browser").isVisible(), false);
  await page.close();
});

test("remapped controls work in management and temporarily unavailable pins can be removed", async () => {
  const settings = R.cloneDefaults();
  Object.assign(settings.bindings, { up: "F6", down: "F7", confirm: "F8", back: "F9", browser: "F8" });
  settings.sequences.mute = ["ArrowLeft", "KeyQ"];
  await worker.evaluate(value => chrome.storage.local.set({ remoteSettings: value }), settings);
  const page = await player("youtube");
  await page.locator('#youtube-remote-status[data-confirm="F8"]').waitFor();
  const panel = await open(page, "youtube", "F8");
  await press(page, "F6"); await press(page, "F7"); await toggle(page, panel, "F8");
  await press(page, "F9");
  assert.deepEqual(await pinned(panel), ["mute"]);
  assert.deepEqual(await panel.locator(".row.selected kbd").allTextContents(), ["←", "Q"]);
  await press(page, "F9");
  await page.goto("https://www.youtube.com/");
  await page.locator('#youtube-remote-status[data-confirm="F8"]').waitFor();
  await open(page, "youtube", "F8");
  assert.deepEqual(await pinned(panel), []);
  assert.deepEqual(await saved("youtube"), ["mute"]);
  await press(page, "F6");
  await panel.locator('[data-group=unavailable] [data-action=mute]').waitFor();
  const count = await panel.locator(".row").count();
  for (let i = 1; i < count; i++) await press(page, "F7");
  await press(page, "F8");
  await panel.locator('[data-group=unavailable]').waitFor({ state: "detached" });
  assert.deepEqual(await saved("youtube"), []);
  await page.close();
});

test("different sites keep their own pins and changes arrive in another open tab", async () => {
  const first = await player("douyin");
  const second = await player("douyin");
  const other = await player("youku");
  await first.bringToFront();
  const panel = await open(first, "douyin");
  await press(first, "ArrowUp"); await toggle(first, panel);
  await other.bringToFront();
  const otherPanel = await open(other, "youku");
  assert.deepEqual(await pinned(otherPanel), []);
  await press(other, "ArrowUp"); await press(other, "ArrowDown"); await toggle(other, otherPanel);
  await second.bringToFront();
  assert.deepEqual(await pinned(await open(second, "douyin")), ["togglePlayback"]);
  assert.deepEqual(await saved("youku"), ["seekBackward"]);
  await Promise.all([first.close(), second.close(), other.close()]);
});

test("popup uses the current site's entry gesture and exposes only live panel commands", async () => {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 348, height: 600 });
  const page = await context.newPage();
  for (const [url, panel, taps] of [
    ["https://www.youtube.com/", true, "三击"],
    ["https://www.douyin.com/jingxuan", false, "三击"],
    [players.douyin, true, "三击"],
    ["https://www.bilibili.com/", false, "三击"],
    [players.bilibili, true, "三击"],
    ["https://www.youku.com/ku/webhome", false, "三击"],
    [players.youku, true, "三击"],
    ["https://remote-fixture.test/", false, "双击"]
  ]) {
    await page.goto(url);
    const site = R.videoSite(url);
    if (site) await page.locator(`#${site}-remote-status`).waitFor();
    await page.bringToFront();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.locator(".shortcut").first().waitFor();
    const shortcuts = await popup.locator("#shortcuts").textContent();
    assert.equal(shortcuts.includes("指令面板"), panel, url);
    assert.ok(shortcuts.includes("浏览器模式" + taps), url);
    assert.equal(await popup.evaluate(() => document.documentElement.scrollHeight <= 600), true);
    if (url === players.douyin) {
      assert.match(await popup.locator("#double-help").textContent(), /切换视频/);
      await popup.screenshot({ path: "test-results/remote-popup.png", clip: {
        x: 0, y: 0, width: 348, height: await popup.locator("body").evaluate(node => node.offsetHeight)
      } });
    }
  }
  await page.close();
  await popup.close();
});

const screens = [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }, { width: 380, height: 420 }];
async function inspectLayout(panel) {
  // Resize handlers run with the next frame, and a panel that is still springing has no final box.
  await panel.evaluate(host => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    .then(() => Promise.allSettled(host.shadowRoot.querySelector(".panel").getAnimations().map(motion => motion.finished))));
  const layout = await panel.evaluate(host => {
    const root = host.shadowRoot;
    const list = root.querySelector(".rows").getBoundingClientRect();
    const bounds = root.querySelector(".panel").getBoundingClientRect();
    const rows = [...root.querySelectorAll(".row")];
    const visible = rows.filter(row => {
      const box = row.getBoundingClientRect();
      return box.top >= list.top - 1 && box.bottom <= list.bottom + 1;
    });
    return {
      fits: bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
      focused: visible.some(row => row.getAttribute("aria-selected") === "true"),
      overflow: [...root.querySelectorAll(".panel,.rows,.row,.keys,.footer")].some(node => node.scrollWidth > node.clientWidth + 1),
      width: bounds.width, count: visible.length
    };
  });
  assert.ok(layout.fits && layout.focused && !layout.overflow, JSON.stringify(layout));
  return layout;
}
test("six-row playback, pin management and browser menus adapt to television and compact viewports", async () => {
  const page = await player("bilibili");
  const panel = await open(page, "bilibili");
  await press(page, "ArrowUp");
  await toggle(page, panel);
  for (let i = 0; i < 4; i++) await press(page, "ArrowDown");
  await toggle(page, panel);
  await press(page, "ArrowUp"); await toggle(page, panel);
  for (const mode of ["manage", "playback", "browser"]) {
    for (const size of screens) {
      await page.setViewportSize(size);
      if (mode !== "browser") {
        const layout = await inspectLayout(panel);
        if (size.width > 400) {
          assert.equal(layout.count, 6);
          assert.ok(layout.width >= 360 && layout.width <= 400);
        }
      }
      await page.screenshot({ path: `test-results/remote-${mode}-${size.width}.png`, animations: "disabled" });
    }
    if (mode === "manage") {
      await press(page, "Escape");
      assert.deepEqual(await pinned(panel), ["togglePlayback", "fullscreen", "mute"]);
      await press(page, "ArrowDown");
    } else if (mode === "playback") {
      await press(page, "Escape");
      for (let i = 0; i < 3; i++) await press(page, "Enter");
      const browser = page.locator("#youtube-remote-browser");
      await browser.and(page.locator('[data-phase="direct"]')).waitFor();
      await press(page, "Enter");
      await page.locator('#youtube-remote-browser[data-phase="titles"][data-group="tabs"]').waitFor();
      for (const group of ["sites", "common"]) {
        await press(page, "ArrowLeft");
        await page.locator(`#youtube-remote-browser[data-group="${group}"]`).waitFor();
      }
    }
  }
  await page.close();
});

test("no uncaught errors from panel management or shortcut help", () => assert.deepEqual(errors, []));
