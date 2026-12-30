# Online payments

Default provider: `unconfigured`. CityPay Paylink is available for invoice checkout in the local
sandbox described below. Invoice email delivery remains disabled.

## Delivered surfaces

- Card, Apple Pay and Google Pay all leave for CityPay's hosted page. No card field exists on this
  site. CityPay shows the wallets only when it has enabled them for the merchant and the device
  supports them.
- Account → Invoices & payments → Pay invoice, registration (`/enrol`), membership applications,
  PAYG booking, courses and shop orders open that page. Bank transfer stays in all of them, and
  reception payment where it already existed. See "Payments before an invoice exists".
- Admin/owner → Finance → Payments: confirmed methods and provider references; separately,
  Online payment activity shows the latest 50 attempts. Settings reports provider availability.
- Existing income totals, balances, reports and member payment history accept the online methods.
  Office editing/voiding stays restricted to manual money; online payments require provider refunds.

## Backend contract and records

`getOnlinePaymentOptions`, `preparePaymentCheckout`, `refreshPaymentCheckout` and
`listPaymentCheckouts` are App Check
callables using fresh tokens and current Auth/session/role checks. Only an adult member's or
guardian's recorded payer ownership grants access; child-profile access does not. Office readers
must be owner/administrator. Academy identity and invoice amount come from the server, never
from a browser-supplied academy/family/amount. Payloads reject unexpected properties.

Records under `academies/{academyId}`:

| Collection              | Purpose                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `onlineCheckouts`       | Billing contact/address, chosen method, confirmed method, GBP amount, provider/session references and token, timestamps and status |
| `paymentInvoiceLocks`   | One active hosted checkout per invoice; uncertain outcomes retain the lock                                                         |
| `paymentRateLimits`     | At most 20 newly prepared attempts per actor per UTC day                                                                           |
| `paymentProviderEvents` | Fingerprint and minimal outcome for verified webhook deduplication                                                                 |
| `payments`              | Confirmed money, using the existing invoice ledger and provider-confirmed method                                                   |
| `invoiceEmailOutbox`    | One branded invoice/receipt per recorded payment; delivery disabled                                                                |

These collections inherit the existing deny-all Firestore client fallback; only server functions
read/write them. No rule relaxation is required. Never persist PAN, expiry, CVV, wallet payloads,
provider credentials or raw webhook bodies in these records or logs.
The Paylink token is stored server-side for status queries. Callable responses omit it.

Checkout preferences use `card`, `apple_pay` or `google_pay`; the record parser also accepts previous
grouped `wallet` and individual card preferences for compatibility. Wallet preparation omits `billing`:
the server resolves the invoice payer's academy user profile and reuses the latest invoice billing
snapshot, with empty strings for missing legacy fields. It never uses the office actor's identity as
the payer or reads a child's restricted profile. Card input still requires complete billing details.
An absent recipient keeps any eventual receipt in `missing_recipient`, without sending it.
The actual settled payment method stays one of debit card, credit
card, Apple Pay or Google Pay, as verified by the provider. Never infer a debit/credit funding type
or a specific wallet from the grouped button. UI preparation creates no successful financial entry.

Unconfigured attempts do not lock the invoice, call a provider or affect money. A configured
session uses a deterministic checkout ID. An adapter may resume a `preparing` session only if the
provider guarantees idempotent creation. Lost or uncertain outcomes retain the invoice lock for
reconciliation. A coordinated status refresh can settle a verified paid attempt after a missing
postback. A definite provider cancellation or expiration can release the matching invoice lock.
An open decline lets the member retry within the same Paylink. An unknown result or a creation
without a token retains the lock for office review.
Office cannot record a new manual payment, change a payment amount, or void a payment or invoice
while that invoice has a Paylink lock. Check the provider status first. If a bank transfer was already
sent outside BPT, office must reconcile it against the invoice before initiating another tender.

`onlinePaymentWebhook` accepts POST only and returns 503 while unconfigured. An adapter must
verify the signature, transaction timestamp, merchant account and checkout correlation before returning
the strict event contract. No browser endpoint or return URL can mark an invoice paid. The actual
method in the verified event is authoritative, rather than the method initially selected.

