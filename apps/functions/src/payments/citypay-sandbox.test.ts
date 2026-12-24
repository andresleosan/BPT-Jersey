import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkoutRecordSchema } from "@bpt-jersey/domain/payments";
import { createCityPaySandboxProvider } from "./citypay-sandbox.js";
import { getOnlinePaymentProvider } from "./online-provider.js";

const config = {
  academyId: "academy-test",
  clientId: "test-client",
  licenceKey: "test-only-licence",
  merchantId: 12345678,
  postbackUrl: "https://sandbox-bpt.example.test/notify",
};
const checkoutId = "checkout-0123456789abcdef0123456789abcdef01234567";
const occurredAt = new Date().toISOString();
const notification = {
  authcode: "A12345",
  amount: 1000,
  errorcode: "001",
  merchantid: config.merchantId,
  transno: 91,
  identifier: checkoutId,
  mode: "test",
  currency: "GBP",
  status: "O",
};
const transaction = {
  authcode: notification.authcode,
  amount_value: notification.amount,
  currency: "GBP",
  datetime: occurredAt,
  identifier: checkoutId,
  merchantid: config.merchantId,
  transno: notification.transno,
  instrument: "Card",
  bin_debit: true,
  bin_credit: false,
  trans_status: "Open",
  trans_type: "A",
  result_id: 1,
};

function body(fields = {}, licence = config.licenceKey) {
  const { authcode, amount, errorcode, merchantid, transno, identifier } = notification;
  const sha256 = createHash("sha256")
    .update([authcode, amount, errorcode, merchantid, transno, identifier, licence].join(""))
    .digest("base64");
  return Buffer.from(JSON.stringify({ ...notification, sha256, ...fields }));
}

function sandboxFetch(result: unknown) {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ key: "short-lived-test-key" }))
    .mockResolvedValueOnce(Response.json(result));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const openCheckout = {
  ...checkoutRecordSchema.parse({
    checkoutId,
    academyId: config.academyId,
    invoiceId: "invoice-test",
    requestedBy: "synthetic-payer",
    method: "card",
    billing: {
      name: "",
      email: "",
      line1: "",
      line2: "",
      city: "",
      postalCode: "",
      countryCode: "",
    },
    amountMinor: 1000,
    currency: "GBP",
    status: "requires_action",
    provider: "citypay-sandbox",
    providerCheckoutId: checkoutId,
    checkoutUrl: "https://payments.citypay.com/merchant/paylink-token",
    paymentId: null,
    failureCode: null,
    createdAt: occurredAt,
    updatedAt: occurredAt,
    schemaVersion: 1,
  }),
  providerToken: "paylink-token",
};

