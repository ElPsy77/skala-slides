/** Всё, что на сайте двигается и спрашивает. Без скрипта страницы читаются целиком: он только добавляет удобства. */
const $ = (css, root = document) => root.querySelector(css);
const $$ = (css, root = document) => [...root.querySelectorAll(css)];
const calm = matchMedia("(prefers-reduced-motion: reduce)");

// --- первая страница: часть песни звучит, и её слова ложатся на слайд ------------------------------
const hero = $("[data-song]");
if (hero) {
  const parts = JSON.parse($("[data-parts]", hero).textContent);
  const [slide, range, play, sun] = [$(".slide", hero), $(".range", hero), $("[data-play]", hero), $(".sun", hero)];
  const QUICK = 2.3; // настоящая часть длится 22 секунды, здесь она пройдёт быстрее
  const SONG = 132.7;
  let now = 0; // какая часть на слайде
  let run = 0; // номер показа, который сейчас идёт
  let turns = 0; // номера не повторяются: иначе хвост остановленного показа принял бы новый за себя
  const middle = (i) => (i + 1 < parts.length ? (parts[i].times.at(-1) + parts[i + 1].times[0]) / 2 : 0.985);
  const label = () => (play.textContent = now + 1 < parts.length ? `Дальше: ${parts[now + 1].name}` : "Спеть сначала");
  const at = (share) => range.style.setProperty("--at", `${(share * 100).toFixed(3)}%`);
  const write = (i) => {
    slide.replaceChildren(...parts[i].lines.map((line) => {
      const p = document.createElement("p");
      line.split(" ").forEach((w, n) => {
        const s = document.createElement("span");
        s.textContent = w;
        p.append(n ? " " : "", s);
      });
      return p;
    }));
    return $$("span", slide);
  };
  const settle = (i) => {
    now = i;
    at(middle(i));
    sun.style.setProperty("--rise", i / (parts.length - 1));
    label();
  };
  /** Слово вылетает из дорожки там, где оно звучит, и садится на своё место в строке. */
  const fly = (target, share) => {
    const [base, from, to] = [hero.getBoundingClientRect(), range.getBoundingClientRect(), target.getBoundingClientRect()];
    const word = Object.assign(document.createElement("span"), { className: "fly", textContent: target.textContent });
    hero.append(word);
    const size = parseFloat(getComputedStyle(target).fontSize) / 17;
    const start = `translate(${from.left + share * from.width - base.left}px, ${from.top - base.top + 6}px)`;
    const high = `translate(${from.left + share * from.width - base.left + 14}px, ${from.top - base.top - 58}px)`;
    const end = `translate(${to.left - base.left}px, ${to.top - base.top + to.height * 0.2}px) scale(${size})`;
    word.style.transformOrigin = "0 0";
    word.animate([{ transform: start, opacity: 0 }, { transform: high, opacity: 1, offset: 0.35, easing: "cubic-bezier(.5,0,.2,1)" }, { transform: end, opacity: 1 }], { duration: 950, easing: "ease-out" })
      .finished.then(() => { target.classList.add("in"); word.remove(); }, () => word.remove());
  };
  const sing = (i) => {
    $$(".fly", hero).forEach((x) => x.remove());
    const spots = write(i);
    if (calm.matches) return settle(i);
    const id = (run = ++turns);
    slide.classList.add("waiting");
    play.textContent = "Остановить";
    const begin = i ? middle(i - 1) : 0;
    const finish = middle(i);
    const started = performance.now();
    let next = 0;
    const tick = (t) => {
      if (id !== run) return;
      const share = begin + ((t - started) / 1000) * (QUICK / SONG);
      at(Math.min(share, finish));
      while (next < spots.length && parts[i].times[next] <= share) fly(spots[next], parts[i].times[next++]);
      if (share < finish) return void requestAnimationFrame(tick);
      setTimeout(() => {
        if (id !== run) return;
        run = 0;
        slide.classList.remove("waiting");
        settle(i);
      }, 1000);
    };
    requestAnimationFrame(tick);
  };
  play.hidden = false;
  play.addEventListener("click", () => {
    if (run) { // остановили: часть сразу на слайде целиком
      run = 0;
      $$(".fly", hero).forEach((x) => x.remove());
      slide.classList.remove("waiting");
      settle(slide.dataset.part ? Number(slide.dataset.part) : now);
      return;
    }
    const i = (now + 1) % parts.length;
    slide.dataset.part = i;
    sing(i);
  });
  label();
  // Один раз показываем сами, когда слайд на виду. Просили меньше движения: ничего не двигаем.
  if (!calm.matches && innerWidth > 1060) {
    slide.dataset.part = 0;
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting || document.hidden) return;
      seen.disconnect();
      setTimeout(() => !run && now === 0 && sing(0), 900);
    }, { threshold: 0.6 });
    seen.observe(slide);
  }
}

