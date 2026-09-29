# Subscription Reminder Upskill Lab

This guide turns the subscription reminder service into a training lab for timezone-aware scheduling, BullMQ delayed jobs, notification preferences, digest emails, spending analytics, and interview-ready scheduling-system design.

## Fast Track

**Inferred commands:** from [server/package.json](../server/package.json) and [client/package.json](../client/package.json).

| Goal | Command | Status |
| --- | --- | --- |
| Install | `npm install` from repo root | Inferred, not run |
| Run API | `npm run dev -w @learning/subscription-reminders-server` | Inferred, not run |
| Run UI | `npm run dev -w @learning/subscription-reminders-client` | Inferred, not run |
| Seed | `npm run seed -w @learning/subscription-reminders-server` | Inferred, not run |

First files to open:

1. [schema.prisma](../server/prisma/schema.prisma) - subscriptions, preferences, notification events.
2. [timezone.ts](../server/src/scheduling/timezone.ts) - timezone conversion and renewal advancement.
3. [subscriptions/service.ts](../server/src/subscriptions/service.ts) - create subscription and schedule reminders.
4. [queue.ts](../server/src/scheduling/queue.ts) - BullMQ delayed/repeat jobs.
5. [notifications/service.ts](../server/src/notifications/service.ts) - notification send boundary.
6. [analytics/service.ts](../server/src/analytics/service.ts) - spending analytics.
7. [App.tsx](../client/src/App.tsx) - calendar/dashboard UI.

Fast win: add a category total card to the UI. Teach-back: explain why renewal date should not be stored only as UTC when the user thinks in local calendar days.

## System Map

```text
React calendar/preferences
  -> subscription API
    -> timezone utility
      -> notification events
        -> BullMQ delayed jobs
          -> email/push provider
```

| Layer | Owns | Anchors |
| --- | --- | --- |
| UI | Calendar, reminder settings, monthly total | [App.tsx](../client/src/App.tsx) |
| Time utility | Local date/timezone to UTC fire times | [timezone.ts](../server/src/scheduling/timezone.ts) |
| Subscription service | Create, advance renewal, schedule events | [subscriptions/service.ts](../server/src/subscriptions/service.ts) |
| Queue | Delayed and repeatable jobs | [queue.ts](../server/src/scheduling/queue.ts) |
| Notification | Provider send and event status | [notifications/service.ts](../server/src/notifications/service.ts) |
| Analytics | Spending totals | [analytics/service.ts](../server/src/analytics/service.ts) |

## Key Flows

### Flow: Create Subscription And Schedule Reminders

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Validate timezone | Utility | [timezone.ts](../server/src/scheduling/timezone.ts) | Checks IANA timezone | Bad local dates |
| Persist subscription | Service | [subscriptions/service.ts](../server/src/subscriptions/service.ts) | Stores local date and timezone | User moving timezones |
| Preferences | Service | [subscriptions/service.ts](../server/src/subscriptions/service.ts) | Reads or creates preferences | Defaults matter |
| Schedule | Queue | [queue.ts](../server/src/scheduling/queue.ts) | Enqueues delayed notification jobs | Duplicate jobs |

### Flow: Timezone-Correct Reminder

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Local renewal | Utility | [timezone.ts](../server/src/scheduling/timezone.ts) | Combines local date/time and zone | DST edge cases |
| Days before | Utility | [timezone.ts](../server/src/scheduling/timezone.ts) | Subtracts in local timezone | Off-by-one day |
| UTC schedule | Utility | [timezone.ts](../server/src/scheduling/timezone.ts) | Converts to UTC Date | Queue delay uses UTC |

### Flow: Send Notification

| Step | Owner | File | What happens | Risk |
| --- | --- | --- | --- | --- |
| Worker | Queue | [queue.ts](../server/src/scheduling/queue.ts) | Dispatches `send-notification` | Provider outage |
| Event guard | Notification | [notifications/service.ts](../server/src/notifications/service.ts) | Sends only scheduled events | Duplicate sends |
| Status | Notification | [notifications/service.ts](../server/src/notifications/service.ts) | Marks sent or failed | Retry policy incomplete |

## Stack Mastery

**Timezone-aware scheduling:** [timezone.ts](../server/src/scheduling/timezone.ts) is the key interview example. Junior answer: "store dates." Mid-level: "store local date plus timezone and compute UTC fire time." Senior: "handle DST, user timezone changes, idempotent jobs, duplicate prevention, and provider retries."

