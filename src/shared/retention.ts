// How long a deleted conversation or project can be restored, and then is
// purged after, in milliseconds: the team's purge delay (admin settings),
// read when it is needed so a change takes effect at once.
export type RestoreWindow = () => Promise<number>;

// The window while no purge delay is saved (30 days); the specs build on it.
export const RESTORE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
