// Bun closes a connection that stays quiet for its idle timeout (10 s by
// default). A route that waits on a model server asks for more, for its own
// request only. `server.timeout` works on the request Bun handed to the
// server: a route's own `request` is that one, a request cloned on the way
// (the GraphQL body limit) is not.
type Serving = { timeout(request: Request, seconds: number): void };

// Longer than the Whisper deadline (130 s); Bun's own maximum is 255.
export const SLOW_SECONDS = 150;

// More time for `request`; nothing when no server runs (the specs).
export function allowSlow(server: Serving | undefined, request: Request) {
  server?.timeout(request, SLOW_SECONDS);
}
