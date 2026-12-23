import { ObjectId } from "mongodb";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type { AiAssistPorts } from "../ai-assist.integrity";
import {
  AI_MESSAGES_MAX,
  type AiTone,
  type CatchUpItem,
  catchUpSystem,
  clip,
  DRAFT_MAX,
  languageOf,
  parseCatchUp,
  parseSuggestions,
  parseTranslations,
  rewriteSystem,
  suggestSystem,
  TRANSLATE_BATCH_MAX,
  translateSystem,
  withinPrompt,
} from "../ai-assist.rules";
import { leftOut, promptLine, textOf } from "../ai-assist.utils";
import { liveFilter } from "../ephemeral.rules";
import type { DirectMessageDocument } from "../models";
import { emptyMessage, invalidLanguage, notFound } from "../social.errors";
import type { AiRunner } from "./ai-runner.service";
import type { AiSettingsService } from "./ai-settings.service";
import type { SocialGraph } from "./graph.service";
import type { GroupsService } from "./groups.service";

export interface CatchUpView {
  summary: string;
  items: CatchUpItem[];
  unreadCount: number;
  skipped: number;
}

export type TranslationStatus =
  "TRANSLATED" | "SAME" | "SKIPPED" | "UNAVAILABLE";

export interface TranslationView {
  messageId: string;
  language: string;
  text: string | null;
  status: TranslationStatus;
}

interface Space {
  adultsOnly: boolean;
  readAt: Date | null;
}

