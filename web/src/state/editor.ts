/** Открытая презентация: правки, отмена, выбранный слайд, автосохранение. */
import { type Draft, produce } from "immer";
import { create } from "zustand";
import { History } from "../core/history";
import { flatten, readProject, type ShowSlide, uid } from "../core/project";
import type { Project } from "../core/types";
import { api, ApiError } from "./api";

export type Saving = "saved" | "dirty" | "saving" | "offline" | "error" | "conflict";
/** Куда поставить курсор после разделения или слияния слайдов. */
export interface Caret {
  key: string;
  line: number;
  column: number;
}

interface EditorState {
  project: Project | null;
  selected: string;
  caret: Caret | null;
  saving: Saving;
  problem: string;
  /** Чужая версия при конфликте. */
  other: Project | null;
  canUndo: boolean;
  canRedo: boolean;
  open: (p: Project, selected?: string) => void;
  /** Открывает сохранённое и возвращает правки, которые не успели попасть на диск. */
  load: (saved: Project, by?: string) => "clean" | "restored" | "conflict";
  /** Другое содержимое на место нынешнего одним шагом отмены. */
  replace: (p: Project) => void;
  close: () => void;
  /** key склеивает набор в одной строке в один шаг отмены. */
  edit: <T>(change: (d: Draft<Project>) => T, key?: string) => T;
  select: (key: string) => void;
  step: (by: number) => void;
  focus: (caret: Caret | null) => void;
  undo: () => void;
  redo: () => void;
  resolve: (whose: "mine" | "theirs") => void;
  /** Сохраняет, не дожидаясь паузы. Возвращает, получилось ли. */
  saveNow: () => Promise<boolean>;
}

const decks = new WeakMap<Project, ShowSlide[]>();
export function deckOf(p: Project): ShowSlide[] {
  let d = decks.get(p);
  if (!d) decks.set(p, (d = flatten(p)));
  return d;
}

export const draftKey = (id: string) => `skala:draft:${id}`;
const past = new History<Project>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** Номер чужой версии, поверх которой человек решил записать свою. */
let replacing = 0;
/** Имя этой вкладки и счёт её сохранений: новое можно отправить, не дождавшись ответа на прежнее. */
const tab = uid();
let turn = 0;
const put = (p: Project, last = false) => api.save(p.id, payload(p), p.rev, { by: tab, turn: ++turn, keep: p.rev === replacing, last });
let running: Promise<void> | null = null;
let leaving: Promise<unknown> = Promise.resolve();
/** Ждёт сохранений, начатых при уходе из редактора: до них на диске лежит прежний текст. */
export const settled = () => leaving;

export function payload(p: Project) {
  const deck = deckOf(p);
  const lyric = deck.find((s) => s.type === "lyrics" && s.lines.some((l) => l.trim()));
  return { ...p, slideCount: deck.length, cover: lyric?.type === "lyrics" ? { lines: lyric.lines, style: { ...p.style, ...lyric.style } } : { lines: [], style: p.style } };
}

function keep(p: Project): void {
  try {
    localStorage.setItem(draftKey(p.id), JSON.stringify({ rev: p.rev, by: tab, at: Date.now(), project: p }));
  } catch {
    // Место в браузере кончилось: на сервер всё равно пробуем снова.
  }
}

/** Правки, которые не успели попасть на диск. */
export function readDraft(id: string): { rev: number; by?: string; project: Project } | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(id)) ?? "null");
    return d && typeof d.rev === "number" ? { rev: d.rev, by: d.by, project: readProject(d.project) } : null;
  } catch {
    return null;
  }
}
export const dropDraft = (id: string) => localStorage.removeItem(draftKey(id));

const content = (p: Project) => JSON.stringify([p.title, p.style, p.songs, p.logo, p.linesPerSlide, p.maxChars, p.transition]);

/** Ключ выбранного слайда после правки: тот же, а если его нет — ближайший к прежнему месту. */
function settle(before: Project, after: Project, selected: string): string {
  const now = deckOf(after);
  if (now.some((s) => s.key === selected)) return selected;
  const at = Math.max(0, deckOf(before).findIndex((s) => s.key === selected));
  return now[Math.min(at, now.length - 1)]?.key ?? "";
}

