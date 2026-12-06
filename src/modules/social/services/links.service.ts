import { createHash, randomBytes } from "node:crypto";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { invalidLink, limitedSocial, self } from "../social.errors";
import type { SocialPorts } from "../social.integrity";
import { linkExpiry } from "../social.rules";
import type { ProfileView } from "../social.utils";
import type { SocialGraph } from "./graph.service";

const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

// The friend links and codes a member shares, for one request: the resolver
// ran the member guard first. Only the token's hash is stored; the token is
// shown once, when it is made, and works for 7 days.
export class FriendLinksService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly ports: SocialPorts,
    // Makes the two members friends (`FriendsService.befriend`).
    private readonly befriend: (
      otherId: string,
      memberId: string,
    ) => Promise<void>,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer.id;
  }

  // Makes a link for the viewer (who needs a pseudo). Their expired links go.
  async create() {
    const me = this.actor;
    await this.graph.requireProfile(me);
    await limitedSocial(this.ports.limit(me));
    const now = this.ports.now();
    const links = this.mongo.as(me).db.friendLinks;
    await links.deleteMany({ memberId: me, expiresAt: { $lte: now } });
    const token = randomBytes(24).toString("base64url");
    const expiresAt = linkExpiry(now);
    await links.create({ tokenHash: hashOf(token), memberId: me, expiresAt });
    return { token, expiresAt };
  }

  // Uses a link: the viewer (who needs a pseudo) and the link's owner become
  // friends. An unknown, expired or blocked link is `invalid-link`; one's own
  // is `self`. Answers the owner's card.
  async accept(token: string): Promise<ProfileView> {
    const me = this.actor;
    await this.graph.requireProfile(me);
    await limitedSocial(this.ports.limit(me));
    const link = await this.mongo.db.friendLinks.findFirst({
      tokenHash: hashOf(token),
    });
    if (!link || link.expiresAt.getTime() <= this.ports.now().getTime()) {
      throw invalidLink();
    }
    if (link.memberId === me) throw self();
    if (await this.graph.blocked(me, link.memberId)) throw invalidLink();
    await this.befriend(link.memberId, me);
    return this.graph.card(me, link.memberId);
  }
}
