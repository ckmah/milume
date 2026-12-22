/// <reference lib="webworker" />
/** Decodes zstd chunks off the main thread. */
import Zstd from "numcodecs/zstd";

const codec = Zstd.fromConfig({ id: "zstd", level: 1 });

self.onmessage = async (e: MessageEvent<{ id: number; bytes: Uint8Array }>) => {
  const { id, bytes } = e.data;
  const post = (self as unknown as Worker).postMessage.bind(self) as (msg: unknown, transfer?: Transferable[]) => void;
  try {
    // A copy: the decoder's output can be a view of its wasm heap.
    const out = new Uint8Array(await codec.decode(bytes));
    post({ id, out }, [out.buffer]);
  } catch (err) {
    post({ id, error: String(err) });
  }
};
