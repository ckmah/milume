import { type BrickEntry, type BrickKey, IN_FLIGHT, brickBox, brickId } from "./bricks";
import type { BrickTexels, VolumeSource } from "./volume-source";

/**
 * The one stateful actor of the bricks: which are loading, ready, or failed,
 * and their texels. The engine only calls `want`; fetch completion is the
 * store's own write, and `onChange` tells the engine to rebuild its layers.
 */
export class BrickStore {
  private readonly map = new Map<string, BrickEntry>();
  private readonly texels = new Map<string, BrickTexels>();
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
        continue;
      }
      this.queue.push(key);
    }
    this.pump(now);
  }

  entries(): ReadonlyMap<string, BrickEntry> {
    return this.map;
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
        },
        (err: unknown) => {
          if (this.disposed || this.map.get(id) !== entry) return;
          entry.state = "failed";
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
