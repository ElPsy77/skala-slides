/** Русский сайт: общие слова и список страниц. Другой язык повторяет этот файл в своей папке. */
import about from "./about.mjs";
import developers from "./developers.mjs";
import download from "./download.mjs";
import faq from "./faq.mjs";
import features from "./features.mjs";
import home from "./home.mjs";
import how from "./how.mjs";
import missing from "./missing.mjs";
import privacy from "./privacy.mjs";
import requirements from "./requirements.mjs";
import video from "./video.mjs";

export const words = {
  frame: {
    brand: "Skala Slides", locale: "ru_RU", own: "Русский", language: "Язык сайта",
    skip: "Сразу к тексту", home: "Скала, на главную", menu: "Меню", sections: "Разделы", footer: "Все страницы",
    github: "Страница проекта на GitHub", repo: "Skala Slides на GitHub", download: "Скачать", author: "Создатель проекта:",
    cardAlt: "Скала: от записи песни до готовых слайдов для проектора",
    quiet: "Программа и сайт бесплатные, исходный код открыт по лицензии MIT. Сайт ничего о вас не собирает: ни счётчиков, ни файлов cookie.",
    nav: [["/features/", "Возможности"], ["/how/", "Как это работает"], ["/video/", "Видео"], ["/faq/", "Вопросы"], ["/developers/", "Разработчикам"]],
    foot: [["/features/", "Возможности"], ["/how/", "Как это работает"], ["/video/", "Видеоинструкция"], ["/download/", "Скачать"], ["/requirements/", "Какой нужен компьютер"], ["/privacy/", "Приватность"], ["/faq/", "Вопросы и ответы"], ["/developers/", "Разработчикам"], ["/about/", "О проекте"]],
  },
};
export const list = [home, features, how, video, download, requirements, privacy, faq, developers, about, missing];
