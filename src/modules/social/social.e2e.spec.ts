import { afterAll, expect, test } from "bun:test";
import { graphqlPost } from "~/app";
import { authApp, signedInAccount } from "~/auth";
import { clearSocial, uniqueHandle } from "~/social";

afterAll(clearSocial);

type Body = {
  data?: Record<string, unknown>;
  errors?: { extensions?: { code?: string } }[];
};

// The main flows over /graphql: a pseudo, a request, its acceptance, a link,
// a block, and the refusals of a guest and of a member with no pseudo.
test("pseudo, request, accept, link, block over /graphql", async () => {
  const kit = authApp();
  const ada = await signedInAccount(kit, { name: "Ada" });
  const bob = await signedInAccount(kit, { name: "Bob" });
  const cy = await signedInAccount(kit, { name: "Cy" });
  const post = async (query: string, variables: object, token?: string) =>
    (await (
      await graphqlPost(kit.app, JSON.stringify({ query, variables }), {
        ...(token && { authorization: `Bearer ${token}` }),
      })
    ).json()) as Body;

  const anonymous = await post("{ friends { totalCount } }", {});
  expect(anonymous.errors?.[0]?.extensions?.code).toBe(
    "auth.errors.unauthenticated",
  );

  const before = await post(
    "mutation($h: String!) { requestFriend(handle: $h) { memberId } }",
    { h: "whoever" },
    ada.token,
  );
  expect(before.errors?.[0]?.extensions?.code).toBe(
    "social.errors.profile-required",
  );

  const adaHandle = uniqueHandle();
  const bobHandle = uniqueHandle();
  const set =
    'mutation($h: String!) { setProfile(handle: $h, bio: "hi") { handle bio } }';
  expect((await post(set, { h: adaHandle }, ada.token)).data).toMatchObject({
    setProfile: { handle: adaHandle, bio: "hi" },
  });
  await post(set, { h: bobHandle }, bob.token);
  await post(set, { h: uniqueHandle() }, cy.token);

  const asked = await post(
    "mutation($h: String!) { requestFriend(handle: $h) { relationship } }",
    { h: `@${bobHandle}` },
    ada.token,
  );
  expect(asked.data).toMatchObject({
    requestFriend: { relationship: "REQUEST_SENT" },
  });

  const incoming = await post(
    "{ friendRequests(direction: INCOMING) { id member { handle } } }",
    {},
    bob.token,
  );
  const requests = incoming.data?.["friendRequests"] as {
    id: string;
    member: { handle: string };
  }[];
  expect(requests[0]?.member.handle).toBe(adaHandle);
  const accepted = await post(
    "mutation($id: ID!) { respondToFriendRequest(id: $id, accept: true) { relationship } }",
    { id: requests[0]?.id },
    bob.token,
  );
  expect(accepted.data).toMatchObject({
    respondToFriendRequest: { relationship: "FRIEND" },
  });
  const friends = await post(
    "{ friends { totalCount edges { node { handle } } } }",
    {},
    ada.token,
  );
  expect(friends.data).toMatchObject({
    friends: { totalCount: 1, edges: [{ node: { handle: bobHandle } }] },
  });

  const link = await post(
    "mutation { createFriendLink { token } }",
    {},
    cy.token,
  );
  const token = (link.data as { createFriendLink: { token: string } })
    .createFriendLink.token;
  const used = await post(
    "mutation($t: String!) { acceptFriendLink(token: $t) { relationship } }",
    { t: token },
    ada.token,
  );
  expect(used.data).toMatchObject({
    acceptFriendLink: { relationship: "FRIEND" },
  });

  const blocked = await post(
    "mutation($id: ID!) { blockMember(memberId: $id) { relationship } }",
    { id: bob.userId },
    ada.token,
  );
  expect(blocked.data).toMatchObject({
    blockMember: { relationship: "BLOCKED" },
  });
  const hidden = await post(
    "query($h: String!) { profile(handle: $h) { memberId } }",
    { h: adaHandle },
    bob.token,
  );
  expect(hidden.errors?.[0]?.extensions?.code).toBe("social.errors.not-found");
});

