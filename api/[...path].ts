import express from "express";
import rateLimit from "express-rate-limit";
import cancelHandler from "./_handlers/orders/cancel";
import returnRequestHandler from "./_handlers/returns/request";
import refundRequestHandler from "./_handlers/refunds/request";
import updateStatusHandler from "./_handlers/requests/update-status";
import sendEmailOtpHandler from "./_handlers/auth/send-email-otp";
import verifyEmailOtpHandler from "./_handlers/auth/verify-email-otp";
import deliveryNotificationHandler from "./_handlers/notifications/delivery";
import registerTokenHandler from "./_handlers/push/register-token";
import sendNotificationHandler from "./_handlers/notifications/send";
import campaignsHandler from "./_handlers/campaigns/manage";
import trackNotificationHandler from "./_handlers/notifications/track";
import segmentsHandler from "./_handlers/segments/index";
import createPaymentOrderHandler from "./_handlers/payment/create-order";
import verifyPaymentHandler from "./_handlers/payment/verify";
import { initializeFirebaseAdmin } from "./_utils";
import { cicdRouter } from "../src/backend/cicd/routes";
import { searchRouter } from "../src/backend/search/routes";
import { adminNotificationsCleanupHandler, adminNotificationsPurgeHandler } from "./_handlers/notifications/admin-cleanup";

initializeFirebaseAdmin();

const app = express();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests from this IP, please try again later." }
});
app.use(limiter);

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

app.use("/api/v1/cicd", cicdRouter);
app.use("/api/cicd", cicdRouter);
app.use("/v1/cicd", cicdRouter);

// Search API Router
app.use(["/api/search", "/search"], searchRouter);

// Health Check
app.get(["/api/health", "/health"], (req, res) => {
  res.json({ status: "ok", name: "ViBa Mart API" });
});

// Email OTP
app.post(["/api/auth/send-email-otp", "/auth/send-email-otp"], sendEmailOtpHandler);
app.post(["/api/auth/verify-email-otp", "/auth/verify-email-otp"], verifyEmailOtpHandler);

// Payments
app.options(["/api/payment/create-order", "/payment/create-order"], createPaymentOrderHandler);
app.options(["/api/payment/verify", "/payment/verify"], verifyPaymentHandler);
app.post(["/api/payment/create-order", "/payment/create-order"], createPaymentOrderHandler);
app.post(["/api/payment/verify", "/payment/verify"], verifyPaymentHandler);

// Orders, Returns, Refunds, Requests & Notifications
app.post(["/api/orders/cancel", "/orders/cancel"], cancelHandler);
app.post(["/api/returns/request", "/returns/request"], returnRequestHandler);
app.post(["/api/refunds/request", "/refunds/request"], refundRequestHandler);
app.post(["/api/requests/update-status", "/requests/update-status"], updateStatusHandler);
app.post(["/api/notifications/delivery", "/notifications/delivery"], deliveryNotificationHandler);

// Push Notifications & AI Engagement Engine APIs
app.post(["/api/push/register", "/api/push/register-token", "/push/register-token"], registerTokenHandler);
app.post(["/api/notifications/send", "/notifications/send"], sendNotificationHandler);
app.all(["/api/campaigns/manage", "/campaigns/manage", "/api/campaigns/create"], campaignsHandler);
app.post(["/api/notifications/track", "/notifications/track"], trackNotificationHandler);
app.get(["/api/segments", "/segments"], segmentsHandler);

// Admin Notifications Automated Cleanup & Purge APIs
app.post(["/api/admin/notifications/cleanup", "/admin/notifications/cleanup"], adminNotificationsCleanupHandler);
app.post(["/api/admin/notifications/purge-all", "/admin/notifications/purge-all"], adminNotificationsPurgeHandler);

export default app;
