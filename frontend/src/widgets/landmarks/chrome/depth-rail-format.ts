/** A µm range as whole numbers, e.g. "69–79 µm"; "to" where a minus sign would meet the dash. */
export function formatRange(lo: number, hi: number): string {
  const [a, b] = [Math.round(lo), Math.round(hi)];
  return `${a}${a < 0 || b < 0 ? " to " : "–"}${b} µm`;
}
