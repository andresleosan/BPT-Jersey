import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onRequest, type CallableRequest } from "firebase-functions/v2/https";
import type { CheckoutRecord } from "@bpt-jersey/domain/payments";
import { onCallWithFreshAppCheck } from "../auth/app-check.js";
import { browserAdminCallableOptions } from "../auth/callable-options.js";
import { financeCallableServices } from "../finance/finance-callables.js";
import { cityPayLiveSecrets, getOnlinePaymentProvider } from "./online-provider.js";
import { CityPayVerificationUnavailable } from "./citypay-sandbox.js";
import { payableKind } from "./payables.js";
import {
  listOnlineCheckouts,
  payerActor,
  paymentActor,
  prepareOnlineCheckout,
  recoverNotifiedPayment,
  refreshOnlineCheckout,
  settleOnlinePayment,
} from "./online-checkout.js";

const options = { ...browserAdminCallableOptions, consumeAppCheckToken: true };
const providerOptions = { ...options, secrets: cityPayLiveSecrets };

// Check the deployed network and secret bindings once per cold start during commissioning.
if (
  process.env.K_SERVICE &&
  process.env.FUNCTION_TARGET === "getOnlinePaymentOptions" &&
  process.env.CITYPAY_LIVE_CHECKOUT_MODE === "off" &&
  process.env.CITYPAY_LIVE_CHECK_CONNECTION === "true"
) {
  const provider = getOnlinePaymentProvider();
  if (provider.name === "citypay" && provider.checkConnection) {
    try {
      await provider.checkConnection();
      console.info("CityPay readiness: authenticated, ping OK, active GBP merchant verified");
    } catch {
      console.error("CityPay readiness: connection or merchant verification failed");
    }
  } else {
    console.error("CityPay readiness: missing configuration");
  }
}

function publicCheckout(
  record: CheckoutRecord,
  allowResume: boolean,
): Omit<CheckoutRecord, "providerToken"> {
  const checkout = { ...record };
  delete checkout.providerToken;
  if (!allowResume) checkout.checkoutUrl = null;
  return checkout;
}

/** Payables are owned by the account itself; invoices keep the stricter member check. */
function checkoutActor(request: CallableRequest<unknown>) {
  const id = (request.data as { invoiceId?: unknown } | null)?.invoiceId;
  return typeof id === "string" && payableKind(id) ? payerActor(request) : paymentActor(request);
}

export const getOnlinePaymentOptions = onCallWithFreshAppCheck(providerOptions, async (request) => {
  const actor = await payerActor(request);
  if (request.data !== null)
    throw new HttpsError("invalid-argument", "Invalid payment options request.");
  const provider = getOnlinePaymentProvider(actor.academyId, actor.userId);
  return {
    provider: provider.name,
    methods: provider.acceptsNewCheckouts === false ? [] : provider.methods,
    checkoutMode: provider.checkoutMode ?? "off",
  };
});
export const preparePaymentCheckout = onCallWithFreshAppCheck(providerOptions, async (request) => {
  const actor = await checkoutActor(request);
  const provider = getOnlinePaymentProvider(actor.academyId, actor.userId);
  const checkout = await prepareOnlineCheckout(getFirestore(), actor, request.data, provider);
  return publicCheckout(
    checkout,
    provider.name === checkout.provider && provider.acceptsNewCheckouts !== false,
  );
});
export const listPaymentCheckouts = onCallWithFreshAppCheck(options, async (request) => {
  const actor = await paymentActor(request);
  const history = await listOnlineCheckouts(getFirestore(), actor, request.data);
  return { items: history.items.map((item) => publicCheckout(item, false)) };
});
export const refreshPaymentCheckout = onCallWithFreshAppCheck(providerOptions, async (request) => {
  const actor = await checkoutActor(request);
  const provider = getOnlinePaymentProvider(actor.academyId, actor.userId);
  const { checkout } = await refreshOnlineCheckout(
    getFirestore(),
    actor,
    request.data,
    provider,
    financeCallableServices().store,
  );
  return {
    checkout: checkout
      ? publicCheckout(
          checkout,
          provider.name === checkout.provider && provider.acceptsNewCheckouts !== false,
        )
      : null,
  };
});

/** Record provider-authenticated notifications independently of customer checkout availability. */
export const onlinePaymentWebhook = onRequest(
  { cors: false, invoker: "public", timeoutSeconds: 60, secrets: cityPayLiveSecrets },
  async (request, response) => {
    if (request.method !== "POST") {
      response.set("Allow", "POST").status(405).end();
      return;
    }
    const provider = getOnlinePaymentProvider();
    if (provider.name === "unconfigured" || provider.methods.length === 0) {
      response.status(503).send("Payment provider is not connected.");
      return;
    }
    if (request.rawBody.length > 65536) {
      response.status(413).end();
      return;
    }
    let event;
    try {
      event = await provider.verifyWebhook(request.rawBody, request.headers);
    } catch (error) {
      if (error instanceof CityPayVerificationUnavailable) {
        response.status(503).send("Payment notification could not be verified yet.");
        return;
      }
      try {
        event = await recoverNotifiedPayment(getFirestore(), provider, request.rawBody);
      } catch {
        response.status(503).send("Payment status could not be verified yet.");
        return;
      }
      if (!event) {
        console.warn("Payment notification rejected: no verified payment");
        response.status(400).send("Invalid payment notification.");
        return;
      }
      console.info("Payment confirmed by independent Paylink and transaction lookup");
    }
    try {
      await settleOnlinePayment(getFirestore(), financeCallableServices().store, provider, event);
      response.status(204).end();
    } catch {
      // A non-2xx response asks the provider to retry. Never expose or log its raw payload.
      response.status(503).send("Payment notification requires reconciliation.");
    }
  },
);
