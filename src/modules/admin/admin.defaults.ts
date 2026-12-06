import type { AppMongo } from "../../config/db";
import type { RestoreWindow } from "../../shared/retention";
import {
  DEFAULT_CERCLE_QUOTA,
  DEFAULT_INVITATION_QUOTA,
  PURGE_DAYS,
} from "./admin.rules";

const DAY_MS = 24 * 60 * 60 * 1000;

// What the other modules read of the team's settings, with no viewer: the
// purge jobs and the persona and conversation defaults. Read only; the
// administrators' changes go through `AdminSettingsService`.
export class TeamDefaults {
  constructor(private readonly mongo: Pick<AppMongo, "db">) {}

  private saved() {
    return this.mongo.db.adminSettings.findById("team");
  }

  // The model a new persona gets when none is chosen; null while none is set.
  async defaultModelId(): Promise<string | null> {
    return (await this.saved())?.defaultModelId ?? null;
  }

  // The model that writes persona drafts; null while none is set.
  async personaGeneratorModelId(): Promise<string | null> {
    return (await this.saved())?.personaGeneratorModelId ?? null;
  }

  // Whether members may make and open mature personas; true until an
  // administrator forbids them (a stored false is the only way to forbid).
  async allowMaturePersonas(): Promise<boolean> {
    return (await this.saved())?.allowMaturePersonas ?? true;
  }

  // How many people a member may invite by e-mail.
  async invitationQuota(): Promise<number> {
    return (await this.saved())?.invitationQuota ?? DEFAULT_INVITATION_QUOTA;
  }

  // How many Cercles a member may create.
  async cercleQuota(): Promise<number> {
    return (await this.saved())?.cercleQuota ?? DEFAULT_CERCLE_QUOTA;
  }

  // The purge delay, as the restore window: how long a deleted conversation
  // or project stays restorable before its purge.
  readonly restoreWindowMs: RestoreWindow = async () =>
    ((await this.saved())?.purgeDelayDays ?? PURGE_DAYS) * DAY_MS;
}
