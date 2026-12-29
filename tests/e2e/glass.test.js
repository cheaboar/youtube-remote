const { test, before, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const R = require("../../remote.js");

// The glass, its motion and its fallbacks on the playback panel. The browser menu shares the code but
// has a closed shadow root, so its own motion is covered in browser-mode.test.js.
const root = path.resolve(__dirname, "../..");
const video = '<div id="player" style="width:640px;height:360px"><video style="width:100%;height:100%"></video></div>';
const cover = "position:fixed;inset:0;width:100%;height:100%";
// Rules a page could apply to anything placed next to its body, important ones included.
const loud = `<style>html>div{font:400 14px/1.1 serif;letter-spacing:4px;text-transform:uppercase;cursor:none;user-select:none;opacity:.5;zoom:1.5}
  html>div{direction:rtl!important;display:inline!important;position:static!important;inset:auto!important;transform:none!important;font-size:11px!important}</style>`;
// Youku's home page: a fixed bar, and every card in a column of its own size that cuts off the rest.
const column = id => `<div class="g-col"><div class="yk_card_a1"><a href="https://v.youku.com/video?vid=${id}">${id}</a></div></div>`;
const columns = `<style>header{position:fixed;inset:0 0 auto;z-index:9;height:76px;background:#111}
  .g-col{display:inline-block;width:200px;height:250px;margin:0 12px 40px 0;vertical-align:top;overflow:hidden}
  .yk_card_a1{height:250px;background:#345}</style><body style="margin:0;padding:120px 0 200px;background:#fff"><header></header>
  <main style="width:860px">${Array.from({ length: 20 }, (_, i) => column(100 + i)).join("")}</main>`;
const scenes = {
  columns,
  loud: `${loud}<body style="background:#fff">${video}`,
  light: `<body style="background:#fff">${video}`,
  dark: `<body style="background:#101014">${video}`,
  scheme: `<html style="color-scheme:dark"><body>${video}`,
  video: `<body style="background:#fff"><video style="${cover}"></video>`,
  canvas: `<body style="background:#fff">${video}<canvas style="${cover}"></canvas>`,
  veil: `<body style="background:#fff">${video}<div style="${cover};background:rgba(0,0,0,.6)"></div>`,
  haze: `<body style="background:#fff">${video}<div style="${cover};background:rgba(0,0,0,.3)"></div>`
};
const HOST = "#youku-remote-panel";
let context, worker;
const errors = [];

before(async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "remote-glass-tests-"));
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
    viewport: { width: 1280, height: 720 }
  });
  context.setDefaultTimeout(6000);
  worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const youtube = await fs.readFile(path.join(__dirname, "fixture.html"), "utf8");
  await context.route(/^https?:/, route => {
    const url = new URL(route.request().url());
    const body = url.host === "www.youtube.com" ? youtube : `<!doctype html>${scenes[url.searchParams.get("scene")] || scenes.light}`;
    return route.fulfill({ contentType: "text/html; charset=utf-8", body });
  });
  context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
  await context.addInitScript(() => {
    // Keys sent from inside the page can be read back in the same task, before any frame is drawn.
    window.tap = (key, repeat = false) => {
      for (const type of repeat ? ["keydown"] : ["keydown", "keyup"]) {
        document.body.dispatchEvent(new KeyboardEvent(type, { key, code: key, repeat, bubbles: true, cancelable: true }));
      }
    };
    window.inside = (host, selector) => document.querySelector(host).shadowRoot.querySelector(selector);
    window.lasting = (node, time) => node.getAnimations().filter(motion => motion.effect.getTiming().duration === time);
    window.rehearsals = [];
    new MutationObserver(records => {
      for (const { addedNodes, removedNodes } of records) for (const [type, nodes] of [["start", addedNodes], ["end", removedNodes]]) {
        for (const node of nodes) if (node.dataset && "rehearsal" in node.dataset) window.rehearsals.push({ type, at: performance.now() });
      }
    }).observe(document, { childList: true, subtree: true });
  });
});
beforeEach(async () => {
  await worker.evaluate(async ({ key, settings }) => {
    await chrome.storage.local.remove(key);
    await chrome.storage.local.set({ remoteSettings: settings });
  }, { key: R.pinKey("youku"), settings: R.cloneDefaults() });
});
after(async () => { await context?.close(); });

