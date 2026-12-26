import { ChevronLeft, ChevronRight, Laptop, Projector, Smartphone, TriangleAlert } from "lucide-react";
import { type CSSProperties, memo, useEffect, useMemo, useRef, useState } from "react";
import type { ShowSlide } from "../core/project";
import { readableFrom, review } from "../core/readability";
import { buildScene, FULL_HD, type View } from "../core/scene";
import type { Project } from "../core/types";
import { deckOf, useEditor } from "../state/editor";
import { measure, useFonts } from "../state/fonts";
import { IconButton, Segmented } from "./bits";
import { fontsOf } from "./Show";
import { SlideView } from "./SlideView";

export type Device = "projector" | "laptop" | "phone";
const VIEWS: Record<Device, View> = { projector: FULL_HD, laptop: { width: 1920, height: 1200 }, phone: { width: 1080, height: 2340 } };

const NEAR = 4;
const EYE = 0.6; // м от глаз до монитора
const PIXEL = 0.0254 / 96;

/** Ширина слайда на мониторе, при которой он виден так же, как экран зала с расстояния distance. */
export const seenWidth = (screen: number, distance: number) => ((screen / distance) * EYE) / PIXEL;

function remember<T>(key: string, start: T): [T, (v: T) => void] {
  const [value, set] = useState<T>(() => {
    try {
      return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? start;
    } catch {
      return start;
    }
  });
  return [value, (v) => { set(v); try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* место кончилось: настройка проживёт до закрытия вкладки */ } }];
}

interface ThumbProps {
  slide: ShowSlide;
  project: Project;
  fonts: number;
  number: number;
  selected: boolean;
}
const sameSlide = (a: ShowSlide, b: ShowSlide) =>
  a.key === b.key && (a.type !== "lyrics" || (b.type === "lyrics" && a.lines === b.lines && a.style === b.style && a.songTitle === b.songTitle && a.numberInSong === b.numberInSong && a.slidesInSong === b.slidesInSong));

const Thumb = memo(
  function Thumb({ slide, project, number, selected }: ThumbProps) {
    const ref = useRef<HTMLButtonElement>(null);
    useEffect(() => {
      if (selected) ref.current?.scrollIntoView({ block: "nearest", inline: "center" });
    }, [selected]);
    return (
      <button ref={ref} type="button" className="thumb" aria-current={selected} aria-label={`Слайд ${number}${slide.type === "lyrics" ? `, ${slide.note}` : ", логотип"}`} onClick={() => useEditor.getState().select(slide.key)}>
        <SlideView scene={buildScene(slide, project, FULL_HD, measure)} />
        <span>{number}</span>
      </button>
    );
  },
  (a, b) => a.selected === b.selected && a.number === b.number && a.fonts === b.fonts && a.project.style === b.project.style && a.project.maxChars === b.project.maxChars && sameSlide(a.slide, b.slide),
);

function Strip({ project, deck, selected, fonts }: { project: Project; deck: ShowSlide[]; selected: string; fonts: number }) {
  return (
    <div className="strip scroll" aria-label="Все слайды">
      {deck.map((s, i) => <Thumb key={s.key} slide={s} project={project} fonts={fonts} number={i + 1} selected={s.key === selected} />)}
    </div>
  );
}

export function Stage() {
  const project = useEditor((s) => s.project)!;
  const selected = useEditor((s) => s.selected);
  const { step, focus } = useEditor.getState();
  const [device, setDevice] = remember<Device>("skala:device", "projector");
  const [screen, setScreen] = remember("skala:screen", 3);
  const [distance, setDistance] = useState(NEAR);
  const fonts = useFonts(fontsOf(project));
  const deck = deckOf(project);
  const index = Math.max(0, deck.findIndex((s) => s.key === selected));
  const slide = deck[index];
  const scene = useMemo(() => (slide ? buildScene(slide, project, VIEWS[device], measure) : null), [slide, project, device, fonts]);
  const full = useMemo(() => (slide ? buildScene(slide, project, FULL_HD, measure) : null), [slide, project, fonts]);
  if (!slide || !scene || !full) return <section className="stage" aria-label="Просмотр" />;

  const style = slide.type === "lyrics" ? { ...project.style, ...slide.style } : project.style;
  const far = Math.floor(readableFrom(full.fit.size, style.font, screen));
  const away = device === "projector" && distance > NEAR;
  const remarks = review(slide, project, full);
  return (
    <section className="stage" aria-label="Просмотр">
      <div className="bar">
        <Segmented<Device>
          label="На чём смотреть" value={device} onChange={setDevice}
          options={[
            { value: "projector", title: "Проектор", label: <><Projector size={16} /><span>Проектор</span></> },
            { value: "laptop", title: "Ноутбук", label: <><Laptop size={16} /><span>Ноутбук</span></> },
            { value: "phone", title: "Телефон", label: <><Smartphone size={16} /><span>Телефон</span></> },
          ]}
        />
      </div>
      <div className={`hall ${device}`}>
        <div
          className="device" style={{ "--ratio": VIEWS[device].width / VIEWS[device].height, ...(away && { "--seen": `${Math.round(seenWidth(screen, distance))}px` }) } as CSSProperties}
          onDoubleClick={() => slide.type === "lyrics" && focus({ key: slide.repeat > 1 ? (deck.find((s) => s.type === "lyrics" && s.slideId === slide.slideId)?.key ?? slide.key) : slide.key, line: 0, column: 0 })}
        >
          <SlideView scene={scene} label={slide.type === "lyrics" ? slide.lines.join(" / ") : "Логотип"} />
        </div>
      </div>
      <div className="under">
        <IconButton label="Предыдущий слайд" disabled={index === 0} onClick={() => step(-1)}><ChevronLeft size={18} /></IconButton>
        <span className="count" aria-live="polite">{index + 1} из {deck.length}</span>
        <IconButton label="Следующий слайд" disabled={index === deck.length - 1} onClick={() => step(1)}><ChevronRight size={18} /></IconButton>
        <span className="which">{slide.type === "lyrics" ? <>{slide.note}<span className="muted"> {slide.songTitle}</span></> : "Логотип"}</span>
        <ul className="remarks">{remarks.map((r) => <li key={r.kind}><TriangleAlert size={15} />{r.text}</li>)}</ul>
      </div>
      {device === "projector" && slide.type === "lyrics" && (
        <div className="distance">
          <label htmlFor="distance">Посмотреть из зала</label>
          <input id="distance" type="range" min={NEAR} max={30} value={distance} onChange={(e) => setDistance(e.target.valueAsNumber)} aria-valuetext={away ? `${distance} метров` : "вплотную"} />
          <output>{away ? `${distance} м` : "вплотную"}</output>
          <span className={`muted ${away && distance > far ? "beyond" : ""}`}>Свободно читается до {far} м, если экран шириной</span>
          <input className="input" type="number" min={1} max={12} step={0.5} defaultValue={screen} aria-label="Ширина экрана, метров" onChange={(e) => { const v = e.target.valueAsNumber; if (v >= 1 && v <= 12) setScreen(v); }} />
          <span className="muted">м</span>
        </div>
      )}
      <Strip project={project} deck={deck} selected={slide.key} fonts={fonts} />
    </section>
  );
}
