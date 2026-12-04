-- Route new loader login through the Edge Function so a proxy-observed source
-- address can be used for server-side throttling. Direct anon login RPC access
-- is removed; the Edge Function calls the service-role-only wrapper below.

create table if not exists public.tobixware_loader_login_attempts (
    attempt_key text primary key check (attempt_key ~ '^[0-9a-f]{64}$'),
    failed_attempts integer not null default 0 check (failed_attempts >= 0),
    window_started_at timestamptz not null default pg_catalog.now(),
    locked_until timestamptz,
    updated_at timestamptz not null default pg_catalog.now()
);

alter table public.tobixware_loader_login_attempts enable row level security;
revoke all on table public.tobixware_loader_login_attempts from public, anon, authenticated;

create or replace function public.tobixware_loader_login(
    p_username text,
    p_password text,
    p_hwid_hash text,
    p_attempt_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_attempts integer;
    v_window_started_at timestamptz;
    v_locked_until timestamptz;
    v_result jsonb;
begin
    if p_attempt_key is null or p_attempt_key !~ '^[0-9a-f]{64}$' then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Invalid login request.');
    end if;

    insert into public.tobixware_loader_login_attempts (attempt_key)
    values (p_attempt_key)
    on conflict (attempt_key) do nothing;

    select failed_attempts, window_started_at, locked_until
      into v_attempts, v_window_started_at, v_locked_until
      from public.tobixware_loader_login_attempts
     where attempt_key = p_attempt_key
     for update;

    if v_window_started_at <= pg_catalog.now() - interval '15 minutes' then
        v_attempts := 0;
        v_locked_until := null;
        update public.tobixware_loader_login_attempts
           set failed_attempts = 0,
               window_started_at = pg_catalog.now(),
               locked_until = null,
               updated_at = pg_catalog.now()
         where attempt_key = p_attempt_key;
    end if;

    if v_locked_until is not null and v_locked_until > pg_catalog.now() then
        return pg_catalog.jsonb_build_object('ok', false, 'code', 'rate_limited', 'message', 'Too many sign-in attempts. Wait 15 minutes.');
    end if;

    v_result := public.login_user(p_username, p_password, p_hwid_hash);
    if v_result ->> 'ok' = 'true' then
        update public.tobixware_loader_login_attempts
           set failed_attempts = 0,
               window_started_at = pg_catalog.now(),
               locked_until = null,
               updated_at = pg_catalog.now()
         where attempt_key = p_attempt_key;
        return v_result;
    end if;

    -- A valid password on a different device should show the specific HWID
    -- error without consuming the IP's password-guessing allowance.
    if v_result ->> 'code' = 'wrong_hwid' then
        return v_result;
    end if;

    v_attempts := v_attempts + 1;
    update public.tobixware_loader_login_attempts
       set failed_attempts = v_attempts,
           locked_until = case when v_attempts >= 8 then pg_catalog.now() + interval '15 minutes' else null end,
           updated_at = pg_catalog.now()
     where attempt_key = p_attempt_key;

    if v_attempts >= 8 then
        return pg_catalog.jsonb_build_object('ok', false, 'code', 'rate_limited', 'message', 'Too many sign-in attempts. Wait 15 minutes.');
    end if;
    return v_result;
end;
$function$;

revoke all on function public.login_user(text, text, text) from public, anon, authenticated;
revoke all on function public.tobixware_loader_login(text, text, text, text) from public, anon, authenticated;
grant execute on function public.login_user(text, text, text) to service_role;
grant execute on function public.tobixware_loader_login(text, text, text, text) to service_role;
