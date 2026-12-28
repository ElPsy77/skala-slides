import { useEffect, useState } from "react";
import { api } from "../state/api";
import { desktop, type News } from "../state/desktop";
import { leave, useDoing } from "../state/leaving";
import { toast } from "../state/toasts";
import { Button, Dialog } from "./bits";

const QUESTIONS = {
  show: ["Идёт показ", "Если закрыть программу, слайды пропадут с экрана зала.", "Закончить показ и закрыть"],
  song: ["Программа слушает песню", "Если закрыть её сейчас, недослушанное придётся распознать заново.", "Всё равно закрыть"],
} as const;

/** Очередь идёт и тогда, когда экран с песнями закрыт. Не ответил сервер за секунду: закрыть программу это не мешает. */
const listening = () => Promise.race([api.status().then((s) => s.busy, () => false), new Promise<boolean>((ok) => setTimeout(ok, 1000, false))]);

/** Поведение окна: закрытие, масштаб, правая кнопка мыши. В браузере этого компонента нет. */
export function DesktopHost() {
  const [ask, setAsk] = useState<keyof typeof QUESTIONS | null>(null);
  useEffect(() => {
    window.skalaClose = async () => {
      void desktop!.closing(); // «слышу»: иначе окно решит, что страница зависла, и закроется само
      const { show, song } = useDoing.getState();
      if (show || song || await listening()) setAsk(show ? "show" : "song");
      else void leave();
    };
    const keys = (e: KeyboardEvent) => {
      const step = { "=": 1, "+": 1, "-": -1, "0": 0 }[e.key] as 1 | -1 | 0 | undefined;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || step === undefined) return;
      e.preventDefault();
      void desktop!.zoom(step).then((z) => toast(`Масштаб ${Math.round(z * 100)}\u00a0%`, { ms: 1500 }));
    };
    // Меню браузера («Назад», «Обновить») в программе ни к чему. В полях оно нужно: вырезать, вставить.
    const menu = (e: MouseEvent) => void ((e.target as Element).closest?.("input, textarea") || e.preventDefault());
    // Файл, брошенный мимо нужного места, не должен открыться вместо программы.
    const drop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("keydown", keys);
    document.addEventListener("contextmenu", menu);
    document.addEventListener("dragover", drop);
    document.addEventListener("drop", drop);
    document.documentElement.classList.add("in-window");
    return () => {
      delete window.skalaClose;
      window.removeEventListener("keydown", keys);
      document.removeEventListener("contextmenu", menu);
      document.removeEventListener("dragover", drop);
      document.removeEventListener("drop", drop);
    };
  }, []);
  if (!ask) return null;
  const [title, text, yes] = QUESTIONS[ask];
  return (
    <Dialog title={title} onClose={() => setAsk(null)} footer={<><Button onClick={() => void leave()}>{yes}</Button><Button kind="primary" onClick={() => setAsk(null)}>Не закрывать</Button></>}>
      <p className="muted">{text}</p>
    </Dialog>
  );
}

/** Что случилось с версией, пока окно было закрыто. */
export function newsText(n: News): string {
  if (n.outcome === "updated") return `Программа обновлена до версии ${n.to}`;
  if (n.outcome === "returned") return `Вы вернулись на версию ${n.to}`;
  return `Версия ${n.to} не заработала${n.why ? `: ${n.why}` : ""}. Осталась прежняя, ${n.from}. Презентации на месте.`;
}

/** Главная страница прочитала презентации: сообщаем окну, а потом человеку, если есть новости. */
export async function reportReady(projects: number): Promise<News | null> {
  if (!desktop) return null;
  await desktop.ready(projects);
  const { news } = await desktop.about();
  if (!news) return null;
  toast(newsText(news), { tone: news.outcome === "failed" ? "error" : "info", ms: news.outcome === "failed" ? 30_000 : 8000 });
  await desktop.newsSeen();
  return news;
}
