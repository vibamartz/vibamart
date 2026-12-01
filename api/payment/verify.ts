import crypto from "crypto";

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
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ success: false, error: "Method not allowed" });

  let bodyData = req.body;
  if (typeof bodyData === "string") {
    try {
      bodyData = JSON.parse(bodyData);
    } catch {
      bodyData = {};
    }
  }
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = bodyData || {};
  const key_secret = process.env.RAZORPAY_KEY_SECRET;

  if (isPlaceholderCredential(key_secret)) {
    return res.status(500).json({
      success: false,
      verified: false,
      message: "Payment verification is not configured on the server.",
    });
  }

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return res.status(400).json({
      success: false,
      verified: false,
      message: "Missing required Razorpay payment verification parameters.",
    });
  }

  try {
    const body = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expectedSignature = crypto
      .createHmac("sha256", key_secret!.trim())
      .update(body)
      .digest("hex");

    const expectedBuf = Buffer.from(expectedSignature, "utf8");
    const actualBuf = Buffer.from(String(razorpay_signature), "utf8");
    const isValid = expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (isValid) {
      return res.status(200).json({
        success: true,
        verified: true,
        message: "Payment verified successfully",
        razorpay_order_id,
        razorpay_payment_id,
      });
    }

    return res.status(400).json({
      success: false,
      verified: false,
      message: "Invalid payment signature",
    });
  } catch (e: any) {
    console.error("Signature verification failed:", e);
    return res.status(500).json({
      success: false,
      verified: false,
      message: "Payment signature verification error",
    });
  }
}
