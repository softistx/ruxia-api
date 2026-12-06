import { InvalidCursorError } from "@softistx/mongo";
import DataLoader from "dataloader";
import type { Role } from "../../auth/access";
import type { Auth } from "../../auth/auth";
import type { Viewer } from "../../auth/viewer";
import type {
  ClavixProfile,
  ClavixProfiles,
} from "../../config/clavix-profiles";
import type { AppMongo } from "../../config/db";
import type { MemberSettingsInput } from "../../generated/graphql/resolvers";
import { toConnection } from "../../shared/pagination";
import { authCall } from "../accounts";
import { invalidCursor, lastAdmin, notFound } from "./members.errors";
import { janusIdOf } from "./members.janus";
import type { MemberDocument } from "./members.model";
import { displayName, settingsPatch } from "./members.utils";

// A member re-keyed to a Clavix sub leaves its old document behind, marked.
const LIVE = { movedTo: { $exists: false } };

// The members, for one request: the resolver ran the guard first (admin for
// the management, member for the own settings). The role is janus's, read
// from `auth.roles`, never stored on the document. Janus keeps the id a
// re-keyed member had (`janusIdOf`), so every call to it goes by that id.
export class MembersService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly auth: Pick<Auth, "accounts" | "roles">,
    private readonly viewer: Viewer | null,
    // What Clavix says of a member's name and photo, read live (never stored).
    profiles: ClavixProfiles,
  ) {
    // One batch per tick: a list of members reads Clavix once per member, in
    // parallel, however many fields ask.
    this.profileLoader = new DataLoader(async (ids: readonly string[]) => {
      const found = await profiles.of(ids);
      return ids.map((id) => found.get(id) ?? null);
    });
  }

  private readonly profileLoader: DataLoader<string, ClavixProfile | null>;

  // The live profile of a member (null when Clavix has none to give).
  profileOf(id: string) {
    return this.profileLoader.load(id);
  }

  // The acting account: reached only past the guards, which refuse an
  // anonymous request.
  private get actor() {
    if (!this.viewer) throw new Error("members: an operation needs a viewer");
    return this.viewer.id;
  }

  private get members() {
    return this.mongo.as(this.actor).db.members;
  }

  // A page of members, oldest first.
  async list(args: {
    first?: number | null | undefined;
    after?: string | null | undefined;
  }) {
    try {
      const [page, total] = await Promise.all([
        this.members.paginateByCursor({
          orderBy: "createdAt",
          limit: args.first ?? 20,
          after: args.after,
          scope: "members",
          filter: LIVE,
        }),
        this.members.count(LIVE),
      ]);
      return toConnection(args.after, page, total);
    } catch (error) {
      if (error instanceof InvalidCursorError) throw invalidCursor();
      throw error;
    }
  }

  // One member: 404 for an id that names none.
  async find(id: string): Promise<MemberDocument> {
    const found = await this.members.findFirst({ _id: id, ...LIVE });
    if (!found) throw notFound();
    return found;
  }

  // The names of these members, in the order asked (an empty name for an id
  // that names none), read live from Clavix: what a DataLoader batch returns.
  // No guard here: the caller shows a name only of an owner it already let the
  // viewer read.
  async namesOf(ids: readonly string[]) {
    const found = await this.members.findMany({
      filter: { _id: { $in: [...ids] }, ...LIVE },
    });
    const profiles = await this.profileLoader.loadMany([
      ...found.map((member) => member._id),
    ]);
    const names = new Map(
      found.map((member, index) => {
        const profile = profiles[index];
        return [
          member._id,
          displayName(profile instanceof Error ? null : profile, member.email),
        ];
      }),
    );
    return ids.map((id) => ({ id, name: names.get(id) ?? "" }));
  }

  // The picture URLs (at Clavix, read live) of these members, in the order
  // asked (null for a member with none, or an id that names none). No guard
  // here: the caller shows a picture only of a member it already let the
  // viewer see.
  async picturesOf(ids: readonly string[]) {
    const found = await this.members.findMany({
      filter: { _id: { $in: [...ids] }, ...LIVE },
    });
    const profiles = await this.profileLoader.loadMany([
      ...found.map((member) => member._id),
    ]);
    const urls = new Map(
      found.map((member, index) => {
        const profile = profiles[index];
        return [member._id, profile instanceof Error ? null : profile?.picture];
      }),
    );
    return ids.map((id) => ({ id, url: urls.get(id) ?? null }));
  }

  // Every member's id and name, for the team's usage figures (administrators
  // only: the resolver ran the guard).
  async roster() {
    const found = await this.members.findMany({ filter: LIVE });
    return this.namesOf(found.map((member) => member._id));
  }

  // The member's role: null for an account that holds none.
  roleOf(member: MemberDocument): Promise<Role | null> {
    return this.auth.roles.roleOf(janusIdOf(member));
  }

  // Gives the member `role` as its only one. Demoting the last active
  // administrator is refused, inside the platform's lock so two demotions at
  // once cannot both pass.
  async setRole(id: string, role: Role): Promise<MemberDocument> {
    const member = await this.find(id);
    const janusId = janusIdOf(member);
    await this.auth.roles.setRole(janusId, role, {
      before: async () => {
        if (role !== "admin") await this.keepAnAdmin(janusId);
      },
    });
    return member;
  }

  // Signs the member out for good until enabled: janus refuses its sessions
  // and sign-ins, and the document says when.
  async disable(id: string): Promise<MemberDocument> {
    const member = await this.find(id);
    if (member.disabledAt !== null) return member;
    return this.auth.roles.underLock(async () => {
      await this.keepAnAdmin(janusIdOf(member));
      await this.setActive(janusIdOf(member), false);
      return this.members.update(id, { disabledAt: new Date() });
    });
  }

  async enable(id: string): Promise<MemberDocument> {
    const member = await this.find(id);
    if (member.disabledAt === null) return member;
    await this.setActive(janusIdOf(member), true);
    return this.members.update(id, { disabledAt: null });
  }

  // The signed-in member's own document.
  mine(): Promise<MemberDocument> {
    return this.find(this.actor);
  }

  // The signed-in member's picture URL at Clavix, read live: null for an
  // account that is no member yet or has no picture. No guard: it names the
  // viewer's own.
  async pictureOfViewer(): Promise<string | null> {
    if (!this.viewer) return null;
    const [found] = await this.picturesOf([this.viewer.id]);
    return found?.url ?? null;
  }

  // The signed-in member's name, read live (the address's first part when
  // Clavix gives none); the viewer's own copy at sign-in when it is no member.
  async nameOfViewer(): Promise<string> {
    if (!this.viewer) return "";
    const [found] = await this.namesOf([this.viewer.id]);
    return found?.name || this.viewer.name;
  }

  // Whether the member confirmed being 18 or older.
  async adultConfirmed(): Promise<boolean> {
    return (await this.mine()).adultConfirmedAt instanceof Date;
  }

  // Records the member's confirmation of being 18 or older, once: a second
  // call keeps the first date.
  async confirmAdult(): Promise<MemberDocument> {
    const member = await this.mine();
    if (member.adultConfirmedAt instanceof Date) return member;
    return this.members.update(this.actor, { adultConfirmedAt: new Date() });
  }

  // Changes what the input names of the member's settings. The language is the
  // account's too (it writes the mails), so janus's is changed with it.
  async updateSettings(input: MemberSettingsInput): Promise<MemberDocument> {
    const member = await this.mine();
    const patch = settingsPatch(member, input);
    if (patch.locale !== undefined) {
      const locale = patch.locale;
      await authCall(async () => {
        const users = this.auth.accounts.user;
        await users.update(await users.get(janusIdOf(member)), { locale });
      });
    }
    return this.members.update(this.actor, patch);
  }

  // Refuses when the janus account `janusId` is the only active administrator
  // left. Reads the admins under the platform's lock (callers hold it); janus
  // names them by the id they had before the move to Clavix.
  private async keepAnAdmin(janusId: string) {
    const admins = await this.auth.roles.holders("admin");
    if (!admins.includes(janusId)) return;
    const active = (
      await this.members
        .find({
          $or: [{ _id: { $in: admins } }, { janusId: { $in: admins } }],
          disabledAt: null,
          ...LIVE,
        })
        .toArray()
    )
      .map(janusIdOf)
      .filter((id) => admins.includes(id));
    if (!active.includes(janusId)) return;
    if (active.every((admin) => admin === janusId)) throw lastAdmin();
  }

  private setActive(id: string, active: boolean) {
    return authCall(async () => {
      const users = this.auth.accounts.user;
      await users.setActive(await users.get(id), active);
    });
  }
}
