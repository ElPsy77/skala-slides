/** Снимает инструкцию: настоящая программа в настоящем браузере проходит сценарий, а здесь записываются кадры, путь мыши,
 *  подписи и то, что в это время звучит. Склеивает всё montage.py.
 *
 *    node record.mjs <папка съёмки>            песни уже лежат в <папка>/songs, модель стоит в ~/SkalaSlides/models
 *    FILM_PACE=0.1 node record.mjs <папка съёмки> --pretend
 *                                              репетиция: без модели и без пауз, слова из <папка>/songs/*.json
 *
 *  Своя копия программы: свой порт и временная папка данных. Playwright берётся из site/node_modules. */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const take = resolve(process.argv[2]);
const pretend = process.argv.includes("--pretend");
const root = resolve(import.meta.dirname, "../..");
const own = join(homedir(), "SkalaSlides");
const python = process.env.SKALA_PYTHON ?? [join(own, "venv/bin/python")].find(existsSync) ?? "python";
const [port, WIDTH, HEIGHT, SCALE] = ["8797", 1600, 800, 1.5];
const site = `http://127.0.0.1:${port}`;

// --- тексты: свои ------------------------------------------------------------------------
const HOME_TEXT = `1 куплет
Ветер по полю листья несёт
Завтра дорога нас позовёт
Я не боюсь ни ночи ни дня
Ты на дороге держишь меня

Припев
Где-то вдали горит огонь
Дверь открывает Твоя ладонь
Путь мой домой светлее дня
Ты на пороге ждёшь меня`;
const RAIN_TEXT = `1 куплет
Дождь по крыше тихо стучит
Город давно уснул и молчит
Слышу Твой голос в шуме дождя
Знаю теперь: Ты слышишь меня

Припев
Громче дождя, тише травы
Голос Твой рядом, шаги Твои
Сердце моё не спит, не молчит
Песня Тебе до утра звучит

2 куплет
Утро придёт, и выйдет заря
Капли на листьях ярко горят
Город проснётся, вспыхнет стекло
С песней Твоей на сердце светло

Припев`;

// --- запись -----------------------------------------------------------------------------------
const log = { width: WIDTH, height: HEIGHT, frames: {}, mouse: [], clicks: [], captions: [], fast: [], zoom: [], sound: [], views: [], drag: [], cards: [] };
const now = () => (performance.timeOrigin + performance.now()) / 1000;
const pace = Number(process.env.FILM_PACE ?? 1); // на репетиции ждать, пока прочтут подпись, некому
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms * pace));
/** Подпись под экраном и время, чтобы её прочесть. */
const say = async (chapter, text, more = 0) => {
  log.captions.push({ t: now(), chapter, text });
  console.log(`  ${chapter}: ${text}`);
  await pause(Math.max(2300, 1000 + text.length * 47) + more);
};
/** Отрезок, который в монтаже станет короче. label: что честно написать на экране. */
const fast = (seconds, label = "") => {
  const from = now();
  return () => log.fast.push({ from, to: now(), seconds, label });
};
const view = (name) => log.views.push({ t: now(), name });

async function film(context, page, name) {
  mkdirSync(join(take, name), { recursive: true });
  const frames = (log.frames[name] = []);
  const cdp = await context.newCDPSession(page);
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = `${name}/${String(frames.length).padStart(5, "0")}.jpg`;
    writeFileSync(join(take, file), Buffer.from(data, "base64"));
    frames.push([metadata.timestamp, file]);
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: WIDTH * SCALE, maxHeight: HEIGHT * SCALE });
  return cdp;
}

