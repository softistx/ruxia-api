// The dynamic `import()`s below are deliberate: a bad argument is refused
// before anything of the application (its env, its database) is loaded.
import "reflect-metadata";
import { GraphQLError } from "graphql";
import { InvalidArguments } from "../operator.errors";
import { parseArgs, usage } from "./args";

// `bun run integration:<command> …`. Exit 0 done or
// --help; 1 refused; 2 bad arguments. `create-key` prints the key alone on
// stdout; a webhook secret too (alone); nothing secret is logged.
let code = 0;
let close: (() => Promise<void>) | undefined;
let closeRedis: (() => Promise<void>) | undefined;
try {
  const parsed = parseArgs(Bun.argv.slice(2));
  if (parsed.help) {
    console.log(usage);
  } else {
    const db = await import("../../config/db");
    close = db.closeDatabases;
    const { IntegrationService } = await import(
      "../../modules/integration/integration.service"
    );
    const { unthrottled } = await import("../../limits/ports");
    const service = new IntegrationService({
      mongo: db.appMongo,
      limit: unthrottled.integrations,
      now: () => new Date(),
    });
    const { IntegrationWebhookService } = await import(
      "../../modules/integration/integration.webhook.service"
    );
    const { WebhookPublisher } = await import(
      "../../modules/integration/integration.webhook.publisher"
    );
    const webhookConfig = await import("../../config/webhooks");
    const { redis } = await import("../../config/redis");
    closeRedis = redis?.close;
    const now = () => new Date();
    // The real queue: the running API's worker delivers what a ping queues.
    const webhooks = new IntegrationWebhookService({
      mongo: db.appMongo,
      sealer: webhookConfig.serverWebhookSealer,
      dev: webhookConfig.serverWebhookDev,
      now,
      events: new WebhookPublisher({
        mongo: db.appMongo,
        queue: webhookConfig.serverWebhookQueue,
        now,
        log: (message) => console.warn(message),
      }),
    });
    const { runCommand } = await import("./run");
    const { out, err } = await runCommand(service, webhooks, parsed.run);
    for (const line of err) console.error(line);
    for (const line of out) console.log(line);
  }
} catch (error) {
  if (error instanceof InvalidArguments) {
    console.error(`${error.code}: ${error.message}\n\n${usage}`);
    code = 2;
  } else if (error instanceof GraphQLError) {
    console.error(`${error.message} (${error.extensions["code"]})`);
    code = 1;
  } else {
    console.error(error instanceof Error ? error.message : error);
    code = 1;
  }
}
await closeRedis?.();
await close?.();
process.exit(code);
