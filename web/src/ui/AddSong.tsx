/** Новые песни: из записи, из готового текста, из записи вместе с текстом, одна или сразу несколько.
 *  Одна песня идёт прямой дорогой: файл, язык, проверка, слайды. Несколько собираются списком, и каждую проверяют отдельно. */
import { ArrowLeft, AudioLines, FileAudio, FilePlus2, FileText, Link2, X } from "lucide-react";
import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import { languageNote } from "../core/languages";
import { uid } from "../core/project";
import type { Review } from "../core/review";
import { addAll, forSong, fromText, giveText, join, remove, reviewOf, type SetItem, songFor, split, stepOf, textOf } from "../core/set";
import { api, type Status } from "../state/api";
import { deckOf, useEditor } from "../state/editor";
import { AUDIO_ACCEPT, TEXT_ACCEPT } from "../state/files";
import { useMarkDoing } from "../state/leaving";
import { type Ask, useSet } from "../state/set";
import { toast } from "../state/toasts";
import { Button, Dialog, IconButton } from "./bits";
import { LanguageDialog } from "./Language";
import { OwnReview } from "./OwnReview";
import { ReviewScreen } from "./Review";
import { ModelNotice } from "./Setup";
import "./song.css";
import { nameOf, several, SongSet, STAGES } from "./SongSet";
import { LinkForm, PasteText, RecordDialog, TextDialog } from "./SongSources";
import { slides, songs as howMany } from "./words";

export interface Start {
  file?: File;
  files?: File[];
  /** Песня, которая уже есть в презентации: сверить её, а с файлом сначала приложить к ней запись. */
  song?: string;
  /** Новые песни встанут после этой. */
  after?: string;
}

const find = (id: string) => useSet.getState().items.find((x) => x.id === id);
const nothing: string[] = [];

