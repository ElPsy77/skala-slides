/** Проверка установленной программы: настоящее окно, настоящий сервер, папка данных своя.
 *
 *    node desktop/check.mjs <папка установки> [запись песни] [язык] [файл с её точным текстом]
 *
 *  Открывает программу, делает слайды из текста, показывает их, распознаёт песню, закрывает и снимает «диспетчером задач».
 *  С точным текстом ещё и сверяет его с тем, что услышала модель, и закрывает программу посреди сверки.
 *  Управляет окном через отладочный порт WebView2. Настоящие презентации не трогает, модель берёт из SkalaSlides.
 *  Нужен Node 22 или новее. Playwright здесь не годится: он подменяет полный экран. */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEBUG, ask } from "./port.mjs";

const [root, song, language = "auto"] = [resolve(process.argv[2] ?? ""), process.argv[3] && resolve(process.argv[3]), process.argv[4]];
const lyrics = process.argv[5] && readFileSync(resolve(process.argv[5]), "utf8").replaceAll("\r", "");
if (!process.argv[2] || !existsSync(join(root, "Skala.exe"))) {
  console.error("Где установлена программа? node desktop/check.mjs <папка со Skala.exe> [песня.mp3] [ru]");
  process.exit(2);
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const step = (text) => console.log(`  ок: ${text}`);

async function until(what, look, ms = 20_000) {
  const end = Date.now() + ms;
  for (let last = ""; ; await pause(80)) {
    try {
      const found = await look();
      if (found) return found;
    } catch (e) {
      last = `, ${e.message}`;
    }
    if (Date.now() > end) throw new Error(`не дождался: ${what}${last}`);
  }
}

// --- страница внутри окна ---------------------------------------------------------
const pages = async () => (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).filter((t) => t.type === "page");

async function attach(part, ms) {
  const target = await until(`страница ${part}`, async () => (await pages()).find((t) => t.url.includes(part)), ms);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((socket.onopen = ok), (socket.onerror = no)));
  const waiting = new Map();
  const errors = [];
  let last = 0;
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const [ok, no] = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) no(new Error(m.error.message));
      else ok(m.result);
    } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") errors.push(m.params.entry.text);
  };
  const send = (method, params = {}) => new Promise((ok, no) => {
    waiting.set(++last, [ok, no]);
    socket.send(JSON.stringify({ id: last, method, params }));
  });
  await send("Runtime.enable");
  await send("Log.enable");
  const js = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const place = (css, text = "") => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(css)})].find((x) => x.textContent.includes(${JSON.stringify(text)}) && x.getClientRects().length); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  return {
    url: target.url, send, js, errors,
    text: () => js("document.body.innerText.replaceAll('\\u00a0', ' ')"),
    /** Щёлкает, когда кнопка перестала двигаться. */
    click: async (css, text) => {
      const [x, y] = await until(`кнопка ${css} ${text ?? ""}`, async () => {
        const a = await place(css, text);
        await pause(90);
        const b = await place(css, text);
        return a && b && a[0] === b[0] && a[1] === b[1] && b;
      }, 8000);
      for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    },
    /** Пишет в поле так, чтобы страница заметила. */
    fill: (css, value) => js(`(() => { const t = document.querySelector(${JSON.stringify(css)}); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(value)}); t.dispatchEvent(new Event('input', { bubbles: true })); })()`),
    key: async (key, code, vk) => {
      for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk });
    },
    drop: async (file) => {
      const data = { items: [], files: [file], dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"]) await send("Input.dispatchDragEvent", { type, x: 400, y: 300, data });
    },
  };
}

