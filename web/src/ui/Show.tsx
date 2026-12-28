import { ChevronLeft, ChevronRight, Maximize, Square, X } from "lucide-react";
import { type CSSProperties, type PointerEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ShowSlide } from "../core/project";
import { buildScene, type View } from "../core/scene";
import { viewFor } from "../core/show";
import type { Project } from "../core/types";
import { desktop } from "../state/desktop";
import { measure, useFonts } from "../state/fonts";
import { type Session, useGuest, useHost, useShowKeys } from "../state/session";
import { Button, IconButton } from "./bits";
import "./show.css";
import { SlideView } from "./SlideView";

/** Все виды, которые встретятся на показе: общий, виды песен и отдельных слайдов. */
const looksOf = (p: Project) => [p.style, ...p.songs.flatMap((s) => [...(s.style ? [s.style] : []), ...s.parts.flatMap((q) => q.slides.flatMap((x) => x.style ?? []))])];
export const fontsOf = (p: Project) => looksOf(p).flatMap((s) => s.font ?? []);
export const imagesOf = (p: Project) => [...new Set(looksOf(p).flatMap((s) => s.background?.image ?? []))];

function useWindowView(): View {
  const [view, setView] = useState(() => viewFor(innerWidth, innerHeight));
  useEffect(() => {
    const change = () => setView(viewFor(innerWidth, innerHeight));
    change();
    window.addEventListener("resize", change);
    return () => window.removeEventListener("resize", change);
  }, []);
  return view;
}

/** То, что видит зал: только слайд, ничего больше. */
export function Output({ project, deck, show }: Pick<Session, "project" | "deck" | "show">) {
  const view = useWindowView();
  const fonts = useFonts(fontsOf(project));
  const slide = deck[Math.min(show.index, deck.length - 1)];
  const { kind, ms } = project.transition;
  const [turn, setTurn] = useState<{ key: string; now?: ShowSlide; before?: ShowSlide; n: number }>({ key: slide?.key ?? "", now: slide, n: 0 });
  if (slide && slide.key !== turn.key) setTurn({ key: slide.key, now: slide, before: turn.now, n: turn.n + 1 });
  const draw = (s: ShowSlide | undefined) => (s ? buildScene(s, project, view, measure) : null);
  const now = useMemo(() => draw(slide), [slide, project, view, fonts]);
  const before = useMemo(() => (kind === "none" ? null : draw(turn.before)), [turn.before, project, view, fonts, kind]);

  // Картинки фона загружаем заранее: первый показ слайда не должен моргнуть.
  const pictures = useRef<HTMLImageElement[]>([]);
  useEffect(() => {
    pictures.current = imagesOf(project).map((id) => {
      const i = new Image();
      i.src = `/api/assets/${id}`;
      void i.decode().catch(() => {});
      return i;
    });
  }, [project]);

  return (
    <div className="output" style={{ "--ms": `${ms}ms` } as CSSProperties}>
      {before && <div key={`b${turn.n}`} className={`layer before ${kind}`}><SlideView scene={before} /></div>}
      {now && <div key={kind === "none" ? "still" : turn.n} className={`layer ${turn.before ? kind : ""}`}><SlideView scene={now} label={slide?.type === "lyrics" ? slide.lines.join(" / ") : "Логотип"} /></div>}
      <div className={`curtain ${show.black ? "closed" : ""}`} />
    </div>
  );
}

/** Экран не гаснет, указатель мыши прячется. */
function useQuiet(): boolean {
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    let timer = 0;
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerType === "mouse" && !e.movementX && !e.movementY) return;
      setMoving(true);
      clearTimeout(timer);
      timer = window.setTimeout(() => setMoving(false), 2000);
    };
    window.addEventListener("pointermove", move);
    let lock: WakeLockSentinel | null = null;
    const awake = () => void (document.visibilityState === "visible" && navigator.wakeLock?.request("screen").then((l) => (lock = l), () => {}));
    awake();
    document.addEventListener("visibilitychange", awake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", move);
      document.removeEventListener("visibilitychange", awake);
      void lock?.release().catch(() => {});
    };
  }, []);
  return moving;
}

const watchFullscreen = (f: () => void) => {
  document.addEventListener("fullscreenchange", f);
  return () => document.removeEventListener("fullscreenchange", f);
};
const useFullscreen = () => useSyncExternalStore(watchFullscreen, () => !!document.fullscreenElement);

