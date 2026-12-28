/** Собирает сайт в site/dist: страницы из src, картинки и видео из public, шрифты и логотип из самой программы.
 *
 *    node build.mjs
 *
 *  Библиотек нет: страницы это функции, которые возвращают HTML. Ссылки внутри пишутся от корня («/faq/»), а сборка
 *  делает их относительными, поэтому сайт работает и на GitHub Pages в папке /skala-slides/, и прямо с диска.
 *  Адрес для поисковиков и карточек: SITE_URL. */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { frame } from "./src/layout.mjs";

const here = import.meta.dirname;
const out = process.env.SITE_OUT ?? join(here, "dist");
export const SITE = (process.env.SITE_URL ?? "https://elpsy77.github.io/skala-slides/").replace(/\/*$/, "/");

/** Языки сайта. Казахский и английский появятся здесь, когда будет перевод: папка src/kk или src/en с теми же страницами.
 *  Первый язык живёт в корне, остальные в своей папке. Переключатель на странице появится сам, как только языков станет два. */
const LANGUAGES = ["ru"];

const pages = [];
for (const lang of LANGUAGES) {
  const { words, list } = await import(`./src/${lang}/index.mjs`);
  for (const p of list) pages.push({ ...p, lang, words, url: `${lang === LANGUAGES[0] ? "/" : `/${lang}/`}${p.path}` });
}

/** «/faq/#x» со страницы «/video/» это «../faq/#x». У страницы 404 адрес может быть любым, ей нужен полный путь. */
function relative(html, url) {
  const root = url.endsWith(".html") ? new URL(SITE).pathname : "../".repeat(url.split("/").length - 2) || "./";
  return html.replace(/(href|src|poster|data-src)="\/(?!\/)([^"]*)"/g, (_, name, path) => `${name}="${root}${path}"`)
    .replace(/srcset="([^"]+)"/g, (_, set) => `srcset="${set.replace(/(^|, )\//g, `$1${root}`)}"`);
}

/** Короткие предлоги и союзы не остаются в конце строки. Меняем только текст: ни теги, ни скрипты, ни примеры команд. */
const SHORT = /(^|[\s«(])((?:а|без|в|во|для|до|за|и|из|или|к|ко|на|не|ни|но|о|об|от|по|под|при|с|со|то|у|что|это) )+/giu;
const tie = (text) => text.replace(SHORT, (m) => (m.startsWith(" ") ? ` ${m.slice(1).replaceAll(" ", "\u00a0")}` : m.replaceAll(" ", "\u00a0"))).replace(/(\d) (?=[а-яё%])/giu, "$1\u00a0").replace(/Windows (?=\d)/g, "Windows\u00a0").replaceAll(" — ", "\u00a0— ");
const glue = (html) => html.split(/(<script[\s\S]*?<\/script>|<pre[\s\S]*?<\/pre>|<[^>]+>)/).map((part) => (part.startsWith("<") ? part : tie(part))).join("");

rmSync(out, { recursive: true, force: true });
for (const p of pages) {
  const others = pages.filter((x) => x.path === p.path);
  const file = join(out, p.url.endsWith("/") ? `${p.url}index.html` : p.url);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, relative(frame({ ...p, body: glue(p.body), site: SITE, others }), p.url));
}

cpSync(join(here, "public"), out, { recursive: true });
for (const f of ["site.css", "site.js"]) cpSync(join(here, "src", f), join(out, f));
const own = join(here, "..", "server", "skala", "resources");
for (const f of ["GolosText-Variable.woff2", "Montserrat-Bold.woff2", "GolosText-OFL.txt", "Montserrat-OFL.txt"]) cpSync(join(own, "fonts", f), join(out, "fonts", f));
cpSync(join(own, "brand", "wordmark-milk.svg"), join(out, "images", "wordmark-milk.svg"));
cpSync(join(own, "icon.svg"), join(out, "favicon.svg"));

const seen = pages.filter((p) => !p.hidden);
writeFileSync(join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${seen.map((p) => `  <url><loc>${SITE}${p.url.slice(1)}</loc></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(out, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
writeFileSync(join(out, ".nojekyll"), "");
const video = existsSync(join(out, "videos", "tutorial.mp4"));
console.log(`Сайт собран: ${pages.length} страниц, ${readdirSync(join(out, "images")).length} картинок, видео ${video ? "есть" : "пока нет"}. ${out}`);