describe("CityPay reconciliation", () => {
  it("verifies a client-signed callback and rejects unrelated notification hints", async () => {
    const provider = createCityPaySandboxProvider({
      ...config,
      clientLicenceKey: "test-client-only",
    });
    sandboxFetch({ auths: [transaction] });
    await expect(provider.verifyWebhook(body({}, "test-client-only"), {})).resolves.toMatchObject({
      checkoutId,
    });
    expect(provider.notificationLookup?.(body())).toEqual({
      academyId: config.academyId,
      checkoutId,
    });
    expect(provider.notificationLookup?.(body({ mode: "live" }))).toBeNull();
    expect(provider.notificationLookup?.(body({ merchantid: 87654321 }))).toBeNull();
    expect(provider.notificationLookup?.(Buffer.from("invalid"))).toBeNull();
    await expect(provider.verifyWebhook(body({}, "unrelated"), {})).rejects.toThrow(
      "Invalid CityPay postback",
    );
  });

  it("uses a separate sandbox client licence while verifying the merchant signature", async () => {
    const fetch = sandboxFetch({ auths: [transaction] });
    const provider = createCityPaySandboxProvider({
      ...config,
      clientLicenceKey: "demo-client-key",
    });
    await expect(provider.verifyWebhook(body(), {})).resolves.toMatchObject({
      status: "succeeded",
    });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      clientid: config.clientId,
      licencekey: "demo-client-key",
    });
  });

  it("reports rejected authentication without sending a Paylink request or logging secrets", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn().mockResolvedValue(
      Response.json(
        {
          code: "S008",
          message: config.licenceKey,
          context: "private",
        },
        { status: 401 },
      ),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(
      createCityPaySandboxProvider(config).createCheckout(openCheckout, ""),
    ).rejects.toThrow("CityPay request failed");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls).toEqual([
      [
        "CityPay sandbox request failed",
        {
          operation: "/v6/authenticate",
          stage: "http",
          status: 401,
          code: "S008",
        },
      ],
    ]);
  });

  it("distinguishes a Paylink error in a successful HTTP response", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    sandboxFetch({ code: "P007", message: "private" });
    await expect(
      createCityPaySandboxProvider(config).createCheckout(openCheckout, ""),
    ).rejects.toThrow("CityPay request failed");
    expect(warn).toHaveBeenCalledWith("CityPay sandbox request failed", {
      operation: "/paylink/create",
      stage: "provider",
      status: 200,
      code: "P007",
    });
  });

  it.each([
    [{ is_cancelled: true, is_open_for_payment: false, amount_paid: 0 }, "cancelled"],
    [{ is_expired: true, is_open_for_payment: false, amount_paid: 0 }, "expired"],
    [{ is_expired: true }, "pending"],
    [{ is_closed: true }, "pending"],
    [{ is_open_for_payment: true, is_payment_attempted: true }, "pending"],
  ] as const)(
    "preserves or releases a checkout only on a definitive provider outcome %#",
    async (state, status) => {
      const fetch = sandboxFetch({
        identifier: checkoutId,
        mid: config.merchantId,
        is_paid: false,
        ...state,
      });
      const provider = createCityPaySandboxProvider(config);
      expect(await provider.inspectCheckout?.(openCheckout)).toEqual({ status });
      expect(fetch.mock.calls[1]?.[0]).toBe(
        "https://sandbox.citypay.com/paylink/paylink-token/status",
      );
    },
  );

  it("recovers a confirmed payment using the same event identity as the signed postback", async () => {
    const provider = createCityPaySandboxProvider(config);
    const fetch = sandboxFetch({
      identifier: checkoutId,
      mid: config.merchantId,
      is_paid: true,
      trans_no: notification.transno,
      amount_paid: 1000,
    });
    fetch.mockResolvedValueOnce(Response.json({ auths: [transaction] }));
    const recovered = await provider.inspectCheckout?.(openCheckout);
    sandboxFetch({ auths: [transaction] });
    expect(recovered).toEqual({
      status: "succeeded",
      event: await provider.verifyWebhook(body(), {}),
    });
  });

  it("never releases a token status from the wrong merchant", async () => {
    sandboxFetch({ identifier: checkoutId, mid: 87654321, is_paid: false, is_expired: true });
    await expect(
      createCityPaySandboxProvider(config).inspectCheckout?.(openCheckout),
    ).rejects.toThrow("CityPay transaction could not be confirmed");
  });
});

