-- Invite redemption is the product entitlement: an account that registered
-- with an invite keeps lifetime access. Existing session, HWID, active-account,
-- and ban checks continue to gate each request.

-- Deny loader sessions to accounts with no stored invite entitlement. Invite
-- validity is checked only when registering; disabling or expiring a code does
-- not revoke lifetime access already attached to an account.
create or replace function public.login_user(
    p_username text,
    p_password text,
    p_hwid_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_user public.users%rowtype;
    v_hwid_id bigint;
    v_bound_hwid text;
    v_session_token text;
begin
    if p_username is null
       or p_username !~ '^[A-Za-z0-9_]{3,32}$'
       or p_password is null
       or pg_catalog.octet_length(p_password) < 8
       or pg_catalog.octet_length(p_password) > 72
       or p_hwid_hash is null
       or p_hwid_hash !~ '^[0-9a-f]{64}$' then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Invalid username, password, or device.');
    end if;

    select u.*
      into v_user
      from public.users as u
     where u.username = pg_catalog.lower(pg_catalog.btrim(p_username))
       and u.is_active
       and not coalesce(u.is_banned, false)
       and pg_catalog.length(pg_catalog.btrim(coalesce(u.invite_code, ''))) > 0
       and u.password_hash = extensions.crypt(p_password, u.password_hash)
     for update;

    if not found then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Invalid username or password.');
    end if;

    if exists (
        select 1
          from public.user_hwids as h
         where h.user_id = v_user.id
           and h.hwid_hash <> p_hwid_hash
    ) then
        return pg_catalog.jsonb_build_object('ok', false, 'code', 'wrong_hwid', 'message', 'Wrong HWID.');
    end if;

    select h.id, h.hwid_hash
      into v_hwid_id, v_bound_hwid
      from public.user_hwids as h
     where h.user_id = v_user.id
     order by h.id
     limit 1
     for update;

    if found then
        if v_bound_hwid <> p_hwid_hash then
            return pg_catalog.jsonb_build_object('ok', false, 'code', 'wrong_hwid', 'message', 'Wrong HWID.');
        end if;
        update public.user_hwids
           set is_active = true, last_seen_at = pg_catalog.now()
         where id = v_hwid_id;
    else
        insert into public.user_hwids (user_id, hwid_hash, device_name)
        values (v_user.id, p_hwid_hash, 'Windows PC')
        returning id into v_hwid_id;
    end if;

    v_session_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
    insert into public.auth_sessions (user_id, hwid_id, token_hash, expires_at)
    values (
        v_user.id,
        v_hwid_id,
        pg_catalog.encode(extensions.digest(v_session_token, 'sha256'), 'hex'),
        pg_catalog.now() + interval '12 hours'
    );

    update public.users set last_login_at = pg_catalog.now() where id = v_user.id;
    return pg_catalog.jsonb_build_object(
        'ok', true,
        'message', 'Signed in.',
        'user_id', v_user.id,
        'username', v_user.username,
        'session_token', v_session_token
    );
end;
$function$;

create or replace function public.tobixware_loader_license_status(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_user_id bigint;
begin
    if p_session_token is null or p_session_token !~ '^[0-9a-f]{64}$' then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Session is invalid or expired.');
    end if;

    select u.id
      into v_user_id
      from public.auth_sessions as s
      join public.users as u on u.id = s.user_id
      join public.user_hwids as h on h.id = s.hwid_id and h.user_id = u.id
     where s.token_hash = pg_catalog.encode(extensions.digest(p_session_token, 'sha256'), 'hex')
       and not s.revoked
       and s.expires_at > pg_catalog.now()
       and u.is_active
       and not coalesce(u.is_banned, false)
       and h.is_active
       and pg_catalog.length(pg_catalog.btrim(coalesce(u.invite_code, ''))) > 0;

    if not found then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Session is invalid, expired, or has no invite entitlement.');
    end if;

    return pg_catalog.jsonb_build_object(
        'ok', true,
        'licensed', true,
        'lifetime_access', true,
        'redemption_count', 0,
        'last_redeemed_at', null,
        'message', 'Invite code grants lifetime access.'
    );
end;
$function$;

-- Kept as a compatibility shim for older loader builds that still call the
-- former redemption RPC. The key input is ignored; the account's stored invite
-- entitlement and live session are the sole access checks.
create or replace function public.tobixware_redeem_license_key(
    p_session_token text,
    p_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_user_id bigint;
begin
    if p_session_token is null or p_session_token !~ '^[0-9a-f]{64}$' then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Session is invalid or expired.');
    end if;

    select u.id
      into v_user_id
      from public.auth_sessions as s
      join public.users as u on u.id = s.user_id
      join public.user_hwids as h on h.id = s.hwid_id and h.user_id = u.id
     where s.token_hash = pg_catalog.encode(extensions.digest(p_session_token, 'sha256'), 'hex')
       and not s.revoked
       and s.expires_at > pg_catalog.now()
       and u.is_active
       and not coalesce(u.is_banned, false)
       and h.is_active
       and pg_catalog.length(pg_catalog.btrim(coalesce(u.invite_code, ''))) > 0;

    if not found then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Session is invalid, expired, or has no invite entitlement.');
    end if;

    return pg_catalog.jsonb_build_object(
        'ok', true,
        'licensed', true,
        'lifetime_access', true,
        'message', 'Invite code grants lifetime access.'
    );
end;
$function$;

create or replace function public.tobixware_admin_list_users(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_actor_id bigint;
    v_users jsonb;
begin
    v_actor_id := public.tobixware_require_admin(p_session_token);
    select coalesce(
               pg_catalog.jsonb_agg(
                   pg_catalog.jsonb_build_object(
                       'id', u.id,
                       'username', u.username,
                       'invite_code', u.invite_code,
                       'lifetime_access', pg_catalog.length(pg_catalog.btrim(coalesce(u.invite_code, ''))) > 0,
                       'created_at', u.created_at,
                       'last_login_at', u.last_login_at,
                       'is_active', u.is_active,
                       'is_banned', u.is_banned,
                       'is_admin', u.is_admin,
                       'ban_reason', u.ban_reason,
                       'max_devices', u.max_devices,
                       'hwid_count', (select count(*) from public.user_hwids h where h.user_id = u.id)
                   ) order by u.id desc
               ),
               '[]'::jsonb
           )
      into v_users
      from (select * from public.users order by id desc limit 500) as u;
    return v_users;
end;
$function$;

create or replace function public.tobixware_admin_summary(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_actor_id bigint;
begin
    v_actor_id := public.tobixware_require_admin(p_session_token);
    return pg_catalog.jsonb_build_object(
        'total_users', (select count(*) from public.users),
        'active_users', (select count(*) from public.users where is_active and not coalesce(is_banned, false)),
        'banned_users', (select count(*) from public.users where coalesce(is_banned, false)),
        'lifetime_users', (
            select count(*) from public.users
             where is_active
               and not coalesce(is_banned, false)
               and pg_catalog.length(pg_catalog.btrim(coalesce(invite_code, ''))) > 0
        ),
        'invite_codes', (select count(*) from public.invite_codes),
        'active_invite_codes', (
            select count(*) from public.invite_codes
             where not disabled
               and usages < max_usages
               and (expires_at is null or expires_at > pg_catalog.now())
        ),
        'devices', (select count(*) from public.user_hwids),
        'admin_id', v_actor_id
    );
end;
$function$;

-- The portal and Edge Function no longer expose key creation, listing, key
-- state changes, or manual license toggles. Keep historical rows intact, but
-- remove all API roles' ability to call the retired management RPCs.
revoke all on function public.tobixware_admin_list_keys(text) from public, anon, authenticated, service_role;
revoke all on function public.tobixware_admin_create_key(text, text, integer, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.tobixware_admin_set_key_disabled(text, bigint, boolean) from public, anon, authenticated, service_role;
revoke all on function public.tobixware_admin_set_user_license(text, bigint, boolean) from public, anon, authenticated, service_role;
