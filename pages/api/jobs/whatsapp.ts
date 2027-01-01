import type { NextApiRequest, NextApiResponse } from 'next';
import { getAdminSupabase } from '@/lib/adminSupabase';
import { getWhatsAppConfig, secretsMatch, sendWhatsAppMessage, type WhatsAppMessage } from '@/lib/whatsapp';
import { findWhatsAppPilotBooking, getWhatsAppPilotEmails } from '@/lib/whatsappPilot';
import { dispatchWhatsAppFailureAlerts } from '@/lib/whatsappFailureAlerts';

type Job = WhatsAppMessage & {
    id: number; recipient: string; attempts: number; expires_at: string | null; dispatch_id: string;
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).end();
    }

    const secret = process.env.WHATSAPP_QUEUE_SECRET;
    if (!secret) {
        console.error('WhatsApp worker setting is missing', { setting: 'WHATSAPP_QUEUE_SECRET' });
        return res.status(503).end();
    }
    if (!secretsMatch(req.headers.authorization, `Bearer ${secret}`)) return res.status(401).end();

    const pilotEmails = getWhatsAppPilotEmails();
    if (pilotEmails.length === 0) return res.status(200).json({ processed: 0 });

    const sender = getWhatsAppConfig();
    if ('invalidSetting' in sender) {
        console.error('WhatsApp sender setting is missing or invalid', { setting: sender.invalidSetting });
        return res.status(503).json({ error: 'invalid_sender_setting', setting: sender.invalidSetting });
    }
    const { config } = sender;

    let stage = 'initialize_supabase';
    try {
        const db = getAdminSupabase();
        stage = 'claim_messages';
        const { data, error } = await db.rpc('claim_whatsapp_messages');
        if (error) throw error;

        stage = 'process_messages';
        const results = await Promise.allSettled((data as Job[]).map(async (job) => {
            let result: Awaited<ReturnType<typeof sendWhatsAppMessage>> | { state: 'skipped' } = { state: 'skipped' };
            if (job.attempts > 5) {
                result = { state: 'failed', reason: 'Processing was interrupted on the final send attempt' };
            } else if (!job.expires_at || Date.parse(job.expires_at) > Date.now()) {
                const bookingId = job.kind === 'reply' ? undefined : job.payload.bookingId;
                const booking = (job.kind === 'reply' || bookingId)
                    ? await findWhatsAppPilotBooking(db, pilotEmails, job.recipient, bookingId)
                    : null;
                if (booking && job.kind === 'reply') {
                    result = await sendWhatsAppMessage(config, job.recipient, job, job.dispatch_id);
                } else if (booking && (job.kind !== 'guide_assigned' || (
                    booking.assigned_guide_name === job.payload.guideName
                    && ['pending', 'confirmed'].includes(booking.status)
                ))) {
                    const { data: preference, error: preferenceError } = await db.from('whatsapp_preferences')
                        .select('blocked').eq('recipient', job.recipient).maybeSingle();
                    if (preferenceError) throw preferenceError;
                    if (!preference?.blocked) {
                        result = await sendWhatsAppMessage(config, job.recipient, job, job.dispatch_id, booking);
                    }
                }
            }

            const retry = result.state === 'retry' && job.attempts < 5;
            const { error: updateError } = await db.from('whatsapp_messages')
                .update(retry
                    ? { state: 'queued', available_at: new Date(Date.now() + 60_000 * 2 ** (job.attempts - 1)).toISOString() }
                    : { state: result.state === 'retry' ? 'failed' : result.state,
                        ...('reason' in result && { failure_reason: result.reason }) })
                .eq('id', job.id)
                .eq('dispatch_id', job.dispatch_id)
                .eq('state', 'processing');
            if (updateError) throw updateError;
        }));

        if (results.some(({ status }) => status === 'rejected')) throw new Error('Queue processing failed');
        stage = 'send_failure_alerts';
        await dispatchWhatsAppFailureAlerts(db);
        return res.status(200).json({ processed: results.length });
    } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error
            && typeof error.code === 'string' && /^(?:[0-9A-Z]{5}|PGRST\d{3})$/.test(error.code)
            ? error.code : undefined;
        console.error('Could not process WhatsApp queue', { stage, code });
        return res.status(503).json({ error: 'queue_unavailable', stage, code });
    }
}
