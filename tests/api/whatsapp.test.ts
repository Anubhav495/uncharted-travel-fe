/** @jest-environment node */
import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import type { NextApiRequest, NextApiResponse } from 'next';
import submitBooking from '../../pages/api/submitBooking';
import webhook from '../../pages/api/webhooks/whatsapp';
import worker from '../../pages/api/jobs/whatsapp';
import { getAdminSupabase } from '@/lib/adminSupabase';
import { getAuthenticatedUser } from '@/lib/apiAuth';
import { sendBookingNotification, sendWhatsAppFailureAlert } from '@/lib/telegram';
import { getWhatsAppPilotEmails } from '@/lib/whatsappPilot';

jest.mock('@/lib/adminSupabase', () => ({ getAdminSupabase: jest.fn() }));
jest.mock('@/lib/apiAuth', () => ({ getAuthenticatedUser: jest.fn() }));
jest.mock('@/lib/telegram', () => ({ sendBookingNotification: jest.fn(), sendWhatsAppFailureAlert: jest.fn() }));

const rpc = jest.fn();
const update = jest.fn();
const from = jest.fn();
const fetchMock = jest.fn();
const originalFetch = global.fetch;
const originalEnvironment = process.env;
const pilotEmail = 'pilot@example.test';
const secondPilotEmail = 'second-pilot@example.test';
const legacyPilotEmail = 'legacy@example.test';
const dispatchId = 'f4b650ae-d2c2-4e3c-8dce-63c8a195b91e';

function bookingQuery(data: unknown) {
    const query = {
        select: jest.fn(), eq: jest.fn(), in: jest.fn(), limit: jest.fn(), maybeSingle: jest.fn().mockResolvedValue({ data }),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.in.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    return query;
}

function response() {
    const res = { status: jest.fn(), end: jest.fn(), json: jest.fn(), setHeader: jest.fn(), send: jest.fn() };
    res.status.mockReturnValue(res);
    res.setHeader.mockReturnValue(res);
    return res as unknown as NextApiResponse;
}

function webhookRequest(phoneNumberId = '123', signingSecret = 'meta-secret', statuses?: unknown[]) {
    const body = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [{
            changes: [{
                field: 'messages',
                value: {
                    metadata: { phone_number_id: phoneNumberId },
                    ...(statuses ? { statuses } : { messages: [{
                        id: 'wamid.first',
                        from: '919876543210',
                        timestamp: '1780000000',
                        type: 'text',
                        text: { body: 'What does Hampta Pass cost?' },
                    }] }),
                },
            }],
        }],
    });
    const signature = createHmac('sha256', signingSecret).update(body).digest('hex');
    return Object.assign(Readable.from([Buffer.from(body)]), {
        method: 'POST',
        headers: { 'x-hub-signature-256': `sha256=${signature}` },
    }) as unknown as NextApiRequest;
}

beforeEach(() => {
    jest.clearAllMocks();
    rpc.mockReset().mockResolvedValue({ data: [] });
    process.env = {
        ...originalEnvironment,
        WHATSAPP_PILOT_ENABLED: 'true',
        WHATSAPP_PILOT_EMAILS: `${pilotEmail}, ${secondPilotEmail}, ,${pilotEmail}`,
        WHATSAPP_PILOT_EMAIL: legacyPilotEmail,
        WHATSAPP_APP_SECRET: 'meta-secret',
        WHATSAPP_VERIFY_TOKEN: 'verify-token',
        WHATSAPP_PHONE_NUMBER_ID: '123',
        WHATSAPP_ACCESS_TOKEN: 'test-access-token',
        WHATSAPP_GRAPH_VERSION: 'v25.0',
        WHATSAPP_QUEUE_SECRET: 'queue-secret',
        WHATSAPP_TEMPLATE_REQUEST_RECEIVED: 'booking_request_received_v2',
        WHATSAPP_TEMPLATE_GUIDE_ASSIGNED: 'booking_guide_assigned',
        WHATSAPP_TEMPLATE_BOOKING_COMPLETED: 'booking_completed',
        WHATSAPP_TEMPLATE_LANGUAGE: 'en',
    };
    global.fetch = fetchMock;
    jest.mocked(getAdminSupabase).mockReturnValue({ rpc, from } as unknown as ReturnType<typeof getAdminSupabase>);
});

