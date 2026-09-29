import cors from "cors";
import express from "express";
import helmet from "helmet";
import { errorHandler } from "@learning/shared";
import subscriptionRoutes from "./subscriptions/routes.js";

const app = express();

app.use(helmet());
app.use(cors({ origin: process.env.WEB_ORIGIN ?? "http://localhost:5173", credentials: true }));
app.use(express.json());
app.use((req, _res, next) => {
  req.user = { id: req.header("x-user-id") ?? "subs-user-1", email: req.header("x-user-email") ?? "subs@example.com", roles: ["member"] };
  next();
});

app.get("/health", (_req, res) => res.json({ ok: true, service: "subscription-reminders" }));
app.use("/api/subscriptions", subscriptionRoutes);
app.use(errorHandler);

app.listen(process.env.PORT ?? 4026, () => {
  console.log("Subscription reminders API listening");
});