// --- программа --------------------------------------------------------------------------
/** Процессы из папки установки. Чужие не видим и не трогаем. */
function processes() {
  const command = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith('${root.replaceAll("'", "''")}\\') } | ForEach-Object { "$($_.Id) $($_.Path)" }`;
  const out = execFileSync("pwsh", ["-NoProfile", "-Command", command], { encoding: "utf8" });
  return out.split(/\r?\n/).filter(Boolean).map((l) => ({ id: Number(l.split(" ")[0]), path: l.slice(l.indexOf(" ") + 1 + root.length + 1) }));
}
const quiet = (ms = 20_000) => until("все процессы программы закрылись", () => processes().length === 0, ms);

const home = mkdtempSync(join(tmpdir(), "скала проверка "));
if (song) spawnSync("cmd", ["/c", "mklink", "/J", join(home, "models"), join(homedir(), "SkalaSlides", "models")]);
writeFileSync(join(home, "desktop.json"), JSON.stringify({ check: false }));

async function open(more) {
  spawn(join(root, "Skala.exe"), [], { env: { ...process.env, SKALA_HOME: home, SKALA_PORT: "8790", ...ask(more) }, stdio: "ignore" });
  const page = await attach("127.0.0.1:879", 150_000);
  await until("главная страница", () => page.js("!!document.querySelector('.home h1')"), 30_000);
  return page;
}

/** К кому обращалось само окно. Журнал браузер дописывает, когда закрывается. */
const NET = join(home, "сеть.json");
async function visited() {
  const { events } = await until("журнал сети", () => JSON.parse(readFileSync(NET, "utf8")));
  const hosts = events.map((e) => e.params?.url).filter((u) => /^(http|ws)s?:/.test(u)).map((u) => new URL(u).hostname);
  assert.ok(hosts.includes("127.0.0.1"), "в журнале сети нет даже своего сервера");
  return [...new Set(hosts)].filter((h) => h !== "127.0.0.1" && !h.endsWith("localhost"));
}

const TEXT = "Песня рассвета\n\n1 куплет\nУтро встаёт над рекой\nСвет разливается вдаль\n\nПрипев\nРадость моя в Тебе\nВечная песня моя";

/** Точный текст рядом с тем, что услышала настоящая модель. Программа показывает места, где они расходятся, а текст не трогает. */
async function compare(page) {
  await page.click("button", "Сверить с готовым текстом");
  await until("окно для текста", () => page.js("!!document.querySelector('dialog textarea')"));
  await page.fill("dialog textarea", lyrics);
  await page.click("dialog footer button", "Готово");
  await until("сверка", () => page.js("!!document.querySelector('.order, .compare, .agreed, .stranger')"));
  assert.equal(await page.js("!!document.querySelector('.stranger')"), false, "свой текст показался программе чужим");
  const places = await page.js("[...document.querySelectorAll('.compare .line.open')].map((r) => [...r.querySelectorAll('.mine, .heard')].map((x) => x.innerText).join(' | '))");
  assert.ok(places.length <= 4, `слишком много расхождений с точным текстом:\n${places.join("\n")}`);
  const order = await page.js("document.querySelector('.order p')?.innerText ?? ''");
  if (order) await page.click(".order button", "Взять порядок из записи");
  await page.click("button", "Создать слайды");
  const slides = await until("слайды песни", () => page.js("document.querySelector('.review') ? '' : [...document.querySelectorAll('.part textarea')].map((t) => t.value).join(' ')"));
  const plain = (t) => t.replace(/[,.](?=\s|$)/g, "").replace(/\s+/g, " ").trim(); // запятые и точки в конце строк на слайды не идут
  for (const line of lyrics.split("\n\n").flatMap((b) => b.split("\n").filter((l) => l.includes(" ")))) assert.ok(plain(slides).includes(plain(line)), `на слайдах нет строки «${line}»`);
  step(`сверка с точным текстом: расхождений ${places.length}${places.length ? ` (${places.join("; ")})` : ""}. ${order || "Порядок частей тот же."} На слайдах слова из точного текста`);
}

const LAST = "Последняя правка перед крестиком";
/** Песню из презентации начали сверять, поправили и тут же закрывают программу. Черновика у неё нет: правка уходит в саму презентацию. */
async function interrupt(page) {
  await page.click(".listen", "Сверить с записью");
  await page.click(".review .segmented label", "Текст по частям");
  const text = await until("текст по частям", () => page.js("document.querySelector('.sheet textarea')?.value"));
  await page.fill(".sheet textarea", `${text}\n${LAST}`);
}

async function scenario() {
  const started = Date.now();
  let page = await open(`--log-net-log="${NET}"`);
  const { version } = await page.js("window.__TAURI__.core.invoke('about')");
  const { current } = JSON.parse(readFileSync(join(root, "state.json"), "utf8"));
  assert.equal(await page.js("fetch('/api/status').then((r) => r.json()).then((s) => s.version)"), version, "у окна и сервера разные версии");
  assert.equal(current, version);
  step(`версия ${version} открылась за ${((Date.now() - started) / 1000).toFixed(1)} с`);

  await page.click("button", "Новая презентация");
  await until("новая песня", () => page.js("!!document.querySelector('.paste')"));
  await page.fill(".paste", TEXT);
  await page.click("button", "Разложить на части");
  await page.click("button", "Создать слайды");
  await until("слайды", () => page.js("document.querySelectorAll('.part textarea').length === 2"));
  step("слайды из готового текста");

  const second = await page.js("screen.isExtended");
  await page.click(".split-button button", "Показать");
  if (second) {
    const hall = await attach("/show/", 15_000);
    await until("слайд в зале", () => hall.js("!!document.querySelector('.output svg')"));
    const seen = () => hall.js("document.querySelector('.output').textContent");
    const first = await seen();
    await page.key("ArrowRight", "ArrowRight", 39);
    await until("следующий слайд", async () => (await seen()) !== first);
    assert.equal(await hall.js("innerWidth === screen.width && innerHeight === screen.height"), true, "зал не на весь экран");
    await page.key("Escape", "Escape", 27);
    await until("зал закрылся", async () => !(await pages()).some((t) => t.url.includes("/show/")));
    step("показ: слайды на втором экране, пульт в окне программы");
  } else {
    await until("полный экран", () => page.js("!!document.fullscreenElement"));
    await page.js("document.exitFullscreen()");
    await until("показ закончен", () => page.js("!document.querySelector('.surface')"));
    step("показ на единственном экране");
  }

  if (song) {
    await page.click("button[aria-label='К списку презентаций']");
    await until("главная страница", () => page.js("!!document.querySelector('.home h1')"));
    await until("распознавание готово", async () => /Распознавание работает на/.test(await page.text()), 30_000);
    await page.drop(song);
    await page.click(`.languages .${language}`);
    const before = Date.now();
    await page.click("dialog footer button", "Распознать");
    await until("проверка текста", () => page.js("!!document.querySelector('.review')"), 400_000);
    const heard = await page.js("[...document.querySelectorAll('.sheet textarea')].map((t) => t.value).join(' ')");
    assert.ok(heard.split(/\s+/).length > 10, "в записи почти не нашлось слов");
    step(`песня распознана за ${((Date.now() - before) / 1000).toFixed(0)} с, язык ${language}`);
    if (lyrics) {
      await compare(page);
      await interrupt(page);
    }
  }
  assert.deepEqual(page.errors, [], "ошибки на странице");
  void page.js("window.skalaClose()").catch(() => {});
  await quiet();
  step("крестик закрывает программу целиком");
  assert.deepEqual(await visited(), [], "окно само обращалось в интернет");
  step("само окно ни к кому в интернете не обращалось");

  page = await open();
  await until("сохранённая презентация", async () => /Прославление/.test(await page.text()));
  if (lyrics) {
    await page.click(".card a");
    const slides = await until("слайды", () => page.js("[...document.querySelectorAll('.part textarea')].map((t) => t.value).join(' ')"));
    assert.ok(slides.includes(LAST), "правка, сделанная перед самым закрытием, пропала");
    step("сверку прервали крестиком сразу после правки: правка на месте");
  }
  await until("запускатель убедился, что программа работает, и закрылся", () => !processes().some((p) => p.path === "Skala.exe"));
  process.kill(processes().find((p) => p.path.startsWith("versions") && p.path.endsWith("Skala.exe")).id);
  await quiet(8000);
  step("окно сняли диспетчером задач: сервер закрылся вместе с ним");
}

try {
  await scenario();
  console.log("Программа в порядке.");
} catch (e) {
  console.error(e);
  const log = join(home, "logs", "window.log");
  if (existsSync(log)) console.error(readFileSync(log, "utf8"));
  process.exitCode = 1;
} finally {
  for (const p of processes()) process.kill(p.id);
  if (lstatSync(join(home, "models"), { throwIfNoEntry: false })?.isSymbolicLink()) rmdirSync(join(home, "models")); // снимаем ссылку, модель остаётся
  for (let i = 0; i < 20 && existsSync(home); i++) {
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      await pause(300);
    }
  }
}
process.exit();
