import { alxia, defineMiddleware } from "@softistx/alxia";
import type { ClavixResource } from "@softistx/alxia-clavix";
import type { GraphQLContext } from "@softistx/alxia-graphql";
import { StoreFailure } from "@softistx/janus";
import { GraphQLError } from "graphql";
import { anonymous, type ResolveViewer, type Viewer } from "../auth/viewer";
import { env } from "../config/env";
import { i18n } from "../i18n";
import {
  machineBearer,
  serviceBearer,
} from "../modules/integration/integration.rules";
import type { IntegrationViewer } from "../modules/integration/integration.service";
import type { Services } from "../modules/services";
import { unavailable } from "../shared/errors";
import { clientIp } from "./client-ip";

export type { Viewer } from "../auth/viewer";

// The base: what every resolver reads, decorated or derived here: `env`,
// `ip`, the client's address, `viewer`, `requestId`, and `t` and `language`,
// the request's language.
export function createBase(options: BaseOptions = {}) {
  const { proxySecret = env.API_PROXY_SECRET, resolveViewer = anonymous } =
    options;
  // `viewer` is the account the request names (a DPoP-bound Clavix access
  // token, see `clavix` below), or null. A query may be anonymous, so this refuses nothing; a
  // resolver that needs a viewer refuses (the guards (slice A3)). A session store
  // that cannot answer is a 503 (`auth.errors.unavailable`), never an
  // anonymous request: that would sign everybody out during the outage.
  const viewerOf = defineMiddleware(async ({ request, reply }, next) => {
    let viewer: Viewer | null;
    try {
      viewer = await resolveViewer(request);
    } catch (error) {
      if (!(error instanceof StoreFailure)) throw error;
      return reply(503, { errors: [unavailable().toJSON()] });
    }
    return next({ viewer });
  });
  // `requestId` names the request (it is echoed as a header). alxia
  // exposes none (it documents this very middleware as the way to have one), so
  // the base makes one: always generated here, never read from `X-Request-Id`,
  // which any client could forge into the audit trail.
  // It is echoed as the `X-Request-Id` response header, so a user can quote it
  // and an operator find that request in the logs.
  const requestIdOf = defineMiddleware(({ set }, next) => {
    const requestId: string = crypto.randomUUID();
    set.headers.set("x-request-id", requestId);
    return next({ requestId });
  });
  // `integration` is the app behind a service key (`Authorization: Bearer
  // rx_…`), or null. A key is recognised here, before and instead of Clavix:
  // a request that carries one is never read as a Clavix token and has no
  // viewer, so a service key and a member never combine. An unknown, revoked
  // or disabled key, or one past its limit, ends the request here.
  const integrationOf = defineMiddleware(async ({ request, reply }, next) => {
    const authorization = request.headers.get("authorization");
    const bearer = serviceBearer(authorization);
    // A Clavix machine token: a `Bearer` access token whose audience is the
    // integration resource (a member's DPoP token never is).
    const machineToken = options.machine
      ? machineBearer(authorization, options.machine.audience)
      : null;
    const resolve =
      bearer !== null && options.integrations
        ? () => options.integrations?.(bearer)
        : machineToken !== null && options.machine
          ? () => options.machine?.authenticate(machineToken)
          : null;
    if (resolve === null) {
      return next({ integration: null as IntegrationViewer | null });
    }
    try {
      return next({ integration: (await resolve()) ?? null });
    } catch (error) {
      if (error instanceof StoreFailure) {
        return reply(503, { errors: [unavailable().toJSON()] });
      }
      if (!(error instanceof GraphQLError)) throw error;
      const http = error.extensions["http"] as { status?: number } | undefined;
      return reply((http?.status ?? 401) as 401, {
        errors: [error.toJSON()],
      });
    }
  });
  // With a Clavix resource, the viewer is its verified token's account (and the
  // API accepts no other token); `resolveViewer` is a spec's own.
  const memberStep = options.clavix ? options.clavix.viewer : viewerOf;
  // A service key has no viewer: Clavix is not asked about its bearer.
  const viewerStep = defineMiddleware<{
    integration: IntegrationViewer | null;
  }>()(async (ctx, next) =>
    ctx.integration
      ? next({ viewer: null as Viewer | null })
      : memberStep(ctx as never, next as never),
  );
  return alxia({
    // ctx.ip: the client's address. With the proxy secret configured, a request
    // that carries it is believed about X-Forwarded-For; any other is keyed by
    // its peer. Unset, alxia reads the peer only.
    ...(proxySecret !== undefined && { ip: clientIp({ secret: proxySecret }) }),
  })
    .decorate({ env })
    .use(i18n)
    .use(requestIdOf)
    .use(integrationOf)
    .use(viewerStep);
}

export interface BaseOptions {
  // API_PROXY_SECRET by default; a spec gives its own.
  proxySecret?: string | undefined;
  // Who the request is from, for a spec that gives its own; without it and
  // without `clavix`, anonymous.
  resolveViewer?: ResolveViewer;
  // The Clavix resource that reads the viewer of every route
  // (src/config/clavix.ts); takes the place of `resolveViewer`.
  clavix?: ClavixResource<Viewer>;
  // Resolves a service key's bearer (`rx_…`) to its app: 401
  // `integration.errors.unauthorized` when it is not valid. Without it a
  // service key is read as any other bearer (and refused).
  integrations?: (bearer: string) => Promise<IntegrationViewer>;
  // Resolves a Clavix machine token (`Bearer <jwt>` for the integration
  // resource's `audience`) to its app: 401 `integration.errors.unauthorized`
  // when it is not valid. Without it such a token is read as any other.
  machine?: {
    audience: string;
    authenticate: (token: string) => Promise<IntegrationViewer>;
  };
}

export type Base = ReturnType<typeof createBase>;

// A resolver's context: graxia's and the base's, plus what src/wiring/graphql.route.ts's
// `context` option adds per request: `services`. The generated `Resolvers`
// takes it (codegen.ts: `contextType`). Read only: module code does not assign
// `viewer` or `requestId`.
export type Context = Readonly<GraphQLContext<Base, { services: Services }>>;

// The part of a context the module guards read (`requirePermission`, the
// `readServices` and `writeServices` of each module): the viewer and the
// services. GraphQL's context is one; a second entry point would build the
// same two, so a tool runs the guards a resolver runs.
export type GuardContext = Pick<Context, "viewer" | "services">;
