import { describe, expect, test } from "bun:test";
import { authApp, signedInAccount } from "~/auth";
import { memberOf } from "~/conversations";
import { codeOf } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { fakeConnector, fakeTool } from "~/mcp";
import { appMongo } from "../../config/db";

const URL = "https://mcp.example.com/mcp";
const search = fakeTool("search", { readOnly: true });
const { connector } = fakeConnector({ [URL]: { tools: [search.tool] } });
const kit = authApp(undefined, { mcp: connector });

const CREATE = graphql(`
  mutation CreateMcp($input: CreateMcpServerInput!) {
    createMcpServer(input: $input) {
      id name slug url authHeaderName hasAuthHeader allowList enabled version
    }
  }
`);
const READ = graphql(`
  query McpRead($includeDisabled: Boolean) {
    mcpServers(includeDisabled: $includeDisabled) {
      id slug url authHeaderName hasAuthHeader
    }
  }
`);
const ONE = graphql(`
  query McpOne($id: ID!) { mcpServer(id: $id) { id slug url } }
`);
const ENABLE = graphql(`
  mutation EnableMcp($id: ID!, $enabled: Boolean!) {
    setMcpServerEnabled(id: $id, enabled: $enabled) { id enabled }
  }
`);
const TEST = graphql(`
  mutation TestMcp($id: ID!) {
    testMcpServer(id: $id) {
      ok failure tools { name modelName readOnly allowed } missing
    }
  }
`);
const DELETE = graphql(
  `mutation DeleteMcp($id: ID!) { deleteMcpServer(id: $id) }`,
);

let n = 0;
const slug = () => `e${Date.now().toString(36)}${n++}`.slice(0, 12);

describe("mcp servers over /graphql", () => {
  test("an admin registers, tests, enables and deletes; a member reads little", async () => {
    await appMongo.db.mcpServers.raw.deleteMany({});
    const admin = await signedInAccount(kit, { role: "admin" });
    const adminClient = kit.client(admin.token);
    const created = await adminClient.query(CREATE, {
      variables: {
        input: {
          name: "Docs",
          slug: slug(),
          url: URL,
          authHeader: { value: "Bearer secret" },
          allowList: ["search"],
        },
      },
    });
    const server = created.data?.createMcpServer;
    expect(server).toMatchObject({
      url: URL,
      authHeaderName: "Authorization",
      hasAuthHeader: true,
      enabled: false,
    });
    expect(JSON.stringify(created)).not.toContain("secret");
    const id = server?.id ?? "";

    const tested = await adminClient.query(TEST, { variables: { id } });
    expect(tested.data?.testMcpServer).toMatchObject({
      ok: true,
      missing: [],
      tools: [{ name: "search", readOnly: true, allowed: true }],
    });

    const ada = await memberOf(kit);
    const member = kit.client(ada.token);
    expect(
      (await member.query(READ, { variables: {} })).data?.mcpServers,
    ).toEqual([]);
    expect(codeOf(await member.query(ONE, { variables: { id } }))).toBe(
      "mcp-servers.errors.not-found",
    );

    await adminClient.query(ENABLE, { variables: { id, enabled: true } });
    const seen = (await member.query(READ, { variables: {} })).data?.mcpServers;
    expect(seen).toEqual([
      expect.objectContaining({ url: null, authHeaderName: null }),
    ]);

    expect(
      (await adminClient.query(DELETE, { variables: { id } })).data
        ?.deleteMcpServer,
    ).toBe(id);
  });

  test("a member may not write, test or list the disabled", async () => {
    const ada = await memberOf(kit);
    const member = kit.client(ada.token);
    expect(
      codeOf(
        await member.query(CREATE, {
          variables: { input: { name: "x", slug: slug(), url: URL } },
        }),
      ),
    ).toBe("auth.errors.forbidden");
    expect(
      codeOf(
        await member.query(READ, { variables: { includeDisabled: true } }),
      ),
    ).toBe("auth.errors.forbidden");
    expect(codeOf(await member.query(TEST, { variables: { id: "x" } }))).toBe(
      "auth.errors.forbidden",
    );
  });

  test("a private url is refused with its own code", async () => {
    const admin = await signedInAccount(kit, { role: "admin" });
    const result = await kit.client(admin.token).query(CREATE, {
      variables: {
        input: { name: "x", slug: slug(), url: "https://127.0.0.1/mcp" },
      },
    });
    expect(codeOf(result)).toBe("validation.errors.invalid-input");
  });
});
