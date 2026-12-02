import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "../../auth/viewer";
import { Throttled } from "../../limits/ports";
import type { MessageDocument } from "../conversations/models";
import { VoiceUnavailable } from "./voice.integrity";
import type { Voice } from "./voice.rules";
import { SpeechService } from "./voice.speech.service";

const viewer = { id: "u1", locale: "fr" } as Viewer;
const refused = (code: string) => ({ extensions: { code } });
const voices: Voice[] = [
  { id: "en-a", language: "en", locale: "en_US", quality: null },
  { id: "fr-a", language: "fr", locale: "fr_FR", quality: null },
  { id: "fr-b", language: "fr", locale: "fr_FR", quality: null },
];

function kit(
  options: {
    message?: Partial<MessageDocument>;
    voiceId?: string | null;
    persona?: boolean;
    type?: "assistant" | "companion";
    roleplay?: boolean;
    voices?: Voice[] | Error;
    throttled?: boolean;
  } = {},
) {
  const spoken: { text: string; voice: string }[] = [];
  const asked: string[] = [];
  const message = {
    _id: new ObjectId(),
    conversationId: new ObjectId(),
    status: "complete",
    parts: [{ type: "text", text: "Bonjour" }],
    ...options.message,
  } as MessageDocument;
  // The conversations' own reads: `find` refuses what is not the member's,
  // `personaOf` answers the persona (null once it is not readable).
  const conversations = {
    find: async (id: string) => {
      asked.push(id);
      return { personaId: new ObjectId() } as never;
    },
    personaOf: async () =>
      options.persona === false || options.voiceId === undefined
        ? null
        : ({
            voiceId: options.voiceId,
            type: options.type ?? "assistant",
            roleplay: options.roleplay ?? false,
          } as never),
  };
  const service = new SpeechService(
    {
      conversations,
      messages: { find: async () => message },
      speaker: {
        voices: async () => {
          const listed = options.voices ?? voices;
          if (listed instanceof Error) throw listed;
          return listed;
        },
        speak: async (input) => {
          spoken.push(input);
          return { stream: new ReadableStream(), type: "audio/wav" };
        },
      },
      throttle: {
        speeches: () => async () => {
          if (options.throttled) throw new Throttled("speeches", 5);
        },
      },
    },
    viewer,
  );
  return { service, spoken, asked, message };
}

const signal = new AbortController().signal;

describe("SpeechService.speak", () => {
  test("reads the text with the persona's voice", async () => {
    const { service, spoken } = kit({ voiceId: "fr-b" });
    const speech = await service.speak("m1", signal);
    expect(speech.type).toBe("audio/wav");
    expect(spoken).toEqual([{ text: "Bonjour", voice: "fr-b" }]);
  });

  test("a roleplay persona's message is read as speech only", async () => {
    const parts = [
      { type: "text", text: "Salut *sourit* ((hm))\n**Marc :** Hey" },
    ] as never;
    for (const options of [
      { type: "companion" as const },
      { type: "assistant" as const, roleplay: true },
    ]) {
      const { service, spoken } = kit({
        voiceId: "fr-b",
        message: { parts },
        ...options,
      });
      await service.speak("m1", signal);
      expect(spoken).toEqual([{ text: "Salut\nHey", voice: "fr-b" }]);
    }
  });

  test("a plain assistant's asterisks are read as written", async () => {
    const { service, spoken } = kit({
      voiceId: "fr-b",
      message: { parts: [{ type: "text", text: "Salut *sourit*" }] as never },
    });
    await service.speak("m1", signal);
    expect(spoken[0]?.text).toBe("Salut *sourit*");
  });

  test("a message of actions only has nothing to say", async () => {
    const { service } = kit({
      voiceId: "fr-b",
      type: "companion",
      message: { parts: [{ type: "text", text: "*sourit*" }] as never },
    });
    await expect(service.speak("m", signal)).rejects.toMatchObject(
      refused("voice.errors.nothing-to-say"),
    );
  });

  test("the persona is read through the conversations' own service", async () => {
    const { service, asked, message } = kit({ voiceId: "fr-b" });
    await service.speak("m1", signal);
    expect(asked).toEqual([String(message.conversationId)]);
  });

  test("falls back to a voice of the member's language, then the first", async () => {
    const a = kit({ voiceId: null });
    await a.service.speak("m", signal);
    expect(a.spoken[0]?.voice).toBe("fr-a");
    const b = kit({
      voiceId: "gone",
      persona: false,
      voices: voices.slice(0, 1),
    });
    await b.service.speak("m", signal);
    expect(b.spoken[0]?.voice).toBe("en-a");
  });

  test("a message still streaming is not ready", async () => {
    const { service } = kit({ message: { status: "streaming" } });
    await expect(service.speak("m", signal)).rejects.toMatchObject(
      refused("voice.errors.message-not-ready"),
    );
  });

  test("a message with no text has nothing to say", async () => {
    const { service } = kit({
      message: { parts: [{ type: "reasoning", text: "hmm" }] as never },
    });
    await expect(service.speak("m", signal)).rejects.toMatchObject(
      refused("voice.errors.nothing-to-say"),
    );
  });

  test("a message past 5000 characters is refused, not cut", async () => {
    const { service, spoken } = kit({
      message: { parts: [{ type: "text", text: "x".repeat(5001) }] as never },
    });
    await expect(service.speak("m", signal)).rejects.toMatchObject(
      refused("voice.errors.message-too-long"),
    );
    expect(spoken).toEqual([]);
  });

  test("no voice server, or no voice installed, is 503", async () => {
    for (const listed of [new VoiceUnavailable("down"), []]) {
      const { service } = kit({ voices: listed });
      await expect(service.speak("m", signal)).rejects.toMatchObject(
        refused("voice.errors.unavailable"),
      );
    }
  });

  test("a throttled member gets 429", async () => {
    const { service } = kit({ throttled: true });
    await expect(service.speak("m", signal)).rejects.toMatchObject(
      refused("voice.errors.too-many-speeches"),
    );
  });
});
