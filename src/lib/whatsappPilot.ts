import type { SupabaseClient } from '@supabase/supabase-js';

export function getWhatsAppPilotEmails(): string[] {
    if (process.env.WHATSAPP_PILOT_ENABLED !== 'true') return [];
    const configured = process.env.WHATSAPP_PILOT_EMAILS ?? process.env.WHATSAPP_PILOT_EMAIL ?? '';
    return [...new Set(configured.split(',').map(email => email.trim()).filter(Boolean))];
}

export async function findWhatsAppPilotBooking(
    db: SupabaseClient,
    emails: string[],
    recipient: string,
    bookingId?: string
) {
    const mobile = /^91([6-9]\d{9})$/.exec(recipient)?.[1];
    if (!mobile || emails.length === 0) return null;

    let query = db.from('booking_requests')
        .select('approx_date, guests, assigned_guide_name, status')
        .in('email', emails)
        .eq('phone', mobile)
        .eq('whatsapp_opt_in', true);
    if (bookingId) query = query.eq('id', bookingId);

    const { data, error } = await query.limit(1).maybeSingle();
    if (error) throw error;
    return data;
}
