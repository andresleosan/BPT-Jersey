import { checkoutPageSchema, checkoutRecordSchema, onlinePaymentOptionsSchema, prepareCheckoutSchema, type CheckoutRecord, type OnlineCheckoutMethod, type PrepareCheckoutInput } from "@bpt-jersey/domain/payments";
import { z } from "zod";
import { httpsCallable } from "./callable";
import { getFirebaseFunctions } from "./firebase-client";

async function call(name: string, input: unknown) {
  return (await httpsCallable<unknown, unknown>(getFirebaseFunctions(), name, { limitedUseAppCheckTokens: true })(input)).data;
}
export async function getPaymentOptions() {
  return onlinePaymentOptionsSchema.parse(await call("getOnlinePaymentOptions", null));
}
export async function preparePayment(input: PrepareCheckoutInput) {
  try { return checkoutRecordSchema.parse(await call("preparePaymentCheckout", prepareCheckoutSchema.parse(input))); }
  catch (error) {
    const { code, message } = (error ?? {}) as { code?: string; message?: string };
    // The server writes these for the payer: already paid, already in progress, paused.
    if (code === "functions/failed-precondition" && message) throw new Error(message);
    throw new Error("The payment could not be started. Check your connection and try again. No payment has been confirmed.");
  }
}
export async function listPaymentActivity(invoiceId?: string) {
  return checkoutPageSchema.parse(await call("listPaymentCheckouts", invoiceId ? { invoiceId } : {})).items;
}

const refreshCheckoutResponse = z.strictObject({ checkout: checkoutRecordSchema.nullable() });

export async function refreshPaymentCheckout(invoiceId: string) {
  const { checkout } = refreshCheckoutResponse.parse(
    await call("refreshPaymentCheckout", { invoiceId }),
  );
  if (checkout && checkout.invoiceId !== invoiceId) throw new Error("Unexpected invoice.");
  return checkout;
}

const cityPayOrigin = "https://payments.citypay.com";
const cityPayProviders = new Set(["citypay", "citypay-sandbox"]);

export function hostedCheckoutUrl(checkout: CheckoutRecord): string | null {
  if (!checkout.checkoutUrl) return null;
  try {
    const destination = new URL(checkout.checkoutUrl);
    if (destination.protocol !== "https:" || destination.username || destination.password)
      return null;
    if (cityPayProviders.has(checkout.provider) && destination.origin !== cityPayOrigin)
      return null;
    return destination.href;
  } catch {
    return null;
  }
}

/**
 * Takes the payer to the provider's page for something already saved. An attempt that is still
 * open is resumed, so a second click or a lost response never starts a second charge.
 */
export async function startOnlinePayment(
  recordId: string,
  method: OnlineCheckoutMethod,
): Promise<void> {
  const open = await refreshPaymentCheckout(recordId).catch(() => null);
  if (open?.status === "succeeded") throw new Error("This is already paid. Refresh the page.");
  const checkout =
    open && hostedCheckoutUrl(open)
      ? open
      : await preparePayment({ invoiceId: recordId, method, requestId: crypto.randomUUID() });
  const destination = checkout.status === "requires_action" ? hostedCheckoutUrl(checkout) : null;
  if (!destination)
    throw new Error(
      checkout.status === "review_required"
        ? "Contact the academy before trying another payment. We need to check this attempt."
        : "Online payment is not available right now. Please use bank transfer, or contact the academy.",
    );
  window.location.assign(destination);
}
