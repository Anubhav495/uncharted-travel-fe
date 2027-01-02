/** @jest-environment node */
import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import type { NextApiRequest, NextApiResponse } from 'next';
import handler from '../../pages/api/analytics/drain';
import { normalize } from '@/lib/analytics/drain';

const row = {
    schema: 'vercel.analytics.v2', projectId: 'project', eventType: 'event',
    timestamp: Date.now(), deviceId: 987654321, path: '/login?returnUrl=private',
    eventName: 'google_clicked', eventData: JSON.stringify({ page: '/destinations/hampta-pass', email: 'private' }),
};
const original = process.env;
beforeEach(() => {
    process.env = {
        ...original, ANALYTICS_PROJECT_ID: 'project', ANALYTICS_DRAIN_SECRET: 'key',
        NEXT_PUBLIC_SUPABASE_URL: 'https://travel.example.org', SUPABASE_SERVICE_ROLE_KEY: 'travel-key',
        ANALYTICS_SUPABASE_URL: 'https://analytics.example.org', ANALYTICS_SUPABASE_SECRET_KEY: 'analytics-key',
    };
    jest.resetAllMocks();
});
afterEach(() => {
    process.env = original;
    jest.restoreAllMocks();
});

test('minimises payloads, rejects wrong projects, previews, admin traffic and unexpected events', () => {
    const result = normalize(row, 'project', 'key');
    expect(result).toMatchObject({ name: 'google_clicked', page: '/destinations/hampta-pass' });
    expect(JSON.stringify(result)).not.toMatch(/private|987654321/);
    for (const change of [{ projectId: 'other' }, { environment: 'preview' }, { path: '/admin/analytics' },
        { eventName: 'page_viewed' }, { eventName: 'active_time', eventData: '{"seconds":500}' }]) {
        expect(normalize({ ...row, ...change }, 'project', 'key')).toBeNull();
    }
    expect(normalize({ ...row, schema: 'vercel.speed_insights.v1', metricType: 'CLS', value: 0.04,
        timestamp: new Date().toISOString() }, 'project', 'key')).toMatchObject({ name: 'CLS', value: 0.04, visitor: null });
});

const raw = Buffer.from(JSON.stringify([row]));
async function deliver(signature = createHmac('sha1', 'key').update(raw).digest('hex')) {
    const req = Object.assign(Readable.from([raw]), { method: 'POST', headers: { 'x-vercel-signature': signature } });
    const res = { status: jest.fn().mockReturnThis(), end: jest.fn() };
    await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
    return res.status.mock.calls[0][0];
}

test('denies forged deliveries and sends idempotent retries only to analytics', async () => {
    const request = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 201 }));
    expect(await deliver('0'.repeat(40))).toBe(403);
    expect(request).not.toHaveBeenCalled();
    expect(await deliver()).toBe(204);
    expect(await deliver()).toBe(204);
    expect(request.mock.calls[0]).toEqual(request.mock.calls[1]);
    const [url, init] = request.mock.calls[0];
    expect(String(url)).toBe('https://analytics.example.org/rest/v1/analytics_events?on_conflict=id');
    expect(init?.headers).toMatchObject({ apikey: 'analytics-key', Prefer: 'resolution=ignore-duplicates,return=minimal' });
    expect(JSON.stringify(init)).not.toMatch(/travel-key|private/);
});

test.each([
    { ANALYTICS_SUPABASE_URL: '' },
    { ANALYTICS_SUPABASE_SECRET_KEY: '' },
    { ANALYTICS_SUPABASE_SECRET_KEY: 'travel-key' },
    { ANALYTICS_SUPABASE_URL: 'https://TRAVEL.example.org/' },
    { ANALYTICS_SUPABASE_URL: 'http://analytics.example.org' },
])('refuses missing or unsafe analytics settings %o', async settings => {
    Object.assign(process.env, settings);
    const request = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unexpected'));
    expect(await deliver()).toBe(503);
    expect(request).not.toHaveBeenCalled();
});

test('never retries against the travel project during an analytics outage', async () => {
    const request = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 503 }));
    expect(await deliver()).toBe(503);
    expect(request).toHaveBeenCalledTimes(1);
    expect(String(request.mock.calls[0][0])).toContain('https://analytics.example.org/');
});

test('direct mode drops Web Analytics Drain duplicates', async () => {
    process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS = 'direct';
    const request = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unexpected'));
    expect(await deliver()).toBe(204);
    expect(request).not.toHaveBeenCalled();
});
