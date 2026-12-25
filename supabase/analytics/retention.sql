-- Optional. Run on the dedicated analytics database after schema.sql.
-- This schedules daily deletion of analytics data older than 31 days.
begin;
do $$
begin
    if to_regclass('public.booking_requests') is not null or to_regclass('public.analytics_events') is null then
        raise exception 'Expected the isolated analytics project';
    end if;
end $$;
create extension if not exists pg_cron;
select cron.schedule(
    'uncharted-analytics-retention',
    '10 2 * * *',
    $$delete from public.analytics_events where at < now() - interval '31 days'$$
);
commit;
