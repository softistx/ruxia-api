import { describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { makePersona } from "~/personas";

const kit = authApp();

const MEMORY_QUERY = graphql(`
  query MemoryItems($personaId: ID!, $kind: MemoryKind) {
    memoryItems(personaId: $personaId, kind: $kind) { id personaId text source kind createdAt updatedAt }
  }
`);
const ADD_MUTATION = graphql(`
  mutation AddMemoryItem($personaId: ID!, $text: String!, $kind: MemoryKind) {
    addMemoryItem(personaId: $personaId, text: $text, kind: $kind) { id text source kind }
  }
`);
const UPDATE_MUTATION = graphql(`
  mutation UpdateMemoryItem($id: ID!, $text: String!, $kind: MemoryKind) {
    updateMemoryItem(id: $id, text: $text, kind: $kind) { id text kind }
  }
`);
const DELETE_MUTATION = graphql(`
  mutation DeleteMemoryItem($id: ID!) {
    deleteMemoryItem(id: $id)
  }
`);
const CLEAR_MUTATION = graphql(`
  mutation ClearMemory($personaId: ID!) {
    clearMemory(personaId: $personaId)
  }
`);

describe("memory over /graphql", () => {
  test("a member adds, lists, edits, deletes and clears their own items", async () => {
    const ada = await memberOf(kit);
    const sage = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: sonnet,
      tools: { memory: true },
    });
    const personaId = String(sage._id);
    const client = kit.client(ada.token);
    const added = await client.query(ADD_MUTATION, {
      variables: { personaId, text: "Likes tea" },
    });
    expect(added.data?.addMemoryItem).toMatchObject({
      text: "Likes tea",
      source: "USER",
    });
    const id = added.data?.addMemoryItem.id ?? "";
    await client.query(ADD_MUTATION, {
      variables: { personaId, text: "Lives in Lyon" },
    });
    const listed = await client.query(MEMORY_QUERY, {
      variables: { personaId },
    });
    expect(listed.data?.memoryItems.map((item) => item.text)).toEqual([
      "Lives in Lyon",
      "Likes tea",
    ]);
    const changed = await client.query(UPDATE_MUTATION, {
      variables: { id, text: "Likes coffee" },
    });
    expect(changed.data?.updateMemoryItem.text).toBe("Likes coffee");
    const deleted = await client.query(DELETE_MUTATION, { variables: { id } });
    expect(deleted.data?.deleteMemoryItem).toBe(id);
    const cleared = await client.query(CLEAR_MUTATION, {
      variables: { personaId },
    });
    expect(cleared.data?.clearMemory).toBe(1);
  });

  test("the journal holds facts and moments: add, filter, retype", async () => {
    const ada = await memberOf(kit);
    const sage = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: sonnet,
      tools: { memory: true },
    });
    const personaId = String(sage._id);
    const client = kit.client(ada.token);
    const fact = await client.query(ADD_MUTATION, {
      variables: { personaId, text: "Likes tea" },
    });
    expect(fact.data?.addMemoryItem.kind).toBe("FACT");
    const moment = await client.query(ADD_MUTATION, {
      variables: { personaId, text: "First walk", kind: "MOMENT" },
    });
    expect(moment.data?.addMemoryItem.kind).toBe("MOMENT");
    const moments = await client.query(MEMORY_QUERY, {
      variables: { personaId, kind: "MOMENT" },
    });
    expect(moments.data?.memoryItems.map((item) => item.text)).toEqual([
      "First walk",
    ]);
    const facts = await client.query(MEMORY_QUERY, {
      variables: { personaId, kind: "FACT" },
    });
    expect(facts.data?.memoryItems.map((item) => item.text)).toEqual([
      "Likes tea",
    ]);
    const retyped = await client.query(UPDATE_MUTATION, {
      variables: {
        id: moment.data?.addMemoryItem.id ?? "",
        text: "First walk",
        kind: "FACT",
      },
    });
    expect(retyped.data?.updateMemoryItem.kind).toBe("FACT");
  });

  test("a text past 500 characters is refused, and an anonymous caller is not signed in", async () => {
    const ada = await memberOf(kit);
    const sage = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: sonnet,
    });
    const personaId = String(sage._id);
    const refused = await kit.client(ada.token).query(ADD_MUTATION, {
      variables: { personaId, text: "x".repeat(501) },
    });
    expect(codeOf(refused)).toBe("validation.errors.invalid-input");
    const anonymous = await kit
      .client()
      .query(MEMORY_QUERY, { variables: { personaId } });
    expect(codeOf(anonymous)).toBe("auth.errors.unauthenticated");
  });

  test("another member and the admin get not-found on every operation", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const admin = await memberOf(kit, { role: "admin" });
    const sage = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: sonnet,
    });
    const personaId = String(sage._id);
    const item = await ada.memory.add(personaId, "a secret", "user");
    const id = String(item._id);
    for (const other of [bea, admin]) {
      const client = kit.client(other.token);
      expect(
        codeOf(await client.query(MEMORY_QUERY, { variables: { personaId } })),
      ).toBe("personas.errors.not-found");
      expect(
        codeOf(
          await client.query(ADD_MUTATION, {
            variables: { personaId, text: "mine" },
          }),
        ),
      ).toBe("personas.errors.not-found");
      expect(
        codeOf(
          await client.query(UPDATE_MUTATION, {
            variables: { id, text: "x" },
          }),
        ),
      ).toBe("memory.errors.not-found");
      expect(
        codeOf(await client.query(DELETE_MUTATION, { variables: { id } })),
      ).toBe("memory.errors.not-found");
      expect(
        codeOf(
          await client.query(CLEAR_MUTATION, { variables: { personaId } }),
        ),
      ).toBe("personas.errors.not-found");
    }
    expect((await ada.memory.list(personaId))[0]?.text).toBe("a secret");
  });
});
