import { type Collision, type CollisionDetection, DndContext, DragOverlay, MeasuringStrategy, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { ArrowDown, ArrowUp, AudioLines, ChevronDown, Combine, Copy, GripVertical, ListPlus, ListRestart, MoreHorizontal, Pencil, Plus, Repeat2, SplitSquareVertical, SquarePlus, Trash2, Unlink2 } from "lucide-react";
import { createContext, type KeyboardEvent, memo, type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { landing } from "../core/drop";
import { KIND_NAMES } from "../core/labels";
import * as ops from "../core/project";
import type { LyricSlide } from "../core/project";
import { stepOf } from "../core/set";
import { hasKazakh } from "../core/text";
import type { Occurrence, Part, PartKind, Song } from "../core/types";
import { deckOf, useEditor } from "../state/editor";
import { useSet } from "../state/set";
import { toast } from "../state/toasts";
import { Button, Dialog, IconButton, Menu, type MenuItem } from "./bits";
import { places, plural, songs } from "./words";

const store = useEditor.getState;
const edit = store().edit;

type Dragged =
  | { type: "slide"; song: string; part: string; slide: string; index: number; text: string }
  | { type: "part"; song: string; index: number; text: string }
  | { type: "song"; index: number; text: string };

/** Черта, куда ляжет перетаскиваемое. */
const DropMark = createContext<{ id: string; after: boolean } | null>(null);
function useMark(id: string): string {
  const mark = useContext(DropMark);
  return mark?.id === id ? (mark.after ? "drop-after" : "drop-before") : "";
}

/** Ближайший под указателем ряд того же рода и верхняя или нижняя его половина. */
const nearest: CollisionDetection = ({ active, droppableContainers, droppableRects, pointerCoordinates }) => {
  const a = active.data.current as Dragged | undefined;
  if (!pointerCoordinates || !a) return [];
  let best: (Collision & { away: number }) | null = null;
  for (const c of droppableContainers) {
    const d = c.data.current as Dragged | undefined;
    const r = droppableRects.get(c.id);
    if (!d || !r || !r.height || d.type !== a.type || (d.type !== "song" && a.type !== "song" && d.song !== a.song)) continue;
    const { y } = pointerCoordinates;
    const away = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (!best || away < best.away) best = { id: c.id, away, data: { droppableContainer: c, value: away, after: y > r.top + r.height / 2 } };
  }
  return best ? [best] : [];
};

function drop(a: Dragged, over: Dragged, after: boolean): void {
  if (a.type === "slide" && over.type === "slide") {
    const to = landing(a.part === over.part ? a.index : null, over.index, after);
    if (to !== null) edit((p) => ops.moveSlide(p, a, { part: over.part, index: to }));
  } else {
    const to = landing(a.index, over.index, after);
    if (to === null) return;
    if (a.type === "part") edit((p) => ops.movePart(p, a.song, a.index, to));
    if (a.type === "song") edit((p) => ops.moveSong(p, a.index, to));
  }
}

function Grip({ id, data, label, children, onClick }: { id: string; data: Dragged; label: string; children: ReactNode; onClick?: () => void }) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: `drag:${id}`, data });
  return (
    <button ref={setNodeRef} type="button" className="grip" data-dragging={isDragging || undefined} aria-label={label} title={label} onClick={onClick} {...listeners}>
      {children}
    </button>
  );
}

// --- слайд ---------------------------------------------------------------------------

interface RowProps {
  slide: LyricSlide;
  number: number;
  selected: boolean;
}

/** Соседний слайд, текст которого правят здесь же, а не в другом повторе. */
function neighbour(key: string, by: 1 | -1): LyricSlide | undefined {
  const { project } = store();
  const own = project ? deckOf(project).filter((s): s is LyricSlide => s.type === "lyrics" && s.repeat === 1) : [];
  return own[own.findIndex((s) => s.key === key) + by];
}

