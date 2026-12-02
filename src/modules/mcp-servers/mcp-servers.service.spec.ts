import { beforeAll, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { memberOf } from "~/conversations";
import { fakeConnector, fakeTool, mcpServiceOf } from "~/mcp";
import { appMongo } from "../../config/db";

const kit = authApp();
const refused = (code: string) => ({ extensions: { code } });
const URL = "https://mcp.example.com/mcp";

beforeAll(async () => {
  await appMongo.db.mcpServers.raw.deleteMany({});
});

const search = fakeTool("search", { readOnly: true });
const write = fakeTool("write");

async function setup(
  servers: Parameters<typeof fakeConnector>[0] = {
    [URL]: { tools: [search.tool, write.tool] },
  },
) {
  const ada = await memberOf(kit);
  const fake = fakeConnector(servers);
  const warnings: string[] = [];
  const service = mcpServiceOf(ada.viewer, fake.connector, {
    warn: (m) => warnings.push(m),
  });
  return { ada, fake, service, warnings };
}

let n = 0;
const slug = () => `s${Date.now().toString(36)}${n++}`.slice(0, 12);

describe("McpServersService", () => {
  test("creates a disabled server, seals the header, lists it", async () => {
    const { service } = await setup();
    const created = await service.create({
      name: " Docs ",
      slug: slug(),
      url: URL,
      authHeader: { value: "Bearer secret" },
      allowList: ["search", "search", "write"],
    });
    expect(created).toMatchObject({
      name: "Docs",
      enabled: false,
      allowList: ["search", "write"],
    });
    expect(created.authHeader?.name).toBe("Authorization");
    expect(created.authHeader?.sealed).not.toContain("secret");
    expect((await service.list(true)).map((s) => s.name)).toContain("Docs");
    expect((await service.list(false)).map((s) => s.name)).not.toContain(
      "Docs",
    );
  });

  test("a taken slug is refused, even for a deleted server", async () => {
    const { service } = await setup();
    const taken = slug();
    const first = await service.create({ name: "A", slug: taken, url: URL });
    await expect(
      service.create({ name: "B", slug: taken, url: URL }),
    ).rejects.toMatchObject(refused("mcp-servers.errors.slug-taken"));
    await service.delete(String(first._id));
    await expect(
      service.create({ name: "C", slug: taken, url: URL }),
    ).rejects.toMatchObject(refused("mcp-servers.errors.slug-taken"));
  });

  test("a private url is refused on the field", async () => {
    const { service } = await setup();
    await expect(
      service.create({ name: "A", slug: slug(), url: "https://127.0.0.1" }),
    ).rejects.toMatchObject(refused("validation.errors.invalid-input"));
  });

  test("update locks on the version and can clear the header", async () => {
    const { service } = await setup();
    const server = await service.create({
      name: "A",
      slug: slug(),
      url: URL,
      authHeader: { value: "x" },
    });
    const id = String(server._id);
    const changed = await service.update(id, {
      name: "Renamed",
      clearAuthHeader: true,
      version: server.version,
    });
    expect(changed).toMatchObject({ name: "Renamed", authHeader: null });
    await expect(
      service.update(id, { name: "Stale", version: server.version }),
    ).rejects.toMatchObject(refused("mcp-servers.errors.version-conflict"));
  });

  test("a member sees only enabled servers; an unknown id is not found", async () => {
    const { service } = await setup();
    const server = await service.create({ name: "A", slug: slug(), url: URL });
    const id = String(server._id);
    await expect(service.find(id, false)).rejects.toMatchObject(
      refused("mcp-servers.errors.not-found"),
    );
    await service.setEnabled(id, true);
    expect((await service.find(id, false)).enabled).toBe(true);
    await expect(service.find("nope", true)).rejects.toMatchObject(
      refused("mcp-servers.errors.not-found"),
    );
  });

  test("usable answers the enabled live servers only", async () => {
    const { service } = await setup();
    const on = await service.create({ name: "On", slug: slug(), url: URL });
    const off = await service.create({ name: "Off", slug: slug(), url: URL });
    await service.setEnabled(String(on._id), true);
    const ids = await service.usable([String(on._id), String(off._id), "bad"]);
    expect([...ids]).toEqual([String(on._id)]);
  });

  test("test lists every tool, flags the missing allow-listed name", async () => {
    const { service, fake } = await setup();
    const server = await service.create({
      name: "A",
      slug: slug(),
      url: URL,
      allowList: ["search", "gone"],
    });
    const result = await service.test(String(server._id));
    expect(result).toMatchObject({ ok: true, missing: ["gone"] });
    expect(result.tools.map((t) => [t.name, t.readOnly, t.allowed])).toEqual([
      ["search", true, true],
      ["write", false, false],
    ]);
    expect(fake.openCount()).toBe(0);
  });

  test("test answers a failure instead of throwing", async () => {
    const { service } = await setup({
      [URL]: { failure: "DUPLICATE_TOOL", tool: "x" },
    } as never);
    const server = await service.create({ name: "A", slug: slug(), url: URL });
    expect(await service.test(String(server._id))).toMatchObject({
      ok: false,
      failure: "DUPLICATE_TOOL",
      failedTool: "x",
    });
  });

  test("kit connects with the allow-list and prefix, then closes", async () => {
    const { ada, service, fake } = await setup();
    const server = await service.create({
      name: "A",
      slug: slug(),
      url: URL,
      allowList: ["search"],
    });
    await service.setEnabled(String(server._id), true);
    const persona = {
      ownerId: ada.id,
      tools: { mcpServerIds: [String(server._id)] },
    } as never;
    const opened = await service.kit({
      persona,
      conversation: { ownerId: ada.id } as never,
      model: { capabilities: ["tools"] },
    });
    expect(opened.tools.map((t) => t.name)).toEqual([
      `mcp_${server.slug}_search`,
    ]);
    expect(fake.openCount()).toBe(1);
    await opened.close();
    expect(fake.openCount()).toBe(0);
  });

  test("kit is empty for another owner, a model without tools, no allow-list", async () => {
    const { ada, service, fake } = await setup();
    const server = await service.create({
      name: "A",
      slug: slug(),
      url: URL,
      allowList: ["search"],
    });
    const bare = await service.create({ name: "B", slug: slug(), url: URL });
    await service.setEnabled(String(server._id), true);
    await service.setEnabled(String(bare._id), true);
    const persona = (ids: string[]) =>
      ({ ownerId: ada.id, tools: { mcpServerIds: ids } }) as never;
    const mine = { ownerId: ada.id } as never;
    const ids = [String(server._id), String(bare._id)];
    expect(
      (
        await service.kit({
          persona: persona(ids),
          conversation: { ownerId: "someone-else" } as never,
          model: { capabilities: ["tools"] },
        })
      ).tools,
    ).toEqual([]);
    expect(
      (
        await service.kit({
          persona: persona(ids),
          conversation: mine,
          model: { capabilities: [] },
        })
      ).tools,
    ).toEqual([]);
    const only = await service.kit({
      persona: persona(ids),
      conversation: mine,
      model: { capabilities: ["tools"] },
    });
    expect(only.tools).toHaveLength(1);
    expect(fake.connects).toHaveLength(1);
    await only.close();
  });

  test("a failing server is dropped with a warning that holds no secret", async () => {
    const { ada, service, warnings } = await setup({});
    const server = await service.create({
      name: "A",
      slug: slug(),
      url: URL,
      allowList: ["search"],
      authHeader: { value: "Bearer topsecret" },
    });
    await service.setEnabled(String(server._id), true);
    const opened = await service.kit({
      persona: {
        ownerId: ada.id,
        tools: { mcpServerIds: [String(server._id)] },
      } as never,
      conversation: { ownerId: ada.id } as never,
      model: { capabilities: ["tools"] },
    });
    expect(opened.tools).toEqual([]);
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.join(" ")).not.toContain("topsecret");
    expect(warnings.join(" ")).not.toContain(URL);
  });
});
