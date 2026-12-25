/** @jest-environment node */
import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import type { NextApiRequest, NextApiResponse } from 'next';
import handler from '../../pages/api/analytics/drain';
import { normalize } from '@/lib/analytics/drain';
import { getAdminSupabase } from '@/lib/adminSupabase';

jest.mock('@/lib/adminSupabase', () => ({ getAdminSupabase: jest.fn() }));

const row = {
    schema: 'vercel.analytics.v2', projectId: 'project', eventType: 'event',
    timestamp: Date.now(), deviceId: 987654321, path: '/login?returnUrl=private',
    eventName: 'google_clicked', eventData: JSON.stringify({ page: '/destinations/hampta-pass', email: 'private' }),
};
const original = process.env;
beforeEach(() => {
    process.env = { ...original, ANALYTICS_PROJECT_ID: 'project', ANALYTICS_DRAIN_SECRET: 'key' };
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

test('denies forged deliveries before database access and upserts retries with identical IDs', async () => {
    const upsert = jest.fn().mockResolvedValue({ error: null });
    (getAdminSupabase as jest.Mock).mockReturnValue({ from: () => ({ upsert }) });
    const raw = Buffer.from(JSON.stringify([row]));
    async function deliver(signature: string) {
        const req = Object.assign(Readable.from([raw]), { method: 'POST', headers: { 'x-vercel-signature': signature } });
        const res = { status: jest.fn().mockReturnThis(), end: jest.fn() };
        await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
        return res.status.mock.calls[0][0];
    }
    expect(await deliver('0'.repeat(40))).toBe(403);
    expect(getAdminSupabase).not.toHaveBeenCalled();
    const signature = createHmac('sha1', 'key').update(raw).digest('hex');
    expect(await deliver(signature)).toBe(204);
    expect(await deliver(signature)).toBe(204);
    expect(upsert.mock.calls[0]).toEqual(upsert.mock.calls[1]);
    expect(upsert.mock.calls[0][1].ignoreDuplicates).toBe(true);
});
