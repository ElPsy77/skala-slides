import { AudioLines, Copy, Download, FileUp, MoreHorizontal, Pencil, Plus, Power, RefreshCw, Settings, Smartphone, Trash2 } from "lucide-react";
import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import { coverScene } from "../core/cover";
import { projectFromSlides } from "../core/fromSlides";
import { freeTitle } from "../core/names";
import { newProject, readProject } from "../core/project";
import type { Project } from "../core/types";
import { api, type DamagedCard, download, errorText, type ProjectCard, type Status } from "../state/api";
import { desktop } from "../state/desktop";
import { payload, settled } from "../state/editor";
import { measure, useFonts } from "../state/fonts";
import { bringSongs } from "../state/incoming";
import { go } from "../state/router";
import { toast } from "../state/toasts";
import { Button, Dialog, IconButton, Menu } from "./bits";
import { reportReady } from "./Desktop";
import { tellSaved } from "./dialogs";
import { AUDIO_ACCEPT, DECK_ACCEPT, kindOf, TEXT_ACCEPT } from "../state/files";
import "./home.css";
import { PhoneDialog } from "./Phone";
import { SettingsDialog } from "./Settings";
import { ModelNotice } from "./Setup";
import { SlideView } from "./SlideView";
import { HistoryDialog, UpdateDialog, useUpdates } from "./Updates";
import { slides, songs, when } from "./words";

function sunday(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return `Прославление ${d.toLocaleDateString("ru", { day: "numeric", month: "long" })}`;
}

export async function createProject(p: Project): Promise<string> {
  return readProject(await api.create(payload(p))).id;
}

/** PPTX или .skala — в новую презентацию. */
export async function importDeck(file: File): Promise<Project> {
  const got = await api.bring(file);
  if (got.kind === "project") return readProject(got.project);
  if (got.project && !got.edited) return readProject(got.project);
  const p = projectFromSlides(got.title || file.name.replace(/\.[^.]+$/, ""), got.slides);
  if (got.project) {
    // Файл наш, но текст в нём меняли в PowerPoint: слова берём со слайдов, вид — из проекта.
    const own = readProject(got.project);
    Object.assign(p, { style: own.style, transition: own.transition, title: own.title });
    toast("Файл меняли в PowerPoint: текст взят со слайдов, оформление прежнее.");
  }
  return p;
}

function StatusLine({ status }: { status: Status | null }) {
  const asr = status?.asr;
  if (!status || asr === null) return <span className="muted small">Проверяю распознавание…</span>;
  if (!asr?.ready) return <span className="small muted">Песни пока не распознаются</span>;
  return <span className="muted small">Распознавание работает на {asr.device === "cuda" ? "видеокарте" : "процессоре"}{!status.remote && ", без интернета"}</span>;
}

function Card({ card, onChange }: { card: ProjectCard; onChange: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const title = card.title || "Без названия";
  const act = (work: () => Promise<unknown>) => () => void work().then(onChange, (e) => toast(errorText(e), { tone: "error" }));
  const rename = async (name: string) => {
    setRenaming(false);
    if (!name.trim() || name === card.title) return;
    const p = readProject(await api.project(card.id));
    await api.save(p.id, payload({ ...p, title: name.trim() }), p.rev);
  };
  const remove = async () => {
    await api.remove(card.id);
    toast(`«${title}» удалена`, { action: { label: "Вернуть", run: act(() => api.restore(card.id)) } });
  };
  return (
    <li className="card">
      <a href={`/p/${card.id}`} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); go(`/p/${card.id}`); }} aria-label={`Открыть «${title}»`}>
        <SlideView scene={coverScene(card.cover, measure)} />
      </a>
      <div className="about">
        <div className="grow">
          {renaming ? (
            <input className="input" autoFocus defaultValue={card.title} aria-label="Название" onFocus={(e) => e.target.select()} onBlur={(e) => act(() => rename(e.target.value))()} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setRenaming(false); }} />
          ) : (
            <h2>{title}</h2>
          )}
          <p className="muted small">{[card.songs.length ? songs(card.songs.length) : "Пока без песен", card.slideCount && card.songs.length ? slides(card.slideCount) : "", when(card.updatedAt)].filter(Boolean).join(", ")}</p>
        </div>
        <Menu
          label={`Действия с «${title}»`}
          items={[
            { label: "Переименовать", icon: <Pencil size={16} />, run: () => setRenaming(true) },
            { label: "Сделать копию", icon: <Copy size={16} />, run: act(() => api.duplicate(card.id)) },
            { label: desktop ? "Сохранить файл проекта" : "Скачать файл проекта", icon: <Download size={16} />, run: act(() => download(`/api/projects/${card.id}/file`).then(desktop ? tellSaved : undefined)) },
            { label: "Удалить", icon: <Trash2 size={16} />, danger: true, apart: true, run: act(remove) },
          ]}
        >
          <MoreHorizontal size={18} />
        </Menu>
      </div>
    </li>
  );
}

