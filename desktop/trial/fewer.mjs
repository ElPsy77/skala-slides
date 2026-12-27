// Новая версия видит меньше презентаций, чем прежняя: она уступает место, и человек узнаёт почему.
import { until, sleep, install, newHome, dropHome, open, main, words, quiet, killAll, serve, shell, create, step, state, NOW, NEXT, failed } from "./lib.mjs"; import assert from "node:assert/strict";
const home = newHome();
try {
  install(); await serve(true); open(home); let p = await main(); await create(p);
  // Страница сама ищет новую версию. Пока ищет, окно пропустит просьбу её подготовить: ждём, когда освободится.
  await until("список версий прочитан", async () => { const u = await shell(p, "updates"); return u.phase.kind === "idle" && u.offer === NEXT; }, 20000);
  await shell(p, "updates_get", { version: NEXT }); await until("готова", async () => (await shell(p, "updates")).phase.kind === "ready", 40000);
  void shell(p, "updates_apply", { version: NEXT, projects: 5 }).catch(() => {}); p.close(); // будто презентаций было пять
  await until("испытание закончилось", () => state().failed.length === 1, 30000); p = await main(); assert.equal((await shell(p, "about")).version, NOW);
  await until("объяснение", async () => (await words(p)).includes("она видит не все ваши презентации")); step((await words(p)).split("\n").find((l) => l.includes("видит не все")));
  void p.js("window.skalaClose()").catch(() => {}); await quiet(); step("закрылась");
} catch (e) { await failed(e, home); } finally { killAll(); await sleep(500); await dropHome(home); }
process.exit();
