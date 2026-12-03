export interface OllamaAccess {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}

// A fetch that adds the Cloudflare Access service-token headers to the
// requests sent to the Ollama server's origin, and to no other: the Ollama
// server sits behind a Cloudflare Tunnel and Access. Headers a request
// already carries are kept, whether the input is a string, a URL or a
// Request. The secret is only ever placed in a header, never logged.
export function accessFetch(
  access: OllamaAccess,
  base: typeof fetch = fetch,
): typeof fetch {
  const origin = new URL(access.baseUrl).origin;
  const wrapped = (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (new URL(url).origin !== origin) return base(input, init);
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    headers.set("CF-Access-Client-Id", access.clientId);
    headers.set("CF-Access-Client-Secret", access.clientSecret);
    // Manual: a redirect (a Cloudflare login) never carries the credentials.
    return base(input, { ...init, headers, redirect: "manual" });
  };
  return wrapped as typeof fetch;
}

// The server's: the access fetch when the base URL and both credentials are
// set, else undefined (the plain global fetch applies).
export function ollamaAccessFetch(
  values: {
    baseUrl: string | undefined;
    clientId: string | undefined;
    clientSecret: string | undefined;
  },
  base: typeof fetch = fetch,
): typeof fetch | undefined {
  const { baseUrl, clientId, clientSecret } = values;
  if (
    baseUrl === undefined ||
    clientId === undefined ||
    clientSecret === undefined
  ) {
    return undefined;
  }
  return accessFetch({ baseUrl, clientId, clientSecret }, base);
}
