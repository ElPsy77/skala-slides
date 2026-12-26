import { Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import { api } from "./state/api";
import { desktop } from "./state/desktop";
import { usePath } from "./state/router";
import { Button, Toasts } from "./ui/bits";
import { DesktopHost } from "./ui/Desktop";
import { Editor } from "./ui/Editor";
import { Home } from "./ui/Home";
import { Operator } from "./ui/Operator";
import { ShowWindow } from "./ui/Show";

/** Сбой в одном экране не оставляет пустую страницу: правки уже лежат в браузере и на диске. */
class Safety extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="broken">
        <h1>Страница сломалась</h1>
        <p className="muted">Ваши правки сохранены. Обновите страницу, и можно продолжать.</p>
        <Button kind="primary" large onClick={() => location.reload()}>Обновить</Button>
      </main>
    );
  }
}

function Root() {
  const path = usePath();
  const [, page, id] = path.split("/");
  if (page === "p" && id) return <Editor key={id} id={id} />;
  if (page === "show" && id) return <ShowWindow id={id} />;
  if (page === "operator" && id) return <Operator id={id} />;
  return <Home />;
}

// Программа сама закрывается, если о ней забыли. Открытая вкладка напоминает о себе: служение бывает долгим.
setInterval(() => void api.status().catch(() => {}), 5 * 60_000);

createRoot(document.getElementById("root")!).render(
  <Safety>
    <Root />
    {desktop && !location.pathname.startsWith("/show/") && <DesktopHost />}
    <Toasts />
  </Safety>,
);
