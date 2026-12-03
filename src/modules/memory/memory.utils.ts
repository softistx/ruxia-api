import type { MemoryKind as GraphqlKind } from "@/generated/graphql/resolvers";
import type { MemoryKind } from "./memory.model";

// The stored kind of a GraphQL `MemoryKind` (`FACT` or `MOMENT`), and the other
// way round; undefined stays undefined.
export function kindOf(kind: GraphqlKind): MemoryKind;
export function kindOf(
  kind: GraphqlKind | null | undefined,
): MemoryKind | undefined;
export function kindOf(
  kind: GraphqlKind | null | undefined,
): MemoryKind | undefined {
  if (kind === undefined || kind === null) return undefined;
  return kind === "MOMENT" ? "moment" : "fact";
}

export const graphqlKindOf = (kind: MemoryKind): GraphqlKind =>
  kind === "moment" ? "MOMENT" : "FACT";
