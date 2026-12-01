import { MiB } from "../../shared/sizes";
import {
  type Speaker,
  type Transcriber,
  VoiceTimeout,
  VoiceUnavailable,
} from "./voice.integrity";
import { familyOf, type Voice } from "./voice.rules";
import { boundedBytes } from "./voice.utils";

// Calls to the two voice servers, which are services of the deploy's own
// network at a URL the operator sets (`WHISPER_URL`, `PIPER_URL`), never a
// member's. They are still held to what the MCP connector is held to: a wait
// for the headers, no redirect followed, a bounded body, and nothing the server
// says reaches an error or a log.
export const HEADERS_MS = 30_000;
// A transcription of a long clip on a CPU takes a while.
export const TRANSCRIBE_MS = 120_000;
export const MAX_JSON_BYTES = 1 * MiB;
// The longest audio streamed back (a few minutes of 22 kHz speech).
export const MAX_AUDIO_BYTES = 50 * MiB;
// The longest the audio may take to arrive, once it begins.
export const AUDIO_STREAM_MS = 120_000;
// How long the list of voices is remembered.
export const VOICES_TTL_MS = 5 * 60 * 1000;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type ClientOptions = {
  baseUrl: string;
  // The specs' seam, the real `fetch` in production.
  fetch?: Fetch;
  now?: () => number;
};

// One request: the headers within `ms`, the caller's signal honoured, no
// redirect, and any failure (a throw, a status that is not 2xx) is
// `VoiceUnavailable`.
async function call(
  fetcher: Fetch,
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  ms: number,
) {
  let response: Response;
  // The deadline covers the wait for the headers only: the body (audio) streams
  // under the caller's signal and its own cap.
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), ms);
  try {
    response = await fetcher(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([signal, waiting.signal]),
    });
  } catch {
    if (waiting.signal.aborted && !signal.aborted) throw new VoiceTimeout();
    throw new VoiceUnavailable("the server did not answer");
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new VoiceUnavailable(`the server answered ${response.status}`);
  }
  return response;
}

// A body read up to `limit` bytes; more is a refusal and the stream is closed.
async function boundedText(response: Response, limit: number) {
  if (response.body === null) return "";
  let bytes: Uint8Array | undefined;
  try {
    bytes = await boundedBytes(response.body, limit);
  } catch {
    throw new VoiceUnavailable("the answer was cut");
  }
  if (bytes === undefined)
    throw new VoiceUnavailable("the answer is too large");
  return new TextDecoder().decode(bytes);
}

async function jsonOf(response: Response) {
  const text = await boundedText(response, MAX_JSON_BYTES);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new VoiceUnavailable("the answer is not JSON");
  }
}

const join = (baseUrl: string, path: string) =>
  `${baseUrl.replace(/\/+$/, "")}${path}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The Whisper server of `WHISPER_URL`: faster-whisper behind the OpenAI-shaped
// `POST /v1/audio/transcriptions` (multipart: `file`, `model`,
// `response_format=verbose_json`, an optional `language`), answering `{ text,
// language, duration }`.
export function whisperTranscriber(
  options: ClientOptions & { model: string; transcribeMs?: number },
): Transcriber {
  const fetcher = options.fetch ?? fetch;
  return {
    async transcribe(audio, signal) {
      const form = new FormData();
      form.set(
        "file",
        new Blob([audio.bytes as Uint8Array<ArrayBuffer>], {
          type: audio.type,
        }),
        "clip",
      );
      form.set("model", options.model);
      form.set("response_format", "verbose_json");
      if (audio.language !== undefined) form.set("language", audio.language);
      const response = await call(
        fetcher,
        join(options.baseUrl, "/v1/audio/transcriptions"),
        { method: "POST", body: form },
        signal,
        options.transcribeMs ?? TRANSCRIBE_MS,
      );
      const body = await jsonOf(response);
      if (
        !isRecord(body) ||
        typeof body["text"] !== "string" ||
        typeof body["duration"] !== "number"
      ) {
        throw new VoiceUnavailable("the answer has no text");
      }
      const language = body["language"];
      return {
        text: body["text"].trim(),
        language: typeof language === "string" ? familyOf(language) : null,
        durationSeconds: body["duration"],
      };
    },
  };
}

// The voices a Piper server lists at `GET /voices`: an object keyed by the
// voice's id, each with its `language` (`{ code: "fr_FR", family: "fr" }`) and
// `quality`. A voice with no id or language is left out.
export function voicesOf(body: unknown): Voice[] {
  if (!isRecord(body)) return [];
  return Object.entries(body).flatMap(([id, info]) => {
    if (!isRecord(info) || !isRecord(info["language"])) return [];
    const code = info["language"]["code"];
    const family = info["language"]["family"];
    const locale = typeof code === "string" ? code : "";
    const language = familyOf(typeof family === "string" ? family : locale);
    if (language === "" || id.length > 100) return [];
    const quality = info["quality"];
    return [
      {
        id,
        language,
        locale,
        quality: typeof quality === "string" ? quality : null,
      },
    ];
  });
}

// The audio stream, cut off with an error once it passes `limit` bytes or
// `ms` since it began, so a server that does not stop (or stalls) cannot hold
// the response open.
export function capped(
  source: ReadableStream<Uint8Array>,
  limit: number,
  ms: number,
) {
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start(controller) {
        timer = setTimeout(() => {
          try {
            controller.error(new VoiceUnavailable("the audio took too long"));
          } catch {
            // already closed
          }
        }, ms);
        // A stream the reader cancelled leaves nothing waiting on the timer.
        timer.unref();
      },
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > limit) {
          clearTimeout(timer);
          controller.error(new VoiceUnavailable("the audio is too large"));
          return;
        }
        controller.enqueue(chunk);
      },
      flush() {
        clearTimeout(timer);
      },
    }),
  );
}

// The Piper server of `PIPER_URL` (`python -m piper.http_server`): `GET
// /voices` lists the installed voices, `POST /` with `{ text, voice }` answers
// the audio (WAV). The list is remembered for five minutes.
export function piperSpeaker(options: ClientOptions): Speaker {
  const fetcher = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  let remembered: { voices: Voice[]; at: number } | undefined;
  return {
    async voices(signal) {
      if (remembered !== undefined && now() - remembered.at < VOICES_TTL_MS) {
        return remembered.voices;
      }
      const response = await call(
        fetcher,
        join(options.baseUrl, "/voices"),
        { method: "GET" },
        signal,
        HEADERS_MS,
      );
      const voices = voicesOf(await jsonOf(response));
      if (voices.length > 0) remembered = { voices, at: now() };
      return voices;
    },
    async speak(input, signal) {
      const response = await call(
        fetcher,
        join(options.baseUrl, "/"),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: input.text, voice: input.voice }),
        },
        signal,
        HEADERS_MS,
      );
      const type = response.headers.get("content-type")?.split(";")[0]?.trim();
      if (
        response.body === null ||
        type === undefined ||
        !type.startsWith("audio/")
      ) {
        await response.body?.cancel().catch(() => {});
        throw new VoiceUnavailable("the answer is not audio");
      }
      return {
        stream: capped(response.body, MAX_AUDIO_BYTES, AUDIO_STREAM_MS),
        type,
      };
    },
  };
}
