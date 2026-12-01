import type { BudgetsService } from "../budgets";
import type { MembersService } from "../members";
import type { ModelsService } from "../models";

// What the admin needs of the other modules, as ports the registry passes
// (never defaulted): the default budget the settings show, the model the
// default model must be, the names the audit log shows.
export type SettingsBudgets = Pick<BudgetsService, "defaultBudget">;
export type SettingsModels = Pick<ModelsService, "requireEnabled">;
export type AuditMembers = Pick<MembersService, "namesOf">;
