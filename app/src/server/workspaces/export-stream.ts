import type { Database } from "../db";
import type { Transaction } from "./scoped/export";

interface Options {
  /** Milliseconds without a read after which the export is given up. */
  stallMs: number;
  /** The request: its client leaving ends the export, even before the first read. */
  signal: AbortSignal;
  /** Called once, when the transaction is over, however it ended. */
  onEnd(): void;
}

type Opened<E> = { error: E } | { chunks: AsyncIterable<string> };

/**
 * Runs `open` in one read-only snapshot and sends what it produces as the client reads: a chunk is only asked for when
 * the previous one is gone. The transaction lasts as long as the reading. A failure errors the stream, so the download
 * fails instead of ending on a shorter file.
 */
export function snapshotStream<E>(database: Database, { stallMs, signal, onEnd }: Options, open: (tx: Transaction) => Promise<Opened<E>>) {
  return new Promise<{ error: E } | { body: ReadableStream<Uint8Array> }>((resolve, reject) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    let asked = false;
    let abandoned: Error | undefined;
    let wake: (() => void) | undefined;
    const abandon = () => {
      abandoned ??= new Error("export_abandoned");
      wake?.();
    };
    signal.addEventListener("abort", abandon, { once: true });
    if (signal.aborted) abandon();
    const body = new ReadableStream<Uint8Array>(
      {
        start: (c) => void (controller = c),
        pull: () => {
          asked = true;
          wake?.();
        },
        cancel: abandon,
      },
      { highWaterMark: 0 },
    );
    /** Resolves at the next read. */
    const read = () =>
      new Promise<void>((done, fail) => {
        const timer = setTimeout(() => fail(new Error("export_stalled")), stallMs);
        wake = () => {
          if (!abandoned && !asked) return;
          wake = undefined;
          clearTimeout(timer);
          asked = false;
          if (abandoned) fail(abandoned);
          else done();
        };
        wake();
      });

    let streaming = false;
    let refused: { error: E } | undefined;
    const encoder = new TextEncoder();
    database.db
      .transaction(
        async (tx) => {
          const opened = await open(tx);
          if ("error" in opened) return void (refused = opened);
          streaming = true;
          resolve({ body });
          const chunks = opened.chunks[Symbol.asyncIterator]();
          for (;;) {
            await read();
            const next = await chunks.next();
            if (abandoned) throw abandoned;
            if (next.done) return;
            controller.enqueue(encoder.encode(next.value));
          }
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      )
      .then(
        () => {
          onEnd();
          if (refused) resolve(refused);
          else if (!abandoned) controller.close();
        },
        (error) => {
          onEnd();
          // Nothing to tell a stream the client cancelled: `error` does nothing there.
          if (streaming) controller.error(error);
          else reject(error);
        },
      )
      .finally(() => signal.removeEventListener("abort", abandon));
  });
}
