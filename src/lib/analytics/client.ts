import { queueStep } from './direct';
import { track } from '@vercel/analytics';
import type { Milestone, Detail } from './events';

export function enabled() {
    const mode = process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS;
    return (mode === 'true' || mode === 'direct')
        && typeof window !== 'undefined' && !location.pathname.startsWith('/admin/');
}

// Preserve campaign attribution while removing OAuth callbacks, provider details and hashes.
export function redact<T extends { url: string }>(event: T): T | null {
    try {
        const url = new URL(event.url, location.origin);
        if (url.pathname.startsWith('/admin/')) return null;
        url.hash = '';
        for (const key of Array.from(url.searchParams.keys())) {
            if (!/^utm_(source|medium|campaign|content|term)$/.test(key)) url.searchParams.delete(key);
        }
        return { ...event, url: url.href };
    } catch {
        return null;
    }
}

interface Context {
    detail?: Detail;
    signedIn?: boolean;
    seconds?: number;
    page?: string;
}

export function measure(event: Milestone, context: Context = {}) {
    if (!enabled()) return;
    try {
        if (process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS === 'direct') queueStep(event, context);
        else track(event, { ...context });
    } catch {
        // Telemetry is best effort, including when a content blocker replaces the SDK.
    }
}

const intentKey = 'trek-enquiry-intent';
export function rememberIntent(slug: string) {
    if (!enabled()) return;
    try {
        sessionStorage.setItem(intentKey, JSON.stringify({ slug, expires: Date.now() + 30 * 60_000 }));
    } catch { /* Storage can be disabled. */ }
}

export function measureAuth(event: 'google_clicked' | 'auth_returned' | 'auth_error', slug?: string) {
    if (!enabled()) return;
    try {
        const intent = JSON.parse(sessionStorage.getItem(intentKey) || 'null');
        if (!intent || intent.expires <= Date.now() || !/^[a-z0-9-]+$/.test(intent.slug)) return;
        if (slug && slug !== intent.slug) return;
        const page = '/destinations/' + intent.slug;
        if (!slug) {
            const target = new URLSearchParams(location.search).get('returnUrl');
            if (target?.split('?')[0] !== page) return;
        }
        if (event === 'auth_returned') sessionStorage.removeItem(intentKey);
        measure(event, { page });
    } catch { /* Storage can be disabled. */ }
}
