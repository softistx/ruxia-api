import type { Message } from "@softistx/ai-core";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { isUnfiltered } from "../../models";
import {
  type PersonaDocument,
  promptOf,
  withoutThoughts,
} from "../../personas";
import { liveFilter } from "../ephemeral.rules";
import type { GroupPersonaPorts, GroupPorts } from "../groups.integrity";
import {
  GROUP_MEMORY_MAX,
  GROUP_PERSONAS_MAX,
  PERSONA_HISTORY,
  PERSONA_RUN_MS,
  personaAnswers,
  personaHandle,
} from "../groups.rules";
import type { GroupMemoryView, GroupPersonaView } from "../groups.utils";
import { roleIn } from "../groups.utils";
import type { DirectMessageDocument, GroupDocument } from "../models";
import { notAdmin, notFound, personaNotAllowed } from "../social.errors";
import type { GroupMessagesService } from "./group-messages.service";
import type { GroupsService } from "./groups.service";

const oids = (ids: readonly string[]) =>
  ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));

// The answers being written, one per persona and group at a time (in this
// process).
const running = new Set<string>();

const CHUNK = 24;
const FLUSH_MS = 250;

// The personas a member invited into their groups, for one request. An admin
// invites one of their own personas; it answers when named (or replied to),
// or on every message with « answers all » on in a group of at most six
// humans. Its answers are marked AI, paid by the member who invited it, and
// written by a filtered model outside an 18+ group. What it remembers of a
// group is the group's own (`groupMemories`), never the persona's private
// memory with its owner.
export class GroupPersonasService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly groups: GroupsService,
    private readonly messages: GroupMessagesService,
    private readonly ports: GroupPorts,
    private readonly personaPorts: GroupPersonaPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  // The invited personas of a group as the viewer sees them.
  async list(groupId: string): Promise<GroupPersonaView[]> {
    const group = await this.groups.require(groupId);
    return this.viewsOf(group);
  }

  private async viewsOf(group: GroupDocument): Promise<GroupPersonaView[]> {
    if (group.personas.length === 0) return [];
    const found = await this.mongo.db.personas.findMany({
      filter: { _id: { $in: oids(group.personas.map((p) => p.personaId)) } },
    });
    const byId = new Map(found.map((p) => [String(p._id), p]));
    const admin = roleIn(group, this.actor) === "ADMIN";
    return group.personas.flatMap((entry) => {
      const persona = byId.get(entry.personaId);
      if (!persona) return [];
      return [
        {
          personaId: String(persona._id),
          name: persona.name,
          avatarKey: persona.avatarKey,
          mature: persona.mature,
          invitedBy: entry.invitedBy,
          respondsToAll: entry.respondsToAll,
          mayManage: admin || entry.invitedBy === this.actor,
        },
      ];
    });
  }

  // Invites one of the viewer's own personas (a group admin's action). A
  // mature persona needs an 18+ group.
  async add(groupId: string, personaId: string, respondsToAll: boolean) {
    const group = await this.groups.requireAdmin(groupId);
    const persona = ObjectId.isValid(personaId)
      ? await this.mongo.db.personas.findById(new ObjectId(personaId))
      : undefined;
    if (
      !persona ||
      persona.ownerId !== this.actor ||
      (persona.mature && !group.adultsOnly) ||
      group.personas.some((p) => p.personaId === personaId)
    ) {
      throw personaNotAllowed();
    }
    if (group.personas.length >= GROUP_PERSONAS_MAX) throw personaNotAllowed();
    await this.groups.patch(group._id, {
      $push: {
        personas: {
          personaId,
          invitedBy: this.actor,
          respondsToAll,
          addedAt: this.ports.now(),
        },
      },
    });
    await this.groups.emit(group, "personas");
    return this.list(groupId);
  }

  // The admin, or the member who invited it, sends the persona away.
  private async managed(groupId: string, personaId: string) {
    const group = await this.groups.require(groupId);
    const entry = group.personas.find((p) => p.personaId === personaId);
    if (!entry) throw notFound();
    if (
      roleIn(group, this.actor) !== "ADMIN" &&
      entry.invitedBy !== this.actor
    ) {
      throw notAdmin();
    }
    return group;
  }

  async remove(groupId: string, personaId: string) {
    const group = await this.managed(groupId, personaId);
    await this.groups.patch(group._id, { $pull: { personas: { personaId } } });
    await this.mongo.db.groupMemories.raw.deleteMany({
      groupId,
      personaId,
    });
    await this.personaPorts.dismissCallAssistant(groupId, personaId);
    await this.groups.emit(group, "personas");
    return this.list(groupId);
  }

  async setRespondsToAll(
    groupId: string,
    personaId: string,
    respondsToAll: boolean,
  ) {
    const group = await this.managed(groupId, personaId);
    await this.groups.patch(
      group._id,
      { $set: { "personas.$.respondsToAll": respondsToAll } },
      { "personas.personaId": personaId },
    );
    await this.groups.emit(group, "personas");
    return this.list(groupId);
  }

  async memory(groupId: string, personaId: string): Promise<GroupMemoryView[]> {
    const group = await this.groups.require(groupId);
    if (!group.personas.some((p) => p.personaId === personaId)) {
      throw notFound();
    }
    return this.memoryOf(groupId, personaId);
  }

  private async memoryOf(groupId: string, personaId: string) {
    const found = await this.mongo.db.groupMemories.findMany({
      filter: { groupId, personaId },
      sort: { _id: 1 },
      limit: GROUP_MEMORY_MAX,
    });
    return found.map((m) => ({
      id: String(m._id),
      personaId: m.personaId,
      text: m.text,
    }));
  }

  // A fact the persona keeps of this group: a group admin's action.
  async addMemory(groupId: string, personaId: string, text: string) {
    const group = await this.groups.requireAdmin(groupId);
    if (!group.personas.some((p) => p.personaId === personaId)) {
      throw notFound();
    }
    if (
      (await this.mongo.db.groupMemories.count({ groupId, personaId })) >=
      GROUP_MEMORY_MAX
    ) {
      throw personaNotAllowed();
    }
    await this.mongo.as(this.actor).db.groupMemories.create({
      groupId,
      personaId,
      text,
      addedBy: this.actor,
    });
    await this.groups.emit(group, "memory");
    return this.memoryOf(groupId, personaId);
  }

  async removeMemory(groupId: string, personaId: string, id: string) {
    const group = await this.groups.requireAdmin(groupId);
    if (ObjectId.isValid(id)) {
      await this.mongo.db.groupMemories.raw.deleteOne({
        _id: new ObjectId(id),
        groupId,
        personaId,
      });
    }
    await this.groups.emit(group, "memory");
    return this.memoryOf(groupId, personaId);
  }

  // After a member's message: the personas that answer it write in the
  // background, one at a time per persona and group.
  react(group: GroupDocument, message: DirectMessageDocument) {
    // A view-once message never reaches a persona.
    if (
      group.personas.length === 0 ||
      message.deletedAt !== null ||
      message.viewOnce
    ) {
      return;
    }
    const humans = group.members.length;
    for (const entry of group.personas) {
      const answers = personaAnswers({
        mentioned: message.mentions.includes(entry.personaId),
        respondsToAll: entry.respondsToAll,
        humans,
        fromPersona: message.personaId !== null,
      });
      if (!answers) continue;
      const key = `${group._id}:${entry.personaId}`;
      if (running.has(key)) continue;
      running.add(key);
      this.ports.background.run("group persona answer", async () => {
        try {
          await this.answer(group, entry.personaId, entry.invitedBy, message);
        } finally {
          running.delete(key);
        }
      });
    }
  }

  private async answer(
    group: GroupDocument,
    personaId: string,
    invitedBy: string,
    trigger: DirectMessageDocument,
  ) {
    const persona = ObjectId.isValid(personaId)
      ? await this.mongo.db.personas.findById(new ObjectId(personaId))
      : undefined;
    if (!persona) return;
    const model = await this.modelFor(group, persona.defaultModelId);
    if (!model) return;
    if (!(await this.personaPorts.withinBudget(invitedBy, model.provider))) {
      return;
    }
    const names = new Map(
      (await this.ports.names(group.members.map((m) => m.memberId))).map(
        (n) => [n.id, n.name],
      ),
    );
    const system = await this.systemOf(group, persona, model, [
      ...names.values(),
    ]);
    const history = await this.historyOf(group, trigger, personaId, names);
    if (history.length === 0) return;
    const humans = group.members.map((m) => m.memberId);
    const runId = new ObjectId().toHexString();
    const publish = async (
      event: Parameters<GroupPorts["events"]["publish"]>[1],
    ) => {
      for (const memberId of humans) {
        await this.ports.events.publish(memberId, event).catch(() => undefined);
      }
    };
    await publish({
      type: "typing",
      conversationId: group._id,
      memberId: personaId,
      on: true,
    });
    let text = "";
    let sent = 0;
    let flushedAt = Date.now();
    let usage: Parameters<GroupPersonaPorts["spend"]>[2] | undefined;
    const flush = async () => {
      if (text.length === sent) return;
      const chunk = text.slice(sent);
      sent = text.length;
      flushedAt = Date.now();
      await publish({
        type: "delta",
        conversationId: group._id,
        messageId: runId,
        memberId: personaId,
        text: chunk,
      });
    };
    try {
      const adapter = this.personaPorts.adapters.adapterFor(model);
      const signal = AbortSignal.timeout(PERSONA_RUN_MS);
      for await (const event of adapter.stream(
        {
          system: [{ text: system }],
          messages: history,
          maxTokens: 700,
        },
        signal,
      )) {
        if (event.type === "text-delta") {
          text += event.text;
          if (
            text.length - sent >= CHUNK ||
            Date.now() - flushedAt > FLUSH_MS
          ) {
            await flush();
          }
        } else if (event.type === "usage") {
          usage = event.usage;
        }
      }
    } catch (error) {
      this.personaPorts.warn(
        `group persona answer failed: ${error instanceof Error ? error.name : "error"}`,
      );
    } finally {
      await publish({
        type: "typing",
        conversationId: group._id,
        memberId: personaId,
        on: false,
      });
    }
    if (usage) await this.personaPorts.spend(invitedBy, model, usage);
    const answer = withoutThoughts(text).trim();
    if (answer === "") return;
    const _id = new ObjectId();
    const fresh = await this.groups.load(group._id);
    if (!fresh) return;
    await this.messages.store(
      fresh,
      {
        _id,
        kind: "TEXT",
        body: this.ports.seal(String(_id), answer.slice(0, 4000)),
        replyToId: trigger.threadRootId === null ? null : null,
        threadRootId: trigger.threadRootId,
        personaId,
        mentions: [],
      },
      invitedBy,
    );
  }

  // The persona's model: its own, or a filtered one outside an 18+ group.
  private async modelFor(group: GroupDocument, modelId: string) {
    try {
      const model = await this.personaPorts.models.requireAvailable(modelId);
      if (group.adultsOnly || !isUnfiltered(model)) return model;
      return await this.personaPorts.models.firstFiltered();
    } catch {
      this.personaPorts.warn(
        "group persona answer: its model is not available",
      );
      return null;
    }
  }

  private async systemOf(
    group: GroupDocument,
    persona: PersonaDocument,
    model: Parameters<GroupPersonaPorts["spend"]>[1],
    memberNames: readonly string[],
  ) {
    const facts = await this.mongo.db.groupMemories.findMany({
      filter: { groupId: group._id, personaId: String(persona._id) },
      sort: { _id: 1 },
      limit: GROUP_MEMORY_MAX,
    });
    const others = await this.mongo.db.personas.findMany({
      filter: {
        _id: {
          $in: oids(
            group.personas
              .map((p) => p.personaId)
              .filter((id) => id !== String(persona._id)),
          ),
        },
      },
    });
    return [
      promptOf(
        persona,
        "the group",
        null,
        group.adultsOnly && isUnfiltered(model),
      ),
      `You are in a group chat named "${group.name}". Its members: ${memberNames.join(", ")}.`,
      others.length > 0 &&
        `Other characters present: ${others.map((o) => o.name).join(", ")}.`,
      "Each message is prefixed with its sender's name. Answer as " +
        `${persona.name} only, in one message, without a name prefix. ` +
        "Answer in the language of the conversation. Members can mention you with " +
        `@${personaHandle(persona.name)}.`,
      facts.length > 0 &&
        `What you remember of this group:\n${facts.map((f) => `- ${f.text}`).join("\n")}`,
    ]
      .filter((part): part is string => typeof part === "string" && part !== "")
      .join("\n\n");
  }

  // The last messages of the thread the trigger belongs to, as a chat of two
  // roles: the persona's own are `assistant`, the others `user` prefixed with
  // their name, consecutive ones of a role merged.
  private async historyOf(
    group: GroupDocument,
    trigger: DirectMessageDocument,
    personaId: string,
    names: Map<string, string>,
  ): Promise<Message[]> {
    const found = await this.mongo.db.directMessages.findMany({
      filter: {
        conversationId: group._id,
        deletedAt: null,
        kind: { $ne: "CALL_SUMMARY" },
        // A view-once message never reaches a persona; an expired one is gone.
        viewOnce: false,
        $and: [
          liveFilter(this.ports.now()),
          trigger.threadRootId === null
            ? { threadRootId: null }
            : {
                $or: [
                  { threadRootId: trigger.threadRootId },
                  { _id: new ObjectId(trigger.threadRootId) },
                ],
              },
        ],
      } as never,
      sort: { _id: -1 },
      limit: PERSONA_HISTORY,
    });
    const personas = new Map(
      (
        await this.mongo.db.personas.findMany({
          filter: {
            _id: { $in: oids(group.personas.map((p) => p.personaId)) },
          },
        })
      ).map((p) => [String(p._id), p.name]),
    );
    const out: Message[] = [];
    for (const message of found.reverse()) {
      const body =
        message.kind === "VOICE"
          ? message.transcript === null
            ? ""
            : (this.ports.unseal(
                `${String(message._id)}:t`,
                message.transcript,
              ) ?? "")
          : (this.ports.unseal(String(message._id), message.body) ?? "");
      if (body === "") continue;
      const own = message.personaId === personaId;
      const from =
        message.personaId !== null
          ? (personas.get(message.personaId) ?? "A character")
          : (names.get(message.senderId) ?? "Someone");
      const role = own ? "assistant" : "user";
      const text = own ? body : `${from}: ${body}`;
      const last = out[out.length - 1];
      if (last && last.role === role) {
        const part = last.parts[0];
        if (part?.type === "text") part.text += `\n${text}`;
      } else {
        out.push({ role, parts: [{ type: "text", text }] });
      }
    }
    while (out[0]?.role === "assistant") out.shift();
    if (out[out.length - 1]?.role === "assistant") return [];
    return out;
  }
}