export const useEditor = create<EditorState>()((set, get) => {
  const later = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), ms);
  };

  function flush(): Promise<void> {
    const p = get().project;
    if (running) return running;
    if (!p || get().saving === "conflict" || get().saving === "saved") return Promise.resolve();
    set({ saving: "saving" });
    const own = send(p).finally(() => {
      if (running === own) running = null;
    });
    return (running = own);
  }

  async function send(p: Project): Promise<void> {
    try {
      const { rev, updatedAt } = await put(p);
      const now = get().project;
      if (now?.id !== p.id) return;
      const changed = now !== p;
      set({ project: { ...now, rev, updatedAt }, saving: changed ? "dirty" : "saved", problem: "" });
      if (changed) later(300);
      else dropDraft(p.id);
    } catch (e) {
      const now = get().project;
      if (now?.id !== p.id) return;
      keep(now);
      if (e instanceof ApiError && e.status === 409) set({ saving: "conflict", other: readProject(e.data.current), problem: e.message });
      else {
        const offline = e instanceof ApiError && e.offline;
        set({ saving: offline ? "offline" : "error", problem: e instanceof ApiError ? e.message : "Не удалось сохранить." });
        later(offline ? 2500 : 8000);
      }
    }
  }

  const changed = (project: Project, before: Project) => {
    const conflict = get().saving === "conflict";
    set({ project, selected: settle(before, project, get().selected), canUndo: past.canUndo, canRedo: past.canRedo, ...(!conflict && { saving: "dirty" as const }) });
    if (!conflict) later(600);
  };

  const back = (take: (now: Project) => Project | undefined) => {
    const now = get().project;
    const then = now && take(now);
    if (now && then) changed({ ...then, rev: now.rev, updatedAt: now.updatedAt }, now);
  };

  window.addEventListener("pagehide", () => {
    const { project: p, saving } = get();
    if (!p || saving === "saved") return;
    keep(p);
    if (saving !== "conflict") void put(p, true).then(() => dropDraft(p.id)).catch(() => {});
  });

  return {
    project: null, selected: "", caret: null, saving: "saved", problem: "", other: null, canUndo: false, canRedo: false,
    open: (project, selected) => {
      clearTimeout(timer);
      past.clear();
      const deck = deckOf(project);
      const start = deck.find((s) => s.type === "lyrics") ?? deck[0];
      set({ project, selected: selected ?? start?.key ?? "", caret: null, saving: "saved", problem: "", other: null, canUndo: false, canRedo: false });
    },
    load: (saved, by) => {
      const draft = readDraft(saved.id);
      get().open(saved);
      if (!draft || content(draft.project) === content(saved)) {
        dropDraft(saved.id);
        return "clean";
      }
      // Черновик новее и тогда, когда на диске прежнее сохранение той же вкладки.
      if (draft.rev === saved.rev || (by && draft.by === by)) {
        get().replace(draft.project);
        return "restored";
      }
      get().open({ ...draft.project, id: saved.id, rev: draft.rev });
      set({ saving: "conflict", other: saved, problem: "" });
      return "conflict";
    },
    replace: (p) => {
      const now = get().project;
      if (!now) return;
      past.push(now, "");
      changed({ ...p, id: now.id, rev: now.rev, createdAt: now.createdAt }, now);
    },
    close: () => {
      clearTimeout(timer);
      const { project, saving } = get();
      if (project && saving !== "saved") {
        keep(project);
        if (saving !== "conflict") leaving = Promise.allSettled([leaving, running, put(project).then(() => dropDraft(project.id))]);
      }
      running = null;
      past.clear();
      set({ project: null, saving: "saved", selected: "", canUndo: false, canRedo: false });
    },
    edit: (change, key = "") => {
      const before = get().project;
      let result: ReturnType<typeof change> | undefined;
      if (!before) return result as ReturnType<typeof change>;
      const after = produce(before, (d) => {
        result = change(d);
      });
      if (after !== before) {
        past.push(before, key);
        changed(after, before);
      }
      return result as ReturnType<typeof change>;
    },
    select: (selected) => set({ selected }),
    step: (by) => {
      const { project, selected } = get();
      if (!project) return;
      const deck = deckOf(project);
      const at = deck.findIndex((s) => s.key === selected);
      const next = deck[Math.max(0, Math.min(deck.length - 1, at + by))];
      if (next) set({ selected: next.key });
    },
    focus: (caret) => set(caret ? { caret, selected: caret.key } : { caret }),
    undo: () => back((now) => past.undo(now)),
    redo: () => back((now) => past.redo(now)),
    saveNow: async () => {
      // Первый заход может дождаться уже начатого сохранения, второй допишет правки после него.
      for (let i = 0; i < 3 && get().saving !== "saved" && get().saving !== "conflict"; i++) {
        clearTimeout(timer);
        await flush();
        if (get().saving === "offline" || get().saving === "error") break;
      }
      return get().saving === "saved";
    },
    resolve: (whose) => {
      const { project, other } = get();
      if (!project || !other) return;
      if (whose === "theirs") {
        void api.keepVersion(project.id, payload(project)).catch(() => {});
        dropDraft(project.id);
        past.push(project, "");
        set({ project: other, other: null, saving: "saved", problem: "", canUndo: true, selected: settle(project, other, get().selected) });
      } else {
        replacing = other.rev;
        set({ project: { ...project, rev: other.rev }, other: null, saving: "dirty", problem: "" });
        later(0);
      }
    },
  };
});
