export interface PaymentDetails {
  amount: number; // Amount in INR
  currency?: string;
  name?: string;
  description?: string;
  preferredMethod?: 'razorpay' | 'upi' | 'card' | 'netbanking' | 'wallet';
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
}

export interface PaymentResult {
  success: boolean;
  verified?: boolean;
  paymentId?: string;
  orderId?: string;
  signature?: string;
  method?: string;
  error?: string;
}

const RAZORPAY_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

function isPlaceholderKey(val?: string): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  return (
    lower.includes('your_') ||
    lower.includes('dummy') ||
    lower.includes('placeholder') ||
    lower.includes('paste_') ||
    trimmed === 'YOUR_RAZORPAY_KEY_ID'
  );
}

function sanitizeContact(contact?: string): string {
  if (!contact) return '';
  const cleaned = contact.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('+')) {
    return cleaned.slice(0, 15);
  }
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  return digits.slice(-10);
}

/**
 * Dynamically loads the Razorpay checkout script if not already available in DOM.
 */
export const loadRazorpayScript = (): Promise<boolean> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      return resolve(false);
    }
    if ((window as any).Razorpay) {
      return resolve(true);
    }

    let settled = false;
    const finish = (ok: boolean) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeoutId);
        resolve(ok);
      }
    };

    const timeoutId = setTimeout(() => {
      finish(Boolean((window as any).Razorpay));
    }, 10000);

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_SCRIPT_URL}"]`
    );

    if (existingScript) {
      if ((window as any).Razorpay || existingScript.dataset.loaded === 'true') {
        return finish(Boolean((window as any).Razorpay));
      }
      if (existingScript.dataset.failed === 'true') {
        existingScript.remove();
      } else {
        existingScript.addEventListener('load', () => {
          existingScript.dataset.loaded = 'true';
          finish(Boolean((window as any).Razorpay));
        }, { once: true });
        existingScript.addEventListener('error', () => {
          existingScript.dataset.failed = 'true';
          finish(false);
        }, { once: true });
        return;
      }
    }

    const script = document.createElement('script');
    script.src = RAZORPAY_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = 'true';
      finish(Boolean((window as any).Razorpay));
    };
    script.onerror = () => {
      script.dataset.failed = 'true';
      finish(false);
    };
    document.head.appendChild(script);
  });
};

/**
 * Main payment entry point for Razorpay gateway with mandatory server-side order creation & signature verification.
 */
export const processPayment = async (
  details: PaymentDetails
): Promise<PaymentResult> => {
  const {
    amount,
    currency = 'INR',
    name = 'ViBa Mart',
    description = 'Purchase Payment',
    preferredMethod = 'razorpay',
    prefill,
  } = details;

  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount < 1) {
    return {
      success: false,
      verified: false,
      error: 'Invalid payment amount. Minimum payable amount is ₹1.',
    };
  }

  let backendOrder: any = null;
  let razorpayKey = '';

  // 1. Create Razorpay order on backend (required for secure signature verification)
  try {
    const res = await fetch('/api/payment/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: numericAmount, currency }),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success || !data?.order?.id) {
      return {
        success: false,
        verified: false,
        error: data?.error || 'Unable to initialize payment order. Please try again.',
      };
    }

    backendOrder = data.order;
    razorpayKey = data.key_id || '';
  } catch (e: any) {
    console.error('Backend Razorpay order endpoint failed:', e);
    return {
      success: false,
      verified: false,
      error: 'Payment service is unreachable. Please check your connection and try again.',
    };
  }

  // 2. Fallback to client environment key only if backend did not return key_id
  if (!razorpayKey) {
    razorpayKey =
      (import.meta as any).env?.VITE_RAZORPAY_KEY_ID ||
      (process as any).env?.RAZORPAY_KEY_ID ||
      '';
  }

  if (isPlaceholderKey(razorpayKey)) {
    return {
      success: false,
      verified: false,
      error: 'Razorpay payment gateway is not configured.',
    };
  }

  // 3. Load Razorpay Checkout SDK
  const sdkLoaded = await loadRazorpayScript();
  if (!sdkLoaded || !(window as any).Razorpay) {
    return {
      success: false,
      verified: false,
      error: 'Razorpay SDK failed to load. Please check your internet connection.',
    };
  }

  // 4. Open Razorpay Checkout modal & verify payment signature on backend
  return new Promise((resolve) => {
    let settled = false;
    const settle = (result: PaymentResult) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    try {
      const cleanContact = sanitizeContact(prefill?.contact);
      const prefillData: Record<string, string> = {};
      if (prefill?.name?.trim()) prefillData.name = prefill.name.trim();
      if (prefill?.email?.trim()) prefillData.email = prefill.email.trim();
      if (cleanContact.length >= 10) prefillData.contact = cleanContact;

      const options: any = {
        key: razorpayKey,
        amount: backendOrder.amount ?? Math.round(numericAmount * 100),
        currency: backendOrder.currency || currency,
        order_id: backendOrder.id,
        name,
        description,
        prefill: prefillData,
        theme: {
          color: '#16a34a',
        },
        retry: {
          enabled: true,
          max_count: 3,
        },
        handler: async function (response: any) {
          if (!response?.razorpay_order_id || !response?.razorpay_payment_id || !response?.razorpay_signature) {
            settle({
              success: false,
              verified: false,
              error: 'Incomplete payment response received from Razorpay.',
            });
            return;
          }

          try {
            const verifyRes = await fetch('/api/payment/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });

            const verifyData = await verifyRes.json().catch(() => null);
            if (!verifyRes.ok || !verifyData?.success || !verifyData?.verified) {
              settle({
                success: false,
                verified: false,
                error: verifyData?.message || 'Payment verification failed. Your order was not marked as paid.',
              });
              return;
            }

            settle({
              success: true,
              verified: true,
              paymentId: response.razorpay_payment_id,
              orderId: response.razorpay_order_id,
              signature: response.razorpay_signature,
              method: preferredMethod === 'upi' ? 'upi' : 'razorpay',
            });
          } catch (err) {
            console.error('Payment verification request failed:', err);
            settle({
              success: false,
              verified: false,
              error: 'Could not verify payment with server. Please contact support if amount was debited.',
            });
          }
        },
        modal: {
          confirm_close: true,
          ondismiss: function () {
            settle({
              success: false,
              verified: false,
              error: 'Payment cancelled by user',
            });
          },
        },
      };

      const rzp = new (window as any).Razorpay(options);
      rzp.on('payment.failed', function (response: any) {
        settle({
          success: false,
          verified: false,
          error: response?.error?.description || response?.error?.reason || 'Payment failed',
        });
      });
      rzp.open();
    } catch (err: any) {
      console.error('Razorpay SDK initialization failed:', err);
      settle({
        success: false,
        verified: false,
        error: err?.message || 'Failed to open Razorpay checkout.',
      });
    }
  });
};
