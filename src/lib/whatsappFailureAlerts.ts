import type { SupabaseClient } from '@supabase/supabase-js';
import { sendWhatsAppFailureAlert } from './telegram';

type FailureAlert = Parameters<typeof sendWhatsAppFailureAlert>[0] & { id: number; attempts: number };

export async function dispatchWhatsAppFailureAlerts(db: SupabaseClient) {
    const { data, error } = await db.rpc('claim_whatsapp_failure_alerts');
    if (error) throw error;

    // A failed Telegram request leaves its alert available for a later run.
    const results = await Promise.allSettled((data as FailureAlert[]).map(async (alert) => {
        const sent = await sendWhatsAppFailureAlert(alert);
        const now = Date.now();
        const { error: updateError } = await db.from('whatsapp_failure_alerts')
            .update(sent
                ? { sent_at: new Date(now).toISOString() }
                : { available_at: new Date(now + 60_000 * 2 ** Math.min(alert.attempts - 1, 5)).toISOString() })
            .eq('id', alert.id)
            .eq('attempts', alert.attempts)
            .is('sent_at', null);
        if (updateError) throw updateError;
    }));

    if (results.some(({ status }) => status === 'rejected')) throw new Error('Failure alert queue processing failed');
}
