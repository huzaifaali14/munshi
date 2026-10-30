# Connecting WhatsApp (Meta Cloud API)

Meta's console, pricing and policies change. Treat this as a checklist and confirm each point against Meta's current documentation.

## Start these first (they have lead times)

1. **Meta developer account and app** (type: Business). Add the WhatsApp product.
2. **Business verification** in Meta Business Settings. Required before you can message beyond a handful of test numbers and before you can go public.
3. **A phone number** for the WhatsApp Business account. It cannot also be in use in the regular WhatsApp app.
4. **Submit the reminder template** (below) so approval runs in parallel with development.
5. **Check Meta's current policy on AI assistants** on the WhatsApp Business Platform, and confirm a task-specific organizer like this one is within it.
6. **Check how sender identity is delivered** (phone number vs an opaque user id). Account linking and the stored `wa_id` assume a phone number.

## Credentials to collect

| Variable | Where it comes from |
|---|---|
| `WHATSAPP_PHONE_NUMBER_ID` | WhatsApp → API setup |
| `WHATSAPP_ACCESS_TOKEN` | A **system user** token with `whatsapp_business_messaging` and `whatsapp_business_management`. Temporary tokens expire in about a day. |
| `WHATSAPP_APP_SECRET` | App settings → Basic. Used to verify `X-Hub-Signature-256`. |
| `WHATSAPP_VERIFY_TOKEN` | Any random string you choose; you enter the same value in Meta when subscribing the webhook. |
| `WHATSAPP_DISPLAY_NUMBER` | The number users message, shown on the link-code screen. |

## Webhook

- Callback URL: `https://<your-api-host>/api/v1/webhooks/whatsapp`
- Verify token: the value of `WHATSAPP_VERIFY_TOKEN`
- Subscribe to the `messages` field (this also delivers delivery-status updates).

For local development expose the API with a tunnel (for example `cloudflared tunnel --url http://localhost:4000`) and use the tunnel address. While the business is unverified, only numbers added as test recipients can message you.

## Reminder template

Reminders sent outside the 24-hour customer-service window must use an approved template. Submit:

- **Name:** `munshi_reminder` (must match `message_templates`)
- **Category:** Utility
- **Language:** English
- **Body:** `Reminder: {{1}}`

Users must also opt in (Settings → "Send reminders even when I haven't messaged in the last 24 hours"). Once approved, mark it approved in the database; see [operations.md](operations.md#reminders).

## Checking the connection

1. Subscribe the webhook; Meta calls the GET endpoint with a challenge. Expect success.
2. In the dashboard open Settings → Get link code, then send that code from your phone to the business number. The reply "You're linked!" confirms inbound, signature verification and outbound all work.
3. Send a text such as `note: hello` and a receipt photo.