/** Мышь ведёт человек: плавно и с разной скоростью, а не прыжком. */
class Hand {
  constructor(page) {
    this.page = page;
    [this.x, this.y] = [WIDTH * 0.62, HEIGHT * 0.7];
    log.mouse.push([now(), this.x, this.y]);
  }
  async move(x, y, each = async () => this.page.mouse.move(this.x, this.y)) {
    const [x0, y0] = [this.x, this.y];
    const steps = Math.round(Math.min(46, 14 + Math.hypot(x - x0, y - y0) / 22));
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const ease = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      [this.x, this.y] = [x0 + (x - x0) * ease, y0 + (y - y0) * ease];
      await each();
      log.mouse.push([now(), this.x, this.y]);
      await pause(13);
    }
  }
  async to(target, dx = 0.5, dy = 0.5) {
    await target.scrollIntoViewIfNeeded();
    const b = await target.boundingBox();
    await this.move(b.x + b.width * dx, b.y + b.height * dy);
    await pause(140);
  }
  async click(target, dx, dy, options = {}) {
    await this.to(target, dx, dy);
    log.clicks.push([now(), this.x, this.y]);
    await this.page.mouse.click(this.x, this.y, { delay: 60, ...options });
    await pause(320);
  }
  /** Ползунок: взять за ручку и потянуть. */
  async slide(range, to) {
    const b = await range.boundingBox();
    const [v, min, max] = await range.evaluate((r) => [Number(r.value), Number(r.min), Number(r.max)]);
    const at = (value) => b.x + 9 + ((value - min) / (max - min)) * (b.width - 18);
    await this.move(at(v), b.y + b.height / 2);
    log.clicks.push([now(), this.x, this.y]);
    await this.page.mouse.down();
    await this.move(at(to), b.y + b.height / 2);
    await this.page.mouse.up();
    await pause(200);
  }
  /** Файлы из папки: тянем в окно и отпускаем. */
  async drop(cdp, names) {
    const files = names.map((n) => join(take, "songs", n));
    const data = { items: [], files, dragOperationsMask: 1 };
    [this.x, this.y] = [WIDTH * 0.06, HEIGHT * 0.97];
    log.drag.push({ t: now(), names });
    log.mouse.push([now(), this.x, this.y]);
    const send = (type) => cdp.send("Input.dispatchDragEvent", { type, x: Math.round(this.x), y: Math.round(this.y), data });
    await send("dragEnter");
    await this.move(WIDTH * 0.42, HEIGHT * 0.5, () => send("dragOver"));
    await pause(350);
    log.drag.push({ t: now(), names: [] });
    await send("drop");
  }
  async type(text) {
    await this.page.keyboard.type(text, { delay: 55 });
  }
}

/** Громкость песни, сглаженная до холмов: куплеты и припевы видны, отдельные слоги нет. */
function ridge(peaks, count) {
  const wide = peaks.length / count;
  const soft = Array.from({ length: count }, (_, i) => {
    let [sum, weight] = [0, 0];
    peaks.forEach((p, k) => { const g = Math.exp(-(((k / wide - i) / 2.2) ** 2)); sum += p * g; weight += g; });
    return sum / weight;
  });
  const [low, high] = [Math.min(...soft), Math.max(...soft)];
  return soft.map((s, i) => 0.12 + 0.76 * ((s - low) / (high - low)) + 0.12 * peaks[Math.round(i * wide)]);
}

/** Приближение к месту на экране; без места: снова весь экран. */
async function near(target, grow = 1.35) {
  if (!target) return void log.zoom.push({ t: now(), box: null });
  const b = await target.boundingBox();
  const [w, h] = [WIDTH / grow, HEIGHT / grow];
  const x = Math.min(WIDTH - w, Math.max(0, b.x + b.width / 2 - w / 2));
  const y = Math.min(HEIGHT - h, Math.max(0, b.y + b.height / 2 - h / 2));
  log.zoom.push({ t: now(), box: [x, y, w, h] });
}

// --- программа ----------------------------------------------------------------------------------
const home = mkdtempSync(join(tmpdir(), "skala-film-"));
if (!pretend) symlinkSync(join(own, "models"), join(home, "models"), "dir");
writeFileSync(join(take, "songs", "Дорога домой.txt"), HOME_TEXT);
writeFileSync(join(take, "songs", "Голос дождя.txt"), RAIN_TEXT);
const server = spawn(python, ["-X", "utf8", "-m", "skala", "--no-browser"], { cwd: join(root, "server"), env: { ...process.env, SKALA_HOME: home, SKALA_PORT: port, SKALA_STAY: "1" }, stdio: "ignore" });

