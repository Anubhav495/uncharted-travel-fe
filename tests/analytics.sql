-- Run after the analytics migration on an isolated test database.
begin;
set local role service_role;
insert into public.analytics_events (id, at, visitor, name, page, device_type, signed_in, value)
select 'test-' || seq, '2026-01-01 12:00+00'::timestamptz + seq * interval '1 second',
    'test-visitor', event, '/destinations/hampta-pass', 'mobile',
    case when event = 'request_clicked' then false end,
    case when event = 'active_time' then 12 end
from unnest(array['view','form_opened','request_clicked','google_clicked','auth_returned','view',
   'form_opened','form_started','enquiry_submitted','enquiry_submitted','confirmation_received','active_time'])
   with ordinality as events(event, seq);

insert into public.analytics_events (id, at, visitor, name, page, device_type)
values ('test-later', '2026-01-01 13:00+00', 'test-visitor', 'view', '/destinations/hampta-pass', 'mobile');

do $$
declare
    r jsonb := public.analytics_report('2026-01-01 00:00+00', '2026-01-02 00:00+00', 'mobile');
begin
    if not (r @> '{"sessions":2,"median":12,"timed":1,"login":[1,1,1,1],
        "funnels":[{"viewed":2,"seen":1,"clicked":1,"opened":1,"started":1,"sent":1,"confirmed":1}]}'::jsonb)
    then raise exception 'Unexpected reporting output %', r;
    end if;
end $$;
rollback;
