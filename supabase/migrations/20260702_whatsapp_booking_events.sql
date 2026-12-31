BEGIN;

ALTER TABLE public.booking_requests
    ADD COLUMN assigned_guide_name TEXT
    CHECK (
        assigned_guide_name IS NULL
        OR (assigned_guide_name = btrim(assigned_guide_name)
            AND char_length(assigned_guide_name) BETWEEN 1 AND 100
            AND assigned_guide_name !~ '[[:cntrl:]]')
    );

-- Keep previous queue records while adding the guide assignment event.
ALTER TABLE public.whatsapp_messages DROP CONSTRAINT whatsapp_messages_kind_check;
ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_kind_check
    CHECK (kind IN ('pending', 'guide_assigned', 'confirmed', 'completed', 'cancelled', 'reply'));

UPDATE public.whatsapp_messages
SET state = 'skipped'
WHERE kind IN ('confirmed', 'cancelled') AND state IN ('queued', 'processing');

CREATE OR REPLACE FUNCTION public.queue_booking_whatsapp() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    target_phone TEXT := '91' || NEW.phone;
    booking_payload JSONB := jsonb_build_object('trek', NEW.trek_title, 'bookingId', NEW.id);
BEGIN
    IF NOT NEW.whatsapp_opt_in OR NEW.phone !~ '^[6-9][0-9]{9}$' THEN
        RETURN NEW;
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.whatsapp_preferences
        WHERE recipient = target_phone AND blocked
    ) THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status = 'pending' THEN
            INSERT INTO public.whatsapp_messages (recipient, kind, payload)
            VALUES (target_phone, 'pending', booking_payload);
        END IF;
    ELSE
        IF OLD.assigned_guide_name IS DISTINCT FROM NEW.assigned_guide_name
            OR (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('completed', 'cancelled')) THEN
            UPDATE public.whatsapp_messages
            SET state = 'skipped'
            WHERE recipient = target_phone AND kind = 'guide_assigned' AND state = 'queued'
                AND payload->>'bookingId' = NEW.id::text;
        END IF;

        IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status THEN
            INSERT INTO public.whatsapp_messages (recipient, kind, payload)
            VALUES (target_phone, 'completed', booking_payload);
        END IF;

        IF NEW.status IN ('pending', 'confirmed')
            AND NEW.assigned_guide_name IS NOT NULL
            AND OLD.assigned_guide_name IS DISTINCT FROM NEW.assigned_guide_name THEN
            INSERT INTO public.whatsapp_messages (recipient, kind, payload)
            VALUES (
                target_phone,
                'guide_assigned',
                booking_payload || jsonb_build_object('guideName', NEW.assigned_guide_name)
            );
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER queue_booking_whatsapp ON public.booking_requests;
CREATE TRIGGER queue_booking_whatsapp
    AFTER INSERT OR UPDATE OF status, assigned_guide_name ON public.booking_requests
    FOR EACH ROW EXECUTE FUNCTION public.queue_booking_whatsapp();

COMMIT;
