import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckoutRecord } from "@bpt-jersey/domain/payments";
import type { FinancialAccount, InvoiceView } from "../../../lib/billing-client";
import { requireClientSession } from "../../../lib/login-flow";
import BillingPage from "./page";

const api = vi.hoisted(() => ({
  listFinancialAccount: vi.fn(),
  getPaymentOptions: vi.fn(),
  refreshPaymentCheckout: vi.fn(),
  signedOut: vi.fn(),
}));
vi.mock("../../../lib/client-auth", () => ({
  ClientAuthGate: ({ children, returnPath }: { children: React.ReactNode; returnPath: string }) =>
    api.signedOut() ? <a href={requireClientSession(returnPath).loginPath}>Sign in</a> : children,
  ClientAuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../../lib/billing-client", () => ({
  listFinancialAccount: api.listFinancialAccount,
  formatSortCode: vi.fn(),
}));
vi.mock("../../../lib/payment-client", () => ({
  getPaymentOptions: api.getPaymentOptions,
  refreshPaymentCheckout: api.refreshPaymentCheckout,
  listPaymentActivity: vi.fn(),
  preparePayment: vi.fn(),
}));

const date = "2026-08-19T10:00:00Z";
const invoice: InvoiceView["invoice"] = {
  invoiceId: "invoice-1",
  academyId: "academy-1",
  familyId: "family-1",
  membershipId: "membership-1",
  status: "open",
  totalMinor: 1500,
  currency: "GBP",
  dueAt: date,
  paidAt: null,
  schemaVersion: 1,
  createdAt: date,
  createdBy: "admin-1",
  updatedAt: date,
  updatedBy: "admin-1",
  chargeKind: "membership",
  sourceRef: null,
  invoiceReference: "INV-001",
  description: "Membership invoice",
};
const checkout: CheckoutRecord = {
  checkoutId: "checkout-1",
  academyId: "academy-1",
  invoiceId: "invoice-1",
  requestedBy: "member-1",
  method: "card",
  billing: {
    name: "Sample Member",
    email: "member@example.test",
    line1: "12 Example Street",
    line2: "",
    city: "St Helier",
    postalCode: "JE1 1AA",
    countryCode: "JE",
  },
  settledMethod: null,
  amountMinor: 1500,
  currency: "GBP",
  status: "processing",
  provider: "citypay-sandbox",
  providerCheckoutId: "provider-1",
  checkoutUrl: null,
  paymentId: null,
  failureCode: null,
  createdAt: date,
  updatedAt: date,
  schemaVersion: 1,
};

function account(paid = false): FinancialAccount {
  const balanceMinor = paid ? 0 : 1500;
  return {
    invoices: [
      {
        invoice: paid ? { ...invoice, status: "paid", paidAt: date } : invoice,
        payments: [],
        balanceMinor,
      },
    ],
    balanceMinor,
    paygDebtMinor: 0,
    paymentInstructions: null,
  };
}

const confirmed: CheckoutRecord = {
  ...checkout,
  status: "succeeded",
  settledMethod: "debit_card",
  paymentId: "payment-1",
};

beforeEach(() => {
  api.getPaymentOptions.mockResolvedValue({ provider: "citypay-sandbox", methods: ["debit_card"] });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  window.history.replaceState(null, "", "/account/billing");
});

