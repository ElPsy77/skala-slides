import { ArrowLeft, AudioLines, FileAudio, Link2, X } from "lucide-react";
import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import { parseLyrics } from "../core/lyrics";
import { titleFromFile } from "../core/names";
import { applyReview, readReview, type Review, reviewFromDraft, reviewFromSong } from "../core/review";
import { draftFromWords } from "../core/song";
import { decodeText } from "../core/text";
import type { SongAudio } from "../core/types";
import { api, ApiError, errorText, finish, type Heard, isAbort, type Job, type Status } from "../state/api";
import { deckOf, useEditor } from "../state/editor";
import { toast } from "../state/toasts";
import { Button, IconButton, Switch } from "./bits";
import { AUDIO_ACCEPT, kindOf } from "./files";
import { ReviewScreen } from "./Review";
import "./song.css";
import { clock, slides } from "./words";

const LANGUAGES: [string, string][] = [["auto", "Определить сам"], ["ru", "Русский"], ["kk", "Казахский"], ["ru-kk", "Русский и казахский"], ["en", "Английский"], ["ru-en", "Русский и английский"]];
const STAGES: Record<string, string> = { upload: "Копирую запись", download: "Скачиваю запись", decode: "Открываю запись", vocals: "Отделяю голос от музыки", listen: "Слушаю слова" };

const memoryKey = (project: string) => `skala:review:${project}`;
function remembered(project: string): Review | null {
  try {
    return readReview(JSON.parse(localStorage.getItem(memoryKey(project)) ?? "null"));
  } catch {
    return null;
  }
}

interface Work {
  stage: string;
  progress: number;
  name: string;
}

