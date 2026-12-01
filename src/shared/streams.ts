// A stream read up to `limit` bytes; more is undefined and the stream is closed.
export async function boundedBytes(
  stream: ReadableStream<Uint8Array>,
  limit: number,
) {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export type CappedOptions = {
  // Bytes allowed through; the stream errors with `tooLarge()` past them.
  limit: number;
  tooLarge: () => Error;
  // Time allowed from the stream's creation; the stream errors with `tooSlow()` past
  // it. Without it there is no clock (a quiet event stream may stay open).
  ms?: number;
  tooSlow?: () => Error;
  // Runs once when the stream is over, however it ends (done, error, cancel).
  onEnd?: () => void;
  // Runs when the reader cancels, with its reason (beside `onEnd`).
  onCancel?: (reason: unknown) => void;
};

// `source` counted: it errors once it passes `limit` bytes or `ms`, so a
// server that does not stop (or stalls) cannot hold a response open.
export function cappedStream(
  source: ReadableStream<Uint8Array>,
  options: CappedOptions,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const end = () => {
    clearTimeout(timer);
    if (over) return;
    over = true;
    options.onEnd?.();
  };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (options.ms === undefined) return;
      timer = setTimeout(() => {
        const error = (options.tooSlow ?? options.tooLarge)();
        end();
        void reader.cancel(error).catch(() => undefined);
        try {
          controller.error(error);
        } catch {
          // already closed
        }
      }, options.ms);
      // A stream the reader cancelled leaves nothing waiting on the timer.
      timer.unref();
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          end();
          controller.close();
          return;
        }
        size += value.byteLength;
        if (size > options.limit) {
          const error = options.tooLarge();
          end();
          void reader.cancel(error).catch(() => undefined);
          controller.error(error);
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        end();
        controller.error(error);
      }
    },
    cancel(reason) {
      end();
      options.onCancel?.(reason);
      return reader.cancel(reason).catch(() => undefined);
    },
  });
}
