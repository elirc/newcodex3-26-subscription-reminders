# 26. Subscription & Bill Reminder Service

A learning scaffold for timezone-aware reminders: users record recurring subscriptions as a local renewal date plus an IANA timezone, the API turns each reminder into a UTC fire time with Luxon, persists a `NotificationEvent`, and enqueues a delayed BullMQ job that sends email through Resend.

## What is actually in the code

- **Subscriptions** with weekly, monthly, quarterly, or yearly cadence, a local renewal date string, and a timezone: [subscriptions/service.ts](server/src/subscriptions/service.ts).
- **Timezone math** with Luxon: local date + 09:00 in the subscription's zone, minus N calendar days in that zone, converted to UTC: [scheduling/timezone.ts](server/src/scheduling/timezone.ts).
- **Reminder preferences** per user (days before, channels, digest day and time): [notifications/preferences.ts](server/src/notifications/preferences.ts).
- **Delayed jobs** with deterministic job ids, plus a repeatable 30-minute sweep that re-enqueues upcoming events: [scheduling/queue.ts](server/src/scheduling/queue.ts).
- **Email delivery** through Resend with `SENT` / `FAILED` status on each event: [notifications/service.ts](server/src/notifications/service.ts).
- **Spending analytics** normalized to monthly and annual totals, grouped by category: [analytics/service.ts](server/src/analytics/service.ts).
- **Dashboard mock** with three hard-coded subscriptions and reminder checkboxes that do nothing yet: [client/src/App.tsx](client/src/App.tsx).

Not in the code despite appearing in the schema or older docs: digest emails (the `weekly-digests` job is a no-op), push delivery (`PUSH` events are marked `SENT` without sending), and anything that starts the BullMQ worker (no file calls `startReminderWorker` or `scheduleDailySweep`).

## Before you run anything

This repo is a standalone copy of `apps/26-subscription-reminders` from the monorepo [elirc/newcodex3](https://github.com/elirc/newcodex3). Server files import `@learning/shared`, and both `tsconfig.json` files extend `../../../tsconfig.base.json`; those only resolve inside the monorepo. The server also needs PostgreSQL (`DATABASE_URL`), Redis (`REDIS_HOST`, `REDIS_PORT`), and a Resend key (`RESEND_API_KEY`). There are no tests and no migrations.

## Where to go next

[docs/upskill.md](docs/upskill.md) traces each flow with line references, teaches local-date scheduling, DST, delayed queues, and at-least-once delivery from this code, lists 15 verified review findings, and gives an exercise ladder whose Checks run with `grep` or plain `node --test` (DST checks use the built-in `Intl` API, so Luxon is not needed). The .NET twin is [elirc/newcodex3-26-subscription-reminders-net](https://github.com/elirc/newcodex3-26-subscription-reminders-net).
