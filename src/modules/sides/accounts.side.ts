import type { Throttle } from "../../limits/throttle";
import {
  PasskeysService,
  SecondFactorService,
  SignInService,
  StepUpService,
} from "../accounts";

import type { ServiceDeps } from "./deps";

// Sign-in, passkeys, step-up and second factor, with the request's limit.
export function accountsSide(
  deps: ServiceDeps,
  limit: ReturnType<Throttle["client"]>,
) {
  return {
    signIn: new SignInService(deps.auth, deps.request, limit),
    passkeys: new PasskeysService(deps.auth, deps.request, deps.viewer, limit),
    stepUp: new StepUpService(deps.auth, deps.request, deps.viewer),
    secondFactor: new SecondFactorService(
      deps.auth,
      deps.request,
      deps.viewer,
      limit,
    ),
  };
}
