import { beforeEach, describe, expect, test } from "bun:test";
import { authApp } from "~/auth";
import { clearBudgets } from "~/budgets";
import { memberOf, sonnet } from "~/conversations";
import { appMongo } from "../../../config/db";
import { ModelsService, noStatuses } from "../../models";
import { SpendService } from "./spend.service";
import { SpendRecorder } from "./spend-recorder.service";

const models = new ModelsService(appMongo, noStatuses, () => {});
const at = new Date("2026-11-10T12:00:00.000Z");
const usage = {
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  webSearches: 0,
};

beforeEach(clearBudgets);

describe("SpendRecorder", () => {
  test("counts a call as one message of the member's month, every call adding to the row", async () => {
    const ada = await memberOf(authApp());
    const model = await models.requireEnabled(sonnet);
    const recorder = new SpendRecorder(
      appMongo,
      () => {},
      () => at,
    );
    await recorder.record(ada.id, model, usage);
    await recorder.record(ada.id, model, usage);
    const rows = await new SpendService(appMongo).ofMember(ada.id, "2026-11");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      modelId: sonnet,
      messages: 2,
      inputTokens: 200,
      outputTokens: 100,
    });
  });
});
