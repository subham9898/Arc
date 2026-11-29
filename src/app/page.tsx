'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';

export default function TodayPage() {
  const router = useRouter();
  const supabase = createClient();

  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Format today's date matching screenshot: "Sunday, 29 Nov"
  const formattedDate = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  }).format(new Date());

  useEffect(() => {
    async function checkAuth() {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
      const isConfigured = url && !url.includes('placeholder') && !url.includes('your-project');

      if (isConfigured) {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (user) {
          setUserEmail(user.email ?? null);
        } else {
          // If not authenticated, redirect to login
          router.replace('/login');
          return;
        }
      } else {
        // Fallback demo user check
        const demo = localStorage.getItem('arc_demo_user');
        if (demo) {
          try {
            const parsed = JSON.parse(demo);
            setUserEmail(parsed.email ?? 'you@example.com');
          } catch {
            setUserEmail('you@example.com');
          }
        } else {
          // If neither is present, user can still view the empty screen or navigate to login
          setUserEmail(null);
        }
      }
      setLoading(false);
    }

    checkAuth();
  }, [router, supabase]);

  const handleSignOut = async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const isConfigured = url && !url.includes('placeholder') && !url.includes('your-project');

    if (isConfigured) {
      await supabase.auth.signOut();
    }
    localStorage.removeItem('arc_demo_user');
    router.push('/login');
  };

  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
      {/* Top Bar with Brand & Account status */}
      <header className="px-5 pt-6 pb-2 flex items-center justify-between">
        <Logo size="sm" showText={true} />
        {userEmail ? (
          <div className="flex items-center gap-3">
            <span className="text-xs text-ink-muted max-w-[120px] truncate" title={userEmail}>
              {userEmail}
            </span>
            <button
              onClick={handleSignOut}
              className="text-xs font-medium text-ink-muted hover:text-ink px-2.5 py-1.5 rounded-lg border border-card-border bg-white hover:bg-slate-50 transition-colors min-h-touch flex items-center"
            >
              Sign out
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="text-xs font-semibold text-accent hover:underline px-3 py-1.5 rounded-lg border border-accent/20 bg-accent-tint min-h-touch flex items-center"
          >
            Log in
          </Link>
        )}
      </header>

      {/* Main Content Area */}
      <main className="flex-1 px-5 pt-4">
        {/* Date Display matching design */}
        <p className="text-[15px] font-normal text-ink-muted tracking-tight">
          {formattedDate}
        </p>

        {/* Heading */}
        <div className="mt-1 flex items-baseline justify-between">
          <h1 className="font-heading font-bold text-[34px] leading-tight text-ink">
            Today
          </h1>
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-accent-tint text-accent">
            0-day streak
          </span>
        </div>

        {/* Empty State Card */}
        <div className="mt-6 bg-white rounded-card border border-card-border p-6 shadow-sm text-center">
          <div className="w-12 h-12 rounded-2xl bg-accent-tint flex items-center justify-center mx-auto mb-4">
            <svg
              className="w-6 h-6 stroke-accent"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="9" />
              <polyline points="9 12 11 14 15 10" />
            </svg>
          </div>
          <h2 className="font-heading font-bold text-lg text-ink">
            No active challenge
          </h2>
          <p className="mt-2 text-sm text-ink-muted leading-relaxed max-w-[260px] mx-auto">
            You don&apos;t have any daily tasks yet. Once you start a challenge, your daily tasks will appear here.
          </p>
        </div>

        {/* Info card regarding next step */}
        <div className="mt-4 p-4 rounded-card bg-white/60 border border-card-border/80 text-xs text-ink-muted flex items-start gap-3">
          <div className="w-5 h-5 rounded-full bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
            <svg
              className="w-3.5 h-3.5 text-ink-muted"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="16" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12.01" y2="8" />
            </svg>
          </div>
          <p className="leading-relaxed">
            Tasks lock when Day 1 starts. Friends will see your completion percentage, never your task names.
          </p>
        </div>
      </main>

      {/* Bottom Navigation */}
      <BottomNav />
    </div>
  );
}