const splitAt = (s: LyricSlide, line: number, column: number) => {
  const id = edit((p) => ops.splitSlide(p, { song: s.songId, part: s.partId, slide: s.slideId }, line, column));
  if (id) store().focus({ key: `${s.occId}:${id}`, line: 0, column: 0 });
};

/** Соединяет слайд со следующим; курсор встаёт на место стыка. */
const join = (s: LyricSlide) => {
  const at = edit((p) => ops.mergeWithNext(p, { song: s.songId, part: s.partId, slide: s.slideId }));
  if (at) store().focus({ key: s.key, line: at.line, column: 0 });
};

function cursor(t: HTMLTextAreaElement) {
  const before = t.value.slice(0, t.selectionStart);
  return { line: before.split("\n").length - 1, column: before.length - before.lastIndexOf("\n") - 1 };
}

const SlideRow = memo(function SlideRow({ slide: s, number, selected }: RowProps) {
  const at = { song: s.songId, part: s.partId, slide: s.slideId };
  const area = useRef<HTMLTextAreaElement>(null);
  const row = useRef<HTMLLIElement>(null);
  const caret = useEditor((x) => (x.caret?.key === s.key ? x.caret : null));
  const data: Dragged = { type: "slide", ...at, index: s.piece[0] - 1, text: s.lines[0]?.trim() || "Пустой слайд" };
  const { setNodeRef } = useDroppable({ id: s.key, data });
  const text = s.lines.join("\n");

  useLayoutEffect(() => {
    if (!caret || !area.current) return;
    const start = s.lines.slice(0, caret.line).reduce((n, l) => n + l.length + 1, 0) + caret.column;
    area.current.focus();
    area.current.setSelectionRange(start, start);
    store().focus(null);
  }, [caret]);
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget;
    const { line, column } = cursor(t);
    const still = t.selectionStart === t.selectionEnd;
    const move = (by: 1 | -1) => {
      const next = neighbour(s.key, by);
      if (next) store().focus({ key: next.key, line: by > 0 ? 0 : next.lines.length - 1, column: Math.min(column, next.lines[by > 0 ? 0 : next.lines.length - 1]!.length) });
    };
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) splitAt(s, line, column);
    else if (e.key === "Backspace" && still && t.selectionStart === 0 && s.piece[0] > 1) {
      const above = neighbour(s.key, -1);
      if (above) join(above);
    } else if (e.key === "Delete" && still && t.selectionStart === t.value.length && s.piece[0] < s.piece[1]) join(s);
    else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) shift(s, e.key === "ArrowUp" ? -1 : 1, { line, column });
    else if (e.key === "ArrowUp" && still && !e.shiftKey && line === 0) move(-1);
    else if (e.key === "ArrowDown" && still && !e.shiftKey && line === s.lines.length - 1) move(1);
    else if (e.key === "Escape") t.blur();
    else return;
    e.preventDefault();
  };

  return (
    <li ref={(el) => { row.current = el; setNodeRef(el); }} className={`slide-row ${selected ? "selected" : ""} ${useMark(s.key)}`}>
      <Grip id={s.key} data={data} label={`Слайд ${number}. Перетащите, чтобы переставить`} onClick={() => store().select(s.key)}>
        <span className="no">{number}</span>
        <GripVertical size={14} />
      </Grip>
      <div className="grow">
        <div className="grow-text" data-text={`${text}\n`}>
          <textarea
            ref={area} rows={1} value={text} spellCheck={!hasKazakh(text)} placeholder="Текст слайда" aria-label={`Слайд ${number}, ${s.note}`}
            onFocus={() => store().select(s.key)}
            onChange={(e) => edit((p) => ops.setLines(p, at, e.target.value.split("\n")), `text:${s.slideId}`)}
            onKeyDown={keys}
          />
        </div>
        {selected && (
          <div className="tools" role="toolbar" aria-label="Действия со слайдом">
            {/* Кнопки не забирают курсор: слайд делится там, где он стоит. */}
            <IconButton label="Разделить слайд там, где курсор (Ctrl+Enter)" onMouseDown={(e) => e.preventDefault()} onClick={() => {
              const t = area.current!;
              const inside = document.activeElement === t && t.selectionStart > 0 && t.selectionStart < t.value.length;
              const { line, column } = cursor(t);
              if (inside) splitAt(s, line, column);
              else splitAt(s, Math.ceil(s.lines.length / 2), 0);
            }}><SplitSquareVertical size={16} /></IconButton>
            <IconButton label="Соединить со следующим слайдом" disabled={s.piece[0] === s.piece[1]} onMouseDown={(e) => e.preventDefault()} onClick={() => join(s)}><Combine size={16} /></IconButton>
            <IconButton label="Новый слайд ниже" onClick={() => { const id = edit((p) => ops.addSlideAfter(p, at)); store().focus({ key: `${s.occId}:${id}`, line: 0, column: 0 }); }}><SquarePlus size={16} /></IconButton>
            <IconButton label="Повторить слайд" onClick={() => { const id = edit((p) => ops.duplicateSlide(p, at)); store().select(`${s.occId}:${id}`); }}><Copy size={16} /></IconButton>
            <IconButton label="Удалить слайд" onClick={() => { edit((p) => ops.deleteSlide(p, at)); toast("Слайд удалён", { action: { label: "Вернуть", run: store().undo } }); }}><Trash2 size={16} /></IconButton>
          </div>
        )}
      </div>
    </li>
  );
});

