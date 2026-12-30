import type { NextApiRequest, NextApiResponse } from 'next';
import { getAdminSupabase } from '@/lib/adminSupabase';
import { getWhatsAppConfig, secretsMatch, sendWhatsAppMessage, type WhatsAppMessage } from '@/lib/whatsapp';
import { findWhatsAppPilotBooking, getWhatsAppPilotEmails } from '@/lib/whatsappPilot';

type Job = WhatsAppMessage & { id: number; recipient: string; attempts: number; expires_at: string | null };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).end();
    }

    const secret = process.env.WHATSAPP_QUEUE_SECRET;
    if (!secret) return res.status(503).end();
    if (!secretsMatch(req.headers.authorization, `Bearer ${secret}`)) return res.status(401).end();

    const pilotEmails = getWhatsAppPilotEmails();
    if (pilotEmails.length === 0) return res.status(200).json({ processed: 0 });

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
                const bookingId = job.kind === 'reply' ? undefined : job.payload.bookingId;
                const booking = (job.kind === 'reply' || bookingId)
                    ? await findWhatsAppPilotBooking(db, pilotEmails, job.recipient, bookingId)
                    : null;
                if (booking && job.kind === 'reply') {
                    result = await sendWhatsAppMessage(config, job.recipient, job);
                } else if (booking && (job.kind !== 'guide_assigned' || (
                    booking.assigned_guide_name === job.payload.guideName
                    && ['pending', 'confirmed'].includes(booking.status)
                ))) {
                    const { data: preference, error: preferenceError } = await db.from('whatsapp_preferences')
                        .select('blocked').eq('recipient', job.recipient).maybeSingle();
                    if (preferenceError) throw preferenceError;
                    if (!preference?.blocked) {
                        result = await sendWhatsAppMessage(config, job.recipient, job, booking);
                    }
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
