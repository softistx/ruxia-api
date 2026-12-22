import { describe, expect, test } from "bun:test";
import { createRender, hrefOf } from "./notifications.render";

type Input = Parameters<ReturnType<typeof createRender>>;
const render = createRender(async () => [{ id: "a", name: "Ada" }]);
const notice = (type: string, ref: string | null) =>
  ({ type, ref, data: { fromId: "a" } }) as unknown as Input[0];
const ctx = (channel: string, preview: boolean, locale = "fr") =>
  ({ channel, preview, locale }) as unknown as Input[1];
const titleOf = async (n: Input[0], c: Input[1]) => (await render(n, c)).title;

describe("render", () => {
  test("a direct message names the sender, never the text", async () => {
    const out = await render(notice("direct-message", "c1"), ctx("push", true));
    expect(out.title).toBe("Nouveau message de Ada");
    expect(out.href).toBe("/d/c1");
  });

  test("without preview a push words a generic title", async () => {
    expect(
      await titleOf(notice("direct-message", "c1"), ctx("push", false)),
    ).toBe("Nouveau message");
    expect(
      await titleOf(notice("friend-request", null), ctx("mail", false, "en")),
    ).toBe("You have a notification");
  });

  test("the in-app centre always names the sender", async () => {
    expect(
      await titleOf(notice("direct-message", "c1"), ctx("inApp", false, "en")),
    ).toBe("New message from Ada");
  });

  test("a group message and a mention open the group", async () => {
    const mention = await render(
      notice("group-mention", "g1"),
      ctx("inApp", true, "en"),
    );
    expect(mention.href).toBe("/g/g1");
    expect(mention.title).toContain("Ada");
    expect(
      await titleOf(notice("group-message", "g1"), ctx("push", false, "en")),
    ).toBe("New message in a group");
  });

  test("a Cercle mention opens its channel, a decided report the inbox", async () => {
    expect(hrefOf("cercle-mention", "c1/ch1")).toBe("/c/c1/ch1");
    expect(hrefOf("report-decided", "r1")).toBe("/");
    const mention = await render(
      notice("cercle-mention", "c1/ch1"),
      ctx("inApp", true, "en"),
    );
    expect(mention.href).toBe("/c/c1/ch1");
    expect(
      (await render(notice("report-decided", "r1"), ctx("inApp", true, "en")))
        .href,
    ).toBe("/");
  });

  test("a notice opens its thread or the contacts", () => {
    expect(hrefOf("direct-message", "a b")).toBe("/d/a%20b");
    expect(hrefOf("friend-accepted", "x")).toBe("/contacts");
    expect(hrefOf("friend-request", "m 1")).toBe("/contacts?from=m%201");
    expect(hrefOf("friend-request", null)).toBe("/contacts");
    expect(hrefOf("group-message", "g 1")).toBe("/g/g%201");
  });

  test("a group call opens its group or channel, naming the starter", async () => {
    expect(hrefOf("group-call", "g 1")).toBe("/g/g%201");
    expect(hrefOf("group-call", "c1/ch1")).toBe("/c/c1/ch1");
    const call = notice("group-call", "g1");
    expect(await titleOf(call, ctx("inApp", true))).toBe(
      "Ada a lancé un appel de groupe",
    );
    expect(await titleOf(call, ctx("push", false, "en"))).toBe(
      "Group call in progress",
    );
  });

  test("a moved persona names itself and opens the companions", async () => {
    const moved = {
      type: "persona-moved",
      ref: "p1",
      data: { personaName: "Lea" },
    } as unknown as Input[0];
    const fr = await render(moved, ctx("inApp", true, "fr"));
    const en = await render(moved, ctx("inApp", true, "en"));
    expect(fr.title + (fr.body ?? "")).toContain("Lea");
    expect(en.title + (en.body ?? "")).toContain("Lea");
    expect(hrefOf("persona-moved", "p1")).toBe("/compagnons");
  });

  test("a call's notices say its kind and open the calls screen", async () => {
    const call = (type: string, kind: string) =>
      ({
        type,
        ref: "c1",
        data: { fromId: "a", kind },
      }) as unknown as Input[0];
    const incoming = await render(
      call("call-incoming", "VIDEO"),
      ctx("push", true),
    );
    expect(incoming).toMatchObject({
      title: "Appel vidéo de Ada",
      href: "/calls?incoming=c1",
    });
    expect(
      await titleOf(call("call-incoming", "AUDIO"), ctx("push", true, "en")),
    ).toBe("Audio call from Ada");
    expect(
      await titleOf(call("call-incoming", "AUDIO"), ctx("push", false)),
    ).toBe("Appel entrant");
    const missed = await render(
      call("call-missed", "AUDIO"),
      ctx("inApp", true),
    );
    expect(missed).toMatchObject({
      title: "Appel audio manqué de Ada",
      href: "/calls",
    });
    expect(
      await titleOf(call("call-missed", "VIDEO"), ctx("push", true, "en")),
    ).toBe("Missed video call from Ada");
    expect(hrefOf("call-incoming", "a b")).toBe("/calls?incoming=a%20b");
  });
});
