import type { Detail, Milestone } from './events';

export const journeyPath = /^\/(destinations(\/[a-z0-9-]+(\/gallery)?)?|login|about|become-a-guide|community|dashboard|register\/guide)?$/;

interface Step {
    name: Milestone | 'view';
    at: number;
    page: string;
    detail?: Detail;
    seconds?: number;
    signedIn?: boolean;
}

// One tab can survive a Google redirect. Do not use account IDs or persistent cookies.
function tabId() {
    const key = 'journey-tab';
    const previous = sessionStorage.getItem(key);
    if (previous) return previous;
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(key, id);
    return id;
}

let pending: Step[] = [];
let timer: number | undefined;

export function flushSteps() {
    if (!pending.length) return;
    window.clearTimeout(timer);
    window.removeEventListener('pagehide', flushSteps);
    document.removeEventListener('visibilitychange', onVisibility);
    const events = pending;
    pending = [];
    try {
        const device = window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop';
        void fetch('/api/analytics/events', {
            method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tab: tabId(), device, events }),
        }).catch(() => {});
    } catch { /* Blocked storage or telemetry must never interrupt navigation. */ }
}

function onVisibility() {
    if (document.visibilityState === 'hidden') flushSteps();
}

export function queueStep(name: Step['name'], { page, detail, seconds, signedIn }: Partial<Step>) {
    const path = page || location.pathname;
    if (!journeyPath.test(path)) return;
    pending.push({ name, page: path, at: Date.now(), detail, seconds, signedIn });
    if (pending.length >= 20 || document.visibilityState === 'hidden' || name === 'google_clicked') {
        flushSteps();
    } else if (pending.length === 1) {
        timer = window.setTimeout(flushSteps, 5000);
        window.addEventListener('pagehide', flushSteps);
        document.addEventListener('visibilitychange', onVisibility);
    }
}
