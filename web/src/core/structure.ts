/** Поиск частей песни: что повторяется, то припев; что стоит перед ним всякий раз, то предприпев. */

import { normalize, sameWord, similarity } from "./text";
import type { PartKind } from "./types";

export interface Segment {
  /** Строки [from, to). */
  from: number;
  to: number;
  /** Отрезки с одним номером поют один и тот же текст. */
  group: number;
  kind: PartKind;
}

/** Один и тот же текст с точностью до опечаток. Часть с заменённой строкой остаётся отдельной. */
export function sameBlock(a: string[], b: string[], whole = 0.85, line = 0.6): boolean {
  if (similarity(a.join(" "), b.join(" ")) < whole) return false;
  return a.length !== b.length || a.every((l, i) => similarity(l, b[i]!) >= line);
}

// TODO: учитывать длину пауз, чтобы отличать вступление и проигрыш: docs/ROADMAP.md, раздел 7.4
/** Роли по порядку исполнения: groups[i] — номер текста, который поют i-м. */
export function classify(groups: number[], size: (group: number) => number = () => 1): Map<number, PartKind> {
  const info = new Map<number, { count: number; runs: number; first: number }>();
  groups.forEach((g, i) => {
    const x = info.get(g) ?? { count: 0, runs: 0, first: i };
    x.count++;
    if (groups[i - 1] !== g) x.runs++;
    info.set(g, x);
  });
  const repeated = [...info].filter(([, x]) => x.count > 1);
  repeated.sort(
    ([a, x], [b, y]) => y.runs - x.runs || y.count - x.count || Number(x.first === 0) - Number(y.first === 0) || size(b) - size(a) || x.first - y.first,
  );
  const chorus = repeated[0]?.[0];
  const chorusAt = chorus === undefined ? Infinity : info.get(chorus)!.first;
  const kinds = new Map<number, PartKind>();
  for (const [g, x] of info) {
    const next = groups.flatMap((v, i) => (v === g ? [groups[i + 1]] : []));
    if (g === chorus) kinds.set(g, "chorus");
    else if (x.count > 1 && next.every((v) => v === chorus)) kinds.set(g, "prechorus");
    else if (x.count > 1 && x.runs === 1 && x.first > chorusAt) kinds.set(g, "bridge");
    else kinds.set(g, "verse");
  }
  return kinds;
}

const LONGEST = 110; // слов в одной части

interface Match {
  from: number;
  to: number;
}