test("a member's invitations and quota over /graphql", async () => {
  const kit = authApp();
  const ada = await signedInAccount(kit, { name: "Ada" });
  const post = async (query: string, token: string) =>
    (await (
      await graphqlPost(kit.app, JSON.stringify({ query }), {
        authorization: `Bearer ${token}`,
      })
    ).json()) as Body;
  const mine = await post("{ myInvitations { quota used left } }", ada.token);
  expect(mine.data).toMatchObject({
    myInvitations: { quota: 5, used: 0, left: 5 },
  });
  const invited = await post(
    'mutation { inviteFriend(email: "guest@example.com") { status } }',
    ada.token,
  );
  expect(invited.data).toMatchObject({ inviteFriend: { status: "PENDING" } });
  expect(
    (await post("{ myInvitations { used left } }", ada.token)).data,
  ).toMatchObject({ myInvitations: { used: 1, left: 4 } });
});

// A group over /graphql: create, list with its lazy fields, send, read, and
// the refusal of a guest.
test("a group, its members and its messages over /graphql", async () => {
  const kit = authApp();
  const ada = await signedInAccount(kit, { name: "Ada" });
  const bob = await signedInAccount(kit, { name: "Bob" });
  const post = async (query: string, variables: object, token?: string) =>
    (await (
      await graphqlPost(kit.app, JSON.stringify({ query, variables }), {
        ...(token && { authorization: `Bearer ${token}` }),
      })
    ).json()) as Body;
  const bobHandle = uniqueHandle();
  const set = "mutation($h: String!) { setProfile(handle: $h) { handle } }";
  await post(set, { h: uniqueHandle() }, ada.token);
  await post(set, { h: bobHandle }, bob.token);
  await post(
    "mutation($h: String!) { requestFriend(handle: $h) { memberId } }",
    { h: bobHandle },
    ada.token,
  );
  const incoming = await post(
    "{ friendRequests(direction: INCOMING) { id } }",
    {},
    bob.token,
  );
  const requestId = (
    incoming.data?.["friendRequests"] as { id: string }[] | undefined
  )?.[0]?.id;
  await post(
    "mutation($id: ID!) { respondToFriendRequest(id: $id, accept: true) { memberId } }",
    { id: requestId },
    bob.token,
  );

  const guest = await post("{ groups { id } }", {});
  expect(guest.errors?.[0]?.extensions?.code).toBe(
    "auth.errors.unauthenticated",
  );

  const made = await post(
    `mutation($m: [ID!]!) {
      createGroup(name: "Équipe", color: tertiary, memberIds: $m) {
        id name color myRole memberCount members { role member { handle } }
      }
    }`,
    { m: [bob.userId] },
    ada.token,
  );
  expect(made.errors).toBeUndefined();
  const group = made.data?.["createGroup"] as { id: string };
  expect(made.data).toMatchObject({
    createGroup: { name: "Équipe", color: "tertiary", myRole: "ADMIN" },
  });

  const sent = await post(
    `mutation($g: ID!) { sendGroupMessage(groupId: $g, body: "Salut") { text mine personaId } }`,
    { g: group.id },
    ada.token,
  );
  expect(sent.data).toMatchObject({
    sendGroupMessage: { text: "Salut", mine: true, personaId: null },
  });

  const seen = await post(
    "query($g: ID!) { groups { id unreadCount lastMessage { text } } groupMessages(groupId: $g) { messages { text mine } } }",
    { g: group.id },
    bob.token,
  );
  expect(seen.data).toMatchObject({
    groups: [{ id: group.id, unreadCount: 1, lastMessage: { text: "Salut" } }],
    groupMessages: { messages: [{ text: "Salut", mine: false }] },
  });
});
