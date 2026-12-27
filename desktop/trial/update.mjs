// Обновление, возврат без интернета, заведомо сломанная версия. Всё на настоящей установке.
import { attach, until, sleep, install, newHome, dropHome, open, main, words, dialog, names, quiet, killAll, serve, shell, create, shot, shown, step, state, log, join, ROOT, NOW, NEXT, BROKEN, failed } from "./lib.mjs";
import { ask } from "../port.mjs";
import assert from "node:assert/strict"; import { readdirSync, readFileSync } from "node:fs";
// У соседних версий ключи браузера бывают разными. Здесь другие ключи следующему окну даёт реестр, а его слушают только от администратора, то есть на GitHub.
const home = newHome(), other = () => ask("--skala-other-version");
const remover = (version) => readFileSync(version ? join(ROOT, "versions", version, "uninstall.bin") : join(ROOT, "uninstall.exe"));
const reopened = async (version) => {
  const p = await until(`программа версии ${version}`, async () => { try { const x = await attach("127.0.0.1:87", 1500); const u = await shell(x, "updates"); if (u.current === version) return x; x.close(); } catch {} }, 60000);
  await until("главная", () => p.js("!!document.querySelector('.cards')")); return p;
};
try {
  install(); await serve(true, 60000);
  open(home);
  let p = await main();
  const id = await create(p);
  await until("предложение", async () => (await dialog(p)).includes("Доступна новая версия"));
  let t = Date.now(); other();
  await p.click({ css: "dialog button", text: "Обновить сейчас" });
  await until("ход загрузки", async () => /Скачиваю: \d+ МБ из \d+ МБ/.test(await dialog(p)), 8000); await p.shot(shot("getting"));
  p.close(); p = await reopened(NEXT);
  step(`обновилась до ${NEXT} за ${((Date.now() - t) / 1000).toFixed(1)} с вместе с загрузкой`);
  await until("новость", async () => (await words(p)).includes(`Программа обновлена до версии ${NEXT}`)); await p.shot(shot("updated"));
  assert.ok((await words(p)).includes("Песня рассвета")); assert.equal(state().current, NEXT); assert.equal(state().previous, NOW); assert.equal(state().pending, null);
  const copies = readdirSync(join(home, "update-copies")); assert.equal(copies.length, 1); assert.ok(readdirSync(join(home, "update-copies", copies[0])).includes(`${id}.json`));
  step(`презентация на месте, её копия в «${copies[0]}»`);
  await sleep(6500); console.log(names());
  assert.equal(shown("DisplayVersion"), NEXT); step(`в «Установленных приложениях» версия ${NEXT}`);

  await serve(false); t = Date.now();
  await p.click({ css: "button[aria-label='Настройки']" }); await p.click({ css: "dialog button", text: "История версий" });
  await until("история", async () => (await dialog(p)).includes(NOW)); await p.shot(shot("history2"));
  await p.click({ css: ".releases .acts .button", text: "Вернуться" });
  await until("вопрос", async () => (await dialog(p)).includes(`Вы действительно хотите вернуться на версию ${NOW}?`)); await sleep(200); await p.shot(shot("back"));
  ask(); await p.click({ css: "dialog footer button", text: "Вернуться" });
  p.close(); p = await reopened(NOW);
  step(`вернулась на ${NOW} без интернета за ${((Date.now() - t) / 1000).toFixed(1)} с`);
  await until("новость", async () => (await words(p)).includes(`Вы вернулись на версию ${NOW}`)); assert.ok((await words(p)).includes("Песня рассвета"));
  // Последней закрывалась следующая версия: программа удаления должна быть уже её, а не той, что поставил установщик.
  assert.ok(remover().equals(remover(NEXT)) && !remover(NOW).equals(remover(NEXT))); step("программа удаления обновилась вместе с программой");

  await serve(true); await sleep(6500);
  await shell(p, "settings", { channel: "beta" }); await shell(p, "updates_check", { asked: true });
  assert.equal((await shell(p, "updates")).offer, BROKEN); t = Date.now();
  await shell(p, "updates_get", { version: BROKEN });
  await until("готова", async () => (await shell(p, "updates")).phase.kind === "ready", 40000);
  void shell(p, "updates_apply", { version: BROKEN, projects: 1 }).catch(() => {}); p.close();
  await until("испытание сломанной версии закончилось", () => state().failed.length === 1, 30000);
  p = await reopened(NOW);
  step(`сломанная версия не открылась, прежняя вернулась сама за ${((Date.now() - t) / 1000).toFixed(1)} с`);
  await until("объяснение", async () => (await words(p)).includes(`Версия ${BROKEN} не заработала`)); await p.shot(shot("failed"));
  console.log((await words(p)).split("\n").filter((l) => l.includes("не заработала")).join());
  assert.equal((await shell(p, "updates")).offer, NEXT); assert.deepEqual(state().failed, [BROKEN]);
  step("сломанная версия больше не предлагается");
  assert.ok((await words(p)).includes("Песня рассвета"));
  void p.js("window.skalaClose()").catch(() => {}); await quiet(); step("закрылась целиком");
  console.log(log(home));
} catch (e) { await failed(e, home); } finally { killAll(); await sleep(500); await dropHome(home); }
process.exit();