/** Сдвигает слайд; с края части он переходит в соседнюю. */
function shift(s: LyricSlide, by: 1 | -1, caret?: { line: number; column: number }): void {
  const { project } = store();
  const song = project?.songs.find((x) => x.id === s.songId);
  if (!song) return;
  const to = s.piece[0] - 1 + by;
  let part = s.partId;
  let index = to;
  if (to < 0 || to >= s.piece[1]) {
    const own = [...new Set(song.order.map((o) => o.part))];
    const next = song.parts.find((p) => p.id === own[own.indexOf(part) + by]);
    if (!next) return;
    part = next.id;
    index = by > 0 ? 0 : next.slides.length;
  }
  edit((p) => ops.moveSlide(p, { song: s.songId, part: s.partId, slide: s.slideId }, { part, index }));
  const now = deckOf(store().project!).find((x): x is LyricSlide => x.type === "lyrics" && x.slideId === s.slideId && x.repeat === 1);
  if (now) store().focus({ key: now.key, ...(caret ?? { line: 0, column: 0 }) });
}

/** Повтор припева: текст правят в первом месте, здесь его только видно. */
const RepeatRow = memo(function RepeatRow({ slide: s, number, selected }: RowProps) {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <li ref={row} className={`slide-row repeat ${selected ? "selected" : ""}`}>
      <button type="button" onClick={() => store().select(s.key)} aria-pressed={selected}>
        <span className="no">{number}</span>
        <span className="line">{s.lines.filter((l) => l.trim()).join(" / ") || "Пустой слайд"}</span>
      </button>
    </li>
  );
});

// --- часть ---------------------------------------------------------------------------

const KINDS = Object.keys(KIND_NAMES) as PartKind[];