const press = (page, key) => page.keyboard.press(key);
async function player(scene = "light", media = []) {
  const page = await context.newPage();
  if (media.length) {
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setEmulatedMedia", { features: media });
  }
  await page.goto(`https://v.youku.com/video?vid=555&scene=${scene}`);
  await page.locator("#youku-remote-status[data-region=player]").waitFor();
  return page;
}
async function open(page) {
  await press(page, "Enter"); await press(page, "Enter");
  const panel = page.locator(HOST);
  await panel.waitFor();
  return panel;
}
const tone = panel => panel.locator(".panel").getAttribute("data-tone");
const height = panel => panel.locator(".panel").evaluate(box => box.offsetHeight);
const resting = page => page.waitForFunction(host => [".track", ".selection-glass", ".lens", ".panel"]
  .every(selector => !inside(host, selector).getAnimations().length), HOST);

test("the glass takes its tone from what is behind it and only bends and blurs in the outer shell", async () => {
  for (const [scene, expected] of [["light", "light"], ["dark", "dark"], ["scheme", "dark"], ["video", "dark"],
    ["canvas", "dark"], ["veil", "dark"], ["haze", "light"]]) {
    const page = await player(scene);
    const panel = await open(page);
    assert.equal(await tone(panel), expected, scene);
    const filters = await page.evaluate(host => [...document.querySelector(host).shadowRoot.querySelectorAll(".panel,.panel *")]
      .filter(node => getComputedStyle(node).backdropFilter !== "none").map(node => node.className), HOST);
    assert.deepEqual(filters, ["panel glass", "lens"]);
    await page.close();
  }
});

test("the tone is settled on opening and judged again only when the window or the fullscreen element changes", async () => {
  const page = await player("light");
  const panel = await open(page);
  assert.equal(await tone(panel), "light");
  await page.evaluate(() => { document.body.style.background = "#000"; });
  await press(page, "ArrowDown"); await press(page, "ArrowUp"); await press(page, "ArrowUp");
  assert.equal(await panel.getAttribute("data-managing"), "true");
  assert.equal(await tone(panel), "light");
  await page.setViewportSize({ width: 1200, height: 700 });
  await panel.locator('.panel[data-tone="dark"]').waitFor();
  await page.evaluate(() => { document.body.style.background = "#fff"; });
  await page.setViewportSize({ width: 1280, height: 720 });
  await panel.locator('.panel[data-tone="light"]').waitFor();
  await page.evaluate(() => document.querySelector("#player").requestFullscreen());
  await panel.locator('.panel[data-tone="dark"]').waitFor();
  assert.equal(await page.evaluate(host => document.fullscreenElement.contains(document.querySelector(host)), HOST), true);
  await page.close();
});

test("page rules for everything beside its body reach neither the panel nor the hint", async () => {
  // Every computed value and the place of the hosts and of what they show has to match a plain page.
  const looks = async scene => {
    const page = await player(scene);
    const read = (host, selectors) => page.evaluate(({ host, selectors }) => {
      const root = document.querySelector(host);
      return [root, ...selectors.map(selector => root.shadowRoot.querySelector(selector))].map(node => {
        const style = getComputedStyle(node), box = node.getBoundingClientRect();
        return { ...Object.fromEntries([...style].map(name => [name, style.getPropertyValue(name)])), box: [box.x, box.y, box.width, box.height].join(" ") };
      });
    }, { host, selectors });
    await page.waitForFunction(() => !inside("#youku-remote-status", ".glass").getAnimations().length);
    const hint = await read("#youku-remote-status", [".glass", "strong", "span"]);
    await open(page);
    await resting(page);
    const panel = await read(HOST, [".panel", "h2", ".row:not(.selected) > span", ".footer"]);
    await page.close();
    return { hint, panel };
  };
  const plain = await looks("light"), loud = await looks("loud");
  assert.equal(plain.panel[0]["font-size"], "20px");
  assert.deepEqual(loud, plain);
});

