import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { localDirectEvents } from "../direct.events";

const kit = authApp();
const now = () => new Date();
afterAll(clearSocial);

async function friends() {
  const events = localDirectEvents();
  const ada = await personOf(kit, {
    name: "Ada",
    handle: uniqueHandle(),
    events,
    now,
  });
  const bobHandle = uniqueHandle();
  const bob = await personOf(kit, {
    name: "Bob",
    handle: bobHandle,
    events,
    now,
  });
  await ada.friends.request(bobHandle);
  const [request] = await bob.friends.requests("INCOMING");
  await bob.friends.respond(request?.id ?? "", true);
  return { ada, bob };
}

describe("PresenceService", () => {
  test("defaults show everything; a friend seen now is online", async () => {
    const { ada, bob } = await friends();
    expect(await ada.presence.mine()).toMatchObject({
      showPresence: true,
      showTyping: true,
      showReceipts: true,
      ghost: false,
    });
    await bob.presence.touch();
    const [seen] = await ada.presence.ofFriends();
    expect(seen).toMatchObject({ memberId: bob.id, online: true });
    expect(seen?.lastSeenAt).not.toBeNull();
  });

  test("ofMembers and of() read friends only, reciprocally, in one batch", async () => {
    const { ada, bob } = await friends();
    const stranger = await personOf(kit, {
      name: "Eve",
      handle: uniqueHandle(),
      events: localDirectEvents(),
      now,
    });
    await bob.presence.touch();
    await stranger.presence.touch();
    const views = await ada.presence.ofMembers([bob.id, stranger.id, ada.id]);
    expect(views.get(bob.id)).toMatchObject({ online: true });
    expect(views.get(stranger.id)).toMatchObject({
      online: false,
      lastSeenAt: null,
    });
    expect(views.get(ada.id)?.online).toBe(false);
    const [one, two] = await Promise.all([
      ada.presence.of(bob.id),
      ada.presence.of(stranger.id),
    ]);
    expect(one.online).toBe(true);
    expect(two.online).toBe(false);
    // the viewer opting out hides the friend too
    await ada.presence.update({ showPresence: false });
    expect((await ada.presence.of(bob.id)).online).toBe(false);
    await ada.presence.update({ showPresence: true });
    // a friend in ghost mode is hidden
    await bob.presence.setGhost("UNTIL_OFF");
    expect((await ada.presence.ofMembers([bob.id])).get(bob.id)?.online).toBe(
      false,
    );
  });

  test("opt-out is reciprocal", async () => {
    const { ada, bob } = await friends();
    await bob.presence.touch();
    await ada.presence.update({ showPresence: false });
    const [hidden] = await ada.presence.ofFriends();
    expect(hidden).toMatchObject({ online: false, lastSeenAt: null });
    const [other] = await bob.presence.ofFriends();
    expect(other).toMatchObject({ online: false, lastSeenAt: null });
  });

  test("ghost mode hides all three signals, for an hour or until off", async () => {
    const { ada, bob } = await friends();
    await ada.presence.touch();
    const hour = await ada.presence.setGhost("HOUR");
    expect(hour.ghost).toBe(true);
    expect(hour.ghostUntil).not.toBeNull();
    expect((await bob.presence.ofFriends())[0]?.online).toBe(false);
    const forever = await ada.presence.setGhost("UNTIL_OFF");
    expect(forever.ghostUntil).toBeNull();
    const off = await ada.presence.setGhost("OFF");
    expect(off.ghost).toBe(false);
    expect((await bob.presence.ofFriends())[0]?.online).toBe(true);
  });
});
