import { describe, expect, test } from "bun:test";
import { isUnread, pinnedFirst, readSegment } from "./conversations.list.utils";

const page = (items: number[], nextCursor: string | null) => ({
  items,
  nextCursor,
});

describe("readSegment", () => {
  test("starts on the pinned segment without a cursor", () => {
    for (const after of [undefined, null, ""]) {
      expect(readSegment(after)).toEqual({
        segment: "pinned",
        cursor: undefined,
      });
    }
  });

  test("reads the segment and its own cursor", () => {
    expect(readSegment("p:abc")).toEqual({ segment: "pinned", cursor: "abc" });
    expect(readSegment("r:abc")).toEqual({ segment: "rest", cursor: "abc" });
    expect(readSegment("r:")).toEqual({ segment: "rest", cursor: undefined });
  });

  test("refuses a cursor with no segment", () => {
    expect(() => readSegment("garbage")).toThrow();
  });
});

describe("pinnedFirst", () => {
  test("a pinned page that is not the last keeps the pinned segment", async () => {
    const result = await pinnedFirst(null, 2, async () => page([1, 2], "n"));
    expect(result).toEqual(page([1, 2], "p:n"));
  });

  test("a pinned page that fills exactly hands over to the rest", async () => {
    const result = await pinnedFirst(null, 2, async () => page([1, 2], null));
    expect(result).toEqual(page([1, 2], "r:"));
  });

  test("a short pinned page is completed by the rest", async () => {
    const asked: number[] = [];
    const result = await pinnedFirst(null, 3, async (segment, _cursor, n) => {
      asked.push(n);
      return segment === "pinned" ? page([1], null) : page([2, 3], "m");
    });
    expect(asked).toEqual([3, 2]);
    expect(result).toEqual(page([1, 2, 3], "r:m"));
  });

  test("a rest cursor skips the pinned segment", async () => {
    const segments: string[] = [];
    const result = await pinnedFirst("r:m", 2, async (segment, cursor) => {
      segments.push(`${segment}:${cursor}`);
      return page([9], null);
    });
    expect(segments).toEqual(["rest:m"]);
    expect(result).toEqual(page([9], null));
  });
});

describe("isUnread", () => {
  const at = (n: number) => new Date(n);
  test("no mark counts as read", () => {
    expect(isUnread({ lastMessageAt: at(5), lastReadAt: null })).toBe(false);
  });
  test("a mark before the last message is unread", () => {
    expect(isUnread({ lastMessageAt: at(5), lastReadAt: at(3) })).toBe(true);
  });
  test("a mark at or after the last message is read", () => {
    expect(isUnread({ lastMessageAt: at(5), lastReadAt: at(5) })).toBe(false);
    expect(isUnread({ lastMessageAt: at(5), lastReadAt: at(7) })).toBe(false);
  });
});
