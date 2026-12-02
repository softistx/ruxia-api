import { describe, expect, test } from "bun:test";
import {
  artifactNotFound,
  codes,
  tooManyArtifacts,
  tooManyVersions,
} from "./artifacts.errors";

describe("artifacts errors", () => {
  test("not-found is a 404", () => {
    const error = artifactNotFound();
    expect(error.extensions["code"]).toBe("artifacts.errors.not-found");
    expect(error.extensions["http"]).toEqual({ status: 404 });
  });

  test("the caps are 409s carrying their bound", () => {
    const artifacts = tooManyArtifacts();
    expect(artifacts.extensions["code"]).toBe("artifacts.errors.too-many");
    expect(artifacts.extensions["http"]).toEqual({ status: 409 });
    expect(artifacts.extensions["params"]).toEqual({ max: 50 });
    const versions = tooManyVersions();
    expect(versions.extensions["code"]).toBe(
      "artifacts.errors.too-many-versions",
    );
    expect(versions.extensions["params"]).toEqual({ max: 50 });
  });

  test("declares its three codes", () => {
    expect([...codes]).toEqual([
      "artifacts.errors.not-found",
      "artifacts.errors.too-many",
      "artifacts.errors.too-many-versions",
    ]);
  });
});
