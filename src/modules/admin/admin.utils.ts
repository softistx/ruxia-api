import type { Resolvers } from "@/generated/graphql/resolvers";
import type { Context } from "../../http/context";
import { AUDITED_MUTATIONS, type AuditTarget } from "./admin.rules";

const idOf = (value: unknown): string | null => {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return null;
  return String(value);
};

// The id an audit entry names: an argument, a field of the result, or none.
export function targetOf(
  target: AuditTarget,
  args: unknown,
  result: unknown,
): string | null {
  if ("arg" in target) {
    return idOf((args as Record<string, unknown> | undefined)?.[target.arg]);
  }
  if ("result" in target) {
    return idOf((result as Record<string, unknown> | null)?.[target.result]);
  }
  return null;
}

type Field = (
  parent: unknown,
  args: unknown,
  ctx: Context,
  info: unknown,
) => unknown;

// The resolvers with every administrator mutation recording its audit entry
// once it succeeded: the resolver's own guard (always first) refused anyone
// else, and a refused or failed call writes nothing. A mutation whose entry
// cannot be written fails after its effect, which the administrator may repeat
// (every one is idempotent or refused as already done).
export function auditedResolvers(base: Resolvers): Resolvers {
  const mutation = { ...(base.Mutation ?? {}) } as Record<string, Field>;
  for (const [name, target] of Object.entries(AUDITED_MUTATIONS)) {
    const inner = mutation[name];
    if (inner === undefined) {
      throw new Error(`admin: no mutation ${name} to audit`);
    }
    mutation[name] = async (parent, args, ctx, info) => {
      const result = await inner(parent, args, ctx, info);
      await ctx.services.audit.record(name, targetOf(target, args, result));
      return result;
    };
  }
  return { ...base, Mutation: mutation } as Resolvers;
}
