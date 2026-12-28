/** Рисует карточку, которую показывают мессенджеры рядом со ссылкой на сайт: node card.mjs. Готовая лежит в public/images/card.png.
 *  Нужна снова, только если поменялись заголовок, логотип или рельеф песни. */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { hills } from "./src/ridge.mjs";
import song from "./src/song.json" with { type: "json" };

const files = `file://${join(import.meta.dirname, "../server/skala/resources")}`;
const html = join(import.meta.dirname, "card.html");
const bars = hills(song.peaks, 84).map((p, i, all) => `<i style="height:${(4 + p * 96).toFixed(1)}%;${i / all.length < 0.205 ? "background:#f2c79b" : ""}"></i>`).join("");
writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: M; src: url(${files}/fonts/Montserrat-Bold.woff2); font-weight: 700 } @font-face { font-family: G; src: url(${files}/fonts/GolosText-Regular.woff2) }
  body { margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative; background: linear-gradient(#1a1412 20%, #27180f 70%, #452817); color: #fff6ec }
  main { position: absolute; left: 72px; top: 58px } img { height: 46px; margin-bottom: 44px } h1 { font: 700 62px/1.12 M; margin: 0 0 20px } p { font: 30px/1.4 G; margin: 0; color: #f2c79b }
  s { position: absolute; left: 960px; bottom: 60px; width: 150px; height: 150px; border-radius: 50%; background: #ff8a3d; box-shadow: 0 0 90px 24px rgb(255 138 61 / 0.32) }
  div { position: absolute; left: 0; right: 0; bottom: 0; height: 180px; display: flex; align-items: flex-end; gap: 5px } i { flex: 1; background: #5a3a28 }</style>
  <main><img src="${files}/brand/wordmark-milk.svg"><h1>От записи песни<br>до готовых слайдов<br>для проектора</h1><p>Бесплатная программа для Windows</p></main><s></s><div>${bars}</div>`);
const browser = await chromium.launch({ channel: process.env.SKALA_BROWSER ?? "chrome" });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(`file://${html}`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: join(import.meta.dirname, "public/images/card.png") });
await browser.close();
rmSync(html);