/** hand — окно ещё предстоит перенести на проектор: щелчки в нём слайды не листают.
 *  whole — окно и так занимает весь экран, разворачивать нечего. */
function Surface({ session, expand, hand, whole }: { session: Session; expand: () => void; hand?: boolean; whole?: boolean }) {
  const { send, show, deck } = session;
  useShowKeys(send);
  const moving = useQuiet();
  const wide = useFullscreen();
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    // Полный экран включается не сразу. Не включился за полсекунды — предлагаем кнопку.
    const on = setTimeout(() => setFresh(true), 500);
    const off = setTimeout(() => setFresh(false), 8000);
    return () => { clearTimeout(on); clearTimeout(off); };
  }, []);
  const offer = !wide && !whole && document.fullscreenEnabled && (hand || fresh || moving);
  const [touched, setTouched] = useState(false);
  const from = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!touched) return;
    const t = setTimeout(() => setTouched(false), 3500);
    return () => clearTimeout(t);
  }, [touched, show]);

  const up = (e: PointerEvent) => {
    const start = from.current;
    from.current = null;
    if (!start || (e.target as Element).closest(".pult, .expand") || (hand && !wide)) return;
    if (e.pointerType === "mouse") {
      if (e.button === 0) send({ type: "go", by: 1 });
      return;
    }
    const [dx, dy] = [e.clientX - start.x, e.clientY - start.y];
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) return send({ type: "go", by: dx < 0 ? 1 : -1 });
    if (Math.abs(dx) + Math.abs(dy) > 24) return;
    // Первое касание показывает кнопки: на телефоне нет клавиши Esc.
    if (touched) send({ type: "go", by: e.clientX < innerWidth / 3 ? -1 : 1 });
    setTouched(true);
  };
  return (
    <div
      className={`surface ${moving || offer ? "" : "still"}`}
      onPointerDown={(e) => { from.current = { x: e.clientX, y: e.clientY }; }}
      onPointerUp={up}
      onContextMenu={(e) => { e.preventDefault(); send({ type: "go", by: -1 }); }}
    >
      <Output {...session} />
      {offer && (
        <div className="expand">
          {hand && <p>Перенесите это окно на экран зала</p>}
          <Button kind="primary" large onClick={(e) => { e.currentTarget.blur(); expand(); }}><Maximize size={18} />Развернуть на весь экран</Button>
        </div>
      )}
      {touched && (
        <div className="pult">
          <IconButton label="Назад" onClick={() => send({ type: "go", by: -1 })}><ChevronLeft size={24} /></IconButton>
          <span>{show.index + 1} из {deck.length}</span>
          <IconButton label="Дальше" onClick={() => send({ type: "go", by: 1 })}><ChevronRight size={24} /></IconButton>
          <IconButton label="Чёрный экран" aria-pressed={show.black} onClick={() => send({ type: "black" })}><Square size={20} /></IconButton>
          <IconButton label="Закончить показ" onClick={() => send({ type: "end" })}><X size={24} /></IconButton>
        </div>
      )}
    </div>
  );
}

/** Показ в главном окне. Пульт, если открыт, управляет им через канал. */
export function ShowHost({ project, start, onEnd, expand }: { project: Project; start: number; onEnd: (index: number) => void; expand: () => void }) {
  const session = useHost(project, start, onEnd);
  const { send } = session;
  useEffect(() => {
    let was = !!document.fullscreenElement;
    const change = () => {
      if (was && !document.fullscreenElement) send({ type: "end" });
      was = !!document.fullscreenElement;
    };
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, [send]);
  return <Surface session={session} expand={expand} />;
}

/** Окно для проектора. В браузере его переносят на второй экран вручную, настольная версия ставит сама (#whole). */
export function ShowWindow({ id }: { id: string }) {
  const session = useGuest(id);
  const [whole] = useState(() => location.hash === "#whole");
  useEffect(() => void (document.title = "Экран для зала"), []);
  useEffect(() => {
    if (session !== "over") return;
    if (desktop) void desktop.closeHall();
    else window.close();
  }, [session]);
  if (!session || session === "over") return <div className="surface"><p className="over">{session ? "Показ закончен. Это окно можно закрыть." : "Жду презентацию из главного окна…"}</p></div>;
  return <Surface session={session} hand={!whole} whole={whole} expand={() => void document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {})} />;
}
