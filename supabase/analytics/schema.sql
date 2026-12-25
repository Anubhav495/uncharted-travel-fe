-- Standalone analytics project only. No application schema is required.
begin;
do $$
begin
    if to_regclass('public.booking_requests') is not null then
        raise exception 'Run this script on the separate analytics project, not the booking database';
    end if;
end $$;
create table if not exists public.analytics_events (
    id text primary key,
    at timestamptz not null,
    visitor text,
    name text not null,
    page text not null,
    detail text,
    value double precision,
    signed_in boolean,
    device_type text not null
);
alter table public.analytics_events enable row level security;
revoke all on public.analytics_events from public, anon, authenticated;
grant select, insert, delete on public.analytics_events to service_role;
create index if not exists analytics_events_at on public.analytics_events(at);

create or replace function public.analytics_report(start_at timestamptz, end_at timestamptz, device_filter text default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
with sample as (
    select * from public.analytics_events
    where at >= start_at and at < end_at and (device_filter is null or device_type = device_filter)
), linked as (
    -- Vercel may timestamp several events in a batch at the same millisecond.
    select *, case name when 'view' then 0 when 'request_seen' then 1 when 'guide_seen' then 1
        when 'request_clicked' then 2 when 'google_clicked' then 3 when 'auth_returned' then 4
        when 'form_opened' then 5 when 'form_started' then 6 when 'enquiry_submitted' then 7
        when 'confirmation_received' then 8 else 9 end as ordinal
    from sample where visitor is not null
), ordered as (
    select *, lag(at) over (partition by visitor order by at, ordinal, id) as prev
    from linked
), visits as (
    select *, sum(case when prev is null or at - prev >= interval '30 min' then 1 else 0 end)
        over (partition by visitor order by at, ordinal, id) as visit
    from ordered
), sessions as (
    select visitor, visit, sum(value) filter (where name = 'active_time') as seconds,
        (array_agg(page order by at desc, ordinal desc, id desc) filter (where name = 'view'))[1] as exit_page,
        count(*) filter (where name = 'view') as views
    from visits group by visitor, visit
), journeys as (
    -- A session can compare several treks. Each trek contributes once per session.
    select visitor, visit, page,
        array_agg(name order by at, ordinal, id) as steps,
        array_agg(signed_in order by at, ordinal, id) as authenticated,
        sum(value) filter (where name = 'active_time') as seconds
    from visits where page ~ '^/destinations/[^/]+$'
    group by visitor, visit, page having bool_or(name = 'view')
), exposures as (
    select *, least(array_position(steps, 'request_seen', array_position(steps, 'view')),
                    array_position(steps, 'guide_seen', array_position(steps, 'view')),
                    array_position(steps, 'request_clicked', array_position(steps, 'view'))) as seen
    from journeys
), clicks as (
    select *, case when seen is not null then array_position(steps, 'request_clicked', seen) end as clicked from exposures
), forms as (
    select *, case when clicked is not null then array_position(steps, 'form_opened', clicked) end as opened from clicks
), interactions as (
    -- A valid submit also establishes interaction for prefilled or autofilled forms.
    select *, case when opened is not null then least(array_position(steps, 'form_started', opened),
        array_position(steps, 'enquiry_submitted', opened)) end as started from forms
), submits as (
    select *, case when started is not null then array_position(steps, 'enquiry_submitted', started) end as sent from interactions
), logins as (
    select *, array_position(steps, 'google_clicked', clicked) as google from submits
    where clicked is not null and authenticated[clicked] is false
), returns_to_trek as (
    select *, case when google is not null then array_position(steps, 'auth_returned', google) end as returned from logins
), funnels as (
    select page, count(*) as viewed, count(seen) as seen, count(clicked) as clicked,
        count(opened) as opened, count(started) as started, count(sent) as sent,
        count(*) filter (where sent is not null and array_position(steps, 'confirmation_received', sent) is not null) as confirmed,
        percentile_cont(0.5) within group (order by seconds) as median
    from submits group by page
), exits as (
    select exit_page, count(*) as total from sessions where views > 0 group by exit_page
), counts as (
    select concat_ws(' · ', name, detail) as label, count(*) as total from visits
    where name not in ('view','active_time') group by 1
), vitals as (
    select name, percentile_cont(0.75) within group (order by value) as p75
    from sample where visitor is null group by name
)
select jsonb_build_object(
    'login', (select jsonb_build_array(count(*), count(google), count(returned),
        count(*) filter (where returned is not null and array_position(steps, 'form_opened', returned) is not null))
        from returns_to_trek),
    'first_event', (select min(at) from visits where name <> 'view'),
    'latest', (select max(at) from sample),
    'sessions', count(*), 'timed', count(seconds),
    'median', percentile_cont(0.5) within group (order by seconds),
    'mean', avg(seconds),
    'funnels', coalesce((select jsonb_agg(f order by viewed desc) from funnels f), '[]'::jsonb),
    'exits', coalesce((select jsonb_object_agg(exit_page, total) from exits), '{}'::jsonb),
    'counts', coalesce((select jsonb_object_agg(label, total) from counts), '{}'::jsonb),
    'vitals', coalesce((select jsonb_object_agg(name, p75) from vitals), '{}'::jsonb)
) from sessions where views > 0;
$$;
revoke all on function public.analytics_report(timestamptz,timestamptz,text) from public, anon, authenticated;
grant execute on function public.analytics_report(timestamptz,timestamptz,text) to service_role;
commit;
