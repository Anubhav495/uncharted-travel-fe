/** @jest-environment node */
import type { NextApiRequest, NextApiResponse } from 'next';
import handler from '../../pages/api/analytics/events';

const original = process.env;
const origin = 'https://travel.example.org';
const tab = 'a'.repeat(32);
const page = '/destinations/hampta-pass';
const at = Date.now() - 1000;
const view = { name: 'view', page, at };
const body = { tab, device: 'mobile', events: [view, { ...view, at: at + 500, name: 'active_time', seconds: 0.5 }] };
const headers = { origin, 'content-type': 'application/json' };
beforeEach(() => {
    process.env = { ...original, NEXTAUTH_URL: origin, VERCEL_ENV: 'production',
        NEXT_PUBLIC_BEHAVIOUR_ANALYTICS: 'direct', NEXT_PUBLIC_SUPABASE_URL: 'https://booking.example.org',
        ANALYTICS_SUPABASE_URL: 'https://analytics.example.org', ANALYTICS_SUPABASE_SECRET_KEY: 'analytics-key' };
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 201 }));
});
afterEach(() => {
    process.env = original;
    jest.restoreAllMocks();
});

async function send(overrides = {}) {
    const req = { method: 'POST', headers, body, socket: { remoteAddress: '127.0.0.1' }, ...overrides };
    const res = { status: jest.fn().mockReturnThis(), end: jest.fn() };
    await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
    return res.status.mock.calls[0][0];
}

test('writes one idempotent, pseudonymous batch to the isolated project', async () => {
    expect(await send()).toBe(204);
    expect(await send()).toBe(204);
    const calls = (fetch as jest.Mock).mock.calls;
    expect(calls[0]).toEqual(calls[1]);
    const [url, init] = calls[0];
    expect(String(url)).toBe('https://analytics.example.org/rest/v1/analytics_events?on_conflict=id');
    const rows = JSON.parse(init.body);
    expect(rows).toMatchObject([{ name: 'view', page }, { name: 'active_time', value: 0.5, device_type: 'mobile' }]);
    expect(rows[0].visitor).toMatch(/^[a-f0-9]{64}$/);
    expect(rows[0].visitor).toEqual(rows[1].visitor);
    expect(init.body).not.toContain(tab);
    expect(init.body).not.toContain('127.0.0.1');
});

test('rejects foreign origins, invalid values, previews and disabled tracking before calling storage', async () => {
    expect(await send({ method: 'GET' })).toBe(405);
    expect(await send({ headers: { ...headers, origin: 'https://other.example.org' } })).toBe(403);
    expect(await send({ headers: { ...headers, 'content-type': 'text/plain' } })).toBe(415);
    for (const step of [{ page: '/admin/stats' }, { page: '/?email=private' }, { name: 'unknown' },
        { name: 'active_time', seconds: 90 }, { email: 'private' }, { at: 1 }]) {
        expect(await send({ body: { ...body, events: [{ ...view, ...step }] } })).toBe(400);
    }
    expect(await send({ body: { ...body, events: Array(21).fill(view) } })).toBe(400);
    process.env.VERCEL_ENV = 'preview';
    expect(await send()).toBe(404);
    process.env.VERCEL_ENV = 'production';
    process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS = 'true';
    expect(await send()).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
});

test('does not write to booking storage or fall back when the analytics service is unavailable', async () => {
    process.env.ANALYTICS_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
    expect(await send()).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
    process.env.ANALYTICS_SUPABASE_URL = 'https://analytics.example.org';
    (fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    expect(await send()).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
});

test('limits bursts per instance', async () => {
    const request = { headers: { ...headers, 'x-vercel-forwarded-for': '192.0.2.1' },
        body: { ...body, events: Array(20).fill(view) } };
    for (let i = 0; i < 9; i++) expect(await send(request)).toBe(204);
    expect(await send(request)).toBe(429);
    expect(fetch).toHaveBeenCalledTimes(9);
});