function PartBlock({ song, occ, index, part, slides, numbers, selected }: { song: Song; occ: Occurrence; index: number; part: Part; slides: LyricSlide[]; numbers: Map<string, number>; selected: string }) {
  const [naming, setNaming] = useState(false);
  const first = slides[0]!;
  const { repeat, repeats, name } = first;
  const data: Dragged = { type: "part", song: song.id, index, text: name };
  const { setNodeRef } = useDroppable({ id: occ.id, data });
  const go = (key: string) => store().focus({ key, line: 0, column: 0 });

  const add = (kind: PartKind) => {
    const made = edit((p) => ops.addPart(p, song.id, occ.id, kind));
    if (made) go(`${made.occ}:${made.slide}`);
  };
  const others = [...new Map(deckOf(store().project!).flatMap((s): [string, LyricSlide][] => (s.type === "lyrics" && s.songId === song.id ? [[s.partId, s]] : []))).values()];
  const adding: MenuItem[] = [
    { label: "Новый куплет", run: () => add("verse") },
    { label: "Новый припев", run: () => add("chorus") },
    { label: "Новый бридж", run: () => add("bridge") },
    { label: "Другая часть", run: () => add("other") },
    ...others.map((s, i): MenuItem => ({
      label: `Повторить: ${s.name}`, icon: <Repeat2 size={16} />, apart: i === 0,
      run: () => { const id = edit((p) => ops.repeatPart(p, song.id, s.occId, occ.id)); store().select(`${id}:${song.parts.find((x) => x.id === s.partId)!.slides[0]!.id}`); },
    })),
  ];
  const actions: MenuItem[] = [
    ...(repeats > 1 ? [{ label: "Сделать отдельной частью", icon: <Unlink2 size={16} />, run: () => { edit((p) => ops.detach(p, song.id, occ.id)); toast("Теперь эту часть можно править, не меняя повторы"); } }] : []),
    ...(part.manual ? [{ label: "Разложить по строкам заново", icon: <ListRestart size={16} />, run: () => edit((p) => { const x = p.songs.find((q) => q.id === song.id)?.parts.find((q) => q.id === part.id); if (x) ops.repage(x, p); }) }] : []),
    { label: "Выше", icon: <ArrowUp size={16} />, disabled: index === 0, run: () => edit((p) => ops.movePart(p, song.id, index, index - 1)) },
    { label: "Ниже", icon: <ArrowDown size={16} />, disabled: index === song.order.length - 1, run: () => edit((p) => ops.movePart(p, song.id, index, index + 1)) },
    { label: repeats > 1 ? "Убрать этот повтор" : "Удалить часть", icon: <Trash2 size={16} />, danger: true, apart: true, run: () => { edit((p) => ops.deletePart(p, song.id, occ.id)); toast(`${name}: удалено`, { action: { label: "Вернуть", run: store().undo } }); } },
  ];
  return (
    <section ref={setNodeRef} className={`part ${part.kind} ${repeat > 1 ? "again" : ""} ${useMark(occ.id)}`} aria-label={name}>
      <header>
        <Grip id={occ.id} data={data} label={`${name}: перетащите, чтобы переставить`}><GripVertical size={14} /></Grip>
        <Menu
          label={`${name}: сменить вид части`} className="part-name"
          items={[
            ...KINDS.map((k): MenuItem => ({ label: KIND_NAMES[k], hint: k === part.kind && !part.label ? "сейчас" : "", run: () => edit((p) => ops.setKind(p, song.id, part.id, k)) })),
            { label: "Своё название…", apart: true, hint: part.label ? "сейчас" : "", run: () => setNaming(true) },
          ]}
        >
          {name}<ChevronDown size={14} />
        </Menu>
        {repeats > 1 && <span className="muted small">{repeat === 1 ? `звучит ${plural(repeats, "раз", "раза", "раз")}` : "повтор"}</span>}
        <span className="grow" />
        <Menu label="Добавить после этой части" items={adding}><Plus size={16} /></Menu>
        <Menu label={`Действия: ${name}`} items={actions}><MoreHorizontal size={16} /></Menu>
      </header>
      <ul>
        {slides.map((s) => (repeat > 1
          ? <RepeatRow key={s.key} slide={s} number={numbers.get(s.key)!} selected={selected === s.key} />
          : <SlideRow key={s.key} slide={s} number={numbers.get(s.key)!} selected={selected === s.key} />
        ))}
      </ul>
      {naming && <Rename title="Название части" value={part.label ?? ""} placeholder={KIND_NAMES[part.kind]} onClose={() => setNaming(false)} onSave={(v) => edit((p) => ops.setKind(p, song.id, part.id, part.kind, v))} />}
    </section>
  );
}

