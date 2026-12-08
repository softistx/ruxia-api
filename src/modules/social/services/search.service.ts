import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { isEphemeral, isLive } from "../ephemeral.rules";
import type { DirectMessageDocument } from "../models";
import { textQueryOf } from "../search.index";
import {
  cleanQuery,
  nameMatches,
  SEARCH_CERCLES_MAX,
  SEARCH_MESSAGES_MAX,
  SEARCH_PEOPLE_MAX,
  SEARCH_SPACES_MAX,
  snippetOf,
  wordsOf,
} from "../search.rules";
import {
  emptySearch,
  type SearchMessageView,
  type SearchResultView,
  type SearchSpaceKind,
  type SearchSpaceView,
} from "../search.utils";
import { isHandle } from "../social.rules";
import { otherOf } from "../social.utils";
import type { CerclesService } from "./cercles.service";
import type { SocialGraph } from "./graph.service";

// How many candidates the index gives before the words are checked again.
const CANDIDATES = 200;

// The global search of the viewer, for one request: people (friends, and an
// exact @pseudo), the conversations and Cercles they may open, and the messages
// they may read. Messages are found through `messageSearch` (keyed hashes of
// the words, never the text), then opened and checked again: a message that
// expired, was deleted, is ephemeral, or sits in a space the viewer left or in
// an 18+ space they have not confirmed is never returned.
export class SearchService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly cercles: CerclesService,
    private readonly ports: {
      unseal: (id: string, sealed: string) => string | null;
      names: (
        ids: readonly string[],
      ) => Promise<{ id: string; name: string }[]>;
      adults: (ids: readonly string[]) => Promise<Set<string>>;
      now: () => Date;
    },
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  async search(input: {
    query: string;
    conversationId?: string | null;
    fromMemberId?: string | null;
    after?: Date | null;
    before?: Date | null;
  }): Promise<SearchResultView> {
    const query = cleanQuery(input.query);
    if (query === null) return emptySearch();
    const me = this.actor;
    const adult = (await this.ports.adults([me])).has(me);
    const spaces = await this.reachable(me, adult);
    const [people, cercles, messages] = await Promise.all([
      this.people(query, me),
      this.cerclesOf(query),
      this.messages(query, spaces, input),
    ]);
    return {
      people,
      spaces: spaces
        .filter((s) => nameMatches(query, s.name))
        .slice(0, SEARCH_SPACES_MAX),
      cercles,
      messages,
    };
  }

  // Every conversation the viewer may open now, with its name.
  private async reachable(me: string, adult: boolean) {
    const [direct, groups, memberships] = await Promise.all([
      this.mongo.db.directConversations.findMany({
        filter: { memberIds: me },
        limit: 500,
      }),
      this.mongo.db.groups.findMany({
        filter: {
          "members.memberId": me,
          ...(adult ? {} : { adultsOnly: false }),
        } as never,
        limit: 500,
      }),
      this.mongo.db.cercles.findMany({
        filter: {
          "members.memberId": me,
          closedAt: null,
          ...(adult ? {} : { adultsOnly: false }),
        } as never,
        limit: 200,
      }),
    ]);
    const others = direct.map((c) => c.memberIds.find((id) => id !== me) ?? me);
    const [hidden, names, channels] = await Promise.all([
      this.graph.blockedAmong(me, others),
      this.ports.names(others),
      memberships.length === 0
        ? []
        : this.mongo.db.cercleChannels.findMany({
            filter: { cercleId: { $in: memberships.map((c) => c._id) } },
            limit: 2000,
          }),
    ]);
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const cercleOf = new Map(memberships.map((c) => [c._id, c]));
    const out: SearchSpaceView[] = [];
    for (const [i, conv] of direct.entries()) {
      const other = others[i] as string;
      if (hidden.has(other)) continue;
      out.push({
        id: conv._id,
        kind: "DIRECT",
        name: nameOf.get(other) ?? "",
        cercleId: null,
        memberId: other,
      });
    }
    for (const group of groups) {
      out.push({
        id: group._id,
        kind: "GROUP",
        name: group.name,
        cercleId: null,
        memberId: null,
      });
    }
    for (const channel of channels) {
      const cercle = cercleOf.get(channel.cercleId);
      if (!cercle) continue;
      out.push({
        id: channel._id,
        kind: "CHANNEL",
        name: `${cercle.name} · #${channel.name}`,
        cercleId: cercle._id,
        memberId: null,
      });
    }
    return out;
  }

  // The viewer's friends whose name or pseudo starts with the query, then the
  // member whose pseudo is exactly the query (an `@pseudo`), unless blocked.
  private async people(query: string, me: string) {
    const friendships = await this.mongo.db.friendships.findMany({
      filter: {
        status: "ACCEPTED",
        $or: [{ requesterId: me }, { addresseeId: me }],
      },
      limit: 500,
    });
    const friendIds = friendships.map((f) => otherOf(f, me));
    const profiles = await this.mongo.db.profiles.findMany({
      filter: { _id: { $in: friendIds } },
    });
    const names = await this.ports.names(friendIds);
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const matched = profiles
      .filter((p) => nameMatches(query, nameOf.get(p._id) ?? "", p.handle))
      .map((p) => p._id);
    const handle = query.replace(/^@/, "").toLowerCase();
    if (isHandle(handle)) {
      const exact = await this.mongo.db.profiles.findMany({
        filter: { handle },
        limit: 1,
      });
      const found = exact[0];
      if (
        found &&
        found._id !== me &&
        !matched.includes(found._id) &&
        !(await this.graph.blocked(me, found._id))
      ) {
        matched.push(found._id);
      }
    }
    return this.graph.cards(me, matched.slice(0, SEARCH_PEOPLE_MAX));
  }

  // The public Cercles (their own search) and the viewer's, by name.
  private async cerclesOf(query: string) {
    const [open, mine] = await Promise.all([
      this.cercles.explore(query, SEARCH_CERCLES_MAX, null),
      this.cercles.list(),
    ]);
    const seen = new Set<string>();
    const out = [];
    for (const card of [
      ...mine
        .filter((c) => nameMatches(query, c.name))
        .map((c) => ({
          id: c.id,
          name: c.name,
          description: c.description,
          color: c.color,
          adultsOnly: c.adultsOnly,
          memberCount: c.memberCount,
          joined: true,
        })),
      ...open.nodes,
    ]) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      out.push(card);
    }
    return out.slice(0, SEARCH_CERCLES_MAX);
  }

  private async messages(
    query: string,
    spaces: readonly SearchSpaceView[],
    input: {
      conversationId?: string | null;
      fromMemberId?: string | null;
      after?: Date | null;
      before?: Date | null;
    },
  ): Promise<SearchMessageView[]> {
    const text = textQueryOf(query);
    if (text === null) return [];
    const where = spaces.filter(
      (s) => !input.conversationId || s.id === input.conversationId,
    );
    if (where.length === 0) return [];
    const spaceOf = new Map(where.map((s) => [s.id, s]));
    const sentAt = {
      ...(input.after ? { $gte: input.after } : {}),
      ...(input.before ? { $lte: input.before } : {}),
    };
    const hits = await this.mongo.db.messageSearch.findMany({
      filter: {
        $text: { $search: text },
        conversationId: { $in: where.map((s) => s.id) },
        ...(input.fromMemberId ? { senderId: input.fromMemberId } : {}),
        ...(Object.keys(sentAt).length > 0 ? { sentAt } : {}),
      } as never,
      sort: { sentAt: -1 },
      limit: CANDIDATES,
    });
    if (hits.length === 0) return [];
    const docs = await this.mongo.db.directMessages.findMany({
      filter: { _id: { $in: hits.map((h) => h._id) } },
      limit: CANDIDATES,
    });
    const byId = new Map(docs.map((d) => [String(d._id), d]));
    const now = this.ports.now();
    const wanted = wordsOf(query, 20);
    const found: { doc: DirectMessageDocument; text: string }[] = [];
    for (const hit of hits) {
      const doc = byId.get(String(hit._id));
      if (
        !doc ||
        doc.deletedAt !== null ||
        isEphemeral(doc) ||
        !isLive(doc, now) ||
        !spaceOf.has(doc.conversationId)
      ) {
        continue;
      }
      const words = this.textOf(doc);
      const have = new Set(wordsOf(words, 5000));
      if (!wanted.every((w) => have.has(w))) continue;
      found.push({ doc, text: words });
      if (found.length >= SEARCH_MESSAGES_MAX) break;
    }
    const names = await this.ports.names([
      ...new Set(found.map((f) => f.doc.senderId)),
    ]);
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    return found.map(({ doc, text: words }) => {
      const space = spaceOf.get(doc.conversationId) as SearchSpaceView;
      return {
        messageId: String(doc._id),
        conversationId: doc.conversationId,
        kind: space.kind as SearchSpaceKind,
        spaceName: space.name,
        senderId: doc.senderId,
        senderName: nameOf.get(doc.senderId) ?? "",
        messageKind: doc.kind,
        snippet: snippetOf(words),
        createdAt: doc.createdAt,
      };
    });
  }

  // What the message says: its text, or a voice message's transcript.
  private textOf(doc: DirectMessageDocument) {
    const id = String(doc._id);
    if (doc.kind === "VOICE") {
      return doc.transcript === null
        ? ""
        : (this.ports.unseal(`${id}:t`, doc.transcript) ?? "");
    }
    return doc.body === "" ? "" : (this.ports.unseal(id, doc.body) ?? "");
  }
}
