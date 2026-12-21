import { createHash } from "node:crypto";
import { floorPubs, guestSubs } from "./integration.calls.floor.rules";
import type {
  CallMedia,
  IntegrationCallDocument,
  IntegrationCallMode,
  IntegrationCallParticipant,
} from "./integration.calls.model";

// The integration calls' rules: pure, no I/O; the clock is given.

// Between 2 and 8 people in a meeting; 1 to 250 (with a host) in a class.
export const MIN_PARTICIPANTS = 2;
export const MAX_PARTICIPANTS = 8;
export const MAX_CLASS_PARTICIPANTS = 250; // the hard ceiling of the config
// The most people one roster change names.
export const MAX_ROSTER_CHANGE = 100;
// The relay caps a token at 32 paths: past this many hosts, a guest listens
// to the whole room (only hosts publish there) instead of naming each host.
export const MAX_LISTED_HOSTS = 16;
// An open call nobody joined for this long ends itself (`EXPIRED`).
export const EXPIRE_AFTER_MS = 24 * 60 * 60 * 1000;
// The most a participant sends, all tracks together (kbit/s). The relay closes a
// session that stays above it for 5 s, and a class host may send a microphone
// (24), a camera (1200) and a screen (800) at once: 3000 leaves them headroom.
export const INTEGRATION_CALL_MAX_KBPS = 3000;

// The relay room of a call: its own space, never met by the member calls
// (`c-<id>`) or the voice sessions (`conversation-<id>`).
export const roomOf = (appId: string, callId: string) => `i-${appId}-${callId}`;

// A participant's relay id, derived from who they are for the consumer
// (`iss`, `sub`): the same person is the same id in every call, a valid
// broadcast name, and nothing readable of their identity.
export const participantKey = (iss: string, sub: string) =>
  `p-${createHash("sha256").update(`${iss}\n${sub}`).digest("hex").slice(0, 24)}`;

type RosterPersonInput = Pick<
  IntegrationCallParticipant,
  "iss" | "sub" | "displayName" | "role"
>;

const stored = (input: readonly RosterPersonInput[]) =>
  input.map(
    (p): IntegrationCallParticipant => ({
      key: participantKey(p.iss, p.sub),
      iss: p.iss,
      sub: p.sub,
      displayName: p.displayName.trim(),
      role: p.role,
      firstJoinAt: null,
      lastJoinAt: null,
      sessions: [],
    }),
  );

const distinctNamed = (people: readonly IntegrationCallParticipant[]) =>
  people.every((p) => p.displayName !== "") &&
  new Set(people.map((p) => p.key)).size === people.length;

// The participants as stored, or null when they do not fit the mode: a
// MEETING is 2 to 8 distinct named people, a CLASS 1 to `classMax` with a HOST.
export function normalParticipants(
  input: readonly RosterPersonInput[],
  mode: IntegrationCallMode = "MEETING",
  classMax: number = MAX_CLASS_PARTICIPANTS,
): IntegrationCallParticipant[] | null {
  const [min, max] =
    mode === "CLASS" ? [1, classMax] : [MIN_PARTICIPANTS, MAX_PARTICIPANTS];
  if (input.length < min || input.length > max) return null;
  const people = stored(input);
  if (!distinctNamed(people)) return null;
  if (mode === "CLASS" && !people.some((p) => p.role === "HOST")) return null;
  return people;
}

// The people a class gains, or null when they are none, 100 at most, not
// distinct and named, already listed, or would take it past `classMax`.
export function addedParticipants(
  current: readonly IntegrationCallParticipant[],
  input: readonly RosterPersonInput[],
  classMax: number = MAX_CLASS_PARTICIPANTS,
): IntegrationCallParticipant[] | null {
  if (input.length < 1 || input.length > MAX_ROSTER_CHANGE) return null;
  if (current.length + input.length > classMax) return null;
  const added = stored(input);
  if (!distinctNamed(added)) return null;
  const listed = new Set(current.map((p) => p.key));
  return added.some((p) => listed.has(p.key)) ? null : added;
}