function Rename({ title, value, placeholder, onSave, onClose }: { title: string; value: string; placeholder: string; onSave: (v: string) => void; onClose: () => void }) {
  const [text, setText] = useState(value);
  const done = () => { onSave(text); onClose(); };
  return (
    <Dialog title={title} onClose={onClose} footer={<><Button onClick={onClose}>Отмена</Button><Button kind="primary" onClick={done}>Назвать</Button></>}>
      <input className="input" autoFocus value={text} placeholder={placeholder} aria-label={title} maxLength={60} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); done(); } }} />
      <p className="muted small">Название видно вам в редакторе и в заметках к слайдам PPTX. Зал его не увидит.</p>
    </Dialog>
  );
}

// --- песня ---------------------------------------------------------------------------

interface SongActions {
  /** Проверить текст песни, а если есть запись, сверить с ней. */
  onReview: (song: string) => void;
  /** Приложить запись к песне, у которой её нет. */
  onRecord?: (song: string) => void;
  /** Новая песня после этой. */
  onAdd: (after?: string) => void;
}

/** «Сверить с записью» и сколько там осталось решить. */
function Listen({ song, onReview }: { song: Song; onReview: (song: string) => void }) {
  const open = song.check?.open;
  return (
    <button type="button" className={`listen ${open ? "note" : ""}`} onClick={() => onReview(song.id)}>
      <AudioLines size={15} />Сверить с записью{open ? `: ${places(open)}` : ""}
    </button>
  );
}

function SongBlock({ song, index, count, slides, numbers, selected, onReview, onRecord, onAdd }: SongActions & { song: Song; index: number; count: number; slides: LyricSlide[]; numbers: Map<string, number>; selected: string }) {
  const title = ops.songTitle(song);
  const data: Dragged = { type: "song", index, text: title };
  const { setNodeRef } = useDroppable({ id: song.id, data });
  const byOcc = useMemo(() => {
    const m = new Map<string, LyricSlide[]>();
    for (const s of slides) m.set(s.occId, [...(m.get(s.occId) ?? []), s]);
    return m;
  }, [slides]);
  return (
    <article ref={setNodeRef} className={`song ${useMark(song.id)}`} aria-label={title}>
      <header>
        <Grip id={song.id} data={data} label={`Песня «${title}»: перетащите, чтобы переставить`}><GripVertical size={16} /></Grip>
        <input value={song.title} placeholder={title} aria-label="Название песни" onChange={(e) => edit((p) => { const x = p.songs.find((q) => q.id === song.id); if (x) x.title = e.target.value; }, `title:${song.id}`)} />
        <Menu
          label={`Действия с песней «${title}»`}
          items={[
            { label: song.audio ? "Сверить с записью" : "Править текст целиком", icon: song.audio ? <AudioLines size={16} /> : <Pencil size={16} />, run: () => onReview(song.id) },
            ...(!song.audio && onRecord ? [{ label: "Приложить запись и сверить", icon: <AudioLines size={16} />, run: () => onRecord(song.id) }] : []),
            { label: "Новая песня после этой", icon: <ListPlus size={16} />, apart: true, run: () => onAdd(song.id) },
            { label: "Сделать копию", icon: <Copy size={16} />, run: () => { const id = edit((p) => ops.duplicateSong(p, song.id)); const own = deckOf(store().project!).find((s) => s.type === "lyrics" && s.songId === id); if (own) store().select(own.key); } },
            { label: "Выше", icon: <ArrowUp size={16} />, disabled: index === 0, run: () => edit((p) => ops.moveSong(p, index, index - 1)) },
            { label: "Ниже", icon: <ArrowDown size={16} />, disabled: index === count - 1, run: () => edit((p) => ops.moveSong(p, index, index + 1)) },
            { label: "Удалить песню", icon: <Trash2 size={16} />, danger: true, apart: true, run: () => { edit((p) => ops.deleteSong(p, song.id)); toast(`Песня «${title}» удалена`, { action: { label: "Вернуть", run: store().undo } }); } },
          ]}
        >
          <MoreHorizontal size={18} />
        </Menu>
      </header>
      {song.audio && <Listen song={song} onReview={onReview} />}
      <div className="parts">
        {song.order.map((occ, i) => {
          const part = song.parts.find((p) => p.id === occ.part);
          const own = byOcc.get(occ.id);
          return part && own && <PartBlock key={occ.id} song={song} occ={occ} index={i} part={part} slides={own} numbers={numbers} selected={selected} />;
        })}
      </div>
    </article>
  );
}

