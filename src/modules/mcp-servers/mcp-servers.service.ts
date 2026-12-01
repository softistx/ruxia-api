import type { AnyTool } from "@softistx/ai-core";
import type { PurposeSealer } from "@softistx/janus";
import {
  isObjectIdString,
  NotFoundError,
  OptimisticLockError,
} from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type {
  CreateMcpServerInput,
  McpServerTest,
  UpdateMcpServerInput,
} from "../../generated/graphql/resolvers";
import { invalidInput } from "../../shared/errors";
import type { ConversationDocument } from "../conversations/models";
import type { PersonaDocument } from "../personas/models";
import type { HostPolicy } from "./mcp-servers.address";
import type {
  McpConnection,
  McpConnector,
  McpTarget,
} from "./mcp-servers.connector";
import {
  serverNotFound,
  slugTaken,
  tooManyServers,
  versionConflict,
} from "./mcp-servers.errors";
import { CONNECT_MS, MAX_SERVERS, TEST_MS } from "./mcp-servers.limits";
import type { McpServerDocument } from "./mcp-servers.model";
import {
  createIssues,
  DEFAULT_HEADER_NAME,
  toolPrefix,
  uniqueNames,
  updateIssues,
} from "./mcp-servers.rules";
import { codeOf, toolView, withSummary } from "./mcp-servers.utils";

// What a run takes of the MCP servers: its tools and how to close them.
export interface McpKit {
  tools: AnyTool[];
  close(): Promise<void>;
}

const noKit = (): McpKit => ({ tools: [], close: () => Promise.resolve() });

