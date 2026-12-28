/** Проверяет собранный сайт в настоящем браузере: node check.mjs, после node build.mjs.
 *
 *    node check.mjs           страницы, ссылки внутри сайта, картинки, телефон, клавиатура, поиск, версия, видео, контраст
 *    node check.mjs --links   ещё и чужие адреса: сайт, README и документы. Нужен интернет
 *
 *  Сайт стоит в папке /skala-slides/, как на GitHub Pages. Ответ GitHub о последней версии здесь подставной. */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { chromium } from "playwright-core";

const dist = process.env.SITE_OUT ?? join(import.meta.dirname, "dist");
const root = join(import.meta.dirname, "..");
const BASE = "/skala-slides";
const REPO = "https://github.com/ElPsy77/skala-slides";
const BLOB = `${REPO}/blob/main/`;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2", ".mp4": "video/mp4", ".vtt": "text/vtt; charset=utf-8", ".xml": "text/xml", ".txt": "text/plain" };
const STABLE = { tag_name: "v9.8.7", prerelease: false, draft: false, published_at: "2027-01-05T10:00:00Z", assets: [{ name: "Skala-Setup-x64.exe", size: 65_884_514, digest: `sha256:${"ab".repeat(32)}` }] };
const step = (text) => console.log(`  ок: ${text}`);
/** Текст так, как его читает человек: сборка ставит неразрывные пробелы, для сравнения они обычные. */
const read = async (what) => (await what.innerText()).replaceAll("\u00a0", " ");

const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://site");
  const file = join(dist, decodeURIComponent(pathname.replace(BASE, "")), pathname.endsWith("/") ? "index.html" : "");
  const found = pathname.startsWith(`${BASE}/`) && existsSync(file) && statSync(file).isFile();
  const data = readFileSync(found ? file : join(dist, "404.html"));
  const type = found ? (TYPES[extname(file)] ?? "application/octet-stream") : TYPES[".html"];
  const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? ""); // без этого видео не перематывается
  if (found && range) {
    const [a, b] = [Number(range[1]), range[2] ? Number(range[2]) : data.length - 1];
    response.writeHead(206, { "content-type": type, "accept-ranges": "bytes", "content-range": `bytes ${a}-${b}/${data.length}`, "content-length": b - a + 1 });
    return response.end(data.subarray(a, b + 1));
  }
  response.writeHead(found ? 200 : 404, { "content-type": type, "accept-ranges": "bytes", "content-length": data.length });
  response.end(data);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const site = `http://127.0.0.1:${server.address().port}${BASE}`;
const files = readdirSync(dist, { recursive: true }).filter((f) => f.endsWith(".html"));
const PAGES = files.filter((f) => f !== "404.html").map((f) => `/${f.replaceAll("\\", "/").replace(/index\.html$/, "")}`).sort();

