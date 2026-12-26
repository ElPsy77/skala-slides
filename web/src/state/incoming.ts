import { create } from "zustand";

/** Файл, который перетащили раньше, чем открылся экран новой песни. */
export const useIncoming = create<{ file: File | null; song: boolean }>()(() => ({ file: null, song: false }));
export const bringSong = (file: File | null) => useIncoming.setState({ file, song: true });
