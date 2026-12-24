const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.resolve(__dirname, "..");
const PAGE_URL = pathToFileURL(path.join(ROOT, "outputs", "bug-code-hero.html")).href;
const CDP_BASE = "http://127.0.0.1:9226";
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
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    screenWidth: 1280,
    screenHeight: 800,
    deviceScaleFactor: 1,
    mobile: false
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
      await sleep(70);
    }
    throw new Error(`Timed out waiting for: ${label}`);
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
    assert(
      result.x >= 0 && result.x <= 1280 && result.y >= 0 && result.y <= 800,
      `Element ${selector} is outside the test viewport.`
    );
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
    await sleep(130);
  }

  async function measureLayout(label) {
    const result = await evaluate(`(() => {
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
          return rect.left < -1 || rect.right > 1281 || rect.top < -1 || rect.bottom > 801;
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
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom)
          };
        });
      const textSelectors = [
        "button", ".mission-block h1", ".mission-block p", ".option-copy code",
        ".option-copy small", ".feedback-bar p", ".file-name", ".enemy-meta",
        ".level-copy b", ".level-copy span", ".stage-tag", ".battle-status"
      ].join(", ");
      const clippedText = [...document.querySelectorAll(textSelectors)]
        .filter(visible)
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .slice(0, 20)
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id || "",
          cls: typeof el.className === "string" ? el.className.slice(0, 70) : "",
          text: (el.textContent || "").trim().slice(0, 50),
          clientWidth: el.clientWidth,
          scrollWidth: el.scrollWidth
        }));
      const keyRects = {};
      for (const [key, selector] of Object.entries({
        topbar: ".topbar",
        stage: ".stage",
        workbench: ".workbench",
        codePanel: ".code-panel",
        optionsPanel: ".options-panel",
        codeSlot: "#codeSlot",
        submitBtn: "#submitBtn",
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
      const codeBody = document.getElementById("cppBody");
      const optionsList = document.getElementById("optionsList");
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        documentScrollWidth: document.documentElement.scrollWidth,
        documentScrollHeight: document.documentElement.scrollHeight,
        bodyScrollWidth: document.body.scrollWidth,
        bodyScrollHeight: document.body.scrollHeight,
        codeBodyClientHeight: codeBody.clientHeight,
        codeBodyScrollHeight: codeBody.scrollHeight,
        optionsClientHeight: optionsList.clientHeight,
        optionsScrollHeight: optionsList.scrollHeight,
        offenders,
        clippedText,
        keyRects
      };
    })()`);
    console.log(
      `LAYOUT ${label}: scroll=${result.documentScrollWidth}x${result.documentScrollHeight}, ` +
      `offenders=${result.offenders.length}, clipped=${result.clippedText.length}`
    );
    if (result.offenders.length) console.log("  offenders:", JSON.stringify(result.offenders, null, 2));
    if (result.clippedText.length) console.log("  clipped:", JSON.stringify(result.clippedText, null, 2));
    return { label, ...result };
  }

  const layoutReports = [];
  const checks = [];
  const check = (name, condition, detail = "") => {
    assert(condition, `${name}${detail ? `: ${detail}` : ""}`);
    checks.push(name);
    console.log(`PASS ${name}${detail ? ` (${detail})` : ""}`);
  };

  await cdp.send("Page.navigate", { url: PAGE_URL });
  await waitFor(
    "document.readyState === 'complete' && !!window.__cppBugHero && window.__cppBugHero.state.enemyHp === 100",
    "game initialization"
  );
  await sleep(180);

  const initialLayout = await measureLayout("desktop-1280-initial");
  layoutReports.push(initialLayout);
  await screenshot("cpp-bug-hero-desktop.png");

  check("page fits the 1280x800 desktop viewport",
    initialLayout.documentScrollWidth === 1280 &&
    initialLayout.documentScrollHeight <= 801 &&
    initialLayout.offenders.length === 0,
    `scroll=${initialLayout.documentScrollWidth}x${initialLayout.documentScrollHeight}`);
  check("full C++ program and three options are visible without inner scrolling",
    initialLayout.codeBodyScrollHeight <= initialLayout.codeBodyClientHeight + 1 &&
    initialLayout.optionsScrollHeight <= initialLayout.optionsClientHeight + 1 &&
    initialLayout.clippedText.length === 0,
    `code=${initialLayout.codeBodyScrollHeight}/${initialLayout.codeBodyClientHeight}, ` +
    `options=${initialLayout.optionsScrollHeight}/${initialLayout.optionsClientHeight}`);

  const initial = await evaluate(`(() => {
    const h = window.__cppBugHero;
    return {
      filled: h.state.filled,
      enemyHp: h.state.enemyHp,
      optionCount: document.querySelectorAll(".code-option").length,
      lineCount: document.querySelectorAll(".code-line").length,
      heroWidth: document.getElementById("heroArt").getBoundingClientRect().width,
      enemyWidth: document.getElementById("enemyArt").getBoundingClientRect().width
    };
  })()`);
  check("single C++ challenge is initialized",
    initial.filled === null && initial.enemyHp === 100 &&
    initial.optionCount === 3 && initial.lineCount === 14,
    JSON.stringify(initial));
  check("cartoon hero and bug artwork are rendered",
    initial.heroWidth > 60 && initial.enemyWidth > 60,
    JSON.stringify(initial));

  await mouseClick("#submitBtn");
  const emptyResult = await evaluate(`(() => ({
    modalOpen: window.__cppBugHero.state.modalOpen,
    enemyHp: window.__cppBugHero.state.enemyHp,
    emptyAttempts: window.__cppBugHero.state.emptyAttempts,
    feedback: document.getElementById("feedbackText").textContent,
    feedbackClass: document.getElementById("feedbackBar").className,
    slotClass: document.getElementById("codeSlot").className
  }))()`);
  check("empty submission is blocked with kid-friendly feedback",
    !emptyResult.modalOpen && emptyResult.enemyHp === 100 &&
    emptyResult.emptyAttempts === 1 &&
    emptyResult.feedback.includes("空位还是空的") &&
    emptyResult.feedbackClass.includes("error") &&
    emptyResult.slotClass.includes("invalid"),
    JSON.stringify(emptyResult));

  await mouseClick('.code-option[data-option="assign"]');
  const selectedWrong = await evaluate(`(() => ({
    filled: window.__cppBugHero.state.filled,
    slotText: document.getElementById("codeSlot").textContent.trim(),
    selectedClass: document.querySelector('.code-option[data-option="assign"]').className
  }))()`);
  check("clicking a code option fills the if slot",
    selectedWrong.filled === "assign" &&
    selectedWrong.slotText.includes("n = password") &&
    selectedWrong.selectedClass.includes("selected"),
    JSON.stringify(selectedWrong));

  await mouseClick("#submitBtn");
  const wrongResult = await evaluate(`(() => ({
    modalOpen: window.__cppBugHero.state.modalOpen,
    busy: window.__cppBugHero.state.busy,
    enemyHp: window.__cppBugHero.state.enemyHp,
    wrongAttempts: window.__cppBugHero.state.wrongAttempts,
    feedback: document.getElementById("feedbackText").textContent,
    slotClass: document.getElementById("codeSlot").className,
    optionClass: document.querySelector('.code-option[data-option="assign"]').className
  }))()`);
  check("assignment operator is rejected with a targeted explanation",
    !wrongResult.modalOpen && !wrongResult.busy && wrongResult.enemyHp === 100 &&
    wrongResult.wrongAttempts === 1 &&
    wrongResult.feedback.includes("赋值") && wrongResult.feedback.includes("==") &&
    wrongResult.slotClass.includes("invalid") &&
    wrongResult.optionClass.includes("invalid"),
    JSON.stringify(wrongResult));
  await screenshot("cpp-bug-hero-wrong.png");

  await mouseClick("#hintBtn");
  const hintResult = await evaluate(`(() => ({
    hintOpen: window.__cppBugHero.state.hintOpen,
    feedback: document.getElementById("feedbackText").textContent,
    feedbackClass: document.getElementById("feedbackBar").className,
    pressed: document.getElementById("hintBtn").getAttribute("aria-pressed")
  }))()`);
  check("hint button explains the difference between = and ==",
    hintResult.hintOpen && hintResult.feedback.includes("==") &&
    hintResult.feedbackClass.includes("hint") && hintResult.pressed === "true",
    JSON.stringify(hintResult));

  await mouseClick("#codeSlot");
  const cleared = await evaluate(`(() => ({
    filled: window.__cppBugHero.state.filled,
    hintOpen: window.__cppBugHero.state.hintOpen,
    slotText: document.getElementById("codeSlot").textContent.trim()
  }))()`);
  check("clicking the filled slot clears it",
    cleared.filled === null && !cleared.hintOpen && cleared.slotText.includes("选择代码"),
    JSON.stringify(cleared));

  await mouseClick('.code-option[data-option="equal"]');
  await mouseClick("#submitBtn");
  await sleep(610);
  const attackState = await evaluate(`(() => ({
    busy: window.__cppBugHero.state.busy,
    solved: window.__cppBugHero.state.solved,
    heroClass: document.getElementById("heroActor").className,
    enemyClass: document.getElementById("enemyActor").className,
    stageClass: document.getElementById("stage").className,
    modalOpen: window.__cppBugHero.state.modalOpen
  }))()`);
  check("correct submission starts the hero attack animation",
    attackState.busy && attackState.solved &&
    attackState.heroClass.includes("advancing") &&
    attackState.enemyClass.includes("slashed") &&
    attackState.stageClass.includes("strike"),
    JSON.stringify(attackState));
  await screenshot("cpp-bug-hero-attack.png");

  await waitFor(
    "window.__cppBugHero.state.modalOpen && !document.getElementById('resultModal').hidden",
    "victory modal after bug slash",
    7000
  );
  await sleep(240);
  const success = await evaluate(`(() => ({
    enemyHp: window.__cppBugHero.state.enemyHp,
    hpText: document.getElementById("enemyHpText").textContent,
    hpWidth: document.getElementById("enemyHpFill").style.width,
    solved: window.__cppBugHero.state.solved,
    busy: window.__cppBugHero.state.busy,
    enemyClass: document.getElementById("enemyActor").className,
    modalTitle: document.getElementById("modalTitle").textContent,
    modalText: document.getElementById("modalText").textContent,
    stars: document.querySelectorAll(".modal-star").length,
    submitLabel: document.getElementById("submitLabel").textContent,
    submitDisabled: document.getElementById("submitBtn").disabled
  }))()`);
  check("correct if condition kills the bug and opens the result modal",
    success.enemyHp === 0 && success.hpText === "0 / 100" &&
    success.hpWidth === "0%" && success.solved && !success.busy &&
    success.enemyClass.includes("defeated") &&
    success.modalTitle === "BUG 已清除！" && success.stars === 3 &&
    success.modalText.includes("n == password") &&
    success.submitLabel === "BUG 已清除" && success.submitDisabled,
    JSON.stringify(success));
  await screenshot("cpp-bug-hero-success.png");

  await mouseClick("#modalViewBtn");
  await sleep(260);
  const viewed = await evaluate(`(() => ({
    modalOpen: window.__cppBugHero.state.modalOpen,
    modalHidden: document.getElementById("resultModal").hidden,
    solved: window.__cppBugHero.state.solved,
    enemyHp: window.__cppBugHero.state.enemyHp
  }))()`);
  check("viewing the cleared code closes the modal without resetting victory",
    !viewed.modalOpen && viewed.modalHidden && viewed.solved && viewed.enemyHp === 0,
    JSON.stringify(viewed));

  await evaluate("window.__cppBugHero.openModal()");
  await waitFor(
    "window.__cppBugHero.state.modalOpen && document.getElementById('resultModal').classList.contains('show')",
    "reopened victory modal"
  );
  await mouseClick("#modalRetryBtn");
  await waitFor(
    "!window.__cppBugHero.state.solved && !window.__cppBugHero.state.modalOpen && " +
      "document.getElementById('resultModal').hidden && window.__cppBugHero.state.enemyHp === 100",
    "modal retry reset"
  );
  const afterModalRetry = await evaluate(`(() => ({
    filled: window.__cppBugHero.state.filled,
    enemyHp: window.__cppBugHero.state.enemyHp,
    slotText: document.getElementById("codeSlot").textContent.trim(),
    submitLabel: document.getElementById("submitLabel").textContent,
    submitDisabled: document.getElementById("submitBtn").disabled
  }))()`);
  check("retry button resets the complete challenge",
    afterModalRetry.filled === null && afterModalRetry.enemyHp === 100 &&
    afterModalRetry.slotText.includes("选择代码") &&
    afterModalRetry.submitLabel === "提交并运行" && !afterModalRetry.submitDisabled,
    JSON.stringify(afterModalRetry));

  await mouseClick('.code-option[data-option="notEqual"]');
  await mouseClick("#submitBtn");
  const wrongNotEqual = await evaluate(`document.getElementById("feedbackText").textContent`);
  check("!= option is rejected because 520 != 520 is false",
    wrongNotEqual.includes("不相等") && wrongNotEqual.includes("520"),
    wrongNotEqual);

  await mouseClick("#retryBtn");
  const topReset = await evaluate(`(() => ({
    filled: window.__cppBugHero.state.filled,
    wrongAttempts: window.__cppBugHero.state.wrongAttempts,
    enemyHp: window.__cppBugHero.state.enemyHp,
    feedback: document.getElementById("feedbackText").textContent
  }))()`);
  check("top-bar retry restores the initial state",
    topReset.filled === null && topReset.wrongAttempts === 0 &&
    topReset.enemyHp === 100 && topReset.feedback.includes("先看变量值"),
    JSON.stringify(topReset));

  await mouseClick("#soundBtn");
  const soundOff = await evaluate(`(() => ({
    soundOn: window.__cppBugHero.state.soundOn,
    href: document.getElementById("soundIcon").getAttribute("href"),
    label: document.getElementById("soundBtn").getAttribute("aria-label")
  }))()`);
  await mouseClick("#soundBtn");
  const soundOn = await evaluate(`window.__cppBugHero.state.soundOn`);
  check("sound control toggles cleanly",
    !soundOff.soundOn && soundOff.href === "#i-volume-x" &&
    soundOff.label === "开启声音" && soundOn,
    JSON.stringify({ soundOff, soundOn }));

  const finalLayout = await measureLayout("desktop-1280-reset");
  layoutReports.push(finalLayout);
  check("reset layout remains inside the desktop viewport",
    finalLayout.documentScrollWidth === 1280 &&
    finalLayout.documentScrollHeight <= 801 &&
    finalLayout.offenders.length === 0 &&
    finalLayout.clippedText.length === 0,
    `scroll=${finalLayout.documentScrollWidth}x${finalLayout.documentScrollHeight}`);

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
    path.join(ROOT, "work", "cpp-bug-hero-cdp-report.json"),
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
