import { NotFoundError, OptimisticLockError } from "@softistx/mongo";
import type { Viewer } from "../../../auth/viewer";
import type { AppMongo } from "../../../config/db";
import type {
  PersonaGalleryItemChanges,
  PersonaGalleryNewItemInput,
  PersonaMediaRole,
} from "../../../generated/graphql/resolvers";
import { invalidInput } from "../../../shared/errors";
import { MAX_GALLERY, type PersonaDocument } from "../models";
import {
  galleryFull,
  galleryItemNotFound,
  notFound,
  versionConflict,
} from "../personas.errors";
import type { AvatarClaims } from "../personas.integrity";
import {
  captionIssues,
  newItemsIssues,
  reorderIssues,
} from "../personas.rules";
import { clearedRoles, newGalleryItem, roleFields } from "../personas.utils";

// A persona the viewer owns (403 `not-owner` for a team one of someone
// else's): the personas service hands its own check in.
type OwnedPersona = (id: string) => Promise<PersonaDocument>;

// The gallery of a persona, for one request: the owner's alone to change. Every
// write names the version it read, so two writes racing on one gallery cannot
// both pass (a loser is `version-conflict`, and the twelve-picture cap holds).
// Files are never removed: a picture that leaves the gallery keeps its file.
export class GalleryService {
  constructor(
    private readonly mongo: Pick<AppMongo, "as">,
    private readonly avatars: AvatarClaims,
    private readonly viewer: Viewer | null,
    private readonly owned: OwnedPersona,
    private readonly newId: () => string,
  ) {}

  private get actor() {
    if (!this.viewer) throw new Error("personas: an operation needs a viewer");
    return this.viewer.id;
  }

  // Adds the batch at the end, all or nothing.
  async add(personaId: string, items: readonly PersonaGalleryNewItemInput[]) {
    const persona = await this.owned(personaId);
    const issues = [
      ...newItemsIssues(items, persona.gallery),
      ...(await this.unclaimed(items)),
    ];
    if (issues.length > 0) throw invalidInput(issues);
    if (persona.gallery.length + items.length > MAX_GALLERY) {
      throw galleryFull();
    }
    return this.write(persona, {
      gallery: [
        ...persona.gallery,
        ...items.map((item) => newGalleryItem(item, this.newId())),
      ],
    });
  }

  // Puts the pictures in `ids`' order: exactly the stored ones.
  async reorder(personaId: string, ids: readonly string[]) {
    const persona = await this.owned(personaId);
    const issues = reorderIssues(ids, persona.gallery);
    if (issues.length > 0) throw invalidInput(issues);
    const byId = new Map(persona.gallery.map((item) => [item.id, item]));
    return this.write(persona, {
      gallery: ids.flatMap((id) => byId.get(id) ?? []),
    });
  }

  // Changes the caption and/or the flag of one picture.
  async update(
    personaId: string,
    itemId: string,
    changes: PersonaGalleryItemChanges,
  ) {
    const persona = await this.owned(personaId);
    const issues = captionIssues(changes.caption);
    if (issues.length > 0) throw invalidInput(issues);
    const current = this.requireItem(persona, itemId);
    const next = {
      ...current,
      ...(typeof changes.caption === "string" && {
        caption: changes.caption.trim(),
      }),
      ...(typeof changes.sensitive === "boolean" && {
        sensitive: changes.sensitive,
      }),
    };
    // Nothing changes: the persona is returned as it is, its version kept.
    if (
      next.caption === current.caption &&
      next.sensitive === current.sensitive
    )
      return persona;
    return this.write(persona, {
      gallery: persona.gallery.map((item) =>
        item.id === itemId ? next : item,
      ),
    });
  }

  // Takes a picture out; a role that used its file is cleared.
  async remove(personaId: string, itemId: string) {
    const persona = await this.owned(personaId);
    const gone = this.requireItem(persona, itemId);
    return this.write(persona, {
      gallery: persona.gallery.filter((item) => item.id !== itemId),
      ...clearedRoles(persona, gone.key),
    });
  }

  // Points a role at a picture's file (no copy), or clears it with no id.
  async setRole(
    personaId: string,
    role: PersonaMediaRole,
    itemId: string | null | undefined,
  ) {
    const persona = await this.owned(personaId);
    const key = itemId ? this.requireItem(persona, itemId).key : null;
    return this.write(persona, { [roleFields[role]]: key });
  }

  private requireItem(persona: PersonaDocument, itemId: string) {
    const found = persona.gallery.find((item) => item.id === itemId);
    if (!found) throw galleryItemNotFound();
    return found;
  }

  // Every new key is a file the viewer uploaded: `items.<i>.key` otherwise.
  private async unclaimed(items: readonly PersonaGalleryNewItemInput[]) {
    const claimed = await Promise.all(
      items.map((item) => this.avatars.uploadedBy(this.actor, item.key)),
    );
    return items.flatMap((_, index) =>
      claimed[index]
        ? []
        : [
            {
              path: `items.${index}.key`,
              code: "validation.errors.invalid" as const,
            },
          ],
    );
  }

  // One write on the version that was read.
  private async write(
    persona: PersonaDocument,
    patch: Parameters<AppMongo["db"]["personas"]["update"]>[1],
  ) {
    try {
      return await this.mongo
        .as(this.actor)
        .db.personas.update(String(persona._id), {
          ...patch,
          version: persona.version,
        });
    } catch (error) {
      if (error instanceof OptimisticLockError) throw versionConflict();
      if (error instanceof NotFoundError) throw notFound();
      throw error;
    }
  }
}