export function AddSong({ start, onClose }: { start: { file?: File; song?: string }; onClose: () => void }) {
  const project = useEditor((s) => s.project)!;
  const [review, setReview] = useState<Review | null>(() => {
    const song = project.songs.find((s) => s.id === start.song);
    return song ? reviewFromSong(song) : null;
  });
  const [draft, setDraft] = useState(() => (start.song ? null : remembered(project.id)));
  const [work, setWork] = useState<Work | null>(null);
  const [audio, setAudio] = useState<SongAudio | null>(null);
  const [problem, setProblem] = useState<{ text: string; separate?: boolean } | null>(null);
  const [language, setLanguage] = useState("auto");
  const [separate, setSeparate] = useState(false);
  const [link, setLink] = useState("");
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const stop = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void api.status().then(setStatus, () => {});
    return () => stop.current?.abort();
  }, []);

  const step = (name: string) => (j: Job<unknown>) => setWork({ stage: j.stage || "decode", progress: j.progress, name });

  const listen = async (a: SongAudio, signal: AbortSignal, apart: boolean) => {
    setAudio(a);
    const job = await api.transcribe(a.id, language, apart);
    const { words } = await finish<Heard>(job, step(a.name), signal);
    const own = { id: a.id, name: a.name, duration: a.duration };
    setReview(reviewFromDraft(draftFromWords(words, useEditor.getState().project!.maxChars), { audio: own, words, title: titleFromFile(a.name) }));
  };
  const run = async (name: string, stage: string, job: (signal: AbortSignal) => Promise<void>, apart = separate) => {
    const c = new AbortController();
    stop.current = c;
    setProblem(null);
    setWork({ stage, progress: 0, name });
    try {
      await job(c.signal);
    } catch (e) {
      if (!isAbort(e)) setProblem({ text: errorText(e), separate: e instanceof ApiError && /голос/i.test(e.message) && !apart });
    }
    setWork(null);
  };

  const fromFile = useCallback(async (file: File) => {
    const kind = kindOf(file);
    if (kind === "text") {
      const lyrics = parseLyrics(decodeText(new Uint8Array(await file.arrayBuffer())));
      return setReview(reviewFromDraft(lyrics, { title: lyrics.title ?? titleFromFile(file.name) }));
    }
    if (kind !== "audio") return setProblem({ text: "Это не запись. Подойдут MP3, WAV, M4A, OGG, FLAC, AAC, WMA и видео MP4 со звуком." });
    await run(file.name, "upload", async (signal) => listen(await api.addAudio(file, signal), signal, separate));
  }, [separate, language]);
  const fromLink = () => run(link, "download", async (signal) => {
    const job = await api.audioByLink(link.trim());
    await listen(await finish<SongAudio>(job, step(link), signal), signal, separate);
  });
  const again = (apart: boolean) => {
    if (apart) setSeparate(true);
    void run(audio!.name, "decode", (signal) => listen(audio!, signal, apart), apart);
  };

  const begun = useRef(false);
  useEffect(() => {
    if (start.file && !begun.current) void fromFile(start.file);
    begun.current = true;
  }, []);

  const remember = useCallback((r: Review) => {
    if (r.song) return;
    try {
      localStorage.setItem(memoryKey(project.id), JSON.stringify(r));
    } catch {
      // Не страшно: черновик нужен только на случай закрытой вкладки.
    }
  }, [project.id]);
  useEffect(() => {
    if (review) remember(review);
  }, [!!review]);
  const forget = () => {
    localStorage.removeItem(memoryKey(project.id));
    setDraft(null);
  };

  const done = (r: Review) => {
    const { edit, select } = useEditor.getState();
    const id = edit((p) => applyReview(p, r));
    const own = deckOf(useEditor.getState().project!).filter((s) => s.type === "lyrics" && s.songId === id);
    if (own[0] && !r.song) select(own[0].key);
    if (!r.song) forget();
    toast(r.song ? "Слайды обновлены" : `Готово: ${slides(own.length)}`);
    onClose();
  };

  if (review) {
    const more = review.audio && status?.asr?.ready;
    return (
      <div className="song-screen">
        <ReviewScreen
          key={review.parts[0]?.id ?? "empty"} start={review} onChange={remember} onDone={done}
          onBack={() => { if (review.song) return onClose(); setDraft(remembered(project.id)); setReview(null); }}
          {...(more && !review.song && { onAgain: () => { setAudio(review.audio!); setDraft(remembered(project.id)); setReview(null); } })}
        />
      </div>
    );
  }

  const ready = status?.asr?.ready;
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files[0];
    if (file) void fromFile(file);
  };
  return (
    <div className="song-screen" role="dialog" aria-label="Новая песня">
      <header className="top">
        <IconButton label="Закрыть" onClick={onClose}><ArrowLeft size={18} /></IconButton>
        <h2 className="grow">Новая песня</h2>
      </header>
      {work ? (
        <div className="work">
          <AudioLines size={36} strokeWidth={1.5} />
          <h2>{STAGES[work.stage] ?? "Готовлю запись"}</h2>
          <p className="muted">{work.name}</p>
          <div className="progress" role="progressbar" aria-valuenow={Math.round(work.progress * 100)} aria-label={STAGES[work.stage]}><i style={{ width: `${Math.max(2, work.progress * 100)}%` }} /></div>
          <p className="muted small">Запись остаётся {status?.remote ? "там, где работает программа" : "на этом компьютере"}. {status?.asr?.device === "cpu" && "Без видеокарты песня распознаётся около полуминуты."}</p>
          <Button onClick={() => stop.current?.abort()}><X size={16} />Отменить</Button>
        </div>
      ) : (
        <div className="choose scroll">
          {draft && (
            <p className="notice">
              <span className="grow">Есть непроверенная песня{draft.title ? ` «${draft.title}»` : ""}. Можно продолжить с того же места.</span>
              <Button onClick={() => setReview(draft)}>Продолжить</Button>
              <Button kind="quiet" onClick={forget}>Удалить</Button>
            </p>
          )}
          {problem && (
            <p className="notice bad" role="alert">
              <span className="grow">{problem.text}</span>
              {problem.separate && audio && status?.asr?.canSeparate && <Button onClick={() => again(true)}>Отделить голос и попробовать снова</Button>}
            </p>
          )}
          <section>
            <h3>Из записи</h3>
            <input ref={picker} type="file" hidden accept={AUDIO_ACCEPT} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void fromFile(f); }} />
            <button
              type="button" className={`zone ${over ? "over" : ""}`} disabled={ready === false} onClick={() => picker.current!.click()}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
            >
              <FileAudio size={30} strokeWidth={1.5} />
              <strong>Выберите файл или перетащите его сюда</strong>
              <span className="muted">MP3, WAV, M4A, OGG, FLAC, WMA или видео. Слова программа услышит сама.</span>
            </button>
            {ready === false && <p className="warn">Распознавание не установлено. Запустите файл «install» в папке программы, а пока можно вставить готовый текст.</p>}
            {audio && (
              <p className="notice">
                <span className="grow">{audio.name}, {clock(audio.duration)}</span>
                <Button kind="primary" onClick={() => again(separate)}>Распознать заново</Button>
              </p>
            )}
            <form className="by-link" onSubmit={(e) => { e.preventDefault(); if (link.trim()) void fromLink(); }}>
              <label className="visually-hidden" htmlFor="link">Ссылка на аудиофайл</label>
              <input id="link" className="input" value={link} placeholder="Или ссылка на аудиофайл" inputMode="url" onChange={(e) => setLink(e.target.value)} />
              <Button type="submit" disabled={!link.trim() || ready === false}><Link2 size={16} />Скачать и распознать</Button>
            </form>
            <p className="muted small">Подойдёт прямая ссылка на файл, Google Диск, Яндекс Диск или Dropbox с открытым доступом. С YouTube и музыкальных сервисов скачивать нельзя.</p>
            <div className="options">
              <label className="field"><span className="label">Язык песни</span>
                <select className="select" value={language} onChange={(e) => setLanguage(e.target.value)}>{LANGUAGES.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select>
              </label>
              {status?.asr?.canSeparate && (
                <div>
                  <Switch label="Сначала отделить голос от музыки" checked={separate} onChange={setSeparate} />
                  <p className="muted small">Помогает, когда музыка громче голоса. {status.asr.device === "cpu" ? "Без видеокарты это ещё около двух минут." : "Займёт немного дольше."}</p>
                </div>
              )}
            </div>
          </section>
          <section>
            <h3>Из готового текста</h3>
            <textarea className="paste scroll" value={text} aria-label="Текст песни" placeholder={"1 куплет\nВставьте сюда текст песни.\n\nПрипев\nПустая строка отделяет части."} onChange={(e) => setText(e.target.value)} />
            <Button kind="primary" disabled={!text.trim()} onClick={() => { const lyrics = parseLyrics(text); setReview(reviewFromDraft(lyrics, { title: lyrics.title ?? "" })); }}>Разложить на части</Button>
          </section>
        </div>
      )}
    </div>
  );
}
