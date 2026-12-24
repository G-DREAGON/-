
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const REDUCED = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, REDUCED ? Math.max(25, ms * 0.35) : ms));

  const OPTIONS = {
    equal: { id: "equal", code: "n == password" },
    assign: { id: "assign", code: "n = password" },
    notEqual: { id: "notEqual", code: "n != password" }
  };

  const BASE_TIP = {
    kind: "neutral",
    icon: "info",
    text: "先看变量值，再从右侧选择一个代码块填入 if 后面的空位。"
  };
  const HINT_TIP = {
    kind: "hint",
    icon: "bulb",
    text: "小提示：= 是赋值，== 才是比较两边是否相等。先看看 n 和 password 的值。"
  };

  const state = {
    filled: null,
    busy: false,
    solved: false,
    modalOpen: false,
    hintOpen: false,
    enemyHp: 100,
    enemyMaxHp: 100,
    attempts: 0,
    wrongAttempts: 0,
    emptyAttempts: 0,
    soundOn: true,
    runId: 0,
    feedback: { ...BASE_TIP },
    lastTip: { ...BASE_TIP },
    battleStatus: { kind: "idle", text: "等待提交代码" }
  };

  const dom = {
    app: $("app"),
    soundBtn: $("soundBtn"),
    soundIcon: $("soundIcon"),
    retryBtn: $("retryBtn"),
    stage: $("stage"),
    battleStatus: $("battleStatus"),
    battleStatusText: $("battleStatusText"),
    heroActor: $("heroActor"),
    enemyActor: $("enemyActor"),
    enemyHpText: $("enemyHpText"),
    enemyHpFill: $("enemyHpFill"),
    fxLayer: $("fxLayer"),
    workbench: $("workbench"),
    hintBtn: $("hintBtn"),
    hintLabel: $("hintLabel"),
    clearBtn: $("clearBtn"),
    codePanel: $("codePanel"),
    cppBody: $("cppBody"),
    targetLine: $("targetLine"),
    codeSlot: $("codeSlot"),
    optionsList: $("optionsList"),
    feedbackBar: $("feedbackBar"),
    feedbackIcon: $("feedbackIcon"),
    feedbackText: $("feedbackText"),
    submitBtn: $("submitBtn"),
    submitLabel: $("submitLabel"),
    resultModal: $("resultModal"),
    modalCloseBtn: $("modalCloseBtn"),
    modalRetryBtn: $("modalRetryBtn"),
    modalViewBtn: $("modalViewBtn")
  };

  const optionButtons = Array.from(dom.optionsList.querySelectorAll(".code-option"));
  let audioCtx = null;
  let modalTimer = null;
  let classTimers = {};

  function setNamedTimer(name, fn, ms) {
    clearTimeout(classTimers[name]);
    classTimers[name] = setTimeout(fn, ms);
  }

  function setIcon(useEl, name) {
    useEl.setAttribute("href", "#i-" + name);
  }

  function setFeedback(kind, text, icon, remember) {
    state.feedback = { kind, text, icon };
    if (remember !== false) state.lastTip = { kind, text, icon };
    renderFeedback();
  }

  function setBattleStatus(kind, text) {
    state.battleStatus = { kind, text };
    renderBattle();
  }

  function renderSlot() {
    const option = state.filled ? OPTIONS[state.filled] : null;
    dom.codeSlot.classList.toggle("filled", Boolean(option));
    dom.codeSlot.classList.toggle("correct", Boolean(option && state.solved));
    dom.codeSlot.classList.toggle(
      "invalid",
      Boolean(option && !state.solved && state.feedback.kind === "error")
    );

    if (option) {
      dom.codeSlot.innerHTML = "<span>" + option.code + '</span><span class="slot-x" aria-hidden="true">x</span>';
      dom.codeSlot.setAttribute("aria-label", "已填入 " + option.code + "，点击可清空空位");
    } else {
      dom.codeSlot.innerHTML = '<svg class="ic"><use href="#i-plus"/></svg><span>选择代码</span>';
      dom.codeSlot.setAttribute("aria-label", "选择要填入 if 条件的代码");
    }
    dom.targetLine.classList.toggle("target", !state.solved);
  }

  function renderOptions() {
    optionButtons.forEach((button) => {
      const id = button.dataset.option;
      const selected = state.filled === id;
      button.classList.toggle("selected", selected);
      button.classList.toggle("correct", Boolean(state.solved && id === "equal"));
      button.classList.toggle(
        "invalid",
        Boolean(!state.solved && selected && state.feedback.kind === "error")
      );
      button.disabled = state.busy || state.solved;
      button.setAttribute("aria-pressed", String(selected));
    });
  }

  function renderFeedback() {
    dom.feedbackBar.className = "feedback-bar " + state.feedback.kind;
    dom.feedbackText.textContent = state.feedback.text;
    setIcon(dom.feedbackIcon, state.feedback.icon);
  }

  function renderBattle() {
    const percent = Math.max(0, Math.min(100, (state.enemyHp / state.enemyMaxHp) * 100));
    dom.enemyHpFill.style.width = percent + "%";
    dom.enemyHpText.textContent = state.enemyHp + " / " + state.enemyMaxHp;
    dom.battleStatus.className = "battle-status " + state.battleStatus.kind;
    dom.battleStatusText.textContent = state.battleStatus.text;
  }

  function renderControls() {
    const locked = state.busy || state.solved;
    dom.codeSlot.disabled = locked;
    dom.clearBtn.disabled = locked || !state.filled;
    dom.hintBtn.disabled = locked;
    dom.hintBtn.classList.toggle("active", state.hintOpen);
    dom.hintBtn.setAttribute("aria-pressed", String(state.hintOpen));
    dom.hintLabel.textContent = state.hintOpen ? "收起提示" : "提示";
    dom.submitBtn.disabled = locked;
    dom.submitBtn.classList.toggle("running", state.busy);
    dom.submitBtn.classList.toggle("complete", state.solved && !state.busy);
    dom.submitLabel.textContent = state.busy ? "运行中..." : state.solved ? "BUG 已清除" : "提交并运行";
    setIcon(dom.soundIcon, state.soundOn ? "volume" : "volume-x");
    const soundLabel = state.soundOn ? "关闭声音" : "开启声音";
    dom.soundBtn.title = soundLabel;
    dom.soundBtn.setAttribute("aria-label", soundLabel);
  }

  function renderCodePanelState() {
    dom.codePanel.classList.toggle(
      "error",
      Boolean(!state.solved && state.feedback.kind === "error")
    );
    dom.codePanel.classList.toggle("success", Boolean(state.solved));
    dom.targetLine.classList.toggle("error", Boolean(!state.solved && state.feedback.kind === "error"));
    dom.targetLine.classList.toggle("success", Boolean(state.solved));
  }

  function renderAll() {
    renderSlot();
    renderOptions();
    renderFeedback();
    renderBattle();
    renderControls();
    renderCodePanelState();
  }

  function playSfx(kind) {
    if (!state.soundOn) return;
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioCtx) audioCtx = new AudioCtor();
      if (audioCtx.state === "suspended") {
        const resumed = audioCtx.resume();
        if (resumed && resumed.catch) resumed.catch(() => {});
      }
      const now = audioCtx.currentTime + 0.01;

      const tone = (freq, start, duration, type, volume, endFreq) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type || "sine";
        osc.frequency.setValueAtTime(freq, now + start);
        if (endFreq) {
          osc.frequency.exponentialRampToValueAtTime(endFreq, now + start + duration);
        }
        gain.gain.setValueAtTime(0.0001, now + start);
        gain.gain.exponentialRampToValueAtTime(volume || 0.04, now + start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + start);
        osc.stop(now + start + duration + 0.03);
      };

      if (kind === "select") {
        tone(520, 0, 0.08, "sine", 0.035);
        tone(690, 0.055, 0.09, "sine", 0.03);
      } else if (kind === "clear") {
        tone(310, 0, 0.09, "triangle", 0.035, 220);
      } else if (kind === "hint") {
        tone(620, 0, 0.1, "sine", 0.03);
        tone(820, 0.08, 0.12, "sine", 0.03);
      } else if (kind === "wrong") {
        tone(190, 0, 0.14, "sawtooth", 0.035, 135);
        tone(150, 0.11, 0.16, "triangle", 0.03, 110);
      } else if (kind === "success") {
        tone(523, 0, 0.14, "sine", 0.04);
        tone(659, 0.09, 0.14, "sine", 0.04);
        tone(784, 0.18, 0.2, "sine", 0.045);
      } else if (kind === "slash") {
        tone(940, 0, 0.16, "sawtooth", 0.045, 150);
        tone(1500, 0.025, 0.09, "square", 0.018, 420);
      } else if (kind === "victory") {
        tone(523, 0, 0.12, "sine", 0.035);
        tone(659, 0.09, 0.12, "sine", 0.035);
        tone(784, 0.18, 0.12, "sine", 0.035);
        tone(1047, 0.27, 0.28, "sine", 0.04);
      } else if (kind === "reset") {
        tone(390, 0, 0.09, "triangle", 0.025, 520);
      }
    } catch (_) {
      // Sound is optional; gameplay remains fully usable when audio is unavailable.
    }
  }

  function selectOption(id) {
    if (state.busy || state.solved || !OPTIONS[id]) return;
    state.filled = id;
    state.hintOpen = false;
    dom.enemyActor.classList.remove("taunting");
    dom.stage.classList.remove("denied");
    setFeedback(
      "neutral",
      "已填入 " + OPTIONS[id].code + "。确认没有问题后，点击「提交并运行」。",
      "check"
    );
    setBattleStatus("ready", "代码就绪 · 等待运行");
    renderAll();
    playSfx("select");
  }

  function clearSlot() {
    if (state.busy || state.solved) return;
    state.filled = null;
    state.hintOpen = false;
    setFeedback(BASE_TIP.kind, BASE_TIP.text, BASE_TIP.icon);
    setBattleStatus("idle", "等待提交代码");
    renderAll();
    playSfx("clear");
  }

  function toggleHint() {
    if (state.busy || state.solved) return;
    state.hintOpen = !state.hintOpen;
    if (state.hintOpen) {
      state.feedback = { ...HINT_TIP };
      renderFeedback();
    } else {
      state.feedback = { ...state.lastTip };
      renderFeedback();
    }
    renderControls();
    renderSlot();
    renderOptions();
    renderCodePanelState();
    playSfx("hint");
  }

  function replayClass(el, className) {
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
  }

  function showWrongFeedback(id, message) {
    state.hintOpen = false;
    setFeedback("error", message, "alert");
    setBattleStatus("warn", "条件不成立 · 再试一次");
    renderAll();
    replayClass(dom.codeSlot, "invalid");
    const selectedButton = dom.optionsList.querySelector('.code-option[data-option="' + id + '"]');
    if (selectedButton) replayClass(selectedButton, "invalid");
    replayClass(dom.stage, "denied");
    replayClass(dom.enemyActor, "taunting");
    setNamedTimer("stageDenied", () => dom.stage.classList.remove("denied"), 500);
    setNamedTimer("enemyTaunt", () => dom.enemyActor.classList.remove("taunting"), 640);
  }

  function floatText(text, leftPercent, topPercent, extraClass) {
    const el = document.createElement("span");
    el.className = "float-text" + (extraClass ? " " + extraClass : "");
    el.textContent = text;
    el.style.left = leftPercent + "%";
    el.style.top = topPercent + "%";
    dom.fxLayer.appendChild(el);
    setTimeout(() => el.remove(), 1100);
  }

  function burstEnemy() {
    const stageRect = dom.stage.getBoundingClientRect();
    const enemyRect = dom.enemyActor.getBoundingClientRect();
    const cx = enemyRect.left + enemyRect.width * 0.5 - stageRect.left;
    const cy = enemyRect.top + enemyRect.height * 0.42 - stageRect.top;
    const colors = ["#7df4ff", "#ffe66d", "#ff7c66", "#ffffff", "#72e2ae", "#a987ff"];

    for (let i = 0; i < 22; i += 1) {
      const bit = document.createElement("span");
      const angle = (Math.PI * 2 * i) / 22 + (Math.random() - 0.5) * 0.36;
      const distance = 56 + Math.random() * 76;
      const size = 7 + Math.round(Math.random() * 7);
      bit.className = "burst-bit";
      bit.style.left = cx + "px";
      bit.style.top = cy + "px";
      bit.style.width = size + "px";
      bit.style.height = size + "px";
      bit.style.background = colors[i % colors.length];
      bit.style.border = "1.5px solid rgba(32, 48, 74, .38)";
      bit.style.setProperty("--dx", Math.cos(angle) * distance + "px");
      bit.style.setProperty("--dy", Math.sin(angle) * distance + "px");
      bit.style.animationDelay = (Math.random() * 0.08).toFixed(2) + "s";
      dom.fxLayer.appendChild(bit);
      setTimeout(() => bit.remove(), 1050);
    }
  }

  async function runVictory() {
    const runId = ++state.runId;
    state.busy = true;
    state.solved = true;
    state.hintOpen = false;
    setFeedback(
      "success",
      "条件成立：520 == 520 的结果是 true，程序进入了 if 分支。",
      "check"
    );
    setBattleStatus("charged", "条件成立 · 锁定 BUG");
    replayClass(dom.stage, "charged");
    renderAll();
    playSfx("success");

    await wait(350);
    if (runId !== state.runId) return;
    dom.heroActor.classList.add("advancing", "powered");
    setBattleStatus("attack", "小码正在出击");

    await wait(310);
    if (runId !== state.runId) return;
    replayClass(dom.heroActor, "attacking");
    replayClass(dom.stage, "strike");
    replayClass(dom.enemyActor, "slashed");
    dom.enemyActor.classList.add("hit");
    floatText("TRUE", 34, 33, "truth");
    floatText("-999", 73, 37, "power");
    burstEnemy();
    state.enemyHp = 0;
    renderBattle();
    playSfx("slash");

    await wait(360);
    if (runId !== state.runId) return;
    dom.enemyActor.classList.add("defeated");
    dom.heroActor.classList.remove("attacking");
    setFeedback("success", "运行成功！条件判断正确，BUG 已经被小码斩杀。", "check");
    setBattleStatus("victory", "BUG 已清除");

    await wait(500);
    if (runId !== state.runId) return;
    state.busy = false;
    renderAll();
    playSfx("victory");
    openModal();
  }

  async function submitAnswer() {
    if (state.busy || state.solved) return false;
    state.attempts += 1;
    state.hintOpen = false;

    if (!state.filled) {
      state.emptyAttempts += 1;
      setFeedback("error", "空位还是空的。先选择一个代码块，再提交运行。", "alert");
      setBattleStatus("warn", "if 空位还没有代码");
      renderAll();
      replayClass(dom.codeSlot, "invalid");
      replayClass(dom.stage, "denied");
      replayClass(dom.enemyActor, "taunting");
      playSfx("wrong");
      setNamedTimer("stageDenied", () => dom.stage.classList.remove("denied"), 500);
      setNamedTimer("enemyTaunt", () => dom.enemyActor.classList.remove("taunting"), 640);
      return false;
    }

    if (state.filled === "assign") {
      state.wrongAttempts += 1;
      showWrongFeedback(
        "assign",
        "n = password 是赋值，不是比较。这里要判断两边是否相等，应该使用 ==。"
      );
      playSfx("wrong");
      return false;
    }

    if (state.filled === "notEqual") {
      state.wrongAttempts += 1;
      showWrongFeedback(
        "notEqual",
        "n != password 表示两边不相等。但 n 和 password 都是 520，这个条件不成立。"
      );
      playSfx("wrong");
      return false;
    }

    await runVictory();
    return true;
  }

  function openModal() {
    if (state.modalOpen) return;
    clearTimeout(modalTimer);
    state.modalOpen = true;
    dom.resultModal.hidden = false;
    dom.resultModal.setAttribute("aria-hidden", "false");
    requestAnimationFrame(() => dom.resultModal.classList.add("show"));
  }

  function closeModal() {
    if (!state.modalOpen) return;
    state.modalOpen = false;
    dom.resultModal.classList.remove("show");
    dom.resultModal.setAttribute("aria-hidden", "true");
    clearTimeout(modalTimer);
    modalTimer = setTimeout(() => {
      if (!state.modalOpen) dom.resultModal.hidden = true;
    }, 210);
  }

  function resetGame() {
    state.runId += 1;
    clearTimeout(modalTimer);
    Object.values(classTimers).forEach((timer) => clearTimeout(timer));
    classTimers = {};

    state.filled = null;
    state.busy = false;
    state.solved = false;
    state.modalOpen = false;
    state.hintOpen = false;
    state.enemyHp = state.enemyMaxHp;
    state.attempts = 0;
    state.wrongAttempts = 0;
    state.emptyAttempts = 0;
    state.feedback = { ...BASE_TIP };
    state.lastTip = { ...BASE_TIP };
    state.battleStatus = { kind: "idle", text: "等待提交代码" };

    dom.resultModal.classList.remove("show");
    dom.resultModal.hidden = true;
    dom.resultModal.setAttribute("aria-hidden", "true");
    dom.stage.classList.remove("charged", "denied", "strike");
    dom.heroActor.classList.add("no-transition");
    dom.heroActor.classList.remove("advancing", "powered", "attacking");
    dom.enemyActor.classList.remove("hit", "slashed", "taunting", "defeated", "spawning");
    dom.fxLayer.innerHTML = "";
    void dom.heroActor.offsetWidth;
    requestAnimationFrame(() => dom.heroActor.classList.remove("no-transition"));
    replayClass(dom.enemyActor, "spawning");
    setNamedTimer("enemySpawn", () => dom.enemyActor.classList.remove("spawning"), 540);

    renderAll();
    playSfx("reset");
  }

  optionButtons.forEach((button) => {
    button.addEventListener("click", () => selectOption(button.dataset.option));
  });
  dom.codeSlot.addEventListener("click", clearSlot);
  dom.clearBtn.addEventListener("click", clearSlot);
  dom.hintBtn.addEventListener("click", toggleHint);
  dom.submitBtn.addEventListener("click", () => {
    submitAnswer().catch(() => {});
  });
  dom.retryBtn.addEventListener("click", resetGame);
  dom.modalRetryBtn.addEventListener("click", resetGame);
  dom.modalCloseBtn.addEventListener("click", closeModal);
  dom.modalViewBtn.addEventListener("click", closeModal);
  dom.resultModal.addEventListener("click", (event) => {
    if (event.target === dom.resultModal) closeModal();
  });
  dom.soundBtn.addEventListener("click", () => {
    state.soundOn = !state.soundOn;
    renderControls();
    if (state.soundOn) playSfx("select");
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.modalOpen) {
      closeModal();
      return;
    }
    if (state.busy || state.solved || state.modalOpen) return;
    if (event.key === "1") selectOption("equal");
    else if (event.key === "2") selectOption("assign");
    else if (event.key === "3") selectOption("notEqual");
    else if (event.key === "Backspace" || event.key === "Delete") {
      if (document.activeElement && document.activeElement.tagName === "BUTTON") return;
      clearSlot();
    }
  });

  renderAll();

  window.__cppBugHero = {
    state,
    options: OPTIONS,
    selectOption,
    clearSlot,
    toggleHint,
    submitAnswer,
    resetGame,
    openModal,
    closeModal
  };
})();
