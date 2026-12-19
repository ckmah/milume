export function motionSkipped(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as { __milumeSkipMotion?: boolean };
  if (w.__milumeSkipMotion) return true;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
}
