/** Начало показа: полный экран на проекторе, а рядом с редактором — окно пульта. */
import { otherScreen, type ScreenKind } from "../core/screens";
import { desktop } from "../state/desktop";
import { toast } from "../state/toasts";

interface ScreenPlace extends ScreenKind {
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
}
interface ScreenDetails {
  screens: ScreenPlace[];
  currentScreen: ScreenPlace;
}
declare global {
  interface Window {
    getScreenDetails?: () => Promise<ScreenDetails>;
  }
  interface Screen {
    readonly isExtended?: boolean;
  }
}

export const twoScreens = () => window.screen.isExtended === true && !!window.getScreenDetails;

let details: ScreenDetails | null = null;
let refused = false;

/** Если разрешение на второй экран уже дано, узнаём экраны заранее: тогда показ начнётся с одного щелчка. */
export async function knowScreens(): Promise<void> {
  if (!twoScreens() || details) return;
  const p = await navigator.permissions?.query({ name: "window-management" as PermissionName }).catch(() => null);
  refused = p?.state === "denied";
  if (p?.state === "granted") details = await window.getScreenDetails!().catch(() => null);
}

/** Как показывать: сразу на втором экране, на этом же, в отдельном окне или сначала спросить разрешение. */
export type Way = "second" | "here" | "window" | "ask";
export function wayToShow(): Way {
  if (!twoScreens()) return "here";
  // Окно настольной версии само ставит зал на второй экран, а пульт остаётся здесь. Спрашивать разрешение не у кого.
  if (desktop) return "window";
  if (details) return otherScreen(details.screens, details.currentScreen) ? "second" : "here";
  return refused ? "window" : "ask";
}

/** Спрашивает у браузера разрешение на второй экран. */
export async function askScreens(): Promise<boolean> {
  try {
    details = await window.getScreenDetails!();
    return true;
  } catch {
    refused = true;
    return false;
  }
}

const full = (o: FullscreenOptions & { screen?: unknown } = {}) =>
  document.documentElement.requestFullscreen?.({ navigationUI: "hide", ...o } as FullscreenOptions)?.catch(() => {});

const place = (left: number, top: number, width: number, height: number) => `popup,left=${left},top=${top},width=${width},height=${height}`;

/** Показ идёт в этом окне. Со вторым экраном оно уходит на проектор, а рядом открывается пульт. */
export function launch(id: string, way: "second" | "here"): void {
  const desk = details?.currentScreen;
  const hall = way === "second" && details ? otherScreen(details.screens, details.currentScreen) : null;
  if (!desk || !hall) return void full();
  // Порядок важен: один щелчок разрешает и полный экран, и окно пульта, только если экран запрошен первым.
  void full({ screen: hall });
  const [w, h] = [Math.min(1280, desk.availWidth), Math.min(860, desk.availHeight)];
  window.open(`/operator/${id}`, "skala-operator", place(desk.availLeft + Math.round((desk.availWidth - w) / 2), desk.availTop + Math.round((desk.availHeight - h) / 2), w, h));
}

/** Окно для проектора: в браузере его переносят на второй экран мышью, а окно настольной версии ставит его туда само. */
export function openHall(id: string): boolean {
  if (!desktop) return !!window.open(`/show/${id}`, "skala-hall", place(80, 80, 960, 540));
  desktop.openHall(id, true).catch(() => toast("Экран для зала не открылся. Нажмите «Окно для зала» ещё раз.", { tone: "error" }));
  return true;
}
