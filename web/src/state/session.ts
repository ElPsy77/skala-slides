/** Показ в нескольких окнах: состояние живёт в главном, остальные его повторяют и шлют команды. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ShowSlide } from "../core/project";
import { type Command, press, reduce, type Show } from "../core/show";
import type { Project } from "../core/types";
import { deckOf } from "./editor";

export interface Session {
  project: Project;
  deck: ShowSlide[];
  show: Show;
  send: (c: Command) => void;
}
type Message = { type: "hello" } | { type: "command"; command: Command } | { type: "state"; show: Show; project?: Project } | { type: "bye" };

const channel = (id: string) => new BroadcastChannel(`skala:show:${id}`);

export function useHost(project: Project, start: number, onEnd: (index: number) => void): Session {
  const deck = deckOf(project);
  const [show, setShow] = useState<Show>(() => ({ index: start, black: false }));
  const now = useRef({ show, project, onEnd });
  now.current = { show, project, onEnd };
  const wire = useRef<BroadcastChannel | null>(null);

  const send = useCallback((c: Command) => {
    const { show, project, onEnd } = now.current;
    if (c.type === "end") return onEnd(show.index);
    // Две быстрые команды подряд считаются от свежего состояния, а не от нарисованного.
    const next = reduce(show, c, deckOf(project).length);
    now.current = { ...now.current, show: next };
    setShow(next);
    wire.current?.postMessage({ type: "state", show: next } satisfies Message);
  }, []);

  useEffect(() => {
    const c = channel(project.id);
    wire.current = c;
    const say = (m: Message) => c.postMessage(m);
    const all = () => say({ type: "state", show: now.current.show, project: now.current.project });
    c.onmessage = (e: MessageEvent<Message>) => {
      if (e.data.type === "hello") all();
      if (e.data.type === "command") send(e.data.command);
    };
    all();
    const bye = () => say({ type: "bye" });
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      bye();
      c.close();
      wire.current = null;
    };
  }, [project.id, send]);

  return useMemo(() => ({ project, deck, show, send }), [project, deck, show, send]);
}

/** null — главное окно ещё не ответило, "over" — показ закончен. */
export function useGuest(id: string): Session | null | "over" {
  const [state, setState] = useState<{ project: Project; show: Show } | null | "over">(null);
  const wire = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    const c = channel(id);
    wire.current = c;
    c.onmessage = (e: MessageEvent<Message>) => {
      const m = e.data;
      if (m.type === "bye") setState("over");
      if (m.type === "state") {
        setState((was) => {
          const project = m.project ?? (was && was !== "over" ? was.project : null);
          return project ? { project, show: m.show } : was;
        });
      }
    };
    c.postMessage({ type: "hello" } satisfies Message);
    return () => c.close();
  }, [id]);
  const send = useCallback((command: Command) => wire.current?.postMessage({ type: "command", command } satisfies Message), []);
  return useMemo(() => (state && state !== "over" ? { ...state, deck: deckOf(state.project), send } : state), [state, send]);
}

/** Клавиатура и пульт для презентаций. */
export function useShowKeys(send: (c: Command) => void, on = true): string {
  const [digits, setDigits] = useState("");
  const typed = useRef("");
  useEffect(() => {
    if (!on) return;
    const down = (e: KeyboardEvent) => {
      const r = press(typed.current, e);
      typed.current = r.digits;
      setDigits(r.digits);
      if (!r.command) return;
      e.preventDefault();
      send(r.command);
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [send, on]);
  return digits;
}
