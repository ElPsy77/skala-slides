import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import song from "../song.json" with { type: "json" };
import { banner } from "../layout.mjs";
import { hills } from "../ridge.mjs";

const folder = join(import.meta.dirname, "../../public/videos");
const film = existsSync(join(folder, "tutorial.json")) ? JSON.parse(readFileSync(join(folder, "tutorial.json"), "utf8")) : { length: 0, chapters: [] };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default {
  path: "video/",
  title: "Видеоинструкция",
  description: "Видеоинструкция к программе Skala Slides: от записи песни до показа на проекторе, с субтитрами и текстом.",
  body: `
${banner("Видеоинструкция", `От первой песни до показа, ${clock(film.length)}. Подписи видны прямо в кадре, звук не обязателен.`, hills(song.peaks, 120))}
<section class="chapter milk"><div class="wide">
  <video class="film" controls preload="metadata" playsinline poster="/videos/tutorial.webp" width="1920" height="1080">
    <source src="/videos/tutorial.mp4" type="video/mp4">
    <track kind="subtitles" src="/videos/tutorial.vtt" srclang="ru" label="Русские субтитры">
    <p>Ваш браузер не показывает видео. <a href="/videos/tutorial.mp4">Скачайте его</a> или прочтите ниже.</p>
  </video>
  <div class="reading">
    <section class="block"><h2>По частям</h2>
    <ol class="chapters">${film.chapters.map((c) => `<li><button type="button" data-at="${c.at}"><span>${clock(c.at)}</span>${c.title}</button>${c.lines.map((l) => `<p>${l}</p>`).join("")}</li>`).join("")}</ol></section>
    <section class="block"><h2>Что в видео настоящее</h2><div>
    <p>Программа, её экраны и распознавание настоящие: модель слушала эти песни прямо во время съёмки. Ожидание местами ускорено, и тогда в углу написано, сколько оно длилось.</p>
    <p>Живой записи пения у проекта нет, а чужую мы брать не стали. Поэтому слова и мелодия свои, а голос и музыка синтезированы. Показ снят в двух окнах на одном компьютере, без настоящего проектора.</p></div></section>
  </div>
</div></section>`,
};
