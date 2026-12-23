import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Refreshes the Supabase session cookie on navigation. This is NOT the
 * authorization layer: every protected page, action and route re-checks the
 * user and role on the server.
 */
export async function proxy(request: NextRequest) {
  // Supabase sends people back to the Site URL (usually "/") instead of
  // /auth/callback when the requested redirect isn't on its allow-list, or
  // when an email template links to the bare site. Forward any sign-in
  // code/token that lands on another page to the callback so it still
  // completes the sign-in instead of showing a signed-out page.
  const { pathname, searchParams } = request.nextUrl;
  if (
    request.method === "GET" &&
    pathname !== "/auth/callback" &&
    (searchParams.has("code") || searchParams.has("token_hash") || searchParams.has("error_code"))
  ) {
    const callback = new URL("/auth/callback", request.nextUrl.origin);
    searchParams.forEach((value, key) => callback.searchParams.set(key, value));
    return NextResponse.redirect(callback);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // Lets server layouts send users back to the exact page after sign-in
  // (value is only ever used through safeNextPath).
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-bousla-path", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  const next = () => NextResponse.next({ request: { headers: requestHeaders } });
  let response = next();
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        requestHeaders.set("cookie", request.cookies.toString());
        response = next();
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });
  // Refreshes the session if needed. getClaims verifies the JWT locally
  // against the project's cached public signing key (ES256), so a signed-in
  // navigation no longer waits on a round trip to Supabase Auth here. Pages
  // still validate the user with getUser() before showing private data.
  await supabase.auth.getClaims();
  return response;
}

export const config = {
  matcher: [
    // Skip static assets, images, the cron/worker endpoint, the bus tracker endpoint and the public attendee count.
    "/((?!_next/static|_next/image|favicon.ico|sw.js|brand/|api/cron|api/track|api/attendees|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|woff2?|ttf|otf)$).*)",
  ],
};
