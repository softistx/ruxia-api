import { defineCodes } from "../../i18n/define-codes";
import { fail } from "../../shared/errors";
import { MAX_SERVERS } from "./mcp-servers.limits";

// The module's refusals (CONTEXT.md lists their codes). `not-found` covers a
// server that does not exist, is deleted, or (for a member) is disabled.
// `address-refused` and `header-not-allowed` are field codes (`url`,
// `authHeader.name`); `slug-taken` is the `slug` field's 409.
export const codes = defineCodes("mcp-servers", [
  "not-found",
  "slug-taken",
  "version-conflict",
  "address-refused",
  "header-not-allowed",
  "too-many",
]);

export const serverNotFound = () =>
  fail("mcp-servers.errors.not-found", { status: 404 });

export const versionConflict = () =>
  fail("mcp-servers.errors.version-conflict", { status: 409 });

export const tooManyServers = () =>
  fail("mcp-servers.errors.too-many", {
    status: 409,
    params: { max: MAX_SERVERS },
  });

// The `slug` is another server's, a deleted one included (the index is unique).
export const slugTaken = () =>
  fail("mcp-servers.errors.slug-taken", { status: 409, field: "slug" });