afterEach(() => {
    process.env = originalEnvironment;
    global.fetch = originalFetch;
});

it('returns the Meta challenge only when the token matches', async () => {
    const res = response();
    await webhook({
        method: 'GET',
        query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-token', 'hub.challenge': '12345' },
    } as unknown as NextApiRequest, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith('12345');
});

it('queues a catalogue reply for a signed inbound message without storing the question', async () => {
    rpc.mockResolvedValue({ error: null });
    const booking = bookingQuery({ status: 'pending' });
    from.mockReturnValue(booking);
    const res = response();
    await webhook(webhookRequest(), res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(booking.in).toHaveBeenCalledWith('email', [pilotEmail, secondPilotEmail]);
    expect(booking.eq).toHaveBeenCalledWith('phone', '9876543210');
    expect(booking.eq).toHaveBeenCalledWith('whatsapp_opt_in', true);
    expect(rpc).toHaveBeenCalledWith('enqueue_whatsapp_reply', {
        p_message_id: 'wamid.first',
        p_recipient: '919876543210',
        p_received_at: new Date(1780000000 * 1000).toISOString(),
        p_text: expect.stringContaining('₹8,000'),
        p_preference: null,
    });
});

it('does not reply to a number outside the pilot', async () => {
    from.mockReturnValue(bookingQuery(null));
    const res = response();
    await webhook(webhookRequest(), res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(rpc).not.toHaveBeenCalled();
});

it.each([
    ['false', pilotEmail],
    ['true', ''],
])('pauses all messaging when the pilot flag is %s and email is %j', async (flag, email) => {
    process.env.WHATSAPP_PILOT_ENABLED = flag;
    process.env.WHATSAPP_PILOT_EMAILS = email;
    const webhookResponse = response();
    const workerResponse = response();

    await webhook(webhookRequest(), webhookResponse);
    await worker({ method: 'POST', headers: { authorization: 'Bearer queue-secret' } } as NextApiRequest, workerResponse);

    expect(webhookResponse.status).toHaveBeenCalledWith(200);
    expect(workerResponse.json).toHaveBeenCalledWith({ processed: 0 });
    expect(getAdminSupabase).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
});

it('keeps the legacy single-email setting when the allowlist is unset', () => {
    delete process.env.WHATSAPP_PILOT_EMAILS;
    expect(getWhatsAppPilotEmails()).toEqual([legacyPilotEmail]);
});

it.each([
    [pilotEmail, 'true', true],
    [secondPilotEmail, 'true', true],
    [pilotEmail, 'false', false],
    ['other@example.test', 'true', false],
    [legacyPilotEmail, 'true', false],
])('uses the authenticated email %s and flag %s to determine booking opt-in', async (email, flag, allowed) => {
    process.env.WHATSAPP_PILOT_ENABLED = flag;
    jest.mocked(getAuthenticatedUser).mockResolvedValue({ id: 'user-id', email, name: 'Test Traveller' });
    const insert = jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({ single: jest.fn().mockResolvedValue({ data: { id: 'booking-id' } }) }),
    });
    from.mockReturnValue({ ...bookingQuery(null), insert });
    const res = response();

    await submitBooking({ method: 'POST', body: {
        name: 'Test Traveller', email: pilotEmail, phone: '9876543210', date: '2027-06-14',
        guests: 3, trekTitle: 'Hampta Pass Trek', whatsappUpdates: true,
    } } as NextApiRequest, res);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(insert.mock.calls[0][0]).toMatchObject({ email });
    if (allowed) {
        expect(insert.mock.calls[0][0]).toHaveProperty('whatsapp_opt_in', true);
    } else {
        expect(insert.mock.calls[0][0]).not.toHaveProperty('whatsapp_opt_in');
    }
    expect(sendBookingNotification).toHaveBeenCalled();
});

it.each([
    ['123', 'invalid-secret', 401],
    ['456', 'meta-secret', 200],
])('ignores a webhook with an unexpected phone number or signature', async (number, secret, status) => {
    const res = response();
    await webhook(webhookRequest(number, secret), res);

    expect(res.status).toHaveBeenCalledWith(status);
    expect(rpc).not.toHaveBeenCalled();
});

it('requires the scheduler secret', async () => {
    const res = response();
    await worker({ method: 'POST', headers: {} } as NextApiRequest, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(rpc).not.toHaveBeenCalled();
});

it('records a signed Meta delivery failure for the current dispatch only', async () => {
    const filters = { eq: jest.fn(), gt: jest.fn(), in: jest.fn().mockResolvedValue({ error: null }) };
    filters.eq.mockReturnValue(filters);
    filters.gt.mockReturnValue(filters);
    update.mockReturnValue(filters);
    from.mockReturnValue({ update });
    const res = response();

    await webhook(webhookRequest('123', 'meta-secret', [
        { status: 'failed', errors: [{ code: 131026 }] },
        { status: 'failed', biz_opaque_callback_data: dispatchId, errors: [{ code: 131026 }] },
    ]), res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ state: 'failed', failure_reason: 'Meta reported a delivery failure (code 131026)' });
    expect(filters.eq).toHaveBeenCalledWith('dispatch_id', dispatchId);
    expect(filters.gt).toHaveBeenCalledWith('attempts', 0);
    expect(filters.in).toHaveBeenCalledWith('state', ['processing', 'queued', 'sent']);
});

it.each([true, false])('handles a Telegram failure alert when Telegram accepts it (%s)', async (accepted) => {
    const alert = {
        id: 2, attempts: 1, message_id: 1, kind: 'pending', booking_id: 'booking-id',
        message_attempts: 2, failure_reason: 'Meta reported a delivery failure (code 131026)',
    };
    rpc.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [alert] });
    jest.mocked(sendWhatsAppFailureAlert).mockResolvedValue(accepted);
    const filters = { eq: jest.fn(), is: jest.fn().mockResolvedValue({ error: null }) };
    filters.eq.mockReturnValue(filters);
    update.mockReturnValue(filters);
    from.mockReturnValue({ update });
    const res = response();

    await worker({ method: 'POST', headers: { authorization: 'Bearer queue-secret' } } as NextApiRequest, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(rpc).toHaveBeenCalledWith('claim_whatsapp_failure_alerts');
    expect(sendWhatsAppFailureAlert).toHaveBeenCalledWith(alert);
    expect(update).toHaveBeenCalledWith(accepted
        ? { sent_at: expect.any(String) }
        : { available_at: expect.any(String) });
});

