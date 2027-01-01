import { timingSafeEqual } from 'node:crypto';
import { treks } from '@/data/treks';

const site = 'https://unchartedtravel.in';
const support = 'hello@unchartedtravel.in';

export function secretsMatch(value: unknown, secret: string): boolean {
    if (typeof value !== 'string') return false;
    const expected = Buffer.from(secret);
    const received = Buffer.from(value);
    return expected.length === received.length && timingSafeEqual(expected, received);
}

export function getWhatsAppReply(text: string | undefined) {
    const message = (text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

    if (/^(stop|stop all|unsubscribe|opt out)$/.test(message)) {
        return { preference: 'stop', text: 'You have unsubscribed from WhatsApp booking updates. Reply START to resume updates for bookings you opted into.' };
    }
    if (/^(start|subscribe|opt in)$/.test(message)) {
        return { preference: 'start', text: 'WhatsApp updates are enabled for bookings you opted into. You can select WhatsApp updates when requesting availability for a new trek.' };
    }

    let reply: string;
    const trek = treks.find(({ slug, title }) => {
        const names = [slug.replace(/-/g, ' '), title.toLowerCase()]
            .map((name) => name.replace(/[^a-z0-9]+/g, ' ').replace(/\btrek$/, '').trim());
        return names.some((name) => ` ${message} `.includes(` ${name} `));
    });

    if (/\b(cancel|cancellation|refund|reschedule|change|human|agent|support|payment|pay)\b/.test(message)) {
        reply = `For booking changes, payments, or other help, contact our team at ${support}.`;
    } else if (/\b(status|confirmation|my booking|my enquiry|booking reference)\b/.test(message)) {
        reply = `Sign in to check your booking status at ${site}/dashboard. If you need help, email ${support}.`;
    } else if (/\b(book|booking|availability|available|dates)\b/.test(message)) {
        const destination = trek ? `/destinations/${trek.slug}` : '/destinations';
        reply = `To check availability, visit ${site}${destination}, open your trek, and select Check Availability. We'll follow up on your request.`;
    } else if (trek) {
        const bestTime = trek.bestTimeToVisit ? ` Best time to visit: ${trek.bestTimeToVisit}.` : '';
        reply = `${trek.title} · ${trek.location} · ${trek.duration} · ${trek.difficulty}. Listed price: ${trek.price}.${bestTime} See the itinerary at ${site}/destinations/${trek.slug}.`;
    } else if (/\b(treks?|destinations?|options|price|prices|cost|itinerary)\b/.test(message)) {
        reply = `Browse treks, itineraries, and listed prices at ${site}/destinations. You can also reply with a trek name.`;
    } else if (/^(hi|hello|hey|namaste|good morning|good evening)$/.test(message)) {
        reply = `Hi! Thanks for messaging Uncharted Travel. Ask about a trek, checking availability, or finding your booking. You can reach our team at ${support}.`;
    } else {
        reply = `Thanks for messaging Uncharted Travel. I can help with trek information and checking availability. For other questions, contact our team at ${support}.`;
    }

    return { preference: null, text: reply };
}

export const bookingTemplates = {
    pending: 'WHATSAPP_TEMPLATE_REQUEST_RECEIVED',
    guide_assigned: 'WHATSAPP_TEMPLATE_GUIDE_ASSIGNED',
    completed: 'WHATSAPP_TEMPLATE_BOOKING_COMPLETED',
} as const;

export type WhatsAppMessage =
    | { kind: 'reply'; payload: { text: string } }
    | { kind: 'pending'; payload: { trek: string; bookingId: string } }
    | { kind: 'guide_assigned'; payload: { guideName: string; trek: string; bookingId: string } }
    | { kind: 'completed'; payload: { trek: string; bookingId: string } };

function formatPreferredDate(value: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'To be confirmed';
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return 'To be confirmed';

    return date.toLocaleDateString('en-GB', {
        day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    });
}

type WhatsAppConfig = { accessToken: string; endpoint: string };

export function getWhatsAppConfig(): { config: WhatsAppConfig } | { invalidSetting: string } {
    const { WHATSAPP_ACCESS_TOKEN: accessToken, WHATSAPP_PHONE_NUMBER_ID: phoneNumberId,
        WHATSAPP_GRAPH_VERSION: graphVersion } = process.env;
    if (!accessToken?.trim()) return { invalidSetting: 'WHATSAPP_ACCESS_TOKEN' };
    if (!phoneNumberId || !/^\d+$/.test(phoneNumberId)) return { invalidSetting: 'WHATSAPP_PHONE_NUMBER_ID' };
    if (!graphVersion || !/^v\d+\.\d+$/.test(graphVersion)) return { invalidSetting: 'WHATSAPP_GRAPH_VERSION' };

    return { config: { accessToken, endpoint: `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages` } };
}

export async function sendWhatsAppMessage(
    config: WhatsAppConfig,
    to: string,
    message: WhatsAppMessage,
    dispatchId: string,
    requestDetails?: { approx_date: string; guests: number }
): Promise<{ state: 'sent' } | { state: 'retry' | 'failed'; reason: string }> {
    let contents;
    if (message.kind === 'reply') {
        contents = { type: 'text', text: { body: message.payload.text, preview_url: false } };
    } else {
        const setting = bookingTemplates[message.kind];
        const name = process.env[setting];
        if (!name) return { state: 'retry', reason: `Missing template setting ${setting}` };

        const fields = message.kind === 'completed' ? [] : [message.payload.trek];
        if (message.kind === 'pending') {
            if (!requestDetails) return { state: 'failed', reason: 'Enquiry details are missing' };
            fields.push(formatPreferredDate(requestDetails.approx_date), String(requestDetails.guests));
        }
        if (message.kind === 'guide_assigned') fields.unshift(message.payload.guideName);

        contents = {
            type: 'template',
            template: {
                name,
                language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en' },
                ...(fields.length > 0 && {
                    components: [{
                        type: 'body',
                        parameters: fields.map((text) => ({ type: 'text', text })),
                    }],
                }),
            },
        };
    }

    try {
        const response = await fetch(config.endpoint, {
            method: 'POST',
            headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                messaging_product: 'whatsapp', recipient_type: 'individual', to,
                biz_opaque_callback_data: dispatchId, ...contents,
            }),
            signal: AbortSignal.timeout(8000),
        });
        if (response.ok) return { state: 'sent' };

        const error = await response.json().catch(() => null);
        const code = Number.isInteger(error?.error?.code) ? error.error.code as number : undefined;
        console.error('WhatsApp send rejected', { status: response.status, code });
        const retry = response.status === 429 || response.status >= 500 || error?.error?.is_transient
            || (code !== undefined && [4, 17, 130429, 131048, 131056].includes(code));
        return {
            state: retry ? 'retry' : 'failed',
            reason: `Meta rejected the send (HTTP ${response.status}${code === undefined ? '' : `, code ${code}`})`,
        };
    } catch {
        console.error('WhatsApp send request failed');
        return { state: 'retry', reason: 'The request to Meta failed or timed out' };
    }
}