test("the ring stays whole on Youku and clear of the site's bar and the hint, and nothing on the page moves", async () => {
  const page = await context.newPage();
  await page.goto("https://www.youku.com/ku/webhome?scene=columns");
  await page.locator("#youku-remote-status[data-region=list]").waitFor();
  const spots = () => page.evaluate(() => [...document.querySelectorAll(".g-col,.yk_card_a1")].map(node =>
    [node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight].join(" ")));
  const before = await spots();
  for (const key of ["ArrowDown", "ArrowRight", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp"]) {
    await press(page, key);
    const state = await page.evaluate(() => {
      const card = document.querySelector(".youku-keyboard-selected"), box = card.getBoundingClientRect();
      const columns = [...document.querySelectorAll(".g-col")], open = columns.filter(node => getComputedStyle(node).overflow === "visible");
      return { opened: open.length === 1 && open[0] === card.parentElement, belowBar: box.top - 6 >= 76,
        aboveHint: box.bottom + 6 <= document.querySelector("#youku-remote-status").shadowRoot.querySelector(".glass").getBoundingClientRect().top };
    });
    assert.deepEqual(state, { opened: true, belowBar: true, aboveHint: true }, key);
  }
  assert.deepEqual(await spots(), before);
  await page.close();
});

test("the panel springs in and gives the keys back at once while it fades out", async () => {
  const page = await context.newPage();
  await page.goto("https://www.youtube.com/");
  const card = id => page.waitForFunction(id => document.querySelector(".youtube-keyboard-selected")?.dataset.video === id, id);
  await card("v0");
  const id = "#youtube-remote-sequences";
  const opened = await page.evaluate(({ id, enter }) => {
    tap("Enter"); tap("Enter");
    return { hidden: document.querySelector(id).hidden, entrances: lasting(inside(id, ".panel"), enter).length };
  }, { id, enter: R.ENTER.duration });
  assert.deepEqual(opened, { hidden: false, entrances: 1 });
  const closed = await page.evaluate(id => {
    const host = document.querySelector(id);
    tap("Escape"); tap("ArrowRight");
    return { hidden: host.hidden, leaving: "leaving" in host.dataset, painted: getComputedStyle(host).display,
      card: document.querySelector(".youtube-keyboard-selected").dataset.video };
  }, id);
  assert.deepEqual(closed, { hidden: true, leaving: true, painted: "block", card: "v1" });
  await page.locator(id).waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(id => "leaving" in document.querySelector(id).dataset, id), false);
  // Opening again during the fade must not be undone when the fade would have ended.
  await page.evaluate(() => { tap("Enter"); tap("Enter"); tap("Escape"); tap("Enter"); tap("Enter"); });
  await page.waitForTimeout(R.LEAVE + 150);
  assert.equal(await page.locator(id).isVisible(), true);
  assert.equal(await page.evaluate(id => "leaving" in document.querySelector(id).dataset, id), false);
  await page.close();
});

test("a press glides through the lens, a held key keeps an even pace and each end answers once", async () => {
  const page = await player();
  const panel = await open(page);
  await resting(page);
  const down = await page.evaluate(({ host, slide }) => {
    const fill = inside(host, ".selection-glass"), lens = inside(host, ".lens");
    const rows = document.querySelector(host).shadowRoot.querySelectorAll(".row").length;
    const pace = () => parseFloat(getComputedStyle(fill).transitionDuration), bounces = () => lasting(fill, 240).length;
    tap("ArrowDown");
    const result = { press: pace(), lens: lasting(lens, slide).length > 0 };
    for (const motion of lens.getAnimations()) if (motion.effect.getTiming().duration === slide) motion.cancel();
    for (let i = 2; i < rows; i++) tap("ArrowDown", true);
    Object.assign(result, { held: pace(), heldLens: lasting(lens, slide).length, before: bounces(),
      last: document.querySelector(host).dataset.selected === [...document.querySelector(host).shadowRoot.querySelectorAll(".row")].at(-1).dataset.action });
    for (let i = 0; i < 5; i++) tap("ArrowDown", true);
    result.end = bounces();
    tap("ArrowDown");
    result.again = bounces();
    return result;
  }, { host: HOST, slide: R.SLIDE.duration });
  assert.deepEqual(down, { press: .358, lens: true, held: .11, heldLens: 0, before: 0, last: true, end: 1, again: 2 });
  await resting(page);
  const settled = await panel.evaluate(host => {
    const box = selector => host.shadowRoot.querySelector(selector).getBoundingClientRect();
    const list = box(".rows"), row = box(".row.selected"), fill = box(".selection-glass");
    return { together: Math.abs(row.top - fill.top) < 1, visible: row.top >= list.top && row.bottom <= list.bottom + 1 };
  });
  assert.deepEqual(settled, { together: true, visible: true });
  // Holding ↑ stops at the first command. Only a new press opens pin management, and it does not bounce.
  const up = await page.evaluate(host => {
    const root = document.querySelector(host), fill = inside(host, ".selection-glass"), count = root.shadowRoot.querySelectorAll(".row").length;
    for (let i = 0; i < count + 5; i++) tap("ArrowUp", true);
    return { managing: root.dataset.managing, bounces: lasting(fill, 240).length };
  }, HOST);
  assert.deepEqual(up, { managing: "false", bounces: 1 });
  await resting(page);
  assert.deepEqual(await page.evaluate(host => {
    tap("ArrowUp");
    return { managing: document.querySelector(host).dataset.managing, bounces: lasting(inside(host, ".selection-glass"), 240).length };
  }, HOST), { managing: "true", bounces: 0 });
  await page.close();
});

