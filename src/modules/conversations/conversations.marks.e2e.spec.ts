import { describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";

const MARKS_QUERY = graphql(`
  query MarkedConversations($filter: ConversationFilter) {
    unreadConversationCount
    conversations(filter: $filter) {
      edges { node { id pinned unread lastReadAt } }
    }
  }
`);

const READ_MUTATION = graphql(`
  mutation MarkRead($id: ID!) {
    markConversationRead(id: $id) { id unread lastReadAt }
  }
`);

const PIN_MUTATION = graphql(`
  mutation SetPinned($id: ID!, $pinned: Boolean!) {
    setConversationPinned(id: $id, pinned: $pinned) { id pinned }
  }
`);

const kit = authApp();

describe("conversation marks over /graphql", () => {
  test("a member reads and pins; another member sees and changes nothing of it", async () => {
    const ada = await memberOf(kit);
    const sage = await ada.personas.create({
      name: "Sage",
      defaultModelId: sonnet,
    });
    const started = await ada.conversations.start({
      personaId: String(sage._id),
    });
    await appMongo.db.conversations.raw.updateOne(
      { _id: started._id },
      {
        $set: {
          activeLeafId: started._id,
          lastMessageAt: new Date(Date.now() + 60_000),
        },
      },
    );
    const id = String(started._id);
    const owner = kit.client(ada.token);
    const before = await owner.query(MARKS_QUERY, { variables: {} });
    expect(before.data?.unreadConversationCount).toBe(1);
    expect(before.data?.conversations.edges[0]?.node).toMatchObject({
      id,
      pinned: false,
      unread: true,
    });
    const unread = await owner.query(MARKS_QUERY, {
      variables: { filter: { unreadOnly: true } },
    });
    expect(unread.data?.conversations.edges).toHaveLength(1);
    const pinned = await owner.query(PIN_MUTATION, {
      variables: { id, pinned: true },
    });
    expect(pinned.data?.setConversationPinned).toEqual({ id, pinned: true });
    const read = await owner.query(READ_MUTATION, { variables: { id } });
    expect(read.data?.markConversationRead).toMatchObject({ id });

    const admin = kit.client((await memberOf(kit, { role: "admin" })).token);
    const bea = kit.client((await memberOf(kit)).token);
    for (const other of [bea, admin]) {
      const refusedRead = await other.query(READ_MUTATION, {
        variables: { id },
      });
      expect(codeOf(refusedRead)).toBe("conversations.errors.not-found");
      const refusedPin = await other.query(PIN_MUTATION, {
        variables: { id, pinned: false },
      });
      expect(codeOf(refusedPin)).toBe("conversations.errors.not-found");
      const theirs = await other.query(MARKS_QUERY, { variables: {} });
      expect(theirs.data?.unreadConversationCount).toBe(0);
      expect(theirs.data?.conversations.edges).toHaveLength(0);
    }

    const anonymous = await kit.client().query(READ_MUTATION, {
      variables: { id },
    });
    expect(codeOf(anonymous)).toMatch(/^auth\.errors\./);
  });
});
