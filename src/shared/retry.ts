// Runs `write` again when it lost a MongoDB write conflict (code 112, or an
// error labelled `TransientTransactionError`), within a small budget, then
// throws `exhausted()`. `@softistx/mongo`'s `transaction` already reruns its
// callback on a transient error (`retryTransient`, on by default), so this
// wrapper is thin: it covers the conflict that surfaces outside that rerun and
// gives the caller one place to say "the client may send it again".
export const attempts = 5;

// The server's code is `code` on a raw driver error and `serverCode` on the
// `DataError` / `ConflictError` that `@softistx/mongo`'s `transaction` throws
// (its own `code` is then a label such as "DATABASE").
const serverCodeOf = (error: unknown) => {
  const { code, serverCode } = error as { code?: unknown; serverCode?: number };
  return serverCode ?? (typeof code === "number" ? code : undefined);
};

export const isWriteConflict = (error: unknown) => {
  const { errorLabels } = error as { errorLabels?: string[] };
  return (
    serverCodeOf(error) === 112 ||
    errorLabels?.includes("TransientTransactionError") === true
  );
};

// A duplicate key (11000): two first writes of one unique key (an upsert race,
// such as the first spend of a month) lose to each other; the loser's rerun
// finds the winner's document and updates it. Only a caller whose write is an
// upsert on its unique key opts in (`also`); elsewhere a duplicate is a real
// conflict and is thrown.
export const isDuplicateKey = (error: unknown) => serverCodeOf(error) === 11000;

export async function retryWriteConflicts<T>(
  write: () => Promise<T>,
  exhausted: () => Error,
  also: (error: unknown) => boolean = () => false,
): Promise<T> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (!isWriteConflict(error) && !also(error)) throw error;
      if (attempt === attempts) throw exhausted();
    }
  }
  throw exhausted();
}
