import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../state/api";
import { desktop, type Row, type Updates } from "../state/desktop";
import { changeVersion } from "../state/leaving";
import { toast } from "../state/toasts";
import { Button, Dialog } from "./bits";
import { day, megabytes } from "./words";

/** Обновления по данным окна. Пока оно что-то делает, спрашиваем часто. */
export function useUpdates(): { updates: Updates | null; look: () => void } {
  const [updates, setUpdates] = useState<Updates | null>(null);
  const timer = useRef(0);
  const here = useRef(true);
  const look = useCallback(() => {
    if (!desktop) return;
    clearTimeout(timer.current);
    void desktop.updates().then((u) => {
      if (!here.current) return;
      setUpdates(u);
      if (u.phase.kind === "looking" || u.phase.kind === "getting") timer.current = window.setTimeout(look, 300);
    }, () => {});
  }, []);
  useEffect(() => {
    here.current = true;
    look();
    return () => {
      here.current = false;
      clearTimeout(timer.current);
    };
  }, [look]);
  return { updates, look };
}

const KINDS = { stable: "Проверенная", beta: "Пробная" };

/** Описание версии: строки со знаком «-» становятся списком. */
export function Notes({ text }: { text: string }) {
  const lines = text.replaceAll("`", "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return <p className="muted">Описания нет.</p>;
  return <div className="notes">{lines.map((l, i) => (/^[-*•] /.test(l) ? <p key={i} className="item">{l.slice(2)}</p> : <p key={i}>{l.replace(/^#+ /, "")}</p>))}</div>;
}

/** Ход подготовки версии. Когда она готова, программа сохраняет правки и перезапускается. */
export function Switching({ version, updates, look, onEnd }: { version: string; updates: Updates; look: () => void; onEnd: () => void }) {
  const { phase } = updates;
  const [going, setGoing] = useState(false);
  const asked = useRef(false);
  const ask = () => void desktop!.get(version).then(look);
  useEffect(() => {
    if (!asked.current) {
      asked.current = true;
      ask();
      return;
    }
    // Окно делает одно дело за раз. Искало новую версию или останавливало прежнюю загрузку: просьба пропала, повторяем.
    if (phase.kind !== "idle") return;
    const again = setTimeout(ask, 300);
    return () => clearTimeout(again);
  }, [phase]);
  useEffect(() => {
    if (phase.kind !== "ready" || phase.version !== version || going) return;
    setGoing(true);
    const go = async () => {
      if ((await api.status()).busy) throw "Программа сейчас слушает песню. Смените версию, когда она закончит.";
      await changeVersion(version);
    };
    go().catch((e) => {
      setGoing(false);
      void desktop!.stop();
      toast(typeof e === "string" ? e : "Не получилось сменить версию. Попробуйте ещё раз.", { tone: "error" });
      onEnd();
    });
  }, [phase, going]);
  if (phase.kind === "trouble") {
    return (
      <>
        <p className="warn" role="alert">{phase.text}</p>
        <div className="row"><Button onClick={() => { void desktop!.stop().then(look); onEnd(); }}>Закрыть</Button><Button kind="primary" onClick={ask}>Попробовать снова</Button></div>
      </>
    );
  }
  const part = phase.kind === "getting" && phase.total ? phase.done / phase.total : 0;
  return (
    <>
      <div className="progress" role="progressbar" aria-valuenow={Math.round(part * 100)} aria-label="Подготовка версии"><i style={{ width: `${going ? 100 : Math.max(2, part * 100)}%` }} /></div>
      <div className="row">
        <p className="muted grow" role="status">
          {going ? "Сохраняю правки и открываю другую версию…" : phase.kind !== "getting" || !phase.total ? "Готовлюсь…" : phase.checking ? "Проверяю подпись и файлы…" : `Скачиваю: ${megabytes(phase.done)} из ${megabytes(phase.total)}`}
        </p>
        {!going && <Button onClick={() => { void desktop!.stop(); onEnd(); }}>Остановить</Button>}
      </div>
    </>
  );
}

/** «Доступна новая версия». Закрыть можно в любой миг: пока версия не проверена, в программе ничего не меняется. */
export function UpdateDialog({ updates, look, onClose, onHistory }: { updates: Updates; look: () => void; onClose: () => void; onHistory: () => void }) {
  const [going, setGoing] = useState(false);
  const row = updates.rows.find((r) => r.version === updates.offer);
  if (!row) return null;
  return (
    <Dialog
      title="Доступна новая версия «Скалы»" {...(!going && { onClose })}
      footer={going ? undefined : <><Button kind="quiet" className="aside" onClick={onHistory}>История версий</Button><Button onClick={onClose}>Позже</Button><Button kind="primary" onClick={() => setGoing(true)}>Обновить сейчас</Button></>}
    >
      <p><strong>{row.version}</strong> от {day(row.date)}, {megabytes(row.size)}. <span className="muted">Сейчас у вас {updates.current}.</span></p>
      {going
        ? <Switching version={row.version} updates={updates} look={look} onEnd={() => setGoing(false)} />
        : <><Notes text={row.notes} /><p className="muted small">Презентации, записи и настройки останутся на месте. Если новая версия не заработает, программа сама вернёт прежнюю.</p></>}
    </Dialog>
  );
}

function Line({ row, older, onTake, onRemove }: { row: Row; older: boolean; onTake: () => void; onRemove: () => void }) {
  return (
    <li>
      <div className="grow">
        <p className="version"><strong>{row.version}</strong>{row.current && <span className="mark now">сейчас</span>}<span className="mark">{KINDS[row.channel]} ({row.channel === "beta" ? "Beta" : "Stable"})</span></p>
        <p className="muted small">{[day(row.date), row.here ? "есть на компьютере" : row.size ? megabytes(row.size) : ""].filter(Boolean).join(", ")}</p>
        {row.failed && <p className="warn small">В прошлый раз она не заработала на этом компьютере.</p>}
        {!row.fits && <p className="muted small">Слишком старая: не прочитает ваши нынешние презентации.</p>}
        {row.notes && <details><summary>Что изменилось</summary><Notes text={row.notes} /></details>}
      </div>
      {!row.current && (
        <div className="acts">
          <Button disabled={!row.fits} onClick={onTake}>{older ? "Вернуться" : "Установить"}</Button>
          {row.here && <button type="button" className="link small" onClick={onRemove}>Удалить с компьютера</button>}
        </div>
      )}
    </li>
  );
}

export function HistoryDialog({ updates, look, onClose }: { updates: Updates; look: () => void; onClose: () => void }) {
  const [asked, setAsked] = useState<Row | null>(null);
  const [going, setGoing] = useState(false);
  const at = updates.rows.findIndex((r) => r.current);
  // По номеру, а не по самой строке: каждый ответ окна приносит новые строки.
  const older = (r: Row) => at >= 0 && updates.rows.findIndex((x) => x.version === r.version) > at;
  if (asked) {
    const back = older(asked);
    return (
      <Dialog
        title={back ? `Вернуться на версию ${asked.version}?` : `Установить версию ${asked.version}?`} {...(!going && { onClose: () => setAsked(null) })}
        footer={going ? undefined : <><Button onClick={() => setAsked(null)}>Отмена</Button><Button kind="primary" onClick={() => setGoing(true)}>{back ? "Вернуться" : "Установить"}</Button></>}
      >
        {going ? <Switching version={asked.version} updates={updates} look={look} onEnd={() => setGoing(false)} /> : (
          <>
            <p>{back ? `Вы действительно хотите вернуться на версию ${asked.version}?` : `Программа перейдёт с версии ${updates.current} на ${asked.version}.`} Она закроется и откроется снова.</p>
            <p className="muted">Презентации, записи и настройки останутся на месте. Версия {updates.current} сохранится на компьютере: вернуться к ней можно здесь же, без интернета.</p>
            {asked.failed && <p className="warn">В прошлый раз эта версия не заработала. Если не заработает и теперь, программа сама откроет нынешнюю.</p>}
          </>
        )}
      </Dialog>
    );
  }
  return (
    <Dialog title="История версий" onClose={onClose}>
      {updates.rows.length === 0 && <p className="muted">Список пока пуст. Подключитесь к интернету и нажмите в настройках «Проверить обновления».</p>}
      <ul className="versions releases">
        {updates.rows.map((r) => <Line key={r.version} row={r} older={older(r)} onTake={() => setAsked(r)} onRemove={() => void desktop!.remove(r.version).then(look, (e) => toast(String(e), { tone: "error" }))} />)}
      </ul>
    </Dialog>
  );
}
