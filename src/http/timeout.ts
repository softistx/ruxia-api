// Bun closes a connection that stays quiet for its idle timeout (10 s by
// default). A route that waits on a model server (`transcribe`, `/speech`)
// asks for more, for its own request only, instead of raising the limit of
// every connection.
type Serving = { timeout(request: Request, seconds: number): void };

// Longer than the Whisper deadline (130 s); Bun's own maximum is 255.
export const SLOW_SECONDS = 150;

let serving: Serving | undefined;

// The running server, given once `app.listen` returned it.
export function serveWith(server: Serving) {
  serving = server;
}

// More time for `request`; nothing when no server runs (the specs).
export function allowSlow(request: Request, seconds: number) {
  serving?.timeout(request, seconds);
}