// The team's MCP servers, for one request. The resolver ran the guard: the
// writes and the test are the administrator's, the reads a member's (enabled
// servers only). `kit` is the runs' (a member's own conversation).
export class McpServersService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as" | "db">,
    private readonly connector: McpConnector,
    private readonly sealer: PurposeSealer,
    private readonly policy: HostPolicy,
    private readonly viewer: Viewer | null,
    private readonly warn: (message: string) => void,
  ) {}

  private get actor() {
    if (!this.viewer)
      throw new Error("mcp-servers: an operation needs a viewer");
    return this.viewer.id;
  }

  private get servers() {
    return this.mongo.as(this.actor).db.mcpServers;
  }

  // The live servers by name; a member sees the enabled ones.
  list(includeDisabled: boolean): Promise<McpServerDocument[]> {
    return this.servers.findMany({
      filter: includeDisabled ? {} : { enabled: true },
      sort: { name: 1, _id: 1 },
      limit: MAX_SERVERS,
      collation: { locale: "en", strength: 2 },
    });
  }

  // One live server; a member does not see a disabled one.
  async find(id: string, admin: boolean): Promise<McpServerDocument> {
    const found = isObjectIdString(id)
      ? await this.servers.findFirst({ _id: id })
      : undefined;
    if (found === undefined || (!admin && !found.enabled)) {
      throw serverNotFound();
    }
    return found;
  }

  // Which of `ids` are live and enabled servers (malformed ids are ignored).
  async usable(ids: readonly string[]): Promise<ReadonlySet<string>> {
    return new Set((await this.usableDocs(ids)).map((s) => String(s._id)));
  }

  private async usableDocs(ids: readonly string[]) {
    const valid = ids.filter((id) => isObjectIdString(id));
    if (valid.length === 0) return [];
    const found = await this.servers.findMany({
      filter: { _id: { $in: valid }, enabled: true },
      limit: valid.length,
    });
    const byId = new Map(found.map((s) => [String(s._id), s]));
    return valid.flatMap((id) => byId.get(id) ?? []);
  }

  async create(input: CreateMcpServerInput): Promise<McpServerDocument> {
    const issues = createIssues(input, this.policy);
    if (issues.length > 0) throw invalidInput(issues);
    if ((await this.servers.count({})) >= MAX_SERVERS) throw tooManyServers();
    if (await this.servers.raw.findOne({ slug: input.slug })) throw slugTaken();
    const id = new ObjectId();
    try {
      return await this.servers.create({
        _id: id,
        name: input.name.trim(),
        slug: input.slug,
        url: input.url.trim(),
        authHeader:
          input.authHeader === null || input.authHeader === undefined
            ? null
            : {
                name: input.authHeader.name ?? DEFAULT_HEADER_NAME,
                sealed: this.sealer.seal(String(id), input.authHeader.value),
              },
        allowList: uniqueNames(input.allowList ?? []),
        enabled: input.enabled ?? false,
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw slugTaken();
      throw error;
    }
  }

  // Changes what the input names. A `version` names the one the client read.
  async update(id: string, input: UpdateMcpServerInput) {
    const issues = updateIssues(input, this.policy);
    if (issues.length > 0) throw invalidInput(issues);
    const server = await this.find(id, true);
    try {
      return await this.servers.update(server._id, {
        ...(typeof input.name === "string" && { name: input.name.trim() }),
        ...(typeof input.url === "string" && { url: input.url.trim() }),
        ...(input.allowList && { allowList: uniqueNames(input.allowList) }),
        ...(input.authHeader && {
          authHeader: {
            name: input.authHeader.name ?? DEFAULT_HEADER_NAME,
            sealed: this.sealer.seal(
              String(server._id),
              input.authHeader.value,
            ),
          },
        }),
        ...(input.clearAuthHeader === true && { authHeader: null }),
        ...(typeof input.version === "number" && { version: input.version }),
      });
    } catch (error) {
      if (error instanceof OptimisticLockError) throw versionConflict();
      if (error instanceof NotFoundError) throw serverNotFound();
      throw error;
    }
  }

  async setEnabled(id: string, enabled: boolean) {
    const server = await this.find(id, true);
    return this.servers.update(server._id, { enabled });
  }

  // Soft delete: the slug stays taken. Answers the id.
  async delete(id: string) {
    const server = await this.find(id, true);
    await this.servers.delete(server._id);
    return String(server._id);
  }

  // The header to send, or null when it cannot be opened; `{}` with none.
  private headersOf(server: McpServerDocument) {
    if (server.authHeader === null) return {};
    const value = this.sealer.unseal(
      String(server._id),
      server.authHeader.sealed,
    );
    return value === null ? null : { [server.authHeader.name]: value };
  }

  private async connect(
    server: McpServerDocument,
    target: Pick<McpTarget, "include" | "prefix">,
    ms: number,
  ): Promise<McpConnection | { ok: false; failure: "AUTH_HEADER_UNREADABLE" }> {
    const headers = this.headersOf(server);
    if (headers === null)
      return { ok: false, failure: "AUTH_HEADER_UNREADABLE" };
    return this.connector.connect(
      { url: server.url, headers, ...target },
      AbortSignal.timeout(ms),
    );
  }

  // The admin's test: every tool the server lists (no allow-list, no prefix),
  // enabled or not. A connection error is the answer, never thrown.
  async test(id: string): Promise<McpServerTest> {
    const server = await this.find(id, true);
    const started = performance.now();
    await this.resealed(server);
    const done = await this.connect(server, { prefix: "" }, TEST_MS);
    const durationMs = Math.round(performance.now() - started);
    if (!done.ok) {
      return {
        ok: false,
        failure: done.failure,
        failedTool: "tool" in done ? (done.tool ?? null) : null,
        tools: [],
        missing: [],
        durationMs,
      };
    }
    try {
      const listed = new Set(done.tools.map((tool) => tool.name));
      return {
        ok: true,
        failure: null,
        failedTool: null,
        tools: done.tools.map((tool) =>
          toolView(tool, server.slug, server.allowList),
        ),
        missing: server.allowList.filter((name) => !listed.has(name)),
        durationMs,
      };
    } finally {
      await done.close();
    }
  }

  // Seals the header again under the first key after a rotation.
  private async resealed(server: McpServerDocument) {
    const header = server.authHeader;
    if (header === null || !this.sealer.needsReseal(header.sealed)) return;
    const value = this.sealer.unseal(String(server._id), header.sealed);
    if (value === null) return;
    await this.servers.raw.updateOne(
      { _id: server._id },
      {
        $set: {
          "authHeader.sealed": this.sealer.seal(String(server._id), value),
        },
      },
    );
  }

  // The MCP tools of one run: the allow-listed tools of the usable servers the
  // persona enables, only in its owner's own conversation and for a model that
  // calls tools. A server that fails is left out for the run (a warning with
  // its id and code alone); this never throws.
  async kit(input: {
    persona: Pick<PersonaDocument, "ownerId" | "tools">;
    conversation: Pick<ConversationDocument, "ownerId">;
    model: { capabilities: readonly string[] };
  }): Promise<McpKit> {
    if (!input.model.capabilities.includes("tools")) return noKit();
    return this.kitFor(input.persona, input.conversation);
  }

  // The same without the model's check: what a confirmed action is run with.
  async kitFor(
    persona: Pick<PersonaDocument, "ownerId" | "tools">,
    conversation: Pick<ConversationDocument, "ownerId">,
  ): Promise<McpKit> {
    if (String(persona.ownerId) !== String(conversation.ownerId))
      return noKit();
    try {
      const servers = (
        await this.usableDocs(persona.tools.mcpServerIds)
      ).filter((server) => server.allowList.length > 0);
      const opened = await Promise.all(
        servers.map((server) => this.openForRun(server)),
      );
      const kits = opened.flatMap((kit) => kit ?? []);
      return {
        tools: kits.flatMap((kit) => kit.tools),
        close: async () => {
          await Promise.allSettled(kits.map((kit) => kit.close()));
        },
      };
    } catch (error) {
      this.warn(`mcp: no tools for a run (${codeOf(error)})`);
      return noKit();
    }
  }

  private async openForRun(server: McpServerDocument): Promise<McpKit | null> {
    const id = String(server._id);
    try {
      const done = await this.connect(
        server,
        { include: server.allowList, prefix: toolPrefix(server.slug) },
        CONNECT_MS,
      );
      if (!done.ok) {
        this.warn(`mcp: server ${id} left out of a run (${done.failure})`);
        return null;
      }
      return {
        tools: done.tools.map((tool) =>
          withSummary(tool, server.name, server.slug),
        ),
        close: done.close,
      };
    } catch (error) {
      this.warn(`mcp: server ${id} left out of a run (${codeOf(error)})`);
      return null;
    }
  }
}
