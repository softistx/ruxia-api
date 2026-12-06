import { appMongo } from "../../config/db";
import type { Throttle } from "../../limits/throttle";
import {
  AdminSettingsService,
  AuditService,
  type TeamDefaults,
} from "../admin";
import type { BudgetsService } from "../budgets";
import { InvitationsService, MemberInvitationsService } from "../invitations";
import { type MembersService, memberProfiler, memberRenamer } from "../members";
import type { ModelsService } from "../models";

import type { ServiceDeps } from "./deps";
import type { socialSide } from "./social.side";

// The team's settings, its audit and its invitations.
export function teamSide(
  deps: ServiceDeps,
  shared: {
    members: MembersService;
    budgets: BudgetsService;
    modelCatalogue: ModelsService;
    teamDefaults: TeamDefaults;
    social: ReturnType<typeof socialSide>;
    limit: ReturnType<Throttle["client"]>;
  },
) {
  const { members, budgets, modelCatalogue, teamDefaults, social, limit } =
    shared;
  // What the invitations take of the social module and the team's settings.
  const ports = {
    names: (ids: readonly string[]) => members.namesOf(ids),
    quota: () => teamDefaults.invitationQuota(),
    befriend: async (inviterId: string, memberId: string) => {
      await social.friends.befriend(inviterId, memberId);
      await social.socialPorts.notices.publish({
        type: "invitation-accepted",
        to: inviterId,
        from: memberId,
      });
    },
    limit: social.socialPorts.limit,
  };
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
      ports,
      memberProfiler(appMongo),
    ),
    memberInvitations: new MemberInvitationsService(
      appMongo,
      deps.auth,
      deps.viewer,
      limit,
      () => new Date(),
      ports,
    ),
  };
}
