# Tobixware admin portal

The portal lives at `/private/tobixware/`; its sign-in page is `/private/tobixware/login/`. It is designed for the existing TobixCheat Supabase schema and the `admin` account with ID `1`.

## Deploy the database changes

The migrations expect the existing `public.users`, `public.user_hwids`, `public.invite_codes`, and `public.auth_sessions` tables. Run the TobixCheat base setup first if those tables or the `admin` row do not exist. Apply all repository migrations in order with the Supabase CLI:

```powershell
npm.cmd install
npx.cmd supabase login
npx.cmd supabase db push --remote=nemtuafovspocdlifynz
```

The migrations add admin and ban fields, short-lived portal sessions, login and registration throttling, audit records, and server-side RPCs. Browser roles cannot read protected tables or execute privileged RPCs. The only admin account enabled by the portal migration is `id = 1, username = admin`.

## Deploy the Edge Function

Install and authenticate the Supabase CLI, then run:

```powershell
npx.cmd supabase functions deploy tobixware-admin --remote=nemtuafovspocdlifynz --use-api --no-verify-jwt
```

If the login page reports that the API cannot be reached, check the deployed function list in Supabase first. A `404 Requested function was not found` response means `tobixware-admin` has not been deployed to this project yet; the browser can surface that preflight failure as a generic network/CORS error.

Supabase injects the project URL and secret API key into Edge Functions. The function uses that key only on the server to call RPCs; it is never included in the website files. The function's gateway JWT check is disabled because this portal uses its own random session tokens. The function verifies the session on every admin request, and the database RPCs independently require an active admin session.

The default CORS allowlist includes `https://jardamalejdicko.vercel.app`, the GitHub Pages origin, and `benedikt.cc`. If the site uses a different origin, set the exact origins as a Supabase Edge Function secret before deployment:

```powershell
supabase secrets set TOBIXWARE_ALLOWED_ORIGINS="https://jardamalejdicko.vercel.app,https://you34cz.github.io,https://benedikt.cc,https://www.benedikt.cc" --project-ref nemtuafovspocdlifynz
```

Replace those values with the actual site origins if needed. Do not include URL paths or a trailing slash.

## Publish and sign in

Publish the repository with GitHub Pages as usual. The route is available at:

- `https://you34cz.github.io/jardamalejdicko/private/tobixware/login/` on the default GitHub Pages project domain, or
- `https://benedikt.cc/private/tobixware/login/` when using that custom domain.

The portal accepts only admin accounts. Use username `admin` and the existing password for the admin row. If the initial password was lost, reset it through a trusted database administrator before signing in.

## Security notes

- `private` is a URL folder name, not access control. The admin API and every database operation enforce authorization on the server.
- The browser stores the opaque 12-hour session token in `sessionStorage` only. Passwords are sent over HTTPS and are never saved in browser storage.
- The database stores only a SHA-256 hash of each admin session token. Generated account passwords are shown once.
- Admin pages return no password hashes or full HWID hashes. HWIDs are masked to the last 8 hash characters in the panel.
- User bans disable the account and revoke existing loader and portal sessions. Unbanning restores the account's active state from immediately before the ban. Admins can also clear a user's HWID binding; the next successful loader login will bind a device again.
- Admins can generate invite codes or supply a unique custom value (4–64 letters, numbers, underscores, or hyphens). Creator attribution is taken from the verified admin session, and the panel lists the creator, usage count, dates, and enabled state.
- Admin-created accounts can use an existing invite, enter a new custom value, or leave it blank for an automatically generated code; no invite has to be created or enabled first. The dashboard migration adds a permanently banned `adminbanned` sample account for previewing the management view.
- The native loader registers only with an available invite code. That invite is the account's lifetime product entitlement; code usage limits and expiry apply to new registrations, not existing accounts. Bans, active sessions, and registered-device checks continue to gate access server-side. Sign-in and registration traffic goes through the Edge Function, and database RPCs enforce IP-based attempt limits.
- The loader stores auto-sign-in credentials encrypted with Windows DPAPI for the current Windows user under `%LOCALAPPDATA%\\TobixCheat\\creds.bin`. Rebuild and distribute the Release x64 executable after native loader changes.
- The portal vendors the Roboto Variable font and Lucide SVG icons locally, with their upstream license notices in `assets/Roboto-OFL.txt` and `assets/icons/LICENSE`. It loads no third-party scripts and builds tables with text nodes rather than inserting user-controlled HTML.
- Privileged keys, database passwords, and JWT signing secrets must stay out of this repository. Any privileged credentials previously pasted into chat should be rotated in Supabase before deploying.
