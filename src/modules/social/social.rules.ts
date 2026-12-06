import type { FieldIssue } from "../../shared/errors";

// The social rules: pure, no I/O (the handle's shape, the pair of a
// friendship, the delays). Everything a service decides on a clock takes the
// instant it is given.

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;
export const HANDLE_PATTERN = /^[a-z0-9_]{3,20}$/;
export const BIO_MAX = 160;
// A pseudo changes once per 30 days.
export const HANDLE_COOLDOWN_DAYS = 30;
// A friend link lives 7 days.
export const LINK_DAYS = 7;
// The members a page of friends or requests shows at most.
export const REQUESTS_CAP = 100;

const DAY_MS = 86_400_000;

// What a member typed as a pseudo, as stored: no `@`, lower case.
export const normalizeHandle = (raw: string) =>
  raw.trim().replace(/^@/, "").toLowerCase();

export const isHandle = (handle: string) => HANDLE_PATTERN.test(handle);

// The pseudo a name suggests: accents removed, anything else but letters and
// digits turned to `_`, cut to the longest pseudo and padded to the shortest.
export function handleFromName(name: string) {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, HANDLE_MAX);
  return base.length >= HANDLE_MIN ? base : `${base}membre`.slice(0, 12);
}

// The `n`th variant of a pseudo when it is taken: `ada`, `ada2`, `ada3`, ...
// (the base is cut to leave room for the digits).
export function variantOf(handle: string, n: number) {
  if (n <= 1) return handle;
  const digits = String(n);
  return `${handle.slice(0, HANDLE_MAX - digits.length)}${digits}`;
}

// The id of a friendship: the two member ids in order, so a pair has one
// document whoever asked.
export const pairKey = (a: string, b: string) =>
  a < b ? `${a}:${b}` : `${b}:${a}`;

// The id of a block: who blocks whom.
export const blockKey = (blocker: string, blocked: string) =>
  `${blocker}:${blocked}`;

// When the pseudo may change again; null when it never changed.
export function handleChangeableAt(changedAt: Date | null): Date | null {
  return changedAt === null
    ? null
    : new Date(changedAt.getTime() + HANDLE_COOLDOWN_DAYS * DAY_MS);
}

export function handleCanChange(changedAt: Date | null, now: Date) {
  const next = handleChangeableAt(changedAt);
  return next === null || next.getTime() <= now.getTime();
}

export const linkExpiry = (now: Date) =>
  new Date(now.getTime() + LINK_DAYS * DAY_MS);

// A member's use of their invitation quota.
export function quotaLeft(quota: number, used: number) {
  return Math.max(0, quota - used);
}

// Why a normalized pseudo is refused, on the field `handle` (none when fine).
export function handleIssues(handle: string): FieldIssue[] {
  if (handle === "") {
    return [{ path: "handle", code: "validation.errors.required" }];
  }
  if (handle.length < HANDLE_MIN) {
    return [
      {
        path: "handle",
        code: "validation.errors.too-short",
        params: { min: HANDLE_MIN },
      },
    ];
  }
  if (handle.length > HANDLE_MAX) {
    return [
      {
        path: "handle",
        code: "validation.errors.too-long",
        params: { max: HANDLE_MAX },
      },
    ];
  }
  return isHandle(handle)
    ? []
    : [{ path: "handle", code: "validation.errors.invalid" }];
}

// Why a bio is refused, on the field `bio`.
export function bioIssues(bio: string): FieldIssue[] {
  return bio.trim().length > BIO_MAX
    ? [
        {
          path: "bio",
          code: "validation.errors.too-long",
          params: { max: BIO_MAX },
        },
      ]
    : [];
}

// The whole days left before the pseudo may change (at least 1 while it waits).
export function daysLeft(until: Date, now: Date) {
  return Math.max(1, Math.ceil((until.getTime() - now.getTime()) / DAY_MS));
}
