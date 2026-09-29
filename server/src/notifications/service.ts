import { PrismaClient } from "@prisma/client";
import { Resend } from "resend";

const prisma = new PrismaClient();
const resend = new Resend(process.env.RESEND_API_KEY ?? "re_learning");

export async function sendNotification(eventId: string) {
  const event = await prisma.notificationEvent.findUnique({
    where: { id: eventId },
    include: { user: true, subscription: true }
  });
  if (!event || event.status !== "SCHEDULED") return { skipped: true };

  try {
    if (event.channel === "EMAIL") {
      await resend.emails.send({
        from: process.env.EMAIL_FROM ?? "reminders@example.com",
        to: event.user.email,
        subject: event.subscription ? `${event.subscription.name} renews soon` : "Your subscription digest",
        html: `<p>${event.payload && JSON.stringify(event.payload)}</p>`
      });
    }

    return prisma.notificationEvent.update({ where: { id: event.id }, data: { status: "SENT", sentAt: new Date() } });
  } catch (error) {
    return prisma.notificationEvent.update({
      where: { id: event.id },
      data: { status: "FAILED", error: error instanceof Error ? error.message : "Unknown error" }
    });
  }
}
