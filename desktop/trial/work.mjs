// Работа в окне: песня, язык, видеокарта, показ на втором экране, сохранение, вопрос при закрытии.
import { attach, until, sleep, targets, install, newHome, dropHome, open, main, words, dialog, quiet, killAll, link, press, windows, shot, step, join, writeFileSync, failed } from "./lib.mjs";
import assert from "node:assert/strict"; import { rmdirSync, statSync } from "node:fs"; import { homedir } from "node:os";
const SONG = process.env.SKALA_TEST_SONG; if (!SONG) throw new Error("Укажите запись песни в переменной SKALA_TEST_SONG");
const home = newHome({ models: true });
const gpu = process.argv[2] === "gpu"; if (gpu) link(join(home, "venv"), join(homedir(), "SkalaSlides", "venv"));
writeFileSync(join(home, "desktop.json"), JSON.stringify({ folder: home, check: false }));
try {
  install(); open(home); const p = await main();
  await until("распознавание готово", async () => /Распознавание работает на (видеокарте|процессоре)/.test(await words(p)), 20000);
  step((await words(p)).match(/Распознавание работает[^\n]+/)[0]);
  // перетащить запись на главную страницу
  const at = { x: 400, y: 300 }, data = { items: [], files: [SONG], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await p.send("Input.dispatchDragEvent", { type, ...at, data });
  await until("вопрос о языке", async () => (await dialog(p)).includes("На каком языке эта песня?"));
  assert.equal(await p.js("document.querySelectorAll('.work').length"), 0); await sleep(500);
  const jobs = []; await p.send("Network.enable");
  await p.click({ css: ".languages .kk" }); await p.shot(shot("language"));
  const t = Date.now(); await p.click({ css: "dialog footer button", text: "Распознать" });
  await until("экран ожидания", async () => (await words(p)).includes("Язык: казахский"), 8000); await sleep(1200); await p.shot(shot("listening"));
  // крестик посреди распознавания: вопрос
  void p.js("window.skalaClose()"); await until("вопрос при закрытии", async () => (await dialog(p)).includes("Программа слушает песню")); await p.click({ css: "dialog footer button", text: "Не закрывать" });
  await until("проверка текста", () => p.js("!!document.querySelector('.review')"), 90000);
  step(`песня распознана за ${((Date.now() - t) / 1000).toFixed(1)} с: «${(await p.js("document.querySelector('.sheet textarea').value")).split("\n")[0]}»`);
  await p.click({ css: "button", text: "Создать слайды" }); await until("слайды", () => p.js("document.querySelectorAll('.part textarea').length > 0"));
  // показ: один щелчок
  await p.click({ css: ".split-button button[aria-label='Показать']" });
  const hall = await attach("/show/"); await until("слайд в зале", () => hall.js("!!document.querySelector('.output svg')")); await sleep(900);
  console.log(windows()); const w = windows();
  assert.ok(w.some((l) => l.includes("Экран для зала") && l.includes("1920,0 1920x1080")), "зал не на втором экране"); assert.ok(w.find((l) => l.startsWith("*")).includes("Скала"), "клавиши не у пульта");
  assert.equal(await hall.js("!!document.querySelector('.expand')"), false, "лишняя кнопка «Развернуть»");
  const line = () => hall.js("document.querySelector('.output').textContent");
  const first = await line(); await p.key("ArrowRight", "ArrowRight", 39); await until("следующий слайд", async () => (await line()) !== first);
  await p.key("b", "KeyB", 66); await until("чёрный экран", () => hall.js("!!document.querySelector('.curtain.closed')")); await p.key("b", "KeyB", 66);
  await p.shot(shot("pult")); await hall.shot(shot("hall"));
  void p.js("window.skalaClose()"); await until("вопрос при показе", async () => (await dialog(p)).includes("Идёт показ")); await p.shot(shot("ask")); await p.click({ css: "dialog footer button", text: "Не закрывать" }); await sleep(200);
  await p.key("Escape", "Escape", 27); await until("зал закрылся", async () => !(await targets()).some((x) => x.url.includes("/show/")));
  assert.ok(!windows().some((l) => l.includes("Экран для зала"))); step("показ: второй экран целиком, пульт и клавиши здесь, Esc закрывает зал");
  // сохранить PowerPoint через окно Windows
  await p.click({ css: ".get" }); await p.click({ css: ".export button", text: "Сохранить" });
  console.log(press(1).split("\n")[0]);
  await until("сообщение о сохранении", async () => (await words(p)).includes("Сохранено: «"), 12000); const saved = (await words(p)).match(/Сохранено: «([^»]+)»/)[1];
  assert.ok(statSync(join(home, saved)).size > 50000); step(`сохранено через окно Windows: ${saved}, ${statSync(join(home, saved)).size} байт`); await p.shot(shot("saved"));
  assert.deepEqual([...p.logs, ...hall.logs].filter((l) => /^(error|исключение)/.test(l)), []);
  void p.js("window.skalaClose()").catch(() => {}); await quiet(); step("закрылась целиком");
} catch (e) { await failed(e, home); } finally { killAll(); await sleep(500); if (gpu) rmdirSync(join(home, "venv")); await dropHome(home); }
for (const f of ["models/vocals", ...(gpu ? ["venv/Scripts"] : [])]) assert.ok(statSync(join(homedir(), "SkalaSlides", f))); // убрали ссылки, а не сами папки
process.exit();
