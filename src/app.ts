import { closeDatabases } from "./config/db";
import { redis } from "./config/redis";
import { agentRoutes } from "./wiring/agent.routes";
import { appBase, probes } from "./wiring/base";
import { fileRoutes } from "./wiring/file.routes";
import { graphqlRoute } from "./wiring/graphql.route";
import { liveRoutes } from "./wiring/live.routes";
import type { AppOptions } from "./wiring/options";
import { appPorts } from "./wiring/ports";
import { servicesFactory } from "./wiring/services";

// The largest body /graphql reads.
export const BODY_LIMIT = 100 * 1024;

// The probes (GET /health, GET /ready), then POST and GET /graphql behind the
// base's middlewares. The IDE (Apollo Sandbox, on a browser's GET) follows
// alxia's dev switch: on under `bun dev` (NODE_ENV=development), off
// otherwise. /graphql refuses a request without `x-ruxia-client`
// (src/http/csrf.ts), which Apollo Sandbox is given. /ready answers 503 while
// MongoDB does not (src/config/db.ts), and until the error catalogue is loaded
// (src/modules/translations); a spec gives its own `catalogues`.
//
// Who sends a request is the account of its Clavix access token (`withClavix`,
// src/config/clavix.ts; docs/clavix.md), and the anonymous operations count the
// client's address in `throttle` (`serverThrottle`, src/config/redis.ts); a spec
// gives its own `auth` (a memory mailer, a fixed clock) and `throttle`.
export function createApp(options: AppOptions = {}) {
  const ports = appPorts(options);
  const servicesOf = servicesFactory(ports);
  const built = appBase(options, ports)
    .plugin(probes(ports.cataloguesReady))
    .plugin((app) => liveRoutes(app, options, ports, servicesOf))
    .plugin((app) => fileRoutes(app, ports, servicesOf))
    // A body past 100 KiB is refused (413) before it is read, for /graphql
    // below: a query is a few kilobytes (alxia's production guide, "Cap the body").
    .bodyLimit(BODY_LIMIT)
    .plugin((app) => agentRoutes(app, options, ports, servicesOf))
    .plugin((app) => graphqlRoute(app, ports.auth, servicesOf))
    .onStop(async () => {
      // The runs end first (FAILED `INTERRUPTED`, written before the
      // database closes); the open streams have ended with the shutdown.
      await ports.runtime.abortAll();
      await closeDatabases();
      await redis?.close();
    });
  // `servicesOf` stays reachable for the background jobs started by
  // src/server.ts, which act as a member (the scheduled messages).
  return Object.assign(built, { servicesOf });
}

// The app the server runs.
export const app = createApp();

export type App = typeof app;
