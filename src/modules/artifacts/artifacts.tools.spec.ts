import { describe, expect, test } from "bun:test";
import { executeTool } from "@softistx/ai-core";
import { ObjectId } from "mongodb";
import { artifactNotFound } from "./artifacts.errors";
import type { ArtifactDocument } from "./artifacts.model";
import { type ArtifactActions, artifactTools } from "./artifacts.tools";

const made = {
  _id: new ObjectId(),
  kind: "html",
  title: "Page",
} as unknown as ArtifactDocument;

function toolsWith(refuse = false) {
  const calls: string[] = [];
  const actions: ArtifactActions = {
    create: async (input) => {
      calls.push(`create ${input.title}`);
      return made;
    },
    update: async (id, content) => {
      calls.push(`update ${id} ${content}`);
      if (refuse) throw artifactNotFound();
      return { artifact: made, version: 2 };
    },
  };
  const byName = (name: string) => {
    const tool = artifactTools(actions).find((t) => t.name === name);
    if (tool === undefined) throw new Error(name);
    return tool;
  };
  return {
    calls,
    create: byName("create_artifact"),
    update: byName("update_artifact"),
  };
}

const call = (name: string, input: unknown) => ({
  type: "tool-call" as const,
  id: "c1",
  name,
  input,
});

describe("artifactTools", () => {
  test("neither tool is proposed for confirmation: they write the conversation's own artifacts", () => {
    const { create, update } = toolsWith();
    expect(create.confirm).toBeFalsy();
    expect(update.confirm).toBeFalsy();
  });

  test("create answers the reference, never the content", async () => {
    const { create, calls } = toolsWith();
    const result = await executeTool(
      create,
      call("create_artifact", {
        kind: "html",
        title: "Page",
        content: "<p>hi</p>",
      }),
    );
    expect(result).toMatchObject({
      isError: false,
      output: {
        artifactId: String(made._id),
        version: 1,
        kind: "html",
        title: "Page",
      },
    });
    expect(JSON.stringify(result)).not.toContain("<p>hi</p>");
    expect(calls).toEqual(["create Page"]);
  });

  test("an input past the schema is refused to the model, which can correct it", async () => {
    const { create, update, calls } = toolsWith();
    for (const [tool, input] of [
      [create, { kind: "exe", title: "x", content: "y" }],
      [create, { kind: "html", title: " ", content: "y" }],
      [create, { kind: "html", title: "x", content: "" }],
      [update, { id: "a1", content: "" }],
    ] as const) {
      const result = await executeTool(tool, call(tool.name, input));
      expect(result).toMatchObject({
        isError: true,
        error: { code: "INVALID_TOOL_INPUT" },
      });
    }
    expect(calls).toEqual([]);
  });

  test("update answers the new version, and a refusal is a tool error carrying the code only", async () => {
    const ok = toolsWith();
    expect(
      await executeTool(
        ok.update,
        call("update_artifact", { id: "a1", content: "v2" }),
      ),
    ).toMatchObject({ isError: false, output: { version: 2 } });
    const refused = toolsWith(true);
    const result = await executeTool(
      refused.update,
      call("update_artifact", { id: "a1", content: "v2" }),
    );
    expect(result).toMatchObject({
      isError: true,
      error: {
        code: "TOOL_FAILED",
        details: [{ code: "artifacts.errors.not-found" }],
      },
    });
  });
});