// What removing people from a class comes to: their relay ids, or why not
// (`unknown`: none, a person twice, over 100, or someone not listed;
// `last-host`: no HOST would stay).
export function removedKeys(
  current: readonly IntegrationCallParticipant[],
  people: readonly { iss: string; sub: string }[],
): { keys: string[] } | { refused: "unknown" | "last-host" } {
  if (people.length < 1 || people.length > MAX_ROSTER_CHANGE) {
    return { refused: "unknown" };
  }
  const keys = people.map((p) => participantKey(p.iss, p.sub));
  const listed = new Set(current.map((p) => p.key));
  if (new Set(keys).size !== keys.length || keys.some((k) => !listed.has(k))) {
    return { refused: "unknown" };
  }
  const gone = new Set(keys);
  const kept = current.filter((p) => !gone.has(p.key));
  return kept.some((p) => p.role === "HOST")
    ? { keys }
    : { refused: "last-host" };
}

// The other participants' relay ids.
export const othersOf = (
  call: Pick<IntegrationCallDocument, "participants">,
  key: string,
) => call.participants.filter((p) => p.key !== key).map((p) => p.key);

// How long a call lasted, in whole seconds, from the first join to the end;
// null when nobody joined or it is still open.
export const durationOf = (
  call: Pick<IntegrationCallDocument, "firstJoinAt" | "endedAt">,
): number | null =>
  call.firstJoinAt === null || call.endedAt === null
    ? null
    : Math.max(
        0,
        Math.floor(
          (call.endedAt.getTime() - call.firstJoinAt.getTime()) / 1000,
        ),
      );

// Whether an open call has seen no join (or creation) for a day.
export const expired = (activeAt: Date, now: Date) =>
  now.getTime() - activeAt.getTime() >= EXPIRE_AFTER_MS;

export type { CallMedia };

// What a listed participant's relay token grants and what the client is told.
export type JoinGrant = {
  pubs: string[];
  subs: string[];
  publish: CallMedia[];
  screenUser: string | null;
  peerUsers: string[];
};

// A MEETING: everyone publishes their own broadcast and hears the others. A
// CLASS: a HOST publishes `<user>` and `<user>-screen` and hears everyone (a
// whole-room path, since the relay caps a token at 32 paths); a GUEST publishes
// nothing and hears the HOSTs, whose broadcasts and screens are all there is,
// unless a HOST gave them the floor: they then publish what it grants, and
// hear the other floor holders too (a token minted at the join, so a floor
// change is heard after a new join).
export function joinGrant(
  call: Pick<
    IntegrationCallDocument,
    "participants" | "mode" | "kind" | "floor"
  >,
  user: string,
): JoinGrant {
  const peers = othersOf(call, user);
  if (call.mode !== "CLASS") {
    return {
      pubs: [user],
      subs: peers,
      publish: call.kind === "VIDEO" ? ["AUDIO", "VIDEO"] : ["AUDIO"],
      screenUser: null,
      peerUsers: peers,
    };
  }
  const me = call.participants.find((p) => p.key === user);
  if (me?.role === "HOST") {
    return {
      pubs: [user, `${user}-screen`],
      subs: ["*"],
      publish: ["AUDIO", "VIDEO", "SCREEN"],
      screenUser: `${user}-screen`,
      peerUsers: peers,
    };
  }
  const hosts = call.participants.filter((p) => p.role === "HOST");
  const holders = call.floor.map((f) => f.key);
  const mine = call.floor.find((f) => f.key === user);
  return {
    pubs: mine ? floorPubs(user, mine.media) : [],
    subs: guestSubs(
      hosts.map((h) => h.key),
      holders.filter((k) => k !== user),
      MAX_LISTED_HOSTS,
    ),
    publish: mine ? mine.media : [],
    screenUser: mine?.media.includes("SCREEN") ? `${user}-screen` : null,
    peerUsers: [
      ...hosts.map((h) => h.key),
      ...holders.filter((k) => k !== user),
    ],
  };
}
