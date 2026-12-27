/** Сверка готового текста с записью: слева текст человека, рядом то, что слышно, и решение для каждого расхождения.
 *  Само ничего не меняется: на слайды идёт текст слева. */
import type { Draft } from "immer";
import { Check as Tick, Pencil, Play } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type Bit, type Check, type CheckedPart, compareAnyway, dropPart, keepMine, keepOrder, rewrite, type Row, takeHeard, takeOrder } from "../core/check";
import type { Review } from "../core/review";
import type { Player } from "../state/player";
import { Button, IconButton, Segmented } from "./bits";
import { clock, places, plural } from "./words";

type Edit = (change: (r: Draft<Review>) => void, key?: string) => void;

const waits = (r: Row) => !r.settled && (r.state === "differs" || r.state === "silent" || r.state === "extra");

function Bits({ list }: { list: Bit[] }) {
  return <>{list.map((b, i) => <span key={i}>{i > 0 && " "}{b.off ? <mark>{b.text}</mark> : b.text}</span>)}</>;
}

/** Кнопки решения. Первая всегда оставляет текст человека. */
const CHOICES: Record<"differs" | "silent" | "extra", [string, string]> = {
  differs: ["Оставить мой", "Взять из записи"],
  silent: ["Оставить", "Убрать строку"],
  extra: ["Не добавлять", "Добавить строку"],
};

function verdict(r: Row): ReactNode {
  if (r.state === "same") return <><Tick size={15} />Совпадает</>;
  if (r.settled) return <><Tick size={15} />{r.state === "extra" ? "Решено не добавлять" : "Остаётся ваш текст"}</>;
  return "Расслышано неуверенно";
}

/** quiet: решение принимают для всей части сразу, у строки кнопок нет. */
function Line({ row, quiet, player, edit }: { row: Row; quiet?: boolean; player: Player | null; edit: Edit }) {
  const [typed, setTyped] = useState<string | null>(null);
  const mine = row.mine.map((b) => b.text).join(" ");
  const first = row.state === "extra" ? row.offer : mine;
  /** Enter подтверждает строку, даже если она прежняя. Просто ушли из поля, ничего не поменяв: решения ещё не было. */
  const save = (sure: boolean) => {
    if (typed?.trim() && (sure || typed.trim() !== first)) edit((r) => rewrite(r, row, typed));
    setTyped(null);
  };
  const open = waits(row) && !quiet;
  const asks = CHOICES[row.state === "silent" || row.state === "extra" ? row.state : "differs"];
  const fix = () => setTyped(first);
  return (
    <tr className={`line ${row.state} ${open ? "open" : ""}`}>
      <td className="at">{player && row.s !== undefined && <button type="button" aria-label={`Слушать с ${clock(row.s)}`} onClick={() => player.play(row.s! - 0.5, row.e! + 0.6)}><Play size={12} fill="currentColor" />{clock(row.s)}</button>}</td>
      <td className="mine" data-title="Ваш текст">
        {typed === null
          ? row.state === "extra" ? <span className="muted">В тексте такой строки нет</span> : <Bits list={row.mine} />
          : (
            <input
              className="input" autoFocus value={typed} aria-label="Своя строка" onChange={(e) => setTyped(e.target.value)} onBlur={() => save(false)}
              onKeyDown={(e) => { if (e.key === "Enter") save(true); else if (e.key === "Escape") setTyped(null); else return; e.preventDefault(); e.stopPropagation(); }}
            />
          )}
      </td>
      <td className="heard" data-title="Слышно в записи">
        {row.state === "silent" ? <span className="muted">Не слышно</span> : <Bits list={row.heard} />}
        {row.only && <span className="muted small only">Только когда часть звучит {row.only}-й раз</span>}
      </td>
      <td className="act">
        {open ? (
          <div className="row">
            <Button onClick={() => edit((r) => keepMine(r, row))}>{asks[0]}</Button>
            <Button onClick={() => edit((r) => takeHeard(r, row))}>{asks[1]}</Button>
            <IconButton label="Исправить" onClick={fix}><Pencil size={16} /></IconButton>
          </div>
        ) : (
          <div className="row">
            {!(quiet && waits(row)) && <span className="muted small verdict">{verdict(row)}</span>}
            {row.state === "unsure" && !row.settled && <Button kind="quiet" onClick={() => edit((r) => takeHeard(r, row))}>Взять из записи</Button>}
            {row.state !== "extra" && <IconButton label="Исправить" onClick={fix}><Pencil size={16} /></IconButton>}
          </div>
        )}
      </td>
    </tr>
  );
}

