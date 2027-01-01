BEGIN;

ALTER TABLE public.whatsapp_messages
    ADD COLUMN dispatch_id UUID,
    ADD COLUMN failure_reason TEXT;

CREATE UNIQUE INDEX whatsapp_messages_dispatch_id ON public.whatsapp_messages (dispatch_id)
    WHERE dispatch_id IS NOT NULL;

CREATE TABLE public.whatsapp_failure_alerts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    message_id BIGINT NOT NULL REFERENCES public.whatsapp_messages(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    booking_id TEXT,
    failure_reason TEXT,
    message_attempts INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at TIMESTAMPTZ
);

CREATE INDEX whatsapp_failure_alerts_pending ON public.whatsapp_failure_alerts (available_at, id)
    WHERE sent_at IS NULL;

ALTER TABLE public.whatsapp_failure_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_failure_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.whatsapp_failure_alerts TO service_role;

CREATE FUNCTION public.queue_whatsapp_failure_alert() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    INSERT INTO public.whatsapp_failure_alerts (message_id, kind, booking_id, failure_reason, message_attempts)
    VALUES (NEW.id, NEW.kind, NEW.payload->>'bookingId', NEW.failure_reason, NEW.attempts);
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_whatsapp_failure_alert() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER queue_whatsapp_failure_alert
    AFTER UPDATE OF state ON public.whatsapp_messages
    FOR EACH ROW WHEN (NEW.state = 'failed' AND OLD.state IS DISTINCT FROM NEW.state)
    EXECUTE FUNCTION public.queue_whatsapp_failure_alert();

CREATE OR REPLACE FUNCTION public.claim_whatsapp_messages() RETURNS SETOF public.whatsapp_messages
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
    SET state = 'processing', attempts = job.attempts + 1,
        available_at = now() + INTERVAL '2 minutes', dispatch_id = gen_random_uuid(),
        failure_reason = NULL
    FROM candidates
    WHERE job.id = candidates.id
    RETURNING job.*;
$$;

CREATE FUNCTION public.claim_whatsapp_failure_alerts() RETURNS SETOF public.whatsapp_failure_alerts
LANGUAGE sql SET search_path = '' AS $$
    WITH candidates AS (
        SELECT alert.id
        FROM public.whatsapp_failure_alerts AS alert
        WHERE alert.sent_at IS NULL AND alert.available_at <= now()
        ORDER BY alert.available_at, alert.id
        LIMIT 20
        FOR UPDATE OF alert SKIP LOCKED
    )
    UPDATE public.whatsapp_failure_alerts AS alert
    SET attempts = alert.attempts + 1, available_at = now() + INTERVAL '2 minutes'
    FROM candidates
    WHERE alert.id = candidates.id
    RETURNING alert.*;
$$;

REVOKE ALL ON FUNCTION public.claim_whatsapp_failure_alerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_failure_alerts() TO service_role;

COMMIT;
