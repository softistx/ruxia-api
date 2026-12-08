import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { makePersona } from "~/personas";
import { unthrottled } from "../../limits/throttle";

const kit = authApp();

const CREATE = graphql(`
  mutation CreateSkill($input: CreateSkillInput!) {
    createSkill(input: $input) { id name description instructions visibility version files { name text } mine }
  }
`);
const UPDATE = graphql(`
  mutation UpdateSkill($id: ID!, $input: UpdateSkillInput!) {
    updateSkill(id: $id, input: $input) { id name visibility version }
  }
`);
const DELETE = graphql(`
  mutation DeleteSkill($id: ID!) {
    deleteSkill(id: $id)
  }
`);
const SKILLS = graphql(`
  query Skills($scope: SkillScope) {
    skills(scope: $scope) { id name mine }
  }
`);
const SKILL = graphql(`
  query Skill($id: ID!) {
    skill(id: $id) { id name }
  }
`);
const ATTACH = graphql(`
  mutation AttachSkill($personaId: ID!, $skillId: ID!) {
    attachSkill(personaId: $personaId, skillId: $skillId) { id skillIds skills { id name } }
  }
`);
const DETACH = graphql(`
  mutation DetachSkill($personaId: ID!, $skillId: ID!) {
    detachSkill(personaId: $personaId, skillId: $skillId) { id skillIds }
  }
`);
const START = graphql(`
  mutation StartSkillConversation($input: StartConversationInput!) {
    startConversation(input: $input) { id }
  }
`);
const SEND = graphql(`
  mutation SendSkillMessage($input: SendMessageInput!) {
    sendMessage(input: $input) {
      runId
      reply { id skillsUsed { skillId name forced } }
    }
  }
`);

const input = {
  name: "Reviewer",
  description: "When the user asks for a review",
  instructions: "List the risks first.",
};

describe("skills over /graphql", () => {
  test("a member creates, lists, shares, updates and deletes a skill", async () => {
    const ada = await memberOf(kit);
    const bea = await memberOf(kit);
    const client = kit.client(ada.token);
    const created = await client.query(CREATE, {
      variables: {
        input: { ...input, files: [{ name: "a.md", text: "ref" }] },
      },
    });
    const skill = created.data?.createSkill;
    expect(skill).toMatchObject({
      name: "Reviewer",
      visibility: "PRIVATE",
      mine: true,
      files: [{ name: "a.md", text: "ref" }],
    });
    const id = skill?.id ?? "";
    expect(
      (await kit.client(bea.token).query(SKILL, { variables: { id } })).data,
    ).toBeFalsy();
    const shared = await client.query(UPDATE, {
      variables: { id, input: { visibility: "TEAM" } },
    });
    expect(shared.data?.updateSkill.visibility).toBe("TEAM");
    const beaClient = kit.client(bea.token);
    expect(
      (await beaClient.query(SKILL, { variables: { id } })).data?.skill.name,
    ).toBe("Reviewer");
    expect(
      codeOf(
        await beaClient.query(UPDATE, {
          variables: { id, input: { name: "Mine" } },
        }),
      ),
    ).toBe("skills.errors.not-owner");
    const mine = await client.query(SKILLS, { variables: { scope: "MINE" } });
    expect(mine.data?.skills.map((s) => s.id)).toContain(id);
    expect((await client.query(DELETE, { variables: { id } })).data).toEqual({
      deleteSkill: id,
    });
    expect(codeOf(await client.query(SKILL, { variables: { id } }))).toBe(
      "skills.errors.not-found",
    );
  });

  test("attach, detach and a forced skill read back as skillsUsed", async () => {
    const main = fakeModel([{ text: "Done" }]);
    const kit = authApp(unthrottled, {
      adapters: adaptersByModel({
        [sonnet]: main,
        "claude-haiku-5-5": fakeModel([{ object: { title: "T" } }]),
      }),
    });
    const ada = await memberOf(kit);
    const client = kit.client(ada.token);
    const sage = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: sonnet,
    });
    const personaId = String(sage._id);
    const created = await client.query(CREATE, { variables: { input } });
    const skillId = created.data?.createSkill.id ?? "";
    const attached = await client.query(ATTACH, {
      variables: { personaId, skillId },
    });
    expect(attached.data?.attachSkill).toMatchObject({
      skillIds: [skillId],
      skills: [{ id: skillId, name: "Reviewer" }],
    });
    const detached = await client.query(DETACH, {
      variables: { personaId, skillId },
    });
    expect(detached.data?.detachSkill.skillIds).toEqual([]);
    const started = await client.query(START, {
      variables: { input: { personaId } },
    });
    const conversationId = started.data?.startConversation.id ?? "";
    const stranger = await memberOf(kit);
    const secret = await stranger.skills.create(input);
    const refused = await client.query(SEND, {
      variables: {
        input: { conversationId, text: "Hi", skillIds: [String(secret._id)] },
      },
    });
    expect(JSON.stringify(refused.errors)).toContain("skills.errors.not-found");
    const sent = await client.query(SEND, {
      variables: { input: { conversationId, text: "Hi", skillIds: [skillId] } },
    });
    expect(sent.data?.sendMessage.reply.skillsUsed).toEqual([
      { skillId, name: "Reviewer", forced: true },
    ]);
    await ada.runtime.settled(sent.data?.sendMessage.runId ?? "");
    await kit.auth.background.settled();
    expect(main.requests[0]?.system?.map((b) => b.text).join("\n")).toContain(
      "List the risks first.",
    );
  });
});
