import { beforeAll, describe, expect, test } from "bun:test";
import { memoryBucket } from "~/media";
import { appMongo } from "../../config/db";
import { VoiceClips } from "./voice.clips.service";
import { clipPlace } from "./voice.media";
import { CLAIM_TTL_MS, CLIP_MAX_BYTES, CLIP_TTL_MS } from "./voice.rules";

beforeAll(async () => {
  await appMongo.db.voiceClips.raw.deleteMany({});
});

const known = new Map<string, string>();
const key = (name: string) => {
  const found = known.get(name) ?? crypto.randomUUID();
  known.set(name, found);
  return found;
};
const owner = "00000000-0000-7000-8000-0000000000a1";
const other = "00000000-0000-7000-8000-0000000000b2";

function clips(now = () => new Date()) {
  const { bucket, objects } = memoryBucket();
  const warnings: string[] = [];
  const service = new VoiceClips(
    appMongo,
    bucket,
    (m) => warnings.push(m),
    now,
  );
  return { service, bucket, objects, warnings };
}

async function stored(
  kit: ReturnType<typeof clips>,
  who: string,
  key: string,
  bytes = new Uint8Array([1, 2, 3]),
) {
  await kit.bucket.put(clipPlace(key), new Blob([bytes as BlobPart]), {
    type: "audio/webm",
  });
  await kit.service.record(who, {
    key,
    mime: "audio/webm",
    bytes: bytes.length,
  });
}

describe("VoiceClips", () => {
  test("a clip is its uploader's alone", async () => {
    const kit = clips();
    await stored(kit, owner, key("k-own"));
    expect(await kit.service.mayRead(owner, key("k-own"))).toBe(true);
    expect(await kit.service.mayRead(other, key("k-own"))).toBe(false);
    expect(await kit.service.read(other, key("k-own"))).toBeUndefined();
    expect(await kit.service.count(owner)).toBeGreaterThanOrEqual(1);
  });

  test("read returns the bytes and the type; forget removes record and file", async () => {
    const kit = clips();
    await stored(kit, owner, key("k-read"));
    const read = await kit.service.read(owner, key("k-read"));
    expect([...(read?.bytes ?? [])]).toEqual([1, 2, 3]);
    expect(read?.type).toBe("audio/webm");
    await kit.service.forget(owner, key("k-read"));
    expect(await kit.service.read(owner, key("k-read"))).toBeUndefined();
    expect(kit.objects.size).toBe(0);
    await kit.service.forget(owner, key("k-read"));
    expect(kit.warnings).toEqual([]);
  });

  test("of two concurrent reads exactly one claims the clip", async () => {
    const kit = clips();
    await stored(kit, owner, key("k-race"));
    const reads = await Promise.all(
      Array.from({ length: 8 }, () => kit.service.read(owner, key("k-race"))),
    );
    expect(reads.filter((read) => read !== undefined)).toHaveLength(1);
  });

  test("a released clip can be claimed again; a stale claim too", async () => {
    let elapsed = 0;
    const kit = clips(() => new Date(Date.now() + elapsed));
    await stored(kit, owner, key("k-release"));
    expect(await kit.service.read(owner, key("k-release"))).toBeDefined();
    expect(await kit.service.read(owner, key("k-release"))).toBeUndefined();
    await kit.service.release(owner, key("k-release"));
    expect(await kit.service.read(owner, key("k-release"))).toBeDefined();
    // The claim of a request that died is taken over once it is stale.
    expect(await kit.service.read(owner, key("k-release"))).toBeUndefined();
    elapsed = CLAIM_TTL_MS + 1000;
    expect(await kit.service.read(owner, key("k-release"))).toBeDefined();
  });

  test("a record whose file is gone reads as missing", async () => {
    const kit = clips();
    await kit.service.record(owner, {
      key: key("k-gone"),
      mime: "audio/webm",
      bytes: 1,
    });
    expect(await kit.service.read(owner, key("k-gone"))).toBeUndefined();
  });

  test("a file larger than the cap is not read", async () => {
    const kit = clips();
    await stored(kit, owner, key("k-big"), new Uint8Array(CLIP_MAX_BYTES + 1));
    expect(await kit.service.read(owner, key("k-big"))).toBeUndefined();
    // A file that cannot be read is not kept: record and file are removed.
    expect(await kit.service.mayRead(owner, key("k-big"))).toBe(false);
    expect(kit.objects.size).toBe(0);
  });

  test("a file that cannot be removed is logged, the record is gone", async () => {
    const kit = clips();
    await stored(kit, owner, key("k-stuck"));
    kit.bucket.delete = async () => {
      throw new Error("bucket down");
    };
    await kit.service.forget(owner, key("k-stuck"));
    expect(kit.warnings).toHaveLength(1);
    expect(await kit.service.mayRead(owner, key("k-stuck"))).toBe(false);
  });

  test("sweep removes the clips older than the retention, only the owner's", async () => {
    const kit = clips(() => new Date(Date.now() + CLIP_TTL_MS + 1000));
    await stored(kit, owner, key("k-old"));
    await stored(kit, other, key("k-others"));
    await kit.service.sweep(owner);
    expect(await kit.service.mayRead(owner, key("k-old"))).toBe(false);
    expect(await kit.service.mayRead(other, key("k-others"))).toBe(true);
    const fresh = clips();
    await stored(fresh, owner, key("k-fresh"));
    await fresh.service.sweep(owner);
    expect(await fresh.service.mayRead(owner, key("k-fresh"))).toBe(true);
  });

  test("sweepAll removes the stale clips of every member, at most a batch", async () => {
    const kit = clips(() => new Date(Date.now() + CLIP_TTL_MS + 1000));
    await kit.service.sweepAll(10_000);
    await stored(kit, owner, key("k-all-1"));
    await stored(kit, other, key("k-all-2"));
    await stored(kit, owner, key("k-all-3"));
    const taken = await kit.service.sweepAll(2);
    expect(taken).toBe(2);
    let left = 0;
    for (const name of ["k-all-1", "k-all-2", "k-all-3"]) {
      const who = name === "k-all-2" ? other : owner;
      if (await kit.service.mayRead(who, key(name))) left += 1;
    }
    expect(left).toBeLessThanOrEqual(1);
    await kit.service.sweepAll(100);
    expect(await kit.service.mayRead(owner, key("k-all-3"))).toBe(false);
  });

  test("an adopted clip is readable by the conversation's members only, and kept", async () => {
    const conversationId = `spec-direct-${crypto.randomUUID()}`;
    const third = "00000000-0000-7000-8000-0000000000c3";
    await appMongo
      .as(owner)
      .db.directConversations.upsert(
        { _id: conversationId },
        { memberIds: [owner, other] },
      );
    const kit = clips(() => new Date(Date.now() + CLIP_TTL_MS + 1000));
    await stored(kit, owner, key("k-adopted"));
    await kit.service.adopt(owner, key("k-adopted"), conversationId);
    expect(await kit.service.mayRead(other, key("k-adopted"))).toBe(true);
    expect(await kit.service.mayRead(third, key("k-adopted"))).toBe(false);
    // Out of the quota and of the purge.
    expect(await kit.service.count(owner)).toBe(0);
    await kit.service.sweepAll(10_000);
    expect(await kit.service.mayRead(other, key("k-adopted"))).toBe(true);
    await appMongo.db.directConversations.raw.deleteOne({
      _id: conversationId,
    });
  });
});