const browser = await chromium.launch({ channel: process.env.SKALA_BROWSER ?? "chrome" });
/** Страница, которая следит за собой: ошибки, пропавшие файлы и обращения к чужим сайтам. */
async function open(path, { width = 1440, height = 900, answer = STABLE, calm = true, ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: "ru-RU", reducedMotion: calm ? "reduce" : "no-preference", ...more });
  const page = await context.newPage();
  page.troubles = [];
  page.setDefaultTimeout(8000);
  await context.route("https://api.github.com/**", (r) => (answer ? r.fulfill({ json: answer }) : r.fulfill({ status: 403, json: {} })));
  page.on("pageerror", (e) => page.troubles.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/403/.test(m.text()) && page.troubles.push(m.text()));
  page.on("response", (r) => r.status() >= 400 && !r.url().includes("api.github.com") && page.troubles.push(`${r.status()} ${r.url()}`));
  page.on("request", (r) => !r.url().startsWith(site) && !/^(data|blob):|^https:\/\/api\.github\.com\/repos\/ElPsy77\/skala-slides\/releases\/latest$/.test(r.url()) && page.troubles.push(`чужой адрес: ${r.url()}`));
  await page.goto(site + path, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const close = async (page, where) => {
  assert.deepEqual(page.troubles, [], `${where}: ошибки на странице`);
  await page.context().close();
};

/** Текст, который плохо видно на своём фоне. Фоны с картинкой и переходом сверяем по самому светлому и самому тёмному цвету. */
const FAINT = () => {
  const numbers = (c) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const light = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const over = (top, [r, g, b]) => { const a = top[3] ?? 1; return [r, g, b].map((v, i) => top[i] * a + v * (1 - a)); };
  const backs = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== "none") return [...s.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map((m) => numbers(m[0])).concat(s.backgroundImage.includes("url") ? [numbers(s.backgroundColor)] : []);
      if ((numbers(s.backgroundColor)[3] ?? 1) > 0.95) return [numbers(s.backgroundColor)];
    }
    return [[255, 255, 255]];
  };
  const out = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!n.data.trim() || el.closest("script, svg, .skip, .fly, video") || !el.getClientRects().length) continue;
    const s = getComputedStyle(el);
    let fade = 1;
    for (let e = el; e; e = e.parentElement) fade *= Number(getComputedStyle(e).opacity);
    const size = parseFloat(s.fontSize);
    const need = size >= 24 || (size >= 18.6 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    for (const back of backs(el)) {
      const [a, b] = [light(over([...numbers(s.color).slice(0, 3), fade], back)), light(back)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < need) { out.push(`${ratio.toFixed(1)}: «${n.data.trim().slice(0, 40)}»`); break; }
    }
  }
  return [...new Set(out)];
};

