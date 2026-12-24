const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.resolve(__dirname, "..");
const PAGE_URL = pathToFileURL(path.join(ROOT, "outputs", "bug-code-hero.html")).href;
const CDP_BASE = "http://127.0.0.1:9224";
const SHOT_DIR = path.join(ROOT, "work");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
        return;
      }
      this.events.push(message);
    });
  }

  async send(method, params = {}) {
    await this.opened;
    const id = this.nextId++;
    const result = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.ws.send(JSON.stringify({ id, method, params }));
    return result;
  }

  close() {
    this.ws.close();
  }
}

async function main() {
  const targets = await (await fetch(`${CDP_BASE}/json/list`)).json();
  const target = targets.find((item) => item.type === "page");
  assert(target && target.webSocketDebuggerUrl, "No debuggable Chrome page target found.");

  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }]
  });

  async function evaluate(expression) {
    const response = await cdp.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    });
    if (response.exceptionDetails) {
      const detail = response.exceptionDetails.exception?.description || response.exceptionDetails.text;
      throw new Error(`Runtime evaluation failed: ${detail}`);
    }
    return response.result.value;
  }

  async function waitFor(expression, label, timeoutMs = 9000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await evaluate(expression)) return;
      await sleep(80);
    }
    throw new Error(`Timed out waiting for: ${label}`);
  }

  async function setViewport(width, height, mobile) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      screenWidth: width,
      screenHeight: height,
      deviceScaleFactor: 1,
      mobile
    });
    await sleep(120);
    await evaluate("window.scrollTo(0, 0)");
    await sleep(80);
  }

  async function screenshot(name) {
    const response = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });
    const file = path.join(SHOT_DIR, name);
    fs.writeFileSync(file, Buffer.from(response.data, "base64"));
    return file;
  }

  async function measureLayout(label) {
    const result = await evaluate(`(() => {
      const viewportWidth = window.innerWidth;
      const visible = (el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" &&
          rect.width > 0 && rect.height > 0;
      };
      const all = [...document.querySelectorAll("body *")].filter((el) =>
        !el.closest("svg, .svg-sprite, .fx-layer") && visible(el)
      );
      const offenders = all
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.left < -1 || rect.right > viewportWidth + 1;
        })
        .slice(0, 20)
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            tag: el.tagName.toLowerCase(),
            id: el.id || "",
            cls: typeof el.className === "string" ? el.className.slice(0, 70) : "",
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            width: Math.round(rect.width)
          };
        });
      const clippedText = [...document.querySelectorAll(
        "button, .block-copy b, .slot-empty, .kw, .placed-block, .stage-banner, " +
        ".enemy-plate, .intent-bubble, .code-header, .palette-head, .tip-bar, .mission-block h1"
      )]
        .filter(visible)
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .slice(0, 20)
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id || "",
          cls: typeof el.className === "string" ? el.className.slice(0, 70) : "",
          text: (el.textContent || "").trim().slice(0, 40),
          clientWidth: el.clientWidth,
          scrollWidth: el.scrollWidth
        }));
      const keyRects = {};
      for (const [key, selector] of Object.entries({
        topbar: ".topbar",
        stage: ".stage",
        workbench: ".workbench",
        runBtn: "#runBtn",
        palette: "#palette",
        enemy: "#enemyActor",
        hero: "#heroActor"
      })) {
        const el = document.querySelector(selector);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        keyRects[key] = {
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        };
      }
      return {
        innerWidth: viewportWidth,
        innerHeight: window.innerHeight,
        documentScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        offenders,
        clippedText,
        keyRects
      };
    })()`);
    const report = { label, ...result };
    console.log(`LAYOUT ${label}: inner=${result.innerWidth}x${result.innerHeight}, ` +
      `scroll=${result.documentScrollWidth}/${result.bodyScrollWidth}, ` +
      `offenders=${result.offenders.length}, clipped=${result.clippedText.length}`);
    if (result.offenders.length) console.log("  offenders:", JSON.stringify(result.offenders, null, 2));
    if (result.clippedText.length) console.log("  clipped:", JSON.stringify(result.clippedText, null, 2));
    return report;
  }

  async function boxFor(selector) {
    const result = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom
      };
    })()`);
    assert(result, `Missing element: ${selector}`);
    assert(result.y >= 0 && result.y <= 800, `Element ${selector} is outside the test viewport.`);
    return result;
  }

  async function mouseClick(selector) {
    const point = await boxFor(selector);
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: point.x,
      y: point.y
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: point.x,
      y: point.y,
      button: "left",
      buttons: 1,
      clickCount: 1
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: point.x,
      y: point.y,
      button: "left",
      buttons: 0,
      clickCount: 1
    });
    await sleep(140);
  }

  async function mouseDrag(fromSelector, toSelector) {
    const from = await boxFor(fromSelector);
    const to = await boxFor(toSelector);
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: from.x,
      y: from.y
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: from.x,
      y: from.y,
      button: "left",
      buttons: 1,
      clickCount: 1
    });
    for (let step = 1; step <= 10; step += 1) {
      const t = step / 10;
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        button: "left",
        buttons: 1
      });
      await sleep(18);
    }
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: to.x,
      y: to.y,
      button: "left",
      buttons: 0,
      clickCount: 1
    });
    await sleep(180);
  }

  const layoutReports = [];
  const checks = [];
  const check = (name, condition, detail = "") => {
    assert(condition, `${name}${detail ? `: ${detail}` : ""}`);
    checks.push(name);
    console.log(`PASS ${name}${detail ? ` (${detail})` : ""}`);
  };

  await setViewport(1280, 800, false);
  await cdp.send("Page.navigate", { url: PAGE_URL });
  await waitFor(
    "document.readyState === 'complete' && !!window.__bugHero && window.__bugHero.state.encounter === 0",
    "game initialization"
  );
  await sleep(250);

  layoutReports.push(await measureLayout("desktop-1280-initial"));
  await screenshot("bug-hero-cdp-desktop.png");

  const initial = await evaluate(`(() => {
    const h = window.__bugHero;
    return {
      encounter: h.state.encounter,
      heroHp: h.state.heroHp,
      enemyHp: h.state.enemyHp,
      levelTitle: document.getElementById("missionTitle").textContent,
      paletteTiles: document.querySelectorAll("#palette .block-tile").length,
      slots: document.querySelectorAll("#codeCanvas .slot").length,
      heroBox: (() => { const r = document.getElementById("heroArt").getBoundingClientRect(); return [r.width, r.height]; })(),
      enemyBox: (() => { const r = document.getElementById("enemyArt").getBoundingClientRect(); return [r.width, r.height]; })()
    };
  })()`);
  check("initial state and level loaded",
    initial.encounter === 0 && initial.heroHp === 12 && initial.enemyHp === 10 &&
    initial.paletteTiles === 4 && initial.slots === 2,
    JSON.stringify(initial));
  check("hero and enemy artwork rendered", initial.heroBox[0] > 50 && initial.enemyBox[0] > 50);

  await mouseClick("#runBtn");
  const missingResult = await evaluate(`(() => ({
    modalOpen: window.__bugHero.state.modalOpen,
    busy: window.__bugHero.state.busy,
    tip: document.getElementById("tipText").textContent,
    tipClass: document.getElementById("tipBar").className
  }))()`);
  check("missing-slot validation blocks run",
    !missingResult.modalOpen && !missingResult.busy &&
    missingResult.tip.includes("空格") && missingResult.tipClass.includes("error"),
    missingResult.tip);

  await mouseClick('.block-tile[data-block="attack6"]');
  check("click-to-select chooses a block",
    await evaluate("window.__bugHero.state.selectedBlock === 'attack6'"));
  await mouseClick('.slot[data-slot="s1"]');
  check("click-to-place fills an empty slot",
    await evaluate("window.__bugHero.state.code.s1 === 'attack6'"));
  await mouseClick('.slot[data-slot="s1"]');
  check("clicking a filled slot removes it",
    await evaluate("!window.__bugHero.state.code.s1"));

  await mouseDrag('.block-tile[data-block="move"]', '.slot[data-slot="s1"]');
  await mouseDrag('.block-tile[data-block="attack6"]', '.slot[data-slot="s2"]');
  const level1Code = await evaluate("JSON.stringify(window.__bugHero.state.code)");
  check("real pointer drag builds level-1 program",
    level1Code === JSON.stringify({ s1: "move", s2: "attack6" }), level1Code);

  await mouseClick("#runBtn");
  await waitFor(
    "!window.__bugHero.state.busy && window.__bugHero.state.turn === 2 && " +
      "window.__bugHero.state.enemyHp === 4 && !window.__bugHero.state.modalOpen",
    "level 1 first turn"
  );
  const afterLevel1Turn1 = await evaluate(`(() => ({
    enemyHp: window.__bugHero.state.enemyHp,
    heroHp: window.__bugHero.state.heroHp
  }))()`);
  check("level 1 first run damages enemy and enemy takes its turn",
    afterLevel1Turn1.enemyHp === 4 && afterLevel1Turn1.heroHp === 8,
    JSON.stringify(afterLevel1Turn1));

  await mouseClick("#runBtn");
  await waitFor(
    "!window.__bugHero.state.busy && window.__bugHero.state.modalOpen && !document.getElementById('modal').hidden",
    "level 1 victory modal"
  );
  const level1Modal = await evaluate(`(() => ({
    title: document.getElementById("modalTitle").textContent,
    knight: document.getElementById("modalKicker").textContent,
    heroHp: window.__bugHero.state.heroHp
  }))()`);
  check("level 1 is completed by sequence program",
    level1Modal.title === "小跳虫已修复！" && level1Modal.heroHp === 11,
    JSON.stringify(level1Modal));

  await mouseClick("#modalPrimary");
  await waitFor(
    "window.__bugHero.state.encounter === 1 && !window.__bugHero.state.modalOpen && " +
      "document.getElementById('modal').hidden && window.__bugHero.state.enemyHp === 18",
    "advance to level 2"
  );

  await mouseDrag('.block-tile[data-block="repeat2"]', '.slot[data-slot="body"]');
  await mouseDrag('.block-tile[data-block="attack6"]', '.slot[data-slot="times"]');
  await mouseClick("#runBtn");
  const mismatchResult = await evaluate(`(() => ({
    modalOpen: window.__bugHero.state.modalOpen,
    busy: window.__bugHero.state.busy,
    tip: document.getElementById("tipText").textContent
  }))()`);
  check("wrong block type is rejected before execution",
    !mismatchResult.modalOpen && !mismatchResult.busy &&
    mismatchResult.tip.includes("类型放错") && mismatchResult.tip.includes("次数"),
    mismatchResult.tip);

  await mouseClick("#clearBtn");
  check("clear button empties the current code",
    await evaluate("Object.keys(window.__bugHero.state.code).length === 0"));

  await mouseDrag('.block-tile[data-block="repeat3"]', '.slot[data-slot="times"]');
  await mouseDrag('.block-tile[data-block="attack6"]', '.slot[data-slot="body"]');
  const level2Code = await evaluate("JSON.stringify(window.__bugHero.state.code)");
  check("real pointer drag builds level-2 repeat program",
    level2Code === JSON.stringify({ times: "repeat3", body: "attack6" }), level2Code);

  await mouseClick("#runBtn");
  await waitFor(
    "!window.__bugHero.state.busy && window.__bugHero.state.modalOpen && !document.getElementById('modal').hidden",
    "level 2 victory modal"
  );
  const level2Modal = await evaluate("document.getElementById('modalTitle').textContent");
  check("level 2 is completed by repeat program",
    level2Modal === "乱码甲虫已修复！", level2Modal);

  await mouseClick("#modalPrimary");
  await waitFor(
    "window.__bugHero.state.encounter === 2 && !window.__bugHero.state.modalOpen && " +
      "document.getElementById('modal').hidden && window.__bugHero.state.enemyHp === 24",
    "advance to level 3"
  );

  await mouseDrag('.block-tile[data-block="inRange"]', '.slot[data-slot="cond"]');
  await mouseDrag('.block-tile[data-block="power12"]', '.slot[data-slot="then"]');
  await mouseDrag('.block-tile[data-block="move"]', '.slot[data-slot="else"]');
  const level3Code = await evaluate("JSON.stringify(window.__bugHero.state.code)");
  check("real pointer drag builds level-3 condition program",
    level3Code === JSON.stringify({ cond: "inRange", then: "power12", else: "move" }), level3Code);

  await mouseClick("#runBtn");
  await waitFor(
    "!window.__bugHero.state.busy && window.__bugHero.state.turn === 2 && !window.__bugHero.state.modalOpen",
    "boss phase jump turn"
  );
  const afterTurn1 = await evaluate(`(() => ({
    turn: window.__bugHero.state.turn,
    enemyHp: window.__bugHero.state.enemyHp,
    bossJumped: window.__bugHero.state.bossJumped,
    heroHp: window.__bugHero.state.heroHp
  }))()`);
  check("boss takes 12 damage then jumps out of range",
    afterTurn1.enemyHp === 12 && afterTurn1.bossJumped && afterTurn1.heroHp === 12,
    JSON.stringify(afterTurn1));

  await mouseClick("#runBtn");
  await waitFor(
    "!window.__bugHero.state.busy && window.__bugHero.state.turn === 3 && !window.__bugHero.state.modalOpen",
    "else-branch approach turn"
  );
  const afterTurn2 = await evaluate(`(() => ({
    turn: window.__bugHero.state.turn,
    enemyHp: window.__bugHero.state.enemyHp,
    heroHp: window.__bugHero.state.heroHp
  }))()`);
  check("false condition takes else branch and enemy acts",
    afterTurn2.enemyHp === 12 && afterTurn2.heroHp === 7, JSON.stringify(afterTurn2));

  await mouseClick("#runBtn");
  await waitFor(
    "!window.__bugHero.state.busy && window.__bugHero.state.modalOpen && !document.getElementById('modal').hidden",
    "final victory modal"
  );
  const finalModal = await evaluate(`(() => ({
    title: document.getElementById("modalTitle").textContent,
    stars: document.querySelectorAll("#modalStars .modal-star.on").length,
    debugRuns: window.__bugHero.state.stats.debugRuns,
    text: document.getElementById("modalText").textContent
  }))()`);
  check("level 3 condition program clears final boss",
    finalModal.title === "全部 BUG 已清除！" && finalModal.stars === 3 && finalModal.debugRuns === 0,
    JSON.stringify(finalModal));

  await mouseClick("#modalPrimary");
  await waitFor(
    "window.__bugHero.state.encounter === 0 && !window.__bugHero.state.modalOpen && " +
      "document.getElementById('modal').hidden && window.__bugHero.state.heroHp === 12",
    "restart full game"
  );
  check("final modal restarts the game cleanly", true);

  await setViewport(1280, 800, false);
  await evaluate("window.__bugHero.loadEncounter(2)");
  await sleep(180);
  layoutReports.push(await measureLayout("desktop-1280-level3"));

  for (const levelIndex of [0, 1, 2]) {
    await setViewport(390, 844, true);
    await evaluate(`window.__bugHero.loadEncounter(${levelIndex})`);
    await sleep(180);
    layoutReports.push(await measureLayout(`mobile-390-level${levelIndex + 1}`));
  }
  await screenshot("bug-hero-cdp-mobile.png");

  await setViewport(360, 800, true);
  await evaluate("window.__bugHero.loadEncounter(2)");
  await sleep(180);
  layoutReports.push(await measureLayout("mobile-360-level3"));

  const runtimeErrors = cdp.events
    .filter((event) => {
      if (event.method === "Runtime.exceptionThrown") return true;
      if (event.method === "Runtime.consoleAPICalled" && event.params.type === "error") return true;
      if (event.method === "Log.entryAdded" && event.params.entry.level === "error") return true;
      return false;
    })
    .map((event) => ({
      method: event.method,
      text: event.params?.exceptionDetails?.text ||
        event.params?.entry?.text ||
        (event.params?.args || []).map((arg) => arg.value || arg.description).join(" ")
    }));
  check("no browser runtime or console errors", runtimeErrors.length === 0, JSON.stringify(runtimeErrors));

  const report = {
    ok: true,
    checks,
    layouts: layoutReports,
    runtimeErrors
  };
  fs.writeFileSync(
    path.join(ROOT, "work", "bug-hero-cdp-report.json"),
    JSON.stringify(report, null, 2),
    "utf8"
  );
  cdp.close();
  console.log(`ALL CHECKS PASSED (${checks.length})`);
}

main().catch((error) => {
  console.error("TEST FAILED:", error.stack || error.message);
  process.exit(1);
});
