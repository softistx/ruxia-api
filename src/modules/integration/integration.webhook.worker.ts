import type { Handler, Worker, WorkOptions } from "@softistx/redis";
import type { integrationWebhooks } from "../../config/queues";
import type { WebhookDelivery } from "./integration.webhook.delivery";
import type { WebhookQueue } from "./integration.webhook.publisher";

// The queue the worker takes jobs from: the `integrationWebhooks` queue's
// `work`, bound by @softistx/redis over Redis or in this process.
export interface WebhookJobs {
  work(
    handler: Handler<(typeof integrationWebhooks)["schema"]>,
    options?: WorkOptions,
  ): Worker;
}

// The background worker of the webhooks. Started from src/server.ts only,
// never by a request or a spec (specs call the delivery's `deliver`).
export class IntegrationWebhookWorker {
  private worker: Worker | undefined;

  constructor(
    private readonly jobs: WebhookJobs,
    private readonly delivery: Pick<WebhookDelivery, "deliver">,
  ) {}

  start() {
    if (this.worker) return;
    this.worker = this.jobs.work(
      (job) =>
        this.delivery.deliver(
          job.data.deliveryId,
          { number: job.attempt, of: job.attempts },
          job.signal,
        ),
      { concurrency: 4 },
    );
  }

  // Stops taking jobs and waits for the ones running.
  async stop() {
    const worker = this.worker;
    this.worker = undefined;
    await worker?.close({ grace: "10s" });
  }
}

// The queue as the publisher enqueues on it: one job per delivery.
export const webhookQueue = (jobs: {
  add(data: { deliveryId: string }): Promise<unknown>;
}): WebhookQueue => ({
  enqueue: async (deliveryId) => {
    await jobs.add({ deliveryId });
  },
});