test("a typed combination filters inside the height the panel was opened with and reuses its rows", async () => {
  const page = await player();
  const panel = await open(page);
  const full = await height(panel);
  const total = await panel.locator(".row").count();
  const row = await panel.locator('.row[data-action="mute"]').elementHandle();
  const faded = await page.evaluate(({ host, leave }) => {
    tap("ArrowLeft");
    return lasting(inside(host, ".track"), leave).length;
  }, { host: HOST, leave: R.LEAVE });
  assert.equal(faded, 1);
  assert.equal(await height(panel), full);
  assert.equal(await row.evaluate(node => node === node.getRootNode().querySelector?.('[data-action="mute"]')), true);
  await press(page, "ArrowUp");
  const left = await panel.locator(".row").count();
  assert.ok(left > 0 && left < total / 2, `${left} of ${total}`);
  assert.equal(await height(panel), full);
  await press(page, "Backspace"); await press(page, "Backspace");
  assert.equal(await panel.getAttribute("data-prefix"), "");
  assert.equal(await panel.locator(".row").count(), total);
  assert.equal(await height(panel), full);
  // A window that changes in between counts as opened at its new size.
  await press(page, "ArrowLeft"); await press(page, "ArrowUp");
  await page.setViewportSize({ width: 380, height: 420 });
  await page.waitForFunction(({ host, full }) => inside(host, ".panel").offsetHeight < full, { host: HOST, full });
  const compact = await height(panel);
  assert.equal(await panel.locator(".row").count(), left);
  await press(page, "Backspace"); await press(page, "Backspace");
  assert.equal(await height(panel), compact);
  await page.close();
});

test("the rehearsal stays invisible, takes no focus, changes nothing and runs once", async () => {
  const page = await player();
  const ready = await page.evaluate(() => performance.timing.loadEventEnd - performance.timeOrigin);
  await page.locator("[data-rehearsal]").waitFor({ state: "attached" });
  const during = await page.evaluate(() => {
    const host = document.querySelector("[data-rehearsal]"), box = getComputedStyle(host.shadowRoot.querySelector(".panel"));
    return { id: host.id, silent: host.getAttribute("aria-hidden"), pointer: getComputedStyle(host).pointerEvents, seen: Number(box.opacity) < .01,
      focus: document.activeElement.tagName, status: document.querySelector("#youku-remote-status").hidden, panel: !!document.querySelector("#youku-remote-panel") };
  });
  assert.deepEqual(during, { id: "", silent: "true", pointer: "none", seen: true, focus: "BODY", status: false, panel: false });
  await page.locator("[data-rehearsal]").waitFor({ state: "detached" });
  await page.waitForTimeout(1500);
  const log = await page.evaluate(() => rehearsals);
  assert.deepEqual(log.map(entry => entry.type), ["start", "end"]);
  assert.ok(log[0].at - ready >= 1000, `${log[0].at} after ${ready}`);
  await page.close();
});

