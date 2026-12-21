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

The integration uses the Meta WhatsApp Cloud API. Travellers can opt in from the booking form. The first message acknowledges the request, and subsequent messages follow the booking's `confirmed`, `completed`, or `cancelled` status. Incoming WhatsApp messages get English replies using the trek catalogue, dashboard, and support email. `STOP` blocks booking updates for that WhatsApp number, and `START` resumes them for bookings with consent.

1. In Meta, connect a WhatsApp Business Account and phone number to a WhatsApp-enabled app. Set `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` (a server token with `whatsapp_business_messaging` access for the number), `WHATSAPP_GRAPH_VERSION` (a supported version such as the one shown in API Setup), and `WHATSAPP_APP_SECRET` in your deployment. Choose separate random values for `WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_QUEUE_SECRET`.
2. In WhatsApp Manager, submit these utility templates. For the request acknowledgement, set `{{1}}` to the trek name, `{{2}}` to the preferred date, `{{3}}` to the guest count, and `{{4}}` to the booking reference. For the other templates, `{{1}}` is the trek name and `{{2}}` is the booking reference. Set the template names and exact approved language code using the `WHATSAPP_TEMPLATE_*` variables in `.env.example`. If you already submitted `booking_request_received`, submit `booking_request_received_v2` with these four variables and update `WHATSAPP_TEMPLATE_REQUEST_RECEIVED` after approval.

   | Template | Body |
   | --- | --- |
   | `booking_request_received_v2` | Thanks! We received your request for {{1}}. Preferred date: {{2}} · Guests: {{3}} · Ref: {{4}}. We'll be in touch soon about availability. |
   | `booking_confirmed` | Your booking for {{1}} is confirmed. Your booking reference is {{2}}. Sign in at https://unchartedtravel.in/dashboard to view your booking. |
   | `booking_completed` | Your booking for {{1}} has been marked complete. Your booking reference is {{2}}. |
   | `booking_cancelled` | Your booking for {{1}} has been cancelled. Your booking reference is {{2}}. If you need help, email hello@unchartedtravel.in. |

3. Apply `supabase/migrations/20260701_whatsapp_notifications.sql` after the base schema on a fresh database, or as a migration on an existing database. Deploy the app with its Supabase credentials and set `NEXT_PUBLIC_WHATSAPP_BOOKING_UPDATES=true` at build time after the templates are approved.
4. In the Meta app's WhatsApp webhook configuration, set your public HTTPS callback to `https://YOUR_DOMAIN/api/webhooks/whatsapp`, supply `WHATSAPP_VERIFY_TOKEN`, and subscribe the app to the business account's `messages` webhook field.
5. Schedule an HTTP `POST` to `https://YOUR_DOMAIN/api/jobs/whatsapp` every minute using Supabase Cron or another HTTP scheduler. Send `Authorization: Bearer <WHATSAPP_QUEUE_SECRET>` and keep that value in the scheduler's secret store. The callback and booking events enqueue messages in Supabase, and this job sends them. Replies must go out within WhatsApp's 24-hour customer service window.
6. With a test number, send `Hi` and a trek name, submit a new opted-in booking request, then change it to `confirmed` and test the remaining statuses with test bookings. Send `STOP` and verify further booking updates are skipped. In `public.whatsapp_messages`, `sent` means Meta accepted the request and `failed` marks a rejected send or exhausted retry attempts.

---

<p align="center">Made with ❤️ by the Uncharted Travel Team</p>
