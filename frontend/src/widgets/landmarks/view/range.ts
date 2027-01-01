/** A [lo, hi] slider range inside an extent: sliding keeps its width, resizing keeps the other end. */
export type Range = [number, number];

/** Narrowest range either end can be dragged to (µm). */
export const MIN_RANGE_UM = 5;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Move the whole range by `delta`, stopping (not shrinking) at the extent. */
export function slideRange([lo, hi]: Range, delta: number, [min, max]: Range): Range {
  const width = Math.min(hi - lo, max - min);
  const start = clamp(lo + delta, min, max - width);
  return [start, start + width];
}

/** Move one end toward `value`; it stops `MIN_RANGE_UM` short of the other end, which stays put. */
export function resizeRange([lo, hi]: Range, end: 0 | 1, value: number, [min, max]: Range): Range {
  return end === 0
    ? [clamp(value, min, Math.max(min, hi - MIN_RANGE_UM)), hi]
    : [lo, clamp(value, Math.min(max, lo + MIN_RANGE_UM), max)];
}
