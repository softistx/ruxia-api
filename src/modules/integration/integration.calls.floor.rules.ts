import type {
  CallMedia,
  IntegrationCallDocument,
  IntegrationCallFloor,
} from "./integration.calls.model";

// The floor of a class: which GUESTs a HOST let publish. Pure, no I/O.

// The most GUESTs that hold the floor at once.
export const MAX_FLOOR = 6;
// The relay caps a token at 32 paths.
const MAX_TOKEN_PATHS = 32;

const ORDER: readonly CallMedia[] = ["AUDIO", "VIDEO", "SCREEN"];

// The media of a grant, once each and in a fixed order; null when none.
export function floorMedia(media: readonly CallMedia[]): CallMedia[] | null {
  const wanted = new Set(media);
  const kept = ORDER.filter((m) => wanted.has(m));
  return kept.length === 0 ? null : kept;
}

// What a floor entry lets a GUEST publish on the relay: `<user>` for sound or
// picture, `<user>-screen` for the screen.
export function floorPubs(user: string, media: readonly CallMedia[]) {
  const pubs: string[] = [];
  if (media.includes("AUDIO") || media.includes("VIDEO")) pubs.push(user);
  if (media.includes("SCREEN")) pubs.push(`${user}-screen`);
  return pubs;
}

// What a GUEST hears: the HOSTs and the floor holders, each with a screen path;
// the whole room when that would pass the relay's cap (only hosts and holders
// publish there).
export function guestSubs(
  hosts: readonly string[],
  holders: readonly string[],
  maxHosts: number,
) {
  const listed = [...hosts, ...holders].flatMap((k) => [k, `${k}-screen`]);
  return hosts.length > maxHosts || listed.length > MAX_TOKEN_PATHS
    ? ["*"]
    : listed;
}

export type FloorChange =
  | { floor: IntegrationCallFloor }
  | { refused: "not-host" | "not-listed" | "host" | "media" | "full" };

// Whether `by` may act as a HOST of the call.
export const isHost = (
  call: Pick<IntegrationCallDocument, "participants">,
  key: string,
) => call.participants.some((p) => p.key === key && p.role === "HOST");

// The floor entry a grant comes to, or why not. A HOST publishes anyway, so
// the floor is for GUESTs only.
export function planGrant(
  call: Pick<IntegrationCallDocument, "participants" | "floor">,
  by: string,
  to: string,
  media: readonly CallMedia[],
  now: Date,
): FloorChange {
  if (!isHost(call, by)) return { refused: "not-host" };
  const target = call.participants.find((p) => p.key === to);
  if (!target) return { refused: "not-listed" };
  if (target.role === "HOST") return { refused: "host" };
  const kept = floorMedia(media);
  if (!kept) return { refused: "media" };
  const held = call.floor.some((f) => f.key === to);
  if (!held && call.floor.length >= MAX_FLOOR) return { refused: "full" };
  return {
    floor: {
      key: to,
      iss: target.iss,
      sub: target.sub,
      media: kept,
      since: now,
    },
  };
}

// What a mute leaves a floor holder: their media without the muted ones; null
// when nothing is left (the floor is taken back).
export function mutedMedia(
  held: readonly CallMedia[],
  muted: readonly CallMedia[],
): CallMedia[] | null {
  const gone = new Set(muted);
  return floorMedia(held.filter((m) => !gone.has(m)));
}
