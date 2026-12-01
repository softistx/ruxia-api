import { describe, expect, test } from "bun:test";
import { mcpActionTools } from "./mcp-servers.tools";

describe("mcpActionTools", () => {
  test("asks the kit of the persona the conversation started with", async () => {
    const persona = { ownerId: "u1", tools: { mcpServerIds: ["a"] } };
    const seen: unknown[] = [];
    const source = mcpActionTools(
      {
        kitFor: async (p, c) => {
          seen.push(p, c);
          return { tools: [], close: async () => {} };
        },
      },
      {
        findIncludingDeleted: async (id: string) =>
          id === "p1" ? persona : (null as never),
      } as never,
    );
    const conversation = { personaId: "p1", ownerId: "u1" } as never;
    await source.toolsFor(conversation);
    expect(seen).toEqual([persona, conversation]);
  });
});
