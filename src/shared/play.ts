// "Mode Play": the Play Store TWA hides mature personas and unfiltered models,
// and the API refuses them. The TWA's server side sends this header with the
// value `play` on every call; the PWA sends none. It narrows what a client may
// do, never widens it, so a client that omits it only gets the PWA's rights.
export const PLAY_HEADER = "x-ruxia-mode";

export const isPlayMode = (request: Pick<Request, "headers">): boolean =>
  request.headers.get(PLAY_HEADER)?.trim().toLowerCase() === "play";