test("a key postpones the rehearsal, and one pressed during it ends it at once and for good", async () => {
  const page = await player();
  const pressed = await page.evaluate(() => { tap("ArrowUp"); return performance.now(); });
  await page.locator("[data-rehearsal]").waitFor({ state: "attached" });
  const cut = await page.evaluate(() => {
    tap("Enter");
    const gone = !document.querySelector("[data-rehearsal]");
    tap("Enter");
    return { gone, panel: document.querySelector("#youku-remote-panel").dataset.open };
  });
  assert.deepEqual(cut, { gone: true, panel: "1" });
  await press(page, "Escape");
  await page.waitForTimeout(1800);
  const log = await page.evaluate(() => rehearsals);
  assert.deepEqual(log.map(entry => entry.type), ["start", "end"]);
  assert.ok(log[0].at - pressed >= 1000, `${log[0].at} after ${pressed}`);
  await page.close();
});

for (const [name, value] of [["prefers-reduced-transparency", "reduce"], ["prefers-contrast", "more"], ["forced-colors", "active"]]) {
  test(`${name}: ${value} replaces the glass with a solid panel and skips the rehearsal`, async () => {
    const page = await player("light", [{ name, value }]);
    assert.equal(await page.evaluate(query => matchMedia(query).matches, `(${name}:${value})`), true);
    await page.waitForTimeout(2500);
    assert.deepEqual(await page.evaluate(() => rehearsals), []);
    const panel = await open(page);
    await press(page, "ArrowDown");
    const look = await page.evaluate(host => {
      const box = getComputedStyle(inside(host, ".panel")), status = getComputedStyle(inside("#youku-remote-status", ".glass"));
      return { filters: [box.backdropFilter, status.backdropFilter], solid: [box, status].every(style => /^rgb\(/.test(style.backgroundColor)),
        lens: getComputedStyle(inside(host, ".lens")).display, outlined: box.outlineStyle === "solid" };
    }, HOST);
    assert.deepEqual(look, { filters: ["none", "none"], solid: true, lens: "none", outlined: name !== "prefers-reduced-transparency" });
    await page.screenshot({ path: `test-results/glass-${name}.png` });
    await page.close();
  });
}

test("reduced motion places everything directly", async () => {
  const page = await player("light", [{ name: "prefers-reduced-motion", value: "reduce" }]);
  const steps = await page.evaluate(host => {
    tap("Enter"); tap("Enter");
    const root = document.querySelector(host), moving = () => root.shadowRoot.querySelector(".panel").getAnimations({ subtree: true }).length;
    const result = { opening: moving() };
    for (let i = 0; i < 9; i++) tap("ArrowDown");
    const row = inside(host, ".row.selected").getBoundingClientRect(), fill = inside(host, ".selection-glass").getBoundingClientRect();
    Object.assign(result, { selecting: moving(), together: Math.abs(row.top - fill.top) < 1 });
    tap("ArrowLeft");
    result.typing = moving();
    tap("Escape");
    return { ...result, hidden: root.hidden, leaving: "leaving" in root.dataset, painted: getComputedStyle(root).display };
  }, HOST);
  assert.deepEqual(steps, { opening: 0, selecting: 0, together: true, typing: 0, hidden: true, leaving: false, painted: "none" });
  await page.close();
});

test("the selection ring closes in once, the card keeps its size, and reduced motion skips both", async () => {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const page = await context.newPage();
    await page.emulateMedia({ reducedMotion });
    await page.goto("https://www.youtube.com/");
    await page.waitForFunction(() => document.querySelector(".youtube-keyboard-selected")?.dataset.video === "v0");
    const size = await page.locator('[data-video="v1"]').evaluate(node => [node.offsetWidth, node.offsetHeight]);
    const names = await page.evaluate(() => {
      tap("ArrowRight");
      return getComputedStyle(document.querySelector('.youtube-keyboard-selected[data-video="v1"]')).animationName;
    });
    assert.equal(names, reducedMotion === "reduce" ? "none" : "remote-pick-ring, remote-pick-card");
    await page.waitForFunction(() => !document.querySelector('[data-video="v1"]').getAnimations().some(motion => motion.playState === "running"));
    const rest = await page.locator('[data-video="v1"]').evaluate(node => {
      const style = getComputedStyle(node);
      return { offset: style.outlineOffset, width: style.outlineWidth, color: style.outlineColor, scale: style.scale, size: [node.offsetWidth, node.offsetHeight] };
    });
    assert.deepEqual(rest, { offset: "2px", width: "4px", color: "rgb(43, 130, 246)", scale: "none", size });
    await page.close();
  }
});

test("no uncaught errors from the glass", () => assert.deepEqual(errors, []));
