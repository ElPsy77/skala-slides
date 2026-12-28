import song from "../song.json" with { type: "json" };
import { AUTHOR, banner, github, REPO } from "../layout.mjs";
import { hills } from "../ridge.mjs";

export default {
  path: "about/",
  title: "О проекте",
  description: "Skala Slides: бесплатная программа для слайдов с текстами песен. Создатель проекта — ElPsy77, лицензия MIT, чьи модели, шрифты и библиотеки внутри.",
  body: `
${banner("О проекте", "Когда люди поют вместе, слова удобно видеть на экране. «Скала» делает так, чтобы подготовить их мог любой.", hills(song.peaks, 120))}
<section class="chapter milk"><div class="wide reading">
  <section class="block"><div></div><div>
  <p class="project">${github("Репозиторий Skala Slides на GitHub")}<strong>Создатель проекта — <a href="${AUTHOR}">ElPsy77</a></strong></p>
  <p>Обычно кто-то вечером набирает текст песни с записи, делит его на слайды и подбирает размер букв. Программа берёт эту работу на себя. Она сделана для людей без технических знаний, чаще всего в церквях Казахстана. Подойдёт и для концерта, и для школьного праздника.</p>
  <p>Программа бесплатная, её <a href="${REPO}">исходный код</a> открыт по <a href="${REPO}/blob/main/LICENSE">лицензии MIT</a>: ею можно пользоваться и менять её, сохранив указание авторства.</p>
  </div></section>
  <section class="block"><h2>Чьё внутри</h2><div>
  <p>Проект стоит на чужих открытых работах, и они принадлежат своим авторам.</p>
  <ul>
    <li>Слова слышит модель GigaAM Multilingual v2 команды Giga (ai-sage), в формат ONNX её перевёл istupakov.</li>
    <li>Голос от музыки отделяет модель проекта Ultimate Vocal Remover.</li>
    <li>Шрифты Montserrat, Golos Text, Roboto Condensed, Oswald, Arimo и PT Serif открыты по SIL Open Font License.</li>
    <li>Логотип и оформление «Камень» принадлежат церкви «Скала».</li>
  </ul>
  <p><a class="more" href="${REPO}/blob/main/THIRD_PARTY_NOTICES.md">Полный список и условия</a></p>
  </div></section>
  <section class="block"><h2>Что ещё не проверено</h2><div>
  <p>Мы говорим об этом прямо. Программу не запускали на Windows 10, на процессорах ARM и на компьютерах, где меньше 8 ГБ памяти. Никто не проверил, что будет, если проектор отключится посреди показа, и как вход с телефона уживается с брандмауэром Windows. Попробуете, <a href="${REPO}/issues/new/choose">расскажите</a>.</p>
  </div></section>
</div></section>`,
};
