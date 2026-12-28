import { type Draft, produce } from "immer";
import { ArrowLeft, AudioLines, Check, ChevronDown, Combine, FileText, MoreHorizontal, Play, Plus, Repeat2, RotateCcw, Trash2, Unlink2 } from "lucide-react";
import { type KeyboardEvent, memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { compareOnce } from "../core/check";
import { History } from "../core/history";
import { KIND_NAMES } from "../core/labels";
import { addAfter, breaks, count, detachPart, type Doubt, doubts, joinWithPrevious, removePart, repeatAfter, replaceAll, retype, type Review, type ReviewPart, splitPart, type TimedPart, timeline } from "../core/review";
import { capitalizeHoly, hasKazakh } from "../core/text";
import type { PartKind } from "../core/types";
import { api } from "../state/api";
import { type Player, useHeard, usePlayer } from "../state/player";
import { Button, IconButton, Menu, type MenuItem, Segmented } from "./bits";
import { CheckNotes, CheckPane } from "./Check";
import { PlayerBar } from "./Player";
import { clock, places, plural } from "./words";

type Edit = (change: (r: Draft<Review>) => void, key?: string) => void;
interface Spot {
  part: string;
  from: number;
  to: number;
}

function useUndoable(start: Review, onChange: (r: Review) => void) {
  const [review, setReview] = useState(start);
  const now = useRef(review);
  const past = useRef(new History<Review>());
  const put = useCallback((r: Review) => {
    now.current = r;
    setReview(r);
    onChange(r);
  }, [onChange]);
  const edit: Edit = useCallback((change, key = "") => {
    const next = produce(now.current, (d) => void change(d));
    if (next === now.current) return;
    past.current.push(now.current, key);
    put(next);
  }, [put]);
  const step = useCallback((back: boolean) => {
    const r = back ? past.current.undo(now.current) : past.current.redo(now.current);
    if (r) put(r);
  }, [put]);
  return { review, edit, step };
}

/** Строка сейчас звучит. */
function useSinging(player: Player | null, line: { s?: number; e?: number }): boolean {
  return useHeard(player, (p) => p.playing && line.s !== undefined && p.time >= line.s - 0.15 && p.time < line.e! + 0.25, false);
}

function Line({ line, text, marks, player }: { line: TimedPart["lines"][number]; text: string; marks: { from: number; to: number }[]; player: Player | null }) {
  const singing = useSinging(player, line);
  const pieces: ReactNode[] = [];
  let at = 0;
  for (const m of marks) {
    pieces.push(text.slice(at, m.from), <mark key={m.from}>{text.slice(m.from, m.to)}</mark>);
    at = m.to;
  }
  pieces.push(text.slice(at));
  return (
    <div className={`line ${singing ? "singing" : ""}`}>
      {player && line.s !== undefined && <button type="button" className="at" aria-label={`Слушать с ${clock(line.s)}`} onClick={() => player.play(line.s! - 0.3)}>{clock(line.s)}</button>}
      <span aria-hidden="true">{pieces}{"\u200b"}</span>
    </div>
  );
}

const KINDS = Object.keys(KIND_NAMES) as PartKind[];

const PartEditor = memo(function PartEditor({ time, part, index, marks, spot, player, repeats, edit, onSpot }: { time: TimedPart; part: ReviewPart; index: number; marks: Doubt[]; spot: Spot | null; player: Player | null; repeats: number; edit: Edit; onSpot: (s: Spot | null) => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!spot || !area.current) return;
    area.current.focus({ preventScroll: true });
    area.current.setSelectionRange(spot.from, spot.to);
    const lines = part.text.slice(0, spot.from).split("\n").length - 1;
    area.current.parentElement!.querySelectorAll(".line")[lines]?.scrollIntoView({ block: "center" });
  }, [spot]);
  const lines = part.text.split("\n");
  const starts = lines.reduce<number[]>((out, l) => [...out, out[out.length - 1]! + l.length + 1], [0]);

  /** Делит часть перед строкой; курсор переходит в начало новой. */
  const split = (line: number) => {
    let next = "";
    edit((r) => {
      const known = new Set(r.parts.map((p) => p.id));
      splitPart(r, time.occ, line);
      next = r.parts.find((p) => !known.has(p.id))?.id ?? "";
    });
    if (next) onSpot({ part: next, from: 0, to: 0 });
  };
  const join = () => {
    let where: Spot | null = null;
    edit((r) => {
      const before = r.parts.find((p) => p.id === r.order[index - 1]?.part);
      const length = before ? before.text.trimEnd().length + 1 : 0;
      joinWithPrevious(r, time.occ);
      const id = r.order[index - 1]?.part;
      if (id) where = { part: id, from: length, to: length };
    });
    if (where) onSpot(where);
  };
  const change = (value: string, caret: number) => {
    let place: { part: string; at: number } | null = null;
    edit((r) => { place = retype(r, part.id, value, caret); }, breaks(value, caret).length ? "" : `part:${part.id}`);
    if (place) onSpot({ part: (place as { part: string }).part, from: (place as { at: number }).at, to: (place as { at: number }).at });
  };
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) split(t.value.slice(0, t.selectionStart).split("\n").length - 1);
    else if (e.key === "Backspace" && t.selectionStart === 0 && t.selectionEnd === 0 && index > 0) join();
    else return;
    e.preventDefault();
  };
  const setKind = (kind: PartKind) => edit((r) => { const p = r.parts.find((x) => x.id === part.id)!; p.kind = kind; delete p.label; });
  const actions: MenuItem[] = [
    { label: "Соединить с предыдущей", icon: <Combine size={16} />, disabled: index === 0, run: join },
    { label: "Повторить ниже", icon: <Repeat2 size={16} />, run: () => edit((r) => repeatAfter(r, time.occ)) },
    { label: "Новая часть ниже", icon: <Plus size={16} />, run: () => { let id = ""; edit((r) => { id = addAfter(r, time.occ); }); onSpot({ part: id, from: 0, to: 0 }); } },
    { label: repeats > 1 ? "Убрать это место" : "Удалить часть", icon: <Trash2 size={16} />, danger: true, apart: true, run: () => edit((r) => removePart(r, time.occ)) },
  ];
  return (
    <section className={`sheet ${part.kind}`} aria-label={time.name}>
      <header>
        <Menu label={`${time.name}: сменить вид части`} className="part-name" items={KINDS.map((k) => ({ label: KIND_NAMES[k], hint: k === part.kind ? "сейчас" : "", run: () => setKind(k) }))}>{time.name}<ChevronDown size={14} /></Menu>
        {repeats > 1 && <span className="muted small">звучит {plural(repeats, "раз", "раза", "раз")}</span>}
        <span className="grow" />
        {player && time.s !== undefined && <IconButton label={`Слушать: ${time.name}`} onClick={() => player.play(time.s! - 0.3, time.e! + 0.5)}><Play size={16} /></IconButton>}
        <Menu label={`Действия: ${time.name}`} items={actions}><MoreHorizontal size={16} /></Menu>
      </header>
      <div className={`lines ${player ? "timed" : ""}`}>
        {lines.map((l, i) => (
          <Line key={i} line={time.lines[i] ?? { tokens: [] }} text={l} player={player} marks={marks.filter((m) => m.line === i).map((m) => ({ from: m.from - starts[i]!, to: m.to - starts[i]! }))} />
        ))}
        <textarea ref={area} value={part.text} spellCheck={!hasKazakh(part.text)} placeholder="Текст части" aria-label={`Текст: ${time.name}`} onChange={(e) => change(e.target.value, e.target.selectionStart)} onKeyDown={keys} />
      </div>
    </section>
  );
});

