'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Logo } from '@/components/Logo';

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const isSupabaseConfigured = () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    return url && !url.includes('placeholder') && !url.includes('your-project');
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    if (!email || !password) {
      setErrorMessage('Please enter both email and password.');
      return;
    }

    if (password.length < 8) {
      setErrorMessage('Password must be at least 8 characters.');
      return;
    }

    setLoading(true);

    try {
      if (!isSupabaseConfigured()) {
        // Fallback for demo when Supabase credentials are not configured yet
        localStorage.setItem('arc_demo_user', JSON.stringify({ email }));
        router.push('/');
        return;
      }

      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });

        if (error) {
          setErrorMessage(error.message);
        } else {
          router.push('/');
          router.refresh();
        }
      } else {
        const { error, data } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });

        if (error) {
          setErrorMessage(error.message);
        } else if (data.session) {
          router.push('/');
          router.refresh();
        } else {
          setInfoMessage('Account created! Check your email for confirmation link.');
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An unexpected error occurred.';
      setErrorMessage(message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMessage(null);
    setGoogleLoading(true);

    try {
      if (!isSupabaseConfigured()) {
        localStorage.setItem(
          'arc_demo_user',
          JSON.stringify({ email: 'google.user@example.com', name: 'Google User' })
        );
        router.push('/');
        return;
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });

      if (error) {
        setErrorMessage(error.message);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to connect with Google.';
      setErrorMessage(message);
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

        {/* Status / Error Alert */}
        {errorMessage && (
          <div
            role="alert"
            className="mt-6 p-3.5 rounded-[12px] bg-red-50 border border-red-200 text-sm text-red-700"
          >
            {errorMessage}
          </div>
        )}

        {infoMessage && (
          <div
            role="status"
            className="mt-6 p-3.5 rounded-[12px] bg-accent-tint border border-accent/20 text-sm text-accent"
          >
            {infoMessage}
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

          <div>
            <label
              htmlFor="password"
              className="block text-sm font-semibold text-ink mb-1.5"
            >
              Password
            </label>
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

          <div className="pt-2 space-y-3">
            {/* Primary Submit Button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full h-[52px] rounded-[14px] bg-accent hover:bg-accent-hover text-white font-semibold text-base flex items-center justify-center transition-colors active:scale-[0.99] disabled:opacity-70 disabled:cursor-not-allowed"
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
                  {mode === 'login' ? 'Logging in...' : 'Creating account...'}
                </span>
              ) : mode === 'login' ? (
                'Log in'
              ) : (
                'Create account'
              )}
            </button>

            {/* Google OAuth Button */}
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={googleLoading}
              className="w-full h-[52px] rounded-[14px] bg-white hover:bg-slate-50 border border-[#CBD5E1] text-ink font-semibold text-base flex items-center justify-center gap-2.5 transition-colors active:scale-[0.99] disabled:opacity-70"
            >
              {/* Google G icon */}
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
            </button>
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
                setInfoMessage(null);
              }}
              className="text-accent font-semibold hover:underline cursor-pointer ml-1 inline-flex items-center min-h-touch"
            >
              Create an account
            </button>
          </p>
        ) : (
          <p className="text-[15px] text-ink-muted">
            Already have an account?{' '}
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMessage(null);
                setInfoMessage(null);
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
