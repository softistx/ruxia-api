import type { Viewer } from "../../auth/viewer";
import type { AppMongo } from "../../config/db";
import type { SettingsBudgets, SettingsModels } from "./admin.integrity";
import {
  DEFAULT_CERCLE_QUOTA,
  DEFAULT_INVITATION_QUOTA,
  PURGE_DAYS,
} from "./admin.rules";

// What an administrator may change; a field left out stays.
export type AdminSettingsPatch = {
  defaultModelId?: string | null | undefined;
  personaGeneratorModelId?: string | null | undefined;
  allowMaturePersonas?: boolean | null | undefined;
  purgeDelayDays?: number | null | undefined;
  invitationQuota?: number | null | undefined;
  cercleQuota?: number | null | undefined;
};

// The team's default settings (docs/spec.md, section 4.15), for one request:
// the resolver ran the admin guard first. The default budget is the budgets'
// (`setDefaultBudget`); this reads it beside the others.
export class AdminSettingsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly budgets: SettingsBudgets,
    private readonly models: SettingsModels,
    private readonly viewer: Viewer | null,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("admin: an operation needs a viewer");
    return this.viewer.id;
  }

  // The settings, the defaults while none was saved.
  async get() {
    const saved = await this.mongo.db.adminSettings.findById("team");
    return {
      defaultMonthlyUsd: await this.budgets.defaultBudget(),
      defaultModelId: saved?.defaultModelId ?? null,
      personaGeneratorModelId: saved?.personaGeneratorModelId ?? null,
      allowMaturePersonas: saved?.allowMaturePersonas ?? true,
      purgeDelayDays: saved?.purgeDelayDays ?? PURGE_DAYS,
      invitationQuota: saved?.invitationQuota ?? DEFAULT_INVITATION_QUOTA,
      cercleQuota: saved?.cercleQuota ?? DEFAULT_CERCLE_QUOTA,
    };
  }

  // Changes the settings. A model id must be an enabled model of the
  // catalogue (404 `models.errors.not-found`, 409 `models.errors.disabled`);
  // a null `defaultModelId` clears it.
  async update(patch: AdminSettingsPatch) {
    for (const id of [patch.defaultModelId, patch.personaGeneratorModelId]) {
      if (typeof id === "string") await this.models.requireEnabled(id);
    }
    const changes = {
      ...(patch.defaultModelId !== undefined && {
        defaultModelId: patch.defaultModelId,
      }),
      ...(patch.personaGeneratorModelId !== undefined && {
        personaGeneratorModelId: patch.personaGeneratorModelId,
      }),
      ...(patch.allowMaturePersonas !== undefined &&
        patch.allowMaturePersonas !== null && {
          allowMaturePersonas: patch.allowMaturePersonas,
        }),
      ...(patch.purgeDelayDays !== undefined &&
        patch.purgeDelayDays !== null && {
          purgeDelayDays: patch.purgeDelayDays,
        }),
      ...(patch.invitationQuota !== undefined &&
        patch.invitationQuota !== null && {
          invitationQuota: patch.invitationQuota,
        }),
      ...(patch.cercleQuota !== undefined &&
        patch.cercleQuota !== null && {
          cercleQuota: patch.cercleQuota,
        }),
    };
    await this.mongo
      .as(this.actor)
      .db.adminSettings.upsert({ _id: "team" }, changes);
    return this.get();
  }
}
