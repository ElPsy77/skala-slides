import song from "../song.json" with { type: "json" };
import { banner, REPO } from "../layout.mjs";
import { hills } from "../ridge.mjs";

export default {
  path: "requirements/",
  title: "Какой нужен компьютер",
  description: "Системные требования Skala Slides: Windows 11, 8 ГБ памяти и 2,5 ГБ на диске. Видеокарта NVIDIA ускоряет распознавание. Что с Windows 10, macOS и Linux.",
  body: `
${banner("Какой нужен компьютер", "Обычный. Хорошая видеокарта ускоряет распознавание, но не обязательна.", hills(song.peaks, 120))}
<section class="chapter milk"><div class="wide reading">
  <section class="block"><div></div><div>
  <table>
    <thead><tr><td></td><th scope="col">Нужно</th><th scope="col">Лучше</th></tr></thead>
    <tbody>
      <tr><th scope="row">Система</th><td>Windows 11, 64 бита</td><td>Windows 11</td></tr>
      <tr><th scope="row">Процессор</th><td>обычный Intel или AMD</td><td>6 ядер и больше</td></tr>
      <tr><th scope="row">Память</th><td>8 ГБ</td><td>16 ГБ</td></tr>
      <tr><th scope="row">Место на диске</th><td>2,5 ГБ</td><td>7 ГБ с видеокартой NVIDIA</td></tr>
      <tr><th scope="row">Видеокарта</th><td>любая</td><td>NVIDIA с 4 ГБ памяти</td></tr>
      <tr><th scope="row">Интернет</th><td colspan="2">один раз, чтобы скачать программу и модель</td></tr>
    </tbody>
  </table>
  <p>Права администратора и другие программы не нужны. На компьютерах, где меньше 8 ГБ памяти, и на процессорах ARM «Скалу» не запускали. Слайды из готового текста почти ничего не требуют: модель для них не нужна.</p>
  </div></section>
  <section class="block"><h2>Сколько слушает песню в 4 минуты</h2><div>
  <table>
    <thead><tr><td></td><th scope="col">Время</th><th scope="col">Память</th></tr></thead>
    <tbody>
      <tr><th scope="row">процессор</th><td>55 секунд</td><td>1,2 ГБ</td></tr>
      <tr><th scope="row">процессор, сначала отделив голос</th><td>3 минуты</td><td>до 5 ГБ</td></tr>
      <tr><th scope="row">видеокарта NVIDIA</th><td>18 секунд</td><td>1,9 ГБ и 3 ГБ видеопамяти</td></tr>
    </tbody>
  </table>
  <p>Измерено на процессоре Ryzen 5 5600X и видеокарте RTX 5060, язык программа определяла сама. На другом компьютере будет иначе.</p>
  </div></section>
  <section class="block" id="nvidia"><h2>Видеокарта NVIDIA</h2><div>
  <p>Если карта подходит, в «Настройках» появится кнопка «Ускорить на видеокарте»: программа скачает библиотеки NVIDIA. Не хватит видеопамяти, песня распознаётся на процессоре.</p>
  </div></section>
  <section class="block" id="windows-10"><h2>Windows 10</h2><div>
  <p>На Windows 10 программу никто не проверял. Установщик предупредит об этом и спросит, продолжать ли. Может заработать, но обещать мы не станем. Попробуете, <a href="${REPO}/issues/new/choose">напишите, что вышло</a>. <a href="${REPO}/blob/main/docs/ROADMAP.md#4-windows-10">Что уже известно</a></p>
  </div></section>
  <section class="block" id="mac-linux"><h2>macOS и Linux</h2><div>
  <p>Отдельной программы для них нет. Работает версия в браузере: её ставят командой в терминале. Установка и распознавание проверены на Ubuntu 26.04 и macOS 26 на серверах GitHub, а на домашних компьютерах, с проектором и вторым экраном не проверялись. Mac нужен с процессором Apple: для Mac с Intel нет готового движка. <a href="${REPO}#macos-и-linux">Как поставить</a></p>
  </div></section>
</div></section>`,
};
