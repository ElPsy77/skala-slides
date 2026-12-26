import { create } from "zustand";

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
  action?: { label: string; run: () => void };
}
interface Toasts {
  list: Toast[];
  close: (id: number) => void;
}

let last = 0;
export const useToasts = create<Toasts>()((set) => ({
  list: [],
  close: (id) => set((s) => ({ list: s.list.filter((t) => t.id !== id) })),
}));

export function toast(text: string, options: { tone?: Toast["tone"]; action?: Toast["action"]; ms?: number } = {}): void {
  const id = ++last;
  const { tone = "info", action } = options;
  // Простое сообщение живёт до следующего: стопка закрывала бы слайды.
  const keep = (t: Toast) => t.text !== text && (t.tone === "error" || !!t.action);
  useToasts.setState((s) => ({ list: [...s.list.filter(keep), { id, text, tone, ...(action && { action }) }].slice(-3) }));
  setTimeout(() => useToasts.getState().close(id), options.ms ?? (tone === "error" ? 9000 : action ? 7000 : 3500));
}
