BEGIN;

ALTER TABLE public.booking_requests
    ADD COLUMN whatsapp_opt_in BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE public.whatsapp_preferences (
    recipient TEXT PRIMARY KEY CHECK (recipient ~ '^[1-9][0-9]{6,14}$'),
    blocked BOOLEAN NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE public.whatsapp_messages (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    recipient TEXT NOT NULL CHECK (recipient ~ '^[1-9][0-9]{6,14}$'),
    kind TEXT NOT NULL CHECK (kind IN ('pending', 'confirmed', 'completed', 'cancelled', 'reply')),
    payload JSONB NOT NULL,
    inbound_id TEXT UNIQUE,
    expires_at TIMESTAMPTZ,
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    attempts INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'queued'
        CHECK (state IN ('queued', 'processing', 'sent', 'failed', 'skipped'))
);

CREATE INDEX whatsapp_messages_dispatch
    ON public.whatsapp_messages (available_at, id) WHERE state IN ('queued', 'processing');
CREATE INDEX whatsapp_messages_recipient
    ON public.whatsapp_messages (recipient, id) WHERE state IN ('queued', 'processing');

ALTER TABLE public.whatsapp_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_preferences, public.whatsapp_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whatsapp_preferences TO service_role;
GRANT SELECT, UPDATE ON public.whatsapp_messages TO service_role;

CREATE FUNCTION public.queue_booking_whatsapp() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    target_phone TEXT := '91' || NEW.phone;
BEGIN
    IF NOT NEW.whatsapp_opt_in OR NEW.phone !~ '^[6-9][0-9]{9}$' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
        RETURN NEW;
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.whatsapp_preferences
        WHERE recipient = target_phone AND blocked
    ) THEN
        RETURN NEW;
    END IF;

    INSERT INTO public.whatsapp_messages (recipient, kind, payload)
    VALUES (target_phone, NEW.status, jsonb_build_object('trek', NEW.trek_title, 'bookingId', NEW.id));
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_booking_whatsapp() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER queue_booking_whatsapp
    AFTER INSERT OR UPDATE OF status ON public.booking_requests
    FOR EACH ROW EXECUTE FUNCTION public.queue_booking_whatsapp();

CREATE FUNCTION public.enqueue_whatsapp_reply(
    p_message_id TEXT, p_recipient TEXT, p_received_at TIMESTAMPTZ, p_text TEXT, p_preference TEXT
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    INSERT INTO public.whatsapp_messages (recipient, kind, payload, inbound_id, expires_at)
    VALUES (p_recipient, 'reply', jsonb_build_object('text', p_text), p_message_id, p_received_at + INTERVAL '23 hours 55 minutes')
    ON CONFLICT (inbound_id) DO NOTHING;
    IF NOT FOUND OR p_preference IS NULL THEN
        RETURN;
    END IF;

    INSERT INTO public.whatsapp_preferences AS existing (recipient, blocked, changed_at)
    VALUES (p_recipient, p_preference = 'stop', p_received_at)
    ON CONFLICT (recipient) DO UPDATE
        SET blocked = EXCLUDED.blocked, changed_at = EXCLUDED.changed_at
        WHERE EXCLUDED.changed_at > existing.changed_at
           OR (EXCLUDED.changed_at = existing.changed_at AND EXCLUDED.blocked);
    IF FOUND AND p_preference = 'stop' THEN
        UPDATE public.whatsapp_messages SET state = 'skipped'
        WHERE recipient = p_recipient AND kind <> 'reply' AND state = 'queued';
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_whatsapp_reply(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_whatsapp_reply(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT) TO service_role;

CREATE FUNCTION public.claim_whatsapp_messages() RETURNS SETOF public.whatsapp_messages
LANGUAGE sql SET search_path = '' AS $$
    WITH candidates AS (
        SELECT job.id
        FROM public.whatsapp_messages AS job
        WHERE job.state IN ('queued', 'processing') AND job.available_at <= now()
            AND NOT EXISTS (
                SELECT 1 FROM public.whatsapp_messages AS earlier
                WHERE earlier.recipient = job.recipient AND earlier.id < job.id
                    AND earlier.state IN ('queued', 'processing')
                    AND (earlier.kind = 'reply') = (job.kind = 'reply')
            )
        ORDER BY job.available_at, job.id
        LIMIT 20
        FOR UPDATE OF job SKIP LOCKED
    )
    UPDATE public.whatsapp_messages AS job
    SET state = 'processing', attempts = job.attempts + 1, available_at = now() + INTERVAL '2 minutes'
    FROM candidates
    WHERE job.id = candidates.id
    RETURNING job.*;
$$;

REVOKE ALL ON FUNCTION public.claim_whatsapp_messages() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_messages() TO service_role;

COMMIT;
