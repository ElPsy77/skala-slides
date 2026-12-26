import { attach, until, sleep, newHome, dropHome, open, main, words, quiet, killAll, step, state, log, HERE, join, spawn, names } from "./lib.mjs"; import assert from "node:assert/strict";
const home = newHome(); const site = spawn(process.execPath, [join(HERE, "site.mjs"), join(HERE, "site")], { stdio: "ignore" }); await sleep(400);
const shell = (p, cmd, args = {}) => p.js(`window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
try {
  open(home); let p = await main(); await p.js(`fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'skala-slides', version: 1, title: 'Песня рассвета', songs: [] }) })`);
  await shell(p, "updates_check", { asked: true }); await shell(p, "updates_get", { version: "1.2.1" }); await until("готова", async () => (await shell(p, "updates")).phase.kind === "ready", 40000);
  void shell(p, "updates_apply", { version: "1.2.1", projects: 5 }).catch(() => {}); p.close(); // будто презентаций было пять
  await until("испытание закончилось", () => state().failed.length === 1, 30000); p = await main(); assert.equal((await shell(p, "about")).version, "1.2.0");
  await until("объяснение", async () => (await words(p)).includes("она видит не все ваши презентации")); step((await words(p)).split("\n").find((l) => l.includes("видит не все")));
  void p.js("window.skalaClose()").catch(() => {}); await quiet(); step("закрылась");
} catch (e) { console.error(e); process.exitCode = 1; console.error(names(), JSON.stringify(state())); try { console.error(log(home)); } catch {} } finally { killAll(); site.kill(); await sleep(500); await dropHome(home); }
process.exit();
