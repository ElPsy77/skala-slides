/** Список песен, которые готовят к презентации: у каждой видно запись, текст и что с ней осталось сделать. */
import { ArrowDown, ArrowUp, AudioLines, Check, FileText, MoreHorizontal, Pencil, Trash2, Unlink2, X } from "lucide-react";
import { useState } from "react";
import { parseLyrics, splitSongs } from "../core/lyrics";
import { songTitle } from "../core/project";
import { fromText, join, move, type SetItem, songFor, split, stepOf, textOf, titleOf, toCheck, twins } from "../core/set";
import type { Project } from "../core/types";
import { type Live, useSet } from "../state/set";
import { Button, Menu, type MenuItem } from "./bits";
import { clock, places, plural, songs } from "./words";

export const STAGES: Record<string, string> = { upload: "Копирую запись", download: "Скачиваю запись", decode: "Открываю запись", vocals: "Отделяю голос от музыки", listen: "Слушаю слова" };

/** Сколько строк текста увидит зал, если каждую часть считать один раз. */
const linesIn = (text: string) => parseLyrics(text).parts.reduce((n, p) => n + p.lines.length, 0);
/** Название или хотя бы первая строка. */
export const nameOf = (x: SetItem) => titleOf(x) || x.review?.title || (x.text ? parseLyrics(x.text).parts[0]?.lines[0] : "") || x.copying || "Песня без названия";

export const several = (x: SetItem) => (x.text && !x.whole && !x.audio && !x.review && !x.song ? splitSongs(x.text) : []);

function State({ x, live, rules }: { x: SetItem; live: Live | undefined; rules: Project }) {
  const step = stepOf(x);
  if (step === "copy" || step === "listen") {
    const percent = Math.round((live?.progress ?? 0) * 100);
    const what = live?.queued ? "Ждёт очереди" : (STAGES[live?.stage ?? ""] ?? (step === "copy" ? "Копирую запись" : "Готовлю запись"));
    return (
      <div className="state">
        <span>{what}{percent > 0 && !live?.queued && `, ${percent}%`}</span>
        {!live?.queued && <div className="progress" role="progressbar" aria-valuenow={percent} aria-label={`${nameOf(x)}: ${what}`}><i style={{ width: `${Math.max(2, percent)}%` }} /></div>}
      </div>
    );
  }
  if (step === "wait") return <div className="state muted">{x.problem ? "Не распознана" : "Ещё не прослушана"}</div>;
  if (step === "empty") return <div className="state muted">Нет ни текста, ни записи</div>;
  if (x.checked) return <div className="state done"><Check size={15} />Проверена</div>;
  const { open, stranger } = toCheck(x, rules);
  if (stranger) return <div className="state bad">Запись, похоже, от другой песни</div>;
  if (!x.words) return <div className="state muted">Готова к слайдам</div>;
  const given = !!(x.review ? x.review.given : x.text?.trim());
  if (!open) return <div className="state muted">{given ? "Текст совпадает с записью" : "Сомнительных слов нет"}</div>;
  return <div className="state note">{given ? `Расходится с записью: ${places(open)}` : `Стоит проверить: ${plural(open, "слово", "слова", "слов")}`}</div>;
}

interface RowProps {
  x: SetItem;
  index: number;
  count: number;
  rules: Project;
  canSeparate: boolean;
  onCheck: (id: string) => void;
  onText: (id: string) => void;
  onRecord: (id: string) => void;
  onSeparate: (id: string) => void;
}