A verified success registers money through the existing finance service, including its balance
checks, audit trail and overdue-membership reactivation. Provider transaction references deduplicate
across webhook event IDs. Checkout/event/outbox finalisation is resumable: if the worker stops
after writing money, another delivery reuses the same payment and completes the receipt. A signed
event can bind a missing session ID after an interrupted creation response. A stale failure cannot
undo success. An invoice changed/paid manually during checkout requires office reconciliation;
do not retry charges to repair it. No automatic bookings are introduced.

## Payments before an invoice exists

`payables.ts` lets a checkout's `invoiceId` hold the id of a saved record: `enrolment-…`,
`intro-application-…`/`plan-application-…`, `course-place-<enrolmentId>` or a shop order. The record
is saved first, then the payer leaves for CityPay, so a payment always has a record to land on. The
server reads the owner and the amount from that record. A PAYG class is booked as `at_venue` and its
own invoice is paid.

- Confirmed money is written once to `onlinePayments/{payableId}` (functions only). No existing
  record gains a field, so functions still on older code keep reading them.
- A paid course place moves to `review` and a paid shop order to `paid`. A registration or a
  membership request waits for the office; approval writes the money to the ledger with the method
  CityPay confirmed. Approval refuses a pay-online request with no confirmed payment.
- A request cannot be withdrawn or denied while its payment is open or paid. Refund it in CityPay
  first.
- Money that arrives for a record already closed is kept and the attempt is marked
  `review_required` (`paid_after_record_closed`). The office refunds it or settles it by hand.
- Starting a course payment keeps the place for 40 more minutes.

## CityPay sandbox

The backend enables `citypay-sandbox` only inside the Firebase Functions emulator for a `demo-`
project with Firestore on loopback. Supply `CITYPAY_SANDBOX_ACADEMY_ID`, `CITYPAY_SANDBOX_CLIENT_ID`,
`CITYPAY_SANDBOX_MERCHANT_ID`, the sandbox `CITYPAY_SANDBOX_LICENCE_KEY`, and an HTTPS
`CITYPAY_SANDBOX_POSTBACK_URL` forwarding only the callback to the demo emulator. Keep the licence
in the backend environment. Set `CITYPAY_SANDBOX_RETURN_URL` to the HTTPS billing preview to
exercise the browser return. An omitted return URL keeps CityPay's confirmation page.

If CityPay supplies a separate sandbox client licence for API authentication, set
`CITYPAY_SANDBOX_CLIENT_LICENCE_KEY` in the emulator environment. The merchant licence
continues to verify postbacks. With the optional variable absent, the adapter uses the
original single-licence configuration. Confirm the scope of both licences with CityPay.

For a failed attempt, inspect the emulator's `CityPay sandbox request failed` warning.
It records the operation, failure stage, HTTP status and provider code when available.
An authentication failure stops that request before Paylink creation. If the outcome of
creation is uncertain, retain the invoice lock and ask CityPay to trace the checkout
identifier and UTC timestamp before retrying.

The adapter requests a hosted token from the CityPay sandbox and checks the response mode. After
a signed approval, it retrieves the transaction from CityPay and matches its merchant, checkout
reference, transaction number, authorisation code, GBP amount and method before settling.
Identical confirmations use the same merchant and transaction key. Paylink does not document
idempotent token creation, so an uncertain session retains the invoice lock for review.

On 2026-12-01, CityPay approved a synthetic GBP 10.00 invoice through hosted 3-D Secure.
The emulator accepted its authentic postback plus three concurrent replays. It contained one
payment (`citypay-sandbox:51526180-3`), one receipt queued, one provider event, a paid invoice with
zero balance and a released checkout lock.

Repeat the provider-facing rehearsal in an authenticated CityPay sandbox session. The automated recovery suite
covers return to the authorised invoice, pending or incomplete status, confirmed cancel and
expiry, a missing webhook, and the interaction with manual payments.

## Live setup and emergency pause

Only the BPT production project can construct the live adapter. Use the approved live academy,
Client ID, Merchant ID and a permanent HTTPS webhook URL in the corresponding
`CITYPAY_LIVE_ACADEMY_ID`, `CITYPAY_LIVE_CLIENT_ID`, `CITYPAY_LIVE_MERCHANT_ID` and
`CITYPAY_LIVE_POSTBACK_URL` backend variables. Provision the `CITYPAY_LIVE_LICENCE_KEY` secret
separately in Secret Manager before deploying the functions that bind it.