describe("CityPay sandbox", () => {
  it("offers CityPay only to the configured academy under the demo emulator", () => {
    vi.stubEnv("CITYPAY_SANDBOX_ACADEMY_ID", config.academyId);
    vi.stubEnv("CITYPAY_SANDBOX_CLIENT_ID", config.clientId);
    vi.stubEnv("CITYPAY_SANDBOX_LICENCE_KEY", config.licenceKey);
    vi.stubEnv("CITYPAY_SANDBOX_MERCHANT_ID", String(config.merchantId));
    vi.stubEnv("CITYPAY_SANDBOX_POSTBACK_URL", config.postbackUrl);
    vi.stubEnv("FUNCTIONS_EMULATOR", "true");
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:8080");
    vi.stubEnv("GCLOUD_PROJECT", "bpt-production");
    expect(getOnlinePaymentProvider(config.academyId).name).toBe("unconfigured");

    vi.stubEnv("GCLOUD_PROJECT", "demo-bpt-citypay");
    expect(getOnlinePaymentProvider(config.academyId).name).toBe("citypay-sandbox");
    expect(getOnlinePaymentProvider("another-academy").name).toBe("unconfigured");
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", "staging.example.test:8080");
    expect(getOnlinePaymentProvider(config.academyId).name).toBe("unconfigured");
  });

  it("creates a hosted session with the server-owned amount and no payer or card data", async () => {
    const fetch = sandboxFetch({
      mode: "test",
      result: 1,
      token: "paylink-token",
      url: "https://payments.citypay.com/merchant/paylink-token",
    });
    const checkout = checkoutRecordSchema.parse({
      checkoutId,
      academyId: config.academyId,
      invoiceId: "invoice-test",
      requestedBy: "synthetic-payer",
      method: "card",
      billing: {
        name: "",
        email: "",
        line1: "",
        line2: "",
        city: "",
        postalCode: "",
        countryCode: "",
      },
      amountMinor: 1000,
      currency: "GBP",
      status: "preparing",
      provider: "citypay-sandbox",
      providerCheckoutId: null,
      checkoutUrl: null,
      paymentId: null,
      failureCode: null,
      createdAt: occurredAt,
      updatedAt: occurredAt,
      schemaVersion: 1,
    });
    const provider = createCityPaySandboxProvider(config);
    expect(
      await provider.createCheckout(checkout, "https://www.bptjersey.com/account/billing"),
    ).toEqual({
      providerCheckoutId: checkoutId,
      providerToken: "paylink-token",
      checkoutUrl: "https://payments.citypay.com/merchant/paylink-token",
    });
    expect(fetch.mock.calls[1]?.[0]).toBe("https://sandbox.citypay.com/paylink/create");
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
      merchantid: config.merchantId,
      amount: 1000,
      currency: "GBP",
      identifier: checkoutId,
      config: { postback: config.postbackUrl, postback_policy: "async" },
    });
  });

  it("returns the browser with a GET hint without transmitting payment data", async () => {
    const fetch = sandboxFetch({
      mode: "test",
      result: 1,
      token: "paylink-token",
      url: "https://payments.citypay.com/merchant/paylink-token",
    });
    const provider = createCityPaySandboxProvider({
      ...config,
      returnUrl: "https://sandbox-bpt.example.test/account/billing",
    });
    await provider.createCheckout(openCheckout, "https://www.bptjersey.com/account/billing");
    const expectedReturn =
      "GET:https://sandbox-bpt.example.test/account/billing?payment=return&invoice=invoice-test";
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).config).toEqual({
      postback: config.postbackUrl,
      postback_policy: "async",
      redirect_success: expectedReturn,
      redirect_failure: expectedReturn,
      return_params: false,
      redirect_delay: 0,
    });
  });

  it("verifies a signed payment against the authenticated CityPay transaction", async () => {
    const fetch = sandboxFetch({ auths: [transaction] });
    const event = await createCityPaySandboxProvider(config).verifyWebhook(body(), {});
    expect(event).toMatchObject({
      checkoutId,
      academyId: config.academyId,
      providerCheckoutId: checkoutId,
      amountMinor: 1000,
      currency: "GBP",
      status: "succeeded",
      method: "debit_card",
      occurredAt,
    });
    expect(fetch.mock.calls[1]?.[0]).toBe("https://sandbox.citypay.com/v6/retrieve");
  });

  it("rejects a tampered amount before authenticating", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(
      createCityPaySandboxProvider(config).verifyWebhook(body({ amount: 3000 }), {}),
    ).rejects.toThrow("Invalid CityPay postback");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a signed notification that the sandbox transaction does not corroborate", async () => {
    sandboxFetch({ auths: [{ ...transaction, currency: "USD" }] });
    await expect(createCityPaySandboxProvider(config).verifyWebhook(body(), {})).rejects.toThrow(
      "CityPay transaction could not be confirmed",
    );
  });
});

