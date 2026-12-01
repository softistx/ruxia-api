import { beforeEach, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf } from "~/conversations";
import { appMongo } from "../../config/db";

const refused = (code: string) => ({ extensions: { code } });

beforeEach(async () => {
  await appMongo.db.auditLog.raw.deleteMany({});
});

describe("AuditService", () => {
  test("records who did what and lists the latest first with the actor's name", async () => {
    const kit = authApp();
    const zoe = await memberOf(kit, { role: "admin", name: "Zoe" });
    await zoe.audit.record("setMemberRole", "m1");
    await zoe.audit.record("updateAdminSettings", null);
    const page = await zoe.audit.list({});
    expect(page.totalCount).toBe(2);
    expect(page.edges.map(({ node }) => [node.action, node.targetId])).toEqual([
      ["updateAdminSettings", null],
      ["setMemberRole", "m1"],
    ]);
    expect(page.edges[0]?.node).toMatchObject({
      actorId: zoe.id,
      actorName: "Zoe",
    });
  });

  test("pages forward and refuses a foreign cursor", async () => {
    const zoe = await memberOf(authApp(), { role: "admin" });
    for (const action of ["a", "b", "c"]) await zoe.audit.record(action, null);
    const first = await zoe.audit.list({ first: 2 });
    expect(first.edges.map(({ node }) => node.action)).toEqual(["c", "b"]);
    expect(first.pageInfo.hasNextPage).toBe(true);
    const second = await zoe.audit.list({
      first: 2,
      after: first.pageInfo.endCursor,
    });
    expect(second.edges.map(({ node }) => node.action)).toEqual(["a"]);
    await expect(
      zoe.audit.list({ after: "not-a-cursor" }),
    ).rejects.toMatchObject(refused("admin.errors.invalid-cursor"));
  });
});
