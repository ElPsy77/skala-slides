/** Набор песен в работе: копирование файлов, очередь распознавания, продолжение после закрытой страницы. Правила самого набора в core/set.ts.
 *
 *  Очередь живёт на сервере, а здесь у песни записан номер её задания. Поэтому можно закрыть этот экран, уйти к другой презентации
 *  или закрыть вкладку: сервер дослушает, а страница потом заберёт готовое. Слушать начинает только listen(), и зовёт его только
 *  кнопка «Распознать» в окне с вопросом о языке. */
import { produce } from "immer";
import { create } from "zustand";
import type { Language } from "../core/languages";
import { uid } from "../core/project";
import { readReview, type Review } from "../core/review";
import { fromText, giveText, readSet, remove, type SetItem, stepOf } from "../core/set";
import { decodeText } from "../core/text";
import type { SongAudio, Word } from "../core/types";
import { api, ApiError, errorText, finish, type Heard, isAbort, type Job } from "./api";
import { kindOf } from "./files";

export interface Live {
  stage: string;
  progress: number;
  /** Ждёт своей очереди. */
  queued: boolean;
}
export interface Ask {
  id: string;
  language: Language;
  separate: boolean;
}

interface SetState {
  project: string;
  items: SetItem[];
  /** Ход копирования и распознавания каждой песни. */
  live: Record<string, Live>;
  /** Что не получилось добавить и почему. */
  notes: string[];
  open: (project: string) => void;
  close: () => void;
  change: (f: (items: SetItem[]) => void) => void;
  /** Черновик проверки меняется с каждой буквой, поэтому на диск уходит с задержкой. */
  draft: (id: string, review: Review) => void;
  /** to: песня, которой не хватает записи или текста. Без неё каждый файл станет отдельной песней. */
  addFiles: (files: File[], to?: string) => Promise<string[]>;
  addLink: (url: string, to?: string) => Promise<string[]>;
  addText: (text: string) => string;
  listen: (asks: Ask[]) => Promise<void>;
  stop: (id: string) => void;
  stopAll: () => void;
  remove: (id: string) => void;
  save: () => void;
}

export const setKey = (project: string) => `skala:set:${project}`;
/** Здесь версия 1.2.1 держала единственную непроверенную песню. */
const oldKey = (project: string) => `skala:review:${project}`;

function read(project: string): SetItem[] {
  try {
    const items = readSet(JSON.parse(localStorage.getItem(setKey(project)) ?? "[]"));
    const r = readReview(JSON.parse(localStorage.getItem(oldKey(project)) ?? "null"));
    return r ? [...items, { id: uid(), title: r.title, review: r, ...(r.audio && { audio: r.audio }), ...(r.words && { words: r.words }) }] : items;
  } catch {
    return [];
  }
}

const LOST = "Программа перезапускалась и не дослушала эту запись. Нажмите «Распознать» ещё раз.";

/** Кого сейчас копируем или слушаем. */
const stops = new Map<string, AbortController>();
const downloads = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let line: Promise<unknown> = Promise.resolve();

