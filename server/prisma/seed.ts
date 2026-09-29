import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  await prisma.notificationEvent.deleteMany();
  await prisma.notificationPreference.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.user.deleteMany();

  const user = await prisma.user.create({ data: { id: "subs-user-1", email: "subs@example.com", name: "Subscription User", timezone: "America/Los_Angeles" } });
  await prisma.notificationPreference.create({ data: { userId: user.id, reminderDaysBefore: [7, 1], channels: ["EMAIL"], digestDayOfWeek: 1, digestLocalTime: "08:00" } });
  await prisma.subscription.createMany({
    data: [
      { userId: user.id, name: "Netflix", category: "Entertainment", amountCents: 2299, cadence: "MONTHLY", renewalLocalDate: "2026-08-12", timezone: "America/Los_Angeles" },
      { userId: user.id, name: "Rent", category: "Housing", amountCents: 240000, cadence: "MONTHLY", renewalLocalDate: "2026-08-01", timezone: "America/Los_Angeles" }
    ]
  });
}

main().finally(async () => prisma.$disconnect());
