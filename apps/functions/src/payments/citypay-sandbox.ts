import { createHash, timingSafeEqual } from "node:crypto";
import { defineSecret } from "firebase-functions/params";
import { z } from "zod";
import {
  verifiedPaymentEventSchema,
  type CheckoutRecord,
  type OnlineCheckoutMode,
} from "@bpt-jersey/domain/payments";
import type { OnlinePaymentProvider } from "./online-provider.js";

const hostedOrigin = "https://payments.citypay.com";
const liveProject = "bptjersey-f5a25";
const endpoints = {
  test: { origin: "https://sandbox.citypay.com", name: "citypay-sandbox", approvalCode: "001" },
  live: { origin: "https://api.citypay.com", name: "citypay", approvalCode: "000" },
} as const;
// Declared only once CityPay is configured: a declared secret that does not exist blocks every
// functions deploy, payments or not.
const separateClientLicence = process.env.CITYPAY_LIVE_SEPARATE_CLIENT_LICENCE === "true";
export const cityPayLiveSecrets = process.env.CITYPAY_LIVE_ACADEMY_ID
  ? [
      defineSecret("CITYPAY_LIVE_LICENCE_KEY"),
      ...(separateClientLicence ? [defineSecret("CITYPAY_LIVE_CLIENT_LICENCE_KEY")] : []),
    ]
  : [];
const checkoutReference = z.string().regex(/^checkout-[0-9a-f]{40}$/u);
const minorAmount = z.number().int().positive().max(100_000_000);
const merchantId = z.number().int().positive();
const authCode = z.string().regex(/^[A-Za-z0-9]{1,20}$/u);
const positiveTransaction = z.number().int().positive();

const httpsUrl = z.url({ protocol: /^https$/u }).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && !url.hash;
});
const providerConfig = z.object({
  academyId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u),
  clientId: z.string().trim().min(1).max(64),
  licenceKey: z.string().trim().min(1).max(256),
  clientLicenceKey: z.string().trim().min(1).max(256).optional(),
  merchantId,
  postbackUrl: httpsUrl,
  returnUrl: httpsUrl.optional(),
});

const createdSession = z.object({
  result: z.literal(1),
  mode: z.enum(["test", "live"]),
  token: z.string().min(1).max(256),
  url: z.url(),
});

const approvedPostback = z.object({
  authcode: authCode,
  amount: minorAmount,
  errorcode: z.enum(["000", "001"]),
  merchantid: merchantId,
  transno: positiveTransaction,
  identifier: checkoutReference,
  mode: z.enum(["test", "live"]),
  sha256: z.string().regex(/^[A-Za-z0-9+/]{43}=$/u),
});

const notificationHint = z.object({
  identifier: checkoutReference,
  merchantid: merchantId,
  mode: z.enum(["test", "live"]),
});

const retrievedTransaction = z.object({
  authcode: authCode,
  amount_value: minorAmount,
  currency: z.literal("GBP"),
  datetime: z.iso.datetime({ offset: true }),
  identifier: checkoutReference,
  merchantid: merchantId,
  transno: positiveTransaction,
  // Paylink reports wallet sales as cards; accept an explicit wallet name too.
  instrument: z.string().regex(/^(?:Card|(?:Apple|Google) ?Pay)$/iu),
  bin_credit: z.boolean().optional(),
  bin_debit: z.boolean().optional(),
  // The gateway can report an approved sale before or after it is allocated or settled.
  trans_status: z.enum(["Open", "Allocated", "Settled", "O", "A", "S"]),
  trans_type: z.literal("A"),
  result_id: z.literal(1),
});
const tokenStatus = z.object({
  identifier: checkoutReference,
  mid: merchantId,
  is_paid: z.boolean(),
  is_cancelled: z.boolean().optional(),
  is_expired: z.boolean().optional(),
  is_open_for_payment: z.boolean().optional(),
  amount_paid: z.number().int().nonnegative().optional(),
  trans_no: z.number().int().optional(),
});
const retrievalResponse = z.object({ auths: z.array(z.unknown()).max(5) });
type CityPayConfig = z.input<typeof providerConfig>;

