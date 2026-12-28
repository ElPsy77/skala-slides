/** Набор песен, которые готовят к презентации. У каждой есть запись, готовый текст или то и другое.
 *  Что к чему относится, решает человек: по порядку файлов и по именам программа ничего сама не соединяет, только предлагает.
 *  Функции меняют черновик immer. */

import { compareOnce } from "./check";
import { isLanguage, type Language } from "./languages";
import { draftToText, parseLyrics } from "./lyrics";
import { titleFromFile } from "./names";
import { readAudio, readWords, uid } from "./project";
import { applyReview, doubts, readReview, type Review, reviewFromDraft, reviewFromSong, reviewToDraft, timeline } from "./review";
import { draftFromWords } from "./song";
import { normalize } from "./text";
import type { Project, Song, SongAudio, Word } from "./types";

export interface SetItem {
  id: string;
  /** Название, которое дал человек. Пусто: возьмём из текста или из имени файла. */
  title: string;
  /** Имя файла, который ещё копируется. */
  copying?: string;
  audio?: SongAudio;
  /** Готовый текст, как его дал человек. */
  text?: string;
  textFile?: string;
  /** Запись прикладывают к песне, которая уже есть в презентации. Текст той песни живёт в презентации, там его могут править,
   *  пока запись слушается. Здесь он лежит на случай, если песню удалят. */
  song?: string;
  /** Похоже на несколько песен, но человек сказал, что это одна. */
  whole?: boolean;
  /** На каком языке слушать и отделять ли голос: ответ человека. */
  language?: Language;
  separate?: boolean;
  /** Задание на сервере. По нему слушать продолжают и после закрытия страницы. */
  job?: string;
  words?: Word[];
  /** Черновик проверки, если песню уже открывали. */
  review?: Review;
  /** Человек проверил песню. */
  checked?: boolean;
  problem?: string;
}

/** copy: копируется. wait: запись ждёт ответа о языке. listen: программа слушает. ready: можно проверять. empty: нет ни записи, ни текста. */
export type Step = "copy" | "wait" | "listen" | "ready" | "empty";

export const fromAudio = (audio: SongAudio): SetItem => ({ id: uid(), title: "", audio });
export const fromText = (text: string, { file = "" } = {}): SetItem => ({ id: uid(), title: "", text, ...(file && { textFile: file }) });

/** К песне из презентации приложат запись song. */
export const forSong = (song: Song): SetItem => ({ ...fromText(draftToText(reviewToDraft(reviewFromSong(song)))), title: song.title, song: song.id });
/** Песня презентации, к которой прикладывают запись. Нет её: удалили, и в наборе это обычная песня. */
export const songFor = (x: SetItem, p: Partial<Pick<Project, "songs">>): Song | undefined => (x.song ? p.songs?.find((s) => s.id === x.song) : undefined);

export function stepOf(x: SetItem): Step {
  if (x.copying) return "copy";
  if (x.job) return "listen";
  // Запись не далась, а текст есть: слайды из него сделать можно. Если они уже не сделаны.
  if (x.audio && !x.words && !(x.problem && x.text?.trim() && !x.song)) return "wait";
  return x.words || x.review || x.text?.trim() ? "ready" : "empty";
}

export const titleOf = (x: SetItem): string => x.title.trim() || (x.text && parseLyrics(x.text).title) || titleFromFile(x.textFile ?? "") || titleFromFile(x.audio?.name ?? "");

/** Текст песни вместе с правками, которые человек сделал на проверке. */
export const textOf = (x: SetItem): string => (x.text !== undefined && x.review ? draftToText(reviewToDraft(x.review)) : (x.text ?? ""));

type Rules = Pick<Project, "maxChars"> & Partial<Pick<Project, "songs">>;

const made = new WeakMap<SetItem, { song: Song | undefined; review: Review }>();
/** Черновик проверки. Есть готовый текст: на слайды пойдёт он, а услышанное нужно только для сверки. null: песню ещё не слушали. */
export function reviewOf(x: SetItem, rules: Rules): Review | null {
  if (x.review) return x.review;
  if (stepOf(x) !== "ready") return null;
  const song = songFor(x, rules);
  const was = made.get(x);
  if (was && was.song === song) return was.review;
  const heard = { ...(x.audio && { audio: x.audio }), ...(x.words && { words: x.words }) };
  const extra = { title: titleOf(x), ...heard };
  const review = song ? { ...reviewFromSong(song), ...heard, given: true }
    : x.text?.trim() ? reviewFromDraft(parseLyrics(x.text), { ...extra, given: true })
    : reviewFromDraft(draftFromWords(x.words ?? [], rules.maxChars), extra);
  made.set(x, { song, review });
  return review;
}

export interface ToCheck {
  /** Сколько мест ждут решения. */
  open: number;
  /** Сколько строк расслышано иначе, но неуверенно. */
  unsure: number;
  /** Похоже, запись от другой песни. */
  stranger: boolean;
}
const counted = new WeakMap<Review, ToCheck>();
export function leftIn(r: Review): ToCheck {
  let n = counted.get(r);
  if (!n) {
    if (!r.words) n = { open: 0, unsure: 0, stranger: false };
    else if (r.given) {
      const c = compareOnce(r);
      n = { open: c.open, unsure: c.parts.flatMap((p) => p.rows).filter((x) => x.state === "unsure").length, stranger: c.stranger };
    } else n = { open: doubts(r, timeline(r)).length, unsure: 0, stranger: false };
    counted.set(r, n);
  }
  return n;
}
export function toCheck(x: SetItem, rules: Rules): ToCheck {
  const r = reviewOf(x, rules);
  return r ? leftIn(r) : { open: 0, unsure: 0, stranger: false };
}

