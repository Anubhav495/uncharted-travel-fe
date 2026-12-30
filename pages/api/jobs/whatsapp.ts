import type { NextApiRequest, NextApiResponse } from 'next';
import { getAdminSupabase } from '@/lib/adminSupabase';
import { getWhatsAppConfig, secretsMatch, sendWhatsAppMessage, type WhatsAppMessage } from '@/lib/whatsapp';

type Job = WhatsAppMessage & { id: number; recipient: string; attempts: number; expires_at: string | null };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).end();
    }

    const secret = process.env.WHATSAPP_QUEUE_SECRET;
    if (!secret) return res.status(503).end();
    if (!secretsMatch(req.headers.authorization, `Bearer ${secret}`)) return res.status(401).end();

    const config = getWhatsAppConfig();
    if (!config) return res.status(503).end();

    try {
        const db = getAdminSupabase();
        const { data, error } = await db.rpc('claim_whatsapp_messages');
        if (error) throw error;

        const results = await Promise.allSettled((data as Job[]).map(async (job) => {
            let result: Awaited<ReturnType<typeof sendWhatsAppMessage>> | 'skipped' = 'skipped';
            if (job.attempts > 5) {
                result = 'failed';
            } else if (!job.expires_at || Date.parse(job.expires_at) > Date.now()) {
                let blocked = false;
                if (job.kind !== 'reply') {
                    const { data: preference, error: preferenceError } = await db.from('whatsapp_preferences')
                        .select('blocked').eq('recipient', job.recipient).maybeSingle();
                    if (preferenceError) throw preferenceError;
                    blocked = preference?.blocked === true;
                }
                if (!blocked && (job.kind === 'pending' || job.kind === 'guide_assigned')) {
                    const { data: booking, error: bookingError } = await db.from('booking_requests')
                        .select('approx_date, guests, assigned_guide_name, status')
                        .eq('id', job.payload.bookingId)
                        .eq('phone', job.recipient.slice(2))
                        .eq('whatsapp_opt_in', true)
                        .maybeSingle();
                    if (bookingError) throw bookingError;
                    if (booking && (job.kind === 'pending' || (
                        booking.assigned_guide_name === job.payload.guideName
                        && ['pending', 'confirmed'].includes(booking.status)
                    ))) {
                        result = await sendWhatsAppMessage(config, job.recipient, job, booking);
                    }
                } else if (!blocked) {
                    result = await sendWhatsAppMessage(config, job.recipient, job);
                }
            }

            const retry = result === 'retry' && job.attempts < 5;
            const { error: updateError } = await db.from('whatsapp_messages')
                .update(retry
                    ? { state: 'queued', available_at: new Date(Date.now() + 60_000 * 2 ** (job.attempts - 1)).toISOString() }
                    : { state: result === 'retry' ? 'failed' : result })
                .eq('id', job.id)
                .eq('attempts', job.attempts)
                .eq('state', 'processing');
            if (updateError) throw updateError;
        }));

        if (results.some(({ status }) => status === 'rejected')) throw new Error('Queue processing failed');
        return res.status(200).json({ processed: results.length });
    } catch {
        console.error('Could not process WhatsApp queue');
        return res.status(503).end();
    }
}