function Repeat({ time, index, player, edit }: { time: TimedPart; index: number; player: Player | null; edit: Edit }) {
  const singing = useSinging(player, time);
  return (
    <section className={`sheet again ${time.kind} ${singing ? "singing" : ""}`} aria-label={`${time.name}, повтор`}>
      <header>
        <strong>{time.name}</strong>
        <span className="muted small">повтор{time.s !== undefined && ` в ${clock(time.s)}`}</span>
        <span className="grow" />
        {player && time.s !== undefined && <IconButton label={`Слушать повтор: ${time.name}`} onClick={() => player.play(time.s! - 0.3, time.e! + 0.5)}><Play size={16} /></IconButton>}
        <Menu
          label={`Действия: повтор, ${time.name}`}
          items={[
            { label: "Здесь другие слова", icon: <Unlink2 size={16} />, run: () => edit((r) => detachPart(r, time.occ)) },
            { label: "Убрать повтор", icon: <Trash2 size={16} />, danger: true, disabled: index < 0, run: () => edit((r) => removePart(r, time.occ)) },
          ]}
        >
          <MoreHorizontal size={16} />
        </Menu>
      </header>
    </section>
  );
}

interface ReviewProps {
  start: Review;
  /** Что сделает главная кнопка. */
  done: string;
  /** Отметка о сохранении, если правки сохраняются сами. */
  mark?: ReactNode;
  onChange: (r: Review) => void;
  onDone: (r: Review) => void;
  onBack: () => void;
  onAgain?: () => void;
  /** Приложить запись к песне, у которой есть только текст. */
  onRecord?: () => void;
  /** Приложить к записи готовый текст, а если он уже есть, выбрать другой. */
  onText?: () => void;
  /** Текст не от этой записи: взять слова из неё. */
  onWords?: () => void;
}

