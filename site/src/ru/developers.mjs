import song from "../song.json" with { type: "json" };
import { banner, button, github, REPO } from "../layout.mjs";
import { hills } from "../ridge.mjs";

const doc = (path) => `${REPO}/blob/main/${path}`;

export default {
  path: "developers/",
  title: "Разработчикам",
  description: "Как устроена Skala Slides: React и TypeScript, Python и FastAPI, Rust и Tauri, GigaAM Multilingual v2. Архитектура, план развития, как запустить и как помочь.",
  body: `
${banner("Разработчикам", "Код открыт по лицензии MIT. Можно читать, менять и присылать правки.", hills(song.peaks, 120))}
<section class="chapter milk"><div class="wide reading">
  <section class="block"><div></div><div>
  <p class="project">${github("Репозиторий Skala Slides на GitHub")}<a href="${REPO}">github.com/ElPsy77/skala-slides</a> <span>Создатель проекта — <a href="https://github.com/ElPsy77">ElPsy77</a></span></p>
  </div></section>
  <section class="block"><h2>Как это устроено</h2><div>
  <p>Программа это небольшой сервер на компьютере человека и страница, которая с ним говорит. Окно Windows показывает ту же страницу, что и браузер. Один и тот же расчёт рисует слайд на экране, на проекторе и в файле PowerPoint.</p>
  <table>
    <tbody>
      <tr><th scope="row">Интерфейс</th><td>React 19, TypeScript, Vite</td></tr>
      <tr><th scope="row">Сервер</th><td>Python, FastAPI, хранение в файлах JSON</td></tr>
      <tr><th scope="row">Окно и обновление</th><td>Rust, Tauri 2, установщик NSIS</td></tr>
      <tr><th scope="row">Распознавание</th><td>GigaAM Multilingual v2 через ONNX Runtime, на процессоре или NVIDIA</td></tr>
      <tr><th scope="row">Отделение голоса</th><td>UVR MDX-Net</td></tr>
      <tr><th scope="row">PowerPoint</th><td>python-pptx и lxml</td></tr>
    </tbody>
  </table>
  <p class="actions">${button(doc("docs/architecture.md"), "Архитектура на схемах", "dark")}${button(doc("docs/ROADMAP.md"), "План развития")}</p>
  </div></section>
  <section class="block"><h2>Запустить и проверить у себя</h2><div>
  <pre tabindex="0" role="region" aria-label="Команды"><code>git clone ${REPO}.git
cd skala-slides
pip install --only-binary=:all: -r server/requirements.txt -r server/requirements-cpu.txt -r server/requirements-dev.txt
(cd server && python -X utf8 -m pytest)
(cd web && npm ci && npm test && npm run build)</code></pre>
  <p>Все команды, правила и список того, что нельзя случайно сломать, лежат в <a href="${doc("AGENTS.md")}">AGENTS.md</a>.</p>
  </div></section>
  <section class="block"><h2>Как помочь</h2><div>
  <ul>
    <li><a href="${doc("CONTRIBUTING.md")}">Как предложить правку</a></li>
    <li><a href="${REPO}/issues">Ошибки и предложения</a></li>
    <li><a href="${doc("docs/ROADMAP.md#4-windows-10")}">Проверить программу на Windows 10</a>: этого пока никто не сделал</li>
    <li><a href="${doc("docs/audits/storage-audit.md")}">Как проверяли хранение презентаций</a></li>
    <li><a href="${doc("SECURITY.md")}">Сообщить об уязвимости</a></li>
  </ul>
  </div></section>
</div></section>`,
};
