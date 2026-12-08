# Deploying the Kato.8 Ads server

One Node process serves the API, the console (`/console/`), the dashboard (`/`), uploaded files (`/cdn/c/…`) and the
provider webhooks. Its data is one SQLite database plus the uploaded files, both on a persistent disk at `/data`.

The two Vercel sites stay as they are: **demo** copies with sample data and no server
(kato8-ads-console.vercel.app and blind-sight-ads-demo.vercel.app). The real thing is this server.

## 1. Start the server (Render, using `render.yaml`)

1. In Render: **New → Blueprint**, pick the `Blind-Sight_Ads` repository and the branch to deploy. It finds `render.yaml`
   (a Docker web service built from `ads-tool/Dockerfile`, with a 10 GB disk at `/data`).
2. Fill in, at minimum:
   | Variable | Value |
   |---|---|
   | `PUBLIC_URL` | The service URL, e.g. `https://kato8-ads.onrender.com` (later your own domain) |
   | `CONSOLE_ADMIN_EMAIL` | The first admin’s real email |
   | `CONSOLE_ADMIN_NAME` | Their name |
   | `CONSOLE_SEED_PASSWORD` | Their first password, 14+ characters |
3. Deploy. Open `PUBLIC_URL/console/`, sign in as the admin, then **Team & admin → Invite teammate**: each person gets an
   email with a link to set their own password (once email is set up; until then the link is in **Email outbox**).

The image refuses to start in production with the sample data or the dev password, and the old dev bearer tokens are off.
Any host that runs a Docker image with a persistent volume works the same way (Fly.io, Railway, a VM): build
`ads-tool/Dockerfile`, mount a volume at `/data`, set the variables, expose port 8787.

Without the provider keys below, the server runs with **test-mode payments** (test card and bank numbers only),
**in-app e-signature**, and **email kept in the outbox**. Add each provider when you’re ready; no code changes.

## 2. Payments: Stripe (card and ACH)

1. Stripe Dashboard → Developers → API keys: set `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY`.
2. Settings → Payment methods: turn on **ACH Direct Debit** (us_bank_account) next to cards.
3. Developers → Webhooks → Add endpoint: `PUBLIC_URL/v1/webhooks/stripe`, events
   `payment_intent.processing`, `payment_intent.succeeded`, `payment_intent.payment_failed`. Set its signing secret as
   `STRIPE_WEBHOOK_SECRET`.

The payment portal then shows Stripe’s Payment Element; card and bank details go to Stripe, never to this server.
Invoices turn **Processing** (ACH) and **Paid** from the webhooks, and funding a prepaid budget works the same way.
Use Stripe’s test keys first (`sk_test_…`, `pk_test_…`).

## 3. E-signature: DocuSign

1. In DocuSign’s developer account (Apps and Keys): create an app (integration key) → `DOCUSIGN_INTEGRATION_KEY`.
   Add an RSA key pair; put the private key in `DOCUSIGN_PRIVATE_KEY` (the PEM text, or base64 of it).
   Add a redirect URI, e.g. `PUBLIC_URL/console/`.
2. `DOCUSIGN_USER_ID` = the API Username (a GUID) of the sending user; `DOCUSIGN_ACCOUNT_ID` = the API Account ID;
   `DOCUSIGN_BASE_URI` = the account’s base URI (sandbox `https://demo.docusign.net`);
   `DOCUSIGN_OAUTH_HOST` = `account-d.docusign.com` (sandbox) or `account.docusign.com` (production).
3. Grant consent once, signed in as that user:
   `https://<DOCUSIGN_OAUTH_HOST>/oauth/auth?response_type=code&scope=signature%20impersonation&client_id=<integration key>&redirect_uri=<redirect URI>`
4. Settings → Connect → Connect Keys: add an HMAC key → `DOCUSIGN_HMAC_KEY`.

When an advertiser approves a SOW, the server sends the IO as an envelope (signers in order, the advertiser first).
People who use Kato.8 Ads sign in an embedded DocuSign session from **Review and sign**; DocuSign reports each
signature to `PUBLIC_URL/v1/webhooks/docusign`, and the deal moves to Signed when everyone has signed.

## 4. Email: Resend

Create an API key (`RESEND_API_KEY`), verify your sending domain, and set `EMAIL_FROM`, e.g.
`Kato.8 Ads <ads@yourdomain.com>`. Notifications, invites, receipts, signature reminders and scheduled reports
(with the .xlsx attached) are then sent; each one shows **sent** or **failed** in Team & admin → Email outbox.

## 5. Point the Vercel console at the server (optional)

The server already serves the console at `PUBLIC_URL/console/`. To use the Vercel address instead, set
`VITE_API_URL=PUBLIC_URL` in the `kato8-ads-console` Vercel project and redeploy; or open any console URL with
`?api=PUBLIC_URL` to connect that browser.

## Operating it

* **Backups:** snapshot the `/data` disk (Render takes daily disk snapshots; also copy `/data/ads.db` off-site).
* **Jobs** run inside the server every minute: scheduled report emails, overdue invoices, SLA warnings.
* **Audit log:** every change, with who and from which IP, in Team & admin → Audit log (exportable).
* **Scale:** one process and one SQLite file per organization is right for one company and its clients. For many
  organizations or many writers per second, move `console_state` to Postgres and run the jobs separately.

## Every variable

| Variable | Needed | What it is |
|---|---|---|
| `PUBLIC_URL` | yes | This server’s public address (links in emails, webhooks, file URLs) |
| `CONSOLE_ADMIN_EMAIL`, `CONSOLE_ADMIN_NAME`, `CONSOLE_SEED_PASSWORD` | first start | The first admin |
| `CONSOLE_SEED` | set to `empty` by the image | `empty` = start without sample data |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | for real payments | Stripe |
| `DOCUSIGN_INTEGRATION_KEY`, `DOCUSIGN_USER_ID`, `DOCUSIGN_ACCOUNT_ID`, `DOCUSIGN_PRIVATE_KEY`, `DOCUSIGN_BASE_URI`, `DOCUSIGN_OAUTH_HOST`, `DOCUSIGN_HMAC_KEY` | for DocuSign | DocuSign |
| `RESEND_API_KEY`, `EMAIL_FROM` | for sending email | Resend |
| `ADS_DB_PATH`, `ADS_ASSET_DIR`, `PORT`, `HOST` | set by the image | Storage paths and listening address |
