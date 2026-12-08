import type {
  CreateMessageTemplateInput,
  UpdateMessageTemplateInput,
} from "../../generated/graphql/resolvers";
import { type FieldIssue, required } from "../../shared/errors";

const keptFields = ["name", "body", "visibility"] as const;

// A placeholder is `{name}`: a letter or underscore, then letters, digits,
// underscores or hyphens, up to 40 characters. Anything else between braces is
// plain text.
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_-]{0,39})\}/g;

// The distinct variable names of a body, in order of first appearance.
export function variablesOf(body: string): string[] {
  return [...new Set([...body.matchAll(PLACEHOLDER)].map((m) => m[1] ?? ""))];
}

// The body with each placeholder replaced by its value, in one pass (a value
// that holds `{x}` is never expanded again). A placeholder with no value stays
// as written: `render` refuses before that can happen.
export const fill = (body: string, values: ReadonlyMap<string, string>) =>
  body.replace(PLACEHOLDER, (whole, name: string) => values.get(name) ?? whole);

// A blank name or body is refused as `required`.
function sharedIssues(input: {
  name?: string | null | undefined;
  body?: string | null | undefined;
}): FieldIssue[] {
  return (["name", "body"] as const)
    .filter((path) => {
      const value = input[path];
      return typeof value === "string" && value.trim() === "";
    })
    .map((path) => ({ path, code: "validation.errors.required" }));
}

export const createIssues = (input: CreateMessageTemplateInput) =>
  sharedIssues(input);

export const updateIssues = (input: UpdateMessageTemplateInput) => [
  ...required(input, keptFields),
  ...sharedIssues(input),
];

// The values of a render: each must name a variable of the body, none twice
// (the last one would silently win), and every variable needs one. A missing
// value is `required` on `values` (Assumed, not answered: refused rather than
// left blank, so a message never goes out with a hole in it).
export function renderIssues(
  variables: readonly string[],
  values: readonly { name: string; value: string }[],
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const given = new Set<string>();
  for (const [index, { name }] of values.entries()) {
    if (given.has(name)) {
      issues.push({
        path: `values.${index}.name`,
        code: "validation.errors.invalid",
      });
    }
    given.add(name);
  }
  for (const name of variables) {
    if (!given.has(name)) {
      issues.push({
        path: `values.${name}`,
        code: "validation.errors.required",
      });
    }
  }
  return issues;
}
