import { AlignCenter, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, ImageUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { flatten, LIMITS, reflow, repage, ROCK, setSlideStyle, setSongStyle, songTitle, SUNSET } from "../core/project";
import { buildScene, FULL_HD } from "../core/scene";
import { hasKazakh } from "../core/text";
import type { Align, Background, BackgroundKind, Position, Project, SlideStyle, Style, TransitionKind } from "../core/types";
import { api, errorText, type FontInfo } from "../state/api";
import { deckOf, useEditor } from "../state/editor";
import { measure, useFonts } from "../state/fonts";
import { toast } from "../state/toasts";
import { Button, Segmented, Slider, Swatches, Switch } from "./bits";
import { SlideView } from "./SlideView";
import { plural } from "./words";

const edit = useEditor.getState().edit;
let known: FontInfo[] | null = null;

const TEXT_COLORS: [string, string][] = [["#F5F1E8", "Светлый"], ["#FFFFFF", "Белый"], ["#FFF6EC", "Молоко"], ["#F2C79B", "Песок"], ["#FFD84D", "Жёлтый"], ["#1A1412", "Тёмный"]];
const BACK_COLORS: [string, string][] = [["#090908", "Почти чёрный"], ["#000000", "Чёрный"], ["#1A1412", "Ночь"], ["#10233A", "Тёмно-синий"], ["#17301F", "Тёмно-зелёный"], ["#F7F1E6", "Светлый"]];

/** Средний цвет картинки: он виден, пока картинка грузится, и по нему судим о контрасте. */
async function averageColor(id: string): Promise<string> {
  const i = new Image();
  i.src = `/api/assets/${id}`;
  await i.decode();
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const x = c.getContext("2d")!;
  x.imageSmoothingQuality = "high";
  x.drawImage(i, 0, 0, 1, 1);
  return `#${[...x.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

function Preset({ project, style, name, active, onPick }: { project: Project; style: Style; name: string; active: boolean; onPick: () => void }) {
  const fonts = useFonts([style.font]);
  const scene = useMemo(() => {
    const lines = project.songs[0]?.parts[0]?.slides[0]?.lines ?? ["Текст песни", "будет выглядеть так"];
    const p: Project = { ...project, style: { ...style, caption: false }, logo: { start: false, between: false, end: false }, songs: [{ id: "s", title: "", parts: [{ id: "p", kind: "verse", slides: [{ id: "l", lines }] }], order: [{ id: "o", part: "p" }] }] };
    return buildScene(flatten(p)[0]!, p, FULL_HD, measure);
  }, [project.songs, project.maxChars, style, fonts]);
  return (
    <button type="button" className="preset" aria-pressed={active} onClick={onPick}>
      <SlideView scene={scene} />
      {name}
    </button>
  );
}

const alike = (a: SlideStyle, b: SlideStyle) => a.font === b.font && a.size === b.size && a.color === b.color && a.background.kind === b.background.kind && a.uppercase === b.uppercase;

export function DesignPanel() {
  const project = useEditor((s) => s.project)!;
  const selected = useEditor((s) => s.selected);
  const [wish, setWish] = useState<"all" | "song" | "slide">("all");
  const [fonts, setFonts] = useState<FontInfo[]>(known ?? []);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!known) api.fonts().then((f) => setFonts((known = f)), () => {});
  }, []);

  const slide = deckOf(project).find((s) => s.key === selected);
  const lyric = slide?.type === "lyrics" ? slide : null;
  const scope = lyric ? wish : "all";
  const at = lyric && { song: lyric.songId, part: lyric.partId, slide: lyric.slideId };
  const song = lyric && project.songs.find((s) => s.id === lyric.songId);
  const now: SlideStyle = scope === "slide" ? { ...project.style, ...lyric!.style } : scope === "song" ? { ...project.style, ...song!.style } : project.style;
  const change = (c: Partial<SlideStyle>, key = Object.keys(c).join()) =>
    edit((p) => {
      if (scope === "slide" && at) setSlideStyle(p, at, c);
      else if (scope === "song" && at) setSongStyle(p, at.song, c);
      else Object.assign(p.style, c);
    }, `style:${scope === "slide" ? at?.slide : scope === "song" ? at?.song : "all"}:${key}`);
  const background = (b: Partial<Background>) => change({ background: { ...now.background, ...b } }, `background:${Object.keys(b).join()}`);
  const preset = (s: Style) => {
    const { caption: _, ...own } = structuredClone(s);
    change(own, "");
  };

  const slidesOwn = useMemo(() => project.songs.flatMap((s) => s.parts.flatMap((p) => p.slides.filter((x) => x.style))).length, [project.songs]);
  const songsOwn = project.songs.filter((s) => s.style).length;
  const slideHasOwn = !!at && !!song?.parts.find((p) => p.id === at.part)?.slides.find((s) => s.id === at.slide)?.style;
  const manual = project.songs.flatMap((s) => s.parts).filter((p) => p.manual).length;
  const font = fonts.find((f) => f.family === now.font);
  const kazakh = useMemo(() => hasKazakh(JSON.stringify(project.songs.map((s) => s.parts))), [project.songs]);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const { id } = await api.addPicture(file);
      background({ kind: "image", image: id, color: await averageColor(id), dim: now.background.image ? now.background.dim : 0.4 });
    } catch (e) {
      toast(errorText(e), { tone: "error" });
    }
    setBusy(false);
  };

  return (
    <aside className="design scroll" aria-label="Оформление">
      <Segmented label="Что меняем" value={scope} onChange={setWish} options={[{ value: "all", label: "Всё", title: "Вся презентация" }, { value: "song", label: "Песня", title: "Только эта песня" }, { value: "slide", label: "Слайд", title: "Только этот слайд" }]} />
      {wish !== "all" && !lyric && <p className="muted small">У слайдов с логотипом общий вид. Выберите слайд с текстом.</p>}
      {scope === "song" && (
        <p className="muted small">
          {song!.style ? <>У песни свой вид. <button type="button" className="link" onClick={() => edit((p) => setSongStyle(p, song!.id, null))}>Вернуть общий</button></> : `Изменения коснутся только песни «${songTitle(song!)}».`}
        </p>
      )}
      {scope === "slide" && (
        <p className="muted small">
          {slideHasOwn ? <>У слайда свой вид. <button type="button" className="link" onClick={() => edit((p) => setSlideStyle(p, at!, null))}>Вернуть общий</button></> : "Изменения коснутся только выбранного слайда и его повторов."}
        </p>
      )}
      {scope === "all" && slidesOwn + songsOwn > 0 && (
        <p className="muted small">
          Свой вид у {[songsOwn ? plural(songsOwn, "песни", "песен", "песен") : "", slidesOwn ? plural(slidesOwn, "слайда", "слайдов", "слайдов") : ""].filter(Boolean).join(" и ")}, общий на них не действует.{" "}
          <button type="button" className="link" onClick={() => edit((p) => { for (const s of p.songs) { delete s.style; for (const q of s.parts) for (const x of q.slides) delete x.style; } })}>Сделать всё одинаковым</button>
        </p>
      )}

      <section>
        <h3>Готовый вид</h3>
        {/* TODO: рядом с готовыми свои шаблоны: docs/ROADMAP.md, раздел 2 */}
        <div className="presets">
          <Preset project={project} style={ROCK} name="Камень" active={alike(now, ROCK)} onPick={() => preset(ROCK)} />
          <Preset project={project} style={SUNSET} name="Закат над Скалой" active={alike(now, SUNSET)} onPick={() => preset(SUNSET)} />
        </div>
      </section>

      <section>
        <h3>Текст</h3>
        <div className="field">
          <select className="select" aria-label="Шрифт" value={now.font} onChange={(e) => change({ font: e.target.value })}>
            {!font && <option>{now.font}</option>}
            <optgroup label="Есть в программе">{fonts.filter((f) => f.bundled || f.family === "Arial").map((f) => <option key={f.family}>{f.family}</option>)}</optgroup>
            <optgroup label="Установлены на компьютере">{fonts.filter((f) => !f.bundled && f.family !== "Arial").map((f) => <option key={f.family}>{f.family}</option>)}</optgroup>
          </select>
          {kazakh && font && !font.kazakh && <p className="warn small">В этом шрифте нет казахских букв. Их заменит другой шрифт.</p>}
        </div>
        <Slider label="Размер" value={now.size} min={40} max={140} onChange={(size) => change({ size })} />
        <Slider label="Межстрочный интервал" value={now.lineHeight} min={LIMITS.lineHeight[0]} max={LIMITS.lineHeight[1]} step={0.02} onChange={(lineHeight) => change({ lineHeight })} />
        <Swatches label="Цвет" value={now.color} presets={TEXT_COLORS} onChange={(color) => change({ color })} />
        <Switch label="Жирный" checked={now.bold} onChange={(bold) => change({ bold })} />
        <Switch label="Заглавными буквами" checked={now.uppercase} onChange={(uppercase) => change({ uppercase })} />
        <Switch label="Тень под буквами" checked={now.shadow} onChange={(shadow) => change({ shadow })} />
      </section>

      <section>
        <h3>Место на слайде</h3>
        <div className="pair">
          <Segmented<Align> label="Выравнивание" value={now.align} onChange={(align) => change({ align })} options={[{ value: "left", title: "По левому краю", label: <AlignLeft size={18} /> }, { value: "center", title: "По центру", label: <AlignCenter size={18} /> }, { value: "right", title: "По правому краю", label: <AlignRight size={18} /> }]} />
          <Segmented<Position> label="Высота" value={now.position} onChange={(position) => change({ position })} options={[{ value: "top", title: "Вверху", label: <AlignVerticalJustifyStart size={18} /> }, { value: "middle", title: "Посередине", label: <AlignVerticalJustifyCenter size={18} /> }, { value: "bottom", title: "Внизу", label: <AlignVerticalJustifyEnd size={18} /> }]} />
        </div>
      </section>

      <section>
        <h3>Фон</h3>
        <Segmented<BackgroundKind>
          label="Фон" value={now.background.kind}
          onChange={(kind) => (kind === "image" && !now.background.image ? picker.current!.click() : background({ kind, ...(kind === "rock" && { color: ROCK.background.color }), ...(kind === "sunset" && { color: SUNSET.background.color }) }))}
          options={[{ value: "rock", label: "Камень" }, { value: "sunset", label: "Горы" }, { value: "color", label: "Цвет" }, { value: "image", label: "Фото" }]}
        />
        <input ref={picker} type="file" hidden accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
        {now.background.kind === "color" && <Swatches label="Цвет фона" value={now.background.color} presets={BACK_COLORS} onChange={(color) => background({ color })} />}
        {now.background.kind === "image" && (
          <>
            <Button onClick={() => picker.current!.click()} disabled={busy}><ImageUp size={16} />{busy ? "Загружаю…" : "Другая картинка"}</Button>
            <Slider label="Затемнение, %" value={Math.round(now.background.dim * 100)} min={0} max={90} step={5} onChange={(v) => background({ dim: v / 100 })} />
          </>
        )}
      </section>

      {scope === "all" && (
        <section>
          <h3>Слайды</h3>
          <Slider label="Строк на слайде" value={project.linesPerSlide} min={LIMITS.lines[0]} max={LIMITS.lines[1]} onChange={(n) => edit((p) => reflow(p, n), "reflow")} />
          <Slider label="Букв в строке, не больше" value={project.maxChars} min={LIMITS.chars[0]} max={LIMITS.chars[1]} onChange={(n) => edit((p) => reflow(p, p.linesPerSlide, n), "chars")} />
          {manual > 0 && (
            <p className="muted small">
              {plural(manual, "часть разделена", "части разделены", "частей разделены")} вручную и не меняется.{" "}
              <button type="button" className="link" onClick={() => edit((p) => { for (const s of p.songs) for (const q of s.parts) repage(q, p); })}>Разложить всё заново</button>
            </p>
          )}
          <Switch label="Подпись с названием и номером" checked={project.style.caption} onChange={(caption) => edit((p) => void (p.style.caption = caption))} />
          <Switch label="Логотип в начале" checked={project.logo.start} onChange={(v) => edit((p) => void (p.logo.start = v))} />
          <Switch label="Логотип между песнями" checked={project.logo.between} onChange={(v) => edit((p) => void (p.logo.between = v))} />
          <Switch label="Логотип в конце" checked={project.logo.end} onChange={(v) => edit((p) => void (p.logo.end = v))} />
        </section>
      )}
      {scope === "all" && (
        <section>
          <h3>Смена слайдов</h3>
          <Segmented<TransitionKind> label="Смена слайдов" value={project.transition.kind} onChange={(kind) => edit((p) => void (p.transition.kind = kind))} options={[{ value: "none", label: "Сразу" }, { value: "fade", label: "Плавно" }, { value: "black", label: "Через чёрный" }]} />
          {project.transition.kind !== "none" && <Slider label="Длительность, с" value={project.transition.ms / 1000} min={0.2} max={2} step={0.1} onChange={(s) => edit((p) => void (p.transition.ms = Math.round(s * 1000)), "ms")} />}
        </section>
      )}
    </aside>
  );
}
