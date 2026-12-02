import { appMongo } from "../../config/db";
import { BudgetsService, noPush } from "../budgets";
import { SpendService } from "../conversations";
import type { MembersService } from "../members";

import type { ServiceDeps } from "./deps";

// The budgets: the month's spend is conversations' aggregate; the budgets read
// it through their port and the runs ask the budgets back (the send stop, the
// alert).
export function budgetsSide(deps: ServiceDeps, members: MembersService) {
  return new BudgetsService(
    {
      mongo: appMongo,
      spend: new SpendService(appMongo),
      members,
      mail: { mailer: deps.auth.mailer, from: deps.auth.from },
      background: deps.auth.background,
      // Web Push (slice 14) replaces this no-op.
      onAlert: noPush,
      now: deps.now,
    },
    deps.viewer,
  );
}