/** Файл презентации испорчен: диск, сбой питания. Молчать об этом нельзя, а починить программа может только из копии. */
function Damaged({ card, onChange }: { card: DamagedCard; onChange: () => void }) {
  const act = (work: () => Promise<unknown>, done: string) => () => void work().then(() => { toast(done); onChange(); }, (e) => toast(errorText(e), { tone: "error" }));
  const name = card.title ? `презентации «${card.title}»` : "одной презентации";
  return (
    <p className="problem" role="alert">
      <span className="grow">Файл {name} повреждён{card.savedAt ? `. Последняя целая копия: ${when(card.savedAt)}.` : ", и целой копии у неё нет. Файл остался в папке с презентациями."}</span>
      {card.savedAt
        ? <Button onClick={act(() => api.repair(card.id), `Презентация возвращена из копии: ${when(card.savedAt)}`)}>Вернуть из копии</Button>
        : <Button onClick={act(() => api.remove(card.id), "Повреждённый файл убран в корзину")}>Убрать в корзину</Button>}
    </p>
  );
}

const LATER = "skala:later";
/** Человек нажал «Позже»: об этой же версии напоминаем не раньше чем через сутки. Кнопка вверху остаётся.
 *  А с версии, с которой он ушёл сам, не напоминаем вовсе. */
const postpone = (version: string, forever = false) => localStorage.setItem(LATER, JSON.stringify({ version, until: forever ? null : Date.now() + 86_400_000 }));
function postponed(version: string): boolean {
  try {
    const x = JSON.parse(localStorage.getItem(LATER) ?? "null");
    return x?.version === version && (x.until === null || Date.now() < x.until);
  } catch {
    return false;
  }
}

type Window = "" | "phone" | "leave" | "settings" | "update" | "history";

