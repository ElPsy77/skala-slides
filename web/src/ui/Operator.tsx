import { AppWindow, ChevronLeft, ChevronRight, Square, X } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ShowSlide } from "../core/project";
import { buildScene, FULL_HD } from "../core/scene";
import { measure, useFonts } from "../state/fonts";
import type { Project } from "../core/types";
import { type Session, useGuest, useHost, useShowKeys } from "../state/session";
import { toast } from "../state/toasts";
import { Button } from "./bits";
import { openHall } from "./launch";
import { fontsOf } from "./Show";
import "./show.css";
import { SlideView } from "./SlideView";
import { clock } from "./words";

const title = (s: ShowSlide) => (s.type === "logo" ? "Логотип" : s.note);

function useClock(): [string, string] {
  const [start] = useState(Date.now);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return [new Date(now).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }), clock((now - start) / 1000)];
}

export function Pult({ session, children }: { session: Session; children?: ReactNode }) {
  const { project, deck, show, send } = session;
  const digits = useShowKeys(send);
  const fonts = useFonts(fontsOf(project));
  const [time, passed] = useClock();
  const now = deck[show.index];
  const next = deck[show.index + 1];
  const draw = (s: ShowSlide | undefined) => (s ? buildScene(s, project, FULL_HD, measure) : null);
  const [a, b] = useMemo(() => [draw(now), draw(next)], [now, next, project, fonts]);
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // В фигурных скобках: в новых браузерах прокрутка возвращает Promise, а React ждёт отсюда только функцию.
    void current.current?.scrollIntoView({ block: "center" });
  }, [show.index]);

  return (
    <main className="operator">
      <div className="screens">
        <h2><span className="live-dot" />В зале<span className="muted">{now && title(now)}</span></h2>
        <div className="fit">
          <div className="frame live">
            {a && <SlideView scene={a} label="Слайд на экране" />}
            {show.black && <div className="veil">Экран чёрный</div>}
          </div>
        </div>
        <h2 className="later">Дальше<span className="muted">{next ? title(next) : "это последний слайд"}</span></h2>
        <div className="fit later"><div className="frame">{b && <SlideView scene={b} label="Следующий слайд" />}</div></div>
      </div>
      <nav className="scroll" aria-label="Перейти к слайду">
        {deck.map((s, i) => {
          const before = deck[i - 1];
          const opens = s.type === "lyrics" && (before?.type !== "lyrics" || before.songId !== s.songId);
          return (
            <Fragment key={s.key}>
              {opens && <h3>{s.songTitle}</h3>}
              {/* Фокус остаётся у окна: иначе пробел после щелчка нажал бы эту же кнопку. */}
              <button ref={i === show.index ? current : null} type="button" aria-current={i === show.index} onClick={(e) => { e.currentTarget.blur(); send({ type: "to", index: i }); }}>
                <span className="no">{i + 1}</span>
                {s.type === "logo" ? <span className="muted">Логотип</span> : <span className="line">{s.lines.find((l) => l.trim()) ?? "Пустой слайд"}</span>}
                {s.type === "lyrics" && s.piece[0] === 1 && <span className="name">{s.name}</span>}
              </button>
            </Fragment>
          );
        })}
      </nav>
      <footer>
        <Button large onClick={(e) => { e.currentTarget.blur(); send({ type: "go", by: -1 }); }} disabled={show.index === 0} title="Стрелка влево"><ChevronLeft size={20} />Назад</Button>
        <Button large className="next" onClick={(e) => { e.currentTarget.blur(); send({ type: "go", by: 1 }); }} disabled={show.index >= deck.length - 1} title="Пробел или стрелка вправо">Дальше<ChevronRight size={20} /></Button>
        <Button large onClick={(e) => { e.currentTarget.blur(); send({ type: "black" }); }} aria-pressed={show.black} title="Клавиша B"><Square size={16} />{show.black ? "Вернуть слайд" : "Чёрный экран"}</Button>
        <span className="grow" />
        <span className="muted">{digits ? `Слайд ${digits}, нажмите Enter` : `${show.index + 1} из ${deck.length}`}</span>
        <span className="muted" title="Идёт показ">{passed}</span>
        <strong>{time}</strong>
        {children}
        <Button large onClick={() => send({ type: "end" })} title="Клавиша Esc"><X size={18} />Закончить</Button>
      </footer>
    </main>
  );
}

/** Пульт в главном окне, а слайды в отдельном: так показ работает и там, где браузер не знает про второй экран. */
export function DeskHost({ project, start, onEnd }: { project: Project; start: number; onEnd: (index: number) => void }) {
  const session = useHost(project, start, onEnd);
  useEffect(() => {
    window.skalaHallLost = () => toast("Проектор отключился, слайдов в зале не видно. Подключите его и нажмите «Окно для зала»: показ продолжится с этого же слайда.", { tone: "error", ms: 60_000 });
    return () => void delete window.skalaHallLost;
  }, []);
  return (
    <div className="cover">
      <Pult session={session}>
        <Button large onClick={(e) => { e.currentTarget.blur(); openHall(project.id); }}><AppWindow size={18} />Окно для зала</Button>
      </Pult>
    </div>
  );
}

export function Operator({ id }: { id: string }) {
  const session = useGuest(id);
  useEffect(() => void (document.title = "Пульт показа"), []);
  useEffect(() => {
    if (session === "over") window.close();
  }, [session]);
  if (!session || session === "over") return <main className="broken"><p className="muted">{session ? "Показ закончен. Это окно можно закрыть." : "Жду презентацию из главного окна…"}</p></main>;
  return <Pult session={session} />;
}
