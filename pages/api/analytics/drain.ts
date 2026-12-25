import type { NextApiRequest, NextApiResponse } from 'next';
import { normalize, signed } from '@/lib/analytics/drain';

export const config = { api: { bodyParser: false } };

export default async function drain(req: NextApiRequest, res: NextApiResponse) {
    if (req.method !== 'POST') return res.status(405).end();
    const { ANALYTICS_DRAIN_SECRET: secret, ANALYTICS_PROJECT_ID: project } = process.env;
    if (!secret || !project) return res.status(404).end();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const part of req) {
        size += part.length;
        if (size > 4 * 1024 * 1024) return res.status(413).end();
        chunks.push(Buffer.from(part));
    }
    const raw = Buffer.concat(chunks);
    if (!signed(raw, req.headers['x-vercel-signature'], secret)) return res.status(403).end();

    let batch: unknown;
    try {
        batch = JSON.parse(raw.toString('utf8'));
    } catch {
        return res.status(400).end();
    }
    if (!Array.isArray(batch)) return res.status(400).end();
    const rows = batch.map(item => normalize(item, project, secret)).filter(row => row !== null);
    if (rows.length) {
        try {
            const { ANALYTICS_SUPABASE_URL: url, ANALYTICS_SUPABASE_SECRET_KEY: key } = process.env;
            if (!url || !key || key === process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(503).end();
            const endpoint = new URL('/rest/v1/analytics_events?on_conflict=id', url);
            const travelUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
            if (endpoint.protocol !== 'https:' || (travelUrl && endpoint.hostname === new URL(travelUrl).hostname)) {
                return res.status(503).end();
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
            if (!result.ok) return res.status(503).end();
        } catch {
            return res.status(503).end();
        }
    }
    return res.status(204).end();
}
