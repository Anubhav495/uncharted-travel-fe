import type { NextApiRequest, NextApiResponse } from 'next';
import { createHmac } from 'node:crypto';
import * as z from 'zod';
import { getAdminSupabase } from '@/lib/adminSupabase';
import { getWhatsAppReply, secretsMatch } from '@/lib/whatsapp';
import { findWhatsAppPilotBooking, getWhatsAppPilotEmails } from '@/lib/whatsappPilot';

export const config = { api: { bodyParser: false } };

const envelope = z.object({
    object: z.literal('whatsapp_business_account'),
    entry: z.array(z.object({
        changes: z.array(z.object({ field: z.string(), value: z.unknown() })),
    })),
});

const messageEvent = z.object({
    metadata: z.object({ phone_number_id: z.string() }),
    messages: z.array(z.unknown()).optional(),
    statuses: z.array(z.unknown()).optional(),
});

const failedDelivery = z.object({
    status: z.literal('failed'),
    biz_opaque_callback_data: z.uuid(),
    errors: z.array(z.object({ code: z.number().int() })).optional(),
});

const inboundMessage = z.object({
    id: z.string().min(1).max(512),
    from: z.string().regex(/^[1-9]\d{6,14}$/),
    timestamp: z.string().regex(/^\d{10}$/),
    type: z.string(),
    text: z.object({ body: z.string().max(4096) }).optional(),
});

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
    if (req.method === 'GET') {
        const token = process.env.WHATSAPP_VERIFY_TOKEN;
        if (!token) return res.status(503).end();

        const { 'hub.mode': mode, 'hub.verify_token': supplied, 'hub.challenge': challenge } = req.query;
        if (mode !== 'subscribe' || typeof challenge !== 'string' || !secretsMatch(supplied, token)) {
            return res.status(403).end();
        }
        return res.status(200).setHeader('Content-Type', 'text/plain; charset=utf-8').send(challenge);
    }

    if (req.method !== 'POST') {
        res.setHeader('Allow', ['GET', 'POST']);
        return res.status(405).end();
    }

    const { WHATSAPP_APP_SECRET: appSecret, WHATSAPP_PHONE_NUMBER_ID: phoneNumberId } = process.env;
    if (!appSecret || !phoneNumberId) return res.status(503).end();

    const chunks: Buffer[] = [];
    let size = 0;
    try {
        for await (const chunk of req) {
            const bytes = Buffer.from(chunk);
            size += bytes.length;
            if (size > 1024 * 1024) return res.status(413).end();
            chunks.push(bytes);
        }
    } catch {
        return res.status(400).end();
    }

    const rawBody = Buffer.concat(chunks);
    const signature = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
    if (!secretsMatch(req.headers['x-hub-signature-256'], signature)) return res.status(401).end();

    const pilotEmails = getWhatsAppPilotEmails();

    let body: unknown;
    try {
        body = JSON.parse(rawBody.toString('utf8'));
    } catch {
        return res.status(400).end();
    }

    const event = envelope.safeParse(body);
    if (!event.success) return res.status(400).end();

    try {
        for (const { changes } of event.data.entry) {
            for (const change of changes) {
                if (change.field !== 'messages') continue;
                const value = messageEvent.safeParse(change.value);
                if (!value.success || value.data.metadata.phone_number_id !== phoneNumberId) continue;

                for (const status of value.data.statuses ?? []) {
                    const delivery = failedDelivery.safeParse(status);
                    if (!delivery.success) continue;
                    const { biz_opaque_callback_data: dispatchId, errors } = delivery.data;
                    const code = errors?.[0]?.code;
                    const { error } = await getAdminSupabase().from('whatsapp_messages')
                        .update({ state: 'failed', failure_reason: code === undefined
                            ? 'Meta reported a delivery failure'
                            : `Meta reported a delivery failure (code ${code})` })
                        .eq('dispatch_id', dispatchId)
                        .gt('attempts', 0)
                        .in('state', ['processing', 'queued', 'sent']);
                    if (error) throw error;
                }

                if (pilotEmails.length === 0) continue;
                for (const incoming of value.data.messages ?? []) {
                    const parsed = inboundMessage.safeParse(incoming);
                    if (!parsed.success || parsed.data.type === 'system') continue;
                    const { id, from, timestamp, type, text } = parsed.data;
                    const db = getAdminSupabase();
                    if (!await findWhatsAppPilotBooking(db, pilotEmails, from)) continue;

                    const reply = getWhatsAppReply(type === 'text' ? text?.body : undefined);
                    const { error } = await db.rpc('enqueue_whatsapp_reply', {
                        p_message_id: id,
                        p_recipient: from,
                        p_received_at: new Date(Number(timestamp) * 1000).toISOString(),
                        p_text: reply.text,
                        p_preference: reply.preference,
                    });
                    if (error) throw error;
                }
            }
        }
    } catch {
        console.error('Could not process WhatsApp webhook');
        return res.status(503).end();
    }

    return res.status(200).end();
}
