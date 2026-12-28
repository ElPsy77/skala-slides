import { create } from "zustand";

/** Файлы, которые перетащили раньше, чем открылся экран новых песен. */
export const useIncoming = create<{ files: File[]; song: boolean }>()(() => ({ files: [], song: false }));
export const bringSongs = (files: File[]) => useIncoming.setState({ files, song: true });
