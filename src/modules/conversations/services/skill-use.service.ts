import { generateObject } from "@softistx/ai-core";
import type { ObjectId } from "mongodb";
import type { AppMongo } from "../../../config/db";
import { type FieldIssue, invalidInput } from "../../../shared/errors";
import type { PersonaDocument } from "../../personas";
import {
  catalogueOf,
  chosenFrom,
  MAX_FORCED,
  SELECTION_INSTRUCTION,
  type SkillDocument,
  selectionSchema,
} from "../../skills";
import type { ModelAdapters } from "../conversations.adapters";
import type {
  ConversationModels,
  ConversationSkills,
} from "../conversations.integrity";
import { textMessage } from "../conversations.utils";
import type { ConversationDocument } from "../models";

// The skills one reply applies: the forced ones, then the attached ones the
// choice picked.
export interface SkillsChosen {
  skills: SkillDocument[];
  used: { skillId: string; name: string; forced: boolean }[];
}

export const noSkills: SkillsChosen = { skills: [], used: [] };

// Which skills a reply applies. The forced ones (named on the send) must be
// readable by the sender. The attached ones are chosen by ONE call to the
// cheap model (the titles' one), only when the persona has candidates and the
// message has text: it reads a numbered list of names and descriptions and
// answers numbers. A failure is logged without any content and gives no
// skill: it never fails the send.
export class SkillUseService {
  constructor(
    private readonly mongo: Pick<AppMongo, "db">,
    private readonly skills: ConversationSkills,
    private readonly models: ConversationModels,
    private readonly adapters: ModelAdapters,
    private readonly titleModelId: string,
    private readonly warn: (message: string) => void,
    private readonly now: () => Date,
  ) {}

  // The ids a send forces, distinct and checked: one the viewer cannot read
  // is `skills.errors.not-found` on `input.skillIds.<i>`, all or nothing.
  async requireForced(
    ids: readonly string[] | null | undefined,
  ): Promise<string[]> {
    const distinct = [...new Set(ids ?? [])];
    if (distinct.length === 0) return [];
    const readable = new Set(
      (await this.skills.readable(distinct)).map((s) => String(s._id)),
    );
    const issues = distinct.flatMap((id, index): FieldIssue[] =>
      readable.has(id)
        ? []
        : [
            {
              path: `input.skillIds.${index}`,
              code: "skills.errors.not-found",
            },
          ],
    );
    if (issues.length > 0) throw invalidInput(issues);
    return distinct.slice(0, MAX_FORCED);
  }

  async choose(input: {
    conversation: ConversationDocument;
    persona: Pick<PersonaDocument, "skillIds">;
    text: string;
    forcedIds: readonly string[];
  }): Promise<SkillsChosen> {
    const forced = await this.skills.readable(input.forcedIds);
    const candidates = (
      await this.skills.readable(input.persona.skillIds)
    ).filter((skill) => !input.forcedIds.includes(String(skill._id)));
    const auto =
      candidates.length === 0 || input.text.trim() === ""
        ? []
        : await this.select(input.conversation, candidates, input.text);
    return {
      skills: [...forced, ...auto],
      used: [
        ...forced.map((s) => ({
          skillId: String(s._id),
          name: s.name,
          forced: true,
        })),
        ...auto.map((s) => ({
          skillId: String(s._id),
          name: s.name,
          forced: false,
        })),
      ],
    };
  }

  // Records what the reply applied on its message (read back in `skillsUsed`).
  async record(
    message: { _id: ObjectId; ownerId: string },
    used: SkillsChosen["used"],
  ) {
    if (used.length === 0) return;
    await this.mongo.db.messages.raw.updateOne(
      { _id: message._id, ownerId: message.ownerId },
      {
        $set: {
          skillsUsed: used,
          updatedAt: this.now(),
          updatedBy: message.ownerId,
        },
      },
    );
  }

  private async select(
    conversation: ConversationDocument,
    candidates: SkillDocument[],
    text: string,
  ): Promise<SkillDocument[]> {
    try {
      const model = await this.modelFor(conversation);
      const { object } = await generateObject(
        this.adapters.adapterFor(model),
        {
          system: [{ text: SELECTION_INSTRUCTION }],
          messages: [
            textMessage(
              "user",
              `Skills:\n${catalogueOf(candidates)}\n\nUser message:\n${text.slice(0, 2000)}`,
            ),
          ],
          maxTokens: 64,
        },
        selectionSchema,
      );
      return chosenFrom(candidates, object.skills);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      this.warn(
        `skill choice failed: ${typeof code === "string" ? code : (error as Error).name}`,
      );
      return [];
    }
  }

  private async modelFor(conversation: ConversationDocument) {
    try {
      return await this.models.requireAvailable(this.titleModelId);
    } catch {
      return this.models.requireAvailable(conversation.modelId);
    }
  }
}
