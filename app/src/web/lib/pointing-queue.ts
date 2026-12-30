/**
 * The writes of the pointing boxes. A box answers a click at once; the writes of one row follow each other (never two at
 * a time, so answers cannot cross) and end on the last state asked for, however fast the clicks were.
 */
export interface PointingWrite {
  /** Saves a state; false (or a rejection) when it was not saved. */
  send: (cleared: boolean) => Promise<boolean>;
  saved: (cleared: boolean) => void;
  /** The last state asked for could not be saved; `cleared` is what the server still holds. */
  failed: (cleared: boolean) => void;
}

export function pointingQueue() {
  /** The state asked for, for each row being written. */
  const wanted = new Map<string, boolean>();
  let waiting: (() => void)[] = [];
  let version = 0;

  async function point(id: string, next: boolean, write: PointingWrite): Promise<void> {
    version++;
    const busy = wanted.has(id);
    wanted.set(id, next);
    if (busy) return;
    let stored = !next;
    while (wanted.get(id) !== stored) {
      const value = wanted.get(id)!;
      const ok = await write.send(value).catch(() => false);
      version++;
      if (ok) {
        stored = value;
        write.saved(value);
      } else if (wanted.get(id) === value) {
        write.failed(stored);
        break;
      }
    }
    wanted.delete(id);
    if (wanted.size === 0) {
      for (const resolve of waiting) resolve();
      waiting = [];
    }
  }

  return {
    point,
    /** Changes with every click and every answer: a list read across a change may be stale. */
    get version() {
      return version;
    },
    /** A write made outside the queue. */
    touch: () => void version++,
    /** Resolves once nothing is being written. */
    idle: (): Promise<void> => (wanted.size === 0 ? Promise.resolve() : new Promise((resolve) => waiting.push(resolve))),
  };
}
