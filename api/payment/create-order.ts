import Razorpay from "razorpay";

function setCorsHeaders(res: any) {
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS,PATCH,DELETE,POST,PUT");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization"
  );
}

function isPlaceholderCredential(val?: string): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  return (
    lower.includes("your_") ||
    lower.includes("dummy") ||
    lower.includes("placeholder") ||
    lower.includes("paste_") ||
    trimmed === "YOUR_RAZORPAY_KEY_ID" ||
    trimmed === "YOUR_RAZORPAY_KEY_SECRET"
  );
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    res.status(200).end();
    return;
  }

  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed" });
  }

  let bodyData = req.body;
  if (typeof bodyData === "string") {
    try {
      bodyData = JSON.parse(bodyData);
    } catch {
      bodyData = {};
    }
  }
  const { amount, currency } = bodyData || {};

  try {
    const amountInPaise = Math.round(Number(amount) * 100);
    if (!Number.isFinite(amountInPaise) || amountInPaise < 100) {
      return res.status(400).json({
        success: false,
        error: "Invalid payment amount. Minimum payable amount is ₹1.",
        code: "INVALID_AMOUNT",
      });
    }

    const key_id = process.env.RAZORPAY_KEY_ID || process.env.VITE_RAZORPAY_KEY_ID;
    const key_secret = process.env.RAZORPAY_KEY_SECRET;

    if (isPlaceholderCredential(key_id) || isPlaceholderCredential(key_secret)) {
      return res.status(400).json({
        success: false,
        error: "Razorpay credentials are not configured in environment variables.",
        code: "CONFIG_ERROR",
      });
    }

    const razorpay = new Razorpay({
      key_id: key_id!.trim(),
      key_secret: key_secret!.trim(),
    });

    const options = {
      amount: amountInPaise,
      currency: currency || "INR",
      receipt: `receipt_${Date.now()}`,
    };

    const order = await razorpay.orders.create(options);

    return res.status(200).json({ success: true, order, key_id: key_id!.trim() });
  } catch (error: any) {
    console.error("Razorpay Order Creation Error:", error);
    return res.status(500).json({
      success: false,
      error: error?.description || error?.error?.description || error?.message || "Failed to create Razorpay order",
      code: error?.code || error?.error?.code || "UNKNOWN_ERROR",
    });
  }
}
