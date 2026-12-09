import {
  type IntegrationScope,
  integrationScopes,
} from "../../modules/integration/integration.model";
import { InvalidArguments } from "../operator.errors";

export const usage = `Usage:
  bun run integration:create-app <name> <scope>...      scopes: ${integrationScopes.join(", ")}
  bun run integration:create-key <appId> [scope]...     prints the key once
  bun run integration:revoke-key <keyId>                revokes a key now

The key is rx_<keyId>_<secret>: it is a secret, shown once on the operator's
terminal (stdout), never stored (only its SHA-256 is) and never logged.`;

export type Command =
  | { command: "create-app"; name: string; scopes: IntegrationScope[] }
  | { command: "create-key"; appId: string; scopes: IntegrationScope[] }
  | { command: "revoke-key"; keyId: string };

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
  const flag = rest.find((a) => a.startsWith("-"));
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
    default:
      throw new InvalidArguments(
        "a command: create-app, create-key or revoke-key",
      );
  }
}
