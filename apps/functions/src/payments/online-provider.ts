import type {
  CheckoutRecord,
  OnlineCheckoutMode,
  OnlinePaymentMethod,
  VerifiedPaymentEvent,
} from "@bpt-jersey/domain/payments";
import { configuredCityPayLive, configuredCityPaySandbox } from "./citypay-sandbox.js";
export { cityPayLiveSecrets } from "./citypay-sandbox.js";

export type PaymentCheckoutInspection =
  | { status: "pending" | "cancelled" | "expired" }
  | { status: "succeeded"; event: VerifiedPaymentEvent };

export type OnlinePaymentProvider = Readonly<{
  name: string;
  methods: readonly OnlinePaymentMethod[];
  checkoutOrigins: readonly string[];
  safeCheckoutRetry?: false;
  acceptsNewCheckouts?: boolean;
  checkoutMode?: OnlineCheckoutMode;
  checkConnection?: () => Promise<void>;
  createCheckout: (
    checkout: CheckoutRecord,
    returnUrl: string,
  ) => Promise<{
    providerCheckoutId: string;
    providerToken?: string;
    checkoutUrl: string;
  }>;
  inspectCheckout?: (checkout: CheckoutRecord) => Promise<PaymentCheckoutInspection>;
  notificationLookup?: (rawBody: Buffer) => { academyId: string; checkoutId: string } | null;
  /** Verify the signature, transaction timestamp and merchant account before returning an event.
   * Never parse an unsigned body as a successful payment. Do not log this input. */
  verifyWebhook: (
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ) => Promise<VerifiedPaymentEvent>;
}>;

export function getOnlinePaymentProvider(
  academyId?: string,
  userId?: string,
): OnlinePaymentProvider {
  return (
    configuredCityPaySandbox(academyId) ??
    configuredCityPayLive(academyId, userId) ?? {
      name: "unconfigured",
      methods: [],
      checkoutOrigins: [],
      async createCheckout() {
        throw new Error("provider_unconfigured");
      },
      async verifyWebhook() {
        throw new Error("provider_unconfigured");
      },
    }
  );
}
