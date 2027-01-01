import { type BrickEntry, type BrickKey, IN_FLIGHT, brickBox, brickId } from "./bricks";
import type { BrickTexels, VolumeSource } from "./volume-source";

/** A failed brick is asked for again this many times in all, waiting longer each time. */
export const MAX_ATTEMPTS = 3;
export const RETRY_MS = 500;

/**
 * The one stateful actor of the bricks: which are loading, ready, or failed,
 * and their texels. The engine only calls `want`; fetch completion is the
 * store's own write, and `onChange` tells the engine to rebuild its layers.
 */
export class BrickStore {
  private readonly map = new Map<string, BrickEntry>();
  private readonly texels = new Map<string, BrickTexels>();
  private readonly failures = new Map<string, { count: number; after: number }>();
  private queue: BrickKey[] = [];
  private running = 0;
  private disposed = false;

  constructor(
    private readonly source: VolumeSource,
    private readonly onChange: () => void,
  ) {}

  /**
   * Idempotent: these keys, nearest first, are what the view needs now. Missing
   * ones are queued in that order; queued ones no longer wanted are dropped; an
   * in-flight fetch is never cancelled (its chunk lands in the cache anyway).
   */
  want(keys: readonly BrickKey[], now: number): void {
    this.queue = [];
    for (const key of keys) {
      const id = brickId(key);
      const hit = this.map.get(id);
      if (hit) {
        hit.lastWanted = now;
        const failure = hit.state === "failed" ? this.failures.get(id) : undefined;
        if (!failure || failure.count >= MAX_ATTEMPTS || now < failure.after) continue;
        this.map.delete(id);
      }
      this.queue.push(key);
    }
    this.pump(now);
  }

  entries(): ReadonlyMap<string, BrickEntry> {
    return this.map;
  }

  /** Whether this brick failed every attempt. */
  gaveUp(id: string): boolean {
    return (this.failures.get(id)?.count ?? 0) >= MAX_ATTEMPTS;
  }

  /** Texels of a ready brick. */
  brick(id: string): BrickTexels | null {
    return this.texels.get(id) ?? null;
  }

  /** Drops every settled brick not in `keep`; a brick still loading stays until it lands. */
  evict(keep: ReadonlySet<string>): void {
    for (const [id, e] of this.map) {
      if (keep.has(id) || e.state === "loading") continue;
      this.map.delete(id);
      this.texels.delete(id);
    }
  }

  counts(): { loading: number; ready: number; failed: number; bytes: number } {
    const n = { loading: 0, ready: 0, failed: 0, bytes: 0 };
    for (const e of this.map.values()) {
      n[e.state]++;
      n.bytes += e.bytes;
    }
    return n;
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
    this.map.clear();
    this.texels.clear();
  }

  private pump(now: number): void {
    while (this.running < IN_FLIGHT && this.queue.length) {
      const key = this.queue.shift()!;
      const id = brickId(key);
      const level = this.source.levels[key.level]!;
      const entry: BrickEntry = { box: brickBox(level, key), state: "loading", lastWanted: now, readyAt: 0, bytes: 0 };
      this.map.set(id, entry);
      this.running++;
      this.source.read(key).then(
        (texels) => {
          if (this.disposed || this.map.get(id) !== entry) return;
          this.texels.set(id, texels);
          entry.state = "ready";
          entry.readyAt = performance.now();
          entry.bytes = texels.bytes;
          this.failures.delete(id);
        },
        (err: unknown) => {
          if (this.disposed || this.map.get(id) !== entry) return;
          entry.state = "failed";
          const count = (this.failures.get(id)?.count ?? 0) + 1;
          const wait = RETRY_MS * count;
          this.failures.set(id, { count, after: performance.now() + wait });
          // Nothing else may rebuild a still view, so ask for that once the wait is over.
          if (count < MAX_ATTEMPTS) setTimeout(() => !this.disposed && this.onChange(), wait + 10);
          console.warn(`brick ${id}:`, err);
        },
      ).finally(() => {
        this.running--;
        if (this.disposed) return;
        this.pump(performance.now());
        this.onChange();
      });
    }
  }
}
