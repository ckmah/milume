/**
 * Routes zarrita's zstd decoding through a few workers: an image chunk is tens of MB,
 * and decoding it on the main thread stalls the view. Where a worker cannot start
 * (a notebook that forbids blob workers), chunks decode on the main thread as before.
 */
import { registry } from "zarrita";
import Zstd from "numcodecs/zstd";

import ZstdWorker from "./zstd-worker?worker&inline";

type Reply = { id: number; out?: Uint8Array; error?: string };
type Job = { resolve: (out: Uint8Array) => void; reject: (err: unknown) => void; bytes: Uint8Array };

const WORKERS = 3;

let installed = false;

export function installWorkerZstd(): void {
  if (installed) return;
  installed = true;

  const inline = Zstd.fromConfig({ id: "zstd", level: 1 });
  const jobs = new Map<number, Job>();
  let pool: Worker[] | null = null;
  let broken = false;
  let next = 0;

  const onMainThread = async (bytes: Uint8Array) => new Uint8Array(await inline.decode(bytes));

  function fail() {
    broken = true;
    pool?.forEach((w) => w.terminate());
    for (const job of jobs.values()) onMainThread(job.bytes).then(job.resolve, job.reject);
    jobs.clear();
  }

  function start(): Worker[] {
    return Array.from({ length: WORKERS }, () => {
      const worker = new ZstdWorker();
      worker.onerror = fail;
      worker.onmessage = (e: MessageEvent<Reply>) => {
        const job = jobs.get(e.data.id);
        if (!job) return;
        jobs.delete(e.data.id);
        if (e.data.out) job.resolve(e.data.out);
        else job.reject(new Error(e.data.error));
      };
      return worker;
    });
  }

  function decode(bytes: Uint8Array): Promise<Uint8Array> {
    if (!broken && !pool) {
      try {
        pool = start();
      } catch {
        broken = true;
      }
    }
    if (broken || !pool) return onMainThread(bytes);
    const id = next++;
    // The worker gets its own copy to keep; `bytes` stays for the fallback.
    const copy = new Uint8Array(bytes);
    return new Promise((resolve, reject) => {
      jobs.set(id, { resolve, reject, bytes });
      pool![id % pool!.length]!.postMessage({ id, bytes: copy }, [copy.buffer]);
    });
  }

  const codec = { kind: "bytes_to_bytes" as const, decode, encode: (b: Uint8Array) => inline.encode(b) };
  registry.set("zstd", (async () => ({ fromConfig: () => codec })) as unknown as Parameters<typeof registry.set>[1]);
}
