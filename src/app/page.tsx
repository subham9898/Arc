'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';

interface ChallengeSummary {
  id: string;
  name: string;
  start_date: string;
  length_days: number;
}

export default function TodayPage() {
  const router = useRouter();
  const supabase = createClient();

  const [challenge, setChallenge] = useState<ChallengeSummary | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Format today's date matching screenshot: "Sunday, 29 Nov"
  const formattedDate = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  }).format(new Date());

  useEffect(() => {
    async function loadData() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        router.replace('/login');
        return;
      }

      setUserEmail(user.email ?? 'Member');

      // Check if user has an active challenge
      const { data: challenges, error } = await supabase
        .from('challenges')
        .select('id, name, start_date, length_days')
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) {
        console.error('Error fetching challenge:', error.message);
      }

      if (!challenges || challenges.length === 0) {
        // "If the user has no active challenge, redirect them from /today to /new."
        router.replace('/new');
        return;
      }

      setChallenge(challenges[0]);
      setLoading(false);
    }

    loadData();
  }, [router, supabase]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-screen bg-frost">
        <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
      {/* Top Header */}
      <header className="px-5 pt-6 pb-2 flex items-center justify-between">
        <Logo size="sm" showText={true} />
        <div className="flex items-center gap-3">
          <span
            className="text-xs text-ink-muted max-w-[140px] truncate"
            title={userEmail || ''}
          >
            {userEmail}
          </span>
          <button
            onClick={handleSignOut}
            className="text-xs font-semibold text-ink-muted hover:text-ink px-3 py-1.5 rounded-lg border border-card-border bg-white hover:bg-slate-50 transition-colors min-h-touch flex items-center shadow-2xs"
          >
            Sign out
          </button>
        </div>
      </header>

      {/* Main Content: "challenge created" placeholder */}
      <main className="flex-1 px-5 pt-4">
        {/* Date Display */}
        <p className="text-[15px] font-normal text-ink-muted tracking-tight">
          {formattedDate}
        </p>

        {/* Heading */}
        <div className="mt-1 flex items-baseline justify-between">
          <h1 className="font-heading font-bold text-[34px] leading-tight text-ink">
            Today
          </h1>
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-accent-tint text-accent">
            Day 1 of {challenge?.length_days || 60}
          </span>
        </div>

        {/* Challenge Created Placeholder Card */}
        <div className="mt-6 bg-white rounded-card border border-card-border p-6 shadow-sm text-center">
          <div className="w-12 h-12 rounded-2xl bg-accent-tint flex items-center justify-center mx-auto mb-4">
            <svg
              className="w-6 h-6 stroke-accent"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>
          <h2 className="font-heading font-bold text-xl text-ink">
            {challenge?.name || 'Challenge Active'}
          </h2>
          <p className="mt-2 text-sm text-ink-muted leading-relaxed max-w-[280px] mx-auto">
            Challenge created successfully! Length: {challenge?.length_days} days.
          </p>
          <div className="mt-4 pt-4 border-t border-card-border/60 text-xs text-ink-muted">
            The full interactive Today task ticking flow will be built in the next step.
          </div>
        </div>
      </main>

      {/* Bottom Navigation */}
      <BottomNav />
    </div>
  );
}
