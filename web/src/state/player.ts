/** Проигрыватель записи. Время меняется десятки раз в секунду, поэтому живёт вне React:
 *  каждый виджет подписывается только на то, что ему нужно. */
import { useEffect, useState, useSyncExternalStore } from "react";

export class Player {
  readonly el = new Audio();
  problem = false;
  private until = Infinity;
  private frame = 0;
  private readonly listeners = new Set<() => void>();

  constructor(src: string) {
    this.el.preload = "auto";
    this.el.src = src;
    const tell = () => this.tell();
    this.el.addEventListener("play", () => this.follow());
    for (const e of ["pause", "ended", "seeked", "loadedmetadata", "ratechange"]) this.el.addEventListener(e, tell);
    this.el.addEventListener("error", () => {
      this.problem = true;
      this.tell();
    });
  }
  private tell() {
    this.listeners.forEach((f) => f());
  }
  private follow() {
    cancelAnimationFrame(this.frame);
    const tick = () => {
      if (this.el.currentTime >= this.until) this.el.pause();
      this.tell();
      if (!this.el.paused) this.frame = requestAnimationFrame(tick);
    };
    tick();
  }
  readonly subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  get time() {
    return this.el.currentTime;
  }
  get playing() {
    return !this.el.paused;
  }
  toggle() {
    this.until = Infinity;
    if (this.playing) this.el.pause();
    else void this.el.play().catch(() => {});
  }
  seek(s: number) {
    this.until = Infinity;
    this.el.currentTime = Math.max(0, s);
  }
  /** Играет с места from; если задан until, там и остановится. */
  play(from: number, until = Infinity) {
    this.el.currentTime = Math.max(0, from);
    this.until = until;
    void this.el.play().catch(() => {});
    this.tell();
  }
  rate(r: number) {
    this.el.playbackRate = r;
  }
  dispose() {
    cancelAnimationFrame(this.frame);
    this.el.pause();
    this.el.removeAttribute("src");
    this.el.load();
  }
}

export function usePlayer(audio: string | undefined): Player | null {
  const [player, setPlayer] = useState<Player | null>(null);
  useEffect(() => {
    if (!audio) return setPlayer(null);
    const p = new Player(`/api/audio/${audio}/file`);
    setPlayer(p);
    return () => p.dispose();
  }, [audio]);
  return player;
}

/** Подписка на одно значение: перерисовка только когда оно изменилось. */
export function useHeard<T extends string | number | boolean>(player: Player | null, take: (p: Player) => T, otherwise: T): T {
  return useSyncExternalStore(player?.subscribe ?? (() => () => {}), () => (player ? take(player) : otherwise));
}
