import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { appMongo } from "../../config/db";
import { resolvers } from "../index";
import { AUDITED_MUTATIONS } from "./admin.rules";

const SETTINGS_QUERY = graphql(`
  query AdminSettingsRead {
    adminSettings { defaultMonthlyUsd defaultModelId allowMaturePersonas purgeDelayDays }
  }
`);

const UPDATE_SETTINGS = graphql(`
  mutation UpdateAdminSettings($input: AdminSettingsInput!) {
    updateAdminSettings(input: $input) {
      defaultMonthlyUsd defaultModelId allowMaturePersonas purgeDelayDays
    }
  }
`);

const AUDIT_QUERY = graphql(`
  query AuditLogRead($first: Int, $after: String) {
    auditLog(first: $first, after: $after) {
      totalCount
      pageInfo { endCursor hasNextPage }
      edges { node { id actorId actorName action targetId createdAt } }
    }
  }
`);

const SET_ROLE = graphql(`
  mutation AuditSetMemberRole($id: ID!, $role: Role!) {
    setMemberRole(id: $id, role: $role) { id }
  }
`);

const SET_DEFAULT = graphql(`
  mutation AuditSetDefaultBudget($usd: Float!) {
    setDefaultBudget(monthlyUsd: $usd) { defaultMonthlyUsd }
  }
`);

const UPDATE_MEMBER_SETTINGS = graphql(`
  mutation AuditMemberSettings($input: MemberSettingsInput!) {
    updateMemberSettings(input: $input) { pushPreviews }
  }
`);

afterAll(async () => {
  await appMongo.db.adminSettings.raw.deleteMany({});
  await appMongo.db.auditLog.raw.deleteMany({});
});

beforeEach(async () => {
  await appMongo.db.auditLog.raw.deleteMany({});
  await appMongo.db.adminSettings.raw.deleteMany({});
  await appMongo.db.budgetSettings.raw.deleteMany({});
});

