import type { WebhookEvents } from "../src/modules/integration/integration.webhook.publisher";

// A webhook port that tells nobody: for the services whose spec is not about
// the webhooks.
export const noWebhookEvents: WebhookEvents = { publish: async () => null };

// A webhook port that remembers what was told, in order.
export function recordingEvents() {
  const published: Parameters<WebhookEvents["publish"]>[0][] = [];
  const events: WebhookEvents = {
    publish: async (event) => {
      published.push(event);
      return null;
    },
  };
  return { events, published };
}

// A queue that remembers the deliveries put on it.
export function recordingQueue() {
  const queued: string[] = [];
  return {
    queued,
    queue: {
      enqueue: async (deliveryId: string) => {
        queued.push(deliveryId);
      },
    },
  };
}
