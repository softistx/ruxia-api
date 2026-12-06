// The groups' rules: pure, no I/O.

export const GROUP_MEMBERS_MAX = 100;
export const GROUP_NAME_MAX = 60;
export const GROUP_PERSONAS_MAX = 5;
export const GROUP_INVITES_MAX = 5;
// A group invitation link lives 7 days.
export const GROUP_INVITE_DAYS = 7;
// A persona that « answers all » does so only in a group of at most this many
// people.
export const RESPOND_ALL_HUMANS_MAX = 6;
// What a persona reads of the thread it answers, at most.
export const PERSONA_HISTORY = 30;
// The longest a persona's answer may take.
export const PERSONA_RUN_MS = 120_000;
export const GROUP_MEMORY_MAX = 50;
export const MEMORY_TEXT_MAX = 500;

// The colours a group takes (design tokens of the UI), the first by default.
export const GROUP_COLORS = [
  "primary",
  "secondary",
  "tertiary",
  "success",
  "warning",
  "info",
] as const;
export type GroupColor = (typeof GROUP_COLORS)[number];

export const groupRoles = ["ADMIN", "MEMBER"] as const;
export type GroupRole = (typeof groupRoles)[number];

const DAY_MS = 86_400_000;
export const inviteExpiry = (now: Date) =>
  new Date(now.getTime() + GROUP_INVITE_DAYS * DAY_MS);

const MENTION = /(?:^|[^a-z0-9_])@([a-z0-9_]{3,20})/gi;

// The `@handles` a text names, lower case, once each, in order.
export function mentionedHandles(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(MENTION)) {
    found.add((match[1] as string).toLowerCase());
  }
  return [...found];
}

// What a persona is called in a mention: its name without accents, spaces and
// punctuation turned to `_`, cut to 20 characters (`Luna Belle` is `luna_belle`).
export function personaHandle(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
}

// Whether an invited persona answers a message: when the message names it (or
// answers one of its own), or, with « answers all » on, while the group has at
// most `RESPOND_ALL_HUMANS_MAX` humans. A persona never answers a persona.
export function personaAnswers(input: {
  mentioned: boolean;
  respondsToAll: boolean;
  humans: number;
  fromPersona: boolean;
}) {
  if (input.fromPersona) return false;
  if (input.mentioned) return true;
  return input.respondsToAll && input.humans <= RESPOND_ALL_HUMANS_MAX;
}

type Member = { memberId: string; role: GroupRole };

export const adminsOf = (members: readonly Member[]) =>
  members.filter((m) => m.role === "ADMIN");

// Whether the member may leave without handing the group over: they are not
// the only admin, or they are alone.
export function mayLeave(members: readonly Member[], memberId: string) {
  const me = members.find((m) => m.memberId === memberId);
  if (!me || me.role !== "ADMIN") return true;
  return adminsOf(members).length > 1 || members.length === 1;
}

// A name as stored: trimmed, inner runs of spaces kept to one.
export const cleanName = (raw: string) => raw.trim().replace(/\s+/g, " ");