For separate MCP client and merchant licences, set
`CITYPAY_LIVE_SEPARATE_CLIENT_LICENCE=true` during function discovery and at runtime.
Bind `CITYPAY_LIVE_CLIENT_LICENCE_KEY` in Secret Manager for API authentication and
`CITYPAY_LIVE_LICENCE_KEY` for the merchant postback. In this mode a missing client
licence disables the provider. Verify the licence roles with CityPay before switching
the mode. Check the bindings on options, preparation, refresh and webhook revisions.

The default mode is closed. Set `CITYPAY_LIVE_CHECKOUT_MODE=pilot` with
`CITYPAY_LIVE_PILOT_USER_IDS` (comma-separated Firebase UIDs) to offer new card checkouts to
invited payers. During the pilot BPT displays an English testing notice. Server-side access
controls restrict payment actions, including reopening a Paylink through BPT. CityPay honours
an already-issued URL until its token is cancelled, used or expires. Set
`CITYPAY_LIVE_CHECKOUT_MODE=public` after the pilot is approved. Restore `off` to pause new
checkouts while retaining the credentials and webhook so outstanding payments can still settle.
The browser goes to the BPT billing page with an invoice hint and checks status through the
authorised callable. The return carries no payment outcome.

## Merchant checks and scope

Production activation requires a configuration with verified live account details and the remaining
provider-specific work:

1. Confirm a direct-sale, card-only GBP Paylink profile with 3DS, the approved egress IP, and
   no surcharge or part payment. Verify those settings in the limited pilot. The hosted page
   must expose only methods the adapter can reconcile.
2. Verify the pilot transaction against the merchant report, BPT ledger and bank settlement.
   Agree how office staff handle provider refunds, chargebacks and ambiguous attempts. Inspect
   uncertain sessions in CityPay before releasing any lock.
3. Ask CityPay to enable Apple Pay and Google Pay for the Paylink profile. Until then the hosted
   page shows card only; nothing changes on this site.

Finish the Paylink test pack and evidence bundle before opening live payments to members. Keep
refund handling and wallet acceptance within the methods confirmed with CityPay.

## Invoice email configuration later

`renderPaidInvoiceEmail` produces escaped HTML plus plain text with BPT colours, invoice description,
total, payment received, remaining balance, method, reference and billing address when supplied.
Online settlement queues a receipt after confirmation. `prepareManualPaymentInvoiceEmail` queues
manual receipts when new payment documents are created. Neither sends email; the existing reminder
sender is unchanged. No historical backfill runs.

The manual preparation trigger has no automatic failure retry policy while sending is unconfigured.
When enabling delivery, reconcile missing preparations against recorded payments by payment ID before
sending; define a bounded retry/recovery policy as part of that separate configuration.

Outbox status is `awaiting_configuration` or `missing_recipient`; `sentAt` remains null. A future
sender must configure sender identity/delivery, deduplicate by payment ID, re-read the current
invoice/payment (including edits/voids) before sending, validate recipient ownership, and only set
sent status after delivery confirmation. Publishing this trigger does not enable invoice sending.

## Publication scope

Web: the normal `main` push triggers Cloudflare Pages. Missing new callables produce an honest
unavailable state; existing transfers continue to work with the current backend.

Firebase publication is separate. Deploy the new checkout and refresh callables, webhook, manual outbox
trigger and `onlineCheckouts` invoice/createdAt index with operator authorisation. Existing
financial readers also need the expanded methods before connecting any provider:
`getFinancialDashboard`, `listFinancialAccount`, `getInvoice`, `getFamilyFinancialAccount`,
`listRecentPayments`, `getOperationalReport`, `listMemberSubscriptionBilling`, and the finance
mutation exports that share the ledger parsers. Use the repository's deployment dependency
inventory to determine the complete affected set; do not deploy unrelated functions blindly.

`apps/functions/.env` does not hold the `CITYPAY_LIVE_*` values. Redeploying a payment function
without them closes the live gateway: copy the values from the deployed function first.

Rollback disables the provider factory/capabilities and new checkout creation, preserves money,
events/outbox/history and uncertain locks for reconciliation, and keeps manual transfers available.
No destructive migration or database rewrite is needed.
