// Страница запуска только показывает то, что ей говорит окно, и передаёт нажатия обратно.
const { invoke } = window.__TAURI__.core;
const at = (id) => document.getElementById(id);
let shown = "";

function draw(s) {
  const now = JSON.stringify(s);
  if (now === shown) return;
  shown = now;
  at("title").hidden = !s.title;
  at("title").textContent = s.title;
  at("text").textContent = s.text;
  at("line").hidden = s.actions.length > 0;
  at("actions").replaceChildren(
    ...s.actions.map(([name, label], i) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.className = i ? "" : "primary";
      b.onclick = () => void invoke("splash_action", { name });
      return b;
    }),
  );
  at("actions").firstElementChild?.focus();
}

const ask = () => invoke("splash").then(draw).finally(() => setTimeout(ask, 250));
ask();
document.addEventListener("contextmenu", (e) => e.preventDefault());
