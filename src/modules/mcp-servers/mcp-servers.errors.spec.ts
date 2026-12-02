import { describe, expect, test } from "bun:test";
import {
  codes,
  serverNotFound,
  slugTaken,
  tooManyServers,
  versionConflict,
} from "./mcp-servers.errors";

describe("mcp-servers errors", () => {
  test("not found is 404, the state refusals 409", () => {
    expect(serverNotFound().extensions["http"]).toEqual({ status: 404 });
    expect(versionConflict().extensions["http"]).toEqual({ status: 409 });
    expect(slugTaken().extensions["http"]).toEqual({ status: 409 });
  });

  test("the slug conflict names its field and the quota its maximum", () => {
    expect(slugTaken().extensions["field"]).toBe("slug");
    expect(tooManyServers().extensions["params"]).toEqual({ max: 100 });
  });

  test("every code is listed", () => {
    expect(codes).toEqual([
      "mcp-servers.errors.not-found",
      "mcp-servers.errors.slug-taken",
      "mcp-servers.errors.version-conflict",
      "mcp-servers.errors.address-refused",
      "mcp-servers.errors.header-not-allowed",
      "mcp-servers.errors.too-many",
    ]);
  });
});
