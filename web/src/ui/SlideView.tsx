import { memo, useId, type CSSProperties } from "react";
import { baselines, descentOf, type Scene, type Shape, type TextShape } from "../core/scene";
import { cssFamily } from "../state/fonts";

const source = (src: string) => (src === "builtin:rock" ? "/resources/backgrounds/rock.png" : `/api/assets/${src.slice(6)}`);

function Text({ t }: { t: TextShape }) {
  const x = t.align === "left" ? t.x : t.align === "right" ? t.x + t.w : t.x + t.w / 2;
  const style: CSSProperties = {
    fontFamily: cssFamily(t.font),
    fontWeight: t.bold ? 700 : 400,
    ...(t.tracking && { letterSpacing: t.tracking }),
    ...(t.shadow && { filter: "drop-shadow(0 3px 10px rgb(0 0 0 / 0.75))" }),
  };
  const ys = baselines(t, descentOf(t.font));
  return (
    <g fill={t.color} opacity={t.opacity} fontSize={t.size} textAnchor={t.align === "left" ? "start" : t.align === "right" ? "end" : "middle"} style={style}>
      {t.lines.map((line, i) => (
        <text key={i} x={x} y={ys[i]}>
          {line}
        </text>
      ))}
    </g>
  );
}

function Figure({ s, id }: { s: Shape; id: string }) {
  switch (s.t) {
    case "rect":
      return <rect x={s.x} y={s.y} width={s.w} height={s.h} fill={s.fill} opacity={s.opacity} />;
    case "ellipse":
      return <ellipse cx={s.x + s.w / 2} cy={s.y + s.h / 2} rx={s.w / 2} ry={s.h / 2} fill={s.fill} opacity={s.opacity} />;
    case "gradient":
    case "glow": {
      const stops = s.stops.map((x) => <stop key={x.at} offset={x.at} stopColor={x.color} stopOpacity={x.opacity ?? 1} />);
      return (
        <>
          <defs>{s.t === "gradient" ? <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">{stops}</linearGradient> : <radialGradient id={id}>{stops}</radialGradient>}</defs>
          <rect x={s.x} y={s.y} width={s.w} height={s.h} fill={`url(#${id})`} />
        </>
      );
    }
    case "poly":
      return <polygon points={s.points.map((p) => p.join(",")).join(" ")} fill={s.fill} opacity={s.opacity} />;
    case "image":
      return <image href={source(s.src)} x={s.x} y={s.y} width={s.w} height={s.h} preserveAspectRatio="xMidYMid slice" opacity={s.opacity} />;
    case "logo":
      return <image href={`/resources/brand/${s.name}.svg`} x={s.x} y={s.y} width={s.w} height={s.h} />;
    case "text":
      return <Text t={s} />;
  }
}

/** Слайд как вектор: одинаково резок и в миниатюре, и на проекторе. */
export const SlideView = memo(function SlideView({ scene, label, className = "", style }: { scene: Scene; label?: string; className?: string; style?: CSSProperties }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg
      className={`slide-view ${className}`} style={style} viewBox={`0 0 ${scene.width} ${scene.height}`}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {scene.back.map((s, i) => <Figure key={`b${i}`} s={s} id={`${id}b${i}`} />)}
      {scene.front.map((s, i) => <Figure key={`f${i}`} s={s} id={`${id}f${i}`} />)}
    </svg>
  );
});