async function ready() {
  for (let i = 0; i < 300; i++) {
    const s = await fetch(`${site}/api/status`).then((r) => r.json(), () => null);
    if (s && (s.asr?.ready || (pretend && s.asr))) return;
    await pause(200);
  }
  throw new Error("программа не готова распознавать");
}

/** Без модели: слова из файла, а ход распознавания придуман. Для отладки сценария, в видео такое не идёт. */
async function pretendToHear(page) {
  const jobs = {};
  await page.route("**/api/status", async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), asr: { ready: true, device: "cpu", canSeparate: true, trouble: null } } }));
  await page.route("**/api/transcribe", (r) => {
    const id = `j${Object.keys(jobs).length}`;
    jobs[id] = { audio: r.request().postDataJSON().audio, since: Date.now() };
    return r.fulfill({ status: 202, json: { id, status: "queued", stage: "", progress: 0 } });
  });
  await page.route("**/api/jobs/*", async (r) => {
    const id = r.request().url().split("/").pop();
    const p = (Date.now() - jobs[id].since) / 2600;
    if (p < 1) return r.fulfill({ json: { id, status: "running", stage: "listen", progress: p } });
    const { name } = await (await fetch(`${site}/api/audio/${jobs[id].audio}`)).json();
    return r.fulfill({ json: { id, status: "done", stage: "listen", progress: 1, result: JSON.parse(readFileSync(join(take, "songs", name.replace(".mp3", ".json")), "utf8")) } });
  });
}