export function ReviewScreen({ start, done, mark, onChange, onDone, onBack, onAgain, onRecord, onText, onWords }: ReviewProps) {
  const { review, edit, step } = useUndoable(start, onChange);
  const compared = !!review.given && !!review.words?.length;
  const [mode, setMode] = useState<"check" | "text">(compared ? "check" : "text");
  const checking = compared && mode === "check";
  const [spot, setSpot] = useState<Spot | null>(null);
  const [find, setFind] = useState("");
  const [to, setTo] = useState("");
  const [peaks, setPeaks] = useState<number[]>([]);
  const player = usePlayer(review.audio?.id);
  useEffect(() => {
    if (review.audio) void api.peaks(review.audio.id).then(setPeaks, () => {});
  }, [review.audio?.id]);

  const time = useMemo(() => timeline(review), [review.parts, review.order, review.words]);
  // Текст дал человек: в его словах программа не сомневается, ей есть с чем их сравнить.
  const unsure = useMemo(() => (compared ? [] : doubts(review, time)), [review, time, compared]);
  const check = useMemo(() => (compared ? compareOnce(review) : null), [compared, review.parts, review.order, review.words, review.accepted]);
  const holy = useMemo(() => review.parts.reduce((n, p) => n + capitalizeHoly(p.text).changes, 0), [review.parts]);
  const found = useMemo(() => count(review, find), [review, find]);
  const ready = review.parts.some((p) => p.text.trim());

  useEffect(() => {
    const down = (e: globalThis.KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.code === "Space") player?.toggle();
      else if (ctrl && e.code === "KeyZ") step(!e.shiftKey);
      else if (ctrl && e.code === "KeyY") step(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [player, step]);

  const look = (d: Doubt) => {
    setSpot({ part: d.part, from: d.from, to: d.to });
    player?.play(d.s - 1, d.e + 0.8);
  };
  const accept = (d: Doubt) => {
    edit((r) => void r.accepted.push(d.key));
    const next = unsure[unsure.indexOf(d) + 1];
    if (next) look(next);
  };

  return (
    <div className="review">
      <header className="top">
        <IconButton label="Назад" onClick={onBack}><ArrowLeft size={18} /></IconButton>
        <input className="deck-title" value={review.title} placeholder="Название песни" aria-label="Название песни" onChange={(e) => edit((r) => void (r.title = e.target.value), "title")} />
        {compared && <Segmented<"check" | "text"> label="Что показать" value={mode} onChange={setMode} options={[{ value: "check", label: "Сверка с записью" }, { value: "text", label: "Текст по частям" }]} />}
        {mark}
        <span className="grow" />
        {onRecord && <Button className="again-button" onClick={onRecord} title="Приложить запись и сверить с ней текст"><AudioLines size={16} /><span>Сверить с записью</span></Button>}
        {onText && !compared && <Button className="again-button" onClick={onText} title="Вставить готовый текст и сверить его с записью"><FileText size={16} /><span>Сверить с готовым текстом</span></Button>}
        {onAgain && <Button className="again-button" onClick={onAgain} title="Распознать запись заново"><RotateCcw size={16} /><span>Распознать заново</span></Button>}
        <Button kind="primary" disabled={!ready} onClick={() => onDone(review)}>{done}</Button>
      </header>
      {player && review.audio && <PlayerBar player={player} peaks={peaks} duration={review.audio.duration} parts={check ? check.bands : time} />}
      <div className="desk">
        {checking && check && <CheckPane check={check} player={player} edit={edit} {...(onText && { onText })} {...(onWords && { onWords })} />}
        {!checking && <div className="sheets scroll">
          {time.map((t, i) => {
            const part = review.parts.find((p) => p.id === t.part)!;
            return t.first
              ? <PartEditor key={t.occ} time={t} part={part} index={i} marks={unsure.filter((d) => d.occ === t.occ)} spot={spot?.part === t.part ? spot : null} player={player} repeats={time.filter((x) => x.part === t.part).length} edit={edit} onSpot={setSpot} />
              : <Repeat key={t.occ} time={t} index={i} player={player} edit={edit} />;
          })}
          <Button kind="quiet" onClick={() => { let id = ""; edit((r) => { id = addAfter(r, null); }); setSpot({ part: id, from: 0, to: 0 }); }}><Plus size={16} />Добавить часть</Button>
          <p className="muted small tip">Два раза Enter делят часть на две. Backspace в самом начале части соединяет её с предыдущей.</p>
        </div>}
        <aside className="checks scroll">
          {checking && check && <CheckNotes check={check} edit={edit} />}
          {!checking && check && (
            <section>
              <h3>{check.stranger ? "Запись, похоже, от другой песни" : check.open ? `Расходится с записью: ${places(check.open)}` : "С записью сверено"}</h3>
              <Button onClick={() => setMode("check")}>Показать сверку</Button>
            </section>
          )}
          {review.words && !compared && (
            <section>
              <h3>{unsure.length ? `Стоит проверить: ${plural(unsure.length, "слово", "слова", "слов")}` : "Сомнительных слов нет"}</h3>
              <p className="muted small">{unsure.length ? "Эти слова расслышались хуже всего. Нажмите на слово, чтобы услышать его." : "Всё равно пробегите текст глазами: программа могла уверенно ошибиться."}</p>
              <ul className="doubts">
                {unsure.map((d) => (
                  <li key={d.key}>
                    <button type="button" className="grow" onClick={() => look(d)}><span className="at">{clock(d.s)}</span>{d.text}</button>
                    <IconButton label={`«${d.text}» верно`} onClick={() => accept(d)}><Check size={16} /></IconButton>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h3>Быстрые исправления</h3>
            <Button disabled={!holy} onClick={() => edit((r) => { for (const p of r.parts) p.text = capitalizeHoly(p.text).text; })}>
              {holy ? `Ты, Бог, Господь с большой буквы: ${holy}` : "Ты, Бог, Господь уже с большой буквы"}
            </Button>
            <div className="field"><label className="label" htmlFor="find">Заменить во всей песне</label><input id="find" className="input" value={find} placeholder="Что найти" onChange={(e) => setFind(e.target.value)} /></div>
            <input className="input" value={to} placeholder="На что заменить" aria-label="На что заменить" onChange={(e) => setTo(e.target.value)} />
            <Button disabled={!found} onClick={() => { edit((r) => replaceAll(r, find, to)); setFind(""); setTo(""); }}>{find.trim() ? `Заменить: ${found}` : "Заменить"}</Button>
          </section>
        </aside>
      </div>
    </div>
  );
}
