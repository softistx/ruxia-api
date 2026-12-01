import { describe, expect, test } from "bun:test";
import { clipUploaded, voiceClipKind, voiceClipsKindName } from "./voice.media";
import { MAX_CLIPS } from "./voice.rules";

const viewer = (role: "member" | "admin" | null = "member") =>
  ({ viewer: { id: "u1", role } }) as never;

function kind(counts = 0, mayRead = true) {
  return voiceClipKind({
    clips: {
      mayRead: async () => mayRead,
      count: async () => counts,
      sweep: async () => {},
    },
    throttle: { uploads: () => async () => {} },
  });
}

describe("voiceClipKind", () => {
  test("is named voice-clips and takes audio up to 10 MiB", () => {
    const k = kind();
    expect(k.name).toBe(voiceClipsKindName);
    expect(k.accept).toContain("audio/webm");
    expect(k.accept).not.toContain("image/png");
    expect(k.maxBytes).toBe(10 * 1024 * 1024);
  });

  test("writes need a signed-in member", async () => {
    const k = kind();
    expect(await k.authorizeWrite(viewer("member"))).toBe(true);
    expect(await k.authorizeWrite(viewer(null))).toBe(false);
    expect(await k.authorizeWrite({ viewer: null } as never)).toEqual({
      code: "unauthenticated",
    });
  });

  test("reads are the uploader's alone", async () => {
    expect(await kind(0, true).authorizeRead(viewer(), "k" as never)).toBe(
      true,
    );
    expect(await kind(0, false).authorizeRead(viewer(), "k" as never)).toBe(
      false,
    );
    expect(
      await kind(0, true).authorizeRead(
        { viewer: null } as never,
        "k" as never,
      ),
    ).toBe(false);
  });

  test("the quota sweeps the stale clips before it counts", async () => {
    const order: string[] = [];
    const k = voiceClipKind({
      clips: {
        mayRead: async () => true,
        sweep: async () => void order.push("sweep"),
        count: async () => {
          order.push("count");
          return 0;
        },
      },
      throttle: { uploads: () => async () => {} },
    });
    expect(await k.quota?.(viewer() as never, {} as never)).toBe(true);
    expect(order).toEqual(["sweep", "count"]);
  });

  test("the quota is twenty clips held", async () => {
    expect(
      await kind(MAX_CLIPS - 1).quota?.(viewer() as never, {} as never),
    ).toBe(true);
    expect(
      await kind(MAX_CLIPS).quota?.(viewer() as never, {} as never),
    ).toEqual({
      code: "quota_exceeded",
      status: 402,
    });
  });
});

describe("clipUploaded", () => {
  const upload = { key: "k1", contentType: "audio/webm", size: 5 } as never;

  function ports(count: number) {
    const log: string[] = [];
    return {
      log,
      clips: {
        sweep: async () => void log.push("sweep"),
        record: async () => void log.push("record"),
        count: async () => count,
        forget: async () => void log.push("forget"),
      },
    };
  }

  test("sweeps, records and answers the key, never a URL", async () => {
    const p = ports(1);
    expect(await clipUploaded(p as never, upload, viewer())).toEqual({
      key: "k1",
      contentType: "audio/webm",
      size: 5,
    });
    expect(p.log).toEqual(["sweep", "record"]);
  });

  test("an upload past the quota after the record is removed and refused", async () => {
    const p = ports(MAX_CLIPS + 1);
    await expect(
      clipUploaded(p as never, upload, viewer()),
    ).rejects.toMatchObject({
      status: 402,
    });
    expect(p.log).toEqual(["sweep", "record", "forget"]);
  });

  test("needs a viewer", async () => {
    await expect(
      clipUploaded(ports(0) as never, upload, { viewer: null }),
    ).rejects.toThrow("needs a viewer");
  });
});
