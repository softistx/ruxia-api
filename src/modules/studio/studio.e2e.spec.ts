import { describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";

const kit = authApp();

const LIST = graphql(`
  query StudioDrafts($kind: StudioDraftKind) {
    studioDrafts(kind: $kind) { id kind brief version fields { name body instructions } }
  }
`);
const ONE = graphql(`
  query StudioDraft($id: ID!) {
    studioDraft(id: $id) { id kind brief fields { name body } }
  }
`);
const UPDATE = graphql(`
  mutation UpdateStudioDraft($id: ID!, $input: UpdateStudioDraftInput!) {
    updateStudioDraft(id: $id, input: $input) { id version fields { name body } }
  }
`);
const DELETE = graphql(`
  mutation DeleteStudioDraft($id: ID!) { deleteStudioDraft(id: $id) }
`);
const SAVE = graphql(`
  mutation SaveStudioDraft($id: ID!) { saveStudioDraft(id: $id) { kind id } }
`);
const REGENERATE = graphql(`
  mutation RegenerateStudioDraft($id: ID!, $field: StudioDraftField) {
    regenerateStudioDraft(id: $id, field: $field) { id }
  }
`);

async function insert(
  ownerId: string,
  kind: "skill" | "template",
  fields = {},
) {
  const now = new Date();
  const { insertedId } = await appMongo.db.studioDrafts.raw.insertOne({
    ownerId,
    kind,
    brief: "a brief",
    fields,
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as never);
  return String(insertedId);
}

describe("studio drafts over /graphql", () => {
  test("an anonymous caller is refused", async () => {
    const result = await kit.client().query(LIST, { variables: {} });
    expect(codeOf(result)).toBe("auth.errors.unauthenticated");
  });

  test("a member lists, reads, edits, saves and deletes their own drafts", async () => {
    const ada = await memberOf(kit);
    const client = kit.client(ada.token);
    const template = await insert(ada.id, "template", {
      name: "Follow-up",
      body: "Hi {first}",
    });
    const skill = await insert(ada.id, "skill", { name: "Recap" });

    const listed = await client.query(LIST, {
      variables: { kind: "TEMPLATE" },
    });
    expect(listed.data?.studioDrafts.map((d) => d.id)).toEqual([template]);

    const edited = await client.query(UPDATE, {
      variables: {
        id: template,
        input: { version: 1, fields: { body: "Hello {who}" } },
      },
    });
    expect(edited.data?.updateStudioDraft).toMatchObject({
      version: 2,
      fields: { name: "Follow-up", body: "Hello {who}" },
    });
    const stale = await client.query(UPDATE, {
      variables: { id: template, input: { version: 1, brief: "again" } },
    });
    expect(codeOf(stale)).toBe("studio.errors.version-conflict");
    const blanked = await client.query(UPDATE, {
      variables: { id: template, input: { fields: { name: " " } } },
    });
    expect(codeOf(blanked)).toBe("validation.errors.invalid-input");
    expect(JSON.stringify(blanked.errors)).toContain("fields.name");

    const saved = await client.query(SAVE, { variables: { id: template } });
    expect(saved.data?.saveStudioDraft.kind).toBe("TEMPLATE");
    expect(
      codeOf(await client.query(ONE, { variables: { id: template } })),
    ).toBe("studio.errors.not-found");

    // The skill draft misses its required text: it is kept, not saved.
    const incomplete = await client.query(SAVE, { variables: { id: skill } });
    expect(codeOf(incomplete)).toBe("validation.errors.invalid-input");
    expect(JSON.stringify(incomplete.errors)).toContain("fields.description");
    const deleted = await client.query(DELETE, { variables: { id: skill } });
    expect(deleted.data?.deleteStudioDraft).toBe(skill);
  });

  test("another member's draft is not found", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const id = await insert(ada.id, "template", { name: "n", body: "b" });
    const beaClient = kit.client(bea.token);
    for (const result of [
      await beaClient.query(ONE, { variables: { id } }),
      await beaClient.query(UPDATE, {
        variables: { id, input: { brief: "x" } },
      }),
      await beaClient.query(DELETE, { variables: { id } }),
      await beaClient.query(SAVE, { variables: { id } }),
      await beaClient.query(REGENERATE, { variables: { id } }),
    ]) {
      expect(codeOf(result)).toBe("studio.errors.not-found");
    }
  });

  test("a field the kind does not have is invalid", async () => {
    const ada = await memberOf(kit);
    const id = await insert(ada.id, "template", { name: "n", body: "b" });
    const result = await kit
      .client(ada.token)
      .query(REGENERATE, { variables: { id, field: "TAGLINE" } });
    expect(codeOf(result)).toBe("validation.errors.invalid-input");
    expect(JSON.stringify(result.errors)).toContain("field");
  });
});
