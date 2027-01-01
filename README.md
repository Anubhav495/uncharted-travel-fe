# 🏔️ Uncharted Travel

A modern travel platform that connects adventure seekers with local trekking guides for unforgettable experiences. Users can discover treks, book adventures, and guides can register to offer their services.

## ✨ Features

- **Trek Discovery** - Browse and explore various trekking destinations
- **Booking System** - Book treks with date selection and guest management
- **User Authentication** - Sign up/login with Google OAuth
- **Guide Registration** - Local guides can register and offer their services
- **Reviews** - Users can submit reviews for their trekking experiences

## 🛠️ Tech Stack

- **Next.js 15** (Pages Router)
- **TypeScript**
- **TailwindCSS**
- **Supabase** (Database)
- **NextAuth.js** (Authentication)
- **Framer Motion & GSAP** (Animations)

## 🚀 Getting Started

### Prerequisites

- Node.js v18 or later
- npm

### Installation

1. Clone the repository

   ```bash
   git clone https://github.com/your-username/uncharted-travel-fe.git
   cd uncharted-travel-fe
   ```

2. Install dependencies

   ```bash
   npm install
   ```

3. Copy `.env.example` to `.env.local` and provide the required NextAuth, Google, and Supabase server credentials. Never expose the Supabase service-role key through a `NEXT_PUBLIC_` variable.

4. Apply `supabase/schema.sql` for a clean database, or apply the latest migration when upgrading an existing deployment.

5. Run the development server

   ```bash
   npm run dev
   ```

6. Open [http://localhost:3000](http://localhost:3000) in your browser 🎉

### Available Scripts

| Command         | Description                  |
| --------------- | ---------------------------- |
| `npm run dev`   | Start development server     |
| `npm run build` | Build for production         |
| `npm start`     | Start production server      |
| `npm test`      | Run tests                    |

### WhatsApp booking updates and replies

The Meta WhatsApp Cloud API integration is off by default. When the pilot is enabled, accounts on the email allowlist can opt in from the booking form to receive an enquiry acknowledgement, a guide assignment update, and a message when the trek is complete. Automatic replies are available to numbers entered on an opted-in booking for those accounts. `STOP` blocks booking updates for that number, and `START` resumes them for bookings with consent.

1. In Meta, connect a WhatsApp Business Account and phone number to a WhatsApp-enabled app. Set `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` (a server token with `whatsapp_business_messaging` access for the number), `WHATSAPP_GRAPH_VERSION` (a supported version such as the one shown in API Setup), and `WHATSAPP_APP_SECRET` in your deployment. Choose separate random values for `WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_QUEUE_SECRET`.
2. In WhatsApp Manager, submit these Utility templates with positional body variables. Set the template names and exact approved language code using the `WHATSAPP_TEMPLATE_*` variables in `.env.example`.

   | Template | Positional variables | Body |
   | --- | --- | --- |
   | `booking_request_received_v2` | Trek name, preferred date, guest count | Hi! We’ve received your enquiry for {{1}}. Your preferred date is {{2}} for {{3}} guests. We’ll give you a call to hear more about your plans and answer any questions.<br><br>Need to change the date or guest count? Sign in and open Recent Enquiries in your dashboard to edit your request. |
   | `booking_guide_assigned` | Guide name, trek name | Good news! We’ve assigned {{1}} as your guide for {{2}}. We’ll give you a call to go over the trek details and answer any questions. |
   | `booking_completed` | Trek name | We hope you had a great time on {{1}}! Thanks for trekking with us. If you’d like to share how it went, we’d love to hear from you. |

3. Apply `supabase/migrations/20260701_whatsapp_notifications.sql`, `supabase/migrations/20260702_whatsapp_booking_events.sql`, then `supabase/migrations/20270101_whatsapp_failure_alerts.sql`. On a fresh database, apply the base schema first. Deploy with the Supabase credentials and keep `WHATSAPP_PILOT_ENABLED=false` until ready to test. To enable the pilot in Vercel, set `WHATSAPP_PILOT_ENABLED=true` and `WHATSAPP_PILOT_EMAILS` to a comma-separated list of the testers’ exact Google sign-in emails, then redeploy. Keep both settings server-side. A blank allowlist disables the pilot. If the plural variable is unset, the app reads the older `WHATSAPP_PILOT_EMAIL` setting.
4. In the Meta app's WhatsApp webhook configuration, set your public HTTPS callback to `https://YOUR_DOMAIN/api/webhooks/whatsapp`, supply `WHATSAPP_VERIFY_TOKEN`, and subscribe the app to the business account's `messages` webhook field.
5. Schedule an HTTP `POST` to `https://YOUR_DOMAIN/api/jobs/whatsapp` every minute using Supabase Cron or another HTTP scheduler. Send `Authorization: Bearer <WHATSAPP_QUEUE_SECRET>` and keep that value in the scheduler's secret store. The callback and booking events enqueue messages in Supabase, and this job sends them. Replies must go out within WhatsApp's 24-hour customer service window.
6. Sign in with the pilot account, submit an opted-in booking using a test number, and check the acknowledgement. To test guide assignment, open the booking in the Supabase Table Editor and enter the final guide’s name in `booking_requests.assigned_guide_name`. Save before calling the traveller. Check the guide notification, then mark the test booking `completed` and check the completion message. From that same number, send `Hi` and a trek name to test replies, and `STOP` to test opt-out. In `public.whatsapp_messages`, `sent` means Meta accepted the request. The state changes to `failed` if Meta rejects the send, retries run out, or Meta later reports a delivery failure through the webhook.

New failures are queued for the existing Telegram bookings group via `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. The scheduled worker sends the alert with the queue ID, booking reference when available, and failure reason. Failed Telegram requests are retried. A later delivery failure requires an active Meta `messages` webhook and a message sent after this release.

---

<p align="center">Made with ❤️ by the Uncharted Travel Team</p>
