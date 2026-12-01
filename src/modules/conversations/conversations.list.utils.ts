import type { CursorPage } from "@softistx/mongo";
import { invalidCursor } from "./conversations.errors";

// A conversation is unread when it was written after the owner last read it.
// A conversation with no read mark (written before the marks existed) is read.
export const unreadFilter = {
  lastReadAt: { $ne: null },
  $expr: { $gt: ["$lastMessageAt", "$lastReadAt"] },
} as const;

export const isUnread = (c: { lastMessageAt: Date; lastReadAt: Date | null }) =>
  c.lastReadAt !== null && c.lastMessageAt > c.lastReadAt;

type Segment = "pinned" | "rest";
const PREFIX = { pinned: "p:", rest: "r:" } as const;

// The live list is two segments read one after the other, each by
// `lastMessageAt`: the pinned conversations, then the others. Its cursor
// carries the segment it stands in (`p:` or `r:`, then the segment's own
// cursor, which may be empty at a segment's start).
export function readSegment(after: string | null | undefined): {
  segment: Segment;
  cursor: string | undefined;
} {
  if (after === null || after === undefined || after === "") {
    return { segment: "pinned", cursor: undefined };
  }
  for (const segment of ["pinned", "rest"] as const) {
    if (after.startsWith(PREFIX[segment])) {
      return {
        segment,
        cursor: after.slice(PREFIX[segment].length) || undefined,
      };
    }
  }
  throw invalidCursor();
}

// One page across the two segments. `read` pages one segment (its filter,
// the cursor, how many): the pinned one fills the page first, the rest takes
// what is left.
export async function pinnedFirst<T>(
  after: string | null | undefined,
  limit: number,
  read: (
    segment: Segment,
    cursor: string | undefined,
    limit: number,
  ) => Promise<CursorPage<T>>,
): Promise<CursorPage<T>> {
  const start = readSegment(after);
  const items: T[] = [];
  let segment = start.segment;
  let cursor = start.cursor;
  if (segment === "pinned") {
    const page = await read("pinned", cursor, limit);
    items.push(...page.items);
    if (page.nextCursor !== null) {
      return { ...page, nextCursor: `${PREFIX.pinned}${page.nextCursor}` };
    }
    segment = "rest";
    cursor = undefined;
  }
  const left = limit - items.length;
  if (left === 0) return { items, nextCursor: PREFIX.rest };
  const page = await read(segment, cursor, left);
  return {
    items: [...items, ...page.items],
    nextCursor:
      page.nextCursor === null ? null : `${PREFIX.rest}${page.nextCursor}`,
  };
}
