import { appMongo } from "../../config/db";
import type { Throttle } from "../../limits/throttle";
import { AdminSettingsService, AuditService } from "../admin";
import type { BudgetsService } from "../budgets";
import { InvitationsService } from "../invitations";
import { type MembersService, memberProfiler, memberRenamer } from "../members";
import type { ModelsService } from "../models";

import type { ServiceDeps } from "./deps";

// The team's settings, its audit and its invitations.
export function teamSide(
  deps: ServiceDeps,
  shared: {
    members: MembersService;
    budgets: BudgetsService;
    modelCatalogue: ModelsService;
    limit: ReturnType<Throttle["client"]>;
  },
) {
  const { members, budgets, modelCatalogue, limit } = shared;
  return {
    adminSettings: new AdminSettingsService(
      appMongo,
      budgets,
      modelCatalogue,
      deps.viewer,
    ),
    audit: new AuditService(
      appMongo,
      { namesOf: (ids) => members.namesOf(ids) },
      deps.viewer,
    ),
    invitations: new InvitationsService(
      appMongo,
      deps.auth,
      deps.viewer,
      limit,
      deps.clavixUsers,
      () => new Date(),
      memberRenamer(appMongo),
      memberProfiler(appMongo),
    ),
  };
}
