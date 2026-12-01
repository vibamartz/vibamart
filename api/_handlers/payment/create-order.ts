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
    lower.includes('your_') ||
    lower.includes('dummy') ||
    lower.includes('placeholder') ||
    lower.includes('paste_') ||
    trimmed === 'YOUR_RAZORPAY_KEY_ID' ||
    trimmed === 'YOUR_RAZORPAY_KEY_SECRET'
  );
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { amount, currency } = req.body || {};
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
      throw new Error("Razorpay credentials are not configured in environment variables.");
    }

    const razorpay = new Razorpay({
      key_id: key_id!.trim(),
      key_secret: key_secret!.trim(),
    });

    const options = {
      amount: amountInPaise, // amount in the smallest currency unit (paise)
      currency: currency || "INR",
      receipt: `receipt_${Date.now()}`,
    };

    console.log("Creating Razorpay order with options:", JSON.stringify(options));
    const order = await razorpay.orders.create(options);

    res.json({ success: true, order, key_id: key_id!.trim() });
  } catch (error: any) {
    console.error("Razorpay Order Creation Error:", error);
    const isConfigError = error.message && (error.message.includes("configured") || error.message.includes("credentials"));
    res.status(isConfigError ? 400 : 500).json({
      success: false,
      error: error.description || error.error?.description || error.message || "Failed to create Razorpay order",
      code: error.code || error.error?.code || (isConfigError ? "CONFIG_ERROR" : "UNKNOWN_ERROR"),
    });
  }
}
