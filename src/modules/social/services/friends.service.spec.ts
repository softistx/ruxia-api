import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { Throttled } from "../../../limits/ports";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();

afterAll(clearSocial);

async function pair() {
  const ah = uniqueHandle();
  const bh = uniqueHandle();
  const ada = await personOf(kit, { name: "Ada", handle: ah });
  const bob = await personOf(kit, { name: "Bob", handle: bh });
  return { ada, bob, ah, bh };
}

const friendsOf = async (p: Awaited<ReturnType<typeof pair>>["ada"]) =>
  (await p.friends.list({})).edges.map((e) => e.node.memberId);

describe("FriendsService", () => {
  test("needs a profile before any request", async () => {
    const { bh } = await pair();
    const eve = await personOf(kit, { name: "Eve" });
    await expect(eve.friends.request(bh)).rejects.toMatchObject(
      refused("social.errors.profile-required"),
    );
  });

  test("a request is pending, listed on both sides, and idempotent", async () => {
    const { ada, bob, bh } = await pair();
    const card = await ada.friends.request(bh);
    expect(card.relationship).toBe("REQUEST_SENT");
    await ada.friends.request(bh);
    expect(await ada.friends.requests("OUTGOING")).toHaveLength(1);
    const incoming = await bob.friends.requests("INCOMING");
    expect(incoming).toHaveLength(1);
    expect(incoming[0]?.member.memberId).toBe(ada.id);
    expect(await friendsOf(ada)).toEqual([]);
  });

  test("accepting makes both friends; declining forgets the request", async () => {
    const { ada, bob, bh } = await pair();
    await ada.friends.request(bh);
    const [request] = await bob.friends.requests("INCOMING");
    const accepted = await bob.friends.respond(request?.id ?? "", true);
    expect(accepted.relationship).toBe("FRIEND");
    expect(await friendsOf(ada)).toEqual([bob.id]);
    expect(await friendsOf(bob)).toEqual([ada.id]);

    const cy = await personOf(kit, { name: "Cy", handle: uniqueHandle() });
    await cy.friends.request(bh);
    const [asked] = await bob.friends.requests("INCOMING");
    await bob.friends.respond(asked?.id ?? "", false);
    expect(await bob.friends.requests("INCOMING")).toEqual([]);
    expect(await friendsOf(cy)).toEqual([]);
  });

  test("a request to someone who asked first accepts both", async () => {
    const { ada, bob, ah, bh } = await pair();
    await ada.friends.request(bh);
    const card = await bob.friends.request(ah);
    expect(card.relationship).toBe("FRIEND");
    expect(await friendsOf(ada)).toEqual([bob.id]);
  });

  test("only the addressee answers and only the requester cancels", async () => {
    const { ada, bob, bh } = await pair();
    await ada.friends.request(bh);
    const [request] = await bob.friends.requests("INCOMING");
    const id = request?.id ?? "";
    await expect(ada.friends.respond(id, true)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
    await expect(bob.friends.cancel(id)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
    expect(await ada.friends.cancel(id)).toBe(id);
    expect(await bob.friends.requests("INCOMING")).toEqual([]);
  });

  test("refuses oneself, a friend already made and an unknown pseudo", async () => {
    const { ada, bob, ah, bh } = await pair();
    await expect(ada.friends.request(ah)).rejects.toMatchObject(
      refused("social.errors.self"),
    );
    await expect(ada.friends.request("nobody_here")).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
    await ada.friends.befriend(ada.id, bob.id);
    await expect(ada.friends.request(bh)).rejects.toMatchObject(
      refused("social.errors.already-friends"),
    );
  });

  test("removes a friend, and a stranger is not found", async () => {
    const { ada, bob } = await pair();
    await ada.friends.befriend(ada.id, bob.id);
    expect(await bob.friends.remove(ada.id)).toBe(ada.id);
    expect(await friendsOf(ada)).toEqual([]);
    await expect(ada.friends.remove(bob.id)).rejects.toMatchObject(
      refused("social.errors.not-found"),
    );
  });

  test("pages the friends and refuses a foreign cursor", async () => {
    const { ada, bob } = await pair();
    const cy = await personOf(kit, { name: "Cy", handle: uniqueHandle() });
    await ada.friends.befriend(ada.id, bob.id);
    await ada.friends.befriend(ada.id, cy.id);
    const first = await ada.friends.list({ first: 1 });
    expect(first.edges).toHaveLength(1);
    expect(first.pageInfo.hasNextPage).toBe(true);
    const second = await ada.friends.list({
      first: 1,
      after: first.pageInfo.endCursor,
    });
    expect(second.edges).toHaveLength(1);
    await expect(
      ada.friends.list({ after: "not-a-cursor" }),
    ).rejects.toMatchObject(refused("social.errors.invalid-cursor"));
  });

  test("befriend accepts a pending request and skips a blocked pair", async () => {
    const { ada, bob, bh } = await pair();
    await ada.friends.request(bh);
    await bob.friends.befriend(ada.id, bob.id);
    expect(await friendsOf(bob)).toEqual([ada.id]);
    const cy = await personOf(kit, { name: "Cy", handle: uniqueHandle() });
    await cy.blocks.block(ada.id);
    await ada.friends.befriend(cy.id, ada.id);
    expect(await friendsOf(ada)).toEqual([bob.id]);
  });

  test("counts requests against the social limit", async () => {
    const eve = await personOf(kit, {
      name: "Eve",
      handle: uniqueHandle(),
      limit: () => async () => {
        throw new Throttled("social", 120);
      },
    });
    const { bh } = await pair();
    await expect(eve.friends.request(bh)).rejects.toMatchObject(
      refused("social.errors.too-many-actions"),
    );
  });
});
