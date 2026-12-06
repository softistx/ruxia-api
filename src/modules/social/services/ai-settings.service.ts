import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { AUTO_TRANSLATE_MAX, languageOf } from "../ai-assist.rules";
import { invalidLanguage } from "../social.errors";

export interface AiSettingsView {
  allowProcessing: boolean;
  language: string | null;
  autoTranslate: string[];
}

// A member's choices for the AI helpers: all on until changed.
export class AiSettingsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  async mine(): Promise<AiSettingsView> {
    const found = await this.mongo.db.aiSettings.findById(this.actor);
    return {
      allowProcessing: found?.allowProcessing ?? true,
      language: found?.language ?? null,
      autoTranslate: found?.autoTranslate ?? [],
    };
  }

  // A missing choice is left as is; an empty language goes back to the
  // interface's.
  async update(input: {
    allowProcessing?: boolean | null | undefined;
    language?: string | null | undefined;
  }) {
    const values: {
      allowProcessing?: boolean;
      language?: string | null;
    } = {};
    if (input.allowProcessing != null) {
      values.allowProcessing = input.allowProcessing;
    }
    if (input.language !== undefined) {
      const blank = (input.language ?? "").trim() === "";
      const tag = blank ? null : languageOf(input.language);
      if (!blank && tag === null) throw invalidLanguage();
      values.language = tag;
    }
    await this.mongo
      .as(this.actor)
      .db.aiSettings.upsert({ _id: this.actor }, values);
    return this.mine();
  }

  // Turns the automatic translation of a conversation on or off.
  async setAutoTranslate(conversationId: string, on: boolean) {
    const current = (await this.mine()).autoTranslate.filter(
      (id) => id !== conversationId,
    );
    const next = on
      ? [...current, conversationId].slice(-AUTO_TRANSLATE_MAX)
      : current;
    await this.mongo
      .as(this.actor)
      .db.aiSettings.upsert({ _id: this.actor }, { autoTranslate: next });
    return this.mine();
  }

  // The members, among these, who refused that their messages are processed.
  async optedOut(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const found = await this.mongo.db.aiSettings.findMany({
      filter: { _id: { $in: [...ids] }, allowProcessing: false },
    });
    return new Set(found.map((row) => row._id));
  }
}
