import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const supabaseKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  "";

const AUTH_VERIFIED_COOKIE = "arc_auth_verified_at";
const AUTH_REVALIDATE_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const TOKEN_REFRESH_BUFFER_MS = 2 * 60 * 1000; // 2 minutes

interface CookieToSet {
  name: string;
  value: string;
  options?: CookieOptions;
}

function getSafeNextPath(nextParam: string | null): string {
  if (!nextParam || !nextParam.startsWith("/") || nextParam.startsWith("//")) {
    return "/";
  }
  return nextParam;
}

export const updateSession = async (request: NextRequest) => {
  let supabaseResponse = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  if (!supabaseUrl || !supabaseKey) {
    return supabaseResponse;
  }

  // Skip remote auth verification on Next.js router prefetches to avoid rate limits
  const isPrefetch =
    request.headers.get("next-router-prefetch") !== null ||
    request.headers.get("purpose") === "prefetch";

  if (isPrefetch) {
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: CookieToSet[]) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  // Read local JWT session from cookies first (0 network requests)
  const {
    data: { session },
  } = await supabase.auth.getSession();

  let hasValidUser = Boolean(session?.user);

  // Only hit Supabase /auth/v1/user when session is expiring soon or verification TTL elapsed
  if (session?.user) {
    const expiresAtMs = (session.expires_at ?? 0) * 1000;
    const isNearExpiry = expiresAtMs > 0 && expiresAtMs - Date.now() < TOKEN_REFRESH_BUFFER_MS;
    const verifiedAtRaw = request.cookies.get(AUTH_VERIFIED_COOKIE)?.value;
    const verifiedAtMs = verifiedAtRaw ? Number(verifiedAtRaw) : 0;
    const needsRevalidation =
      !verifiedAtMs ||
      Number.isNaN(verifiedAtMs) ||
      Date.now() - verifiedAtMs > AUTH_REVALIDATE_INTERVAL_MS;

    if (isNearExpiry || needsRevalidation) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      hasValidUser = Boolean(user);

      if (hasValidUser) {
        supabaseResponse.cookies.set(AUTH_VERIFIED_COOKIE, String(Date.now()), {
          path: "/",
          httpOnly: true,
          sameSite: "lax",
          maxAge: 60 * 10,
        });
      } else {
        supabaseResponse.cookies.delete(AUTH_VERIFIED_COOKIE);
      }
    }
  }

  const pathname = request.nextUrl.pathname;
  const isLoginPage = pathname === "/login";
  const isProtectedPage =
    pathname === "/" ||
    pathname === "/today" ||
    pathname === "/new" ||
    pathname.startsWith("/new") ||
    pathname.startsWith("/reminder") ||
    pathname.startsWith("/squad") ||
    pathname.startsWith("/progress") ||
    pathname.startsWith("/settings");

  // Protect authenticated pages
  if (!hasValidUser && isProtectedPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  // Redirect signed-in users away from /login, preserving ?next= if valid
  if (hasValidUser && isLoginPage) {
    const nextPath = getSafeNextPath(request.nextUrl.searchParams.get("next"));
    const url = new URL(nextPath, request.url);
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
};