**BullMQ delayed jobs:** [queue.ts](../server/src/scheduling/queue.ts) separates scheduling from sending. Strong answer includes job ids, retries, repeatable sweeps, and missed job recovery.

**Notification preferences:** [preferences.ts](../server/src/notifications/preferences.ts) centralizes reminder days/channels/digest settings.

**Spending analytics:** [analytics/service.ts](../server/src/analytics/service.ts) normalizes cadences into monthly/annual costs.

## Pattern Cards

### Pattern: Local Date Plus Timezone

**Problem:** Renewals are calendar events, not just instants.
**Real example:** [schema.prisma](../server/prisma/schema.prisma), [timezone.ts](../server/src/scheduling/timezone.ts).
**Failure modes:** UTC-only storage causing wrong reminder day.

### Pattern: Notification Event Ledger

**Problem:** Scheduled notifications need lifecycle state.
**Real example:** [schema.prisma](../server/prisma/schema.prisma), [notifications/service.ts](../server/src/notifications/service.ts).
**Failure modes:** sending directly without durable event row.

### Pattern: Cadence Normalization

**Problem:** Compare weekly/monthly/yearly costs.
**Real example:** [analytics/service.ts](../server/src/analytics/service.ts).
**Failure modes:** treating all amounts as monthly.

## Code Reading Gym

Annotation drills:

1. Annotate [timezone.ts](../server/src/scheduling/timezone.ts): local date, zone, UTC conversion.
2. Annotate [subscriptions/service.ts](../server/src/subscriptions/service.ts): event creation and enqueue.
3. Annotate [queue.ts](../server/src/scheduling/queue.ts): delayed vs repeatable jobs.
4. Annotate [notifications/service.ts](../server/src/notifications/service.ts): status transitions.
5. Annotate [analytics/service.ts](../server/src/analytics/service.ts): cadence math.

Fake-code contrast:

```ts
// Illustrative fake code: not from this repo.
const reminderAt = new Date(subscription.renewalDate);
reminderAt.setDate(reminderAt.getDate() - 7);
```

Better shape: use local timezone conversion in [timezone.ts](../server/src/scheduling/timezone.ts).

## Quality Engineering

Testing recipes:

- DST boundary reminder date in `America/Los_Angeles`.
- Monthly renewal from January 31 behavior.
- Reminder events created for every preference day/channel.
- Notification event sends only once when status is scheduled.
- Analytics normalizes weekly/monthly/yearly correctly.

Debug scenarios:

1. Reminder arrives a day early: inspect timezone conversion.
2. Duplicate reminder emails: inspect queue job id and event status.
3. User changes preferences but old reminders still send: inspect cancellation strategy.
4. Analytics monthly total is wrong: inspect cadence multiplier.

Security checklist:

- Scope subscriptions and preferences by user.
- Do not expose provider API keys.
- Validate timezone names and local dates.
- Rate-limit notification preference changes if public.
- Include unsubscribe and notification compliance in production.

## Contribution Practice

Good first tickets:

1. Add category cards in UI.
2. Add timezone unit tests.
3. Add notification retry attempts.
4. Add push-provider stub.
5. Add preference UI state.

Mid-level tickets:

1. Cancel/reschedule future events after preference changes.
2. Add digest email generation.
3. Add calendar ICS export.
4. Add multi-currency analytics.

Senior projects:

1. Design robust timezone scheduling for millions of users.
2. Design notification compliance and unsubscribe model.
3. Design analytics warehouse export.

## Interview Prep From This App

System design: Design a bill reminder service. Junior: subscriptions and reminders. Mid-level: preferences, jobs, email. Senior: timezone correctness, DST, idempotency, retries, digest batching, analytics, compliance.

Code review: Block a PR that subtracts days from a UTC date without considering the user's timezone.

Behavioral: "Tell me about a subtle production bug." Use DST/timezone reminders as the example.

## Risk Register

| Risk | Evidence | Impact | Confidence | Suggested fix |
| --- | --- | --- | --- | --- |
| Preference updates do not cancel old events | [subscriptions/service.ts](../server/src/subscriptions/service.ts) | Duplicate/stale reminders | High | Cancel scheduled events by subscription |
| Failed notifications not retried | [notifications/service.ts](../server/src/notifications/service.ts) | Missed reminders | High | Retry with backoff |
| Digest job not fully implemented | [queue.ts](../server/src/scheduling/queue.ts) | Missing digest feature | High | Add digest generator |

## Verification Notes

Created on 2026-07-04. Commands were limited to filesystem writes/reads; no BullMQ, Redis, email provider, builds, or tests were run.
