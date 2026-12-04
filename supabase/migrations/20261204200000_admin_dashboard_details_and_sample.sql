-- Permit admin-created accounts to use existing invite codes, enter a new
-- custom value, or have a fresh code generated automatically.
create or replace function public.tobixware_admin_create_user(
    p_session_token text,
    p_username text,
    p_invite_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_actor_id bigint;
    v_invite public.invite_codes%rowtype;
    v_code text;
    v_password text;
    v_user_id bigint;
    v_custom_code boolean;
begin
    v_actor_id := public.tobixware_require_admin(p_session_token);
    if p_username is null or p_username !~ '^[A-Za-z0-9_]{3,32}$' then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Username must be 3 to 32 letters, numbers, or underscores.');
    end if;
    if exists (
        select 1 from public.users
         where username = pg_catalog.lower(pg_catalog.btrim(p_username))
    ) then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'That username is already in use.');
    end if;

    v_code := nullif(pg_catalog.btrim(coalesce(p_invite_code, '')), '');
    v_custom_code := v_code is not null;
    if v_custom_code then
        if pg_catalog.length(v_code) < 4
           or pg_catalog.length(v_code) > 64
           or v_code !~ '^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$' then
            return pg_catalog.jsonb_build_object('ok', false, 'message', 'Invite codes must be 4–64 letters, numbers, underscores, or hyphens.');
        end if;

        select * into v_invite
          from public.invite_codes
         where code = v_code
         for update;
        if found then
            if v_invite.disabled
               or v_invite.usages >= v_invite.max_usages
               or (v_invite.expires_at is not null and v_invite.expires_at <= pg_catalog.now()) then
                return pg_catalog.jsonb_build_object('ok', false, 'message', 'That invite code is disabled, expired, or out of uses. Enter another value.');
            end if;
        else
            insert into public.invite_codes (created_by, code, usages, max_usages, disabled)
            values (v_actor_id, v_code, 0, 1, false)
            on conflict (code) do nothing
            returning * into v_invite;

            if not found then
                select * into v_invite
                  from public.invite_codes
                 where code = v_code
                 for update;
                if not found or v_invite.disabled
                   or v_invite.usages >= v_invite.max_usages
                   or (v_invite.expires_at is not null and v_invite.expires_at <= pg_catalog.now()) then
                    return pg_catalog.jsonb_build_object('ok', false, 'message', 'That invite code is unavailable. Enter another value.');
                end if;
            end if;
        end if;
    else
        loop
            v_code := 'TBI-' || pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(16), 'hex'));
            insert into public.invite_codes (created_by, code, usages, max_usages, disabled)
            values (v_actor_id, v_code, 0, 1, false)
            on conflict (code) do nothing
            returning * into v_invite;
            exit when found;
        end loop;
    end if;

    v_password := pg_catalog.translate(
        pg_catalog.encode(extensions.gen_random_bytes(12), 'base64'),
        '+/',
        'Aa'
    );

    insert into public.users (username, password_hash, invite_code, is_active, max_devices)
    values (
        pg_catalog.lower(pg_catalog.btrim(p_username)),
        extensions.crypt(v_password, extensions.gen_salt('bf', 12)),
        v_code,
        true,
        1
    )
    returning id into v_user_id;

    update public.invite_codes set usages = usages + 1 where id = v_invite.id;
    insert into public.tobixware_admin_audit (actor_id, action, target_user_id, details)
    values (
        v_actor_id,
        'user.create',
        v_user_id,
        pg_catalog.jsonb_build_object('invite_code_id', v_invite.id, 'custom_invite_code', v_custom_code)
    );

    return pg_catalog.jsonb_build_object(
        'ok', true,
        'user_id', v_user_id,
        'username', pg_catalog.lower(pg_catalog.btrim(p_username)),
        'invite_code', v_code,
        'initial_password', v_password
    );
end;
$function$;

-- Admins can reset another admin or their own password. Self-reset revokes the
-- current portal session; the UI presents the new password before redirecting.
create or replace function public.tobixware_admin_reset_password(
    p_session_token text,
    p_user_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_actor_id bigint;
    v_username text;
    v_password text;
begin
    v_actor_id := public.tobixware_require_admin(p_session_token);
    select username into v_username from public.users where id = p_user_id for update;
    if not found then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'User not found.');
    end if;

    v_password := pg_catalog.translate(
        pg_catalog.encode(extensions.gen_random_bytes(12), 'base64'),
        '+/',
        'Aa'
    );
    update public.users
       set password_hash = extensions.crypt(v_password, extensions.gen_salt('bf', 12))
     where id = p_user_id;
    update public.auth_sessions set revoked = true where user_id = p_user_id and not revoked;
    update public.tobixware_admin_sessions set revoked = true where user_id = p_user_id and not revoked;

    insert into public.tobixware_admin_audit (actor_id, action, target_user_id)
    values (v_actor_id, 'user.password_reset', p_user_id);
    return pg_catalog.jsonb_build_object('ok', true, 'username', v_username, 'initial_password', v_password);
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
        'active_users', (select count(*) from public.users where is_active and not is_banned),
        'banned_users', (select count(*) from public.users where is_banned),
        'licensed_users', (select count(distinct user_id) from public.tobixware_user_licenses where revoked_at is null),
        'invite_codes', (select count(*) from public.invite_codes),
        'active_invite_codes', (
            select count(*) from public.invite_codes
             where not disabled
               and usages < max_usages
               and (expires_at is null or expires_at > pg_catalog.now())
        ),
        'active_keys', (select count(*) from public.tobixware_license_keys where not disabled and (expires_at is null or expires_at > pg_catalog.now())),
        'devices', (select count(*) from public.user_hwids),
        'admin_id', v_actor_id
    );
end;
$function$;

-- A permanently banned sample record lets admins preview the account and ban
-- settings without creating a usable privileged account.
do $sample$
declare
    v_admin_id bigint;
    v_user_id bigint;
    v_code text;
    v_sample_password text;
begin
    select id into v_admin_id
      from public.users
     where username = 'admin' and is_admin and is_active and not is_banned
     order by id
     limit 1;
    if v_admin_id is null then
        raise exception 'An active admin account is required to seed the banned sample.';
    end if;

    select id into v_user_id from public.users where username = 'adminbanned';
    if v_user_id is null then
        v_code := 'DEMO-BANNED-' || pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'));
        v_sample_password := pg_catalog.encode(extensions.gen_random_bytes(24), 'hex');
        insert into public.invite_codes (created_by, code, usages, max_usages, disabled)
        values (v_admin_id, v_code, 1, 1, true);
        insert into public.users (
            username, password_hash, invite_code, is_active, max_devices,
            is_banned, ban_reason, banned_at, banned_by, is_active_before_ban
        )
        values (
            'adminbanned',
            extensions.crypt(v_sample_password, extensions.gen_salt('bf', 12)),
            v_code,
            false,
            1,
            true,
            'Sample banned account for dashboard preview',
            pg_catalog.now(),
            v_admin_id,
            true
        )
        returning id into v_user_id;
    else
        update public.users
           set is_active_before_ban = case when is_banned then is_active_before_ban else is_active end,
               is_active = false,
               is_banned = true,
               ban_reason = 'Sample banned account for dashboard preview',
               banned_at = coalesce(banned_at, pg_catalog.now()),
               banned_by = coalesce(banned_by, v_admin_id)
         where id = v_user_id;
    end if;
end;
$sample$;
