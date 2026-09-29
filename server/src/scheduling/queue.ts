import { Queue, Worker } from "bullmq";
import { PrismaClient } from "@prisma/client";
import { sendNotification } from "../notifications/service.js";

const connection = { host: process.env.REDIS_HOST ?? "localhost", port: Number(process.env.REDIS_PORT ?? 6379) };
const prisma = new PrismaClient();

export const reminderQueue = new Queue("subscription-reminders", { connection });

export async function enqueueNotification(eventId: string, scheduledForUtc: Date) {
  const delay = Math.max(scheduledForUtc.getTime() - Date.now(), 0);
  await reminderQueue.add("send-notification", { eventId }, { delay, jobId: `notification:${eventId}` });
}

export async function scheduleDailySweep() {
  await reminderQueue.add("schedule-upcoming", {}, { repeat: { pattern: "*/30 * * * *" }, jobId: "schedule-upcoming" });
  await reminderQueue.add("weekly-digests", {}, { repeat: { pattern: "0 * * * *" }, jobId: "weekly-digests" });
}

export function startReminderWorker() {
  return new Worker("subscription-reminders", async (job) => {
    if (job.name === "send-notification") return sendNotification(job.data.eventId);
    if (job.name === "schedule-upcoming") {
      const events = await prisma.notificationEvent.findMany({
        where: { status: "SCHEDULED", scheduledForUtc: { lte: new Date(Date.now() + 1000 * 60 * 60 * 24 * 14) } },
        select: { id: true, scheduledForUtc: true },
        take: 200
      });
      for (const event of events) await enqueueNotification(event.id, event.scheduledForUtc);
      return { enqueued: events.length };
    }
    return { skipped: true };
  }, { connection });
}
