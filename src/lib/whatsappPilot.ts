import type { SupabaseClient } from '@supabase/supabase-js';

export function getWhatsAppPilotEmail(): string | undefined {
    if (process.env.WHATSAPP_PILOT_ENABLED !== 'true') return undefined;
    return process.env.WHATSAPP_PILOT_EMAIL?.trim() || undefined;
}

export async function findWhatsAppPilotBooking(
    db: SupabaseClient,
    email: string,
    recipient: string,
    bookingId?: string
) {
    const mobile = /^91([6-9]\d{9})$/.exec(recipient)?.[1];
    if (!mobile) return null;

    let query = db.from('booking_requests')
        .select('approx_date, guests, assigned_guide_name, status')
        .eq('email', email)
        .eq('phone', mobile)
        .eq('whatsapp_opt_in', true);
    if (bookingId) query = query.eq('id', bookingId);

    const { data, error } = await query.limit(1).maybeSingle();
    if (error) throw error;
    return data;
}