async function everyPage() {
  const [titles, abouts] = [new Map(), new Map()];
  const anchors = new Map();
  const links = [];
  await Promise.all([...PAGES, "/404.html"].map(async (path) => {
    const page = await open(path);
    const seen = await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise((ok) => setTimeout(ok, 25)); }
      await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
      const css = (q) => [...document.querySelectorAll(q)];
      return {
        title: document.title, about: css("meta[name=description]")[0]?.content ?? "", h1: css("h1").length, lang: document.documentElement.lang,
        levels: css("h1, h2, h3").map((h) => Number(h.tagName[1])),
        broken: [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src), silent: [...document.images].filter((i) => !i.hasAttribute("alt")).map((i) => i.src),
        ids: css("[id]").map((e) => e.id), double: css("[id]").map((e) => e.id).filter((id, i, all) => all.indexOf(id) !== i),
        links: css("a[href]").map((a) => a.href), nameless: css("a, button").filter((a) => !(a.textContent.trim() || a.getAttribute("aria-label") || a.querySelector("img[alt]:not([alt=''])"))).length,
        author: !!document.querySelector('footer a[href="https://github.com/ElPsy77"]') && document.querySelector("footer").innerText.replaceAll("\u00a0", " ").includes("Создатель проекта — ElPsy77"),
        marks: ["header", "footer"].map((q) => document.querySelector(`${q} a.github[href="https://github.com/ElPsy77/skala-slides"][title][aria-label] svg`) !== null),
      };
    });
    assert.ok(seen.title && seen.about.length > 20, `${path}: нет заголовка или описания`);
    assert.equal(seen.h1, 1, `${path}: главный заголовок должен быть один`);
    assert.ok(seen.levels.every((l, i) => !i || l - seen.levels[i - 1] <= 1), `${path}: заголовки идут через ступеньку: ${seen.levels}`);
    assert.equal(seen.lang, "ru");
    assert.deepEqual([seen.broken, seen.silent, seen.double, seen.nameless], [[], [], [], 0], `${path}: картинки, повторы id, безымянные ссылки`);
    assert.ok(seen.author && seen.marks.every(Boolean), `${path}: нет автора или значка GitHub в шапке и подвале`);
    assert.deepEqual(await page.evaluate(FAINT), [], `${path}: текст плохо виден на своём фоне`);
    titles.set(seen.title, path);
    abouts.set(seen.about, path);
    anchors.set(path, new Set(seen.ids));
    links.push(...seen.links.map((to) => [path, to]));
    if (path === "/404.html") page.troubles.length = 0; // сама страница честно отвечает 404
    await close(page, path);
  }));
  assert.equal(titles.size, PAGES.length + 1, "у страниц повторяются заголовки");
  assert.equal(abouts.size, PAGES.length + 1, "у страниц повторяются описания");
  step(`страниц ${PAGES.length}, у каждой свой заголовок и описание, автор, значок GitHub, картинки на месте, текст видно`);

  const lost = [];
  for (const [from, to] of links) {
    if (!to.startsWith(site)) continue;
    const { pathname, hash } = new URL(to);
    const path = decodeURIComponent(pathname.slice(BASE.length));
    const known = anchors.get(path);
    if (!known ? !existsSync(join(dist, path)) : hash && !known.has(decodeURIComponent(hash.slice(1)))) lost.push(`${from} → ${path}${hash}`);
  }
  assert.deepEqual(lost, [], "ссылки ведут в никуда");
  step(`ссылок внутри сайта ${links.filter(([, to]) => to.startsWith(site)).length}, все ведут на место`);

  // Документы лежат рядом, в этой же ветке. В main они появятся вместе с сайтом.
  const ours = [...new Set(links.map(([, to]) => to))].filter((to) => to.startsWith(`${REPO}#`) || to.startsWith(BLOB));
  const gone = ours.filter((to) => {
    const { pathname, hash } = new URL(to);
    const file = to.startsWith(BLOB) ? join(root, decodeURIComponent(pathname.slice(new URL(BLOB).pathname.length))) : join(root, "README.md");
    return !existsSync(file) || (hash && !anchorsOf(readFileSync(file, "utf8")).has(decodeURIComponent(hash.slice(1))));
  });
  assert.deepEqual(gone, [], "в документах нет такого файла или раздела");
  step(`ссылок на документы и их разделы ${ours.length}, все на месте`);
  return new Set(links.map(([, to]) => to).filter((to) => /^https?:/.test(to) && !to.startsWith(site)));
}
/** Якоря, которые GitHub даёт заголовкам документа. */
const anchorsOf = (text) => new Set([...text.matchAll(/^#{1,6} +(.+)$/gm)].map(([, t]) => t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-")));

async function everyWidth() {
  await Promise.all([360, 500, 768, 1070, 1210, 1920].flatMap((width) => PAGES.map(async (path) => {
    const page = await open(path, { width, height: 800 });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(wide <= 0, `${path} при ширине ${width}: страница шире экрана на ${wide}`);
    assert.ok(await page.locator("header").evaluate((h) => h.offsetHeight <= 90), `${path} при ширине ${width}: шапка не помещается в строку`);
    await close(page, path);
  })));
  step("ни одна страница не шире экрана: телефон, планшет, ноутбук, большой монитор");
}

async function home() {
  const page = await open("/");
  const href = (name) => page.locator("main .hero").getByRole("link", { name, exact: true }).getAttribute("href");
  assert.equal(await href("Скачать для Windows"), `${REPO}/releases/latest/download/Skala-Setup-x64.exe`);
  assert.equal(await href("GitHub"), REPO);
  assert.ok(await page.locator("header").getByText("Skala Slides", { exact: true }).isVisible(), "в шапке нет названия");
  assert.equal(await page.locator("main").getByRole("link", { name: "ElPsy77", exact: true }).getAttribute("href"), "https://github.com/ElPsy77", "на главной не назван автор");
  assert.match(await read(page.locator("main")), /Создатель проекта — ElPsy77/, "автор назван не теми словами, что просил владелец");
  for (const [name, title] of [["Посмотреть видеоинструкцию", "Видеоинструкция"], ["Возможности", "Возможности"]]) {
    await page.locator("main .hero").getByRole("link", { name, exact: true }).click();
    assert.equal(await read(page.locator("h1")), title);
    await page.goBack();
  }
  const slide = page.locator(".slide");
  assert.match(await read(slide), /Утро встаёт/);
  // Меньше движения: каждое нажатие сразу показывает следующую часть, и так до конца песни.
  const next = page.locator("[data-play]");
  for (const first of ["Радость моя", "Вечер укроет", "Радость моя", "Радость моя"]) {
    await next.click();
    assert.match(await read(slide), new RegExp(first), `кнопка «Дальше»: ждали «${first}»`);
  }
  assert.equal(await read(next), "Спеть сначала");
  await close(page, "главная");

  const moving = await open("/", { calm: false });
  await moving.locator(".slide.waiting").waitFor();
  await moving.locator("[data-play]").click(); // «Остановить»
  await moving.waitForFunction(() => !document.querySelector(".fly") && !document.querySelector(".slide.waiting"));
  assert.match(await read(moving.locator(".slide")), /печаль/, "остановили: часть на слайде целиком");
  await close(moving, "главная в движении");
  step("главная: четыре кнопки ведут куда надо, песня ложится на слайд, движение можно остановить");
}

async function version() {
  const facts = async (answer) => {
    const page = await open("/download/", { answer });
    await page.waitForTimeout(250);
    const text = await read(page.locator("[data-facts]"));
    const sum = await read(page.locator("[data-fact=sum]"));
    const link = await page.locator("main").getByRole("link", { name: "Скачать для Windows" }).getAttribute("href");
    await close(page, "загрузка");
    assert.equal(link, `${REPO}/releases/latest/download/Skala-Setup-x64.exe`);
    return `${text}\n${sum}`;
  };
  const good = await facts(STABLE);
  for (const part of ["9.8.7", "5 января 2027", "66 МБ", "архив этой версии", "ab".repeat(32)]) assert.ok(good.includes(part), `на странице загрузки нет «${part}»`);
  for (const [what, answer] of [["пробная", { ...STABLE, tag_name: "v9.8.7-beta.3", prerelease: true }], ["помеченная пробной", { ...STABLE, prerelease: true }], ["пробная без пометки", { ...STABLE, tag_name: "v9.8.7-beta.3" }], ["служебный выпуск", { ...STABLE, tag_name: "updates" }], ["без установщика", { ...STABLE, assets: [] }], ["GitHub не ответил", null]]) {
    const text = await facts(answer);
    assert.ok(!text.includes("9.8.7") && text.includes("последняя проверенная"), `${what}: выдана за последнюю версию`);
  }
  step("загрузка: версия, дата, размер и сумма из последнего выпуска; пробную и служебный выпуск за него не выдаём");
}

async function faq() {
  const page = await open("/faq/#compare");
  assert.ok(await page.locator("#compare").evaluate((d) => d.open), "ссылка на вопрос открывает ответ");
  const shown = () => page.locator("details:visible").count();
  const all = await shown();
  await page.getByLabel("Поиск по вопросам").fill("проектора");
  const some = await shown();
  assert.ok(some > 0 && some < all, `поиск оставил ${some} из ${all}`);
  assert.match(await read(page.locator("[data-found]")), new RegExp(`${some}`));
  await page.getByLabel("Поиск по вопросам").fill("абракадабра");
  assert.equal(await shown(), 0);
  assert.match(await read(page.locator("[data-found]")), /нет/);
  await page.getByLabel("Поиск по вопросам").fill("");
  assert.equal(await shown(), all);
  await close(page, "вопросы");
  assert.ok(all >= 17, "вопросов меньше, чем было");
  step(`вопросов ${all}: поиск находит нужные, ссылка открывает ответ`);
}

async function film() {
  const page = await open("/video/");
  const video = page.locator("video");
  const length = await video.evaluate((v) => new Promise((ok, no) => { if (v.readyState) ok(v.duration); v.onloadedmetadata = () => ok(v.duration); v.onerror = () => no(new Error("видео не читается")); setTimeout(() => no(new Error("видео не ответило")), 6000); }));
  assert.ok(length >= 120 && length <= 240, `видео ${length} с, а должно быть от двух до четырёх минут`);
  const box = await video.boundingBox();
  assert.ok(Math.abs(box.width / box.height - 16 / 9) < 0.02, "видео растянуто");
  const cues = await video.evaluate((v) => new Promise((ok) => { const t = v.querySelector("track"); t.track.mode = "hidden"; if (t.readyState === 2) ok(t.track.cues.length); t.onload = () => ok(t.track.cues.length); }));
  assert.ok(cues > 15, `субтитров ${cues}`);
  const parts = page.locator("[data-at]");
  const count = await parts.count();
  const last = parts.nth(count - 1);
  await last.click();
  await page.waitForFunction((at) => document.querySelector("video").currentTime >= at - 0.5, Number(await last.getAttribute("data-at")));
  await close(page, "видео");
  assert.ok(statSync(join(dist, "videos/tutorial.mp4")).size < 25e6, "видео тяжелее 25 МБ");
  step(`видео ${Math.floor(length / 60)}:${String(Math.round(length % 60)).padStart(2, "0")}, субтитров ${cues}, частей ${count}, перемотка по частям работает`);
}

async function hands() {
  const page = await open("/", { width: 390, height: 800 });
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.className), "skip", "первой с клавиатуры идёт ссылка к тексту");
  const [menu, nav] = [page.getByRole("button", { name: "Меню" }), page.locator("#sections")];
  assert.equal(await nav.isVisible(), false);
  await menu.focus();
  await page.keyboard.press("Enter");
  assert.equal(await nav.isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await nav.isVisible(), false);
  await menu.click();
  await nav.getByRole("link", { name: "Вопросы" }).click();
  assert.equal(await read(page.locator("h1")), "Вопросы и ответы");
  await close(page, "телефон");
  const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 800 } });
  const bare = await plain.newPage();
  await bare.goto(`${site}/`);
  assert.equal(await bare.locator("#sections").isVisible(), true, "без скрипта разделы видны");
  assert.match(await read(bare.locator(".slide")), /Утро встаёт/);
  await plain.close();
  step("телефон и клавиатура: меню открывается и закрывается, без скрипта страница читается");
}

