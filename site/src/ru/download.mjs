import song from "../song.json" with { type: "json" };
import { banner, button, INSTALLER, REPO } from "../layout.mjs";
import { hills } from "../ridge.mjs";

export default {
  path: "download/",
  title: "Скачать",
  description: "Скачать Skala Slides для Windows: последняя проверенная версия, размер, дата, контрольная сумма и исходный код. Как установить и что ответить Windows.",
  body: `
${banner("Скачать «Скалу»", "Последняя проверенная версия для Windows 11, бесплатно.", hills(song.peaks, 120))}
<section class="get"><div class="wide">
  <p class="actions">${button(INSTALLER, "Скачать для Windows", "dark")}</p>
  <dl class="facts" data-facts>
    <div><dt>Версия</dt><dd data-fact="version"><a href="${REPO}/releases/latest">последняя проверенная</a></dd></div>
    <div><dt>Вышла</dt><dd data-fact="date"><a href="${REPO}/releases/latest">дата на GitHub</a></dd></div>
    <div><dt>Размер</dt><dd data-fact="size">около 70 МБ</dd></div>
    <div><dt>Система</dt><dd>Windows 11, 64 бита</dd></div>
    <div><dt>Исходный код</dt><dd data-fact="source"><a href="${REPO}/releases/latest">на GitHub</a></dd></div>
  </dl>
</div></section>
<section class="chapter milk"><div class="wide reading">
  <section class="block"><h2>Как установить</h2><div>
  <ol>
    <li>Откройте скачанный файл Skala-Setup-x64.exe.</li>
    <li>Windows может написать, что защитила ваш компьютер: так она встречает программы без платной подписи. Нажмите «Подробнее», потом «Выполнить в любом случае».</li>
    <li>Нажмите «Далее», потом «Установить». Права администратора не нужны.</li>
    <li>Откройте «Скалу» ярлыком и нажмите «Скачать» в её окне: она загрузит модель, которая слышит слова. Это около 870 МБ и нужно один раз.</li>
  </ol>
  <p><a class="more" href="/requirements/">Какой нужен компьютер</a></p>
  </div></section>
  <section class="block" id="check"><h2>Контрольная сумма</h2><div>
  <p>По ней видно, что файл скачался целым и его не подменили. Откройте PowerShell в папке с файлом и выполните:</p>
  <pre tabindex="0" role="region" aria-label="Команда"><code>Get-FileHash .\\Skala-Setup-x64.exe</code></pre>
  <p>Должно получиться то же, что здесь, большими или маленькими буквами:</p>
  <p class="sum" data-fact="sum">суммы лежат рядом с выпуском, в файле <a href="${REPO}/releases/latest/download/SHA256SUMS.txt">SHA256SUMS.txt</a></p>
  </div></section>
  <section class="block"><h2>Пробные версии</h2><div>
  <p>Пробные версии (Beta) выходят после каждой правки, в них бывают ошибки. Здесь их нет: включить их можно в самой программе, «Настройки», «Пробные (Beta)». Вернуться на проверенную всегда можно там же, в «Истории версий».</p>
  </div></section>
  <section class="block"><h2>macOS и Linux</h2><div>
  <p>Для них есть <a href="/requirements/#mac-linux">версия в браузере</a>.</p>
  </div></section>
</div></section>`,
};
