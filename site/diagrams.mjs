/** Рисует все схемы из документов настоящим Mermaid: node diagrams.mjs. GitHub на ошибку в схеме показал бы красную рамку вместо рисунка. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const docs = join(import.meta.dirname, "../docs");
const blocks = readdirSync(docs, { recursive: true }).filter((f) => f.endsWith(".md"))
  .flatMap((f) => [...readFileSync(join(docs, f), "utf8").matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => [f, m[1]]));
const browser = await chromium.launch({ channel: process.env.SKALA_BROWSER ?? "chrome" });
const page = await browser.newPage();
await page.addScriptTag({ path: join(import.meta.dirname, "node_modules/mermaid/dist/mermaid.min.js") });
const bad = [];
for (const [i, [file, code]] of blocks.entries()) {
  const said = await page.evaluate(([code, i]) => window.mermaid.render(`d${i}`, code).then(() => "", (e) => e.message), [code, i]);
  if (said) bad.push(`${file}, схема «${code.split("\n")[0]}»: ${said}`);
}
await browser.close();
assert.deepEqual(bad, []);
assert.ok(blocks.filter(([f]) => f === "architecture.md").length === 11, "в architecture.md обещано одиннадцать схем");
console.log(`  ок: схем ${blocks.length}, все рисуются`);
