import { expect, test } from "bun:test";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf } from "~/conversations";
import { memoryBucket } from "~/media";
import { noWebSearch } from "~/web-search";
import { appMongo } from "../../config/db";
import { unthrottled } from "../../limits/throttle";
import { memoryActionTools } from "../memory";
import { SkillsService } from "../skills";
import { conversationsServices } from "./conversations.registry";

test("builds the fourteen conversations services, wired to the viewer", async () => {
  const kit = authApp();
  const ada = await memberOf(kit);
  const group = conversationsServices({
    mongo: appMongo,
    viewer: ada.viewer,
    models: ada.deps.models,
    budgets: ada.budgets,
    personas: ada.deps.personas,
    nicknames: ada.deps.nicknames,
    attachments: ada.attachments,
    memory: ada.memory,
    skills: new SkillsService(appMongo, ada.viewer),
    artifacts: ada.artifactRuns,
    projects: ada.deps.projects,
    projectLookup: ada.projects,
    mcp: ada.mcpServers,
    actionTools: memoryActionTools(ada.memory, ada.deps.personas),
    adapters: adaptersByModel({}),
    webSearch: noWebSearch,
    titleModelId: "claude-haiku-5-5",
    restoreWindowMs: async () => 30 * 24 * 60 * 60 * 1000,
    runtime: kit.runtime,
    observers: [],
    background: kit.auth.background,
    sends: unthrottled.sends,
    play: false,
    media: memoryBucket().bucket,
    exports: unthrottled.exports,
    resets: unthrottled.resets,
    erasure: {
      snapshot: async () => ({
        exports: [],
        attachments: [],
        artifacts: [],
        proposedActions: [],
        messages: [],
      }),
      erase: async () => {},
    },
    warn: () => {},
    now: () => new Date(),
  });
  expect(Object.keys(group).sort()).toEqual([
    "actions",
    "branches",
    "companion",
    "conversations",
    "deletion",
    "exports",
    "marks",
    "messages",
    "reactions",
    "relationship",
    "runMessages",
    "runs",
    "search",
    "titles",
  ]);
  expect(await group.conversations.list({})).toMatchObject({ totalCount: 0 });
});
