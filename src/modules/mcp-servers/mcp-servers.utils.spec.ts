import { describe, expect, test } from "bun:test";
import { fakeTool } from "~/mcp";
import { codeOf, noKit, toolView, withSummary } from "./mcp-servers.utils";

describe("toolView", () => {
  test("shows the model's name, read-only state and allow-list state", () => {
    const { tool } = fakeTool("search", { readOnly: true });
    expect(toolView(tool, "docs", ["search"])).toMatchObject({
      name: "search",
      modelName: "mcp_docs_search",
      readOnly: true,
      allowed: true,
    });
    expect(toolView(fakeTool("write").tool, "docs", []).readOnly).toBe(false);
  });

  test("no model name past 64 characters; the description is cut", () => {
    const long = fakeTool("n".repeat(60), { description: "d".repeat(500) });
    const view = toolView(long.tool, "docs", []);
    expect(view.modelName).toBeNull();
    expect(view.description).toHaveLength(300);
  });
});

describe("withSummary", () => {
  test("names the server and the server's own tool name", () => {
    const { tool } = fakeTool("mcp_docs_write");
    const summed = withSummary(tool, "Docs", "docs");
    expect(summed.summarize?.({})).toBe("Docs: write");
  });
});

describe("codeOf", () => {
  test("a named error gives its name, anything else ERROR", () => {
    const named = new Error("secret text");
    named.name = "McpClientError";
    expect(codeOf(named)).toBe("McpClientError");
    expect(codeOf(new Error("x"))).toBe("ERROR");
    expect(codeOf("text")).toBe("ERROR");
  });
});

describe("noKit", () => {
  test("has no tool and closes quietly", async () => {
    const kit = noKit();
    expect(kit.tools).toEqual([]);
    await kit.close();
  });
});
