import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { noWebhookEvents } from "~/webhooks";
import { appMongo } from "../../config/db";
import { IntegrationMessagesPurge } from "./integration.messages.purge";
import { PURGE_GRACE_MS } from "./integration.messages.rules";
import { IntegrationMessagesService } from "./integration.messages.service";
import { IntegrationService } from "./integration.service";

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date();
let clock = t0;
const now = () => clock;
const at = (ms: number) => {
  clock = new Date(t0.getTime() + ms);
};

const integrations = new IntegrationService({
  mongo: appMongo,
  limit: () => async () => {},
  now,
});
const messages = new IntegrationMessagesService({
  mongo: appMongo,
  events: noWebhookEvents,
  now,
});
const purge = new IntegrationMessagesPurge({
  mongo: appMongo,
  now,
  ticker: () => () => {},
  intervalMs: 1,
  batch: 100,
  log: () => {},
});

const person = (sub: string) => ({
  iss: "https://id.example",
  sub,
  displayName: sub,
  role: "member",
});
const talk = async (
  viewer: Awaited<ReturnType<typeof viewerOf>>,
  ref: string,
) => {
  const conversation = await messages.create(viewer, {
    namespace: "clinic",
    ref,
    participants: [person("a"), person("b")],
  });
  await messages.post(viewer, {
    conversationId: String(conversation._id),
    sender: { iss: "https://id.example", sub: "a" },
    text: "hello",
    clientId: "c",
  });
  return String(conversation._id);
};
async function viewerOf(name: string) {
  const app = await integrations.createApp(`${name}-${crypto.randomUUID()}`, [
    "messages",
  ]);
  return {
    app,
    appId: String(app._id),
    appName: name,
    keyId: "0".repeat(16),
    scopes: ["messages" as const],
  };
}

const apps: string[] = [];
const clean = async () => {
  const filter = { appId: { $in: apps } };
  await appMongo.db.integrationConversations.raw.deleteMany(filter);
  await appMongo.db.integrationMessages.raw.deleteMany(filter);
};
beforeEach(() => at(0));
afterAll(async () => {
  await clean();
  await appMongo.db.integrationApps.raw.deleteMany({
    name: { $regex: /^purge-/ },
  });
});

const deletedOf = (id: string) =>
  appMongo.db.integrationConversations.raw.findOne({
    _id: new ObjectId(id),
  });
const messageCount = (id: string) =>
  appMongo.db.integrationMessages.raw.countDocuments({ conversationId: id });

describe("the retention", () => {
  test("an app that keeps nothing forever loses nothing", async () => {
    const keep = await viewerOf("purge-keep");
    apps.push(keep.appId);
    const id = await talk(keep, "r1");
    at(400 * DAY);
    expect(await purge.tick()).toMatchObject({ deleted: 0 });
    expect((await messages.find(keep, id))._id).toBeDefined();
  });

  test("a conversation idle past the app's days is deleted with its messages, then purged after the grace", async () => {
    const short = await viewerOf("purge-short");
    const long = await viewerOf("purge-long");
    apps.push(short.appId, long.appId);
    await integrations.setMessageRetention(short.appId, 30);
    await integrations.setMessageRetention(long.appId, 90);
    const idle = await talk(short, "r1");
    const longId = await talk(long, "r1");
    at(20 * DAY);
    const busy = await talk(short, "r2");
    at(31 * DAY);
    const first = await purge.tick();
    expect(first).toEqual({ deleted: 1, purged: 0 });
    expect((await messages.find(short, busy))._id).toBeDefined();
    expect((await messages.find(long, longId))._id).toBeDefined();
    expect(
      await messages.find(short, idle).then(
        () => "found",
        () => "gone",
      ),
    ).toBe("gone");
    expect(await messageCount(idle)).toBe(1);
    at(31 * DAY + PURGE_GRACE_MS + 1000);
    expect(await purge.tick()).toMatchObject({ purged: 1 });
    expect(await messageCount(idle)).toBe(0);
    expect(await deletedOf(idle)).toBeNull();
  });

  test("a conversation the app deleted is purged after a week, not before", async () => {
    const view = await viewerOf("purge-manual");
    apps.push(view.appId);
    const id = await talk(view, "r1");
    await messages.delete(view, id);
    at(PURGE_GRACE_MS - 1000);
    expect(await purge.tick()).toEqual({ deleted: 0, purged: 0 });
    expect(await messageCount(id)).toBe(1);
    at(PURGE_GRACE_MS + 1000);
    expect(await purge.tick()).toEqual({ deleted: 0, purged: 1 });
    expect(await messageCount(id)).toBe(0);
  });

  test("an overlapping tick is skipped", async () => {
    const [one, two] = await Promise.all([purge.tick(), purge.tick()]);
    expect([one, two].some((r) => r.deleted === 0 && r.purged === 0)).toBe(
      true,
    );
  });
});
