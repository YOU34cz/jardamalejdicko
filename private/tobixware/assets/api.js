export const TOKEN_KEY = "tobixware.admin.session.v1";
export const API_URL = "https://nemtuafovspocdlifynz.supabase.co/functions/v1/tobixware-admin";
export const PUBLISHABLE_KEY = "sb_publishable_M4wDHx-WbhGaECmA-6K65w_aBMgxdhE";

export function portalRootPath() {
  let path = window.location.pathname.replace(/login\/?$/, "").replace(/index\.html$/, "");
  if (!path.endsWith("/")) path += "/";
  return path || "/";
}

export async function api(route, options = {}) {
  const headers = new Headers({
    apikey: PUBLISHABLE_KEY,
    Accept: "application/json",
  });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");

  const token = sessionStorage.getItem(TOKEN_KEY);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response;
  try {
    response = await fetch(`${API_URL}${route}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    throw new Error("Tobixware's API could not be reached. The tobixware-admin Supabase function may not be deployed, or this site's origin may be missing from its CORS allowlist.");
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("The server returned an invalid response.");
  }

  if (response.status === 401 && !route.endsWith("/login")) {
    sessionStorage.removeItem(TOKEN_KEY);
    const root = portalRootPath();
    if (!window.location.pathname.includes("/login")) window.location.replace(`${root}login/`);
  }
  if (!response.ok) {
    if (response.status === 404 || payload?.code === "NOT_FOUND") {
      throw new Error("Tobixware's API endpoint was not found. Deploy the tobixware-admin Supabase function to this project.");
    }
    throw new Error(typeof payload?.message === "string" ? payload.message : "The request could not be completed.");
  }
  return payload;
}

export function clearPortalSession() {
  sessionStorage.removeItem(TOKEN_KEY);
}
