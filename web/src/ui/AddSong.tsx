import { ArrowLeft, AudioLines, FileAudio, Link2, X } from "lucide-react";
import { type DragEvent, useCallback, useEffect, useRef, useState } from "react";
import { type Language, languageNote } from "../core/languages";
import { parseLyrics } from "../core/lyrics";
import { titleFromFile } from "../core/names";
import { applyReview, readReview, type Review, reviewFromDraft, reviewFromSong } from "../core/review";
import { draftFromWords } from "../core/song";
import { decodeText } from "../core/text";
import type { SongAudio } from "../core/types";
import { api, ApiError, errorText, finish, type Heard, isAbort, type Job, type Status } from "../state/api";
import { deckOf, useEditor } from "../state/editor";
import { useMarkDoing } from "../state/leaving";
import { toast } from "../state/toasts";
import { Button, IconButton } from "./bits";
import { AUDIO_ACCEPT, kindOf } from "./files";
import { LanguageDialog } from "./Language";
import { ReviewScreen } from "./Review";
import { ModelNotice } from "./Setup";
import "./song.css";
import { clock, slides } from "./words";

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
  /** Известен, когда запись уже слушают. */
  language?: Language;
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
  const [asking, setAsking] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [link, setLink] = useState("");
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const stop = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const look = useCallback(() => {
    api.status().then((s) => { setStatus(s); if (s.asr === null) setTimeout(look, 700); }, () => {});
  }, []);
  useEffect(() => {
    look();
    return () => stop.current?.abort();
  }, []);
  useMarkDoing("song", !!work);

  const run = async (first: Work, job: (signal: AbortSignal, step: (j: Job<unknown>) => void) => Promise<void>) => {
    const c = new AbortController();
    stop.current = c;
    setProblem(null);
    setAsking(false);
    setWork(first);
    try {
      await job(c.signal, (j) => setWork({ ...first, stage: j.stage || first.stage, progress: j.progress }));
    } catch (e) {
      if (!isAbort(e)) setProblem({ text: errorText(e), separate: e instanceof ApiError && /голос/i.test(e.message) && !separate });
    }
    setWork(null);
  };

  /** Запись на месте. Слушать её начинаем только после ответа о языке. */
  const accept = (a: SongAudio) => {
    setAudio(a);
    setSeparate(false);
    setAsking(true);
  };
  const listen = (a: SongAudio, language: Language) => run({ name: a.name, stage: "decode", progress: 0, language }, async (signal, step) => {
    const { words } = await finish<Heard>(await api.transcribe(a.id, language, separate), step, signal);
    const own = { id: a.id, name: a.name, duration: a.duration };
    setReview(reviewFromDraft(draftFromWords(words, useEditor.getState().project!.maxChars), { audio: own, words, title: titleFromFile(a.name) }));
  });

  const fromFile = async (file: File) => {
    const kind = kindOf(file);
    if (kind === "text") {
      const lyrics = parseLyrics(decodeText(new Uint8Array(await file.arrayBuffer())));
      return setReview(reviewFromDraft(lyrics, { title: lyrics.title ?? titleFromFile(file.name) }));
    }
    if (kind !== "audio") return setProblem({ text: "Это не запись. Подойдут MP3, WAV, M4A, OGG, FLAC, AAC, WMA и видео MP4 со звуком." });
    await run({ name: file.name, stage: "upload", progress: 0 }, async (signal) => accept(await api.addAudio(file, signal)));
  };
  const fromLink = () => run({ name: link, stage: "download", progress: 0 }, async (signal, step) => accept(await finish<SongAudio>(await api.audioByLink(link.trim()), step, signal)));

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
          {...(more && !review.song && { onAgain: () => { setDraft(remembered(project.id)); setReview(null); accept(review.audio!); } })}
        />
      </div>
    );
  }

  const ready = status?.asr?.ready;
  const hover = (e: DragEvent) => {
    e.preventDefault(); // и dragenter, и dragover: почему оба, сказано в Home.tsx
    setOver(true);
  };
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
          {work.language && <p className="muted">{languageNote(work.language)}</p>}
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
              {problem.separate && audio && status?.asr?.canSeparate && <Button onClick={() => { setSeparate(true); setAsking(true); }}>Отделить голос и попробовать снова</Button>}
            </p>
          )}
          <section>
            <h3>Из записи</h3>
            <input ref={picker} type="file" hidden accept={AUDIO_ACCEPT} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void fromFile(f); }} />
            <button
              type="button" className={`zone ${over ? "over" : ""}`} disabled={ready === false} onClick={() => picker.current!.click()}
              onDragEnter={hover} onDragOver={hover} onDragLeave={() => setOver(false)} onDrop={drop}
            >
              <FileAudio size={30} strokeWidth={1.5} />
              <strong>Выберите файл или перетащите его сюда</strong>
              <span className="muted">MP3, WAV, M4A, OGG, FLAC, WMA или видео. Слова программа услышит сама.</span>
            </button>
            {status && <ModelNotice status={status} onReady={look}>А пока можно вставить готовый текст.</ModelNotice>}
            {audio && (
              <p className="notice">
                <span className="grow">{audio.name}, {clock(audio.duration)}</span>
                <Button kind="primary" disabled={ready === false} onClick={() => setAsking(true)}>Распознать</Button>
              </p>
            )}
            <form className="by-link" onSubmit={(e) => { e.preventDefault(); if (link.trim()) void fromLink(); }}>
              <label className="visually-hidden" htmlFor="link">Ссылка на аудиофайл</label>
              <input id="link" className="input" value={link} placeholder="Или ссылка на аудиофайл" inputMode="url" onChange={(e) => setLink(e.target.value)} />
              <Button type="submit" disabled={!link.trim() || ready === false}><Link2 size={16} />Скачать</Button>
            </form>
            <p className="muted small">Подойдёт прямая ссылка на файл, Google Диск, Яндекс Диск или Dropbox с открытым доступом. С YouTube и музыкальных сервисов скачивать нельзя.</p>
          </section>
          <section>
            <h3>Из готового текста</h3>
            <textarea className="paste scroll" value={text} aria-label="Текст песни" placeholder={"1 куплет\nВставьте сюда текст песни.\n\nПрипев\nПустая строка отделяет части."} onChange={(e) => setText(e.target.value)} />
            <Button kind="primary" disabled={!text.trim()} onClick={() => { const lyrics = parseLyrics(text); setReview(reviewFromDraft(lyrics, { title: lyrics.title ?? "" })); }}>Разложить на части</Button>
          </section>
        </div>
      )}
      {asking && audio && !work && ready !== false && (
        <LanguageDialog
          audio={audio} separate={separate} slow={status?.asr?.device === "cpu"} {...(status?.asr?.canSeparate && { onSeparate: setSeparate })}
          onBack={() => setAsking(false)} onOther={() => picker.current!.click()} onStart={(l) => void listen(audio, l)}
        />
      )}
    </div>
  );
}
