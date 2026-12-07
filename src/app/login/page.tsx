'use client';

import React, { useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { Logo } from '@/components/Logo';
import { clearAllAppCaches } from '@/lib/appCache';

function getSafeNextPath(nextParam: string | null): string {
  if (!nextParam || !nextParam.startsWith('/') || nextParam.startsWith('//')) {
    return '/';
  }
  return nextParam;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const nextPath = getSafeNextPath(searchParams.get('next'));

  // Initial error from URL if any
  const urlError = searchParams.get('error');
  const [errorMessage, setErrorMessage] = useState<string | null>(
    urlError ? decodeURIComponent(urlError.replace(/\+/g, ' ')) : null
  );
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Friendly error message mapper
  const getFriendlyErrorMessage = (error: string): string => {
    const lower = error.toLowerCase();
    if (lower.includes('invalid login credentials')) {
      return 'Incorrect email or password. Please try again.';
    }
    if (lower.includes('user already registered') || lower.includes('already exists')) {
      return 'An account with this email already exists. Try logging in instead.';
    }
    if (lower.includes('email not confirmed')) {
      return 'Please check your inbox and verify your email before logging in.';
    }
    if (lower.includes('password') && (lower.includes('short') || lower.includes('least'))) {
      return 'Password must be at least 8 characters.';
    }
    if (lower.includes('invalid') && lower.includes('email')) {
      return 'Please enter a valid email address.';
    }
    if (lower.includes('rate limit')) {
      return 'Too many attempts. Please wait a moment and try again.';
    }
    return error || 'An error occurred. Please try again.';
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMessage('Please enter your email address.');
      return;
    }

    if (mode === 'forgot') {
      setLoading(true);
      try {
        const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent('/settings?reset=1')}`;
        const { error } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
          redirectTo,
        });
        if (error) {
          setErrorMessage(getFriendlyErrorMessage(error.message));
        } else {
          setSuccessMessage(
            'Password reset email sent! Open the link in your inbox to set a new password.'
          );
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to send reset link.';
        setErrorMessage(getFriendlyErrorMessage(message));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!password) {
      setErrorMessage('Please enter both email and password.');
      return;
    }

    if (password.length < 8) {
      setErrorMessage('Password must be at least 8 characters.');
      return;
    }

    setLoading(true);

    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });

        if (error) {
          setErrorMessage(getFriendlyErrorMessage(error.message));
        } else {
          clearAllAppCaches();
          router.push(nextPath);
          router.refresh();
        }
      } else {
        const callbackUrl = `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`;
        const { error, data } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo: callbackUrl,
          },
        });

        if (error) {
          setErrorMessage(getFriendlyErrorMessage(error.message));
        } else if (data.session) {
          // Auto signed in (email confirmation disabled in Supabase)
          clearAllAppCaches();
          router.push(nextPath);
          router.refresh();
        } else {
          // Email confirmation required
          setSuccessMessage(
            'Check your inbox! We sent a confirmation link to complete your sign-up.'
          );
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An unexpected error occurred.';
      setErrorMessage(getFriendlyErrorMessage(message));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setGoogleLoading(true);

    try {
      clearAllAppCaches();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
        },
      });

      if (error) {
        setErrorMessage(getFriendlyErrorMessage(error.message));
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to connect with Google.';
      setErrorMessage(getFriendlyErrorMessage(message));
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between px-6 pt-12 pb-8 bg-frost max-w-mobile mx-auto w-full">
      <div>
        {/* Brand Logo */}
        <div className="pt-2">
          <Logo size="md" />
        </div>

        {/* Hero Title & Subheading */}
        <div className="mt-9">
          <h1 className="font-heading font-bold text-[38px] leading-[1.08] tracking-[-0.03em] text-ink">
            Show up
            <br />
            every day.
          </h1>
          <p className="mt-3 text-[17px] leading-[1.4] text-ink-muted">
            Fixed daily tasks. Tick them off. Stay ahead of your friends.
          </p>
        </div>

        {/* Feedback Alerts */}
        {errorMessage && (
          <div
            role="alert"
            className="mt-6 p-3.5 rounded-[14px] bg-red-50 border border-red-200 text-sm text-red-700 leading-snug flex items-start gap-2.5"
          >
            <svg
              className="w-4 h-4 text-red-500 shrink-0 mt-0.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="mt-6 p-3.5 rounded-[14px] bg-accent-tint border border-accent/20 text-sm text-accent leading-snug flex items-start gap-2.5"
          >
            <svg
              className="w-4 h-4 text-accent shrink-0 mt-0.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="12" cy="12" r="10" />
              <polyline points="9 12 11 14 15 10" />
            </svg>
            <span>{successMessage}</span>
          </div>
        )}

        {/* Auth Form */}
        <form onSubmit={handleEmailAuth} className="mt-8 space-y-4">
          <div>
            <label
              htmlFor="email"
              className="block text-sm font-semibold text-ink mb-1.5"
            >
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
              className="w-full h-[52px] px-4 rounded-[14px] bg-white border border-[#CBD5E1] text-base text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none transition-all"
            />
          </div>

          {mode !== 'forgot' && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="password"
                  className="block text-sm font-semibold text-ink"
                >
                  Password
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setErrorMessage(null);
                      setSuccessMessage(null);
                    }}
                    className="text-xs font-semibold text-accent hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                required
                minLength={8}
                className="w-full h-[52px] px-4 rounded-[14px] bg-white border border-[#CBD5E1] text-base text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none transition-all"
              />
            </div>
          )}

          <div className="pt-2 space-y-3">
            {/* Primary Submit Button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full h-[52px] rounded-[14px] bg-accent hover:bg-accent-hover text-white font-semibold text-base flex items-center justify-center transition-colors active:scale-[0.99] disabled:opacity-70 disabled:cursor-not-allowed min-h-touch"
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <svg
                    className="animate-spin h-5 w-5 text-white"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                    />
                  </svg>
                  {mode === 'login'
                    ? 'Logging in...'
                    : mode === 'forgot'
                    ? 'Sending link...'
                    : 'Creating account...'}
                </span>
              ) : mode === 'login' ? (
                'Log in'
              ) : mode === 'forgot' ? (
                'Send reset link'
              ) : (
                'Create account'
              )}
            </button>

            {/* Google OAuth Button */}
            {mode !== 'forgot' && (
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={googleLoading}
              className="w-full h-[52px] rounded-[14px] bg-white hover:bg-slate-50 border border-[#CBD5E1] text-ink font-semibold text-base flex items-center justify-center gap-2.5 transition-colors active:scale-[0.99] disabled:opacity-70 min-h-touch"
            >
              {googleLoading ? (
                <span className="flex items-center gap-2">
                  <svg
                    className="animate-spin h-5 w-5 text-ink"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                    />
                  </svg>
                  Connecting...
                </span>
              ) : (
                <>
                  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </>
              )}
            </button>
            )}
          </div>
        </form>
      </div>

      {/* Footer Switcher */}
      <div className="pt-8 pb-4 text-center">
        {mode === 'login' ? (
          <p className="text-[15px] text-ink-muted">
            New here?{' '}
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setErrorMessage(null);
                setSuccessMessage(null);
              }}
              className="text-accent font-semibold hover:underline cursor-pointer ml-1 inline-flex items-center min-h-touch"
            >
              Create an account
            </button>
          </p>
        ) : (
          <p className="text-[15px] text-ink-muted">
            {mode === 'forgot' ? 'Remembered your password?' : 'Already have an account?'}{' '}
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMessage(null);
                setSuccessMessage(null);
              }}
              className="text-accent font-semibold hover:underline cursor-pointer ml-1 inline-flex items-center min-h-touch"
            >
              Log in
            </button>
          </p>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex-1 flex items-center justify-center min-h-screen bg-frost">
          <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin" />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
