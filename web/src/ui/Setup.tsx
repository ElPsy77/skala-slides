import { Cpu, Download, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { api, errorText, type Setup, type SetupWork, type Status } from "../state/api";
import { desktop } from "../state/desktop";
import { toast } from "../state/toasts";
import { Button } from "./bits";
import { megabytes, timeLeft } from "./words";

/** Состояние загрузок на компьютере. Пока что-то скачивается, спрашиваем часто. */
export function useSetup(on = true): { setup: Setup | null; asked: boolean; run: (what: SetupWork["what"]) => void; stop: () => void } {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [asked, setAsked] = useState(false); // ответ уже был, пусть и неудачный
  const timer = useRef(0);
  const here = useRef(true);
  const look = useCallback((ask: () => Promise<Setup>) => {
    clearTimeout(timer.current);
    ask().then((s) => {
      if (!here.current) return;
      setSetup(s);
      if (s.work) timer.current = window.setTimeout(() => look(api.setup), 500);
    }, (e) => toast(errorText(e), { tone: "error" })).finally(() => here.current && setAsked(true));
  }, []);
  useEffect(() => {
    here.current = true;
    if (on) look(api.setup);
    return () => {
      here.current = false;
      clearTimeout(timer.current);
    };
  }, [on, look]);
  return { setup, asked, run: (what) => look(() => api.startSetup(what)), stop: () => look(api.stopSetup) };
}

export function Loading({ work, onStop }: { work: SetupWork; onStop: () => void }) {
  const [start] = useState(() => ({ at: Date.now(), done: work.done }));
  const title = work.what === "repair" ? "Проверяю файлы" : "Скачиваю";
  return (
    <div className="loading">
      <div className="progress" role="progressbar" aria-valuenow={work.total ? Math.round((work.done / work.total) * 100) : 0} aria-label={title}><i style={{ width: `${work.total ? Math.max(1, (work.done / work.total) * 100) : 1}%` }} /></div>
      <p className="muted small grow" role="status">{title}: {megabytes(work.done)} из {megabytes(work.total)}{timeLeft(start, work.done, work.total)}</p>
      <Button kind="quiet" onClick={onStop}><X size={16} />Остановить</Button>
    </div>
  );
}

/** Почему программа не слышит песни и что с этим сделать. children: что добавить к пояснению. */
export function ModelNotice({ status, onReady, children }: { status: Status; onReady: () => void; children?: ReactNode }) {
  const missing = status.asr?.ready === false && status.asr.trouble !== "runtime";
  const { setup, run, stop } = useSetup(missing && !status.remote);
  const was = useRef(false);
  useEffect(() => {
    // Загрузка закончилась: узнаём, готово ли распознавание.
    if (was.current && !setup?.work) onReady();
    was.current = !!setup?.work;
  }, [setup?.work, onReady]);
  if (status.asr?.ready !== false) return null;
  if (status.remote) return <p className="warn">На компьютере не установлено распознавание. {children}</p>;
  if (!missing) return <p className="warn">Распознавание не загружается: не хватает системных библиотек Windows. {desktop ? "Установите программу заново: презентации останутся на месте." : "Запустите файл «install» в папке программы."} {children}</p>;
  return (
    <section className="supply">
      <Cpu size={28} strokeWidth={1.5} />
      <div className="grow">
        <h2>Осталось скачать модель распознавания</h2>
        <p className="muted">Она слушает песни и записывает слова. Нужна один раз, потом программа работает без интернета. {children}</p>
        {setup?.problem && <p className="warn" role="alert">{setup.problem}</p>}
        {setup?.work ? <Loading work={setup.work} onStop={stop} /> : <Button kind="primary" disabled={!setup} onClick={() => run("model")}><Download size={16} />{setup?.problem ? "Попробовать снова" : "Скачать"}{setup && `, ${megabytes(setup.model.left)}`}</Button>}
      </div>
    </section>
  );
}