let browser;
try {
  await ready();
  browser = await chromium.launch({ channel: "chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: SCALE, locale: "ru-RU", timezoneId: "Asia/Almaty", acceptDownloads: true });
  context.setDefaultTimeout(15_000);
  // Что и когда включил проигрыватель программы: в монтаже зазвучит то же место песни.
  await context.exposeBinding("filmSound", (_, e) => void log.sound.push({ t: now(), ...e }));
  await context.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (!this.heard) {
        this.heard = true;
        const tell = (on) => window.filmSound({ on, at: this.currentTime, src: this.src });
        this.addEventListener("playing", () => tell(true));
        this.addEventListener("pause", () => tell(false));
      }
      return play.call(this);
    };
  });
  const page = await context.newPage();
  if (pretend) await pretendToHear(page);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name, within = page) => within.getByRole("button", { name, exact: true });
  const shots = join(take, "shots");
  mkdirSync(shots, { recursive: true });
  const snap = (name, target = page) => target.screenshot({ path: join(shots, `${name}.png`) });

  await page.goto(site, { waitUntil: "networkidle" });
  const hand = new Hand(page);
  const cdp = await film(context, page, "main");
  await pause(400);
  log.start = now();
  view("main");

  // --- начало и распознавание
  await say("Начало", "Это «Скала». Перетащите в окно запись песни, например MP3.");
  await hand.drop(cdp, ["Песня рассвета.mp3"]);
  const question = page.getByRole("dialog", { name: "На каком языке эта песня?" });
  await question.waitFor();
  await say("Распознавание", "Программа спрашивает, на каком языке поют. С ответом она слушает точнее.");
  await hand.click(question.locator(".languages .ru"), 0.35);
  await snap("language");
  await hand.click(button("Распознать", question));
  await page.locator(".work").waitFor();
  await say("Распознавание", "Теперь она слушает. Интернет для этого не нужен, запись остаётся на вашем компьютере.");
  if (!(await page.locator(".review").isVisible())) {
    const done = fast(2.5, "ждём");
    await page.locator(".review").waitFor({ timeout: 300_000 });
    done();
  }

  // --- проверка слов
  await say("Проверка слов", "Слова готовы. Куплеты и припев программа нашла сама, а припев записала один раз.");
  await snap("review");
  const doubts = page.locator(".doubts li button.grow");
  if (await doubts.count()) {
    await near(page.locator(".checks"), 1.4);
    await say("Проверка слов", "Слова, в которых она не уверена, собраны справа. Нажмите на слово, и оно прозвучит.");
    const wrong = doubts.filter({ hasText: /унес/i });
    await hand.click((await wrong.count()) ? wrong.first() : doubts.first(), 0.3);
    await pause(3400);
    await near(null);
  }
  const heard = await page.locator(".sheet textarea").evaluateAll((all) => all.map((t) => t.value).join("\n"));
  if (/унесу/i.test(heard)) {
    await say("Проверка слов", "Поют «несу», а расслышалось «унесу». Исправим: можно прямо в тексте, а можно во всей песне сразу.");
    await hand.click(page.getByPlaceholder("Что найти"), 0.3);
    await hand.type("унесу");
    await hand.click(page.getByPlaceholder("На что заменить"), 0.3);
    await hand.type("несу");
    await hand.click(button(/^Заменить: /));
  }
  await say("Проверка слов", "Всё верно? Создаём слайды.");
  await hand.click(button("Создать слайды"));

  // --- слайды
  const areas = page.locator(".slide-row textarea");
  await areas.first().waitFor();
  await say("Слайды", "Слева текст по слайдам, в середине сам слайд. Правьте прямо в тексте, сохраняется само.");
  await snap("editor");
  const refrain = page.locator('.part[aria-label="Припев"]').first();
  const chorus = refrain.locator("textarea");
  await hand.click(chorus, 0.6, 0.86);
  await chorus.evaluate((t) => { t.focus(); t.setSelectionRange(t.value.length, t.value.length); });
  await near(refrain, 1.5);
  await hand.type("!");
  await say("Слайды", "Припев хранится один раз: поправили здесь, и он поправился в каждом повторе.");
  await near(null);
  await areas.first().click({ position: { x: 20, y: 12 } });
  await areas.first().evaluate((t) => { const at = t.value.split("\n").slice(0, 2).join("\n").length; t.focus(); t.setSelectionRange(at, at); });
  await page.keyboard.press("Control+Enter");
  await say("Слайды", "Ctrl+Enter делит слайд на два, Ctrl+Z возвращает как было.");
  await page.keyboard.press("Control+z");
  await pause(700);

  // --- оформление
  await hand.click(button("Закат над Скалой"));
  await say("Оформление", "Справа оформление. Готовый вид меняет сразу все слайды.");
  await hand.slide(page.getByRole("slider", { name: "Размер" }), 76);
  await say("Оформление", "Шрифт, размер, цвет и фон можно выбрать свои: для всей презентации, одной песни или одного слайда.");
  await snap("design");

  // --- предпросмотр
  const distance = page.locator("#distance");
  await hand.slide(distance, 18);
  await say("Предпросмотр", "Так слайд увидят с последнего ряда. Программа подскажет, с какого расстояния текст ещё читается.");
  await snap("distance");
  await hand.slide(distance, Number(await distance.getAttribute("min")));

  // --- несколько песен и готовый текст
  await hand.click(button("Добавить песню"));
  await page.locator(".choose").waitFor();
  await say("Несколько песен", "Песен можно добавить сразу несколько: записи и готовые тексты вперемешку.");
  await hand.drop(cdp, ["Дорога домой.mp3", "Дорога домой.txt", "Голос дождя.txt"]);
  await question.waitFor();
  await hand.click(question.locator(".languages .ru"), 0.35);
  await hand.click(button("Распознать", question));
  await page.locator(".set-row").nth(2).waitFor();
  await say("Несколько песен", "Имена записи и текста совпали. Программа не соединяет их сама, а спрашивает.");
  await hand.click(button("Соединить"));
  {
    const done = fast(1.5, "ждём");
    await page.waitForFunction(() => !document.querySelector(".set-row .progress"), null, { timeout: 300_000 });
    done();
  }
  await say("Готовый текст", "Когда есть и запись, и текст, на слайды пойдёт ваш текст. А запись покажет, где поют другое.");
  await snap("set");
  await hand.click(button("Проверить", page.locator(".set-row").first()));
  await page.locator(".compare, .agreed").first().waitFor();
  await say("Готовый текст", "Слева ваши слова, рядом то, что слышно. Сама программа ничего не меняет.");
  await snap("compare");
  const open = page.locator(".compare .line.open");
  const sung = open.filter({ hasText: /снова/i });
  if (await sung.count()) {
    await near(sung.first(), 1.35);
    await hand.click(sung.locator(".at button").first());
    await say("Готовый текст", "Здесь написано «Завтра», а поют «Снова». Послушали и взяли слово из записи.", 900);
    await hand.click(button("Взять из записи", sung.first()));
  }
  for (let i = 0; (await open.count()) && i < 8; i++) {
    if (i === 0) await say("Готовый текст", "А здесь ослышалась программа. Оставляем свой текст.");
    await hand.click(button("Оставить мой", open.first()).or(button("Оставить", open.first())).first());
  }
  await near(null);
  await snap("agreed");
  await say("Готовый текст", "Всё сверено. Так же проверяют и остальные песни.");
  await hand.click(page.locator(".review .top .button.primary"));
  await pause(500);
  if (await page.locator(".review").isVisible()) await hand.click(page.locator(".review .top .button.primary"));
  await hand.click(page.locator(".set-foot .button.primary"));
  await areas.first().waitFor();
  await page.locator(".song").nth(2).waitFor();
  await say("Порядок песен", "Три песни в одной презентации. Порядок меняют мышью, новую вставляют в любое место.");
  await snap("songs");

  // --- показ
  await hand.click(page.getByLabel("Как начать показ"));
  await say("Показ", "Со вторым экраном слайды уходят на проектор, а у вас остаётся пульт.");
  const [hall] = await Promise.all([context.waitForEvent("page"), hand.click(page.getByRole("menuitem", { name: /В отдельном окне/ }))]);
  await hall.setViewportSize({ width: 1280, height: 720 });
  await hall.locator(".output svg").first().waitFor();
  await hall.getByRole("button", { name: "Развернуть на весь экран" }).click(); // в зале окно стоит на весь экран
  await hall.mouse.move(2, 2);
  await pause(3500); // подсказки окна гаснут
  await film(context, hall, "hall");
  await pause(500);
  view("both");
  await page.bringToFront();
  await say("Показ", "Слева то, что видит зал. Справа пульт: какой слайд сейчас, какой следующий и сколько идёт показ.");
  await snap("console");
  await snap("hall", hall);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowRight");
    await pause(1300);
  }
  await say("Показ", "Листают стрелками, пробелом или пультом-кликером, как в PowerPoint.");
  await page.keyboard.press("b");
  await say("Показ", "Клавиша B гасит экран, пока не поют. Ещё раз B, и слайд вернулся.");
  await page.keyboard.press("b");
  await pause(900);
  await page.keyboard.press("Escape");
  await pause(500);
  view("main");

  // --- PowerPoint
  await hand.click(button("Скачать").first());
  await say("PowerPoint", "Все песни уходят в один файл PowerPoint, и текст в нём остаётся текстом.");
  await snap("export");
  const [file] = await Promise.all([page.waitForEvent("download"), hand.click(button("Скачать", page.locator(".export").first()))]);
  await file.saveAs(join(take, "Презентация.pptx"));
  await say("PowerPoint", "Его можно поправить в PowerPoint, а потом открыть в «Скале» снова.");
  await page.keyboard.press("Escape");
  await pause(300);
  log.end = now();
  await cdp.send("Page.stopScreencast");

  // --- снимки для сайта, которых нет в сценарии
  const id = page.url().split("/").pop();
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2.4, isMobile: true, hasTouch: true, locale: "ru-RU" });
  const small = await phone.newPage();
  await small.goto(`${site}/p/${id}`, { waitUntil: "networkidle" });
  await small.locator(".slide-row textarea").first().waitFor();
  await snap("phone", small);
  await page.goto(site, { waitUntil: "networkidle" });
  await snap("home");

  // --- какая песня звучала и какой у неё рельеф
  const about = async (sound) => (await fetch(`${site}/api/audio/${/audio\/([0-9a-f]+)/.exec(sound.src)[1]}`)).json();
  for (const s of log.sound) s.file = (await about(s)).name;
  const first = log.sound.length ? /audio\/([0-9a-f]+)/.exec(log.sound[0].src)[1] : null;
  const peaks = first ? await (await fetch(`${site}/api/audio/${first}/peaks`)).json() : [];
  const heardWords = first ? await fetch(`${site}/api/audio/${first}/heard`).then((r) => (r.ok ? r.json() : null)) : null;
  writeFileSync(join(take, "song.json"), JSON.stringify({ peaks, words: (heardWords?.words ?? []).map((w) => [w.w, w.s, w.e]), duration: heardWords?.duration ?? 0 }));

  // --- заставки: тот же браузер, шрифты и логотип программы
  const files = `file://${join(root, "server/skala/resources")}`;
  const hills = ridge(peaks, 120);
  const bars = hills.map((p, i, all) => `<i style="height:${(4 + p * 96).toFixed(1)}%;${i / all.length < 0.42 ? "background:#f2c79b" : ""}"></i>`).join("");
  const card = async (name, text) => {
    const html = join(take, `${name}.html`);
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>
      @font-face { font-family: M; src: url(${files}/fonts/Montserrat-Bold.woff2); font-weight: 700 } @font-face { font-family: G; src: url(${files}/fonts/GolosText-Regular.woff2) }
      body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: #1a1412; color: #fff6ec; font: 40px/1.4 G; position: relative }
      main { position: absolute; left: 130px; top: 120px; width: 1500px } img { height: 74px; margin-bottom: 64px } h1 { font: 700 92px/1.16 M; margin: 0 0 34px } p { margin: 0 0 12px; color: #f2c79b }
      div { position: absolute; left: 0; right: 0; bottom: 0; height: 330px; display: flex; align-items: flex-end; gap: 6px } i { flex: 1; background: #5a3a28; border-radius: 3px 3px 0 0 }</style>
      <main><img src="${files}/brand/wordmark-milk.svg">${text}</main><div>${bars}</div>`);
    const p = await context.newPage();
    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.goto(`file://${html}`);
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: join(take, `${name}.png`), scale: "css" });
    await p.close();
    rmSync(html);
  };
  const { version } = await (await fetch(`${site}/api/status`)).json();
  await card("title", `<h1>Из записи песни<br>в слайды для проектора</h1><p>Инструкция к программе, версия ${version}</p>`);
  await card("end", "<h1>Программа бесплатная,<br>а песни остаются у вас</h1><p>github.com/ElPsy77/skala-slides</p><p>Создатель проекта: ElPsy77</p>");
  if (errors.length) throw new Error(`ошибки на странице: ${errors.join("; ")}`);
  writeFileSync(join(take, "log.json"), JSON.stringify(log));
  console.log(`Снято: ${(log.end - log.start).toFixed(0)} с, кадров ${log.frames.main.length} и ${log.frames.hall.length}`);
} catch (e) {
  console.error(e);
  for (const p of browser?.contexts()[0]?.pages() ?? []) await p.screenshot({ path: join(take, "ошибка.png") }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  const over = new Promise((ok) => server.once("exit", ok));
  if (server.exitCode === null && server.kill()) await over;
  if (!pretend) rmSync(join(home, "models")); // ссылка, сама модель остаётся
  rmSync(home, { recursive: true, force: true });
}
