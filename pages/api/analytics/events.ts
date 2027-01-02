import { createHash } from 'node:crypto';
import type { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';
import { pages } from '@/lib/analytics/drain';
import { details, milestones } from '@/lib/analytics/events';
import { saveEvents } from '@/lib/analytics/storage';

export const config = { api: { bodyParser: { sizeLimit: '8kb' } } };

const batch = z.strictObject({
    tab: z.string().regex(/^[a-f0-9]{32}$/),
    device: z.enum(['mobile', 'tablet', 'desktop']),
    events: z.array(z.strictObject({
        name: z.enum(['view', ...milestones]),
        page: z.string().refine(path => pages.has(path)),
        at: z.number().int(),
        seconds: z.number().positive().max(65).optional(),
        detail: z.enum(details).optional(),
        signedIn: z.boolean().optional(),
    }).refine(step => (step.name === 'active_time') === (step.seconds !== undefined))).min(1).max(20),
});

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

// Best-effort, per-instance burst protection. No addresses go to the database.
const budget = new Map<string, number>();
let resetAt = 0;
function permitted(req: NextApiRequest, now: number, count: number) {
    if (now >= resetAt) {
        budget.clear();
        resetAt = now + 60_000;
    }
    const address = req.headers['x-vercel-forwarded-for'] || req.socket.remoteAddress;
    const bucket = hash(resetAt + ':' + address);
    const used = budget.get(bucket) || 0;
    if ((!used && budget.size >= 4096) || used + count > 180) return false;
    budget.set(bucket, used + count);
    return true;
}

export default async function events(req: NextApiRequest, res: NextApiResponse) {
    if (req.method !== 'POST') return res.status(405).end();
    if (process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS !== 'direct' ||
        (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production')) return res.status(404).end();
    const site = process.env.NEXTAUTH_URL;
    if (!site || !URL.canParse(site) || req.headers.origin !== new URL(site).origin ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
        return res.status(403).end();
    }
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return res.status(415).end();
    const parsed = batch.safeParse(req.body);
    if (!parsed.success) return res.status(400).end();
    const { tab, device, events } = parsed.data;
    const now = Date.now();
    if (events.some(step => Math.abs(now - step.at) > 300_000)) return res.status(400).end();
    if (!permitted(req, now, events.length)) return res.status(429).end();
    const rows = events.map(step => {
        const at = new Date(step.at).toISOString();
        const visitor = hash('direct:' + at.slice(0, 10) + ':' + tab);
        const row = {
            at, visitor, name: step.name, page: step.page, device_type: device,
            detail: step.detail ?? null, signed_in: step.signedIn ?? null, value: step.seconds ?? null,
        };
        return { ...row, id: hash(JSON.stringify(row)) };
    });
    return res.status(await saveEvents(rows) ? 204 : 503).end();
}
