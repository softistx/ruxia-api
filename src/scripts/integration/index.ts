// The dynamic `import()`s below are deliberate: a bad argument is refused
// before anything of the application (its env, its database) is loaded.
import "reflect-metadata";
import { GraphQLError } from "graphql";
import { InvalidArguments } from "../operator.errors";
import { parseArgs, usage } from "./args";

// `bun run integration:create-app|create-key|revoke-key …`. Exit 0 done or
// --help; 1 refused; 2 bad arguments. `create-key` prints the key alone on
// stdout; nothing secret is logged.
let code = 0;
let close: (() => Promise<void>) | undefined;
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
    const { runCommand } = await import("./run");
    for (const line of await runCommand(service, parsed.run)) console.log(line);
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
await close?.();
process.exit(code);
