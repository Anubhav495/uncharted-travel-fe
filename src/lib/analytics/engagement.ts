import { useEffect } from 'react';
import { flushSteps, journeyPath, queueStep } from './direct';
import { enabled, measure } from './client';
import { milestones, type Milestone } from './events';

const idleLimit = 30_000;

// A route cleanup can run after the URL changed. Attribute remaining seconds to the old page.
export function observeEngagement(page: string) {
    let start = performance.now();
    let lastInput = start;
    let pending = 0;
    let active = document.visibilityState === 'visible' && document.hasFocus();
    const reached = new Set<Milestone>();
    const timers = new Map<Element, number>();
    const seen = new Set<Element>();
    const once = (event: Milestone) => {
        if (reached.has(event)) return;
        reached.add(event);
        measure(event, { page });
    };
    function accrue(now: number) {
        if (active) pending += Math.max(0, Math.min(now, lastInput + idleLimit) - start);
        start = now;
    }
    function flush() {
        accrue(performance.now());
        if (pending >= 100) {
            measure('active_time', { page, seconds: Math.round(pending / 100) / 10 });
            pending = 0;
        }
    }
    function input(event: Event) {
        if (!active) return;
        const now = performance.now();
        accrue(now);
        lastInput = now;
        if (event.type === 'scroll') {
            const bottom = window.scrollY + window.innerHeight;
            const height = document.documentElement.scrollHeight;
            if (height <= window.innerHeight) return;
            for (const depth of [25, 50, 75, 100] as const) {
                if ((bottom + 1) / height >= depth / 100) once(`scroll_${depth}`);
            }
        }
    }
    function updateVisibility(event: Event) {
        const visible = event.type !== 'pagehide' && event.type !== 'blur'
            && document.visibilityState === 'visible' && document.hasFocus();
        if (visible === active) return;
        if (!visible) {
            flush();
            if (event.type === 'pagehide') flushSteps();
            timers.forEach(id => window.clearTimeout(id));
            timers.clear();
        } else {
            lastInput = start = performance.now();
            seen.forEach(schedule);
        }
        active = visible;
    }
    function schedule(element: Element) {
        const event = element.getAttribute('data-milestone') as Milestone;
        if (!milestones.includes(event) || reached.has(event) || timers.has(element)) return;
        timers.set(element, window.setTimeout(() => {
            timers.delete(element);
            if (active && element.isConnected) once(event);
        }, 1000));
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (entry.intersectionRatio >= 0.5) {
                seen.add(entry.target);
                if (active) schedule(entry.target);
            } else {
                seen.delete(entry.target);
                window.clearTimeout(timers.get(entry.target));
                timers.delete(entry.target);
            }
        }
    }, { threshold: 0.5 });
    document.querySelectorAll('[data-milestone]').forEach(el => observer?.observe(el));
    const interactions = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'pointermove'];
    const lifecycle = ['focus', 'blur', 'pageshow', 'pagehide'];
    interactions.forEach(name => window.addEventListener(name, input, { passive: true }));
    lifecycle.forEach(name => window.addEventListener(name, updateVisibility));
    document.addEventListener('visibilitychange', updateVisibility);
    const checkpoint = window.setInterval(flush, 60_000);
    return () => {
        flush();
        observer?.disconnect();
        timers.forEach(id => window.clearTimeout(id));
        window.clearInterval(checkpoint);
        interactions.forEach(name => window.removeEventListener(name, input));
        lifecycle.forEach(name => window.removeEventListener(name, updateVisibility));
        document.removeEventListener('visibilitychange', updateVisibility);
    };
}

export function useEngagement(path: string) {
    useEffect(() => {
        if (enabled() && journeyPath.test(path)) {
            // A path marker orders the journey. Traffic totals still come only from Vercel.
            const stop = observeEngagement(path);
            if (process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS === 'direct') queueStep('view', { page: path });
            return stop;
        }
    }, [path]);
}
