import type { ReadSlide } from "../core/fromSlides";
import type { Project, SongAudio, Style, Word } from "../core/types";
import { desktop } from "./desktop";

export class ApiError extends Error {
  readonly status: number;
  readonly data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
  /** Сервер закрыт или связь пропала: правки ждут в браузере. */
  get offline() {
    return this.status === 0;
  }
}

export const NOT_RUNNING = desktop
  ? "Программа не отвечает. Закройте её и откройте снова: правки сохранены и никуда не денутся."
  : "Программа не отвечает. Запустите её снова файлом «start»: правки сохранены в браузере и никуда не денутся.";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(NOT_RUNNING, 0);
  }
  if (r.status === 204) return undefined as T;
  const data = (r.headers.get("content-type") ?? "").includes("json") ? await r.json().catch(() => ({})) : {};
  if (!r.ok) throw new ApiError(data.error ?? "Программа ответила ошибкой. Попробуйте ещё раз.", r.status, data);
  return data as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function upload<T>(path: string, file: File, signal?: AbortSignal): Promise<T> {
  const form = new FormData();
  form.append("file", file, file.name);
  return call<T>(path, { method: "POST", body: form, signal });
}

export interface ProjectCard {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  songs: string[];
  slideCount: number | null;
  cover: { lines: string[]; style: Style } | null;
}
/** Презентация, файл которой не читается. savedAt: когда снята последняя целая копия; null, если копии нет. */
export interface DamagedCard {
  id: string;
  title: string;
  savedAt: string | null;
}
export interface Status {
  app: string;
  version: string;
  /** trouble: нет модели или не загружается движок. */
  asr: { ready: boolean; device: "cuda" | "cpu" | null; canSeparate: boolean; trouble?: "model" | "runtime" | null } | null;
  /** Идёт распознавание или загрузка песни. */
  busy: boolean;
  home: string;
  /** Страницу открыли не на самом компьютере: с телефона или через сервер. */
  remote: boolean;
}
export interface SetupWork {
  what: "model" | "gpu" | "repair";
  title: string;
  done: number;
  total: number;
}
export interface Setup {
  model: { ready: boolean; left: number };
  /** null: видеокарты NVIDIA нет или это версия в браузере. why: почему карта не подходит. */
  gpu: { card: string; why: string; ready: boolean; used: boolean; left: number } | null;
  work: SetupWork | null;
  problem: string;
  note: string;
}
export type Door = { open: false } | { open: true; url: string; qr: string };
export interface Heard {
  words: Word[];
  duration: number;
  device: "cuda" | "cpu";
  separated: boolean;
  seconds: number;
}
/** Что услышано в записи в последний раз. Лежит рядом с ней и переживает перезапуск программы. */
export interface KeptWords {
  language: string;
  separate: boolean;
  words: Word[];
}
export interface Job<T> {
  id: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  stage: string;
  progress: number;
  error?: string;
  result?: T;
}
export interface FontInfo {
  family: string;
  bold: boolean;
  kazakh: boolean;
  bundled: boolean;
}
export interface Version {
  name: string;
  savedAt: string;
  songs: number;
  slides: number | null;
}
export type Imported = { kind: "project"; project: unknown } | { kind: "pptx"; title: string; slides: ReadSlide[]; project: unknown; edited: boolean };