it.each([
    ['WHATSAPP_ACCESS_TOKEN', ''],
    ['WHATSAPP_PHONE_NUMBER_ID', '+91 not a Meta phone ID'],
    ['WHATSAPP_GRAPH_VERSION', '25.0'],
])('reports the invalid sender setting %s to an authorized scheduler', async (setting, value) => {
    process.env[setting] = value;
    const res = response();
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        await worker({ method: 'POST', headers: { authorization: 'Bearer queue-secret' } } as NextApiRequest, res);

        expect(res.status).toHaveBeenCalledWith(503);
        expect(res.json).toHaveBeenCalledWith({ error: 'invalid_sender_setting', setting });
        expect(rpc).not.toHaveBeenCalled();
    } finally {
        log.mockRestore();
    }
});

it('reports a Supabase claim error code without including the provider error text', async () => {
    rpc.mockResolvedValue({ error: { code: 'PGRST202', message: 'private database error detail' } });
    const res = response();
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        await worker({ method: 'POST', headers: { authorization: 'Bearer queue-secret' } } as NextApiRequest, res);

        expect(res.status).toHaveBeenCalledWith(503);
        expect(res.json).toHaveBeenCalledWith({ error: 'queue_unavailable', stage: 'claim_messages', code: 'PGRST202' });
        expect(log).toHaveBeenCalledWith('Could not process WhatsApp queue', { stage: 'claim_messages', code: 'PGRST202' });
    } finally {
        log.mockRestore();
    }
});

