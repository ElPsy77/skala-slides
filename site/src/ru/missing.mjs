import { button } from "../layout.mjs";

export default {
  path: "404.html",
  hidden: true,
  look: "missing",
  title: "Такой страницы нет",
  description: "Такой страницы на сайте Skala Slides нет.",
  body: `<section class="chapter night"><div class="wide narrow"><h1>Такой страницы нет</h1><p>Может быть, её адрес поменялся. Начните с главной или загляните в вопросы и ответы.</p><p class="actions">${button("/", "На главную", "primary")}${button("/faq/", "Вопросы и ответы")}</p></div></section>`,
};