export const api = {
  status: () => call<Status>("/api/status"),
  setup: () => call<Setup>("/api/setup"),
  startSetup: (what: SetupWork["what"]) => call<Setup>("/api/setup", json("POST", { what })),
  stopSetup: () => call<Setup>("/api/setup", { method: "DELETE" }),
  projects: () => call<ProjectCard[]>("/api/projects"),
  damaged: () => call<DamagedCard[]>("/api/damaged"),
  repair: (id: string) => call<unknown>(`/api/projects/${id}/repair`, { method: "POST" }),
  project: (id: string) => call<unknown>(`/api/projects/${id}`),
  create: (p: unknown) => call<unknown>("/api/projects", json("POST", p)),
  /** by и turn: какая вкладка сохраняет и который раз; по ним сервер отличает её правки от чужих.
   *  keep: прежнее содержимое на диске останется в «Прежних версиях». last: вкладку закрывают. */
  save: (id: string, p: unknown, rev: number, { by = "", turn = 0, keep = false, last = false } = {}) => {
    const q = new URLSearchParams({ rev: String(rev), ...(by && { by, turn: String(turn) }), ...(keep && { keep: "true" }) });
    const init = json("PUT", p);
    // Досылку после закрытия браузер принимает только до 64 КБ. Больше отправляем обычным запросом: он почти всегда успевает.
    const keepalive = last && new Blob([init.body as string]).size < 60_000;
    // Без предела одно зависшее сохранение не пустило бы следующие. Повторить безопасно: у повтора номер больше.
    return call<{ rev: number; updatedAt: string }>(`/api/projects/${id}?${q}`, { ...init, keepalive, ...(!last && { signal: AbortSignal.timeout(10_000) }) });
  },
  duplicate: (id: string) => call<{ id: string }>(`/api/projects/${id}/duplicate`, { method: "POST" }),
  remove: (id: string) => call<void>(`/api/projects/${id}`, { method: "DELETE" }),
  restore: (id: string) => call<unknown>(`/api/projects/${id}/restore`, { method: "POST" }),
  versions: (id: string) => call<Version[]>(`/api/projects/${id}/versions`),
  keepVersion: (id: string, p: unknown) => call<void>(`/api/projects/${id}/versions`, json("POST", p)),
  version: (id: string, name: string) => call<unknown>(`/api/projects/${id}/versions/${encodeURIComponent(name)}`),
  addAudio: (file: File, signal?: AbortSignal) => upload<SongAudio>("/api/audio", file, signal),
  peaks: (audio: string) => call<number[]>(`/api/audio/${audio}/peaks`),
  heard: (audio: string) => call<KeptWords>(`/api/audio/${audio}/heard`),
  audioByLink: (url: string) => call<Job<SongAudio>>("/api/audio/link", json("POST", { url })),
  transcribe: (audio: string, language: string, separate: boolean) => call<Job<Heard>>("/api/transcribe", json("POST", { audio, language, separate })),
  job: <T>(id: string) => call<Job<T>>(`/api/jobs/${id}`),
  cancel: (id: string) => call<void>(`/api/jobs/${id}`, { method: "DELETE" }),
  addPicture: (file: File) => upload<{ id: string; width: number; height: number }>("/api/assets", file),
  bring: (file: File) => upload<Imported>("/api/import", file),
  fonts: () => call<FontInfo[]>("/api/fonts"),
  door: () => call<Door>("/api/phone"),
  openDoor: () => call<Door>("/api/phone", { method: "POST" }),
  closeDoor: () => call<Door>("/api/phone", { method: "DELETE" }),
};

/** Ждёт конца задания. signal прекращает ожидание, а само задание на сервере останавливает api.cancel. */
export async function finish<T>(job: Job<T>, onStep: (j: Job<T>) => void, signal: AbortSignal): Promise<T> {
  let missed = 0;
  let queued = 0;
  for (let now = job; ; ) {
    if (signal.aborted) throw new DOMException("Отменено", "AbortError");
    onStep(now);
    queued = now.status === "queued" ? queued + 1 : 0;
    if (now.status === "done") return now.result as T;
    if (now.status === "error") throw new ApiError(now.error ?? "Не получилось. Попробуйте ещё раз.", 400);
    if (now.status === "cancelled") throw new DOMException("Отменено", "AbortError");
    // Кто ждёт очереди, меняется редко: двадцать песен не должны засыпать сервер вопросами.
    await new Promise<void>((ok) => {
      const t = setTimeout(ok, queued > 2 ? 1200 : 350);
      signal.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true });
    });
    if (signal.aborted) continue;
    try {
      now = await api.job<T>(job.id);
      missed = 0;
    } catch (e) {
      // Один пропущенный ответ при загруженном процессоре ещё не поломка.
      if (!(e instanceof ApiError && e.offline) || ++missed > 8) throw e;
    }
  }
}

function saveFile(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Скачивает ответ сервера файлом под тем именем, которое он назвал. Возвращает имя.
 *  Окно настольной версии сначала спрашивает, куда сохранить; null: человек передумал. */
export async function download(path: string, body?: unknown): Promise<string | null> {
  let r: Response;
  try {
    r = await fetch(path, body === undefined ? undefined : json("POST", body));
  } catch {
    throw new ApiError(NOT_RUNNING, 0);
  }
  if (!r.ok) throw new ApiError((await r.json().catch(() => ({}))).error ?? "Не удалось подготовить файл.", r.status);
  const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? "файл");
  const file = await r.blob();
  if (desktop) return desktop.save(name, file).catch((e) => { throw new ApiError(String(e), 400); });
  saveFile(file, name);
  return name;
}

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Что-то пошло не так. Обновите страницу и попробуйте ещё раз.");
export const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";
export type { Project };
