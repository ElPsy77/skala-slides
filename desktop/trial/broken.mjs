// Испорченная загрузка и оборванная связь: программа обязана остаться прежней.
import { until, sleep, install, newHome, dropHome, open, main, dialog, quiet, killAll, serve, shell, shot, step, state, log, ROOT, SITE, join, NOW, NEXT, failed } from "./lib.mjs";
import assert from "node:assert/strict"; import { copyFileSync, openSync, readSync, writeSync, closeSync, statSync, readdirSync, writeFileSync } from "node:fs";
const home = newHome(), zip = join(SITE, `v${NEXT}`, `Skala-${NEXT}-x64.zip`), feed = join(SITE, "updates", "versions.json"); copyFileSync(zip, zip + ".целый"); copyFileSync(feed, feed + ".целый");
const phase = async (p) => (await shell(p, "updates")).phase;
const same = async (p) => { assert.equal((await shell(p, "updates")).current, NOW); assert.deepEqual(readdirSync(join(ROOT, "versions")), [NOW]); assert.equal(state().current, NOW); };
try {
  install(); await serve(true); open(home); const p = await main(); await until("предложение", async () => (await dialog(p)).includes("Доступна новая версия"));
  // один байт
  const at = Math.floor(statSync(zip).size / 2), f = openSync(zip, "r+"), b = Buffer.alloc(1); readSync(f, b, 0, 1, at); b[0] ^= 1; writeSync(f, b, 0, 1, at); closeSync(f);
  await p.click({ css: "dialog button", text: "Обновить сейчас" });
  await until("отказ", async () => (await dialog(p)).includes("Файлы этой версии повреждены"), 30000); await p.shot(shot("byte")); await same(p); step("в архиве изменён один байт: отказ, программа прежняя");
  copyFileSync(zip + ".целый", zip);
  // связь оборвалась посередине
  await p.click({ css: "dialog .row button", text: "Закрыть" }); await sleep(300); await serve(true, 20000);
  await shell(p, "updates_get", { version: NEXT }); await until("половина", async () => { const x = await phase(p); return x.kind === "getting" && x.done > 15e6; }, 20000); await serve(false);
  await until("сообщение об интернете", async () => (await phase(p)).kind === "trouble", 45000); assert.match((await phase(p)).text, /Проверьте интернет/); await same(p);
  const part = join(home, "updates", `Skala-${NEXT}-x64.part`); const got = statSync(part).size; step(`связь оборвалась на ${(got / 1e6).toFixed(0)} МБ: программа прежняя, скачанное сохранено`);
  await serve(true); await shell(p, "updates_get", { version: NEXT }); await until("докачано", async () => (await phase(p)).kind === "ready", 40000); step("после возвращения связи докачала остаток");
  // подменённый список: чужая версия без подписи владельца
  await shell(p, "updates_stop"); writeFileSync(feed, JSON.stringify({ list: JSON.stringify({ number: 99, releases: [{ version: "9.9.9", channel: "stable", date: "2027-01-01", notes: "", size: 1, sha256: "0", data: 1 }] }), signature: JSON.parse(await (await fetch("http://127.0.0.1:8899/updates/versions.json")).text()).signature }));
  await shell(p, "updates_check", { asked: true }); const x = await shell(p, "updates"); assert.equal(x.phase.kind, "trouble"); assert.match(x.phase.text, /Подпись/); assert.ok(!x.rows.some((r) => r.version === "9.9.9")); step("подменённый список версий отвергнут: " + x.phase.text);
  void p.js("window.skalaClose()").catch(() => {}); await quiet(); console.log(log(home));
} catch (e) { await failed(e, home); } finally { copyFileSync(zip + ".целый", zip); copyFileSync(feed + ".целый", feed); killAll(); await sleep(500); await dropHome(home); }
process.exit();