describe("CityPay production configuration", () => {
  it("binds both MCP licences and refuses a missing client credential in split mode", async () => {
    vi.stubEnv("FUNCTIONS_EMULATOR", undefined);
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", undefined);
    vi.stubEnv("GCLOUD_PROJECT", "bptjersey-f5a25");
    vi.stubEnv("CITYPAY_LIVE_ACADEMY_ID", config.academyId);
    vi.stubEnv("CITYPAY_LIVE_CLIENT_ID", config.clientId);
    vi.stubEnv("CITYPAY_LIVE_MERCHANT_ID", String(config.merchantId));
    vi.stubEnv("CITYPAY_LIVE_POSTBACK_URL", config.postbackUrl);
    vi.stubEnv("CITYPAY_LIVE_LICENCE_KEY", config.licenceKey);
    vi.stubEnv("CITYPAY_LIVE_SEPARATE_CLIENT_LICENCE", "true");
    vi.stubEnv("CITYPAY_LIVE_CLIENT_LICENCE_KEY", undefined);
    vi.stubEnv("CITYPAY_LIVE_CHECKOUT_MODE", "pilot");
    vi.stubEnv("CITYPAY_LIVE_PILOT_USER_IDS", openCheckout.requestedBy);
    vi.resetModules();
    const { cityPayLiveSecrets, configuredCityPayLive } = await import("./citypay-sandbox.js");
    expect(cityPayLiveSecrets.map((secret) => secret.name)).toEqual([
      "CITYPAY_LIVE_LICENCE_KEY",
      "CITYPAY_LIVE_CLIENT_LICENCE_KEY",
    ]);
    expect(configuredCityPayLive(config.academyId, openCheckout.requestedBy)).toBeUndefined();
    vi.stubEnv("CITYPAY_LIVE_CLIENT_LICENCE_KEY", "synthetic-client-licence");
    const fetch = sandboxFetch({
      mode: "live",
      result: 1,
      token: "synthetic",
      url: openCheckout.checkoutUrl,
    });
    const provider = configuredCityPayLive(config.academyId, openCheckout.requestedBy);
    await provider!.createCheckout(
      { ...openCheckout, provider: "citypay" },
      "https://www.bptjersey.com/account/billing",
    );
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).licencekey).toBe(
      "synthetic-client-licence",
    );
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).merchantid).toBe(config.merchantId);
  });

  it("keeps live checkout off by default and confines pilot checkout to the configured payer", async () => {
    vi.stubEnv("FUNCTIONS_EMULATOR", undefined);
    vi.stubEnv("FIRESTORE_EMULATOR_HOST", undefined);
    vi.stubEnv("GCLOUD_PROJECT", "bptjersey-f5a25");
    vi.stubEnv("CITYPAY_LIVE_ACADEMY_ID", config.academyId);
    vi.stubEnv("CITYPAY_LIVE_CLIENT_ID", config.clientId);
    vi.stubEnv("CITYPAY_LIVE_LICENCE_KEY", config.licenceKey);
    vi.stubEnv("CITYPAY_LIVE_MERCHANT_ID", String(config.merchantId));
    vi.stubEnv("CITYPAY_LIVE_POSTBACK_URL", "https://www.bptjersey.com/payment-postback");
    vi.stubEnv("CITYPAY_LIVE_CHECKOUT_MODE", undefined);
    vi.stubEnv("CITYPAY_LIVE_PILOT_USER_IDS", "synthetic-payer, second-tester");
    const checkout = { ...openCheckout, provider: "citypay" };
    const fetch = sandboxFetch({
      mode: "test",
      result: 1,
      token: "wrong-environment",
      url: "https://payments.citypay.com/merchant/wrong-environment",
    });
    const paused = getOnlinePaymentProvider(config.academyId, checkout.requestedBy);
    expect(paused.checkoutMode).toBe("off");
    await expect(
      paused.createCheckout(checkout, "https://www.bptjersey.com/account/billing"),
    ).rejects.toThrow("CityPay checkout is paused");
    expect(paused.inspectCheckout).toBeTypeOf("function");
    expect(fetch).not.toHaveBeenCalled();

    const probe = sandboxFetch({ code: "044" });
    probe.mockResolvedValueOnce(
      Response.json({
        clientid: config.clientId,
        merchants: [{ merchantid: config.merchantId, currency: "GBP", status: "A" }],
      }),
    );
    await expect(paused.checkConnection!()).resolves.toBeUndefined();
    expect(probe.mock.calls.map(([url]) => url)).toEqual([
      "https://api.citypay.com/v6/authenticate",
      "https://api.citypay.com/v6/ping",
      "https://api.citypay.com/v6/merchants/test-client",
    ]);
    vi.stubGlobal("fetch", fetch);
    vi.stubEnv("CITYPAY_LIVE_CHECKOUT_MODE", "pilot");
    expect(getOnlinePaymentProvider(config.academyId, "other-payer").acceptsNewCheckouts).toBe(
      false,
    );
    expect(getOnlinePaymentProvider(config.academyId, "second-tester").acceptsNewCheckouts).toBe(
      true,
    );
    expect(getOnlinePaymentProvider("other-academy", checkout.requestedBy).name).toBe(
      "unconfigured",
    );
    const pilot = getOnlinePaymentProvider(config.academyId, checkout.requestedBy);
    expect(pilot.checkoutMode).toBe("pilot");
    expect(pilot.acceptsNewCheckouts).toBe(true);
    await expect(
      pilot.createCheckout(checkout, "https://www.bptjersey.com/account/billing"),
    ).rejects.toThrow("CityPay checkout environment mismatch");
    expect(fetch.mock.calls[1]?.[0]).toBe("https://api.citypay.com/paylink/create");
  });
});
