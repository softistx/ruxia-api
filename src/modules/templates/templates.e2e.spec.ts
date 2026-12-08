import { describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";

const kit = authApp();

const CREATE = graphql(`
  mutation CreateMessageTemplate($input: CreateMessageTemplateInput!) {
    createMessageTemplate(input: $input) { id name body variables visibility version mine }
  }
`);
const UPDATE = graphql(`
  mutation UpdateMessageTemplate($id: ID!, $input: UpdateMessageTemplateInput!) {
    updateMessageTemplate(id: $id, input: $input) { id body variables visibility version }
  }
`);
const DELETE = graphql(`
  mutation DeleteMessageTemplate($id: ID!) {
    deleteMessageTemplate(id: $id)
  }
`);
const LIST = graphql(`
  query MessageTemplates($scope: MessageTemplateScope, $search: String) {
    messageTemplates(scope: $scope, search: $search) { id name mine }
  }
`);
const ONE = graphql(`
  query MessageTemplate($id: ID!) {
    messageTemplate(id: $id) { id name variables }
  }
`);
const RENDER = graphql(`
  mutation RenderMessageTemplate($id: ID!, $values: [RenderValueInput!]!) {
    renderMessageTemplate(id: $id, values: $values)
  }
`);

const input = { name: "Follow-up", body: "Hi {first}, about {topic}." };

describe("message templates over /graphql", () => {
  test("a member creates, lists, searches, shares, renders, updates and deletes", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const client = kit.client(ada.token);
    const beaClient = kit.client(bea.token);
    const created = await client.query(CREATE, { variables: { input } });
    expect(created.data?.createMessageTemplate).toMatchObject({
      visibility: "PRIVATE",
      mine: true,
      variables: ["first", "topic"],
    });
    const id = created.data?.createMessageTemplate.id ?? "";
    expect(
      (await beaClient.query(ONE, { variables: { id } })).data,
    ).toBeFalsy();
    const shared = await client.query(UPDATE, {
      variables: { id, input: { visibility: "TEAM", body: "Hi {who}" } },
    });
    expect(shared.data?.updateMessageTemplate).toMatchObject({
      visibility: "TEAM",
      variables: ["who"],
    });
    expect(
      (await beaClient.query(ONE, { variables: { id } })).data?.messageTemplate
        .name,
    ).toBe("Follow-up");
    expect(
      codeOf(
        await beaClient.query(UPDATE, {
          variables: { id, input: { name: "Mine" } },
        }),
      ),
    ).toBe("templates.errors.not-owner");
    const found = await beaClient.query(LIST, {
      variables: { scope: "TEAM", search: "hi {WHO" },
    });
    expect(found.data?.messageTemplates.map((t) => t.id)).toContain(id);
    const none = await beaClient.query(LIST, {
      variables: { scope: "TEAM", search: "zzzz-nothing" },
    });
    expect(none.data?.messageTemplates).toEqual([]);
    const rendered = await beaClient.query(RENDER, {
      variables: { id, values: [{ name: "who", value: "Bea" }] },
    });
    expect(rendered.data?.renderMessageTemplate).toBe("Hi Bea");
    const missing = await beaClient.query(RENDER, {
      variables: { id, values: [] },
    });
    expect(codeOf(missing)).toBe("validation.errors.invalid-input");
    expect(JSON.stringify(missing.errors)).toContain("values.who");
    expect((await client.query(DELETE, { variables: { id } })).data).toEqual({
      deleteMessageTemplate: id,
    });
    expect(codeOf(await client.query(ONE, { variables: { id } }))).toBe(
      "templates.errors.not-found",
    );
  });
});
