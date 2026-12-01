import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type InvoiceView } from "../../lib/billing-client";
import { InvoiceCheckout } from "./invoice-checkout";

const api = vi.hoisted(() => ({
  getPaymentOptions: vi.fn(),
  listPaymentActivity: vi.fn(),
  preparePayment: vi.fn(),
  refreshPaymentCheckout: vi.fn(),
}));
vi.mock("../../lib/payment-client", () => api);

const date = "2026-08-19T10:00:00Z";
const view: InvoiceView = {
  invoice: {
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
  },
  payments: [],
  balanceMinor: 1500,
};

const billing = {
  name: "Sample Member",
  email: "member@example.test",
  line1: "12 Example Street",
  line2: "",
  city: "St Helier",
  postalCode: "JE1 1AA",
  countryCode: "JE",
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("invoice checkout payment options", () => {
  it("prepares a card checkout with billing details alone", async () => {
    api.getPaymentOptions.mockResolvedValue({ provider: "citypay", methods: ["debit_card"] });
    api.preparePayment.mockResolvedValue({
      checkoutId: "checkout-1",
      academyId: "academy-1",
      invoiceId: "invoice-1",
      requestedBy: "member-1",
      method: "card",
      billing,
      settledMethod: null,
      amountMinor: 1500,
      currency: "GBP",
      status: "processing",
      provider: "citypay",
      providerCheckoutId: "provider-1",
      checkoutUrl: null,
      paymentId: null,
      failureCode: null,
      createdAt: date,
      updatedAt: date,
      schemaVersion: 1,
    });
    render(
      <InvoiceCheckout view={view} instructions={null} onRefresh={vi.fn()} onConfirmed={vi.fn()} />,
    );

    fireEvent.click(await screen.findByRole("radio", { name: /debit \/ credit card/i }));
    expect(screen.queryByRole("radio", { name: /apple pay|google pay/i })).toBeNull();
    expect(screen.queryByLabelText(/card number|expiry date|security code/i)).toBeNull();

    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: billing.name } });
    fireEvent.change(screen.getByLabelText(/email for your invoice/i), {
      target: { value: billing.email },
    });
    fireEvent.change(screen.getByLabelText(/^address$/i), { target: { value: billing.line1 } });
    fireEvent.change(screen.getByLabelText(/town or city/i), { target: { value: billing.city } });
    fireEvent.change(screen.getByLabelText(/postcode/i), { target: { value: billing.postalCode } });
    fireEvent.click(screen.getByRole("button", { name: "Pay £15.00" }));

    expect(await screen.findByText(/awaiting payment confirmation/i)).toBeVisible();
    expect(api.preparePayment).toHaveBeenCalledExactlyOnceWith({
      invoiceId: "invoice-1",
      method: "card",
      billing,
      requestId: expect.any(String),
    });
  });

  it("offers only the wallet reported by the payment service", async () => {
    api.getPaymentOptions.mockResolvedValue({
      provider: "example",
      methods: ["google_pay"],
      checkoutMode: "sandbox",
    });
    render(
      <InvoiceCheckout view={view} instructions={null} onRefresh={vi.fn()} onConfirmed={vi.fn()} />,
    );

    fireEvent.click(await screen.findByRole("radio", { name: /google pay/i }));
    expect(screen.queryByRole("radio", { name: /debit \/ credit card|apple pay/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Google Pay" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Apple Pay" })).toBeNull();
    expect(screen.getByRole("button", { name: "Next" })).toHaveAccessibleDescription(
      /for testing only/i,
    );
  });

  it("keeps bank transfer available if online options cannot load", async () => {
    api.getPaymentOptions.mockRejectedValue(new Error("Offline"));
    render(
      <InvoiceCheckout view={view} instructions={null} onRefresh={vi.fn()} onConfirmed={vi.fn()} />,
    );

    expect(await screen.findByText(/could not load online payment options/i)).toBeVisible();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /bank transfer/i })).toBeChecked();
  });

  it.each(["sandbox", "pilot"])(
    "puts the tester warning directly below the payment button in %s mode",
    async (checkoutMode) => {
      api.getPaymentOptions.mockResolvedValue({
        provider: "citypay",
        methods: ["debit_card"],
        checkoutMode,
      });
      render(
        <InvoiceCheckout
          view={view}
          instructions={null}
          onRefresh={vi.fn()}
          onConfirmed={vi.fn()}
        />,
      );

      fireEvent.click(await screen.findByRole("radio", { name: /debit \/ credit card/i }));
      const pay = screen.getByRole("button", { name: "Pay £15.00" });

      expect(pay).toBeEnabled();
      expect(pay).toHaveAccessibleDescription(
        "For testing only. Do not use this button unless BPT has invited you to test.",
      );
      expect(pay.nextElementSibling).toBe(screen.getByText(/for testing only/i));
    },
  );

  it("offers only transfer and explains the disabled card payment when the pilot is restricted", async () => {
    api.getPaymentOptions.mockResolvedValue({
      provider: "citypay",
      methods: [],
      checkoutMode: "pilot",
    });
    render(
      <InvoiceCheckout view={view} instructions={null} onRefresh={vi.fn()} onConfirmed={vi.fn()} />,
    );

    const card = await screen.findByRole("button", { name: "Pay by card" });
    expect(card).toBeDisabled();
    expect(card).toHaveAccessibleDescription(/limited to invited testers/i);
    expect(screen.getByRole("radio", { name: /bank transfer/i })).toBeChecked();
    expect(screen.queryByRole("radio", { name: /debit \/ credit card/i })).toBeNull();
    expect(api.preparePayment).not.toHaveBeenCalled();
  });

  it("shows only transfer when online payments are off", async () => {
    api.getPaymentOptions.mockResolvedValue({
      provider: "unconfigured",
      methods: [],
      checkoutMode: "off",
    });
    render(
      <InvoiceCheckout view={view} instructions={null} onRefresh={vi.fn()} onConfirmed={vi.fn()} />,
    );

    await waitFor(() =>
      expect(screen.queryByText(/checking available online payment methods/i)).toBeNull(),
    );
    expect(screen.getByRole("radio", { name: /bank transfer/i })).toBeChecked();
    expect(screen.queryByRole("button", { name: "Pay by card" })).toBeNull();
    expect(screen.queryByText(/invited testers|for testing only/i)).toBeNull();
  });

  it("offers the public online payment button without a tester warning", async () => {
    api.getPaymentOptions.mockResolvedValue({
      provider: "citypay",
      methods: ["credit_card"],
      checkoutMode: "public",
    });
    render(
      <InvoiceCheckout view={view} instructions={null} onRefresh={vi.fn()} onConfirmed={vi.fn()} />,
    );

    fireEvent.click(await screen.findByRole("radio", { name: /debit \/ credit card/i }));
    expect(screen.getByRole("button", { name: "Pay £15.00" })).toBeEnabled();
    expect(screen.queryByText(/for testing only/i)).toBeNull();
  });
});