// --- какая версия последняя --------------------------------------------------------------------------
const spots = $$("[data-release], [data-facts], [data-fact=sum]");
if (spots.length) {
  const REPO = "ElPsy77/skala-slides";
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((r) => {
      const file = r.assets?.find((a) => a.name === "Skala-Setup-x64.exe");
      // Рядом с обычными лежат пробные и служебный выпуск. Их за последнюю версию не выдаём.
      if (r.prerelease || r.draft || !/^v\d+\.\d+\.\d+$/.test(r.tag_name) || !file) return;
      const version = r.tag_name.slice(1);
      const date = new Date(r.published_at).toLocaleDateString("ru", { day: "numeric", month: "long", year: "numeric" });
      const size = `${(file.size / 1e6).toLocaleString("ru", { maximumFractionDigits: 0 })}\u00a0МБ`;
      const put = (name, ...what) => $$(`[data-fact=${name}]`).forEach((e) => e.replaceChildren(...what));
      const link = (href, text) => Object.assign(document.createElement("a"), { href, textContent: text });
      $$("[data-release]").forEach((e) => (e.textContent = `Версия ${version} от ${date}, ${size}, для Windows 11.`));
      put("version", link(`https://github.com/${REPO}/releases/tag/${r.tag_name}`, version));
      put("date", date);
      put("size", size);
      put("source", link(`https://github.com/${REPO}/archive/refs/tags/${r.tag_name}.zip`, "архив этой версии"));
      if (/^sha256:[0-9a-f]{64}$/.test(file.digest ?? "")) put("sum", file.digest.slice(7));
    })
    .catch(() => {}); // нет ответа: на странице остаются ссылки на последний выпуск, они верны всегда
}

// --- вопросы: остаются те, где есть все слова из поиска -------------------------------------------------
const faq = $("[data-faq]");
if (faq) {
  const [box, input, found] = [$(".search", faq), $("#ask", faq), $("[data-found]", faq)];
  const plain = (s) => s.toLowerCase().replaceAll("ё", "е");
  const all = $$("details", faq).map((d) => ({ d, text: plain(d.textContent) }));
  box.hidden = false;
  input.addEventListener("input", () => {
    // «проектора» и «проектор» это одно слово: сравниваем начала
    const words = plain(input.value).split(/\s+/).filter(Boolean).map((w) => (w.length > 5 ? w.slice(0, -1) : w));
    let count = 0;
    for (const { d, text } of all) {
      const fits = words.every((w) => text.includes(w));
      d.hidden = !fits;
      if (fits) count++;
    }
    for (const t of $$(".topic", faq)) t.hidden = !$$("details", t).some((d) => !d.hidden);
    found.textContent = words.length ? (count ? `Подходит вопросов: ${count}` : "Такого вопроса здесь нет. Спросите на GitHub, ссылка внизу.") : "";
  });
}
/** Ссылка ведёт прямо к ответу: открываем его. */
const reveal = () => {
  const target = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (target instanceof HTMLDetailsElement) target.open = true;
};
addEventListener("hashchange", reveal);
reveal();

// --- видео: по названию части к её началу -----------------------------------------------------------------
const film = $(".film");
if (film) {
  for (const b of $$("[data-at]")) b.addEventListener("click", () => {
    film.currentTime = Number(b.dataset.at);
    film.scrollIntoView({ block: "center" });
    film.play().catch(() => {});
  });
}

// --- оглавление сбоку: где мы сейчас ------------------------------------------------------------------------
const items = $$(".item");
if (items.length) {
  const links = new Map($$(".index a").map((a) => [a.hash.slice(1), a]));
  const seen = new Set();
  const watch = new IntersectionObserver((changes) => {
    for (const c of changes) seen[c.isIntersecting ? "add" : "delete"](c.target.id);
    const first = items.find((i) => seen.has(i.id));
    for (const [id, a] of links) a.toggleAttribute("aria-current", id === first?.id);
  }, { rootMargin: "-18% 0px -55%" });
  items.forEach((i) => watch.observe(i));
}

// --- меню на узком экране ------------------------------------------------------------------------------------
const menu = $(".menu");
const open = (yes) => menu.setAttribute("aria-expanded", yes);
menu.hidden = false;
menu.addEventListener("click", () => open(menu.getAttribute("aria-expanded") !== "true"));
document.addEventListener("click", (e) => e.target.closest(".top") || open(false));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || menu.getAttribute("aria-expanded") !== "true") return;
  open(false);
  menu.focus();
});
