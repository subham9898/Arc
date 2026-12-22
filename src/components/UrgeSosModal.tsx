'use client';

import React, { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

interface UrgeSosModalProps {
  open: boolean;
  onClose: () => void;
  supabase: SupabaseClient;
  userId: string | null;
  todayDate: string;
  sosRedirect: string;
  resistedTodayCount: number;
  onResisted: () => void;
  onSlipped: () => void;
}

const TRIGGER_OPTIONS = ['Late night', 'Bored', 'Stressed', 'Social'];
const TOTAL_SECONDS = 90;

export const UrgeSosModal: React.FC<UrgeSosModalProps> = ({
  open,
  onClose,
  supabase,
  userId,
  todayDate,
  sosRedirect,
  resistedTodayCount,
  onResisted,
  onSlipped,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(TOTAL_SECONDS);
  const [saving, setSaving] = useState(false);
  const [showSlipTriggers, setShowSlipTriggers] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSecondsLeft(TOTAL_SECONDS);
      setShowSlipTriggers(false);
      setFeedback(null);
      return;
    }

    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [open]);

  if (!open) return null;

  const progressRatio = (TOTAL_SECONDS - secondsLeft) / TOTAL_SECONDS;
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - progressRatio * circumference;

  const breathCue =
    secondsLeft % 10 >= 6 ? 'Inhale slowly...' : 'Exhale gently...';

  const handleLogResisted = async () => {
    setSaving(true);
    try {
      if (userId && navigator.onLine) {
        await supabase
          .from('urge_logs')
          .insert({
            user_id: userId,
            date: todayDate,
            outcome: 'resisted',
          })
          .then(() => {}, () => {});
      }
      onResisted();
      setFeedback('Urge paused. You stayed in control.');
      setTimeout(() => {
        onClose();
      }, 1100);
    } finally {
      setSaving(false);
    }
  };

  const handleLogSlip = async (triggerTag: string) => {
    setSaving(true);
    try {
      if (userId && navigator.onLine) {
        await supabase
          .from('urge_logs')
          .insert({
            user_id: userId,
            date: todayDate,
            outcome: 'slipped',
            trigger_tag: triggerTag,
          })
          .then(() => {}, () => {});
      }
      onSlipped();
      setFeedback('Logged. Reset cleanly and protect the rest of today.');
      setTimeout(() => {
        onClose();
      }, 1400);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="urge-sos-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink/45 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[390px] bg-white rounded-[24px] border border-[#E2E8F0] p-5 shadow-2xl space-y-4 animate-in fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-accent-tint text-accent">
            Resisted today: {resistedTodayCount}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pause timer"
            className="w-10 h-10 rounded-full hover:bg-slate-100 flex items-center justify-center text-ink-muted hover:text-ink"
          >
            <svg
              className="w-5 h-5 stroke-current"
              viewBox="0 0 24 24"
              fill="none"
              strokeWidth="2.2"
              strokeLinecap="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="text-center space-y-2">
          <h2 id="urge-sos-title" className="font-heading font-bold text-xl text-ink">
            90-second reset
          </h2>

          {/* Breathing Ring */}
          <div className="relative w-28 h-28 mx-auto flex items-center justify-center my-2">
            <svg className="w-28 h-28 -rotate-90" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r={radius}
                fill="none"
                stroke="#E5EAF1"
                strokeWidth="6"
              />
              <circle
                cx="50"
                cy="50"
                r={radius}
                fill="none"
                stroke="#2358D8"
                strokeWidth="6"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
                className="transition-all duration-1000 linear"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-heading font-bold text-2xl text-ink">
                {secondsLeft}s
              </span>
            </div>
          </div>

          <p className="text-xs font-semibold text-accent">
            {secondsLeft > 0 ? breathCue : 'Wave passed.'}
          </p>
        </div>

        {/* Physical Redirect */}
        <div className="p-3.5 rounded-2xl bg-frost border border-[#E2E8F0] text-center">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Do right now
          </p>
          <p className="mt-1 text-sm font-semibold text-ink leading-snug break-words">
            {sosRedirect}
          </p>
        </div>

        {feedback ? (
          <div
            role="status"
            className="p-3 rounded-xl bg-accent-tint text-accent text-xs font-semibold text-center"
          >
            {feedback}
          </div>
        ) : showSlipTriggers ? (
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-ink text-center">
              What triggered it? (Protects your other tasks)
            </p>
            <div className="grid grid-cols-2 gap-2">
              {TRIGGER_OPTIONS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  disabled={saving}
                  onClick={() => handleLogSlip(tag)}
                  className="h-[44px] rounded-xl border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-semibold text-ink min-h-touch"
                >
                  {tag}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowSlipTriggers(false)}
              className="w-full py-2 text-xs font-semibold text-ink-muted hover:text-ink"
            >
              Back
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleLogResisted}
              className="w-full h-[48px] rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold text-sm shadow-xs min-h-touch"
            >
              {saving ? 'Saving...' : 'Urge passed (+1)'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setShowSlipTriggers(true)}
              className="w-full h-[44px] rounded-xl text-xs font-semibold text-ink-muted hover:text-ink min-h-touch"
            >
              Log a slip cleanly
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
