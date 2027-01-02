import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { treks } from '@/data/treks';
import { details, milestones } from './events';

export const pages = new Set(['/', '/destinations', '/about', '/community', '/login', '/dashboard',
    '/register/guide', '/become-a-guide', ...treks.flatMap(({ slug }) =>
        ['/destinations/' + slug, '/destinations/' + slug + '/gallery'])]);

export function signed(raw: Buffer, signature: unknown, secret: string) {
    if (!secret || typeof signature !== 'string' || !/^[\da-f]{40}$/i.test(signature)) return false;
    const digest = createHmac('sha1', secret).update(raw).digest();
    return timingSafeEqual(digest, Buffer.from(signature, 'hex'));
}

function properties(value: unknown) {
    try {
        const obj = typeof value === 'string' ? JSON.parse(value) : value;
        return obj && typeof obj === 'object' ? obj : {};
    } catch {
        return {};
    }
}

// Store only bounded categories, a daily pseudonym and numeric measurements.
export function normalize(input: unknown, project: string, key: string, now = Date.now()) {
    if (!input || typeof input !== 'object') return null;
    const row = input as Record<string, unknown>;
    if (!project || !key || row.projectId !== project || (row.environment && row.environment !== 'production')) return null;
    const vital = row.schema === 'vercel.speed_insights.v1';
    if (!vital && row.schema !== 'vercel.analytics.v2') return null;
    const time = typeof row.timestamp === 'number' ? row.timestamp : Date.parse(String(row.timestamp));
    if (!Number.isFinite(time) || time > now + 300_000 || time < now - 31 * 86400_000) return null;
    const at = new Date(time).toISOString();
    const custom = !vital && row.eventType === 'event';
    const props = custom ? properties(row.eventData) : {};
    const path = typeof row.path === 'string' ? row.path.split(/[?#]/)[0] : '';
    if (!pages.has(path)) return null;
    const page: string = pages.has(props.page) ? props.page : path;
    let name: string;
    if (vital) {
        name = String(row.metricType);
        if (!['LCP', 'INP', 'CLS'].includes(name)) return null;
    } else if (custom && milestones.some(m => m === row.eventName)) {
        name = String(row.eventName);
    } else if (row.eventType === 'pageview') {
        name = 'view';
    } else return null;

    const device = row.deviceId;
    if (!vital && typeof device !== 'number' && !(typeof device === 'string' && device)) return null;
    const visitor = createHmac('sha256', key).update(at.slice(0, 10) + ':' + device).digest('hex');
    const value = vital ? row.value : name === 'active_time' ? props.seconds : null;
    if ((vital || name === 'active_time') && (typeof value !== 'number' || !Number.isFinite(value)
        || value < 0 || value > (vital ? 600000 : 65))) return null;
    const detail = details.find(d => d === props.detail) ?? null;
    const signed_in = typeof props.signedIn === 'boolean' ? props.signedIn : null;
    const device_type = ['mobile', 'desktop', 'tablet'].includes(String(row.deviceType).toLowerCase())
        ? String(row.deviceType).toLowerCase() : 'other';
    const id = createHash('sha256').update(JSON.stringify([at, visitor, name, page, detail, value, signed_in])).digest('hex');
    return { id, at, visitor: vital ? null : visitor, name, page, detail, value, signed_in, device_type };
}
