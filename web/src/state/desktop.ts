/** Окно настольной версии. В браузере его нет, desktop равен null, и программа ведёт себя как обычно.
 *  Команды, которые окно разрешает странице, перечислены в desktop/app/capabilities/program.json. */

interface Core {
  invoke<T>(command: string, args?: unknown, options?: { headers: Record<string, string> }): Promise<T>;
}
declare global {
  interface Window {
    __TAURI__?: { core: Core };
    /** Зовёт само окно, когда человек нажал крестик. */
    skalaClose?: () => void;
    /** Проектор отключился посреди показа, окно зала закрыто. */
    skalaHallLost?: () => void;
  }
}

export type Channel = "stable" | "beta";
export type Phase =
  | { kind: "idle" }
  | { kind: "looking" }
  | { kind: "getting"; version: string; done: number; total: number; checking: boolean }
  | { kind: "ready"; version: string }
  | { kind: "trouble"; text: string };
export interface Row {
  version: string;
  channel: Channel;
  date: string;
  notes: string;
  size: number;
  /** Лежит на компьютере, интернет не нужен. */
  here: boolean;
  current: boolean;
  /** Не запустилась на этом компьютере. */
  failed: boolean;
  /** Прочитает нынешние презентации. */
  fits: boolean;
}
export interface Updates {
  phase: Phase;
  current: string;
  enabled: boolean;
  channel: Channel;
  check: boolean;
  /** Секунды с 1970 года; 0, если в этот раз ещё не смотрели. */
  checked: number;
  offer: string | null;
  rows: Row[];
}
export interface News {
  from: string;
  to: string;
  outcome: "updated" | "returned" | "failed";
  why?: string;
}

function connect({ invoke }: Core) {
  return {
    about: () => invoke<{ version: string; installed: boolean; news: News | null }>("about"),
    /** Главная страница открылась и видит столько презентаций. Если версия новая, с этого мгновения она рабочая. */
    ready: (projects: number) => invoke<void>("ready", { projects }),
    newsSeen: () => invoke<void>("news_seen"),
    closing: () => invoke<void>("closing"),
    quit: () => invoke<void>("quit"),
    restartServer: () => invoke<void>("restart_server"),
    /** Отвечает, занял ли зал весь второй экран. */
    openHall: (id: string, whole: boolean) => invoke<boolean>("open_hall", { id, whole }),
    closeHall: () => invoke<void>("close_hall"),
    /** Спрашивает, куда сохранить. null: человек передумал. */
    save: async (name: string, file: Blob) => invoke<string | null>("save_file", new Uint8Array(await file.arrayBuffer()), { headers: { name: encodeURIComponent(name) } }),
    showSaved: () => invoke<void>("show_saved"),
    /** project: страница проекта, её откроет обычный браузер. */
    openFolder: (name: "data" | "logs" | "licenses" | "project") => invoke<void>("open_folder", { name }),
    zoom: (step: -1 | 0 | 1) => invoke<number>("zoom", { step }),
    settings: (change: { channel?: Channel; check?: boolean }) => invoke<Updates>("settings", change),
    updates: () => invoke<Updates>("updates"),
    /** asked: человек нажал кнопку. Сама программа спрашивает не чаще раза в шесть часов и о неудаче молчит. */
    check: (asked: boolean) => invoke<void>("updates_check", { asked }),
    get: (version: string) => invoke<void>("updates_get", { version }),
    stop: () => invoke<void>("updates_stop"),
    apply: (version: string, projects: number) => invoke<void>("updates_apply", { version, projects }),
    remove: (version: string) => invoke<void>("updates_remove", { version }),
  };
}

const core = typeof window === "undefined" ? undefined : window.__TAURI__?.core;
export const desktop = core ? connect(core) : null;