// The AI helpers of the messaging for one request: the catch-up of what was
// missed, the live translation of messages, and the reply co-pilot. They read
// only what the viewer may read, send nothing, and keep no AI output beyond
// the cache of translations. An 18+ space never reaches Claude (the runner),
// and a member who refused the processing is left out of every prompt.
export class AiAssistService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly groups: GroupsService,
    private readonly graph: SocialGraph,
    private readonly settings: AiSettingsService,
    private readonly runner: AiRunner,
    private readonly ports: AiAssistPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  // The conversation (a direct one or a group or channel), when the viewer is
  // in it: the same refusal as the conversation's own reads.
  private async space(conversationId: string): Promise<Space> {
    const me = this.actor;
    const dm = await this.mongo.db.directConversations.findById(conversationId);
    if (dm) {
      const other = dm.memberIds.find((id) => id !== me) ?? me;
      if (!dm.memberIds.includes(me) || (await this.graph.blocked(me, other))) {
        throw notFound();
      }
      return { adultsOnly: false, readAt: dm.reads[me] ?? null };
    }
    const group = await this.groups.require(conversationId);
    return { adultsOnly: group.adultsOnly, readAt: group.reads[me] ?? null };
  }

  private async language(input: string | null | undefined) {
    if (input != null && input.trim() !== "") {
      const tag = languageOf(input);
      if (tag === null) throw invalidLanguage();
      return tag;
    }
    return (await this.settings.mine()).language ?? "en";
  }

  private async nameMap(rows: readonly DirectMessageDocument[]) {
    const ids = [...new Set(rows.map((row) => row.senderId))];
    const names = await this.ports.names(ids);
    return new Map(names.map((n) => [n.id, n.name]));
  }

  // What the viewer missed in the main list, the oldest first, set apart from
  // the messages a member or the exclusion port keeps out.
  async catchUp(conversationId: string, languageInput?: string | null) {
    const space = await this.space(conversationId);
    const language = await this.language(languageInput);
    const me = this.actor;
    const rows = (
      await this.mongo.db.directMessages.findMany({
        filter: {
          conversationId,
          threadRootId: null,
          deletedAt: null,
          ...liveFilter(this.ports.now()),
          senderId: { $ne: me },
          ...(space.readAt ? { createdAt: { $gt: space.readAt } } : {}),
        },
        sort: { _id: -1 },
        limit: AI_MESSAGES_MAX,
      })
    ).reverse();
    const optedOut = await this.settings.optedOut(rows.map((r) => r.senderId));
    const usable = rows.filter(
      (row) => !leftOut(row, optedOut, this.ports.excluded),
    );
    const view: CatchUpView = {
      summary: "",
      items: [],
      unreadCount: rows.length,
      skipped: rows.length - usable.length,
    };
    const names = await this.nameMap(usable);
    const lines = usable.flatMap((row) => {
      const text = textOf(row, this.ports.unseal);
      if (text === "") return [];
      return [
        promptLine({
          id: String(row._id),
          name: row.personaName ?? names.get(row.senderId) ?? "?",
          text,
          mentionsReader: row.mentions.includes(me),
        }),
      ];
    });
    if (lines.length === 0) return view;
    const answer = await this.runner.run({
      requesterId: me,
      adultsOnly: space.adultsOnly,
      system: catchUpSystem(language),
      user: `<chat>\n${withinPrompt(lines).join("\n")}\n</chat>`,
      maxTokens: 900,
    });
    const ids = new Set(usable.map((row) => String(row._id)));
    return { ...view, ...parseCatchUp(answer, ids) };
  }

  // The messages translated into the language (the viewer's setting, or the
  // one given). A cached translation is free; the others go in one call.
  async translate(
    conversationId: string,
    messageIds: readonly string[],
    languageInput?: string | null,
  ): Promise<TranslationView[]> {
    const space = await this.space(conversationId);
    const language = await this.language(languageInput);
    const wanted = [...new Set(messageIds)]
      .filter((id) => ObjectId.isValid(id))
      .slice(0, TRANSLATE_BATCH_MAX);
    if (wanted.length === 0) return [];
    const rows = await this.mongo.db.directMessages.findMany({
      filter: {
        conversationId,
        deletedAt: null,
        ...liveFilter(this.ports.now()),
        _id: { $in: wanted.map((id) => new ObjectId(id)) },
      },
    });
    const optedOut = await this.settings.optedOut(rows.map((r) => r.senderId));
    const views = new Map<string, TranslationView>();
    const todo: { row: DirectMessageDocument; text: string }[] = [];
    const cached = await this.cached(rows, language);
    for (const row of rows) {
      const id = String(row._id);
      const view = (status: TranslationStatus, text: string | null = null) =>
        views.set(id, { messageId: id, language, text, status });
      const text = textOf(row, this.ports.unseal);
      if (leftOut(row, optedOut, this.ports.excluded)) view("SKIPPED");
      else if (text === "") view("UNAVAILABLE");
      else if (cached.has(id))
        view(this.statusOf(text, cached.get(id)), cached.get(id));
      else todo.push({ row, text });
    }
    if (todo.length > 0) {
      await this.translateAll(space, language, todo, views);
    }
    return wanted.flatMap((id) => views.get(id) ?? []);
  }

  private statusOf(source: string, translated: string | undefined) {
    return translated !== undefined &&
      translated.trim().toLowerCase() === source.trim().toLowerCase()
      ? "SAME"
      : "TRANSLATED";
  }

  private async cached(
    rows: readonly DirectMessageDocument[],
    language: string,
  ) {
    const found = await this.mongo.db.messageTranslations.findMany({
      filter: { _id: { $in: rows.map((r) => `${String(r._id)}:${language}`) } },
    });
    const bySource = new Map(
      rows.map((r) => [String(r._id), (r.editedAt ?? r.createdAt).getTime()]),
    );
    const out = new Map<string, string>();
    for (const row of found) {
      if (bySource.get(row.messageId) !== row.sourceAt.getTime()) continue;
      const text = this.ports.unseal(row._id, row.text);
      if (text !== null) out.set(row.messageId, text);
    }
    return out;
  }

  private async translateAll(
    space: Space,
    language: string,
    todo: { row: DirectMessageDocument; text: string }[],
    views: Map<string, TranslationView>,
  ) {
    const items = todo.map(({ row, text }) => ({
      id: String(row._id),
      text: clip(text, 2000),
    }));
    const answer = await this.runner.run({
      requesterId: this.actor,
      adultsOnly: space.adultsOnly,
      system: translateSystem(language),
      user: JSON.stringify({ items }),
      maxTokens: 2500,
    });
    const translated = parseTranslations(answer);
    for (const { row, text } of todo) {
      const id = String(row._id);
      const done = translated.get(id);
      if (done === undefined) {
        views.set(id, {
          messageId: id,
          language,
          text: null,
          status: "UNAVAILABLE",
        });
        continue;
      }
      const key = `${id}:${language}`;
      await this.mongo.db.messageTranslations.upsert(
        { _id: key },
        {
          messageId: id,
          language,
          text: this.ports.seal(key, done),
          sourceAt: row.editedAt ?? row.createdAt,
        },
      );
      views.set(id, {
        messageId: id,
        language,
        text: done,
        status: this.statusOf(text, done),
      });
    }
  }

  // Two or three replies the viewer could send, from the last messages. They
  // are only proposed: the composer inserts one in the draft.
  async suggestReplies(conversationId: string, languageInput?: string | null) {
    const space = await this.space(conversationId);
    const language = await this.language(languageInput);
    const me = this.actor;
    const rows = (
      await this.mongo.db.directMessages.findMany({
        filter: {
          conversationId,
          threadRootId: null,
          deletedAt: null,
          ...liveFilter(this.ports.now()),
        },
        sort: { _id: -1 },
        limit: 12,
      })
    ).reverse();
    if (rows.length === 0 || rows.every((row) => row.senderId === me)) {
      return [];
    }
    const optedOut = await this.settings.optedOut(rows.map((r) => r.senderId));
    const names = await this.nameMap(rows);
    const lines = rows
      .filter((row) => !leftOut(row, optedOut, this.ports.excluded))
      .flatMap((row) => {
        const text = textOf(row, this.ports.unseal);
        if (text === "") return [];
        const name =
          row.personaName ??
          (row.senderId === me ? "Me" : (names.get(row.senderId) ?? "?"));
        return [`${name}: ${clip(text.replace(/\s+/g, " "), 400)}`];
      });
    if (lines.length === 0) return [];
    const answer = await this.runner.run({
      requesterId: me,
      adultsOnly: space.adultsOnly,
      system: suggestSystem(language),
      user: `<chat>\n${withinPrompt(lines).join("\n")}\n</chat>`,
      maxTokens: 300,
    });
    return parseSuggestions(answer);
  }

  // The draft in another tone; the composer shows it, the viewer sends it.
  async rewriteDraft(conversationId: string, draft: string, tone: AiTone) {
    const space = await this.space(conversationId);
    const text = draft.trim();
    if (text === "") throw emptyMessage();
    const answer = await this.runner.run({
      requesterId: this.actor,
      adultsOnly: space.adultsOnly,
      system: rewriteSystem(tone),
      user: `<chat>\n${clip(text, DRAFT_MAX)}\n</chat>`,
      maxTokens: 700,
    });
    return clip(answer, DRAFT_MAX);
  }

  // The conversation's automatic translation, on or off.
  async setAutoTranslate(conversationId: string, on: boolean) {
    await this.space(conversationId);
    return this.settings.setAutoTranslate(conversationId, on);
  }
}
