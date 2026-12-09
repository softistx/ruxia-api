import { invalidNamespace, scopeDenied } from "./integration.errors";
import type { IntegrationScope } from "./integration.model";
import { isNamespace } from "./integration.rules";
import type { IntegrationViewer } from "./integration.service";

// The filter every integration record is read and written under: the
// caller's own app and a valid namespace. An app never names another app's id,
// so it can never reach another app's records; a malformed namespace is
// refused (400 `integration.errors.invalid-namespace`).
export function recordScope(viewer: IntegrationViewer, namespace: string) {
  if (!isNamespace(namespace)) throw invalidNamespace();
  return { appId: viewer.appId, namespace } as const;
}

// The viewer itself when it holds `scope`, else 403
// `integration.errors.scope-denied`.
export function ensureScope(
  viewer: IntegrationViewer,
  scope: IntegrationScope,
) {
  if (!viewer.scopes.includes(scope)) throw scopeDenied();
  return viewer;
}