export const useSet = create<SetState>()((set, get) => {
  const find = (id: string) => get().items.find((x) => x.id === id);

  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const { project, items } = get();
    if (!project) return;
    try {
      if (items.length) localStorage.setItem(setKey(project), JSON.stringify(items));
      else localStorage.removeItem(setKey(project));
      localStorage.removeItem(oldKey(project));
    } catch {
      // Место в браузере кончилось: набор живёт, пока открыта страница.
    }
  };
  const change = (f: (items: SetItem[]) => void) => {
    set((s) => ({ items: produce(s.items, (d) => void f(d as SetItem[])) }));
    save();
  };
  const put = (id: string, f: (x: SetItem) => void) => change((d) => { const x = d.find((i) => i.id === id); if (x) f(x); });

  const begin = (id: string, live: Live) => {
    const c = new AbortController();
    stops.set(id, c);
    set((s) => ({ live: { ...s.live, [id]: live } }));
    return c.signal;
  };
  const step = (id: string, j: Job<unknown>) => set((s) => (s.live[id] ? { live: { ...s.live, [id]: { stage: j.stage || s.live[id].stage, progress: j.progress, queued: j.status === "queued" } } } : s));
  const end = (id: string, signal: AbortSignal) => {
    if (stops.get(id)?.signal !== signal) return; // эту песню уже начали заново
    stops.delete(id);
    downloads.delete(id);
    set((s) => ({ live: Object.fromEntries(Object.entries(s.live).filter(([k]) => k !== id)) }));
  };

  /** Копирует запись в папку данных. Возвращает, что пошло не так. */
  async function copy(id: string, name: string, stage: string, take: (signal: AbortSignal) => Promise<SongAudio>): Promise<string> {
    if (!find(id)?.copying) return ""; // убрали, пока ждала очереди
    const signal = begin(id, { stage, progress: 0, queued: false });
    let problem = "";
    try {
      const a = await take(signal);
      if (!signal.aborted) put(id, (x) => {
        x.audio = { id: a.id, name: a.name, duration: a.duration };
        delete x.copying;
        delete x.words;
      });
    } catch (e) {
      if (!signal.aborted) {
        problem = isAbort(e) ? "" : `«${name}»: ${errorText(e)}`;
        put(id, (x) => void delete x.copying);
        change((d) => { const x = d.find((i) => i.id === id); if (x && stepOf(x) === "empty") remove(d, id); });
      }
    }
    end(id, signal);
    return problem;
  }
  /** Копирует по одной: большие записи не толкаются ни в памяти, ни на диске. */
  const inLine = <T>(work: () => Promise<T>): Promise<T> => {
    const own = line.then(work);
    line = own.catch(() => {});
    return own;
  };

  /** Программа могла дослушать песню и закрыться раньше, чем страница забрала слова. Тогда они лежат рядом с записью. */
  async function hear(id: string, first: Job<Heard> | string, signal: AbortSignal): Promise<Word[]> {
    try {
      const job = typeof first === "string" ? await api.job<Heard>(first) : first;
      return (await finish<Heard>(job, (j) => step(id, j), signal)).words;
    } catch (e) {
      const x = find(id);
      const kept = e instanceof ApiError && e.status === 404 && x?.audio ? await api.heard(x.audio.id).catch(() => null) : null;
      if (kept?.language !== x?.language || kept?.separate !== !!x?.separate) throw e;
      return kept.words;
    }
  }

  async function watch(id: string, first: Job<Heard> | string): Promise<void> {
    const signal = begin(id, { stage: "", progress: 0, queued: true });
    try {
      const words = await hear(id, first, signal);
      put(id, (x) => {
        x.words = words;
        delete x.job;
        delete x.problem;
        delete x.checked;
        // К песне из презентации приложили запись: её текст остаётся, слова нужны только для сверки.
        if (x.review?.song) Object.assign(x.review, { audio: x.audio, words, given: true });
        else delete x.review;
      });
    } catch (e) {
      if (!signal.aborted) put(id, (x) => {
        delete x.job;
        if (!isAbort(e)) x.problem = e instanceof ApiError && e.status === 404 ? LOST : errorText(e);
      });
    }
    end(id, signal);
  }

  /** Уходим от этого набора. Задания на сервере идут дальше: вернёмся и заберём. */
  const leave = () => {
    if (timer) save();
    for (const c of stops.values()) c.abort();
    stops.clear();
    downloads.clear();
  };

  window.addEventListener("pagehide", save);

  return {
    project: "", items: [], live: {}, notes: [],
    open: (project) => {
      if (timer) save();
      const saved = read(project);
      if (project === get().project && saved.length) return;
      leave();
      set({ project, items: saved, live: {}, notes: [] });
      for (const x of saved) if (x.job) void watch(x.id, x.job);
    },
    close: () => {
      leave();
      set({ project: "", items: [], live: {}, notes: [] });
    },
    change, save,
    draft: (id, review) => {
      set((s) => ({ items: s.items.map((x) => (x.id === id ? { ...x, title: review.title, review } : x)) }));
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    },
    addText: (text) => {
      const x = fromText(text);
      change((d) => void d.push(x));
      return x.id;
    },
    addFiles: async (files, to) => {
      set({ notes: [] });
      const work: Promise<string>[] = [];
      const ids: string[] = [];
      for (const f of files) {
        const kind = kindOf(f);
        if (kind === "audio") {
          const id = to ?? uid();
          if (to) put(to, (x) => void (x.copying = f.name));
          else change((d) => void d.push({ id, title: "", copying: f.name }));
          ids.push(id);
          work.push(inLine(() => copy(id, f.name, "upload", (signal) => api.addAudio(f, signal))));
        } else if (kind === "text") {
          const text = decodeText(new Uint8Array(await f.arrayBuffer()));
          if (!text.trim()) work.push(Promise.resolve(`«${f.name}»: в файле нет текста.`));
          else if (to) put(to, (x) => giveText(x, text, f.name));
          else {
            const x = fromText(text, { file: f.name });
            change((d) => void d.push(x));
            ids.push(x.id);
          }
        } else work.push(Promise.resolve(kind === "deck" ? `«${f.name}»: презентацию откройте на главной странице.` : `«${f.name}» не подойдёт: нужна запись песни (MP3, WAV, M4A…) или текст в файле TXT.`));
      }
      const notes = (await Promise.all(work)).filter(Boolean);
      if (notes.length) set({ notes });
      return ids.filter((id) => find(id));
    },
    addLink: async (url, to) => {
      set({ notes: [] });
      const id = to ?? uid();
      if (to) put(to, (x) => void (x.copying = url));
      else change((d) => void d.push({ id, title: "", copying: url }));
      const problem = await copy(id, url, "download", async (signal) => {
        const job = await api.audioByLink(url);
        downloads.set(id, job.id);
        return finish<SongAudio>(job, (j) => step(id, j), signal);
      });
      if (problem) set({ notes: [problem] });
      return find(id) ? [id] : [];
    },
    listen: async (asks) => {
      const { project } = get();
      for (const { id, language, separate } of asks) {
        const x = find(id);
        if (!x?.audio || x.job) continue;
        put(id, (d) => {
          d.language = language;
          if (separate) d.separate = true;
          else delete d.separate;
          delete d.problem;
        });
        try {
          const job = await api.transcribe(x.audio.id, language, separate);
          if (get().project !== project) return void api.cancel(job.id).catch(() => {});
          put(id, (d) => void (d.job = job.id));
          void watch(id, job);
        } catch (e) {
          put(id, (d) => void (d.problem = errorText(e)));
        }
      }
    },
    stop: (id) => {
      const job = find(id)?.job ?? downloads.get(id);
      stops.get(id)?.abort();
      if (job) void api.cancel(job).catch(() => {});
      put(id, (x) => {
        delete x.job;
        delete x.copying;
      });
      change((d) => { const x = d.find((i) => i.id === id); if (x && stepOf(x) === "empty") remove(d, id); });
    },
    stopAll: () => {
      // С конца: иначе сервер успевал бы взяться за следующую.
      for (const x of [...get().items].reverse()) if (x.job || x.copying) get().stop(x.id);
    },
    remove: (id) => {
      if (find(id)?.job || stops.has(id)) get().stop(id);
      change((d) => remove(d, id));
    },
  };
});
