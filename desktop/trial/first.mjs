// Первый запуск, второй ярлык, настройки, закрытие. Снимки экрана: SkalaSlides/build/trial/shots.
import { attach, until, sleep, install, newHome, dropHome, open, main, words, dialog, names, quiet, killAll, serve, shot, step, state, log, NOW, failed } from "./lib.mjs";
import assert from "node:assert/strict";
const home = newHome();
try {
  install(); await serve(true);
  const t = Date.now();
  open(home);
  const splash = await attach("tauri.localhost", 15000).catch(() => null);
  if (splash) await splash.shot(shot("splash")).catch(() => {});
  const p = await main();
  step(`программа открылась за ${Date.now() - t} мс`);
  await until("окно про модель", async () => (await words(p)).includes("Осталось скачать модель распознавания"));
  await until("предложение обновиться", async () => (await dialog(p)).includes("Доступна новая версия"));
  await sleep(400); await p.shot(shot("update"));
  console.log((await dialog(p)).split("\n").filter(Boolean).join(" | "));
  await p.click({ css: "dialog button", text: "Позже" }); await sleep(300);
  await p.shot(shot("first"));
  step("первый запуск: модель предложена, обновление отложено");
  // второй щелчок по ярлыку
  const second = open(home); await new Promise((ok) => second.once("exit", ok)); await sleep(1200);
  const now = names(); console.log(now);
  assert.equal(now.filter((n) => n.endsWith(`${NOW}\\Skala.exe`)).length, 1); assert.equal(now.filter((n) => n.includes("skala-server")).length, 1);
  step("второй запуск не открывает вторую программу");
  await p.click({ css: "button[aria-label='Настройки']" });
  await until("настройки", async () => (await dialog(p)).includes("Распознавание")); await sleep(900);
  await p.shot(shot("settings")); console.log((await dialog(p)).split("\n").filter(Boolean).join(" | "));
  await p.click({ css: "dialog button", text: "История версий" }); await sleep(500);
  await p.shot(shot("history")); console.log((await dialog(p)).split("\n").filter(Boolean).join(" | "));
  await p.click({ css: "dialog button[aria-label='Закрыть']" });
  assert.deepEqual(p.logs.filter((l) => /^(error|исключение)/.test(l)), []);
  step("в консоли страницы нет ошибок");
  void p.js("window.skalaClose()").catch(() => {});
  await quiet(); step("крестик: программа закрылась целиком");
  console.log(JSON.stringify(state())); console.log(log(home));
} catch (e) { await failed(e, home); } finally { killAll(); await sleep(500); await dropHome(home); }
process.exit();
