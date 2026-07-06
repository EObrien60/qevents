import { createLogger, type EventConsumer, type Logger } from "@obh/events"

/**
 * Demo consumers. These prove the delivery mechanism end to end; they do not
 * implement real audit / notification / metrics logic. Those become separate
 * consumers (and probably separate services) later.
 *
 * Every handler here is trivially idempotent, as all consumers must be:
 * delivery is at-least-once.
 */
export function demoConsumers(log: Logger = createLogger("info")): EventConsumer[] {
  return [
    {
      name: "debug",
      events: ["*"],
      handler: (event) => {
        log.info("debug consumer received event", {
          consumer: "debug",
          event_id: event.id,
          event_name: event.name,
          workspace_id: event.workspaceId,
          correlation_id: event.correlationId ?? undefined,
          payload: event.payload,
        })
      },
    },
    {
      name: "audit",
      events: ["consignment.*", "inspection.*", "vehicle.*", "job_card.*", "pod.*", "defect.*"],
      handler: () => {
        // placeholder: a real audit consumer would append an immutable record
      },
    },
  ]
}
