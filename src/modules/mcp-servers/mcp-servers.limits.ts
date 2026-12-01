// What the module bounds (spec 4.9). An allow-list name is at most 47 characters
// (see the rules), so the prefixed name stays within 64.
export const MAX_SERVERS = 100;

// Time and size limits (spec 4.9): the connect and list of a run, the admin's
// test, the wait for a response's headers, the body, and a confirmed call.
export const CONNECT_MS = 5000;
export const TEST_MS = 10000;
export const HEADERS_MS = 15000;
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
export const CONFIRM_TIMEOUT_MS = 30000;
