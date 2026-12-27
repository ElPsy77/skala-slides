/** Главный сценарий в настоящем браузере: текст → слайды → правка → сохранение → PowerPoint → показ.
 *
 *    node e2e/scenario.mjs                 быстрый прогон, около 15 секунд
 *    node e2e/scenario.mjs песня.mp3 [ru]  ещё и распознаёт запись (нужна установленная модель); язык: ru, kk, en, ru-kk, ru-en, auto
 *
 *  Сам поднимает отдельную копию программы: свой порт и временная папка данных. Настоящие презентации не трогает.
 *  Нужен установленный Chrome. Другой браузер: SKALA_BROWSER=msedge. Свой Python: SKALA_PYTHON=путь. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const song = process.argv[2] && resolve(process.argv[2]);
const language = process.argv[3] ?? "auto";
const root = process.env.SKALA_ROOT ?? resolve(import.meta.dirname, "../..");
const port = process.env.SKALA_PORT ?? "8799";
const site = `http://127.0.0.1:${port}`;
const home = mkdtempSync(join(tmpdir(), "skala-e2e-"));
const own = join(homedir(), "SkalaSlides");
const python = process.env.SKALA_PYTHON ?? ["venv/Scripts/python.exe", "venv/bin/python"].map((p) => join(own, p)).find(existsSync) ?? "python";

const TEXT = `Песня рассвета

1 куплет
Утро встаёт над горой
Свет разливается вдаль
Ты говоришь со мной
Тает моя печаль

Припев
Радость моя в Тебе
Вечная песня моя

2 куплет
Вечер укроет долины
Звёзды зажгутся вверху

Припев`;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const step = (text) => console.log(`  ок: ${text}`);

const models = join(home, "models");
if (song) symlinkSync(join(own, "models"), models, "junction");
const server = spawn(python, ["-X", "utf8", "-m", "skala", "--no-browser"], {
  cwd: join(root, "server"),
  env: { ...process.env, SKALA_HOME: home, SKALA_PORT: port, SKALA_STAY: "1", PYTHONPYCACHEPREFIX: join(home, "pyc") },
  stdio: ["ignore", "ignore", "pipe"],
});
let log = "";
server.stderr.on("data", (part) => (log += part));

async function started() {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`Программа не запустилась:\n${log.slice(-1500)}`);
    const status = await fetch(`${site}/api/status`).then((r) => r.json(), () => null);
    if (status) {
      assert.equal(resolve(status.home), resolve(home), `на порту ${port} отвечает другая копия программы`);
      return;
    }
    await pause(200);
  }
  throw new Error("Программа не ответила за 20 секунд");
}

async function scenario(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, acceptDownloads: true });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const areas = page.locator(".slide-row textarea");
  const texts = () => areas.evaluateAll((all) => all.map((t) => t.value));
  const saved = () => page.waitForFunction(() => document.querySelector(".save")?.textContent.includes("Сохранено"));

  try {
    await page.goto(site, { waitUntil: "networkidle" });
    await button("Новая презентация").click();
    await page.locator(".paste").fill(TEXT);
    await button("Разложить на части").click();
    await page.locator(".review").getByLabel("Название песни", { exact: true }).waitFor();
    await button("Создать слайды").click();
    await areas.first().waitFor();
    assert.deepEqual(await page.locator(".part").evaluateAll((all) => all.map((p) => p.getAttribute("aria-label"))), ["1 куплет", "Припев", "2 куплет", "Припев"]);
    step("текст разложен на куплеты и припевы");

    await areas.first().fill("Утро встаёт над рекой\nСвет разливается вдаль");
    await areas.first().evaluate((t) => t.setSelectionRange(22, 22));
    await page.keyboard.press("Control+Enter");
    assert.deepEqual((await texts()).slice(0, 2), ["Утро встаёт над рекой", "Свет разливается вдаль"]);
    await page.keyboard.press("Control+z");
    assert.equal((await texts())[0], "Утро встаёт над рекой\nСвет разливается вдаль");
    step("правка, деление слайда и отмена");

    await button("Закат над Скалой").click();
    await page.getByLabel("Название презентации").fill("Проверка");
    await page.keyboard.press("Enter");
    await saved();
    const before = await texts();
    await page.reload({ waitUntil: "networkidle" });
    await areas.first().waitFor();
    assert.deepEqual(await texts(), before);
    assert.equal(await button("Закат над Скалой").getAttribute("aria-pressed"), "true");
    step("после перезагрузки страницы всё на месте");

    await button("Скачать").first().click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.locator(".export").first().getByRole("button", { name: "Скачать", exact: true }).click()]);
    const pptx = join(home, "проверка.pptx");
    await file.saveAs(pptx);
    assert.equal(file.suggestedFilename(), "Проверка.pptx");
    assert.ok(statSync(pptx).size > 50_000);
    await page.goto(site, { waitUntil: "networkidle" });
    await page.locator('input[type="file"]').first().setInputFiles(pptx);
    await areas.first().waitFor();
    assert.deepEqual(await texts(), before);
    step("PowerPoint скачан и открыт обратно без потерь");

    await page.goto(site, { waitUntil: "networkidle" });
    const mouse = await context.newCDPSession(page);
    const middle = async (css) => { const b = await page.locator(css).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    // Отпускают в движении: под курсором уже не тот элемент, над которым файл был мгновение назад.
    const [from, to] = [await middle(".home h1"), await middle(".home > header")];
    for (const [type, at] of [["dragEnter", from], ["dragOver", from], ["drop", to]]) await mouse.send("Input.dispatchDragEvent", { type, ...at, data: { items: [], files: [pptx], dragOperationsMask: 1 } });
    await areas.first().waitFor();
    assert.deepEqual(await texts(), before);
    step("файл, брошенный на главную страницу в движении, открылся");

    await page.getByLabel("Как начать показ").click();
    const [hall] = await Promise.all([context.waitForEvent("page"), page.getByRole("menuitem", { name: /В отдельном окне/ }).click()]);
    await hall.locator(".output svg").first().waitFor();
    await page.keyboard.press("ArrowRight");
    await hall.waitForFunction(() => /над рекой/i.test(document.querySelector(".output").textContent));
    await page.keyboard.press("b");
    await hall.locator(".curtain.closed").waitFor({ state: "attached" });
    const gone = hall.waitForEvent("close");
    await page.keyboard.press("Escape");
    await gone;
    step("показ: слайды в окне для зала, пульт в главном окне");

    if (song) {
      await page.goto(site, { waitUntil: "networkidle" });
      await page.locator('input[type="file"]').first().setInputFiles(song);
      const question = page.getByRole("dialog", { name: "На каком языке эта песня?" });
      const go = question.getByRole("button", { name: "Распознать", exact: true });
      await question.waitFor();
      assert.ok(await go.isDisabled(), "распознавание можно начать, не ответив о языке");
      await question.locator(`input[value="${language}"]`).check({ force: true });
      const [asked] = await Promise.all([page.waitForRequest("**/api/transcribe"), go.click()]);
      assert.equal(asked.postDataJSON().language, language);
      step(`программа спросила о языке и послушалась: ${language}`);
      await page.locator(".review").waitFor({ timeout: 240_000 });
      const heard = await page.locator(".sheet textarea").evaluateAll((all) => all.map((t) => t.value).join("\n"));
      assert.ok(heard.split(/\s+/).length > 10, "в записи почти не нашлось слов");
      step(`запись распознана, первая строка: «${heard.split("\n")[0]}»`);
    }

    await page.goto(site, { waitUntil: "networkidle" });
    const cards = await page.locator(".card").count();
    await page.getByLabel(/^Действия с/).first().click();
    await page.getByRole("menuitem", { name: "Удалить" }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".card").length === n - 1, cards);
    await button("Вернуть").click();
    await page.waitForFunction((n) => document.querySelectorAll(".card").length === n, cards);
    step("удалённая презентация возвращается");

    assert.deepEqual(errors, [], "ошибки в консоли браузера");
  } catch (e) {
    const shot = join(tmpdir(), "skala-e2e.png");
    await page.screenshot({ path: shot }).catch(() => {});
    console.error(`  снимок экрана: ${shot}`);
    throw e;
  }
}

let browser;
try {
  await started();
  browser = await chromium.launch({ channel: process.env.SKALA_BROWSER ?? "chrome" });
  await scenario(browser);
  console.log("Сценарий пройден.");
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser?.close();
  const over = new Promise((done) => server.once("exit", done));
  if (server.exitCode === null && server.kill()) await over;
  // Сначала убираем ссылку на модели: удаляется она сама, а не то, на что она ведёт.
  if (song) unlinkSync(models);
  if (!existsSync(join(models, "gigaam-multilingual-v2"))) rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
