export interface ScreenKind {
  isInternal: boolean;
  isPrimary: boolean;
}

/** Экран для зала: не тот, на котором открыт редактор; лучше внешний и не главный. */
export function otherScreen<S extends ScreenKind>(all: S[], current: S): S | null {
  const rank = (s: S) => (s.isInternal ? 2 : 0) + (s.isPrimary ? 1 : 0);
  return all.filter((s) => s !== current).sort((a, b) => rank(a) - rank(b))[0] ?? null;
}