describe("admin over /graphql", () => {
  test("the admin reads and changes the default settings", async () => {
    const kit = authApp();
    const zoe = kit.client(
      (await signedInAccount(kit, { role: "admin" })).token,
    );
    expect((await zoe.query(SETTINGS_QUERY)).data?.adminSettings).toEqual({
      defaultMonthlyUsd: 20,
      defaultModelId: null,
      // Mature personas are allowed until an administrator forbids them.
      allowMaturePersonas: true,
      purgeDelayDays: 30,
    });
    const updated = await zoe.query(UPDATE_SETTINGS, {
      variables: {
        input: { defaultModelId: "claude-sonnet-5-5", purgeDelayDays: 60 },
      },
    });
    expect(updated.data?.updateAdminSettings).toEqual({
      defaultMonthlyUsd: 20,
      defaultModelId: "claude-sonnet-5-5",
      allowMaturePersonas: true,
      purgeDelayDays: 60,
    });
    expect((await zoe.query(SETTINGS_QUERY)).data?.adminSettings).toMatchObject(
      { defaultModelId: "claude-sonnet-5-5", purgeDelayDays: 60 },
    );
  });

  test("the delay is bounded and the model must be an enabled one", async () => {
    const kit = authApp();
    const zoe = kit.client(
      (await signedInAccount(kit, { role: "admin" })).token,
    );
    for (const purgeDelayDays of [6, 366]) {
      expect(
        codeOf(
          await zoe.query(UPDATE_SETTINGS, {
            variables: { input: { purgeDelayDays } },
          }),
        ),
      ).toBe("validation.errors.invalid-input");
    }
    expect(
      codeOf(
        await zoe.query(UPDATE_SETTINGS, {
          variables: { input: { defaultModelId: "nope" } },
        }),
      ),
    ).toBe("models.errors.not-found");
  });

  test("members and anonymous callers are refused every admin operation, first", async () => {
    const kit = authApp();
    const ada = await signedInAccount(kit);
    for (const [client, code] of [
      [kit.client(ada.token), "auth.errors.forbidden"],
      [kit.client(), "auth.errors.unauthenticated"],
    ] as const) {
      expect(codeOf(await client.query(SETTINGS_QUERY))).toBe(code);
      expect(codeOf(await client.query(AUDIT_QUERY))).toBe(code);
      expect(
        codeOf(
          await client.query(UPDATE_SETTINGS, {
            variables: { input: { purgeDelayDays: 10 } },
          }),
        ),
      ).toBe(code);
    }
    expect(await appMongo.db.auditLog.count()).toBe(0);
  });

  test("every admin mutation that succeeds is in the audit log, with its actor and target", async () => {
    const kit = authApp();
    const zoe = await signedInAccount(kit, { role: "admin", name: "Zoe" });
    const ada = await signedInAccount(kit, { name: "Ada" });
    const boss = kit.client(zoe.token);
    await boss.query(SET_ROLE, {
      variables: { id: ada.userId, role: "ADMIN" },
    });
    await boss.query(SET_DEFAULT, { variables: { usd: 40 } });
    await boss.query(UPDATE_SETTINGS, {
      variables: { input: { purgeDelayDays: 45 } },
    });
    // A refused call and a member's own call leave nothing.
    await kit.client(ada.token).query(UPDATE_MEMBER_SETTINGS, {
      variables: { input: { pushPreviews: false } },
    });
    await boss.query(SET_ROLE, {
      variables: { id: "00000000-0000-7000-8000-00000000dead", role: "ADMIN" },
    });
    const log = await boss.query(AUDIT_QUERY);
    expect(
      log.data?.auditLog.edges.map(({ node }) => [
        node.action,
        node.targetId,
        node.actorId,
        node.actorName,
      ]),
    ).toEqual([
      ["updateAdminSettings", null, zoe.userId, "Zoe"],
      ["setDefaultBudget", null, zoe.userId, "Zoe"],
      ["setMemberRole", ada.userId, zoe.userId, "Zoe"],
    ]);
    expect(log.data?.auditLog.totalCount).toBe(3);
    const entry = log.data?.auditLog.edges[0]?.node;
    expect(
      Date.now() - new Date(String(entry?.createdAt)).getTime(),
    ).toBeLessThan(60_000);
  });

  test("the log pages, and a foreign cursor is refused", async () => {
    const kit = authApp();
    const zoe = kit.client(
      (await signedInAccount(kit, { role: "admin" })).token,
    );
    for (const usd of [1, 2, 3]) {
      await zoe.query(SET_DEFAULT, { variables: { usd } });
    }
    const first = await zoe.query(AUDIT_QUERY, { variables: { first: 2 } });
    expect(first.data?.auditLog.edges).toHaveLength(2);
    expect(first.data?.auditLog.pageInfo.hasNextPage).toBe(true);
    const second = await zoe.query(AUDIT_QUERY, {
      variables: { first: 2, after: first.data?.auditLog.pageInfo.endCursor },
    });
    expect(second.data?.auditLog.edges).toHaveLength(1);
    expect(
      codeOf(await zoe.query(AUDIT_QUERY, { variables: { after: "junk" } })),
    ).toBe("admin.errors.invalid-cursor");
  });
});

