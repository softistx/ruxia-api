import {
  type IntegrationScope,
  integrationScopes,
} from "../../modules/integration/integration.model";
import { InvalidArguments } from "../operator.errors";

export const usage = `Usage:
  bun run integration:create-app <name> <scope>...      scopes: ${integrationScopes.join(", ")}
  bun run integration:create-key <appId> [scope]...     prints the key once
  bun run integration:set-client <appId> <clientId|->   links the app's Clavix client ("-" clears it)
  bun run integration:revoke-key <keyId>                revokes a key now
  bun run integration:set-webhook <appId> <https-url>   sets the webhook address;
                                                        prints the secret alone when made
  bun run integration:remove-webhook <appId>            removes the address and the secret
  bun run integration:rotate-webhook-secret <appId>     prints the new secret alone
  bun run integration:test-webhook <appId>              queues a ping; prints its delivery id and status

In the built image: bun dist/scripts/integration.js <command> ...

The key is rx_<keyId>_<secret>: it is a secret, shown once on the operator's
terminal (stdout), never stored (only its SHA-256 is) and never logged.
A webhook secret is the same: stdout carries it alone (pipe it into a secret
file); notes go to stderr. \`set-webhook\` keeps the secret an app already has
and prints nothing on stdout then.`;

export type Command =
  | { command: "create-app"; name: string; scopes: IntegrationScope[] }
  | { command: "create-key"; appId: string; scopes: IntegrationScope[] }
  | { command: "revoke-key"; keyId: string }
  | { command: "set-client"; appId: string; clientId: string | null }
  | { command: "set-webhook"; appId: string; url: string }
  | {
      command: "remove-webhook" | "rotate-webhook-secret" | "test-webhook";
      appId: string;
    };

const isScope = (v: string): v is IntegrationScope =>
  (integrationScopes as readonly string[]).includes(v);

function scopesOf(values: readonly string[]) {
  const bad = values.find((v) => !isScope(v));
  if (bad !== undefined) throw new InvalidArguments(`unknown scope ${bad}`);
  return values as IntegrationScope[];
}

// The arguments are checked before anything of the application is loaded.
export function parseArgs(argv: readonly string[]) {
  const [command, ...rest] = argv;
  if (command === "--help" || command === "-h") return { help: true as const };
  const flag = rest.find((a) => a !== "-" && a.startsWith("-"));
  if (flag !== undefined) throw new InvalidArguments(`unknown option ${flag}`);
  const [first, ...more] = rest;
  switch (command) {
    case "create-app": {
      if (first === undefined || first.trim() === "" || first.length > 80) {
        throw new InvalidArguments("an app name of 1 to 80 characters");
      }
      if (more.length === 0) throw new InvalidArguments("at least one scope");
      return {
        help: false as const,
        run: {
          command,
          name: first.trim(),
          scopes: scopesOf(more),
        } satisfies Command,
      };
    }
    case "create-key": {
      if (first === undefined) throw new InvalidArguments("an app id");
      return {
        help: false as const,
        run: {
          command,
          appId: first,
          scopes: scopesOf(more),
        } satisfies Command,
      };
    }
    case "revoke-key": {
      if (first === undefined || more.length > 0) {
        throw new InvalidArguments("exactly one key id");
      }
      if (!/^[0-9a-f]{16}$/.test(first)) {
        throw new InvalidArguments("a key id is 16 hex characters");
      }
      return {
        help: false as const,
        run: { command, keyId: first } satisfies Command,
      };
    }
    case "set-client": {
      if (first === undefined || more.length !== 1) {
        throw new InvalidArguments("an app id and a client id (or - to clear)");
      }
      const clientId = more[0] as string;
      return {
        help: false as const,
        run: {
          command,
          appId: first,
          clientId: clientId === "-" ? null : clientId,
        } satisfies Command,
      };
    }
    case "set-webhook": {
      if (first === undefined || more.length !== 1) {
        throw new InvalidArguments("an app id and one https address");
      }
      return {
        help: false as const,
        run: {
          command,
          appId: first,
          url: more[0] as string,
        } satisfies Command,
      };
    }
    case "remove-webhook":
    case "rotate-webhook-secret":
    case "test-webhook": {
      if (first === undefined || more.length > 0) {
        throw new InvalidArguments("exactly one app id");
      }
      return {
        help: false as const,
        run: { command, appId: first } satisfies Command,
      };
    }
    default:
      throw new InvalidArguments(
        "a command: create-app, create-key, revoke-key, set-client, set-webhook, remove-webhook, rotate-webhook-secret or test-webhook",
      );
  }
}
