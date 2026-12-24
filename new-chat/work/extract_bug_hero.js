const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const htmlPath = path.join(root, "outputs", "bug-code-hero.html");
const outPath = path.join(root, "work", "bug_hero_game.js");
const html = fs.readFileSync(htmlPath, "utf8");
const match = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);

if (!match) {
  throw new Error("Could not locate the inline game script.");
}

fs.writeFileSync(outPath, match[1], "utf8");
console.log(`Extracted ${match[1].length} chars to ${outPath}`);