function Part({ part, rows, player, edit }: { part: CheckedPart; rows: Row[]; player: Player | null; edit: Edit }) {
  const open = part.silent && part.rows.some(waits);
  return (
    <tbody>
      <tr className="part-head">
        <th scope="rowgroup" colSpan={3}>
          {part.name}
          {part.times.length > 0 && (
            <span className="muted small">
              {part.times.length > 1 ? `звучит ${plural(part.times.length, "раз", "раза", "раз")}: ` : "звучит в "}
              {part.times.map((s, i) => <span key={i}>{i > 0 && ", "}{player ? <button type="button" className="link" aria-label={`Слушать с ${clock(s)}`} onClick={() => player.play(s - 0.3)}>{clock(s)}</button> : clock(s)}</span>)}
            </span>
          )}
          {part.silent && <span className="muted small">в записи этой части не слышно</span>}
        </th>
        <td className="act">
          {open && (
            <div className="row">
              <Button onClick={() => edit((r) => part.rows.forEach((x) => keepMine(r, x)))}>Оставить часть</Button>
              <Button onClick={() => edit((r) => dropPart(r, part.part))}>Убрать часть</Button>
            </div>
          )}
        </td>
      </tr>
      {rows.map((x) => <Line key={x.key + x.line} row={x} quiet={part.silent} player={player} edit={edit} />)}
    </tbody>
  );
}

/** Запись и текст, похоже, от разных песен: сорок расхождений человеку не помогут. */
function Stranger({ check, edit, onText, onWords }: { check: Check; edit: Edit; onText?: () => void; onWords?: () => void }) {
  return (
    <div className="stranger">
      <h2>Похоже, это запись другой песни</h2>
      <p className="muted">Из услышанных слов в вашем тексте нашлось {Math.round(check.known * 100)}%. Проверьте, тот ли текст приложен к записи и верно ли выбран язык. Ваш текст не изменился.</p>
      <div className="row">
        {onText && <Button kind="primary" onClick={onText}>Другой текст</Button>}
        {onWords && <Button onClick={onWords}>Взять слова из записи</Button>}
        <Button kind="quiet" onClick={() => edit((r) => compareAnyway(r))}>Всё равно сверить</Button>
      </div>
    </div>
  );
}

export function CheckPane({ check, player, edit, onText, onWords }: { check: Check; player: Player | null; edit: Edit; onText?: () => void; onWords?: () => void }) {
  const [all, setAll] = useState<"open" | "all">("open");
  const { sung } = check;
  if (check.stranger) return <div className="sheets scroll"><Stranger check={check} edit={edit} {...(onText && { onText })} {...(onWords && { onWords })} /></div>;
  const shown = check.parts.map((part) => ({ part, rows: all === "all" ? part.rows : part.rows.filter(waits) })).filter((x) => x.rows.length);
  const unsure = check.parts.flatMap((p) => p.rows).filter((r) => r.state === "unsure" && !r.settled).length;
  return (
    <div className="sheets scroll">
      <div className="compare-bar">
        <Segmented<"open" | "all"> label="Что показать" value={all} onChange={setAll} options={[{ value: "open", label: `Расхождения: ${check.open}` }, { value: "all", label: "Весь текст" }]} />
        {unsure > 0 && all === "open" && <span className="muted small">Ещё {plural(unsure, "строка расслышана", "строки расслышаны", "строк расслышано")} неуверенно: видно во «Всём тексте»</span>}
      </div>
      {sung && !sung.settled && (
        <section className="order">
          <h3>Поют не в том порядке, что в тексте</h3>
          <p>В записи: {sung.names.join(", ")}.</p>
          <div className="row">
            <Button onClick={() => edit((r) => keepOrder(r, sung))}>Оставить мой порядок</Button>
            <Button onClick={() => edit((r) => takeOrder(r, sung))}>Взять порядок из записи</Button>
          </div>
        </section>
      )}
      {shown.length > 0 ? (
        <table className="compare">
          <thead><tr><td /><th scope="col">Ваш текст</th><th scope="col">Слышно в записи</th><th scope="col">Что сделать</th></tr></thead>
          {shown.map(({ part, rows }) => <Part key={part.part} part={part} rows={rows} player={player} edit={edit} />)}
        </table>
      ) : !check.open && (
        <div className="agreed">
          <h2><Tick size={20} />Всё сверено</h2>
          <p className="muted">Расхождений с записью не осталось. На слайды пойдёт ваш текст.</p>
        </div>
      )}
    </div>
  );
}

/** Подсказка сбоку: сколько осталось и что будет со слайдами. */
export function CheckNotes({ check, edit }: { check: Check; edit: Edit }) {
  const rows = check.parts.flatMap((p) => p.rows).filter(waits);
  if (check.stranger) return null;
  return (
    <section>
      <h3>{check.open ? `Осталось решить: ${places(check.open)}` : "Всё сверено"}</h3>
      <p className="muted small">На слайды пойдёт ваш текст. Он меняется, только если вы сами возьмёте слова из записи или исправите строку.</p>
      <p className="muted small">Программа тоже ослышивается. Нажмите на время слева, чтобы услышать место самому.</p>
      {rows.length > 1 && <Button onClick={() => edit((r) => rows.forEach((x) => keepMine(r, x)))}>Оставить мой текст везде</Button>}
    </section>
  );
}
