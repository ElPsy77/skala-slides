import { Pause, Play, Rewind } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useMemo, useRef, useState } from "react";
import type { TimedPart } from "../core/review";
import { type Player, useHeard } from "../state/player";
import { Button, IconButton } from "./bits";
import { clock } from "./words";

/** Часть песни на дорожке записи. */
type Band = Pick<TimedPart, "occ" | "kind" | "name" | "s" | "e">;

function Wave({ player, peaks, duration, parts }: { player: Player; peaks: number[]; duration: number; parts: Band[] }) {
  const box = useRef<HTMLDivElement>(null);
  const share = useHeard(player, (p) => Math.round((p.time / duration) * 2000) / 2000, 0);
  const path = useMemo(() => peaks.map((v, i) => `M${i + 0.5} ${50 - Math.max(1.5, v * 46)}V${50 + Math.max(1.5, v * 46)}`).join(""), [peaks]);
  const seek = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    player.seek(((e.clientX - r.left) / r.width) * duration);
  };
  const keys = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[e.key];
    if (by === undefined) return;
    e.preventDefault();
    player.seek(player.time + by);
  };
  const at = (s: number) => `${(s / duration) * 100}%`;
  return (
    <div
      ref={box} className="wave" role="slider" tabIndex={0} aria-label="Место в записи" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(share * duration)} aria-valuetext={clock(share * duration)}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seek(e); }}
      onPointerMove={(e) => e.buttons === 1 && seek(e)}
      onKeyDown={keys}
    >
      {parts.map((p) => p.s !== undefined && <span key={p.occ} className={`band ${p.kind}`} style={{ left: at(p.s), width: at(Math.max(1, p.e! - p.s)) }}>{p.name}</span>)}
      {[0, 1].map((k) => (
        <svg key={k} viewBox={`0 0 ${Math.max(1, peaks.length)} 100`} preserveAspectRatio="none" className={k ? "heard" : ""} style={k ? { clipPath: `inset(0 ${100 - share * 100}% 0 0)` } : undefined} aria-hidden="true"><path d={path} /></svg>
      ))}
      <i style={{ left: `${share * 100}%` }} />
    </div>
  );
}

export function PlayerBar({ player, peaks, duration, parts }: { player: Player; peaks: number[]; duration: number; parts: Band[] }) {
  const playing = useHeard(player, (p) => p.playing, false);
  const second = useHeard(player, (p) => Math.floor(p.time), 0);
  const broken = useHeard(player, (p) => p.problem, false);
  const [slow, setSlow] = useState(false);
  if (broken) return <p className="player muted">Запись не нашлась на диске. Текст можно править и без неё.</p>;
  return (
    <div className="player">
      <Button kind="primary" className="play" onClick={() => player.toggle()} aria-label={playing ? "Пауза" : "Слушать"} title="Ctrl+Пробел">{playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}</Button>
      <IconButton label="На 3 секунды назад" onClick={() => player.seek(player.time - 3)}><Rewind size={18} /></IconButton>
      <Wave player={player} peaks={peaks} duration={duration} parts={parts} />
      <span className="time">{clock(second)} / {clock(duration)}</span>
      <Button kind="quiet" aria-pressed={slow} title="Помедленнее, чтобы расслышать слова" onClick={() => { player.rate(slow ? 1 : 0.75); setSlow(!slow); }}>{slow ? "Медленно" : "Обычно"}</Button>
    </div>
  );
}
