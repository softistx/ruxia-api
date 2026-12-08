import { afterAll, describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { appMongo } from "~/../src/config/db";
import { authApp } from "~/auth";
import { clearSocial, type Person, personOf, uniqueHandle } from "~/social";
import type { AiAssistPorts, AiModelPorts } from "../ai-assist.integrity";
import { AiAssistService } from "./ai-assist.service";
import { AiRunner } from "./ai-runner.service";
import { AiSettingsService } from "./ai-settings.service";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

afterAll(async () => clearSocial());

const model = (provider: "ollama" | "anthropic", id: string) =>
  ({
    _id: id,
    provider,
    providerModel: id,
    unfiltered: false,
  }) as never;

interface Options {
  local?: boolean;
  claude?: boolean;
  within?: boolean;
  excluded?: (id: string) => boolean;
  answer?: (system: string, user: string) => string;
}

// The helpers of one person, with a scripted model and recorded calls.
function assistOf(person: Person, options: Options = {}) {
  const used: string[] = [];
  const spent: string[] = [];
  const viewer = (person.groups as unknown as { viewer: never }).viewer;
  const adapter = fakeModel((req) => ({
    text: (options.answer ?? (() => "[]"))(
      req.system?.map((s) => s.text).join("\n") ?? "",
      JSON.stringify(req.messages),
    ),
    usage,
  }));
  const modelPorts: AiModelPorts = {
    models: {
      candidates: async () => ({
        local: options.local === false ? [] : [model("ollama", "ollama:a")],
        claude: options.claude ? [model("anthropic", "claude-haiku")] : [],
      }),
      requireAvailable: async (id) =>
        model(id.startsWith("ollama") ? "ollama" : "anthropic", id),
    },
    adapters: {
      adapterFor: (m) => {
        used.push(String((m as unknown as { _id: string })._id));
        return adapter;
      },
    },
    spend: async (ownerId) => {
      spent.push(ownerId);
    },
    withinBudget: async () => options.within ?? true,
    warn: () => {},
  };
  const ports: AiAssistPorts = {
    seal: person.groupPorts.seal,
    unseal: person.groupPorts.unseal,
    names: person.groupPorts.names,
    now: person.groupPorts.now,
    excluded: (message) => options.excluded?.(String(message._id)) ?? false,
  };
  const settings = new AiSettingsService(appMongo, viewer);
  const service = new AiAssistService(
    appMongo,
    person.groups,
    person.graph,
    settings,
    new AiRunner(modelPorts),
    ports,
    viewer,
  );
  return { service, settings, used, spent, calls: () => adapter.requests };
}

async function setup(adultsOnly = false) {
  const handle = uniqueHandle();
  const ada = await personOf(kit, { name: "Ada", handle: uniqueHandle() });
  const bob = await personOf(kit, { name: "Bob", handle });
  await ada.friends.request(handle);
  const [request] = await bob.friends.requests("INCOMING");
  await bob.friends.respond(request?.id ?? "", true);
  if (adultsOnly) {
    for (const p of [ada, bob]) {
      await appMongo.db.members.raw.updateOne({ _id: p.id } as never, {
        $set: { adultConfirmedAt: new Date() },
      });
    }
  }
  const group = await ada.groups.create({
    name: "G",
    adultsOnly,
    memberIds: [bob.id],
  });
  const first = await bob.groupMessages.send({
    groupId: group.id,
    body: "Meeting at 8?",
  });
  const second = await bob.groupMessages.send({
    groupId: group.id,
    body: "Bonjour Ada",
  });
  return { ada, bob, group, ids: [first.id, second.id] as const };
}

describe("AiAssistService catch-up", () => {
  test("summarises the unread messages with jump links, billed to the requester", async () => {
    const { ada, group, ids } = await setup();
    const answer = JSON.stringify({
      summary: "Bob asks about 8.",
      items: [
        { kind: "question", messageId: ids[0], text: "Meeting at 8?" },
        { kind: "decision", messageId: "nope", text: "dropped" },
      ],
    });
    const { service, spent, used } = assistOf(ada, { answer: () => answer });
    const view = await service.catchUp(group.id, "en");
    expect(view.unreadCount).toBe(2);
    expect(view.items).toEqual([
      { kind: "QUESTION", messageId: ids[0], text: "Meeting at 8?" },
    ]);
    expect(spent).toEqual([ada.id]);
    expect(used).toEqual(["ollama:a"]);
  });

  test("a member who refused the processing is left out, with no model call", async () => {
    const { ada, bob, group } = await setup();
    await new AiSettingsService(
      appMongo,
      (bob.groups as unknown as { viewer: never }).viewer,
    ).update({ allowProcessing: false });
    const { service, calls } = assistOf(ada);
    const view = await service.catchUp(group.id, "en");
    expect(view).toMatchObject({ unreadCount: 2, skipped: 2, items: [] });
    expect(calls()).toHaveLength(0);
  });

  test("the excluded messages are kept out too, and a stranger gets not-found", async () => {
    const { ada, group, ids } = await setup();
    const { service, calls } = assistOf(ada, {
      excluded: () => true,
      answer: () => "{}",
    });
    expect((await service.catchUp(group.id, "en")).skipped).toBe(2);
    expect(calls()).toHaveLength(0);
    const stranger = await personOf(kit, { handle: uniqueHandle() });
    await expect(
      assistOf(stranger).service.catchUp(group.id, "en"),
    ).rejects.toMatchObject(refused("social.errors.not-found"));
    expect(ids).toHaveLength(2);
  });
});

describe("AiAssistService translation", () => {
  const translating = (_: string, user: string) => {
    const items = (JSON.parse(user.match(/\{.*\}/)?.[0] ?? "{}").items ??
      []) as {
      id: string;
      text: string;
    }[];
    return JSON.stringify({
      items: items.map((i) => ({ id: i.id, text: `T:${i.text}` })),
    });
  };
  // The model gets the JSON the service sent, inside a message part.
  const echo = (system: string, user: string) =>
    translating(system, JSON.parse(user)[0].parts[0].text);

  test("translates, caches per message and language, and the original is untouched", async () => {
    const { ada, group, ids } = await setup();
    const { service, calls } = assistOf(ada, { answer: echo });
    const views = await service.translate(group.id, [...ids], "fr");
    expect(views.map((v) => [v.status, v.text])).toEqual([
      ["TRANSLATED", "T:Meeting at 8?"],
      ["TRANSLATED", "T:Bonjour Ada"],
    ]);
    expect(calls()).toHaveLength(1);
    const again = await service.translate(group.id, [...ids], "fr");
    expect(again.map((v) => v.text)).toEqual(views.map((v) => v.text));
    expect(calls()).toHaveLength(1);
    await service.translate(group.id, [ids[0]], "es");
    expect(calls()).toHaveLength(2);
    const stored = await appMongo.db.messageTranslations.findMany({
      filter: { messageId: ids[0] },
    });
    expect(stored).toHaveLength(2);
    // Sealed at rest (the spec's sealer is a prefix).
    expect(stored[0]?.text).toStartWith("sealed:");
  });

  test("a sender who refused is not translated, and an edit translates again", async () => {
    const { ada, bob, group, ids } = await setup();
    const { service, calls } = assistOf(ada, { answer: echo });
    await service.translate(group.id, [ids[0]], "fr");
    await bob.groupMessages.edit(ids[0], "Meeting at 9?");
    const [edited] = await service.translate(group.id, [ids[0]], "fr");
    expect(edited?.text).toBe("T:Meeting at 9?");
    expect(calls()).toHaveLength(2);
    await new AiSettingsService(
      appMongo,
      (bob.groups as unknown as { viewer: never }).viewer,
    ).update({ allowProcessing: false });
    const [skipped] = await service.translate(group.id, [ids[1]], "fr");
    expect(skipped).toMatchObject({ status: "SKIPPED", text: null });
  });

  test("a bad language is refused", async () => {
    const { ada, group } = await setup();
    const { service } = assistOf(ada, { answer: echo });
    await expect(
      service.translate(group.id, [], "French!"),
    ).rejects.toMatchObject(refused("social.errors.invalid-language"));
  });
});

describe("AiAssistService routing and the co-pilot", () => {
  test("an 18+ space never reaches Claude; any other falls back to it", async () => {
    const adult = await setup(true);
    const only = assistOf(adult.ada, { local: false, claude: true });
    await expect(
      only.service.catchUp(adult.group.id, "en"),
    ).rejects.toMatchObject(refused("social.errors.ai-unavailable"));
    expect(only.used).toEqual([]);
    const plain = await setup();
    const fallback = assistOf(plain.ada, {
      local: false,
      claude: true,
      answer: () => '["ok"]',
    });
    expect(await fallback.service.suggestReplies(plain.group.id, "en")).toEqual(
      ["ok"],
    );
    expect(fallback.used).toEqual(["claude-haiku"]);
  });

  test("past the budget is refused with ai-budget", async () => {
    const { ada, group } = await setup();
    await expect(
      assistOf(ada, { within: false }).service.suggestReplies(group.id, "en"),
    ).rejects.toMatchObject(refused("social.errors.ai-budget"));
  });

  test("suggests replies, rewrites a draft, and toggles auto-translate", async () => {
    const { ada, group } = await setup();
    const { service, settings } = assistOf(ada, {
      answer: (system) =>
        system.includes("rewrite") ? "Warm hello" : '["Yes","No","Maybe"]',
    });
    expect(await service.suggestReplies(group.id, "en")).toEqual([
      "Yes",
      "No",
      "Maybe",
    ]);
    expect(await service.rewriteDraft(group.id, "hi", "WARMER")).toBe(
      "Warm hello",
    );
    await expect(
      service.rewriteDraft(group.id, "  ", "WARMER"),
    ).rejects.toMatchObject(refused("social.errors.empty-message"));
    expect(
      (await service.setAutoTranslate(group.id, true)).autoTranslate,
    ).toEqual([group.id]);
    expect(
      (await service.setAutoTranslate(group.id, false)).autoTranslate,
    ).toEqual([]);
    expect(await settings.update({ language: "pt-BR" })).toMatchObject({
      language: "pt-BR",
    });
    expect(await settings.update({ language: "" })).toMatchObject({
      language: null,
    });
  });
});
