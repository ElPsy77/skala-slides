import { useEffect } from "react";
import { create } from "zustand";
import { api } from "./api";
import { desktop } from "./desktop";
import { settled, useEditor } from "./editor";
import { useSet } from "./set";

/** Чем программа занята прямо сейчас: об этом надо спросить, прежде чем закрыть окно. */
export const useDoing = create<{ show: boolean; song: boolean }>()(() => ({ show: false, song: false }));

export function useMarkDoing(what: "show" | "song", on: boolean): void {
  useEffect(() => {
    useDoing.setState({ [what]: on });
    return () => useDoing.setState({ [what]: false });
  }, [what, on]);
}

/** Правки уходят на диск, а если не успели, остаются черновиком: следующий запуск их вернёт. */
async function put(): Promise<void> {
  useSet.getState().save();
  useEditor.getState().close();
  await Promise.race([settled(), new Promise((ok) => setTimeout(ok, 4000))]);
}

export async function leave(): Promise<void> {
  await put();
  await desktop!.quit();
}

/** Переход на другую версию: окно закроется и откроется уже с ней. */
export async function changeVersion(version: string): Promise<void> {
  await put();
  await desktop!.apply(version, (await api.projects()).length);
}
