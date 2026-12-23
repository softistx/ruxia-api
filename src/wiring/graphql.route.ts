import { graphql, type ServerContext } from "@softistx/alxia-graphql";
import {
  janusGraxia,
  janusGraxiaMaskError,
} from "@softistx/janus-graphql/graxia";
import type { Auth } from "../auth/auth";
import type { Base } from "../http/context";
import { clientHeader } from "../http/csrf";
import { graphqlPlugins } from "../http/graphql-plugins";
import { schema } from "../http/schema";
import type { ServicesOf } from "./services";

// POST and GET /graphql over the schema: the context carries the request's
// services. The IDE (Apollo Sandbox) is given the client header.
export function graphqlRoute(app: Base, auth: Auth, servicesOf: ServicesOf) {
  return graphql(app, {
    schema,
    context: ({
      request,
      serverContext: { viewer, ip },
    }: {
      request: Request;
      serverContext: ServerContext<Base["~context"]>;
    }) => ({ services: servicesOf(viewer, request, ip) }),
    plugins: [
      ...graphqlPlugins,
      janusGraxia({ auth: auth.accounts, clock: auth.clock }),
    ],
    maskError: janusGraxiaMaskError(),
    // The app's own depth, cost and breadth limits (src/http/query-limits.ts).
    limits: {
      depth: false,
      aliases: false,
      rootFields: false,
      directives: false,
      cost: false,
    },
    ide: "apollo-sandbox",
    sandbox: { initialHeaders: { [clientHeader]: "apollo-sandbox" } },
  });
}
