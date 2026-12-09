import type { IntegrationService } from "../../modules/integration/integration.service";
import type { Command } from "./args";

// Runs one command; answers the lines for stdout. The only secret ever
// answered is the key of `create-key`, once.
export async function runCommand(
  service: Pick<
    IntegrationService,
    "createApp" | "createKey" | "revokeByKeyId"
  >,
  run: Command,
): Promise<string[]> {
  if (run.command === "create-app") {
    const app = await service.createApp(run.name, run.scopes);
    return [`app ${String(app._id)} (${app.name}): ${app.scopes.join(", ")}`];
  }
  if (run.command === "create-key") {
    const made = await service.createKey(
      run.appId,
      run.scopes.length === 0 ? undefined : run.scopes,
    );
    return [made.key];
  }
  const key = await service.revokeByKeyId(run.keyId);
  return [`key ${key.keyId} revoked`];
}
