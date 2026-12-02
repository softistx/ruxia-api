import DataLoader from "dataloader";
import { appMongo } from "../../config/db";
import { TeamDefaults } from "../admin";
import type { PersonasService } from "../personas";
import { DocumentsService, ProjectsService } from "../projects";

import { type ServiceDeps, statusWarning } from "./deps";

// The projects and their documents, for a request.
export function projectsSide(deps: ServiceDeps) {
  const teamDefaults = new TeamDefaults(appMongo);
  const projects = new ProjectsService(
    appMongo,
    deps.viewer,
    deps.now,
    teamDefaults.restoreWindowMs,
  );
  const documents = new DocumentsService(
    appMongo,
    projects,
    deps.media,
    deps.vectors,
    deps.indexQueue,
    deps.viewer,
    (message) => statusWarning("documents", message),
  );
  return { projects, documents };
}

// What a project shows of its documents and personas, one read for a list of
// projects.
export function projectLoaders(
  documents: DocumentsService,
  personas: PersonasService,
) {
  return {
    documents: new DataLoader((ids: readonly string[]) =>
      documents.ofProjects(ids),
    ),
    personaIds: new DataLoader((ids: readonly string[]) =>
      personas.boundToAll(ids),
    ),
  };
}