/** Песни, которые ещё готовятся: их экран закрыли, а работа идёт. */
function Waiting({ onOpen }: { onOpen: () => void }) {
  const items = useSet((s) => s.items);
  if (!items.length) return null;
  const busy = items.filter((x) => ["copy", "listen"].includes(stepOf(x))).length;
  const ready = items.filter((x) => stepOf(x) === "ready").length;
  return (
    <div className="waiting" role="status">
      <p className="grow">В наборе {songs(items.length)}<span className="muted small">{busy ? `Осталось прослушать: ${busy}` : ready ? "Можно проверить и создать слайды" : "Ждут распознавания"}</span></p>
      <Button onClick={onOpen}>Открыть набор</Button>
    </div>
  );
}

export function TextPanel({ onAdd, onReview, onRecord }: SongActions) {
  const project = useEditor((s) => s.project)!;
  const selected = useEditor((s) => s.selected);
  const [active, setActive] = useState<Dragged | null>(null);
  const [mark, setMark] = useState<{ id: string; after: boolean } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const deck = deckOf(project);
  const numbers = useMemo(() => new Map(deck.map((s, i) => [s.key, i + 1])), [deck]);
  const stop = () => {
    setActive(null);
    setMark(null);
  };
  return (
    <DndContext
      sensors={sensors} collisionDetection={nearest} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      accessibility={{ screenReaderInstructions: { draggable: "Перетащите мышью. С клавиатуры слайд двигают Alt и стрелки вверх или вниз, а части и песни — пункты меню «Выше» и «Ниже»." }, announcements: { onDragStart: () => undefined, onDragOver: () => undefined, onDragEnd: () => undefined, onDragCancel: () => undefined } }}
      onDragStart={(e) => setActive(e.active.data.current as Dragged)}
      onDragMove={(e) => {
        const c = e.collisions?.[0];
        const next = c ? { id: String(c.id), after: !!c.data?.after } : null;
        if (next?.id !== mark?.id || next?.after !== mark?.after) setMark(next);
      }}
      onDragCancel={stop}
      onDragEnd={(e) => {
        const over = e.over?.data.current as Dragged | undefined;
        if (over && mark) drop(e.active.data.current as Dragged, over, mark.after);
        stop();
      }}
    >
      <DropMark.Provider value={mark}>
        <div className={`text-panel scroll ${active ? `dragging-${active.type}` : ""}`}>
          {project.songs.map((song, i) => (
            <SongBlock key={song.id} song={song} index={i} count={project.songs.length} slides={deck.filter((s): s is LyricSlide => s.type === "lyrics" && s.songId === song.id)} numbers={numbers} selected={selected} onReview={onReview} onAdd={onAdd} {...(onRecord && { onRecord })} />
          ))}
          <Waiting onOpen={() => onAdd()} />
          <Button className="add-song" kind={project.songs.length ? "plain" : "primary"} onClick={() => onAdd()}><Plus size={16} />Добавить песню</Button>
        </div>
      </DropMark.Provider>
      <DragOverlay dropAnimation={null}>{active && <div className="drag-chip">{active.text}</div>}</DragOverlay>
    </DndContext>
  );
}
