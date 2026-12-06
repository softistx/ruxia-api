import { afterAll, describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { sessionViewer } from "~/execute";
import { SPEC_ISS, testNotify } from "~/notify";
import { appMongo, databaseOf } from "../../config/db";
import { NotificationsService } from "./notifications.service";
import { recipientOf } from "./notifications.utils";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });

afterAll(async () => {
  const db = databaseOf(appMongo);
  await db.collection("notifyNotices").deleteMany({});
  await db.collection("notifyPreferences").deleteMany({});
  await db.collection("notifyPushSubscriptions").deleteMany({});
});

async function member(options: { keys?: boolean } = {}) {
  const account = await signedInAccount(kit, { name: "Ada" });
  const viewer = await sessionViewer(kit, account.token);
  const kitNotify = testNotify(options);
  const service = new NotificationsService(
    kitNotify.notify,
    { iss: SPEC_ISS },
    viewer,
  );
  const send = (type: "friend-request" | "friend-accepted") =>
    kitNotify.notify.notify(recipientOf(SPEC_ISS, account.userId), {
      type,
      ref: null,
      data: { fromId: "x" },
    });
  return { service, send, id: account.userId };
}

const subscription = {
  endpoint: "https://push.example.test/send/abc",
  expirationTime: null,
  keys: {
    p256dh: Buffer.from([4, ...new Array(64).fill(7)]).toString("base64url"),
    auth: Buffer.from(new Array(16).fill(3)).toString("base64url"),
  },
};

describe("NotificationsService", () => {
  test("lists the viewer's notices, newest first, with the unread count", async () => {
    const { service, send } = await member();
    await send("friend-request");
    await send("friend-accepted");
    const page = await service.notices({ first: 10 });
    expect(page.edges).toHaveLength(2);
    expect(page.unreadCount).toBe(2);
    expect(page.edges[0]?.node.type).toBe("friend-accepted");
  });

  test("caps the page size", async () => {
    const { service } = await member();
    const page = await service.notices({ first: 9999 });
    expect(page.edges).toHaveLength(0);
  });

  test("marks notices read by id or all", async () => {
    const { service, send } = await member();
    await send("friend-request");
    await send("friend-accepted");
    const { edges } = await service.notices({});
    await service.markRead([edges[0]?.node.id ?? ""]);
    expect((await service.notices({})).unreadCount).toBe(1);
    await service.markRead(null);
    expect((await service.notices({})).unreadCount).toBe(0);
  });

  test("marks the bell as seen", async () => {
    const { service } = await member();
    expect(await service.markSeen(new Date())).toBe(true);
  });

  test("preferences list a row per type and channel and update one", async () => {
    const { service } = await member();
    const before = await service.preferences();
    expect(before.preferences.length).toBeGreaterThan(0);
    const after = await service.updatePreferences({
      preferences: [
        { type: "friend-request", channel: "PUSH", enabled: false },
      ],
      showPreviews: false,
    });
    expect(after.showPreviews).toBe(false);
    expect(
      after.preferences.find(
        (r) => r.type === "friend-request" && r.channel === "PUSH",
      )?.enabled,
    ).toBe(false);
  });

  test("an unknown type is refused with its code", async () => {
    const { service } = await member();
    await expect(
      service.updatePreferences({
        preferences: [{ type: "nope", channel: "MAIL", enabled: true }],
      }),
    ).rejects.toMatchObject(refused("notifications.errors.unknown-type"));
  });

  test("push is unavailable without a key", async () => {
    const { service } = await member({ keys: false });
    await expect(service.subscribePush(subscription)).rejects.toMatchObject(
      refused("notifications.errors.push-unavailable"),
    );
  });

  test("subscribes and unsubscribes a device", async () => {
    const { service } = await member();
    await service.subscribePush(subscription);
    expect(await service.unsubscribePush(subscription.endpoint)).toBeDefined();
  });
});
