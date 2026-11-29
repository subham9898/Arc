'use client';

import React from 'react';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';

export default function ProgressPage() {
  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
      <header className="px-5 pt-6 pb-2">
        <Logo size="sm" showText={true} />
      </header>
      <main className="flex-1 px-5 pt-4">
        <h1 className="font-heading font-bold text-[34px] leading-tight text-ink">
          Progress
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Track streaks, grace days, and your transformation map.
        </p>
        <div className="mt-6 bg-white rounded-card border border-card-border p-6 shadow-sm text-center">
          <p className="text-sm text-ink-muted">
            Progress analytics will be configured in a later step.
          </p>
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
