import { describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";

const OPEN_COMPANION_MUTATION = graphql(`
  mutation CompanionOpen($personaId: ID!) {
    openCompanionConversation(personaId: $personaId) { id scenario }
  }
`);

const RESET_COMPANION_MUTATION = graphql(`
  mutation CompanionReset($personaId: ID!, $scenario: String) {
    resetCompanionConversation(personaId: $personaId, scenario: $scenario) {
      id
      scenario
    }
  }
`);

const START_COMPANION_MUTATION = graphql(`
  mutation CompanionStart($input: StartConversationInput!) {
    startConversation(input: $input) { id }
  }
`);

const LIST_QUERY = graphql(`
  query CompanionList {
    conversations { totalCount edges { node { id personaId } } }
  }
`);

const kit = authApp();

async function member() {
  const ada = await memberOf(kit);
  const lia = await ada.personas.create({
    name: "Lia",
    type: "COMPANION",
    defaultModelId: sonnet,
  });
  const sage = await ada.personas.create({
    name: "Sage",
    defaultModelId: sonnet,
  });
  return {
    ada,
    client: kit.client(ada.token),
    companion: String(lia._id),
    assistant: String(sage._id),
  };
}

describe("a companion's single conversation over GraphQL", () => {
  test("open and start return the same thread", async () => {
    const { client, companion } = await member();
    const opened = await client.query(OPEN_COMPANION_MUTATION, {
      variables: { personaId: companion },
    });
    const started = await client.query(START_COMPANION_MUTATION, {
      variables: { input: { personaId: companion } },
    });
    expect(opened.data?.openCompanionConversation.id).toBeTruthy();
    expect(started.data?.startConversation.id).toBe(
      opened.data?.openCompanionConversation.id,
    );
  });

  test("reset keeps the thread and sets the new scene", async () => {
    const { client, companion } = await member();
    const opened = await client.query(OPEN_COMPANION_MUTATION, {
      variables: { personaId: companion },
    });
    const reset = await client.query(RESET_COMPANION_MUTATION, {
      variables: { personaId: companion, scenario: "A quiet library" },
    });
    expect(reset.data?.resetCompanionConversation).toMatchObject({
      id: opened.data?.openCompanionConversation.id,
      scenario: "A quiet library",
    });
  });

  test("an empty companion thread is listed, an empty assistant one is not", async () => {
    const { ada, client, companion, assistant } = await member();
    await ada.conversations.start({ personaId: assistant });
    const opened = await client.query(OPEN_COMPANION_MUTATION, {
      variables: { personaId: companion },
    });
    const list = await client.query(LIST_QUERY, { variables: {} });
    expect(list.data?.conversations.edges.map((e) => e.node.id)).toEqual([
      opened.data?.openCompanionConversation.id ?? "",
    ]);
    expect(list.data?.conversations.totalCount).toBe(1);
  });

  test("an assistant is refused on open and on reset", async () => {
    const { client, assistant } = await member();
    const open = await client.query(OPEN_COMPANION_MUTATION, {
      variables: { personaId: assistant },
    });
    expect(codeOf(open)).toBe("conversations.errors.not-a-companion");
    const reset = await client.query(RESET_COMPANION_MUTATION, {
      variables: { personaId: assistant },
    });
    expect(codeOf(reset)).toBe("conversations.errors.not-a-companion");
  });

  test("a scenario over 2000 characters is refused", async () => {
    const { client, companion } = await member();
    const reset = await client.query(RESET_COMPANION_MUTATION, {
      variables: { personaId: companion, scenario: "s".repeat(2001) },
    });
    expect(codeOf(reset)).toBe("validation.errors.invalid-input");
  });

  test("another member cannot open, reset or read the memory of the companion's thread", async () => {
    const { ada, client, companion } = await member();
    const mine = await client.query(OPEN_COMPANION_MUTATION, {
      variables: { personaId: companion },
    });
    await ada.memory.add(companion, "Ada's fact", "user");
    const bea = await memberOf(kit);
    const theirs = kit.client(bea.token);
    const open = await theirs.query(OPEN_COMPANION_MUTATION, {
      variables: { personaId: companion },
    });
    expect(codeOf(open)).toBe("personas.errors.not-found");
    const reset = await theirs.query(RESET_COMPANION_MUTATION, {
      variables: { personaId: companion },
    });
    expect(codeOf(reset)).toBe("personas.errors.not-found");
    expect(await ada.memory.list(companion)).toHaveLength(1);
    const again = await client.query(OPEN_COMPANION_MUTATION, {
      variables: { personaId: companion },
    });
    expect(again.data?.openCompanionConversation.id).toBe(
      mine.data?.openCompanionConversation.id,
    );
  });
});