it('skips queued notifications and replies outside the pilot', async () => {
    rpc.mockResolvedValueOnce({ data: [
        { kind: 'completed', recipient: '919876543210', payload: { bookingId: 'booking-id' }, attempts: 1, id: 1 },
        { kind: 'reply', recipient: '919876543210', payload: { text: 'hi' }, attempts: 1, id: 2 },
    ] });
    const booking = bookingQuery(null);
    const filters = { eq: jest.fn() };
    filters.eq.mockReturnValue(filters);
    update.mockReturnValue(filters);
    from.mockImplementation(table => table === 'whatsapp_messages' ? { update } : booking);
    const res = response();

    await worker({ method: 'POST', headers: { authorization: 'Bearer queue-secret' } } as NextApiRequest, res);

    expect(res.json).toHaveBeenCalledWith({ processed: 2 });
    expect(booking.in).toHaveBeenCalledWith('email', [pilotEmail, secondPilotEmail]);
    expect(booking.eq).toHaveBeenCalledWith('id', 'booking-id');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(update.mock.calls).toEqual([[{ state: 'skipped' }], [{ state: 'skipped' }]]);
});

it.each([
    ['pending', 'booking_request_received_v2', ['Hampta Pass Trek', '14 Jun 2027', '3'], 'Aarav Sharma'],
    ['guide_assigned', 'booking_guide_assigned', ['Aarav Sharma', 'Hampta Pass Trek'], 'Aarav Sharma'],
    ['completed', 'booking_completed', [], 'Aarav Sharma'],
    ['guide_assigned', 'booking_guide_assigned', null, 'New Guide'],
])('handles %s delivery for %s with expected fields %j', async (kind, name, fields, assignedGuide) => {
    rpc.mockResolvedValueOnce({ data: [{
        id: 1,
        recipient: '919876543210',
        kind,
        attempts: 1,
        expires_at: null,
        dispatch_id: dispatchId,
        payload: { trek: 'Hampta Pass Trek', bookingId: 'booking-id', guideName: 'Aarav Sharma' },
    }] });
    const filters = { eq: jest.fn() };
    filters.eq.mockReturnValue(filters);
    update.mockReturnValue(filters);
    from.mockImplementation((table) => {
        if (table === 'whatsapp_messages') return { update };
        const data = table === 'booking_requests'
            ? { approx_date: '2027-06-14', guests: 3, assigned_guide_name: assignedGuide, status: 'pending' }
            : null;
        return bookingQuery(data);
    });
    fetchMock.mockResolvedValue({ ok: true });

    const res = response();
    await worker({ method: 'POST', headers: { authorization: 'Bearer queue-secret' } } as NextApiRequest, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(from).toHaveBeenCalledWith('booking_requests');
    if (!fields) {
        expect(fetchMock).not.toHaveBeenCalled();
        expect(update).toHaveBeenCalledWith({ state: 'skipped' });
        return;
    }
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v25.0/123/messages');
    const payload = JSON.parse(init.body);
    expect(payload).toMatchObject({
        to: '919876543210',
        biz_opaque_callback_data: dispatchId,
        type: 'template',
    });
    expect(payload.template).toEqual({
        name,
        language: { code: 'en' },
        ...(fields.length > 0 && {
            components: [{ type: 'body', parameters: fields.map((text) => ({ type: 'text', text })) }],
        }),
    });
    expect(update).toHaveBeenCalledWith({ state: 'sent' });
});
