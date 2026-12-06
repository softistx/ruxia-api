import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { recordedNotices } from "~/notify";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { appMongo } from "../../config/db";

const kit = authApp();
const now = () => new Date();

afterAll(clearSocial);

async function pair() {
  const notices = recordedNotices();
  const ah = uniqueHandle();
  const bh = uniqueHandle();
  const ada = await personOf(kit, { name: "Ada", handle: ah, now, notices });
  const bob = await personOf(kit, { name: "Bob", handle: bh, now, notices });
  return { ada, bob, ah, bh, notices };
}

describe("social notices", () => {
  test("a friend request and its acceptance raise notices", async () => {
    const { ada, bob, bh, notices } = await pair();
    await ada.friends.request(bh);
    expect(notices.events).toEqual([
      { type: "friend-request", to: bob.id, from: ada.id },
    ]);
    const [request] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(request?.id ?? "", true);
    expect(notices.events.at(-1)).toEqual({
      type: "friend-accepted",
      to: ada.id,
      from: bob.id,
    });
  });

  test("a declined request raises nothing more", async () => {
    const { ada, bob, bh, notices } = await pair();
    await ada.friends.request(bh);
    const [request] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(request?.id ?? "", false);
    expect(notices.events).toHaveLength(1);
  });

  test("a message raises a direct-message notice for the other member", async () => {
    const { ada, bob, bh, notices } = await pair();
    await ada.friends.request(bh);
    const [request] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(request?.id ?? "", true);
    const conv = await ada.direct.open(bob.id);
    await ada.direct.send({ conversationId: conv.id, body: "salut" });
    expect(notices.events.at(-1)).toEqual({
      type: "direct-message",
      to: bob.id,
      from: ada.id,
      conversationId: conv.id,
    });
    expect(JSON.stringify(notices.events)).not.toContain("salut");
  });

  test("muting is per member and shows in the view", async () => {
    const { ada, bob, bh } = await pair();
    await ada.friends.request(bh);
    const [request] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(request?.id ?? "", true);
    const conv = await ada.direct.open(bob.id);
    expect(conv.muted).toBe(false);
    await bob.direct.mute(conv.id, true);
    expect((await bob.direct.open(ada.id)).muted).toBe(true);
    expect((await ada.direct.open(bob.id)).muted).toBe(false);
    await bob.direct.mute(conv.id, false);
    expect((await bob.direct.open(ada.id)).muted).toBe(false);
  });

  test("a friend's picture shows, a stranger's does not", async () => {
    const { ada, bob, ah, bh } = await pair();
    const eve = await personOf(kit, {
      name: "Eve",
      handle: uniqueHandle(),
      now,
    });
    await appMongo.db.members.raw.updateOne(
      { _id: bob.id },
      { $set: { picture: "https://clavix.test/p/bob.png" } },
    );
    expect((await eve.profiles.byHandle(bh)).pictureUrl).toBeNull();
    await ada.friends.request(bh);
    const [request] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(request?.id ?? "", true);
    expect((await ada.profiles.byHandle(bh)).pictureUrl).toBe(
      "https://clavix.test/p/bob.png",
    );
    expect(ah).toBeDefined();
  });
});
