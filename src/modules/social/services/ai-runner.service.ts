import { isUnfiltered, type ModelDocument } from "../../models";
import { withoutThoughts } from "../../personas";
import type { AiModelPorts } from "../ai-assist.integrity";
import { AI_RUN_MS } from "../ai-assist.rules";
import { aiBudget, aiUnavailable } from "../social.errors";

// Runs one prompt of an AI helper for a member. Local models come first; Claude
// Haiku is a fallback only for a space that is not 18+, and the check is made
// again at the call so that no 18+ text can reach it. The call is counted in
// the requester's spend and refused past their budget. Nothing of the text is
// logged.
export class AiRunner {
  constructor(private readonly ports: AiModelPorts) {}

  private async order(adultsOnly: boolean) {
    const { local, claude } = await this.ports.models.candidates();
    // An 18+ space goes to an unfiltered model first (a filtered one refuses
    // it); any other space to a filtered one first.
    const preferred = (model: ModelDocument) =>
      isUnfiltered(model) === adultsOnly ? 0 : 1;
    const sorted = [...local].sort((a, b) => preferred(a) - preferred(b));
    return adultsOnly ? sorted : [...sorted, ...claude];
  }

  async run(input: {
    requesterId: string;
    adultsOnly: boolean;
    system: string;
    user: string;
    maxTokens: number;
  }): Promise<string> {
    let overBudget = false;
    for (const candidate of await this.order(input.adultsOnly)) {
      if (input.adultsOnly && candidate.provider === "anthropic") continue;
      const model = await this.ports.models
        .requireAvailable(String(candidate._id))
        .catch(() => null);
      if (!model) continue;
      if (!(await this.ports.withinBudget(input.requesterId, model.provider))) {
        overBudget = true;
        continue;
      }
      const answer = await this.call(model, input);
      if (answer !== null) return answer;
    }
    throw overBudget ? aiBudget() : aiUnavailable();
  }

  private async call(
    model: ModelDocument,
    input: {
      requesterId: string;
      system: string;
      user: string;
      maxTokens: number;
    },
  ): Promise<string | null> {
    let text = "";
    let usage: Parameters<AiModelPorts["spend"]>[2] | undefined;
    try {
      const adapter = this.ports.adapters.adapterFor(model);
      for await (const event of adapter.stream(
        {
          system: [{ text: input.system }],
          messages: [
            { role: "user", parts: [{ type: "text", text: input.user }] },
          ],
          maxTokens: input.maxTokens,
        },
        AbortSignal.timeout(AI_RUN_MS),
      )) {
        if (event.type === "text-delta") text += event.text;
        else if (event.type === "usage") usage = event.usage;
      }
    } catch (error) {
      this.ports.warn(
        `ai helper failed: ${error instanceof Error ? error.name : "error"}`,
      );
      return null;
    }
    if (usage) await this.ports.spend(input.requesterId, model, usage);
    const answer = withoutThoughts(text).trim();
    return answer === "" ? null : answer;
  }
}
