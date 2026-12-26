import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const tell = () => listeners.forEach((f) => f());
window.addEventListener("popstate", tell);

export function go(path: string, replace = false): void {
  if (path === location.pathname) return;
  history[replace ? "replaceState" : "pushState"](null, "", path);
  tell();
}

export function usePath(): string {
  return useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => location.pathname);
}