export class CityPayVerificationUnavailable extends Error {
  constructor() {
    super("CityPay transaction could not be confirmed");
  }
}

export function createCityPaySandboxProvider(rawConfig: CityPayConfig): OnlinePaymentProvider {
  return createCityPayProvider(rawConfig, "sandbox", true);
}

function createCityPayProvider(
  rawConfig: CityPayConfig,
  checkoutMode: OnlineCheckoutMode,
  acceptsNewCheckouts: boolean,
): OnlinePaymentProvider {
  const config = providerConfig.parse(rawConfig);
  const mode = checkoutMode === "sandbox" ? "test" : "live";
  const { name, origin, approvalCode } = endpoints[mode];

  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    body?: object,
    apiKey?: string,
  ): Promise<T> {
    // Status URLs contain a Paylink token. Never log the URL, payload or raw exception.
    const operation = path.startsWith("/v6/merchants/")
      ? "merchants"
      : path.endsWith("/status")
        ? "status"
        : path;
    const signal = AbortSignal.timeout(8000);
    let status: number | undefined;
    let code: string | undefined;
    let stage = "network";
    try {
      const response = await fetch(origin + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey === undefined ? {} : { "cp-api-key": apiKey }),
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal,
      });
      status = response.status;
      stage = response.ok ? "invalid_json" : "http";
      const data: unknown = await response.json();
      const error = z.object({ code: z.string().regex(/^[A-Z][0-9]{3}$/u) }).safeParse(data);
      if (error.success) code = error.data.code;
      if (!response.ok) throw new Error();
      stage = code ? "provider" : "invalid_response";
      return schema.parse(data);
    } catch {
      if (mode === "test" || checkoutMode === "off") {
        console.warn(`CityPay ${checkoutMode} request failed`, {
          operation,
          stage: signal.aborted ? "timeout" : stage,
          status,
          code,
        });
      }
      throw new Error("CityPay request failed");
    }
  }

  async function authenticate() {
    const credentials = await request("/v6/authenticate", z.object({ key: z.string().min(1) }), {
      clientid: config.clientId,
      licencekey: config.clientLicenceKey ?? config.licenceKey,
    });
    return credentials.key;
  }

  function assertCheckout(checkout: CheckoutRecord) {
    if (checkout.academyId !== config.academyId || checkout.provider !== name)
      throw new Error("CityPay checkout does not match the configured academy");
    return checkoutReference.parse(checkout.checkoutId);
  }

  async function confirmedEvent(
    apiKey: string,
    transno: number,
    identifier: string,
    amount: number,
    authcode?: string,
  ) {
    const records = await request(
      "/v6/retrieve",
      retrievalResponse,
      { merchantid: config.merchantId, transno },
      apiKey,
    );
    const matches = records.auths
      .map((row) => retrievedTransaction.safeParse(row))
      .flatMap((row) => (row.success ? [row.data] : []))
      .filter(
        (row) =>
          row.merchantid === config.merchantId &&
          row.transno === transno &&
          row.identifier === identifier &&
          row.amount_value === amount &&
          (authcode === undefined || row.authcode === authcode),
      );
    const [transaction] = matches;
    if (matches.length !== 1 || !transaction) throw new CityPayVerificationUnavailable();
    const wallet = /^apple/iu.test(transaction.instrument)
      ? ("apple_pay" as const)
      : /^google/iu.test(transaction.instrument)
        ? ("google_pay" as const)
        : null;
    if (!wallet && (transaction.bin_debit === true) === (transaction.bin_credit === true))
      throw new CityPayVerificationUnavailable();
    const transactionId = `${config.merchantId}-${transno}`;
    return verifiedPaymentEventSchema.parse({
      eventId: transactionId,
      academyId: config.academyId,
      checkoutId: identifier,
      providerCheckoutId: identifier,
      transactionId,
      amountMinor: transaction.amount_value,
      currency: transaction.currency,
      status: "succeeded",
      method: wallet ?? (transaction.bin_debit ? "debit_card" : "credit_card"),
      occurredAt: new Date(transaction.datetime).toISOString(),
    });
  }

  return {
    name,
    // The hosted page offers the wallets CityPay has enabled for this merchant.
    methods: ["debit_card", "credit_card", "apple_pay", "google_pay"],
    checkoutOrigins: [hostedOrigin],
    safeCheckoutRetry: false,
    acceptsNewCheckouts,
    checkoutMode,
    async checkConnection() {
      const key = await authenticate();
      await request("/v6/ping", z.object({ code: z.literal("044") }), {}, key);
      const account = await request(
        "/v6/merchants/" + encodeURIComponent(config.clientId),
        z.object({
          clientid: z.literal(config.clientId),
          merchants: z.array(
            z.object({ merchantid: z.number(), currency: z.string(), status: z.string() }),
          ),
        }),
        undefined,
        key,
      );
      if (
        !account.merchants.some(
          (merchant) =>
            merchant.merchantid === config.merchantId &&
            merchant.currency === "GBP" &&
            merchant.status === "A",
        )
      )
        throw new Error("Active GBP merchant unavailable");
    },
    async createCheckout(checkout, billingReturnUrl) {
      if (!acceptsNewCheckouts) throw new Error("CityPay checkout is paused");
      const identifier = assertCheckout(checkout);
      const returnBase = mode === "live" ? billingReturnUrl : config.returnUrl;
      const returnUrl = returnBase && new URL(httpsUrl.parse(returnBase));
      if (returnUrl) {
        returnUrl.searchParams.set("payment", "return");
        returnUrl.searchParams.set("invoice", checkout.invoiceId);
      }
      const session = await request(
        "/paylink/create",
        createdSession,
        {
          merchantid: config.merchantId,
          amount: checkout.amountMinor,
          currency: checkout.currency,
          identifier,
          config: {
            postback: config.postbackUrl,
            postback_policy: "async",
            ...(mode === "live" ? { options: ["BYPASS_PREAUTH"] } : {}),
            ...(returnUrl
              ? {
                  redirect_success: `GET:${returnUrl.href}`,
                  redirect_failure: `GET:${returnUrl.href}`,
                  return_params: false,
                  redirect_delay: 0,
                }
              : {}),
          },
        },
        await authenticate(),
      );
      if (session.mode !== mode) throw new Error("CityPay checkout environment mismatch");
      return {
        providerCheckoutId: identifier,
        providerToken: session.token,
        checkoutUrl: session.url,
      };
    },
    async inspectCheckout(checkout) {
      const identifier = assertCheckout(checkout);
      if (!checkout.providerToken) return { status: "pending" };
      try {
        const key = await authenticate();
        const state = await request(
          `/paylink/${encodeURIComponent(checkout.providerToken)}/status`,
          tokenStatus,
          undefined,
          key,
        );
        if (state.identifier !== identifier || state.mid !== config.merchantId)
          throw new CityPayVerificationUnavailable();
        if (state.is_paid) {
          if (state.amount_paid !== checkout.amountMinor || !state.trans_no || state.trans_no < 1)
            throw new CityPayVerificationUnavailable();
          return {
            status: "succeeded",
            event: await confirmedEvent(key, state.trans_no, identifier, checkout.amountMinor),
          };
        }
        if (state.is_open_for_payment === false && state.amount_paid === 0) {
          if (state.is_cancelled) return { status: "cancelled" };
          if (state.is_expired) return { status: "expired" };
        }
        return { status: "pending" };
      } catch {
        throw new CityPayVerificationUnavailable();
      }
    },
    notificationLookup(rawBody) {
      try {
        const hint = notificationHint.parse(JSON.parse(rawBody.toString("utf8")));
        if (hint.merchantid !== config.merchantId || hint.mode !== mode) return null;
        return { academyId: config.academyId, checkoutId: hint.identifier };
      } catch {
        return null;
      }
    },
    async verifyWebhook(rawBody) {
      const postback = approvedPostback.safeParse(JSON.parse(rawBody.toString("utf8")));
      if (
        !postback.success ||
        postback.data.merchantid !== config.merchantId ||
        postback.data.mode !== mode ||
        postback.data.errorcode !== approvalCode
      )
        throw new Error("Invalid CityPay postback");
      const { amount, authcode, errorcode, identifier, merchantid, transno, sha256 } =
        postback.data;
      const signedFields = [authcode, amount, errorcode, merchantid, transno, identifier].join("");
      const received = Buffer.from(sha256, "base64");
      const licences = new Set([config.licenceKey, config.clientLicenceKey ?? config.licenceKey]);
      const matches = Array.from(licences, (licence) =>
        timingSafeEqual(
          createHash("sha256")
            .update(signedFields + licence)
            .digest(),
          received,
        ),
      );
      if (!matches.includes(true)) throw new Error("Invalid CityPay postback");

      // The digest excludes currency, settlement status, timestamp and funding type.
      try {
        return await confirmedEvent(await authenticate(), transno, identifier, amount, authcode);
      } catch {
        throw new CityPayVerificationUnavailable();
      }
    },
  };
}

