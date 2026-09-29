import { PrismaClient } from "@prisma/client";
import { NotFoundError, type SessionUser } from "@learning/shared";
import { reminderFireTimeUtc, nextRenewalLocalDate, assertValidTimezone } from "../scheduling/timezone.js";
import { enqueueNotification } from "../scheduling/queue.js";

const prisma = new PrismaClient();

export async function createSubscription(actor: SessionUser, input: {
  name: string;
  category: string;
  amountCents: number;
  currency?: string;
  cadence: "WEEKLY" | "MONTHLY" | "QUARTERLY" | "YEARLY";
  renewalLocalDate: string;
  timezone: string;
}) {
  assertValidTimezone(input.timezone);

  const subscription = await prisma.subscription.create({
    data: {
      userId: actor.id,
      name: input.name,
      category: input.category,
      amountCents: input.amountCents,
      currency: input.currency ?? "USD",
      cadence: input.cadence,
      renewalLocalDate: input.renewalLocalDate,
      timezone: input.timezone
    }
  });

  await scheduleSubscriptionReminders(actor.id, subscription.id);
  return subscription;
}

export async function scheduleSubscriptionReminders(userId: string, subscriptionId: string) {
  const subscription = await prisma.subscription.findFirst({ where: { id: subscriptionId, userId, active: true }, include: { user: { include: { preferences: true } } } });
  if (!subscription) throw new NotFoundError("Subscription");

  const preferences = subscription.user.preferences ?? await prisma.notificationPreference.create({ data: { userId } });
  const events = [];
  for (const daysBefore of preferences.reminderDaysBefore) {
    for (const channel of preferences.channels) {
      const scheduledForUtc = reminderFireTimeUtc(subscription.renewalLocalDate, subscription.timezone, daysBefore);
      const event = await prisma.notificationEvent.create({
        data: {
          userId,
          subscriptionId,
          channel,
          scheduledForUtc,
          payload: { subscriptionName: subscription.name, daysBefore, renewalLocalDate: subscription.renewalLocalDate }
        }
      });
      await enqueueNotification(event.id, scheduledForUtc);
      events.push(event);
    }
  }
  return events;
}

export async function advanceRenewal(actor: SessionUser, subscriptionId: string) {
  const subscription = await prisma.subscription.findFirst({ where: { id: subscriptionId, userId: actor.id } });
  if (!subscription) throw new NotFoundError("Subscription");
  const renewalLocalDate = nextRenewalLocalDate(subscription.renewalLocalDate, subscription.cadence, subscription.timezone);
  const updated = await prisma.subscription.update({ where: { id: subscription.id }, data: { renewalLocalDate } });
  await scheduleSubscriptionReminders(actor.id, subscription.id);
  return updated;
}

export async function listSubscriptions(actor: SessionUser) {
  return prisma.subscription.findMany({ where: { userId: actor.id, active: true }, orderBy: { renewalLocalDate: "asc" } });
}
