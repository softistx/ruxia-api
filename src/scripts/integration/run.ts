import type { IntegrationService } from "../../modules/integration/integration.service";
import type { IntegrationWebhookService } from "../../modules/integration/integration.webhook.service";
import type { Command } from "./args";

export type Output = { out: string[]; err: string[] };

// Runs one command; answers the lines for stdout and for stderr. The only
// secrets ever answered are the key of `create-key` and a webhook secret
// (`set-webhook` when made, `rotate-webhook-secret`), each alone on stdout.
export async function runCommand(
  service: Pick<
    IntegrationService,
    "createApp" | "createKey" | "revokeByKeyId" | "setClavixClient"
  >,
  webhooks: Pick<IntegrationWebhookService, "set" | "rotate" | "test">,
  run: Command,
): Promise<Output> {
  switch (run.command) {
    case "create-app": {
      const app = await service.createApp(run.name, run.scopes);
      return {
        out: [`app ${String(app._id)} (${app.name}): ${app.scopes.join(", ")}`],
        err: [],
      };
    }
    case "create-key": {
      const made = await service.createKey(
        run.appId,
        run.scopes.length === 0 ? undefined : run.scopes,
      );
      return { out: [made.key], err: [] };
    }
    case "revoke-key": {
      const key = await service.revokeByKeyId(run.keyId);
      return { out: [`key ${key.keyId} revoked`], err: [] };
    }
    case "set-client": {
      const app = await service.setClavixClient(run.appId, run.clientId);
      return {
        out: [
          app.clavixClientId === null
            ? `app ${run.appId}: no Clavix client linked`
            : `app ${run.appId}: Clavix client ${app.clavixClientId} linked`,
        ],
        err: [],
      };
    }
    case "set-webhook": {
      const { secret } = await webhooks.set(run.appId, run.url);
      return secret === null
        ? {
            out: [],
            err: [
              `webhook address set; the app's secret is kept (rotate-webhook-secret makes a new one)`,
            ],
          }
        : { out: [secret], err: [] };
    }
    case "remove-webhook":
      await webhooks.set(run.appId, null);
      return { out: [`webhook of app ${run.appId} removed`], err: [] };
    case "rotate-webhook-secret": {
      const { secret } = await webhooks.rotate(run.appId);
      return { out: [secret], err: [] };
    }
    case "test-webhook": {
      const delivery = await webhooks.test(run.appId);
      return {
        out: [`delivery ${String(delivery._id)}: ${delivery.status}`],
        err: [],
      };
    }
  }
}
