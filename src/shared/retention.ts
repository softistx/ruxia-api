// How long a deleted conversation or project can be restored, and then is
// purged after, in milliseconds: the team's purge delay (admin settings),
// read when it is needed so a change takes effect at once.
export type RestoreWindow = () => Promise<number>;