// --- что к чему относится ------------------------------------------------------------------

const baseName = (file: string) => normalize(file.replace(/\.[a-z0-9]{2,5}$/i, "")).replace(/^\d{1,2} (?=\S)/, "");

/** Записи и тексты с одинаковыми именами файлов. Это повод спросить, а не соединить. */
export function twins(items: SetItem[]): { audio: string; text: string }[] {
  const songs = items.filter((x) => x.audio && !x.text);
  return items.flatMap((t) => {
    const name = t.text && !t.audio && t.textFile ? baseName(t.textFile) : "";
    const same = name ? songs.filter((a) => baseName(a.audio!.name) === name) : [];
    return same.length === 1 ? [{ audio: same[0]!.id, text: t.id }] : [];
  });
}

const get = (items: SetItem[], id: string) => items.find((x) => x.id === id);

/** Программа дослушала запись. Текст человека остаётся со всеми правками и решениями: новые слова нужны только для сверки. */
export function heard(x: SetItem, words: Word[]): void {
  x.words = words;
  delete x.job;
  delete x.problem;
  delete x.checked;
  if (x.review && x.text?.trim()) x.review = withRecord(x.review, x);
  else delete x.review;
}

/** Правки человека идут за его текстом, к какой бы записи тот ни относился. */
const withRecord = (r: Review, x: Pick<SetItem, "audio" | "words">): Review => {
  const { audio: _audio, words: _words, ...text } = r;
  return { ...text, ...(x.audio && { audio: x.audio }), ...(x.words && { words: x.words }), given: true };
};

/** Источник сменился: проверять нужно заново. Услышанные слова остаются, второй раз слушать запись незачем. */
function afresh(x: SetItem): void {
  delete x.review;
  delete x.checked;
  delete x.problem;
}

/** Текст второй песни переходит к записи первой. Прежний её текст не пропадает, а остаётся отдельной песней. */
export function join(items: SetItem[], audio: string, text: string): void {
  const [a, t] = [get(items, audio), get(items, text)];
  if (!a || !t || a === t || t.text === undefined) return;
  const was = { text: a.text, textFile: a.textFile, review: a.review };
  const { review } = t;
  giveText(a, t.text, t.textFile);
  if (review) a.review = withRecord(review, a);
  a.title ||= t.title;
  if (was.text !== undefined) {
    giveText(t, was.text, was.textFile);
    if (was.review) t.review = withRecord(was.review, t);
    t.title = "";
  } else remove(items, text);
}

export function giveText(x: SetItem, text: string, file?: string): void {
  x.text = text;
  if (file) x.textFile = file;
  else delete x.textFile;
  afresh(x);
}

/** Текст снова становится отдельной песней. */
export function split(items: SetItem[], id: string): void {
  const a = get(items, id);
  if (!a?.audio || a.text === undefined) return;
  const t = fromText(a.text, { ...(a.textFile && { file: a.textFile }) });
  if (a.review) t.review = withRecord(a.review, t);
  items.splice(items.indexOf(a) + 1, 0, t);
  delete a.text;
  delete a.textFile;
  afresh(a);
}

export function move(items: SetItem[], from: number, to: number): void {
  if (items[from] && to >= 0 && to < items.length) items.splice(to, 0, ...items.splice(from, 1));
}

export function remove(items: SetItem[], id: string): void {
  const i = items.findIndex((x) => x.id === id);
  if (i >= 0) items.splice(i, 1);
}

/** Готовые песни набора становятся песнями презентации, в том же порядке. after: после какой поставить; null: в конец.
 *  Запись к песне, которая там уже есть, ложится в неё: ни места, ни текста это не меняет. */
export function addAll(p: Project, items: SetItem[], after: string | null): string[] {
  let last = after;
  return items.flatMap((x) => {
    const r = reviewOf(x, p);
    if (!r) return [];
    const id = applyReview(p, r, { after: last, open: leftIn(r).open });
    if (!r.song) last = id;
    return [id];
  });
}

// --- чтение незаконченного набора ----------------------------------------------------------------

const text = (v: unknown) => (typeof v === "string" ? v : undefined);

export function readSet(data: unknown): SetItem[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((v): SetItem[] => {
    const x = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    if (typeof x.id !== "string") return [];
    const [audio, words, review, copying] = [readAudio(x.audio), readWords(x.words), readReview(x.review), text(x.copying)];
    // Файл живёт только в открытой странице: закрыли её посреди копирования, и продолжить нечем.
    const problem = copying ? `Файл «${copying}» не успел скопироваться. Добавьте его ещё раз.` : text(x.problem);
    const item: SetItem = {
      id: x.id, title: text(x.title) ?? "",
      ...(audio && { audio }), ...(text(x.text) !== undefined && { text: text(x.text)! }), ...(text(x.textFile) && { textFile: text(x.textFile)! }),
      ...(text(x.song) && { song: text(x.song)! }), ...(isLanguage(x.language) && { language: x.language }), ...(x.separate === true && { separate: true }),
      ...(audio && text(x.job) && { job: text(x.job)! }), ...(words.length > 0 && { words }), ...(review && { review }),
      ...(x.checked === true && { checked: true }), ...(x.whole === true && { whole: true }), ...(problem && { problem }),
    };
    return item.audio || item.text !== undefined || item.review || item.problem ? [item] : [];
  });
}
