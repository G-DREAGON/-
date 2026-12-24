const fs = require("fs");
const vm = require("vm");

const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
const elements = {};
function el(id) {
  if (!elements[id]) {
    const node = {
      id,
      textContent: "",
      hidden: false,
      dataset: {},
      style: {},
      width: 0,
      height: 0,
      classList: {
        _s: new Set(),
        add(c) { this._s.add(c); },
        remove(c) { this._s.delete(c); },
        contains(c) { return this._s.has(c); }
      },
      addEventListener() {},
      getContext() { return ctx; }
    };
    elements[id] = node;
  }
  return elements[id];
}

const M = Object.create(Math);
M.random = () => 0.525;
let now = 0;
const sandbox = {
  console,
  Math: M,
  document: {
    getElementById: el,
    querySelectorAll: () => [],
    addEventListener() {}
  },
  localStorage: { getItem: () => null, setItem() {} },
  performance: { now: () => now },
  requestAnimationFrame() {}
};
vm.createContext(sandbox);

const code = fs.readFileSync("C:/Users/admin/Documents/Codex/2026-12-23/new-chat/work/game.js", "utf8");
vm.runInContext(code, sandbox);

const over = () => elements["overOverlay"].classList.contains("show");
const score = () => elements["score"].textContent;
const final = () => elements["finalScore"].textContent;

sandbox.startPlay();
let frames = 0;
while (!over() && frames < 3000) {
  now += 10;
  sandbox.frame(now);
  frames++;
}

const ate = score() === "1";
const died = over();
console.log("ate food (score=1):", ate, "| game over reached:", died, "| frames:", frames, "| final score:", final());

if (!ate) throw new Error("eating/food scoring did not work");
if (!died) throw new Error("snake did not die at wall");
console.log("LOGIC OK");
