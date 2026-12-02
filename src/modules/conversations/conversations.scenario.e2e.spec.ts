import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";

const START_SCENE_MUTATION = graphql(`
  mutation SceneStart($input: StartConversationInput!) {
    startConversation(input: $input) { id scenario scenarioOverridden }
  }
`);

const SET_SCENE_MUTATION = graphql(`
  mutation SceneSet($id: ID!, $scenario: String) {
    setConversationScenario(id: $id, scenario: $scenario) {
      id
      scenario
      scenarioOverridden
    }
  }
`);

const SCENE_QUERY = graphql(`
  query SceneRead($id: ID!) {
    conversation(id: $id) { id scenario scenarioOverridden }
  }
`);

const kit = authApp();

describe("a conversation's scenario over GraphQL", () => {
  test("more than 2000 characters is refused on start and on set", async () => {
    const ada = await memberOf(kit);
    const client = kit.client(ada.token);
    const sage = await ada.personas.create({
      name: "Sage",
      defaultModelId: sonnet,
    });
    const personaId = String(sage._id);
    const long = "s".repeat(2001);
    const start = await client.query(START_SCENE_MUTATION, {
      variables: { input: { personaId, scenario: long } },
    });
    expect(codeOf(start)).toBe("validation.errors.invalid-input");
    const started = await ada.conversations.start({ personaId });
    const set = await client.query(SET_SCENE_MUTATION, {
      variables: { id: String(started._id), scenario: long },
    });
    expect(codeOf(set)).toBe("validation.errors.invalid-input");
    const kept = await client.query(SCENE_QUERY, {
      variables: { id: String(started._id) },
    });
    expect(kept.data?.conversation).toMatchObject({
      scenario: null,
      scenarioOverridden: false,
    });
  });

  test("starting with a scenario on a persona the viewer cannot open is refused, nothing created", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const private_ = await bea.personas.create({
      name: "Hidden",
      defaultModelId: sonnet,
    });
    const result = await kit.client(ada.token).query(START_SCENE_MUTATION, {
      variables: {
        input: { personaId: String(private_._id), scenario: "A harbour." },
      },
    });
    expect(codeOf(result)).toBe("personas.errors.not-found");
    expect(
      await appMongo.db.conversations.raw.countDocuments({
        personaId: private_._id,
      }),
    ).toBe(0);
  });

  test("a legacy document without the field reads null and not overridden", async () => {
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
      { $unset: { scenario: "" } },
      { bypassDocumentValidation: true },
    );
    const read = await kit.client(ada.token).query(SCENE_QUERY, {
      variables: { id: String(started._id) },
    });
    expect(read.data?.conversation).toMatchObject({
      scenario: null,
      scenarioOverridden: false,
    });
  });

  test("another member and the admin cannot read or set it", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const admin = await memberOf(kit, { role: "admin" });
    const sage = await ada.personas.create({
      name: "Sage",
      defaultModelId: sonnet,
    });
    const started = await ada.conversations.start({
      personaId: String(sage._id),
      scenario: "A secret harbour.",
    });
    const id = String(started._id);
    for (const other of [bea, admin]) {
      const client = kit.client(other.token);
      expect(
        codeOf(await client.query(SCENE_QUERY, { variables: { id } })),
      ).toBe("conversations.errors.not-found");
      expect(
        codeOf(
          await client.query(SET_SCENE_MUTATION, {
            variables: { id, scenario: "mine" },
          }),
        ),
      ).toBe("conversations.errors.not-found");
    }
    const own = await kit.client(ada.token).query(SCENE_QUERY, {
      variables: { id },
    });
    expect(own.data?.conversation).toMatchObject({
      scenario: "A secret harbour.",
      scenarioOverridden: true,
    });
    expect(new ObjectId(id)).toBeDefined();
  });
});
