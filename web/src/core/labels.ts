import type { PartKind } from "./types";

export const KIND_NAMES: Record<PartKind, string> = {
  verse: "Куплет",
  prechorus: "Предприпев",
  chorus: "Припев",
  bridge: "Бридж",
  intro: "Вступление",
  outro: "Концовка",
  other: "Часть",
};

/** Подписи частей, как в образце: «1 куплет», «2 куплет», «Припев», «Мост». */
export function partNames(parts: { kind: PartKind; label?: string }[]): string[] {
  const name = (p: { kind: PartKind; label?: string }) => p.label?.trim() || KIND_NAMES[p.kind];
  const total = new Map<string, number>();
  for (const p of parts) total.set(name(p), (total.get(name(p)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return parts.map((p) => {
    const base = name(p);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    if (total.get(base) === 1 && (p.kind !== "verse" || p.label)) return base;
    return `${n} ${base.charAt(0).toLowerCase()}${base.slice(1)}`;
  });
}

/** Подписи по порядку звучания: второй куплет — тот, что поют вторым. */
export function namesInOrder(parts: { id: string; kind: PartKind; label?: string }[], order: { part: string }[]): Map<string, string> {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const sung = [...new Set([...order.map((o) => o.part), ...byId.keys()])].flatMap((id) => byId.get(id) ?? []);
  const names = partNames(sung);
  return new Map(sung.map((p, i) => [p.id, names[i]!]));
}