export function findStructure(lines: string[], gaps: number[] = []): Segment[] {
  const n = lines.length;
  const ids = new Map<string, number>();
  const seq: number[] = [];
  const start = [0];
  for (const line of lines) {
    for (const w of normalize(line).split(" ")) if (w) seq.push(ids.get(w) ?? (ids.set(w, ids.size), ids.size - 1));
    start.push(seq.length);
  }
  const words = [...ids.keys()];
  const known = new Map<number, boolean>();
  const same = (a: number, b: number) => {
    if (a === b) return true;
    const key = a < b ? a * words.length + b : b * words.length + a;
    let v = known.get(key);
    if (v === undefined) known.set(key, (v = sameWord(words[a]!, words[b]!)));
    return v;
  };

  const group = new Array<number>(n).fill(-1);
  /** До какой строки можно тянуться от i, не заходя в уже найденные части. */
  const room = (i: number) => {
    let end = i;
    while (end < n && group[end] === -1) end++;
    return end;
  };

  /** Самый длинный общий текст, начатый строками i и j. Концы ставятся на концы строк. */
  const common = (i: number, endI: number, j: number, endJ: number): { a: number; b: number; score: number } | null => {
    const x = seq.slice(start[i], Math.min(start[endI]!, start[i]! + LONGEST));
    const y = seq.slice(start[j], Math.min(start[endJ]!, start[j]! + LONGEST));
    const lineAt = (from: number, limit: number) => {
      const at = new Map<number, number>();
      for (let l = from + 1; l <= limit; l++) at.set(start[l]! - start[from]!, l);
      return at;
    };
    const ax = lineAt(i, endI);
    const by = lineAt(j, endJ);
    let best: { a: number; b: number; score: number } | null = null;
    let row = y.map((_, k) => -(k + 1));
    row.unshift(0);
    for (let p = 1; p <= x.length; p++) {
      const next = [-p];
      for (let q = 1; q <= y.length; q++) {
        next.push(Math.max(row[q - 1]! + (same(x[p - 1]!, y[q - 1]!) ? 1 : -1), row[q]! - 1, next[q - 1]! - 1));
      }
      row = next;
      const a = ax.get(p);
      if (a === undefined) continue;
      for (const [q, b] of by) {
        const score = row[q];
        if (score !== undefined && (!best || score > best.score) && score >= Math.max(p, q) * 0.55) best = { a, b, score };
      }
    }
    return best;
  };

  let groups = 0;
  const found: (Match & { group: number })[] = [];
  for (;;) {
    let best: { places: Match[]; value: number } | null = null;
    const tried = new Set<string>();
    for (let i = 0; i < n; i++) {
      if (group[i] !== -1) continue;
      for (let j = i + 1; j < n; j++) {
        if (group[j] !== -1 || !close(i, j)) continue;
        const m = common(i, Math.min(room(i), j), j, room(j));
        if (!m || m.score < 4 || tried.has(`${i}-${m.a}`)) continue;
        tried.add(`${i}-${m.a}`);
        const places = everywhere(i, m.a);
        // Строка с названием звучит чаще самого припева, но припев — всё, что поют вокруг неё.
        const title = places.some((p) => p.to - p.from === 1);
        const value = (places.length - 1) * (start[m.a]! - start[i]!) * (title ? 0.4 : 1) + (m.a - i) * 0.1;
        if (places.length > 1 && (!best || value > best.value)) best = { places, value };
      }
    }
    if (!best) break;
    for (const p of best.places) {
      found.push({ ...p, group: groups });
      group.fill(groups, p.from, p.to);
    }
    groups++;
  }

  /** Могут ли строки i и j начинать один и тот же текст: сверяем первые слова. */
  function close(i: number, j: number): boolean {
    let hits = 0;
    for (let k = 0; k < 3; k++) {
      const a = seq[start[i]! + k];
      if (a === undefined) break;
      for (let q = 0; q < 4; q++) {
        const b = seq[start[j]! + q];
        if (b !== undefined && same(a, b)) {
          hits++;
          break;
        }
      }
    }
    return hits >= 2 || (hits === 1 && start[i + 1]! - start[i]! === 1);
  }

  function everywhere(i: number, a: number): Match[] {
    const places: Match[] = [];
    const size = start[a]! - start[i]!;
    for (let j = 0; j < n; ) {
      if (j === i) {
        places.push({ from: i, to: a });
        j = a;
        continue;
      }
      const limit = j < i ? Math.min(room(j), i) : room(j);
      const m = group[j] === -1 && close(i, j) ? common(i, a, j, limit) : null;
      // Со следующей строки совпадает лучше: значит, эта ещё не из повтора.
      if (m && j + 1 < limit && close(i, j + 1) && (common(i, a, j + 1, limit)?.score ?? 0) > m.score) {
        j++;
        continue;
      }
      const length = m ? start[m.b]! - start[j]! : 0;
      if (m && m.a === a && m.score >= Math.max(size, length) * 0.55) {
        places.push({ from: j, to: m.b });
        j = m.b;
      } else j++;
    }
    return places;
  }

  // Остальное — куплеты; длинные делим там, где певец молчал дольше обычного.
  const usual = [...gaps].filter((g) => g > 0).sort((a, b) => a - b);
  const long = Math.max(3, 4 * (usual[Math.floor(usual.length / 2)] ?? 0));
  for (let i = 0; i < n; ) {
    if (group[i] !== -1) {
      i++;
      continue;
    }
    const end = room(i);
    let from = i;
    for (let k = i + 1; k <= end; k++) {
      if (k < end && !((gaps[k] ?? 0) >= long && k - from >= 2 && end - k >= 2)) continue;
      found.push({ from, to: k, group: groups++ });
      from = k;
    }
    i = end;
  }

  found.sort((a, b) => a.from - b.from);
  const sizes = new Map(found.map((f) => [f.group, f.to - f.from]));
  const kinds = classify(found.map((f) => f.group), (g) => sizes.get(g)!);
  const out = found.map((f) => ({ from: f.from, to: f.to, group: f.group, kind: kinds.get(f.group)! }));
  return withOwnEndings(out, () => groups++);
}

/** «Припев с другой последней строкой»: одинокая строка после повтора — его собственный конец. */
function withOwnEndings(parts: Segment[], fresh: () => number): Segment[] {
  const alone = (k: number) => {
    const [before, tail] = [parts[k - 1], parts[k]];
    return !!before && !!tail && tail.to - tail.from === 1 && before.kind !== "verse" && tail.kind === "verse";
  };
  const groups = new Set(parts.flatMap((_, k) => (alone(k) ? [parts[k - 1]!.group] : [])));
  const out: Segment[] = [];
  for (const p of parts) {
    const before = out[out.length - 1];
    if (!before || p.kind !== "verse" || !groups.has(before.group)) {
      out.push({ ...p });
      continue;
    }
    // Такая же строка есть и у остальных повторов, просто дальше сразу идёт куплет.
    out[out.length - 1] = { ...before, to: before.to + 1, group: fresh() };
    if (p.to - p.from > 1) out.push({ ...p, from: p.from + 1 });
  }
  return out;
}
