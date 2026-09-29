import { PrismaClient } from "@prisma/client";
import type { SessionUser } from "@learning/shared";

const prisma = new PrismaClient();

const annualMultiplier: Record<string, number> = {
  WEEKLY: 52,
  MONTHLY: 12,
  QUARTERLY: 4,
  YEARLY: 1
};

export async function getSpendingAnalytics(actor: SessionUser) {
  const subscriptions = await prisma.subscription.findMany({ where: { userId: actor.id, active: true } });
  const byCategory: Record<string, number> = {};
  let monthlyCents = 0;
  let annualCents = 0;

  for (const subscription of subscriptions) {
    const annual = subscription.amountCents * annualMultiplier[subscription.cadence];
    const monthly = Math.round(annual / 12);
    monthlyCents += monthly;
    annualCents += annual;
    byCategory[subscription.category] = (byCategory[subscription.category] ?? 0) + monthly;
  }

  return { monthlyCents, annualCents, byCategory, count: subscriptions.length };
}
