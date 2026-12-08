import { describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";

const OPEN_MUTATION = graphql(`
  mutation SuperOpen($personaId: ID!) {
    openCompanionConversation(personaId: $personaId) { id }
  }
`);

const PERSONAS_QUERY = graphql(`
  query SuperPersonas {
    personas { edges { node { id name type } } }
  }
`);

const VIEWER_QUERY = graphql(`
  query SuperViewer {
    viewer { superAdmin }
  }
`);

// The Clavix subjects the server config lists, read at each request.
const supers = new Set<string>();
const kit = authApp(undefined, { superAdmins: (sub) => supers.has(sub) });

async function setup() {
  const ada = await memberOf(kit, {});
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
    client: kit.client(ada.token),
    id: ada.id,
    companion: String(lia._id),
    assistant: String(sage._id),
  };
}

describe("the super-admin gate on companions", () => {
  test("a super admin opens a companion and sees it listed", async () => {
    const { client, id, companion } = await setup();
    supers.add(id);
    const opened = await client.query(OPEN_MUTATION, {
      variables: { personaId: companion },
    });
    expect(opened.data?.openCompanionConversation.id).toBeTruthy();
    const viewer = await client.query(VIEWER_QUERY);
    expect(viewer.data?.viewer?.superAdmin).toBe(true);
    const list = await client.query(PERSONAS_QUERY);
    expect(list.data?.personas.edges.map((e) => e.node.id)).toContain(
      companion,
    );
    supers.delete(id);
  });

  test("a member is refused as if the feature did not exist and sees no companion", async () => {
    const { client, companion, assistant } = await setup();
    const opened = await client.query(OPEN_MUTATION, {
      variables: { personaId: companion },
    });
    expect(opened.data).toBeFalsy();
    expect(codeOf(opened)).toBe("auth.errors.not-found");
    const viewer = await client.query(VIEWER_QUERY);
    expect(viewer.data?.viewer?.superAdmin).toBe(false);
    const list = await client.query(PERSONAS_QUERY);
    const ids = list.data?.personas.edges.map((e) => e.node.id) ?? [];
    expect(ids).toContain(assistant);
    expect(ids).not.toContain(companion);
  });
});