export function Home() {
  const [cards, setCards] = useState<ProjectCard[] | null>(null);
  const [damaged, setDamaged] = useState<DamagedCard[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [over, setOver] = useState(false);
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState<Window>("");
  const { updates, look } = useUpdates();
  const [calm, setCalm] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const close = () => setOpen("");
  useFonts(["Arial", "Montserrat", ...(cards ?? []).map((c) => c.cover?.style?.font ?? "Arial")]);

  const load = useCallback(() => {
    settled().then(api.projects).then((x) => { setCards(x); setProblem(""); }, (e) => setProblem(errorText(e)));
  }, []);
  // Для этого сервер перечитывает все файлы, поэтому спрашиваем один раз, а не при каждом возврате в окно.
  const check = useCallback(() => void api.damaged().then(setDamaged, () => {}), []);
  useEffect(check, [check]);
  useEffect(() => {
    document.title = "Скала";
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  const timer = useRef(0);
  const ask = useCallback(() => {
    clearTimeout(timer.current);
    api.status().then((s) => { setStatus(s); if (s.asr === null) timer.current = window.setTimeout(ask, 700); }, () => { timer.current = window.setTimeout(ask, 4000); });
  }, []);
  useEffect(() => {
    ask();
    return () => clearTimeout(timer.current);
  }, [ask]);
  useEffect(() => {
    if (!cards || !desktop) return;
    // Презентации прочитаны, страница на экране: новая версия себя показала. Потом смотрим, нет ли ещё новее.
    void reportReady(cards.length).then((news) => {
      if (news?.outcome === "returned") postpone(news.from, true);
      setCalm(!news); // человеку уже есть что прочитать: предложение обновиться подождёт
      return desktop!.check(false);
    }).then(look).catch(() => {});
  }, [!!cards]);
  useEffect(() => {
    if (calm && updates?.offer && !open && !busy && !postponed(updates.offer)) setOpen("update");
  }, [calm, updates?.offer]);
  const later = () => {
    if (updates?.offer) postpone(updates.offer);
    close();
  };

  const start = async (files: File[]) => {
    if (busy) return;
    const kinds = files.map(kindOf);
    const deck = files[kinds.indexOf("deck")];
    if (deck && files.length > 1) return toast("Презентацию открывайте отдельно, без других файлов.", { tone: "error" });
    if (files.length && !deck && !kinds.some((k) => k === "audio" || k === "text")) {
      return toast(`${files.length > 1 ? "Эти файлы не подойдут" : "Этот файл не подойдёт"}. Нужна запись песни (MP3, WAV, M4A…), текст в файле TXT, презентация PPTX или файл проекта .skala.`, { tone: "error" });
    }
    setBusy(deck ? "Читаю презентацию…" : "Создаю презентацию…");
    try {
      const p = deck ? await importDeck(deck) : newProject(sunday());
      p.title = freeTitle(p.title, (cards ?? []).map((c) => c.title));
      const id = await createProject(p);
      if (!deck) bringSongs(files);
      go(`/p/${id}`);
    } catch (e) {
      toast(errorText(e), { tone: "error" });
      setBusy("");
    }
  };
  // Отменяем и dragenter, и dragover. Иначе файл, отпущенный в миг, когда под курсором сменился элемент, браузер не отдаст, а подсказка останется на экране.
  const hover = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    setOver(true);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    if (files.length) void start(files);
  };

  if (gone) {
    return (
      <main className="broken">
        <h1>Программа закрыта</h1>
        <p className="muted">Все презентации сохранены. Эту вкладку можно закрыть, а в следующий раз откройте файл «start».</p>
      </main>
    );
  }
  const empty = cards?.length === 0;
  return (
    <main className="home scroll" onDragEnter={hover} onDragOver={hover} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={drop}>
      <header>
        <img src="/resources/brand/wordmark-milk.svg" alt="Скала" />
        <span className="grow" />
        <StatusLine status={status} />
        {updates?.offer && <Button onClick={() => setOpen("update")}><RefreshCw size={16} />Обновить до {updates.offer}</Button>}
        {desktop && <IconButton label="Настройки" onClick={() => setOpen("settings")}><Settings size={18} /></IconButton>}
        {!status?.remote && (
          <Menu
            label="Ещё"
            items={[
              { label: "Открыть на телефоне", icon: <Smartphone size={16} />, run: () => setOpen("phone") },
              { label: "Настройки", icon: <Settings size={16} />, disabled: !status, run: () => setOpen("settings") },
              // В своём окне программу закрывают крестиком, как любую другую.
              ...(desktop ? [] : [{ label: "Завершить работу", icon: <Power size={16} />, apart: true, run: () => setOpen("leave") }]),
              ...(status ? [{ label: `Версия ${status.version}`, apart: true, disabled: true, run: () => {} }] : []),
            ]}
          >
            <MoreHorizontal size={18} />
          </Menu>
        )}
      </header>
      <div className="title">
        <h1 className="grow">Презентации</h1>
        <input ref={picker} type="file" hidden multiple accept={`${DECK_ACCEPT},${AUDIO_ACCEPT},${TEXT_ACCEPT}`} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) void start(files); }} />
        <Button onClick={() => picker.current!.click()} disabled={!!busy}><FileUp size={16} />Открыть файл</Button>
        {/* Главная кнопка на экране одна. Пока нет модели, это её загрузка. */}
        <Button kind={status?.asr?.ready === false && !status.remote ? "plain" : "primary"} onClick={() => void start([])} disabled={!!busy}><Plus size={16} />Новая презентация</Button>
      </div>
      {problem && <p className="problem" role="alert"><span className="grow">{problem}</span><Button kind="quiet" onClick={load}>Повторить</Button></p>}
      {damaged.map((d) => <Damaged key={d.id} card={d} onChange={() => { check(); load(); }} />)}
      {busy && <p className="muted" role="status">{busy}</p>}
      {status && <ModelNotice status={status} onReady={ask}>Слайды из готового текста можно делать уже сейчас.</ModelNotice>}
      {empty && !problem && (
        <button type="button" className="start" onClick={() => picker.current!.click()}>
          <AudioLines size={36} strokeWidth={1.5} />
          <strong>Перетащите сюда запись песни</strong>
          <span className="muted">Программа услышит слова, разложит их по куплетам и припевам, а вы проверите и получите слайды. Можно сразу несколько песен, записи вместе с готовыми текстами или презентацию PPTX.</span>
        </button>
      )}
      <ul className="cards">{cards?.map((c) => <Card key={c.id} card={c} onChange={load} />)}</ul>
      {over && <div className="drop-here"><p>Отпустите файлы: записи и тексты станут песнями, а презентация откроется для правки</p></div>}
      {open === "phone" && <PhoneDialog onClose={close} />}
      {open === "settings" && status && <SettingsDialog status={status} updates={updates} look={look} onChange={ask} onUpdate={() => setOpen("update")} onHistory={() => setOpen("history")} onClose={close} />}
      {open === "update" && updates && <UpdateDialog updates={updates} look={look} onClose={later} onHistory={() => setOpen("history")} />}
      {open === "history" && updates && <HistoryDialog updates={updates} look={look} onClose={close} />}
      {open === "leave" && (
        <Dialog title="Завершить работу программы?" onClose={close} footer={<><Button onClick={close}>Остаться</Button><Button kind="primary" onClick={() => void fetch("/api/quit", { method: "POST" }).catch(() => {}).then(() => setGone(true))}>Завершить</Button></>}>
          <p className="muted">Презентации сохранены. Программа выгрузится из памяти до следующего запуска.</p>
        </Dialog>
      )}
    </main>
  );
}