/** Чужие адреса. Ошибкой считаем только ответ «нет такой страницы»: сайты отказывают роботам по-разному. */
async function abroad(fromSite) {
  const texts = ["README.md", "CONTRIBUTING.md", "SECURITY.md", "CHANGELOG.md", "THIRD_PARTY_NOTICES.md", ...readdirSync(join(root, "docs"), { recursive: true }).filter((f) => f.endsWith(".md")).map((f) => join("docs", f))];
  const from = new Map([...fromSite].map((u) => [u, "сайт"]));
  for (const f of texts) for (const [, u] of readFileSync(join(root, f), "utf8").replace(/```[\s\S]*?```/g, "").matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) from.set(u, f);
  const [dead, odd] = [[], []];
  // Без своих файлов (их сверили выше), без подставного выпуска и без настроек: их GitHub показывает только владельцу.
  const list = [...from].filter(([url]) => !url.startsWith(BLOB) && !url.includes(STABLE.tag_name) && !url.startsWith(`${REPO}/settings/`));
  const asked = list.length;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let one = list.pop(); one; one = list.pop()) {
      const [url, where] = one;
      const status = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "Mozilla/5.0 (link check)" } }).then((r) => { void r.body?.cancel(); return r.status; }, (e) => e.cause?.code ?? e.name);
      if (status === 404 || status === 410) dead.push(`${url} (${where})`);
      else if (status !== 200) odd.push(`${status} ${url}`);
    }
  }));
  for (const o of odd) console.log(`  не ответил как обычно: ${o}`);
  assert.deepEqual(dead, [], "таких страниц больше нет");
  step(`адресов в интернете ${asked}, пропавших страниц нет`);
}

try {
  const outside = await everyPage();
  await Promise.all([everyWidth(), home(), version(), faq(), film(), hands()]);
  if (process.argv.includes("--links")) await abroad(outside);
  console.log("Сайт в порядке.");
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
