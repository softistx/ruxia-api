import { describe, expect, test } from "bun:test";
import {
  createIssues,
  isMcpToolName,
  toolPrefix,
  uniqueNames,
  updateIssues,
} from "./mcp-servers.rules";

const policy = { allowedHosts: [] };
const base = {
  name: "Docs",
  slug: "docs",
  url: "https://mcp.example.com/mcp",
};
const paths = (issues: { path: string }[]) => issues.map((i) => i.path);

describe("createIssues", () => {
  test("a valid input has no issue", () => {
    expect(createIssues(base, policy)).toEqual([]);
  });

  test.each(["D", "a", "1docs", "has-dash", "toolongslug123"])(
    "refuses the slug %s",
    (slug) => {
      expect(paths(createIssues({ ...base, slug }, policy))).toEqual(["slug"]);
    },
  );

  test("refuses a private url with its own code", () => {
    const issues = createIssues({ ...base, url: "https://10.0.0.1" }, policy);
    expect(issues).toEqual([
      { path: "url", code: "mcp-servers.errors.address-refused" },
    ]);
  });

  test("an allow-listed host passes", () => {
    const allowed = { allowedHosts: ["10.0.0.1"] };
    expect(createIssues({ ...base, url: "http://10.0.0.1" }, allowed)).toEqual(
      [],
    );
  });

  test("refuses a header the transport needs", () => {
    const issues = createIssues(
      { ...base, authHeader: { name: "Content-Type", value: "x" } },
      policy,
    );
    expect(issues).toEqual([
      {
        path: "authHeader.name",
        code: "mcp-servers.errors.header-not-allowed",
      },
    ]);
  });

  test("refuses a header name with a space and a value with a newline", () => {
    const issues = createIssues(
      { ...base, authHeader: { name: "Bad Name", value: "a\nb" } },
      policy,
    );
    expect(paths(issues)).toEqual(["authHeader.name", "authHeader.value"]);
  });

  test("the default header name is checked as Authorization", () => {
    expect(
      createIssues({ ...base, authHeader: { value: "Bearer x" } }, policy),
    ).toEqual([]);
  });

  test("refuses an allow-list name that is malformed or too long", () => {
    const issues = createIssues(
      { ...base, allowList: ["ok_name", "bad name", "x".repeat(48)] },
      policy,
    );
    expect(issues).toEqual([
      { path: "allowList.1", code: "validation.errors.invalid" },
      {
        path: "allowList.2",
        code: "validation.errors.too-long",
        params: { max: 47 },
      },
    ]);
  });
});

describe("updateIssues", () => {
  test("a null name or url is required", () => {
    expect(paths(updateIssues({ name: null, url: null }, policy))).toEqual([
      "name",
      "url",
    ]);
  });

  test("a blank name is required", () => {
    expect(paths(updateIssues({ name: "  " }, policy))).toEqual(["name"]);
  });

  test("a header and clearAuthHeader together are invalid", () => {
    const issues = updateIssues(
      { authHeader: { value: "x" }, clearAuthHeader: true },
      policy,
    );
    expect(paths(issues)).toEqual(["clearAuthHeader"]);
  });

  test("an empty patch has no issue", () => {
    expect(updateIssues({}, policy)).toEqual([]);
  });
});

describe("names", () => {
  test("the prefix and its test", () => {
    expect(toolPrefix("docs")).toBe("mcp_docs_");
    expect(isMcpToolName("mcp_docs_search")).toBe(true);
    expect(isMcpToolName("memory_save")).toBe(false);
  });

  test("uniqueNames keeps the first of each, in order", () => {
    expect(uniqueNames(["b", "a", "b", "c", "a"])).toEqual(["b", "a", "c"]);
  });
});
