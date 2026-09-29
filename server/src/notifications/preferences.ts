import { PrismaClient } from "@prisma/client";
import { type SessionUser } from "@learning/shared";

const prisma = new PrismaClient();

export async function getPreferences(actor: SessionUser) {
  return prisma.notificationPreference.upsert({
    where: { userId: actor.id },
    create: { userId: actor.id },
    update: {}
  });
}

export async function updatePreferences(actor: SessionUser, input: { reminderDaysBefore: number[]; channels: Array<"EMAIL" | "PUSH">; digestDayOfWeek: number; digestLocalTime: string }) {
  return prisma.notificationPreference.upsert({
    where: { userId: actor.id },
    create: { userId: actor.id, ...input },
    update: input
  });
}
