import { describe, expect, test } from "bun:test";
import {
  adultNotConfirmed,
  codes,
  draftFailed,
  draftUnavailable,
  galleryFull,
  galleryItemNotFound,
  invalidCursor,
  matureAgeRequired,
  matureModelFiltered,
  matureNotAllowed,
  maturePlayMode,
  minorContent,
  modelUnavailable,
  modelUsageMismatch,
  notFound,
  notOwner,
  tooManyDrafts,
  versionConflict,
} from "./personas.errors";

describe("personas errors", () => {
  test("each refusal has its code and status", () => {
    const refusals = [
      [notFound(), "not-found", 404],
      [notOwner(), "not-owner", 403],
      [modelUnavailable(), "model-unavailable", 409],
      [versionConflict(), "version-conflict", 409],
      [invalidCursor(), "invalid-cursor", 400],
      [matureAgeRequired(), "mature-age-required", 422],
      [matureNotAllowed(), "mature-not-allowed", 403],
      [adultNotConfirmed(), "adult-not-confirmed", 403],
      [matureModelFiltered(), "mature-model-filtered", 409],
      [modelUsageMismatch(), "model-usage-mismatch", 409],
      [maturePlayMode(), "mature-play-mode", 403],
      [minorContent(), "minor-content", 422],
      [galleryFull(), "gallery-full", 409],
      [galleryItemNotFound(), "gallery-item-not-found", 404],
      [tooManyDrafts(61), "too-many-drafts", 429],
      [draftUnavailable(), "draft-unavailable", 503],
      [draftFailed(), "draft-failed", 502],
    ] as const;
    for (const [error, slug, status] of refusals) {
      expect(error.extensions["code"]).toBe(`personas.errors.${slug}`);
      expect(error.extensions["http"]).toEqual({ status });
    }
  });

  test("a model that does not serve the type names the field", () => {
    expect(modelUsageMismatch().extensions["field"]).toBe("defaultModelId");
  });

  test("a refused model names the field", () => {
    expect(modelUnavailable().extensions["field"]).toBe("defaultModelId");
  });

  test("the age and model refusals name their field", () => {
    expect(matureAgeRequired().extensions["field"]).toBe("age");
    expect(matureModelFiltered().extensions["field"]).toBe("defaultModelId");
  });

  test("the inventory names all twenty-one", () => {
    expect(codes).toHaveLength(21);
  });
});
