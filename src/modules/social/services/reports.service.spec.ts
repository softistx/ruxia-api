import { afterAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearSocial, personOf, uniqueHandle } from "~/social";
import { localDirectEvents } from "../direct.events";

const refused = (code: string) => ({ extensions: { code } });
const kit = authApp();
const now = () => new Date();

afterAll(clearSocial);

const person = () =>
  personOf(kit, {
    name: "P",
    handle: uniqueHandle(),
    events: localDirectEvents(),
    now,
  });

async function scene() {
  const owner = await person();
  const sender = await person();
  const reporter = await person();
  const admin = await person();
  const cercle = await owner.cercles.create({ name: "Signal" });
  await sender.cercles.join(cercle.id);
  await reporter.cercles.join(cercle.id);
  const [general] = await owner.cercles.channels(cercle.id);
  const channelId = general?.id ?? "";
  const message = await sender.groupMessages.send({
    groupId: channelId,
    body: "un message à signaler",
  });
  return { owner, sender, reporter, admin, cercle, channelId, message };
}

describe("ReportsService", () => {
  test("reports a message once, with a snapshot the queue shows while open", async () => {
    const { reporter, admin, message } = await scene();
    await reporter.reports.reportMessage(message.id, { reason: "SPAM" });
    await expect(
      reporter.reports.reportMessage(message.id, { reason: "SPAM" }),
    ).rejects.toMatchObject(refused("social.errors.already-reported"));
    const page = await admin.reports.list("OPEN", null, null);
    const report = page.nodes.find((r) => r.kind === "MESSAGE");
    expect(report?.excerpt).toBe("un message à signaler");
    expect(report?.reporter.id).toBe(reporter.id);
  });

  test("a non-member cannot report what they cannot read, nor oneself", async () => {
    const { sender, message } = await scene();
    const stranger = await person();
    await expect(
      stranger.reports.reportMessage(message.id, { reason: "SPAM" }),
    ).rejects.toBeDefined();
    await expect(
      sender.reports.reportMember(sender.id, null, { reason: "OTHER" }),
    ).rejects.toMatchObject(refused("social.errors.self"));
  });

  test("removing the content blanks the message and hides the excerpt", async () => {
    const { reporter, admin, channelId, message } = await scene();
    await reporter.reports.reportMessage(message.id, { reason: "ILLEGAL" });
    const [open] = (await admin.reports.list("OPEN", null, null)).nodes.filter(
      (r) => r.reporter.id === reporter.id,
    );
    await admin.reports.decide(open?.id ?? "", "REMOVE_CONTENT", "vu");
    const done = (
      await admin.reports.list("CONTENT_REMOVED", null, null)
    ).nodes.find((r) => r.id === open?.id);
    expect(done).toMatchObject({ status: "CONTENT_REMOVED", excerpt: null });
    const page = await reporter.groupMessages.messages(channelId, 10);
    expect(page.messages.find((m) => m.id === message.id)?.deleted).toBe(true);
  });

  test("a decision must fit the report, and closes sibling reports", async () => {
    const { reporter, owner, admin, cercle } = await scene();
    const other = await person();
    await other.cercles.join(cercle.id);
    await reporter.reports.reportCercle(cercle.id, { reason: "OTHER" });
    await other.reports.reportCercle(cercle.id, { reason: "SPAM" });
    const open = (await admin.reports.list("OPEN", null, null)).nodes.filter(
      (r) => r.cercle?.id === cercle.id,
    );
    expect(open).toHaveLength(2);
    await expect(
      admin.reports.decide(open[0]?.id ?? "", "REMOVE_CONTENT"),
    ).rejects.toMatchObject(refused("social.errors.invalid-decision"));
    await admin.reports.decide(open[0]?.id ?? "", "CLOSE_CERCLE");
    const left = (await admin.reports.list("OPEN", null, null)).nodes.filter(
      (r) => r.cercle?.id === cercle.id,
    );
    expect(left).toEqual([]);
    expect(await owner.cercles.list()).toEqual([]);
  });

  test("suspending a reported member bans them from the Cercle", async () => {
    const { reporter, sender, admin, cercle } = await scene();
    await reporter.reports.reportMember(sender.id, cercle.id, {
      reason: "HARASSMENT",
    });
    const [open] = (await admin.reports.list("OPEN", null, null)).nodes.filter(
      (r) => r.subject?.id === sender.id,
    );
    await admin.reports.decide(open?.id ?? "", "SUSPEND");
    await expect(sender.cercles.join(cercle.id)).rejects.toMatchObject(
      refused("social.errors.suspended"),
    );
  });
});
