import { afterAll, describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { appMongo } from "~/../src/config/db";
import { authApp } from "~/auth";
import { clearSocial, type Person, personOf, uniqueHandle } from "~/social";
import { localDirectEvents } from "../direct.events";
import type { GroupPersonaPorts } from "../groups.integrity";
import { GroupPersonasService } from "./group-personas.service";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();
const now = () => new Date();
const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

afterAll(async () => {
  await clearSocial();
  await appMongo.db.personas.raw.deleteMany({});
});

const model = (unfiltered: boolean) =>
  ({
    _id: "m",
    provider: "test",
    providerModel: "m",
    unfiltered,
  }) as never;

// A persona service for one person, with scripted answers and recorded spend.
function personasOf(
  person: Person,
  options: {
    texts?: string[];
    unfiltered?: boolean;
    within?: boolean;
    asked?: { filtered: number };
    // The others whose messages the persona hears (each has its own service).
    hearing?: Person[];
  } = {},
) {
  const spent: string[] = [];
  const background: Promise<unknown>[] = [];
  const ports: GroupPersonaPorts = {
    models: {
      requireAvailable: async () => model(options.unfiltered ?? false),
      firstFiltered: async () => {
        if (options.asked) options.asked.filtered++;
        return model(false);
      },
    },
    adapters: {
      adapterFor: () =>
        fakeModel(
          (options.texts ?? ["Bonjour tout le monde"]).map((text) => ({
            text,
            usage,
          })),
        ),
    },
    spend: async (ownerId) => {
      spent.push(ownerId);
    },
    withinBudget: async () => options.within ?? true,
    warn: () => {},
    dismissCallAssistant: async () => {},
  };
  const gp = {
    ...person.groupPorts,
    background: {
      run: (_: string, task: () => Promise<unknown>) => {
        background.push(task());
      },
    },
  };
  const service = new GroupPersonasService(
    appMongo,
    person.groups,
    person.groupMessages,
    gp,
    ports,
    // The viewer of the person's own services.
    (person.groups as unknown as { viewer: never }).viewer,
  );
  for (const hearer of [person, ...(options.hearing ?? [])]) {
    hearer.afterGroup.run = (group, message) => service.react(group, message);
  }
  return { service, spent, settled: () => Promise.all(background) };
}

async function persona(owner: Person, name: string, mature = false) {
  return String(
    (
      await appMongo.as(owner.id).db.personas.create({
        name,
        ownerId: owner.id,
        mature,
        defaultModelId: "m",
      } as never)
    )._id,
  );
}

async function setup() {
  const events = localDirectEvents();
  const handle = uniqueHandle();
  const ada = await personOf(kit, {
    name: "Ada",
    handle: uniqueHandle(),
    events,
    now,
  });
  const bob = await personOf(kit, { name: "Bob", handle, events, now });
  await ada.friends.request(handle);
  const [request] = await bob.friends.requests("INCOMING");
  await bob.friends.respond(request?.id ?? "", true);
  const group = await ada.groups.create({ name: "G", memberIds: [bob.id] });
  return { ada, bob, group };
}

describe("GroupPersonasService", () => {
  test("an admin invites their own persona; others' and duplicates are refused", async () => {
    const { ada, bob, group } = await setup();
    const luna = await persona(ada, "Luna");
    const sol = await persona(bob, "Sol");
    const { service } = personasOf(ada);
    const listed = await service.add(group.id, luna, false);
    expect(listed).toMatchObject([{ name: "Luna", mayManage: true }]);
    await expect(service.add(group.id, luna, false)).rejects.toMatchObject(
      refused("social.errors.persona-not-allowed"),
    );
    await expect(service.add(group.id, sol, false)).rejects.toMatchObject(
      refused("social.errors.persona-not-allowed"),
    );
    // A member who is no admin cannot invite.
    await expect(
      personasOf(bob).service.add(group.id, sol, false),
    ).rejects.toMatchObject(refused("social.errors.not-admin"));
  });

  test("a mature persona needs an 18+ group", async () => {
    const { ada, group } = await setup();
    const spicy = await persona(ada, "Spicy", true);
    await expect(
      personasOf(ada).service.add(group.id, spicy, false),
    ).rejects.toMatchObject(refused("social.errors.persona-not-allowed"));
  });

  test("it answers when named, marked AI, billed to the inviter, and stays quiet otherwise", async () => {
    const { ada, bob, group } = await setup();
    const luna = await persona(ada, "Luna");
    const { service, spent, settled } = personasOf(ada, { hearing: [bob] });
    await service.add(group.id, luna, false);
    await bob.groupMessages.send({ groupId: group.id, body: "hello all" });
    await settled();
    expect(
      (await ada.groupMessages.messages(group.id, 30)).messages,
    ).toHaveLength(1);
    await bob.groupMessages.send({ groupId: group.id, body: "@luna ça va ?" });
    await settled();
    const messages = (await bob.groupMessages.messages(group.id, 30)).messages;
    const answer = messages[messages.length - 1];
    expect(answer).toMatchObject({
      personaId: luna,
      text: "Bonjour tout le monde",
      mine: false,
    });
    expect(spent).toEqual([ada.id]);
  });

  test("« answers all » answers every message in a small group, and not past six humans", async () => {
    const { ada, bob, group } = await setup();
    const luna = await persona(ada, "Luna");
    const { service, settled } = personasOf(ada, {
      hearing: [bob],
      texts: ["un", "deux", "trois"],
    });
    await service.add(group.id, luna, true);
    await bob.groupMessages.send({ groupId: group.id, body: "salut" });
    await settled();
    expect(
      (await ada.groupMessages.messages(group.id, 30)).messages.map(
        (m) => m.text,
      ),
    ).toEqual(["salut", "un"]);
    const filler = Array.from({ length: 5 }, () => ({
      memberId: Bun.randomUUIDv7(),
      role: "MEMBER" as const,
      joinedAt: new Date(),
    }));
    await appMongo.db.groups.raw.updateOne(
      { _id: group.id } as never,
      {
        $push: { members: { $each: filler } },
      } as never,
    );
    await bob.groupMessages.send({ groupId: group.id, body: "encore" });
    await settled();
    expect(
      (await ada.groupMessages.messages(group.id, 30)).messages,
    ).toHaveLength(3);
  });

  test("a persona stays silent when its inviter is over budget", async () => {
    const { ada, bob, group } = await setup();
    const luna = await persona(ada, "Luna");
    const over = personasOf(ada, { within: false, hearing: [bob] });
    await over.service.add(group.id, luna, true);
    await bob.groupMessages.send({ groupId: group.id, body: "salut" });
    await over.settled();
    expect(
      (await ada.groupMessages.messages(group.id, 30)).messages,
    ).toHaveLength(1);
  });

  test("outside an 18+ group an unfiltered model is swapped for a filtered one", async () => {
    const { ada, bob, group } = await setup();
    const luna = await persona(ada, "Luna");
    const asked = { filtered: 0 };
    const { service, settled } = personasOf(ada, {
      unfiltered: true,
      asked,
      hearing: [bob],
    });
    await service.add(group.id, luna, true);
    await bob.groupMessages.send({ groupId: group.id, body: "salut" });
    await settled();
    expect(asked.filtered).toBe(1);
  });

  test("group memory is the group's own and goes with the persona", async () => {
    const { ada, group } = await setup();
    const luna = await persona(ada, "Luna");
    const { service } = personasOf(ada);
    await service.add(group.id, luna, false);
    const kept = await service.addMemory(group.id, luna, "On aime le thé");
    expect(kept.map((m) => m.text)).toEqual(["On aime le thé"]);
    expect(
      await service.removeMemory(group.id, luna, kept[0]?.id ?? ""),
    ).toEqual([]);
    await service.addMemory(group.id, luna, "Autre");
    await service.remove(group.id, luna);
    expect(await appMongo.db.groupMemories.count({ groupId: group.id })).toBe(
      0,
    );
  });
});
