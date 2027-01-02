// Shared by the signed Drain and direct event receiver. Never fall back to bookings.
export async function saveEvents(rows: object[]) {
    if (!rows.length) return true;
    try {
        const { ANALYTICS_SUPABASE_URL: url, ANALYTICS_SUPABASE_SECRET_KEY: key } = process.env;
        if (!url || !key || key === process.env.SUPABASE_SERVICE_ROLE_KEY) return false;
        const endpoint = new URL('/rest/v1/analytics_events?on_conflict=id', url);
        const travelUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
        if (endpoint.protocol !== 'https:' || (travelUrl && endpoint.hostname === new URL(travelUrl).hostname)) {
            return false;
        }
        const result = await fetch(endpoint, {
            method: 'POST',
            headers: {
                apikey: key,
                'Content-Type': 'application/json',
                Prefer: 'resolution=ignore-duplicates,return=minimal',
            },
            body: JSON.stringify(rows),
            redirect: 'error',
            signal: AbortSignal.timeout(6000),
        });
        return result.ok;
    } catch {
        return false;
    }
}