function SetRow({ x, index, count, rules, canSeparate, onCheck, onText, onRecord, onSeparate }: RowProps) {
  const live = useSet((s) => s.live[x.id]);
  const { change, stop, remove } = useSet.getState();
  const step = stepOf(x);
  const busy = step === "copy" || step === "listen";
  const parts = several(x);
  const own = songFor(x, rules); // песня уже в презентации, к ней прикладывают запись: название и текст правят там
  const name = own ? songTitle(own) : nameOf(x);
  /** Пока человек печатает, в поле ровно то, что он набрал, даже если там пусто. */
  const [typed, setTyped] = useState<string | null>(null);
  const rename = (title: string) => {
    setTyped(title);
    change((d) => {
      const i = d.find((y) => y.id === x.id)!;
      i.title = title;
      if (i.review) i.review.title = titleOf(i);
    });
  };
  const actions: MenuItem[] = [
    { label: "Выше", icon: <ArrowUp size={16} />, disabled: index === 0, run: () => change((d) => move(d, index, index - 1)) },
    { label: "Ниже", icon: <ArrowDown size={16} />, disabled: index === count - 1, run: () => change((d) => move(d, index, index + 1)) },
    ...(x.text !== undefined && !own ? [{ label: "Изменить текст", icon: <Pencil size={16} />, apart: true, disabled: busy, run: () => onText(x.id) }] : []),
    ...(x.text !== undefined && x.audio && !own ? [{ label: "Отделить текст", icon: <Unlink2 size={16} />, disabled: busy, run: () => change((d) => split(d, x.id)) }] : []),
    { label: "Убрать из набора", icon: <Trash2 size={16} />, danger: true, apart: true, run: () => remove(x.id) },
  ];
  return (
    <li className={`set-row ${busy ? "busy" : ""}`} aria-label={`Песня ${index + 1}: ${name}`}>
      <span className="no">{index + 1}</span>
      <div className="about">
        <input className="deck-title" value={own ? name : typed ?? (x.title || titleOf(x))} readOnly={!!own} placeholder={name} aria-label={`Название песни ${index + 1}`} onChange={(e) => rename(e.target.value)} onBlur={() => setTyped(null)} />
        <div className="sources">
          {x.audio || x.copying
            ? <span className="source"><AudioLines size={15} />{x.audio && !x.copying ? `${x.audio.name}, ${clock(x.audio.duration)}` : x.copying}</span>
            : <Button kind="quiet" onClick={() => onRecord(x.id)}><AudioLines size={15} />Добавить запись</Button>}
          {own
            ? <span className="source"><FileText size={15} />Текст из презентации</span>
            : x.text !== undefined
              ? <span className="source"><FileText size={15} />Готовый текст, {plural(linesIn(textOf(x)), "строка", "строки", "строк")}</span>
              : <Button kind="quiet" disabled={busy} onClick={() => onText(x.id)}><FileText size={15} />Добавить текст</Button>}
        </div>
        {x.problem && (
          <p className="trouble" role="alert">
            <span>{x.problem}</span>
            {/голос/i.test(x.problem) && canSeparate && !x.separate && <Button onClick={() => onSeparate(x.id)}>Отделить голос и попробовать снова</Button>}
          </p>
        )}
        {parts.length > 1 && (
          <p className="trouble">
            <span>Похоже, здесь {songs(parts.length)}: {parts.map((t) => `«${titleOf(fromText(t)) || parseLyrics(t).parts[0]?.lines[0]}»`).join(", ")}</span>
            <Button onClick={() => change((d) => { const i = d.findIndex((y) => y.id === x.id); d.splice(i, 1, ...parts.map((t) => fromText(t))); })}>Разделить на {songs(parts.length)}</Button>
            <Button kind="quiet" onClick={() => change((d) => { const i = d.find((y) => y.id === x.id); if (i) i.whole = true; })}>Это одна песня</Button>
          </p>
        )}
      </div>
      <State x={x} live={live} rules={rules} />
      <div className="acts">
        {busy
          ? <Button kind="quiet" onClick={() => stop(x.id)}><X size={16} />Остановить</Button>
          : step === "ready" && <Button onClick={() => onCheck(x.id)}>{x.checked ? "Открыть" : "Проверить"}</Button>}
        <Menu label={`Действия: ${name}`} items={actions}><MoreHorizontal size={18} /></Menu>
      </div>
    </li>
  );
}

/** Одинаковые имена файлов это повод спросить. Без ответа человека ничего не соединяется. */
function Twins({ items }: { items: SetItem[] }) {
  const { change } = useSet.getState();
  const [refused, setRefused] = useState<string[]>([]);
  const pairs = twins(items).filter((p) => !refused.includes(p.text));
  if (!pairs.length) return null;
  const names = pairs.map((p) => `«${items.find((x) => x.id === p.text)!.textFile}»`).join(", ");
  return (
    <p className="notice" role="status">
      <span className="grow">{pairs.length === 1 ? `Имена записи и текста ${names} совпадают. Это одна песня?` : `Имена совпадают у ${plural(pairs.length, "записи и текста", "записей и текстов", "записей и текстов")}: ${names}. Это одни и те же песни?`}</span>
      <Button onClick={() => change((d) => pairs.forEach((p) => join(d, p.audio, p.text)))}>{pairs.length === 1 ? "Соединить" : "Соединить все"}</Button>
      <Button kind="quiet" onClick={() => setRefused([...refused, ...pairs.map((p) => p.text)])}>Нет, разные</Button>
    </p>
  );
}

export function SongSet({ rules, ...rest }: Omit<RowProps, "x" | "index" | "count">) {
  const items = useSet((s) => s.items);
  return (
    <>
      <Twins items={items} />
      <ol className="set">
        {items.map((x, i) => <SetRow key={x.id} x={x} index={i} count={items.length} rules={rules} {...rest} />)}
      </ol>
    </>
  );
}

