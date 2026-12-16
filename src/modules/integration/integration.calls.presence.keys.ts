import type { RelayPublicKey } from "@softistx/wavix-server";

// The relay's events public key(s) from `WAVIX_RELAY_EVENTS_KEYS`: the
// base64url `x` of one Ed25519 key, or `kid:x` entries separated by commas
// (several during a rotation). Unset or blank is no key: every event is
// refused. A malformed entry stops the start rather than be skipped.
export function relayEventKeysOf(value: string | undefined): RelayPublicKey[] {
  if (value === undefined || value.trim() === "") return [];
  return value.split(",").map((entry) => {
    const [first, second, ...rest] = entry.trim().split(":");
    const x = second ?? first;
    const kid = second === undefined ? undefined : first;
    if (rest.length > 0 || !x || !/^[A-Za-z0-9_-]{43}$/.test(x)) {
      throw new Error("WAVIX_RELAY_EVENTS_KEYS: not a base64url Ed25519 key");
    }
    if (kid !== undefined && kid === "") {
      throw new Error("WAVIX_RELAY_EVENTS_KEYS: an empty key id");
    }
    return kid === undefined ? x : { kid, x };
  });
}
