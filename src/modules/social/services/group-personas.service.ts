import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { PersonaDocument } from "../../personas";
import type { GroupPersonaPorts, GroupPorts } from "../groups.integrity";
import {
  GROUP_MEMORY_MAX,
  GROUP_PERSONAS_MAX,
  personaAnswers,
  personaHandle,
} from "../groups.rules";
import type { GroupMemoryView, GroupPersonaView } from "../groups.utils";
import { roleIn } from "../groups.utils";
import type { DirectMessageDocument, GroupDocument } from "../models";
import { notAdmin, notFound, personaNotAllowed } from "../social.errors";
import type { GroupMessagesService } from "./group-messages.service";
import type { GroupsService } from "./groups.service";
import { personaAnswer } from "./persona-answer.service";

const oids = (ids: readonly string[]) =>
  ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));

// The answers being written, one per persona and group at a time (in this
// process).
const running = new Set<string>();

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
  // background, one at a time per persona and group. `skip` already answers it
  // as the call's assistant.
  react(
    group: GroupDocument,
    message: DirectMessageDocument,
    skip: string | null = null,
  ) {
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
      if (!answers || entry.personaId === skip) continue;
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
    const answer = await personaAnswer(
      this.mongo,
      { ...this.ports, ...this.personaPorts },
      {
        persona,
        conversationId: group._id,
        threadRootId: trigger.threadRootId,
        memberIds: group.members.map((m) => m.memberId),
        personaIds: group.personas.map((p) => p.personaId),
        adultsOnly: group.adultsOnly,
        payerId: invitedBy,
        user: "the group",
        setting: (names) => this.settingOf(group, persona, names),
        label: "group persona answer",
      },
    );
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
        replyToId: null,
        threadRootId: trigger.threadRootId,
        personaId,
        mentions: [],
      },
      invitedBy,
    );
  }

  // Where the persona is: the group, who is there, what it remembers of it.
  private async settingOf(
    group: GroupDocument,
    persona: PersonaDocument,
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
      `You are in a group chat named "${group.name}". Its members: ${memberNames.join(", ")}.`,
      others.length > 0 &&
        `Other characters present: ${others.map((o) => o.name).join(", ")}.`,
      "Each message is prefixed with its sender's name. Answer as " +
        `${persona.name} only, in one message, without a name prefix. ` +
        "Answer in the language of the conversation. Members can mention you with " +
        `@${personaHandle(persona.name)}.`,
      facts.length > 0 &&
        `What you remember of this group:\n${facts.map((f) => `- ${f.text}`).join("\n")}`,
    ];
  }
}
