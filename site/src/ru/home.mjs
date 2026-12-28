import song from "../song.json" with { type: "json" };
import { AUTHOR, button, github, INSTALLER, REPO, ridge, shot } from "../layout.mjs";
import { hills } from "../ridge.mjs";

const hill = hills(song.peaks, 120);
const CHORUS = ["Радость моя навеки в Тебе", "Сердце моё опять поёт", "Ты на моей стороне всегда", "Крепкая под ногами скала"];
const PARTS = [
  ["1 куплет", ["Утро встаёт над спящей горой", "Свет разливается тихо вдаль", "Ты говоришь как прежде со мной", "Тает под солнцем моя печаль"]],
  ["припев", CHORUS],
  ["2 куплет", ["Вечер укроет долины внизу", "Звёзды зажгутся опять вверху", "Имя Твоё я с собой несу", "Песню пою в тишине ночной"]],
  ["припев", CHORUS],
  ["припев", CHORUS],
];
/** Когда звучит каждое слово: время взято из настоящего распознавания этой песни. */
let taken = 0;
const parts = PARTS.map(([name, lines]) => {
  const count = lines.join(" ").split(" ").length;
  const times = song.words.slice(taken, (taken += count)).map(([, s]) => s / song.duration);
  return { name, lines, times };
});
if (song.words.length !== taken) throw new Error(`в song.json ${song.words.length} слов, а в песне ${taken}: время слов сдвинется`);
const heard = (parts[1].times[0] + parts[0].times.at(-1)) / 2;

/** Глава главной страницы: слева рассказ, справа настоящий экран программы. */
const chapter = (tone, title, text, picture, link) => `
<section class="chapter ${tone}">
  <div class="wide pair">
    <div class="tell"><h2>${title}</h2><p>${text}</p><p><a class="more" href="${link[0]}">${link[1]}</a></p></div>
    ${picture}
  </div>
</section>`;

export default {
  path: "",
  look: "home",
  title: "Skala Slides: от записи песни до готовых слайдов для проектора",
  description: "Бесплатная программа для Windows: сама распознаёт слова песни, раскладывает их по слайдам и показывает на проекторе. Работает без интернета.",
  head: `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Skala Slides", alternateName: "Скала", operatingSystem: "Windows 11", applicationCategory: "MultimediaApplication", inLanguage: "ru", isAccessibleForFree: true, license: "https://opensource.org/license/mit", downloadUrl: INSTALLER, codeRepository: REPO, author: { "@type": "Person", name: "ElPsy77", url: "https://github.com/ElPsy77" }, offers: { "@type": "Offer", price: 0, priceCurrency: "KZT" } })}</script>`,
  body: `
<section class="hero" data-song>
  <div class="wide stage">
    <div class="pitch">
      <h1>От записи песни до готовых слайдов для проектора</h1>
      <p class="lead">Бесплатная программа с локальным распознаванием песен, редактором слайдов и удобным показом на проекторе</p>
      <p class="actions">${button(INSTALLER, "Скачать для Windows", "primary")}${button("/video/", "Посмотреть видеоинструкцию")}</p>
      <p class="also"><a href="/features/">Возможности</a> <a class="with-mark" href="${REPO}">${github("").match(/<svg.*<\/svg>/)[0]}GitHub</a></p>
      <p class="quiet" data-release>Последняя проверенная версия, для Windows 11.</p>
    </div>
    <figure class="hall">
      <div class="slide" lang="ru">${parts[0].lines.map((l) => `<p>${l.split(" ").map((w) => `<span>${w}</span>`).join(" ")}</p>`).join("")}</div>
      <figcaption>
        <button type="button" class="play" data-play hidden>Дальше: припев</button>
        <span class="quiet">Горы внизу это громкость нашей «Песни рассвета». Каждая вершина это куплет или припев.</span>
      </figcaption>
    </figure>
  </div>
  <div class="range" aria-hidden="true" style="--at: ${(heard * 100).toFixed(2)}%"><i class="sun"></i>${ridge(hill, "ridge dim")}${ridge(hill, "ridge lit")}<i class="head-line"></i></div>
  <script type="application/json" data-parts>${JSON.stringify(parts.map((p) => ({ ...p, times: p.times.map((t) => Number(t.toFixed(4))) })))}</script>
</section>
${chapter("sand", "Слушает песню и записывает слова", "Перетащите в окно MP3 или другой файл. Программа спросит, на каком языке поют, послушает запись и разложит слова по куплетам и припевам. Слова, в которых не уверена, подчеркнёт: нажмите на слово, и оно прозвучит.", shot("review", "Экран проверки: слова песни по куплетам и припевам, над ними звуковая дорожка, справа список сомнительных слов", { focus: "30% 0" }), ["/features/#words", "Что она понимает и где ошибается"])}
${chapter("milk", "Сверяет ваш текст с записью", "Есть готовый текст? На слайды пойдёт он. Программа покажет рядом, где поют другое, и о каждом месте спросит: оставить ваше, взять из записи или исправить. Сама в вашем тексте она ничего не меняет.", shot("compare", "Экран сверки: слева ваш текст, рядом услышанное, отличия подчёркнуты, у каждого места кнопки «Оставить мой» и «Взять из записи»"), ["/features/#compare", "Как устроена сверка"])}
${chapter("sand", "Готовит сразу несколько песен", "Выберите записи и тексты вместе. Пока одна песня слушается, другую уже можно проверять. Всё окажется в одной презентации, в вашем порядке, и в одном файле PowerPoint.", shot("songs", "Редактор: три песни одной презентации, слайд и оформление"), ["/features/#several", "Про несколько песен"])}
${chapter("night", "Показывает слова залу, а вам пульт", "На проекторе слайд во весь экран. У вас текущий и следующий слайд, все части песни и часы. Листайте стрелками, пробелом или кликером, как в PowerPoint.", shot("console", "Пульт: слайд, который видит зал, следующий слайд, список частей и часы"), ["/features/#show", "Всё о показе"])}
<section class="chapter milk calm">
  <div class="wide pair">
    <h2>Песни остаются у вас</h2>
    <div class="tell"><p>Записи, тексты и презентации лежат на вашем компьютере. После установки программа работает без интернета, не просит регистрации и никому не сообщает, что вы поёте. Платных версий и подписок нет.</p>
    <p><a class="more" href="/privacy/">Когда программе всё-таки нужен интернет</a></p></div>
  </div>
</section>
<section class="get">
  <div class="wide">
    <h2>Попробуйте на своей песне</h2>
    <p class="actions">${button(INSTALLER, "Скачать для Windows", "dark")}<a class="more" href="/download/">Как установить и что скажет Windows</a></p>
    <p data-release>Последняя проверенная версия, для Windows 11.</p>
    <p>Создатель проекта — <a href="${AUTHOR}">ElPsy77</a>. Исходный код открыт на <a href="${REPO}">GitHub</a>.</p>
  </div>
</section>`,
};
