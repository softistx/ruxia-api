import { describe, expect, test } from "bun:test";
import type { Resolvers } from "@/generated/graphql/resolvers";
import type { Context } from "../../http/context";
import { AUDITED_MUTATIONS } from "./admin.rules";
import { auditedResolvers, targetOf } from "./admin.utils";

describe("targetOf", () => {
  test("reads an argument, a field of the result, or nothing", () => {
    expect(targetOf({ arg: "id" }, { id: "m1" }, {})).toBe("m1");
    expect(targetOf({ result: "_id" }, {}, { _id: 7 })).toBe("7");
    expect(targetOf({ result: "id" }, {}, null)).toBeNull();
    expect(targetOf({ arg: "id" }, {}, {})).toBeNull();
    expect(targetOf({ none: true }, { id: "m1" }, { id: "m1" })).toBeNull();
  });
});

// Every audited mutation, answering `ok` or throwing.
const fakeBase = (fail: boolean) =>
  ({
    Mutation: Object.fromEntries(
      Object.keys(AUDITED_MUTATIONS).map((name) => [
        name,
        () => {
          if (fail) throw new Error("refused");
          return { id: "r1", _id: "r1" };
        },
      ]),
    ),
  }) as unknown as Resolvers;

const recorder = () => {
  const entries: [string, string | null][] = [];
  const ctx = {
    services: {
      audit: {
        record: async (action: string, target: string | null) => {
          entries.push([action, target]);
        },
      },
    },
  } as unknown as Context;
  return { entries, ctx };
};

const run = (resolvers: Resolvers, name: string, args: unknown, ctx: Context) =>
  (
    resolvers.Mutation as unknown as Record<
      string,
      (...a: unknown[]) => Promise<unknown>
    >
  )[name]?.({}, args, ctx, {});

describe("auditedResolvers", () => {
  test("a successful mutation records its name and target after it ran", async () => {
    const { entries, ctx } = recorder();
    const wrapped = auditedResolvers(fakeBase(false));
    await run(wrapped, "setMemberRole", { id: "m1" }, ctx);
    await run(wrapped, "inviteMember", { email: "a@b.c" }, ctx);
    await run(wrapped, "updateAdminSettings", { input: {} }, ctx);
    expect(entries).toEqual([
      ["setMemberRole", "m1"],
      ["inviteMember", "r1"],
      ["updateAdminSettings", null],
    ]);
  });

  test("a refused mutation records nothing", async () => {
    const { entries, ctx } = recorder();
    const wrapped = auditedResolvers(fakeBase(true));
    await expect(
      run(wrapped, "setMemberRole", { id: "m1" }, ctx),
    ).rejects.toThrow("refused");
    expect(entries).toEqual([]);
  });

  test("a listed mutation the resolvers lack is a start-up error", () => {
    expect(() => auditedResolvers({ Mutation: {} } as Resolvers)).toThrow(
      "no mutation",
    );
  });
});
