# Visitor analytics

This project collects behaviour events and receives signed Vercel Drains. The private reporting app is a separate project, `Anubhav495/uncharted-travel-dashboards`. Deploy it independently from its repository root and use the assigned `.vercel.app` address. No purchased domain or custom DNS is required. The dashboard's README covers sharing and Google sign-in.

## Enable collection on the travel site

1. Keep `NEXT_PUBLIC_BEHAVIOUR_ANALYTICS=false` until custom events are approved. Existing Web Analytics and Speed Insights continue to supply traffic and performance. Only standard UTM fields survive URL query redaction. Keep campaign parameters free of personal data.
2. Set `ANALYTICS_PROJECT_ID` to the travel project's ID in the travel app, and leave its existing NextAuth and Supabase setup intact. The traveller dashboard stays at `/dashboard`. The travel app has no reporting route.
3. Apply [the analytics migration](../supabase/migrations/20260701_analytics.sql) after the existing Supabase schema. The service role alone accesses the event table and reporting function. No booking or authentication tables are modified. Check privacy requirements and enable appropriate consent controls before collection. Set a retention policy. For example, schedule the following daily in Supabase Cron for 31-day retention, allowing for the 28-day report and late deliveries.

   ```sql
   delete from public.analytics_events where at < now() - interval '31 days';
   ```

4. Confirm entitlement and costs for [custom events](https://vercel.com/docs/analytics/custom-events) and [Drains](https://vercel.com/docs/drains) on Pro or Enterprise. Set a high-entropy `ANALYTICS_DRAIN_SECRET` only on the server. Deploy, then configure production-only Web Analytics and Speed Insights Drains to send **JSON arrays** to `https://unchartedtravel.in/api/analytics/drain`. Configure the same signature verification secret for both. Use unfiltered page views and events for ordered reporting. Do not enable NDJSON. The handler validates Vercel's signature over the original request and ignores other projects, unknown pages and unrecognised fields. Use a dedicated project/database for test traffic.
5. Set `NEXT_PUBLIC_BEHAVIOUR_ANALYTICS=true` and rebuild after checking the test environment. This public build flag is the only client setting. Validate one page view per navigation, then a signed-out click, Google return, form open, failed validation and successful test enquiry. Confirm event ordering, Vercel device linkage and one persisted request. Check the dashboard after the calendar day closes. Check browser payloads for unwanted data. No historical journeys can be reconstructed from aggregate totals.

If Drains are unavailable, keep the flag off. Traffic, function health and saved enquiries can work independently. To pause collection, disable the Drains and rebuild with the flag off. Clear the dashboard viewer allowlist and redeploy the dashboard to disable access.

## Verification

From the repository root, run `npm test -- --runInBand`, `npm run lint`, and `npm run build`. Build hooks regenerate tracked public files, so verify the diff. Exercise [the SQL regression test](../tests/analytics.sql) on an isolated test database after the migration. It rolls back its fixtures.
