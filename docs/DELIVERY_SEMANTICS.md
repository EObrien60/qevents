# Delivery semantics

## At-least-once. Handlers must be idempotent.

qevents targets **at-least-once** delivery. An event may be delivered to a
consumer **more than once**. It is never delivered *zero* times once dispatched.

> An event may be delivered more than once.
> Consumers must be safe to retry.

We do **not** promise exactly-once delivery. Anyone who tells you they have
exactly-once delivery in a distributed system is either lying or hiding an
idempotency key. So: make your handlers idempotent.

### What "idempotent" means here

Running the handler twice for the same event must have the same effect as
running it once. Practical tactics:

- Use the event `id` (or a natural key from the payload) as an idempotency key.
- `insert ... on conflict do nothing` when writing derived rows.
- Make external calls safe to repeat (e.g. send an idempotency key to the
  payment/email provider), or check-before-send.

## Why duplicates happen

Delivery runs in three steps:

1. **Claim** (short transaction): pick pending deliveries with
   `for update skip locked`, set `status = 'processing'`, `attempt_count += 1`,
   record `locked_by` / `locked_at`. Commit.
2. **Handle** (no transaction): run the consumer handler.
3. **Record** (short write): set `delivered` on success, or reschedule / dead
   on failure.

If the worker crashes **between step 2 and step 3**, the handler already ran but
the outcome was never recorded. The delivery stays in `processing` until its
lock goes stale (`lockTimeoutMs`, default 5 minutes), then another worker
reclaims it and runs the handler **again**. That is the duplicate.

We keep the handler *outside* the transaction on purpose: handlers may do slow
or networked work, and we never want to hold a database transaction (or a row
lock) open across that. Short transactions are a hard rule.

## Ordering

There is **no ordering guarantee** across events, even within a workspace.
Deliveries are claimed oldest-first (`order by created_at asc`), but multiple
workers, retries, and backoff all reorder real delivery. If you need ordering,
derive it from payload fields (timestamps, sequence numbers), not arrival order.

## Retries and dead-letter

On handler failure the delivery is rescheduled with exponential backoff + jitter
(`next_attempt_at = now() + backoff`). After `maxAttempts` (default 10) it moves
to `dead` and is not retried automatically. `last_error` holds the (truncated)
error. A manual re-drive tool for dead rows is intentionally left for later.

## Dispatch is idempotent per (event, consumer)

Creating delivery rows uses `insert ... on conflict (event_id, consumer) do
nothing`, so re-running the dispatcher never produces duplicate delivery rows.
Note: consumers registered *after* an event was dispatched will not receive it —
dispatch fan-out happens once, at dispatch time.
