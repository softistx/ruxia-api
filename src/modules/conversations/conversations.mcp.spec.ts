import { describe, expect, test } from "bun:test";
import { fakeModel } from "@softistx/ai-testing";
import { adaptersByModel } from "~/ai";
import { authApp } from "~/auth";
import { memberOf, sonnet } from "~/conversations";
import { fakeConnector, fakeTool } from "~/mcp";
import { makePersona } from "~/personas";

const usage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
const URL = "https://mcp.example.com/mcp";
const kit = authApp();
let n = 0;

// A member whose persona enables one enabled server (`search` read-only,
// `write` not), and whose model calls `called` first.
async function withServer(tool: "search" | "write") {
  const slug = `c${Date.now().toString(36)}${n++}`.slice(0, 12);
  const called = `mcp_${slug}_${tool}`;
  const search = fakeTool("search", { readOnly: true });
  const write = fakeTool("write");
  const fake = fakeConnector({ [URL]: { tools: [search.tool, write.tool] } });
  const model = fakeModel([
    { toolCalls: [{ name: called, input: { q: "x" } }], usage },
    { text: "Done", usage },
  ]);
  const ada = await memberOf(kit, {
    mcp: fake.connector,
    adapters: adaptersByModel({
      [sonnet]: model,
      "claude-haiku-5-5": fakeModel([{ object: { title: "T" }, usage }]),
    }),
  });
  const server = await ada.mcpServers.create({
    name: "Docs",
    slug,
    url: URL,
    allowList: ["search", "write"],
    enabled: true,
  });
  await ada.mcpServers.setEnabled(String(server._id), true);
  const persona = await makePersona(ada.personas, {
    name: "Sage",
    defaultModelId: sonnet,
    tools: { mcpServerIds: [String(server._id)] },
  });
  const conversation = await ada.conversations.start({
    personaId: String(persona._id),
  });
  const sent = await ada.runs.send({
    conversationId: String(conversation._id),
    text: "Hi",
  });
  await ada.runtime.settled(sent.runId);
  await kit.auth.background.settled();
  return { ada, fake, search, write, slug, conversation };
}

describe("MCP tools in a run", () => {
  test("a read-only tool runs inside the run and its connection is closed", async () => {
    const { fake, search, write } = await withServer("search");
    expect(search.calls).toEqual([{ q: "x" }]);
    expect(write.calls).toEqual([]);
    expect(fake.connects).toHaveLength(1);
    expect(fake.connects[0]?.include).toEqual(["search", "write"]);
    expect(fake.openCount()).toBe(0);
  });

  test("a write tool is proposed, runs only on confirm, and its connection is closed", async () => {
    const { ada, fake, write, conversation } = await withServer("write");
    expect(write.calls).toEqual([]);
    expect(fake.openCount()).toBe(0);
    const [action] = await ada.actions.pending(String(conversation._id));
    expect(action?.summary).toBe("Docs: write");
    await ada.actions.confirm(String(action?._id));
    expect(write.calls).toEqual([{ q: "x" }]);
    expect(fake.openCount()).toBe(0);
  });

  test("a server that cannot connect leaves the run without its tools", async () => {
    const fake = fakeConnector({});
    const model = fakeModel([{ text: "No tools", usage }]);
    const warnings: string[] = [];
    const ada = await memberOf(kit, {
      mcp: fake.connector,
      warn: (m) => warnings.push(m),
      adapters: adaptersByModel({
        [sonnet]: model,
        "claude-haiku-5-5": fakeModel([{ object: { title: "T" }, usage }]),
      }),
    });
    const server = await ada.mcpServers.create({
      name: "Down",
      slug: `d${Date.now().toString(36)}${n++}`.slice(0, 12),
      url: URL,
      allowList: ["search"],
    });
    await ada.mcpServers.setEnabled(String(server._id), true);
    const persona = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: sonnet,
      tools: { mcpServerIds: [String(server._id)] },
    });
    const conversation = await ada.conversations.start({
      personaId: String(persona._id),
    });
    const sent = await ada.runs.send({
      conversationId: String(conversation._id),
      text: "Hi",
    });
    await ada.runtime.settled(sent.runId);
    expect(fake.connects).toHaveLength(1);
    expect(warnings.join(" ")).not.toContain(URL);
  });

  test("a run that fails after a tool call still closes its connection", async () => {
    const slug = `f${Date.now().toString(36)}${n++}`.slice(0, 12);
    const search = fakeTool("search", { readOnly: true });
    const fake = fakeConnector({ [URL]: { tools: [search.tool] } });
    // The script ends after the tool call: the next model step fails.
    const model = fakeModel([
      { toolCalls: [{ name: `mcp_${slug}_search`, input: { q: "x" } }], usage },
    ]);
    const ada = await memberOf(kit, {
      mcp: fake.connector,
      adapters: adaptersByModel({
        [sonnet]: model,
        "claude-haiku-5-5": fakeModel([{ object: { title: "T" }, usage }]),
      }),
    });
    const server = await ada.mcpServers.create({
      name: "Docs",
      slug,
      url: URL,
      allowList: ["search"],
      enabled: true,
    });
    const persona = await makePersona(ada.personas, {
      name: "Sage",
      defaultModelId: sonnet,
      tools: { mcpServerIds: [String(server._id)] },
    });
    const conversation = await ada.conversations.start({
      personaId: String(persona._id),
    });
    const sent = await ada.runs.send({
      conversationId: String(conversation._id),
      text: "Hi",
    });
    await ada.runtime.settled(sent.runId);
    expect(fake.connects).toHaveLength(1);
    expect(fake.openCount()).toBe(0);
  });
});
