import { ConflictError } from "@softistx/mongo";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import { invalidInput } from "../../../shared/errors";
import {
  handleTaken,
  handleTooSoon,
  notFound,
  profileRequired,
} from "../social.errors";
import type { SocialPorts } from "../social.integrity";
import {
  bioIssues,
  daysLeft,
  handleChangeableAt,
  handleFromName,
  handleIssues,
  isHandle,
  normalizeHandle,
  variantOf,
} from "../social.rules";
import type { ProfileView } from "../social.utils";
import type { SocialGraph } from "./graph.service";

// How many variants of a suggested pseudo are tried before giving up.
const VARIANTS = 50;

// The viewer's own profile and the pseudos, for one request: the resolver ran
// the member guard first.
export class ProfilesService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly graph: SocialGraph,
    private readonly ports: SocialPorts,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("social: an operation needs a viewer");
    return this.viewer;
  }

  // The viewer's profile; null until they chose a pseudo.
  async mine(): Promise<ProfileView | null> {
    const viewer = this.actor;
    const profile = await this.mongo.db.profiles.findById(viewer.id);
    if (!profile) return null;
    const card = await this.graph.card(viewer.id, viewer.id);
    return { ...card, handleChangeableAt: this.changeableAt(profile) };
  }

  private changeableAt(profile: { handleChangedAt: Date | null }) {
    const next = handleChangeableAt(profile.handleChangedAt);
    return next !== null && next.getTime() > this.ports.now().getTime()
      ? next
      : null;
  }

  // Whether a pseudo is valid and free (the viewer's own counts as free).
  async available(raw: string): Promise<boolean> {
    const handle = normalizeHandle(raw);
    if (!isHandle(handle)) return false;
    const taken = await this.mongo.db.profiles.findFirst({ handle });
    return taken === undefined || taken._id === this.actor.id;
  }

  // A free pseudo made from the viewer's name (`ada`, `ada2`, ...).
  async suggested(): Promise<string> {
    const viewer = this.actor;
    // The name Clavix gives now, else the one the viewer's account carries.
    const [live] = await this.ports.names([viewer.id]);
    const base = handleFromName(live?.name || viewer.name);
    for (let n = 1; n <= VARIANTS; n++) {
      const handle = variantOf(base, n);
      if (await this.available(handle)) return handle;
    }
    return `${base.slice(0, 12)}${crypto.randomUUID().slice(0, 6).replace(/-/g, "")}`;
  }

  // Chooses or changes the pseudo and the bio. The first choice is free; a
  // change waits 30 days after the previous one (409 `handle-too-soon`); a
  // taken pseudo is 409 `handle-taken`; a bio alone changes at any time.
  async set(rawHandle: string, rawBio: string | null | undefined) {
    const viewer = this.actor;
    const handle = normalizeHandle(rawHandle);
    const bio = (rawBio ?? "").trim();
    const issues = [...handleIssues(handle), ...bioIssues(bio)];
    if (issues.length > 0) throw invalidInput(issues);
    const profiles = this.mongo.as(viewer.id).db.profiles;
    const current = await profiles.findById(viewer.id);
    try {
      if (!current) {
        await profiles.create({ _id: viewer.id, handle, bio });
      } else if (current.handle === handle) {
        await profiles.update(viewer.id, { bio });
      } else {
        const next = handleChangeableAt(current.handleChangedAt);
        const now = this.ports.now();
        if (next !== null && next.getTime() > now.getTime()) {
          throw handleTooSoon(daysLeft(next, now));
        }
        await profiles.update(viewer.id, { handle, bio, handleChangedAt: now });
      }
    } catch (error) {
      if (error instanceof ConflictError) throw handleTaken();
      throw error;
    }
    const mine = await this.mine();
    if (!mine) throw profileRequired();
    return mine;
  }

  // A member by their pseudo. A pseudo that names nobody, and a member who
  // blocked the viewer or whom the viewer blocked, are all `not-found`.
  async byHandle(raw: string): Promise<ProfileView> {
    const viewer = this.actor;
    const profile = await this.mongo.db.profiles.findFirst({
      handle: normalizeHandle(raw),
    });
    if (!profile) throw notFound();
    if (
      profile._id !== viewer.id &&
      (await this.graph.blocked(viewer.id, profile._id))
    ) {
      throw notFound();
    }
    if (profile._id === viewer.id) {
      const mine = await this.mine();
      if (mine) return mine;
    }
    return this.graph.card(viewer.id, profile._id);
  }
}