export function configuredCityPaySandbox(academyId?: string): OnlinePaymentProvider | undefined {
  // A sandbox approval must never be written to a real finance ledger.
  if (
    process.env.FUNCTIONS_EMULATOR !== "true" ||
    !process.env.GCLOUD_PROJECT?.startsWith("demo-") ||
    !/^(?:127\.0\.0\.1|localhost):\d+$/u.test(process.env.FIRESTORE_EMULATOR_HOST ?? "")
  )
    return undefined;
  const config = providerConfig.safeParse({
    academyId: process.env.CITYPAY_SANDBOX_ACADEMY_ID,
    clientId: process.env.CITYPAY_SANDBOX_CLIENT_ID,
    licenceKey: process.env.CITYPAY_SANDBOX_LICENCE_KEY,
    clientLicenceKey: process.env.CITYPAY_SANDBOX_CLIENT_LICENCE_KEY,
    merchantId: Number(process.env.CITYPAY_SANDBOX_MERCHANT_ID),
    postbackUrl: process.env.CITYPAY_SANDBOX_POSTBACK_URL,
    returnUrl: process.env.CITYPAY_SANDBOX_RETURN_URL,
  });
  if (!config.success || (academyId !== undefined && academyId !== config.data.academyId))
    return undefined;
  return createCityPaySandboxProvider(config.data);
}

