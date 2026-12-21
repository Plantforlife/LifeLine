/** 在两个排序值之间取一个新值；缺哪边就往那边延伸 1 */
export function between(a: number | undefined, b: number | undefined): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return (b as number) - 1;
  if (b === undefined) return a + 1;
  return (a + b) / 2;
}

/** 两个排序值挤得太近时需要重新编号 */
export function tooClose(a: number | undefined, b: number | undefined): boolean {
  return a !== undefined && b !== undefined && Math.abs(b - a) < 1e-6;
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
