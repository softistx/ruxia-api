import { afterAll, describe, expect, test } from "bun:test";
import { createMemoryMailer, type MemoryMailer } from "@softistx/mail";
import { authApp, sentTo, signedInAccount } from "~/auth";
import { SPEC_ISS, testNotify } from "~/notify";
import { appMongo, databaseOf } from "../../config/db";
import { DIGEST_AFTER_MS, NoticesDigest } from "./notifications.digest";
import { recipientOf } from "./notifications.utils";

const kit = authApp();
const db = databaseOf(appMongo);

afterAll(async () => {
  await db.collection("notifyNotices").deleteMany({});
  await db.collection("notifyPreferences").deleteMany({});
  await appMongo.db.notifyDigests.raw.deleteMany({});
});

async function setup() {
  const account = await signedInAccount(kit, { name: "Ada" });
  const { notify } = testNotify();
  const mailer = createMemoryMailer();
  let now = new Date();
  const digest = new NoticesDigest({
    mongo: appMongo,
    db,
    notify,
    mailer,
    ticker: () => () => {},
    from: "noreply@ruxia.test",
    uiOrigin: "https://ui.ruxia.test",
    now: () => now,
    log: () => {},
  });
  const send = (type: "friend-request" | "friend-accepted") =>
    notify.notify(recipientOf(SPEC_ISS, account.userId), {
      type,
      ref: null,
      data: { fromId: "x" },
    });
  return {
    account,
    digest,
    mailer,
    send,
    later: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

const sentCount = (mailer: MemoryMailer, to: string) =>
  sentTo(mailer, to).length;

describe("NoticesDigest", () => {
  test("a fresh unread notice is not mailed", async () => {
    const s = await setup();
    await s.send("friend-request");
    await s.digest.tick();
    expect(sentCount(s.mailer, s.account.email)).toBe(0);
  });

  test("after 24 h unread, one generic mail without any name", async () => {
    const s = await setup();
    await s.send("friend-request");
    s.later(DIGEST_AFTER_MS + 1000);
    await s.digest.tick();
    const mails = sentTo(s.mailer, s.account.email);
    expect(mails).toHaveLength(1);
    expect(JSON.stringify(mails[0])).not.toContain("Bob");
    // a second pass sends nothing more
    await s.digest.tick();
    expect(sentCount(s.mailer, s.account.email)).toBe(1);
  });

  test("a type whose mail channel is off is not counted", async () => {
    const s = await setup();
    await s.send("friend-accepted");
    s.later(DIGEST_AFTER_MS + 1000);
    await s.digest.tick();
    expect(sentCount(s.mailer, s.account.email)).toBe(0);
  });
});