export function configuredCityPayLive(
  academyId?: string,
  userId?: string,
): OnlinePaymentProvider | undefined {
  if (
    process.env.FUNCTIONS_EMULATOR === "true" ||
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.GCLOUD_PROJECT !== liveProject ||
    (separateClientLicence && !process.env.CITYPAY_LIVE_CLIENT_LICENCE_KEY) ||
    !process.env.CITYPAY_LIVE_ACADEMY_ID ||
    (academyId !== undefined && academyId !== process.env.CITYPAY_LIVE_ACADEMY_ID)
  )
    return undefined;
  const config = providerConfig.safeParse({
    academyId: process.env.CITYPAY_LIVE_ACADEMY_ID,
    clientId: process.env.CITYPAY_LIVE_CLIENT_ID,
    licenceKey: process.env.CITYPAY_LIVE_LICENCE_KEY,
    clientLicenceKey: separateClientLicence
      ? process.env.CITYPAY_LIVE_CLIENT_LICENCE_KEY
      : undefined,
    merchantId: Number(process.env.CITYPAY_LIVE_MERCHANT_ID),
    postbackUrl: process.env.CITYPAY_LIVE_POSTBACK_URL,
  });
  if (!config.success) return undefined;
  const requestedMode = process.env.CITYPAY_LIVE_CHECKOUT_MODE;
  const mode = requestedMode === "pilot" || requestedMode === "public" ? requestedMode : "off";
  const pilotUsers = (process.env.CITYPAY_LIVE_PILOT_USER_IDS ?? "")
    .split(",")
    .map((id) => id.trim());
  return createCityPayProvider(
    config.data,
    mode,
    mode === "public" || (mode === "pilot" && !!userId && pilotUsers.includes(userId)),
  );
}
