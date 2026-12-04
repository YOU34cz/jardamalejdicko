-- Allow admins to choose a human-readable invite value. Creator attribution
-- continues to come from the verified server-side admin session.

revoke all on function public.tobixware_admin_create_invite(text, integer, timestamptz)
    from public, anon, authenticated, service_role;
drop function public.tobixware_admin_create_invite(text, integer, timestamptz);

create function public.tobixware_admin_create_invite(
    p_session_token text,
    p_code text,
    p_max_usages integer,
    p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_actor_id bigint;
    v_code text;
    v_creator text;
    v_custom boolean;
    v_invite public.invite_codes%rowtype;
begin
    v_actor_id := public.tobixware_require_admin(p_session_token);
    if p_max_usages is null or p_max_usages < 1 or p_max_usages > 10000
       or (p_expires_at is not null and p_expires_at <= pg_catalog.now()) then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Invalid usage limit or expiry.');
    end if;

    v_code := nullif(pg_catalog.btrim(coalesce(p_code, '')), '');
    v_custom := v_code is not null;
    if v_custom then
        if pg_catalog.length(v_code) < 4
           or pg_catalog.length(v_code) > 64
           or v_code !~ '^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$' then
            return pg_catalog.jsonb_build_object(
                'ok', false,
                'message', 'Custom invite codes must be 4–64 letters, numbers, underscores, or hyphens and start with a letter or number.'
            );
        end if;

        insert into public.invite_codes (created_by, code, usages, max_usages, disabled, expires_at)
        values (v_actor_id, v_code, 0, p_max_usages, false, p_expires_at)
        on conflict (code) do nothing
        returning * into v_invite;
        if not found then
            return pg_catalog.jsonb_build_object('ok', false, 'message', 'That invite code already exists.');
        end if;
    else
        loop
            v_code := 'TBI-' || pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(16), 'hex'));
            insert into public.invite_codes (created_by, code, usages, max_usages, disabled, expires_at)
            values (v_actor_id, v_code, 0, p_max_usages, false, p_expires_at)
            on conflict (code) do nothing
            returning * into v_invite;
            exit when found;
        end loop;
    end if;

    select username into v_creator from public.users where id = v_actor_id;
    insert into public.tobixware_admin_audit (actor_id, action, details)
    values (
        v_actor_id,
        'invite.create',
        pg_catalog.jsonb_build_object(
            'invite_id', v_invite.id,
            'max_usages', p_max_usages,
            'custom_code', v_custom
        )
    );

    return pg_catalog.jsonb_build_object(
        'ok', true,
        'id', v_invite.id,
        'code', v_invite.code,
        'created_by', v_invite.created_by,
        'creator', v_creator,
        'usages', v_invite.usages,
        'max_usages', v_invite.max_usages,
        'disabled', v_invite.disabled,
        'created_at', v_invite.created_at,
        'expires_at', v_invite.expires_at
    );
end;
$function$;

grant execute on function public.tobixware_admin_create_invite(text, text, integer, timestamptz) to service_role;
