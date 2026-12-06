import { ConflictError } from "@softistx/mongo";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { notFound, self } from "../social.errors";
import type { SocialPorts } from "../social.integrity";
import { blockKey, pairKey, REQUESTS_CAP } from "../social.rules";
import type { ProfileView } from "../social.utils";
import type { SocialGraph } from "./graph.service";

// The members the viewer blocked, for one request: the resolver ran the member
// guard first. Blocking ends the friendship and any pending request between
// the two; each then sees the other as `not-found`.
export class BlocksService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly ports: Pick<SocialPorts, "names">,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  // The members the viewer blocked, the latest first.
  async list(): Promise<ProfileView[]> {
    const me = this.actor;
    const found = await this.mongo.db.blocks.findMany({
      filter: { blockerId: me },
      sort: { createdAt: -1, _id: -1 },
      limit: REQUESTS_CAP,
    });
    return this.graph.cards(
      me,
      found.map((block) => block.blockedId),
    );
  }

  // Blocks a member (one that exists) and answers their card.
  async block(memberId: string): Promise<ProfileView> {
    const me = this.actor;
    if (memberId === me) throw self();
    await this.graph.requireProfile(me);
    const [known] = await this.ports.names([memberId]);
    if (!known || known.name === "") throw notFound();
    const as = this.mongo.as(me).db;
    try {
      await as.blocks.create({
        _id: blockKey(me, memberId),
        blockerId: me,
        blockedId: memberId,
      });
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
    await as.friendships.deleteMany({ _id: pairKey(me, memberId) });
    return this.graph.card(me, memberId);
  }

  // Unblocks a member and answers their id (also when they were not blocked).
  async unblock(memberId: string): Promise<string> {
    await this.mongo.as(this.actor).db.blocks.deleteMany({
      _id: blockKey(this.actor, memberId),
    });
    return memberId;
  }
}