describe("CityPay return to member billing", () => {
  it("preserves only the invoice hint when the member must sign in again", async () => {
    window.history.replaceState(
      null,
      "",
      "/account/billing?payment=return&invoice=invoice-1&status=succeeded",
    );
    api.signedOut.mockReturnValue(true);
    render(<BillingPage />);

    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
        "href",
        "/login?returnTo=%2Faccount%2Fbilling%3Fpayment%3Dreturn%26invoice%3Dinvoice-1",
      ),
    );
    expect(api.listFinancialAccount).not.toHaveBeenCalled();
  });

  it("focuses the invoice status and waits for server confirmation before showing payment", async () => {
    window.history.replaceState(
      null,
      "",
      "/account/billing?payment=return&invoice=invoice-1&status=succeeded",
    );
    api.listFinancialAccount.mockResolvedValueOnce(account()).mockResolvedValueOnce(account(true));
    api.refreshPaymentCheckout.mockResolvedValueOnce(checkout).mockResolvedValueOnce(confirmed);
    render(<BillingPage />);

    const heading = await screen.findByRole("heading", { name: "Online payment status" });
    expect(await screen.findByText(/awaiting payment confirmation/i)).toBeVisible();
    expect(heading).toHaveFocus();
    expect(screen.queryByText("Paid", { exact: true })).toBeNull();
    expect(api.refreshPaymentCheckout).toHaveBeenCalledExactlyOnceWith("invoice-1");

    fireEvent.click(screen.getByRole("button", { name: "Check payment status" }));

    expect(await screen.findByText("Payment received")).toBeVisible();
    expect(await screen.findByText("Paid", { exact: true })).toBeVisible();
    expect(api.listFinancialAccount).toHaveBeenCalledTimes(2);
  });

  it("does not pass an invoice outside the member account to the payment service", async () => {
    window.history.replaceState(null, "", "/account/billing?payment=return&invoice=unknown");
    api.listFinancialAccount.mockResolvedValue(account());
    render(<BillingPage />);

    expect(await screen.findByRole("button", { name: "Pay invoice" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Online payment status" })).toBeNull();
    expect(api.refreshPaymentCheckout).not.toHaveBeenCalled();
  });

  it("opens the returned invoice even when the ledger already shows it paid", async () => {
    window.history.replaceState(null, "", "/account/billing?payment=return&invoice=invoice-1");
    api.listFinancialAccount.mockResolvedValue(account(true));
    api.refreshPaymentCheckout.mockResolvedValue(confirmed);
    render(<BillingPage />);

    expect(await screen.findByText("Payment received")).toBeVisible();
    expect(screen.queryByRole("radio", { name: /bank transfer/i })).toBeNull();
    await waitFor(() => expect(api.refreshPaymentCheckout).toHaveBeenCalledTimes(1));
  });

  it("keeps status available during an online payment pause and restores transfer after cancellation", async () => {
    window.history.replaceState(null, "", "/account/billing?payment=return&invoice=invoice-1");
    api.listFinancialAccount.mockResolvedValue(account());
    api.getPaymentOptions.mockResolvedValue({ provider: "citypay-sandbox", methods: [] });
    api.refreshPaymentCheckout.mockResolvedValue({ ...checkout, status: "cancelled" });
    render(<BillingPage />);

    expect(await screen.findByText("Payment cancelled")).toBeVisible();
    expect(screen.getByRole("button", { name: "Check payment status" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /bank transfer/i })).toBeChecked();
    expect(screen.queryByRole("link", { name: "Continue payment" })).toBeNull();
    expect(api.listFinancialAccount).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["sandbox", ["debit_card"], "https://payments.citypay.com/pay/example", true],
    ["pilot", [], "https://payments.citypay.com/pay/example", false],
    ["off", [], "https://payments.citypay.com/pay/example", false],
    ["sandbox", ["debit_card"], "https://payments.citypay.com.example.test/pay/example", false],
  ])(
    "checks availability in %s and the origin before offering to resume",
    async (checkoutMode, methods, checkoutUrl, allowed) => {
      window.history.replaceState(null, "", "/account/billing?payment=return&invoice=invoice-1");
      api.listFinancialAccount.mockResolvedValue(account());
      api.getPaymentOptions.mockResolvedValue({
        provider: "citypay-sandbox",
        methods,
        checkoutMode,
      });
      api.refreshPaymentCheckout.mockResolvedValue({
        ...checkout,
        status: "requires_action",
        checkoutUrl,
      });
      render(<BillingPage />);

      expect(await screen.findByText("Awaiting your payment")).toBeVisible();
      const continueLink = screen.queryByRole("link", { name: "Continue payment" });
      if (allowed) {
        expect(continueLink).toHaveAttribute("href", checkoutUrl);
        expect(continueLink).toHaveAccessibleDescription(/for testing only/i);
      } else {
        expect(continueLink).toBeNull();
      }
      expect(screen.getByRole("button", { name: "Check payment status" })).toBeEnabled();
    },
  );
});
