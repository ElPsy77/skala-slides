// Настоящая загрузка модели: начать, увидеть ход, остановить, продолжить, остановить.
import { until, sleep, newHome, dropHome, open, main, words, quiet, killAll, step, HERE, join, writeFileSync } from "./lib.mjs"; import { statSync, readdirSync } from "node:fs"; import assert from "node:assert/strict";
const home = newHome(); writeFileSync(join(home, "desktop.json"), JSON.stringify({ check: false }));
try {
  open(home); const p = await main(); await p.click({ css: ".supply button", text: "Скачать" });
  await until("ход", async () => /Скачиваю: [2-9]\d* МБ из 871 МБ/.test(await words(p)), 40000); await sleep(4500); await p.shot(join(HERE, "shot-model.png")); console.log((await words(p)).match(/Скачиваю:[^\n]+/)[0]);
  await p.click({ css: ".supply button", text: "Остановить" }); await until("остановлена", async () => (await words(p)).includes("Скачать, "), 8000);
  const dir = join(home, "models", "gigaam-multilingual-v2"); const part = readdirSync(dir).find((f) => f.endsWith(".part")); const was = statSync(join(dir, part)).size; step(`остановлена на ${(was / 1e6).toFixed(0)} МБ (${part})`);
  await p.click({ css: ".supply button", text: "Скачать" }); await until("продолжение", () => statSync(join(dir, part)).size > was, 20000); step("продолжила с того же места"); await p.click({ css: ".supply button", text: "Остановить" }); await sleep(500);
  assert.deepEqual(p.logs.filter((l) => /^(error|исключение)/.test(l)), []); void p.js("window.skalaClose()").catch(() => {}); await quiet(); step("закрылась");
} catch (e) { console.error(e); process.exitCode = 1; } finally { killAll(); await sleep(500); await dropHome(home); }
process.exit();
