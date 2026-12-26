// Обновление, возврат без интернета, заведомо сломанная версия. Всё на настоящей установке.
import { attach, until, sleep, targets, newHome, dropHome, open, main, words, dialog, names, quiet, killAll, step, state, log, HERE, ROOT, join, spawn, readFileSync, execFileSync } from "./lib.mjs";
import assert from "node:assert/strict"; import { readdirSync } from "node:fs";
const home = newHome(); let site;
const serve = async (on, speed = 0) => { if (site) { site.kill(); site = null; } if (on) { site = spawn(process.execPath, [join(HERE, "site.mjs"), join(HERE, "site"), String(speed)], { stdio: "ignore" }); await sleep(400); } };
const shell = (p, cmd, args = {}) => p.js(`window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
const reopened = async (version) => {
  const p = await until(`программа версии ${version}`, async () => { try { const x = await attach("127.0.0.1:87", 1500); const u = await shell(x, "updates"); if (u.current === version) return x; x.close(); } catch {} }, 60000);
  await until("главная", () => p.js("!!document.querySelector('.cards')")); return p;
};
try {
  await serve(true, 60000);
  open(home);
  let p = await main();
  const id = await p.js(`fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'skala-slides', version: 1, title: 'Песня рассвета', songs: [] }) }).then((r) => r.json()).then((x) => x.id)`);
  await until("предложение", async () => (await dialog(p)).includes("Доступна новая версия"));
  let t = Date.now();
  await p.click({ css: "dialog button", text: "Обновить сейчас" });
  await until("ход загрузки", async () => /Скачиваю: \d+ МБ из \d+ МБ/.test(await dialog(p)), 8000); await p.shot(join(HERE, "shot-getting.png"));
  p.close(); p = await reopened("1.2.1");
  step(`обновилась до 1.2.1 за ${((Date.now() - t) / 1000).toFixed(1)} с вместе с загрузкой`);
  await until("новость", async () => (await words(p)).includes("Программа обновлена до версии 1.2.1")); await p.shot(join(HERE, "shot-updated.png"));
  assert.ok((await words(p)).includes("Песня рассвета")); assert.equal(state().current, "1.2.1"); assert.equal(state().previous, "1.2.0"); assert.equal(state().pending, null);
  const copies = readdirSync(join(home, "update-copies")); assert.equal(copies.length, 1); assert.ok(readdirSync(join(home, "update-copies", copies[0])).includes(`${id}.json`));
  step(`презентация на месте, её копия в «${copies[0]}»`);
  await sleep(6500); console.log(names());
  const shown = () => execFileSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SkalaSlides", "/v", "DisplayVersion"], { encoding: "utf8" }).trim().split(/\s+/).pop();
  assert.equal(shown(), "1.2.1"); step("в «Установленных приложениях» версия 1.2.1");

  await serve(false); t = Date.now();
  await p.click({ css: "button[aria-label='Настройки']" }); await p.click({ css: "dialog button", text: "История версий" });
  await until("история", async () => (await dialog(p)).includes("1.2.0")); await p.shot(join(HERE, "shot-history2.png"));
  await p.click({ css: ".releases .acts .button", text: "Вернуться" });
  await until("вопрос", async () => (await dialog(p)).includes("Вы действительно хотите вернуться на версию 1.2.0?")); await sleep(200); await p.shot(join(HERE, "shot-back.png"));
  await p.click({ css: "dialog footer button", text: "Вернуться" });
  p.close(); p = await reopened("1.2.0");
  step(`вернулась на 1.2.0 без интернета за ${((Date.now() - t) / 1000).toFixed(1)} с`);
  await until("новость", async () => (await words(p)).includes("Вы вернулись на версию 1.2.0")); assert.ok((await words(p)).includes("Песня рассвета"));

  await serve(true); await sleep(6500);
  await shell(p, "settings", { channel: "beta" }); await shell(p, "updates_check", { asked: true });
  assert.equal((await shell(p, "updates")).offer, "1.2.2-beta.1"); t = Date.now();
  await shell(p, "updates_get", { version: "1.2.2-beta.1" });
  await until("готова", async () => (await shell(p, "updates")).phase.kind === "ready", 40000);
  void shell(p, "updates_apply", { version: "1.2.2-beta.1", projects: 1 }).catch(() => {}); p.close();
  await until("испытание сломанной версии закончилось", () => state().failed.length === 1, 30000);
  p = await reopened("1.2.0");
  step(`сломанная версия не открылась, прежняя вернулась сама за ${((Date.now() - t) / 1000).toFixed(1)} с`);
  await until("объяснение", async () => (await words(p)).includes("Версия 1.2.2-beta.1 не заработала")); await p.shot(join(HERE, "shot-failed.png"));
  console.log((await words(p)).split("\n").filter((l) => l.includes("не заработала")).join());
  assert.equal((await shell(p, "updates")).offer, "1.2.1"); assert.deepEqual(state().failed, ["1.2.2-beta.1"]);
  step("сломанная версия больше не предлагается");
  assert.ok((await words(p)).includes("Песня рассвета"));
  void p.js("window.skalaClose()").catch(() => {}); await quiet(); step("закрылась целиком");
  console.log(log(home));
} catch (e) { console.error(e); process.exitCode = 1; console.error(names(), JSON.stringify(state())); try { console.error(log(home)); } catch {} } finally { killAll(); site?.kill(); await sleep(500); await dropHome(home); }
process.exit();