export function AddSong({ start, onClose }: { start: Start; onClose: () => void }) {
  const project = useEditor((s) => s.project)!;
  const items = useSet((s) => s.items);
  const live = useSet((s) => s.live);
  const notes = useSet((s) => s.notes);
  const set = useSet.getState();
  const brought = start.files ?? (start.file ? [start.file] : []);
  /** Сверяем песню, которая уже в презентации: её номер. */
  const [own, setOwn] = useState(() => (!brought.length && project.songs.some((s) => s.id === start.song) ? start.song! : ""));
  const [opened, setOpened] = useState<{ id: string; start: Review; n: number } | null>(null);
  const [asking, setAsking] = useState(nothing);
  const [separate, setSeparate] = useState(false);
  /** Единственную песню открываем сразу, как дослушаем. */
  const [awaited, setAwaited] = useState<{ id: string; words: unknown } | null>(null);
  const [window_, setWindow] = useState<{ what: "text" | "record"; id: string } | { what: "paste" | "link" } | null>(null);
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** Кому достанется выбранный файл: песне из набора или никому. */
  const target = useRef<string | undefined>(undefined);
  const count = useRef(0);
  const look = useCallback(() => {
    api.status().then((s) => { setStatus(s); if (s.asr === null) setTimeout(look, 700); }, () => {});
  }, []);
  useMarkDoing("song", items.some((x) => ["copy", "listen"].includes(stepOf(x))));

  const openItem = (id: string) => {
    const { edit, project } = useEditor.getState();
    const x = find(id);
    const r = x && reviewOf(x, project!);
    if (!r) return;
    if (!r.song) return setOpened({ id, start: r, n: ++count.current });
    // Эта песня уже в презентации, в наборе лежала только запись к ней. Прикладываем её и сверяем песню на месте.
    edit((p) => void addAll(p, [x], null));
    set.change((d) => remove(d, id));
    setOpened(null);
    setOwn(r.song);
  };

  /** Добавляет файлы. Запись на месте: спрашиваем о языке, и только ответ начинает распознавание. */
  const add = async (work: Promise<string[]>) => {
    const ids = await work;
    const fresh = useSet.getState().items.filter((x) => ids.includes(x.id));
    const wait = fresh.filter((x) => stepOf(x) === "wait").map((x) => x.id);
    setSeparate(false);
    if (wait.length) setAsking(wait);
    else if (fresh.length === 1 && useSet.getState().items.length === 1 && !useSet.getState().notes.length && several(fresh[0]!).length < 2) openItem(fresh[0]!.id);
  };
  const addTexts = (texts: string[]) => {
    const alone = !useSet.getState().items.length && texts.length === 1;
    const made = texts.map((t): SetItem => ({ ...fromText(t), whole: true }));
    set.change((d) => void d.push(...made));
    setText("");
    setWindow(null);
    if (alone) openItem(made[0]!.id);
  };
  const pick = (to?: string, accept = `${AUDIO_ACCEPT},${TEXT_ACCEPT}`) => {
    target.current = to;
    picker.current!.accept = accept;
    picker.current!.multiple = !to;
    picker.current!.click();
  };

  const begun = useRef(false);
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    set.open(project.id);
    // Песню тем временем удалили: запись и текст остаются в наборе обычной песней.
    set.change((d) => { for (const x of d) if (!songFor(x, project)) delete x.song; });
    look();
    if (!brought.length) return;
    const song = project.songs.find((s) => s.id === start.song);
    if (!song) return void add(set.addFiles(brought));
    const id = useSet.getState().items.find((x) => x.song === song.id)?.id ?? uid();
    if (!find(id)) set.change((d) => void d.push({ ...forSong(song), id }));
    void add(set.addFiles(brought.slice(0, 1), id)).then(() => { if (!find(id)?.audio) set.remove(id); });
  }, []);
  useEffect(() => () => useSet.getState().save(), []);

  useEffect(() => {
    const x = awaited && items.find((i) => i.id === awaited.id);
    if (!x || x.job || !x.words || x.words === awaited.words) return;
    setAwaited(null);
    openItem(x.id);
  }, [items, awaited]);

  const listen = (asks: Ask[], given: string) => {
    const [first] = asks;
    setAsking(nothing);
    if (given.trim()) set.change((d) => { const x = d.find((i) => i.id === first!.id); if (x) giveText(x, given); });
    const all = useSet.getState().items;
    if (all.length === 1 || find(first!.id)?.song) setAwaited({ id: first!.id, words: find(first!.id)?.words });
    void set.listen(asks);
  };

  /** Песни набора уходят в презентацию одним шагом отмены. */
  const create = (ids: string[]) => {
    const { edit, project, select } = useEditor.getState();
    const list = useSet.getState().items.filter((x) => ids.includes(x.id));
    const made = edit((p) => addAll(p, list, start.after ?? null)).filter((id) => !project!.songs.some((s) => s.id === id));
    set.change((d) => ids.forEach((id) => remove(d, id)));
    const deck = deckOf(useEditor.getState().project!).filter((s) => s.type === "lyrics" && made.includes(s.songId));
    if (deck[0]) select(deck[0].key);
    const left = useSet.getState().items.length;
    toast(`${made.length ? `Готово: ${made.length > 1 ? `${howMany(made.length)}, ` : ""}${slides(deck.length)}` : "Запись приложена к песне"}${left ? `. В наборе осталось: ${howMany(left)}` : ""}`);
    onClose();
  };

  /** Записи набора, к которым ещё не приложили текст. */
  const loose = (id: string) => items.filter((x) => x.id !== id && x.audio && x.text === undefined);
  const record = (id: string) => (loose(id).length ? setWindow({ what: "record", id }) : pick(id, AUDIO_ACCEPT));
  const chosen = (files: File[]) => {
    const to = target.current;
    target.current = undefined;
    if (!files.length) return;
    setOpened(null);
    void add(set.addFiles(files, to));
  };
  const chooser = <input ref={picker} type="file" hidden multiple accept={`${AUDIO_ACCEPT},${TEXT_ACCEPT}`} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; chosen(files); }} />;
  const windows = window_?.what === "text" ? textWindow(window_.id) : window_?.what === "record" ? recordWindow(window_.id) : null;

  // Пришли из редактора: туда и возвращаемся. Открыли из набора: остальные песни ждут там.
  if (own) return <div className="song-screen"><OwnReview id={own} onClose={() => (start.song || !items.length ? onClose() : setOwn(""))} /></div>;

  if (opened) {
    const x = items.find((i) => i.id === opened.id);
    const next = items.find((i) => i.id !== opened.id && !i.checked && stepOf(i) === "ready");
    const alone = items.length === 1;
    const done = (r: Review) => {
      set.change((d) => { const i = d.find((y) => y.id === opened.id); if (i) Object.assign(i, { review: r, title: r.title, checked: true }); });
      if (alone) return create([opened.id]);
      if (next) openItem(next.id);
      else setOpened(null);
    };
    const canListen = x?.audio && status?.asr?.ready;
    // Свой текст при этом не пропадает: он остаётся в наборе отдельной песней.
    const words = () => {
      set.change((d) => split(d, opened.id));
      openItem(opened.id);
    };
    return (
      <div className="song-screen">
        <ReviewScreen
          key={`${opened.id}:${opened.n}`} start={opened.start} done={alone ? "Создать слайды" : next ? `Дальше: «${nameOf(next)}»` : "Готово"}
          onChange={(r) => set.draft(opened.id, r)} onDone={done} onBack={() => { set.save(); setOpened(null); }}
          {...(canListen && { onAgain: () => { setOpened(null); setSeparate(!!x.separate); setAsking([opened.id]); } })}
          {...(x?.audio && x.words && { onWords: words, onText: () => setWindow({ what: "text", id: opened.id }) })}
          {...(x && !x.audio && status?.asr?.ready && { onRecord: () => record(opened.id) })}
        />
        {chooser}
        {windows}
      </div>
    );
  }

  function textWindow(id: string) {
    const x = find(id);
    if (!x) return null;
    const after = () => {
      setWindow(null);
      if (opened) openItem(id);
    };
    return (
      <TextDialog
        name={nameOf(x)} text={textOf(x)} free={x.text === undefined ? items.filter((i) => i.id !== id && i.text !== undefined && !i.audio && !i.song) : []} onClose={() => setWindow(null)}
        onPick={(from) => { set.change((d) => join(d, id, from)); after(); }}
        onSave={(value, file) => { if (value !== textOf(x)) set.change((d) => { const i = d.find((y) => y.id === id); if (i) giveText(i, value, file || undefined); }); after(); }}
      />
    );
  }

  function recordWindow(id: string) {
    const x = find(id);
    if (!x) return null;
    // Песней становится запись, а текст со всеми правками переходит к ней.
    const attach = (from: string) => {
      set.change((d) => join(d, from, id));
      setWindow(null);
      if (opened) openItem(from);
      if (stepOf(find(from)!) !== "ready") setOpened(null);
    };
    return <RecordDialog name={nameOf(x)} free={loose(id)} onClose={() => setWindow(null)} onPick={attach} onFile={() => { setWindow(null); pick(id, AUDIO_ACCEPT); }} />;
  }

  const ready = status?.asr?.ready;
  const waiting = items.filter((x) => stepOf(x) === "wait");
  const good = items.filter((x) => stepOf(x) === "ready");
  const busy = items.filter((x) => ["copy", "listen"].includes(stepOf(x)));
  const [only] = items;
  const recordings = asking.flatMap((id) => { const x = find(id); return x?.audio ? [{ id, name: x.audio.name, duration: x.audio.duration, text: x.text !== undefined }] : []; });
  const hover = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault(); // и dragenter, и dragover: почему оба, сказано в Home.tsx
    setOver(true);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    if (files.length) void add(set.addFiles(files));
  };
  const work = items.length === 1 && busy.length === 1 ? { x: only!, live: live[only!.id] } : null;
  const unchecked = good.filter((x) => !x.checked).length;
  /** Главная кнопка на экране одна: сначала распознать всё, что ещё не слушали, потом создать слайды. */
  const early = busy.length > 0 || waiting.some((x) => !x.problem);

  return (
    <div className="song-screen" role="dialog" aria-label="Новые песни" onDragEnter={hover} onDragOver={hover} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={drop}>
      <header className="top">
        <IconButton label="Закрыть" onClick={onClose}><ArrowLeft size={18} /></IconButton>
        <h2 className="grow">{items.length > 1 ? "Новые песни" : "Новая песня"}</h2>
      </header>
      {chooser}
      {work ? (
        <div className="work">
          <AudioLines size={36} strokeWidth={1.5} />
          <h2>{STAGES[work.live?.stage ?? ""] ?? "Готовлю запись"}</h2>
          <p className="muted">{work.x.copying ?? work.x.audio?.name}</p>
          {work.x.job && work.x.language && <p className="muted">{languageNote(work.x.language)}</p>}
          <div className="progress" role="progressbar" aria-valuenow={Math.round((work.live?.progress ?? 0) * 100)} aria-label={STAGES[work.live?.stage ?? ""]}><i style={{ width: `${Math.max(2, (work.live?.progress ?? 0) * 100)}%` }} /></div>
          <p className="muted small">Запись остаётся {status?.remote ? "там, где работает программа" : "на этом компьютере"}. {status?.asr?.device === "cpu" && "Без видеокарты песня распознаётся около минуты."}</p>
          <Button onClick={() => set.stop(work.x.id)}><X size={16} />Отменить</Button>
        </div>
      ) : (
        <div className={`choose scroll ${items.length ? "with-set" : ""}`}>
          {notes.map((n) => <p key={n} className="notice bad" role="alert"><span className="grow">{n}</span></p>)}
          {items.length ? (
            <>
              <SongSet
                rules={project} canSeparate={!!status?.asr?.canSeparate} onCheck={openItem} onText={(id) => setWindow({ what: "text", id })}
                onSeparate={(id) => { setSeparate(true); setAsking([id]); }}
                onRecord={record}
              />
              {status && <ModelNotice status={status} onReady={look}>Песни из готового текста можно делать уже сейчас.</ModelNotice>}
              <div className="more">
                <Button onClick={() => pick()}><FilePlus2 size={16} />Добавить файлы</Button>
                <Button onClick={() => setWindow({ what: "paste" })}><FileText size={16} />Вставить текст</Button>
                <Button disabled={ready === false} onClick={() => setWindow({ what: "link" })}><Link2 size={16} />По ссылке</Button>
                <span className="muted small">Файлы можно перетащить прямо сюда, сразу несколько.</span>
              </div>
            </>
          ) : (
            <>
              <section>
                <h3>Из записи</h3>
                <button type="button" className={`zone ${over ? "over" : ""}`} onClick={() => pick()}>
                  <FileAudio size={30} strokeWidth={1.5} />
                  <strong>Выберите файлы или перетащите их сюда</strong>
                  <span className="muted">Запись песни: MP3, WAV, M4A, OGG, FLAC, WMA или видео. Слова программа услышит сама. Можно сразу несколько песен, а вместе с ними и тексты в файлах TXT.</span>
                </button>
                {status && <ModelNotice status={status} onReady={look}>А пока можно вставить готовый текст.</ModelNotice>}
                <LinkForm disabled={ready === false} onLink={(url) => void add(set.addLink(url))} />
              </section>
              <section>
                <h3>Из готового текста</h3>
                <PasteText text={text} onChange={setText} onAdd={addTexts} />
                <p className="muted small">Есть и запись, и текст? Добавьте запись, программа предложит приложить к ней текст. На слайды пойдут ваши слова, а запись покажет, где они расходятся с тем, что поют.</p>
              </section>
            </>
          )}
        </div>
      )}
      {items.length > 0 && !work && (
        <footer className="set-foot">
          <span className="muted small grow" role="status">
            {busy.length > 0 ? `Осталось прослушать: ${howMany(busy.length)}.${good.length ? " Готовые можно проверять уже сейчас." : ""}` : unchecked > 0 && !waiting.length ? "Проверить песни можно и потом, в редакторе." : ""}
          </span>
          {busy.length > 1 && <Button kind="quiet" onClick={() => set.stopAll()}><X size={16} />Остановить все</Button>}
          {waiting.length > 0 && <Button kind={early || !good.length ? "primary" : "plain"} disabled={ready === false} onClick={() => { setSeparate(false); setAsking(waiting.map((x) => x.id)); }}>{waiting.length === 1 ? "Распознать" : `Распознать ${howMany(waiting.length)}`}</Button>}
          {good.length > 0 && <Button kind={early ? "plain" : "primary"} onClick={() => create(good.map((x) => x.id))}>{good.every((x) => songFor(x, project)) ? "Приложить запись" : good.length === 1 ? "Создать слайды" : `Создать слайды: ${howMany(good.length)}`}</Button>}
        </footer>
      )}
      {over && items.length > 0 && <div className="drop-here"><p>Отпустите файлы: каждая запись и каждый текст станут песней набора</p></div>}
      {recordings.length > 0 && !work && ready !== false && (
        <LanguageDialog
          key={asking.join()} songs={recordings} separate={separate} canSeparate={!!status?.asr?.canSeparate} slow={status?.asr?.device === "cpu"}
          onBack={() => setAsking(nothing)} onOther={() => { const [id] = asking; setAsking(nothing); pick(id, AUDIO_ACCEPT); }} onStart={listen}
        />
      )}
      {windows}
      {window_?.what === "paste" && <Dialog title="Вставить текст" onClose={() => setWindow(null)}><PasteText text={text} onChange={setText} onAdd={addTexts} /></Dialog>}
      {window_?.what === "link" && <Dialog title="Запись по ссылке" onClose={() => setWindow(null)}><LinkForm disabled={ready === false} onLink={(url) => { setWindow(null); void add(set.addLink(url)); }} /></Dialog>}
    </div>
  );
}
