import { BRAND_NAME } from '@/lib/brand';

interface BookingNotification {
    name: string;
    email: string;
    phone: string;
    date: string;
    guests: number;
    trekTitle: string;
    bookingId: string;
}

function postTelegramMessage(token: string, chatId: string, text: string, parseMode?: 'HTML', signal?: AbortSignal) {
    return fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: parseMode }),
        signal,
    });
}

export async function sendWhatsAppFailureAlert(alert: {
    message_id: number;
    kind: string;
    booking_id: string | null;
    failure_reason: string | null;
    message_attempts: number;
}): Promise<boolean> {
    const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chatId } = process.env;
    if (!token || !chatId) {
        console.error('Telegram credentials are missing for WhatsApp failure alerts');
        return false;
    }

    const message = [
        'WhatsApp delivery failed',
        `Queue message: ${alert.message_id} (${alert.kind})`,
        ...(alert.booking_id ? [`Booking reference: ${alert.booking_id}`] : []),
        `Send attempts: ${alert.message_attempts}`,
        `Reason: ${alert.failure_reason || 'No error detail was returned'}`,
    ].join('\n');

    try {
        const response = await postTelegramMessage(token, chatId, message, undefined, AbortSignal.timeout(8000));
        if (response.ok) return true;
        console.error('Telegram rejected WhatsApp failure alert', { status: response.status });
    } catch {
        console.error('Telegram request failed for WhatsApp failure alert');
    }
    return false;
}

export async function sendBookingNotification(booking: BookingNotification) {
    const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
    const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
        console.warn('Telegram credentials not configured, skipping notification.');
        return;
    }

    const message = `
🏔️ <b>${BRAND_NAME} — New Booking Alert!</b>

<b>Trek:</b> ${escapeHtml(booking.trekTitle)}
<b>Name:</b> ${escapeHtml(booking.name)}
<b>Email:</b> ${escapeHtml(booking.email)}
<b>Phone:</b> ${escapeHtml(booking.phone)}
<b>Date:</b> ${escapeHtml(booking.date)}
<b>Guests:</b> ${booking.guests}
<b>Booking ID:</b> <code>${booking.bookingId}</code>

📅 <i>${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</i>
    `.trim();

    try {
        const response = await postTelegramMessage(TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, message, 'HTML');

        if (!response.ok) {
            const error = await response.json();
            console.error('Telegram API error:', error);
        } else {
            console.log('Telegram notification sent successfully.');
        }
    } catch (error) {
        // Don't let notification failure break the booking flow
        console.error('Failed to send Telegram notification:', error);
    }
}

/**
 * Escape special characters for Telegram HTML format
 */
function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
