# Subscription Reminders Upskill Lab

This guide turns the subscription reminder service into a training lab for timezone-correct scheduling, delayed job queues, notification delivery, and spend analytics. It is written for a junior engineer working toward mid-level ownership: every claim points at a line you can open, and every exercise has a **Check** you can run or grep.

## Contents

1. [Before You Start](#before-you-start)
2. [System Map](#system-map)
3. [The Request Lifecycle](#the-request-lifecycle)
4. [Endpoint Catalog](#endpoint-catalog)
5. [Feature Traces](#feature-traces)
6. [Concept Chapters](#concept-chapters)
7. [Senior Review Findings](#senior-review-findings)
8. [Debugging Scenarios](#debugging-scenarios)
9. [Exercise Ladder](#exercise-ladder)
10. [Compared With The .NET Twin](#compared-with-the-net-twin)
11. [Interview Prep From This Code](#interview-prep-from-this-code)
12. [Verification Notes](#verification-notes)

## Before You Start

This repo is a standalone copy of `apps/26-subscription-reminders` from the monorepo [elirc/newcodex3](https://github.com/elirc/newcodex3). It needs:

- `@learning/shared` ([packages/shared](https://github.com/elirc/newcodex3/tree/main/packages/shared)): `asyncRoute`, `errorHandler` ([http.ts](https://github.com/elirc/newcodex3/blob/main/packages/shared/src/http.ts)), `requireAuth`, `SessionUser` ([rbac.ts](https://github.com/elirc/newcodex3/blob/main/packages/shared/src/rbac.ts)), `NotFoundError`, `ValidationError` ([errors.ts](https://github.com/elirc/newcodex3/blob/main/packages/shared/src/errors.ts)).
- `../../../tsconfig.base.json` and the monorepo root `package.json`.
- PostgreSQL (`DATABASE_URL`), Redis for BullMQ (`REDIS_HOST`/`REDIS_PORT`, [queue.ts L5](../server/src/scheduling/queue.ts#L5)), and Resend (`RESEND_API_KEY`, `EMAIL_FROM`, [notifications/service.ts L5](../server/src/notifications/service.ts#L5), [L17](../server/src/notifications/service.ts#L17)).

There are no tests and no migrations.

**Inferred commands (not run; from the newcodex3 root):**

| Goal | Command |
| --- | --- |
| Install | `npm install` |
| Run API (port 4026 unless `PORT`, [index.ts L21](../server/src/index.ts#L21)) | `npm run dev -w @learning/subscription-reminders-server` |
| Run UI | `npm run dev -w @learning/subscription-reminders-client` |
| Seed (destructive) | `npm run seed -w @learning/subscription-reminders-server` |

Running the API alone would **not** send reminders: nothing starts the worker (Finding 1). Every exercise below runs with `grep` or `node --test`. Luxon is not installed, so the DST exercises use Node's built-in `Intl.DateTimeFormat` with the same IANA zone data.

## System Map

```text
client/src/App.tsx                    static list, hard-coded totals, inert checkboxes

server/src/index.ts                   helmet, cors, json(), header-based demo user, /health, errorHandler
  -> subscriptions/routes.ts          6 routes, all requireAuth
     -> subscriptions/service.ts      create -> schedule reminders; advance renewal -> schedule again; list
        -> scheduling/timezone.ts     assertValidTimezone, renewalDateToUtc, reminderFireTimeUtc, nextRenewalLocalDate
        -> scheduling/queue.ts        enqueueNotification (delayed job)
     -> notifications/preferences.ts  get (upsert) / update (upsert)
     -> analytics/service.ts          monthly/annual/category totals

scheduling/queue.ts (never started)   Worker: send-notification -> notifications/service.ts (Resend)
                                       schedule-upcoming (every 30 min) -> re-enqueue SCHEDULED events due within 14 days
                                       weekly-digests (hourly) -> { skipped: true }
```

File inventory (`wc -l`):

| File | Lines | Role |
| --- | --- | --- |
| [server/src/index.ts](../server/src/index.ts) | 23 | Wiring and demo identity |
| [server/src/subscriptions/routes.ts](../server/src/subscriptions/routes.ts) | 50 | All HTTP routes |
| [server/src/subscriptions/service.ts](../server/src/subscriptions/service.ts) | 72 | Subscription lifecycle and reminder fan-out |
| [server/src/scheduling/timezone.ts](../server/src/scheduling/timezone.ts) | 32 | Luxon date math |
| [server/src/scheduling/queue.ts](../server/src/scheduling/queue.ts) | 34 | BullMQ queue, repeatables, worker |
| [server/src/notifications/service.ts](../server/src/notifications/service.ts) | 31 | Send one event |
| [server/src/notifications/preferences.ts](../server/src/notifications/preferences.ts) | 20 | Preferences upserts |
| [server/src/analytics/service.ts](../server/src/analytics/service.ts) | 28 | Spend totals |
| [server/prisma/schema.prisma](../server/prisma/schema.prisma) | 85 | 4 models, 3 enums |
| [server/prisma/seed.ts](../server/prisma/seed.ts) | 21 | One user, preferences, two subscriptions |
| [client/src/App.tsx](../client/src/App.tsx) | 49 | Dashboard mock |

## The Request Lifecycle

[index.ts](../server/src/index.ts): `helmet()` ([L9](../server/src/index.ts#L9)), CORS for one origin ([L10](../server/src/index.ts#L10)), `express.json()` ([L11](../server/src/index.ts#L11)), the demo-identity middleware ([L12-L15](../server/src/index.ts#L12-L15)) that sets `req.user.id` from `x-user-id` or `subs-user-1`, one router ([L18](../server/src/index.ts#L18)), and the shared `errorHandler` ([L19](../server/src/index.ts#L19)). `requireAuth` never fires because `req.user` is always set.

Notice what is **not** imported: [scheduling/queue.ts](../server/src/scheduling/queue.ts) is only reached through `enqueueNotification`, so importing it creates the `Queue` ([L8](../server/src/scheduling/queue.ts#L8)) but never a `Worker`.

### Error to status mapping

| Error | Thrown at | Status |
| --- | --- | --- |
| Invalid IANA timezone | [timezone.ts L5](../server/src/scheduling/timezone.ts#L5) | 400 `VALIDATION_ERROR` with `meta.timezone` |
| Invalid local renewal date | [timezone.ts L12](../server/src/scheduling/timezone.ts#L12) | 400, but only after the subscription row exists (Finding 3) |
| Subscription not found / not yours / inactive | [subscriptions/service.ts L38](../server/src/subscriptions/service.ts#L38), [L63](../server/src/subscriptions/service.ts#L63) | 404 |
| zod failure (missing name, `amountCents: 0`, unknown cadence, bad preference array) | [routes.ts L25](../server/src/subscriptions/routes.ts#L25), [L46](../server/src/subscriptions/routes.ts#L46) | **500** |
| Redis unreachable during `enqueueNotification` | `reminderQueue.add` | **500**, after DB rows were written |

## Endpoint Catalog

All under `/api/subscriptions`, all `requireAuth`.

| Method + path | Lines | Validation | Service |
| --- | --- | --- | --- |
| `GET /` | [routes.ts L20-L22](../server/src/subscriptions/routes.ts#L20-L22) | none | `listSubscriptions` |
| `POST /` | [L24-L26](../server/src/subscriptions/routes.ts#L24-L26) | `subscriptionSchema` ([L10-L18](../server/src/subscriptions/routes.ts#L10-L18)) | `createSubscription` |
| `POST /:subscriptionId/advance` | [L28-L30](../server/src/subscriptions/routes.ts#L28-L30) | none | `advanceRenewal` |
| `GET /analytics/spending` | [L32-L34](../server/src/subscriptions/routes.ts#L32-L34) | none | `getSpendingAnalytics` |
| `GET /preferences/notifications` | [L36-L38](../server/src/subscriptions/routes.ts#L36-L38) | none | `getPreferences` (creates defaults if missing) |
| `PUT /preferences/notifications` | [L40-L48](../server/src/subscriptions/routes.ts#L40-L48) | days 0 to 365, at least one channel, day of week 1 to 7, time any string | `updatePreferences` |

Not present: update, pause, cancel, or delete a subscription (`active` is never set to `false` by any code), list notification events, retry failed events.

## Feature Traces

### Trace 1: Create a subscription and fan out reminders

`POST /api/subscriptions` with `{ "name": "Netflix", "category": "Entertainment", "amountCents": 2299, "cadence": "MONTHLY", "renewalLocalDate": "2026-11-12", "timezone": "America/Los_Angeles" }`:

1. zod ([routes.ts L10-L18](../server/src/subscriptions/routes.ts#L10-L18)): positive integer cents, a cadence from four values, `currency` defaulting to `USD`. `renewalLocalDate` and `timezone` are plain strings here.
2. [subscriptions/service.ts L17](../server/src/subscriptions/service.ts#L17): `assertValidTimezone` asks Luxon whether `DateTime.now().setZone(tz)` is valid ([timezone.ts L4-L6](../server/src/scheduling/timezone.ts#L4-L6)). Unknown zones are a 400.
3. [L19-L30](../server/src/subscriptions/service.ts#L19-L30): insert the subscription. The local date is stored as a **string** ([schema.prisma L59](../server/prisma/schema.prisma#L59)), not a timestamp, which preserves the user's intent ("the 12th, in Los Angeles").
4. [L32](../server/src/subscriptions/service.ts#L32): `scheduleSubscriptionReminders(userId, id)`, outside any transaction:
   - reload the subscription with the user's preferences ([L37](../server/src/subscriptions/service.ts#L37)); create default preferences (`[7, 1]` days, `[EMAIL]`) if none exist ([L40](../server/src/subscriptions/service.ts#L40), defaults at [schema.prisma L44-L45](../server/prisma/schema.prisma#L44-L45));
   - for every `daysBefore` x every `channel` ([L42-L43](../server/src/subscriptions/service.ts#L42-L43)) compute the UTC fire time ([L44](../server/src/subscriptions/service.ts#L44)), insert a `NotificationEvent` with status `SCHEDULED` and a payload of name, days, and local date ([L45-L53](../server/src/subscriptions/service.ts#L45-L53)), and enqueue a delayed job ([L54](../server/src/subscriptions/service.ts#L54)).
5. With the seed preferences that is 2 x 1 = 2 events and 2 jobs. The response is the subscription only; the events are not returned.

### Trace 2: Computing the fire time

`reminderFireTimeUtc("2026-11-12", "America/Los_Angeles", 7)` ([timezone.ts L16-L19](../server/src/scheduling/timezone.ts#L16-L19)):

1. `renewalDateToUtc` ([L8-L14](../server/src/scheduling/timezone.ts#L8-L14)) parses the ISO date **in the zone** (`DateTime.fromISO(localDate, { zone })`), sets 09:00:00.000 local, checks validity, and converts to UTC.
2. Back in `reminderFireTimeUtc`, that instant is turned back into a zoned `DateTime` ([L17](../server/src/scheduling/timezone.ts#L17)), then `minus({ days: 7 })` is applied **in the zone** ([L18](../server/src/scheduling/timezone.ts#L18)). Luxon's day arithmetic on a zoned `DateTime` keeps the wall-clock time, so the reminder is 09:00 local on the 5th even when a DST change happens in between (Concept 1).
3. `.toUTC().toJSDate()` is what gets stored in `scheduledForUtc` ([schema.prisma L77](../server/prisma/schema.prisma#L77)).

The `localTime` parameter exists but every caller uses its default `"09:00"`; the user's `digestLocalTime` preference is never passed in.

### Trace 3: Enqueue

`enqueueNotification(eventId, when)` ([queue.ts L10-L13](../server/src/scheduling/queue.ts#L10-L13)) computes `delay = max(when - now, 0)` and adds a `send-notification` job with `jobId: notification:<eventId>`. A fixed job id means a second `add` for the same event is ignored by BullMQ while a job with that id still exists, which is what lets the sweep in Trace 5 re-enqueue safely. A fire time in the past becomes `delay: 0`: send immediately.

### Trace 4: Send (if a worker were running)

The worker ([queue.ts L20-L34](../server/src/scheduling/queue.ts#L20-L34)) routes `send-notification` to `sendNotification(eventId)` ([notifications/service.ts L7-L31](../server/src/notifications/service.ts#L7-L31)):

1. Load the event with user and subscription ([L8-L11](../server/src/notifications/service.ts#L8-L11)); skip unless `status === "SCHEDULED"` ([L12](../server/src/notifications/service.ts#L12)). This status check is the idempotency guard: a duplicate job for an already-sent event does nothing.
2. For `EMAIL`, call Resend with a subject from the subscription name and an HTML body of `JSON.stringify(payload)` inside `<p>` ([L15-L22](../server/src/notifications/service.ts#L15-L22)).
3. For `PUSH`, nothing is sent, but execution continues to [L24](../server/src/notifications/service.ts#L24) and marks the event `SENT` (Finding 4).
4. Exceptions are caught and the event becomes `FAILED` with the message ([L25-L29](../server/src/notifications/service.ts#L25-L29)). The job itself succeeds, so BullMQ never retries.

### Trace 5: The sweep and the digest

`scheduleDailySweep` ([queue.ts L15-L18](../server/src/scheduling/queue.ts#L15-L18)) registers two repeatable jobs: `schedule-upcoming` every 30 minutes and `weekly-digests` every hour. Despite its name it is not daily. `schedule-upcoming` ([L23-L31](../server/src/scheduling/queue.ts#L23-L31)) loads up to 200 `SCHEDULED` events due within 14 days and enqueues each again; together with the fixed job id this works like an outbox relay, repairing events whose original enqueue failed. `weekly-digests` falls through to `{ skipped: true }` ([L32](../server/src/scheduling/queue.ts#L32)). Neither function is called anywhere.

### Trace 6: Advance the renewal

`POST /:subscriptionId/advance` ([subscriptions/service.ts L61-L68](../server/src/subscriptions/service.ts#L61-L68)) computes the next local date with `nextRenewalLocalDate` ([timezone.ts L21-L32](../server/src/scheduling/timezone.ts#L21-L32)), saves it, and calls `scheduleSubscriptionReminders` again. It does **not** cancel the events created for the previous date, so those remain `SCHEDULED` (Finding 2). `CANCELLED` exists in the enum ([schema.prisma L26](../server/prisma/schema.prisma#L26)) and no code sets it.

### Trace 7: Analytics

`getSpendingAnalytics` ([analytics/service.ts L13-L28](../server/src/analytics/service.ts#L13-L28)) multiplies each subscription's amount by 52, 12, 4, or 1 ([L6-L11](../server/src/analytics/service.ts#L6-L11)) to get an annual figure, rounds `annual / 12` per subscription for the monthly figure ([L21](../server/src/analytics/service.ts#L21)), and sums monthly by free-text category. For the seed data the result is `monthlyCents: 242299`, `annualCents: 2907588`, `byCategory: { Entertainment: 2299, Housing: 240000 }`, `count: 2` (verified by running the loop). Currency is ignored (Finding 7).

### Trace 8: Preferences

`GET` upserts a default row if missing ([preferences.ts L6-L12](../server/src/notifications/preferences.ts#L6-L12)), so reading preferences writes to the database. `PUT` upserts the validated input ([L14-L20](../server/src/notifications/preferences.ts#L14-L20)) and does not touch existing events: changing `[7, 1]` to `[3]` leaves the old 7-day and 1-day reminders scheduled and creates nothing for 3 days until the next create or advance.

## Concept Chapters

### 1. Store intent, compute instants

A renewal "on the 12th" is a **calendar intent** in a place, not an instant. If you store it as a UTC timestamp, you have already decided which hour of which day it means, and that decision breaks when the user moves or when DST rules change. This app stores `renewalLocalDate` and `timezone` as strings ([schema.prisma L59-L60](../server/prisma/schema.prisma#L59-L60)) and computes `scheduledForUtc` only when creating a reminder.

The DST case worth memorizing, verified with `Intl` in Exercise 6: for a renewal on 2026-03-10 at 09:00 in `America/Los_Angeles` (PDT, UTC-7, so 16:00Z), the 7-day reminder should be 2026-03-03 at 09:00 local. On March 3 Los Angeles is still on PST (UTC-8), so the correct instant is 17:00Z. Subtracting `7 * 24` hours from 16:00Z gives 16:00Z, which is 08:00 local, an hour early. Luxon's zoned `minus({ days })` at [timezone.ts L18](../server/src/scheduling/timezone.ts#L18) does the calendar subtraction, which is why the code is right.

Two further edge cases the code does not handle explicitly: a local time inside a spring-forward gap (02:30 on the transition day does not exist; Luxon shifts it forward) and a fall-back overlap (01:30 happens twice). With the hard-coded 09:00 neither occurs in zones whose transitions happen at night, which is most of them.

### 2. Month arithmetic is not associative

`nextRenewalLocalDate` adds `{ months: 1 }` to the **current** stored date ([timezone.ts L23-L30](../server/src/scheduling/timezone.ts#L23-L30)). Luxon clamps an overflowing day to the end of the month, so January 31 becomes February 28. The next advance starts from February 28 and gives March 28, not March 31: the anchor day is lost. Exercise 7 reproduces the sequence with a small clamp-add function (31 Jan, 28 Feb, 28 Mar, 28 Apr) and shows that adding 3 months to the anchor gives 30 April. The standard fix is to store an `anchorDay` (or the original start date) and compute each renewal as `start + n * period`.

`toISODate()!` at [L31](../server/src/scheduling/timezone.ts#L31) also deserves a look: if the stored date is invalid, Luxon returns `null`, the non-null assertion hides it from the compiler, and the subsequent Prisma update receives `null` for a required string.

### 3. Delayed jobs, deterministic ids, and the sweep

BullMQ's `delay` keeps a job in a delayed set until its time, then moves it to the wait list for a worker. Three properties of this design are worth naming:

- **Deterministic job ids** (`notification:<eventId>`, [queue.ts L12](../server/src/scheduling/queue.ts#L12)) make enqueueing idempotent while the job exists.
- **The database is the source of truth.** Every reminder exists as a `NotificationEvent` row before it is a job. If Redis loses the job, the 30-minute sweep can rebuild it from rows that are still `SCHEDULED` and due within 14 days ([L24-L28](../server/src/scheduling/queue.ts#L24-L28)). That is the outbox idea: write the intent durably, relay it to the queue separately.
- **The status check makes duplicates harmless** ([notifications/service.ts L12](../server/src/notifications/service.ts#L12)).

What the pattern still lacks: the check and the `SENT` update are separate statements, so two workers processing duplicates concurrently could both send; and a crash after Resend accepts the email but before the update causes a resend. That is at-least-once delivery, the normal guarantee for notification systems; Resend's idempotency-key feature, if available on your plan, would make the provider dedupe too **(verify)**.

### 4. Fan-out and its cost

Each subscription produces `days x channels` events ([subscriptions/service.ts L42-L43](../server/src/subscriptions/service.ts#L42-L43)), each one an insert plus a Redis call, sequentially and outside a transaction. Duplicated days in preferences (`[7, 7]`) produce duplicate reminders because the array is not de-duplicated ([routes.ts L42](../server/src/subscriptions/routes.ts#L42)). The `[status, scheduledForUtc]` index ([schema.prisma L84](../server/prisma/schema.prisma#L84)) is the one the sweep query needs.

### 5. Normalizing money across cadences

Annualize first, then divide, is the right order ([analytics/service.ts L20-L21](../server/src/analytics/service.ts#L20-L21)): $9.99 weekly is 999 x 52 = 51,948 cents a year and 4,329 a month, whereas "weekly x 4" would give 3,996. But rounding each monthly figure and summing means `monthlyCents * 12` drifts from `annualCents` (Exercise 9). And summing integers across currencies is only meaningful if all amounts share a currency, which nothing enforces.

## Senior Review Findings

**1. Nothing starts the worker or the repeatable jobs.** `startReminderWorker` and `scheduleDailySweep` are exported from [queue.ts](../server/src/scheduling/queue.ts#L15-L34) and referenced nowhere else (`grep -rn "startReminderWorker\|scheduleDailySweep" server` prints only their definitions). Jobs accumulate in Redis and no reminder is ever sent. *Fix:* a worker entry point (separate process is typical) that calls both.

**2. Re-scheduling never cancels old reminders.** `advanceRenewal` ([subscriptions/service.ts L61-L68](../server/src/subscriptions/service.ts#L61-L68)) and preference updates leave prior events `SCHEDULED`; `CANCELLED` is never written (`grep -rn CANCELLED server/src` prints nothing). After an advance, the user gets reminders for both the old and the new date. *Fix:* in one transaction, mark future `SCHEDULED` events for the subscription `CANCELLED`, then create new ones; the send path already skips non-`SCHEDULED` events.

**3. Invalid dates are rejected after the row is written.** `renewalLocalDate` is `z.string()` ([routes.ts L16](../server/src/subscriptions/routes.ts#L16)); the date is first validated inside `renewalDateToUtc` ([timezone.ts L12](../server/src/scheduling/timezone.ts#L12)), which runs after the insert ([subscriptions/service.ts L19-L32](../server/src/subscriptions/service.ts#L19-L32)). `"2026-02-30"` returns 400 and leaves an active subscription with an unusable date. With `reminderDaysBefore: []` there is no validation at all. *Fix:* validate with `z.string().regex(/^\d{4}-\d{2}-\d{2}$/)` plus a Luxon validity refine, before writing; wrap create and fan-out in a transaction.

**4. `PUSH` events are marked `SENT` without sending.** [notifications/service.ts L15-L24](../server/src/notifications/service.ts#L15-L24) only handles `EMAIL`, then marks every channel `SENT`. *Fix:* a channel switch whose default throws, so unsupported channels become `FAILED`.

**5. Provider errors may be recorded as success.** The code treats "no exception" as delivered ([L16-L24](../server/src/notifications/service.ts#L16-L24)). Recent Resend Node SDKs return `{ data, error }` for API errors rather than throwing **(verify for resend 4.x)**; if so, an invalid API key (the default is the placeholder `re_learning`, [L5](../server/src/notifications/service.ts#L5)) produces `SENT` events. *Fix:* check the returned `error` and throw.

**6. No retries for failures.** `FAILED` is terminal: the job returns normally so BullMQ does not retry, and the sweep only selects `SCHEDULED`. *Fix:* rethrow transient errors so BullMQ applies `attempts` and `backoff`, and keep `FAILED` for permanent errors.

**7. Analytics mix currencies and round per item.** `currency` is stored ([schema.prisma L57](../server/prisma/schema.prisma#L57)) but [analytics/service.ts L19-L25](../server/src/analytics/service.ts#L19-L25) sums every amount together; categories are case-sensitive free text. Verified: one USD weekly, one EUR quarterly, one USD yearly subscription give `monthlyCents * 12 !== annualCents` and separate `a` / `A` buckets. *Fix:* group by currency; normalize categories; derive monthly from the annual total once.

**8. Month-end renewals drift.** Concept 2: January 31 advances to February 28, then March 28. Reproduced with a clamp-add model of Luxon's documented behaviour. *Fix:* store an anchor day.

**9. Reminders already in the past fire immediately.** A subscription renewing tomorrow gets its 7-day reminder with `delay: 0` ([queue.ts L11](../server/src/scheduling/queue.ts#L11)), and past renewal dates are accepted. *Fix:* skip reminders whose fire time has passed, or send one "renews tomorrow" notice instead.

**10. Digest preferences are collected and never used.** `digestDayOfWeek` and `digestLocalTime` are validated ([routes.ts L44-L45](../server/src/subscriptions/routes.ts#L44-L45)) and stored, but the digest job is a no-op ([queue.ts L32](../server/src/scheduling/queue.ts#L32)) and `digestLocalTime` is not a validated `HH:mm` string. *Fix:* `z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)`; implement the digest per user in their zone.

**11. HTML built from user data without escaping.** The email body interpolates `JSON.stringify(payload)` into HTML ([notifications/service.ts L20](../server/src/notifications/service.ts#L20)), and `payload.subscriptionName` is user input. The recipient is the same user, which limits the impact, but it is still HTML injection and the email is unreadable JSON. *Fix:* a template that escapes values.

**12. Reads write.** `GET /preferences/notifications` performs an upsert ([preferences.ts L7-L11](../server/src/notifications/preferences.ts#L7-L11)). A GET with side effects surprises caches, retries, and reviewers. *Fix:* return defaults without persisting, or create preferences when the user is created.

**13. Validation failures are 500s.** Both `.parse` calls ([routes.ts L25](../server/src/subscriptions/routes.ts#L25), [L46](../server/src/subscriptions/routes.ts#L46)) throw `ZodError`, which the shared handler maps to 500, while the timezone check two lines later is a clean 400.

**14. Fan-out is not atomic with the subscription.** If Redis is down, `enqueueNotification` throws after the subscription and some events exist, and the client sees a 500. The sweep would heal this if it ran (Finding 1). *Fix:* write events in the same transaction as the subscription and let the relay (sweep) do all enqueueing.

**15. Header identity.** [index.ts L12-L15](../server/src/index.ts#L12-L15): any caller can read anyone's subscriptions and preferences via `x-user-id`.

## Debugging Scenarios

**"No reminder emails at all."** Before anything else, confirm a worker is running: in this repo none is (Finding 1). Then inspect `NotificationEvent` rows: `SCHEDULED` with past `scheduledForUtc` means jobs are waiting with no consumer.

**"The user got two reminders for one renewal."** Look for two `SCHEDULED` or `SENT` events with different `renewalLocalDate` in their payload: an advance without cancellation (Finding 2). Or duplicate entries in `reminderDaysBefore`.

**"Reminders arrive an hour early in March."** Check whether someone replaced the zoned `minus({ days })` with millisecond arithmetic. Exercise 6 shows the exact one-hour error.

**"Push notifications show as sent but nobody received them."** Finding 4: push is not implemented.

**"Events show SENT but the email never arrived."** Check the Resend dashboard for rejections and Finding 5's return-value handling.

**"Creating a subscription returned 400 but it shows up in the list."** Finding 3: the date was invalid and validation happened after the insert.

**"The Rent renewal moved from the 31st to the 28th and stayed there."** Finding 8.

## Exercise Ladder

### Level 1: Read and locate

**Exercise 1: Prove the worker is never started.**
**Check:** `grep -rn "startReminderWorker\|scheduleDailySweep" server` prints exactly 2 lines, both in `scheduling/queue.ts` (15 and 20).

**Exercise 2: Find unused enum values.**
**Check:** `grep -rn "CANCELLED" server/src` prints nothing; `grep -rn "\"PUSH\"" server/src` prints 2 lines (`preferences.ts:14`, `routes.ts:43`), neither of which sends anything.

**Exercise 3: Trace every write to `NotificationEvent`.**
**Check:** `grep -rn "notificationEvent\.\(create\|update\)" server/src` prints 3 lines: `subscriptions/service.ts:45`, `notifications/service.ts:24`, `notifications/service.ts:26`.

### Level 2: Run the pure logic

Create `subs.test.mjs`:

```js
import test from "node:test";
import assert from "node:assert/strict";

// UTC offset in minutes of an IANA zone at an instant, using Node's built-in Intl
function offsetMinutes(zone, date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(date).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}
// local wall-clock -> UTC instant (fine outside DST gaps)
function localToUtc(dateStr, time, zone) {
  const [y, m, d] = dateStr.split("-").map(Number); const [hh, mm] = time.split(":").map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) guess = Date.UTC(y, m - 1, d, hh, mm) - offsetMinutes(zone, new Date(guess)) * 60000;
  return new Date(guess);
}

// analytics/service.ts L6-L27
const annualMultiplier = { WEEKLY: 52, MONTHLY: 12, QUARTERLY: 4, YEARLY: 1 };
function analytics(subs) {
  const byCategory = {}; let monthlyCents = 0, annualCents = 0;
  for (const s of subs) {
    const annual = s.amountCents * annualMultiplier[s.cadence];
    const monthly = Math.round(annual / 12);
    monthlyCents += monthly; annualCents += annual;
    byCategory[s.category] = (byCategory[s.category] ?? 0) + monthly;
  }
  return { monthlyCents, annualCents, byCategory, count: subs.length };
}
```

**Exercise 4: Seed analytics.** Goal: reproduce Trace 7.
**Check:** `analytics([{ amountCents: 2299, cadence: "MONTHLY", category: "Entertainment" }, { amountCents: 240000, cadence: "MONTHLY", category: "Housing" }])` deep-equals `{ monthlyCents: 242299, annualCents: 2907588, byCategory: { Entertainment: 2299, Housing: 240000 }, count: 2 }`.

**Exercise 5: Timezone validity.** Goal: mirror `assertValidTimezone` with `Intl`.
**Check:** `new Intl.DateTimeFormat("en-US", { timeZone: "Mars/Olympus" })` throws `RangeError`; `"Asia/Kolkata"` does not.

**Exercise 6: DST-correct reminders.** Goal: confirm Concept 1's numbers.
**Check:** `localToUtc("2026-03-10", "09:00", "America/Los_Angeles").toISOString() === "2026-03-10T16:00:00.000Z"`, `localToUtc("2026-03-03", "09:00", "America/Los_Angeles").toISOString() === "2026-03-03T17:00:00.000Z"`, and `new Date(Date.parse("2026-03-10T16:00:00Z") - 7 * 86_400_000).toISOString()` is `"2026-03-03T16:00:00.000Z"`, the naive answer one hour early.

### Level 3: Reproduce and fix findings

**Exercise 7: Month-end drift.** Goal: model Luxon's clamping `plus({ months })` and reproduce Finding 8.
**Check:** your `plusMonths(iso, n)` clamps the day to the target month's length; starting from `"2026-01-31"` and advancing one month three times yields `["2026-02-28", "2026-03-28", "2026-04-28"]`, while `plusMonths("2026-01-31", 3) === "2026-04-30"`. Then write `nthRenewal(anchorIso, n)` that always adds from the anchor and assert the third renewal is `"2026-04-30"`.

**Exercise 8: Event fan-out.** Goal: predict event counts.
**Check:** for preferences `{ reminderDaysBefore: [7, 1, 7], channels: ["EMAIL", "PUSH"] }` the loop creates `6` events; write `dedupe(days)` so it creates `4`.

**Exercise 9: Rounding and currency.** Goal: reproduce Finding 7.
**Check:** with `[{ amountCents: 999, cadence: "WEEKLY", category: "a" }, { amountCents: 1001, cadence: "QUARTERLY", category: "A" }, { amountCents: 1, cadence: "YEARLY", category: "a" }]`, `monthlyCents === 4663`, `annualCents === 55953`, `monthlyCents * 12 !== annualCents`, and `Object.keys(byCategory)` is `["a", "A"]`. Then write a version that groups by `currency` and lower-cased category.

**Exercise 10: Delay clamping.** **Check:** `Math.max(when - now, 0)` for `when = 1000, now = 5000` is `0`; write `shouldSkip(fireAt, now, graceMs)` that returns `true` when the reminder is more than `graceMs` late.

### Level 4: Design on paper (no source edits)

**Exercise 11: Cancel and reschedule.** Goal: rewrite `advanceRenewal`.
**Check:** your version, in one `$transaction`, updates future `SCHEDULED` events for the subscription to `CANCELLED`, updates the date, and creates the new events; enqueueing happens after commit (or via the sweep), and `sendNotification`'s status guard already ignores the cancelled ones.

**Exercise 12: A worker entry point.** Goal: design `src/worker.ts`.
**Check:** it calls `startReminderWorker()` and `scheduleDailySweep()`, handles `SIGTERM` by closing the worker, and you can explain why it should be a separate process from the API.

**Exercise 13: Digest design.** Goal: implement `weekly-digests` on paper.
**Check:** your design, run hourly, selects users whose local day of week and local hour match their `digestDayOfWeek` / `digestLocalTime` in their `User.timezone` ([schema.prisma L33](../server/prisma/schema.prisma#L33), currently unused), creates one event per user per week with a deterministic id such as `digest:<userId>:<isoWeek>`, and is safe to run twice in the same hour.

## Compared With The .NET Twin

The twin ([elirc/newcodex3-26-subscription-reminders-net](https://github.com/elirc/newcodex3-26-subscription-reminders-net)) is one `Program.cs` with in-memory data. Read from source; not run.

| Concern | This TypeScript app | .NET twin |
| --- | --- | --- |
| Identity | `x-user-id` header | `userId` in the route or body |
| Cadences | `WEEKLY`, `MONTHLY`, `QUARTERLY`, `YEARLY` | `Monthly`, `Yearly` |
| Local date type | ISO string, validated late by Luxon | `DateOnly` |
| Timezone library | Luxon, IANA ids, invalid ids rejected | `TimeZoneInfo.FindSystemTimeZoneById`; unknown ids silently fall back to Pacific |
| Reminder time | Hard-coded 09:00 | Preference `LocalSendTime` (`08:30`) |
| Preferences | Per user, persisted | One global record for `u-ada`, applied to every user |
| Scheduling | `NotificationEvent` rows + BullMQ delayed jobs (worker never started) | Computed on request, returned with status `"queued"`; nothing queued |
| Renewal advance | `nextRenewalLocalDate` with month clamping | Not implemented; dates never move |
| Digest | No-op job | Endpoint returns a fake job id and renewals due within 14 days |
| Analytics | Annualize, round monthly per item, by category | Yearly `/ 12` with integer division, `monthly * 12` for yearly total |

## Interview Prep From This Code

- **"Why not `DateTime.UtcNow.AddDays(-7)`?"** Concept 1 and Exercise 6: calendar days in a zone are not 24-hour blocks.
- **"How do you make reminders reliable?"** Rows first, queue second, a sweep to relay, deterministic job ids, and a status guard in the sender (Concept 3). Then name the at-least-once gap and the missing cancellation.
- **"What happens when a user changes their preferences?"** Trace 8 and Finding 2: today nothing; describe cancel-and-rebuild.
- **"Normalize spend across cadences."** Annualize then divide; group by currency (Concept 5, Finding 7).
- **"What would you check before trusting a 'sent' status?"** Findings 4 and 5.

## Verification Notes

Refined on 2026-10-06 against the code at this commit; line references were read from source. Concept 1, Findings 7 to 9 and Exercises 4 to 10 were checked with `node --test` on Node 22 (7 tests passing): the DST numbers with `Intl` (the same IANA data Luxon uses at runtime), the analytics loop ported from source, a clamp-add model of Luxon's month arithmetic (documented Luxon behaviour; Luxon itself was not run), fan-out counts, and delay clamping. Level 1 greps were run. Nothing was installed; Postgres, Redis, BullMQ, and Resend were not run, so the Resend return-shape claim is marked **(verify)**.
