const WHOLE = "разом:";
/** Ключ для правок, которые отменяются разом, сколько бы времени между ними ни прошло. */
export const wholeStep = (name: string) => `${WHOLE}${name}`;

/** Отмена и возврат. Подряд идущие правки с одним ключом (набор в одной строке) — один шаг. */
export class History<T> {
  private past: { state: T; key: string; time: number }[] = [];
  private future: T[] = [];
  private readonly limit: number;

  constructor(limit = 200) {
    this.limit = limit;
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  /** before — состояние до правки. */
  push(before: T, key: string, time = Date.now()): void {
    this.future = [];
    const last = this.past[this.past.length - 1];
    if (last && key && last.key === key && (key.startsWith(WHOLE) || time - last.time < 1500)) {
      last.time = time;
      return;
    }
    this.past.push({ state: before, key, time });
    if (this.past.length > this.limit) this.past.shift();
  }

  undo(current: T): T | undefined {
    const last = this.past.pop();
    if (!last) return undefined;
    this.future.push(current);
    return last.state;
  }

  redo(current: T): T | undefined {
    if (!this.future.length) return undefined;
    const next = this.future.pop()!;
    this.past.push({ state: current, key: "", time: 0 });
    return next;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }
}