// The mutations of a member (or of nobody signed in): everything else is an
// administrator's and must be in AUDITED_MUTATIONS.
const MEMBER_MUTATIONS = [
  "acceptInvitation",
  "addMemoryItem",
  "addPersonaGalleryItems",
  "clearMemory",
  "confirmAction",
  "confirmAdult",
  "createPersona",
  "createProject",
  "deleteAttachment",
  "deleteConversation",
  "deleteMemoryItem",
  "deleteMessage",
  "deletePersona",
  "deleteProject",
  "deleteProjectDocument",
  "duplicatePersona",
  "generatePersonaDraft",
  "improvePersonaDraft",
  "editMessage",
  "exportConversation",
  "markConversationRead",
  "openCompanionConversation",
  "pinMessage",
  "react",
  "regenerate",
  "reindexProjectDocument",
  "reorderPersonaGallery",
  "rejectAction",
  "removePersonaGalleryItem",
  "reorderPersonaGallery",
  "resetCompanionConversation",
  "restoreConversation",
  "restoreMessage",
  "restoreProject",
  "sendMessage",
  "setActiveBranch",
  "setConversationModel",
  "setConversationPinned",
  "setConversationScenario",
  "setConversationProject",
  "setPersonaMediaRole",
  "setPersonaNickname",
  "startConversation",
  "startVoiceSession",
  "stopRun",
  "transcribe",
  "updateMemberSettings",
  "updateMemoryItem",
  "updatePersona",
  "updatePersonaGalleryItem",
  "updateProject",
  "acceptFriendLink",
  "addGroupMembers",
  "addGroupMemory",
  "addGroupPersona",
  "blockMember",
  "cancelFriendRequest",
  "createFriendLink",
  "createGroup",
  "createGroupInvite",
  "deleteDirectMessage",
  "deleteGroupMessage",
  "editDirectMessage",
  "editGroupMessage",
  "inviteFriend",
  "joinGroup",
  "leaveGroup",
  "markDirectRead",
  "markGroupRead",
  "markNoticesRead",
  "markNoticesSeen",
  "muteDirectConversation",
  "muteGroup",
  "openDirectConversation",
  "pinDirectMessage",
  "pinGroupMessage",
  "reactToDirectMessage",
  "reactToGroupMessage",
  "removeFriend",
  "removeGroupMember",
  "removeGroupMemory",
  "removeGroupPersona",
  "requestFriend",
  "resetRelationship",
  "respondToFriendRequest",
  "revokeGroupInvites",
  "revokeMyInvitation",
  "sendDirectMessage",
  "sendDirectVoice",
  "sendGroupMessage",
  "sendGroupVoice",
  "setDirectTyping",
  "setGhostMode",
  "setGroupMemberRole",
  "setGroupPersonaRespondsToAll",
  "setGroupTyping",
  "setProfile",
  "subscribePush",
  "unblockMember",
  "unsubscribePush",
  "updateGroup",
  "updateNotificationPreferences",
  "updatePresenceSettings",
  "createCercle",
  "createCercleChannel",
  "createCercleInvite",
  "deleteCercleChannel",
  "joinCercle",
  "joinCercleByInvite",
  "kickCercleMember",
  "leaveCercle",
  "markCercleChannelRead",
  "muteCercleChannel",
  "reportCercle",
  "reportMember",
  "reportMessage",
  "revokeCercleInvites",
  "setCercleMemberRole",
  "updateCercle",
  "updateCercleChannel",
  "updateAiSettings",
  "setAutoTranslate",
  "catchUp",
  "translateMessages",
  "suggestReplies",
  "rewriteDraft",
  "setDirectEphemeral",
  "setGroupEphemeral",
  "openDirectViewOnce",
  "openGroupViewOnce",
  "createPoll",
  "votePoll",
  "closePoll",
  "scheduleMessage",
  "cancelScheduledMessage",
  // Calls, skills, message templates and studio drafts: a member's own.
  "answerCall",
  "attachSkill",
  "callToken",
  "createMessageTemplate",
  "createSkill",
  "createStudioDraft",
  "declineCall",
  "deleteMessageTemplate",
  "deleteSkill",
  "deleteStudioDraft",
  "detachSkill",
  "endCall",
  "regenerateStudioDraft",
  "renderMessageTemplate",
  "saveStudioDraft",
  "startCall",
  "updateMessageTemplate",
  "updateSkill",
  "updateStudioDraft",
  "endCallRoom",
  "joinCallRoom",
  "leaveCallRoom",
  "muteCallRoomParticipant",
  "pingCallRoom",
  "removeCallRoomParticipant",
  "startCallRoom",
  "startRoomScreenShare",
  "startScreenShare",
  "stopRoomScreenShare",
  "stopScreenShare",
  "setCallCaptions",
  "setRoomCaptions",
  "startRoomTranscription",
  "startTranscription",
  "stopRoomTranscription",
  "stopTranscription",
];

// The mutations of an integration caller (a service key): its own, never an
// administrator's, so none is audited here.
const INTEGRATION_CALLER_MUTATIONS = [
  "addIntegrationCallParticipants",
  "deleteIntegrationCallMessage",
  "grantIntegrationCallFloor",
  "muteIntegrationCallParticipant",
  "removeIntegrationCallParticipants",
  "revokeIntegrationCallFloor",
  "sendIntegrationCallMessage",
  "setIntegrationCallHand",
  "addIntegrationParticipants",
  "closeIntegrationConversation",
  "createIntegrationConversation",
  "deleteIntegrationConversation",
  "markIntegrationRead",
  "postIntegrationMessage",
  "removeIntegrationParticipant",
  "createIntegrationCall",
  "endIntegrationCall",
  "joinIntegrationCall",
];

describe("the audit covers every administrator mutation", () => {
  test("a mutation is either audited or listed as a member's, never both, never neither", () => {
    const all = Object.keys(resolvers.Mutation ?? {}).sort();
    const audited = Object.keys(AUDITED_MUTATIONS);
    expect(all.filter((name) => audited.includes(name))).toEqual(
      [...audited].sort(),
    );
    const notAdmin = [...MEMBER_MUTATIONS, ...INTEGRATION_CALLER_MUTATIONS];
    expect(notAdmin.filter((name) => audited.includes(name))).toEqual([]);
    expect(
      all.filter((name) => !audited.includes(name) && !notAdmin.includes(name)),
    ).toEqual([]);
  });
});
