# Report email Worker

This Worker accepts submissions from the contact page and sends them to
`contact@horsesarefoes.com` through the MXroute SMTP mailbox. It uses TLS on
port 465 or STARTTLS on port 587 and configures Cloudflare's approximate
per-location rate limit to five reports per IP per minute.

## Attachments

The contact form can include one optional file attachment, up to 5 MB. The
browser reads the file as base64 and posts it inside the JSON body as
`attachment: { name, type, data }`; requests larger than 8 MB are rejected.
The Worker validates the base64 data, sanitizes the filename and content
type, and sends the report as a MIME `multipart/mixed` email with the file
attached (`Content-Disposition: attachment`). Reports without an attachment
keep the original single-part text email format.

## Configure and deploy

1. Use the outgoing SMTP hostname shown in the MXroute mailbox's mail-client
   settings. Do not guess the hostname.
2. In PowerShell, from this directory, log in and set each secret when prompted:

   ```powershell
   npx wrangler login
   npx wrangler secret put SMTP_HOST
   npx wrangler secret put SMTP_PORT
   npx wrangler secret put SMTP_USERNAME
   npx wrangler secret put SMTP_PASSWORD
   ```

   Use port `465` or `587`, the full MXroute mailbox address as the username,
   and its mailbox password. Secret values are not stored in this repository.
3. Deploy the Worker:

   ```powershell
   npx wrangler deploy
   ```

The configured route requires `api.horsesarefoes.com` to be an active Cloudflare
zone record proxied through Cloudflare. A Worker-only A record for `api`
pointing at any address (for example `192.0.2.1`) works, because the Worker
answers the route before any origin fetch. The `horsesarefoes.com` apex stays
DNS-only: GitHub Pages serves it, and proxing it would break GitHub's Let's
Encrypt certificate renewal. The contact page form POSTs cross-origin to the
Worker, which allows the Origin headers of `https://horsesarefoes.com` and
`https://www.horsesarefoes.com` and answers CORS preflights.

If namespace ID `2026122201` is already used by another rate-limit binding in
the account, change it to a unique integer in `wrangler.toml` before deployment.
