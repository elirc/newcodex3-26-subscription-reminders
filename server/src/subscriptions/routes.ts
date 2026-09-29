import { Router } from "express";
import { z } from "zod";
import { asyncRoute, requireAuth, type AuthedRequest } from "@learning/shared";
import { getSpendingAnalytics } from "../analytics/service.js";
import { getPreferences, updatePreferences } from "../notifications/preferences.js";
import { advanceRenewal, createSubscription, listSubscriptions } from "./service.js";

const router = Router();

const subscriptionSchema = z.object({
  name: z.string().min(1),
  category: z.string().min(1),
  amountCents: z.number().int().positive(),
  currency: z.string().default("USD"),
  cadence: z.enum(["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]),
  renewalLocalDate: z.string(),
  timezone: z.string()
});

router.get("/", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  res.json({ subscriptions: await listSubscriptions(req.user!) });
}));

router.post("/", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  res.status(201).json({ subscription: await createSubscription(req.user!, subscriptionSchema.parse(req.body)) });
}));

router.post("/:subscriptionId/advance", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  res.json({ subscription: await advanceRenewal(req.user!, req.params.subscriptionId) });
}));

router.get("/analytics/spending", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  res.json(await getSpendingAnalytics(req.user!));
}));

router.get("/preferences/notifications", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  res.json({ preferences: await getPreferences(req.user!) });
}));

router.put("/preferences/notifications", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const input = z.object({
    reminderDaysBefore: z.array(z.number().int().min(0).max(365)),
    channels: z.array(z.enum(["EMAIL", "PUSH"])).min(1),
    digestDayOfWeek: z.number().int().min(1).max(7),
    digestLocalTime: z.string()
  }).parse(req.body);
  res.json({ preferences: await updatePreferences(req.user!, input) });
}));

export default router;
