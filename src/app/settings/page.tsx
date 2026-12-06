'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { Logo } from '@/components/Logo';
import {
  getCachedAuthUser,
  ensureUserProfile,
  invalidateAllDataCaches,
  clearAllAppCaches,
} from '@/lib/appCache';
import { subscribeUserToWebPush, isWebPushSupported } from '@/lib/webPushClient';
import { isNativeApp, requestAlarmPermissions } from '@/lib/nativeAlarms';

const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

const ROLLOVER_HOURS = [
  { value: 0, label: '12:00 AM (Midnight)' },
  { value: 1, label: '1:00 AM' },
  { value: 2, label: '2:00 AM' },
  { value: 3, label: '3:00 AM' },
  { value: 4, label: '4:00 AM (Default)' },
  { value: 5, label: '5:00 AM' },
  { value: 6, label: '6:00 AM' },
];

export default function SettingsPage() {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState('');

  const [displayName, setDisplayName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [rolloverHour, setRolloverHour] = useState<number>(4);

  const [challengeInfo, setChallengeInfo] = useState<{
    id: string;
    name: string;
    start_date: string;
    length_days: number;
  } | null>(null);

  const [notifStatus, setNotifStatus] = useState<'granted' | 'denied' | 'default' | 'unsupported'>('default');
  const [enablingPush, setEnablingPush] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const user = await getCachedAuthUser(supabase);
      if (!user) {
        router.replace('/login');
        return;
      }

      setUserId(user.id);
      setUserEmail(user.email || '');
      await ensureUserProfile(supabase, user);

      const detectedTz =
        typeof Intl !== 'undefined'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
          : 'UTC';

      const [profileRes, challengeRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('display_name, username, timezone, day_rollover_hour')
          .eq('id', user.id)
          .maybeSingle(),
        supabase
          .from('challenges')
          .select('id, name, start_date, length_days')
          .eq('owner_id', user.id)
          .order('created_at', { ascending: false })
          .limit(1),
      ]);

      if (profileRes.data) {
        setDisplayName(
          profileRes.data.display_name ||
            profileRes.data.username ||
            user.email?.split('@')[0] ||
            ''
        );
        setTimezone(profileRes.data.timezone || detectedTz);
        setRolloverHour(profileRes.data.day_rollover_hour ?? 4);
      } else {
        setDisplayName(user.email?.split('@')[0] || '');
        setTimezone(detectedTz);
      }

      if (challengeRes.data && challengeRes.data.length > 0) {
        setChallengeInfo(challengeRes.data[0]);
      }

      if (typeof window !== 'undefined' && 'Notification' in window) {
        setNotifStatus(Notification.permission);
      } else if (!isNativeApp() && !isWebPushSupported()) {
        setNotifStatus('unsupported');
      }
    } catch (err: unknown) {
      console.error('Failed to load settings:', err);
      setErrorMessage('Could not load account settings.');
    } finally {
      setLoading(false);
    }
  }, [router, supabase]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const timezoneOptions = React.useMemo(() => {
    if (COMMON_TIMEZONES.includes(timezone)) return COMMON_TIMEZONES;
    return [timezone, ...COMMON_TIMEZONES];
  }, [timezone]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return;

    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const trimmedName = displayName.trim();
      if (!trimmedName) {
        setErrorMessage('Display name cannot be empty.');
        setSaving(false);
        return;
      }

      const { error } = await supabase
        .from('profiles')
        .update({
          display_name: trimmedName,
          timezone,
          day_rollover_hour: rolloverHour,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      if (error) throw error;

      invalidateAllDataCaches();
      setStatusMessage('Preferences saved.');
      setTimeout(() => setStatusMessage(null), 3000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save preferences.';
      setErrorMessage(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleEnableNotifications = async () => {
    if (!userId) return;
    setEnablingPush(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      if (isNativeApp()) {
        const granted = await requestAlarmPermissions();
        setNotifStatus(granted ? 'granted' : 'denied');
        setStatusMessage(
          granted
            ? 'Native notifications & alarms enabled.'
            : 'Please allow notifications in Android App Settings.'
        );
      } else {
        const res = await subscribeUserToWebPush(supabase, userId);
        if (typeof window !== 'undefined' && 'Notification' in window) {
          setNotifStatus(Notification.permission);
        }
        if (res.ok) {
          setStatusMessage('Push notifications enabled on this device!');
        } else {
          setErrorMessage(res.message || 'Could not enable push notifications.');
        }
      }
    } finally {
      setEnablingPush(false);
    }
  };

  const handleDetectTimezone = () => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (detected) {
      setTimezone(detected);
    }
  };

  const handleSignOut = async () => {
    clearAllAppCaches();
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
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full px-4 sm:px-5 pt-6 pb-10">
      <div>
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 -ml-2">
            <button
              type="button"
              onClick={() => router.back()}
              aria-label="Go back"
              className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-200/50 text-ink transition-colors"
            >
              <svg
                className="w-6 h-6 stroke-ink"
                viewBox="0 0 24 24"
                fill="none"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
            <Logo size="sm" showText={true} />
          </div>
        </div>

        <h1 className="font-heading font-bold text-[30px] sm:text-[34px] leading-tight text-ink">
          Settings
        </h1>
        <p className="mt-0.5 text-sm text-ink-muted truncate">{userEmail}</p>

        {statusMessage && (
          <div
            role="status"
            className="mt-4 p-3 rounded-[12px] bg-accent-tint border border-accent/20 text-xs font-semibold text-accent"
          >
            {statusMessage}
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-[12px] bg-red-50 border border-red-200 text-xs text-red-700"
          >
            {errorMessage}
          </div>
        )}

        {/* Profile & Day Rollover Form */}
        <form
          onSubmit={handleSaveProfile}
          className="mt-5 bg-white rounded-2xl border border-card-border p-4 shadow-2xs space-y-4"
        >
          <h2 className="font-heading font-bold text-base text-ink">
            Profile &amp; Schedule
          </h2>

          <div>
            <label
              htmlFor="display-name"
              className="block text-xs font-semibold text-ink-muted mb-1.5"
            >
              Display name (shown to your Squad)
            </label>
            <input
              id="display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={40}
              placeholder="Your name"
              className="w-full h-[46px] px-3.5 rounded-[12px] bg-frost border border-[#CBD5E1] text-sm text-ink focus:border-accent focus:ring-1 focus:ring-accent outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="timezone-select"
                className="block text-xs font-semibold text-ink-muted"
              >
                Time zone
              </label>
              <button
                type="button"
                onClick={handleDetectTimezone}
                className="text-xs font-semibold text-accent hover:underline"
              >
                Auto-detect
              </button>
            </div>
            <select
              id="timezone-select"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full h-[46px] px-3.5 rounded-[12px] bg-frost border border-[#CBD5E1] text-sm text-ink focus:border-accent focus:ring-1 focus:ring-accent outline-none"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="rollover-select"
              className="block text-xs font-semibold text-ink-muted mb-1.5"
            >
              Day rollover hour (night-owl cutoff)
            </label>
            <select
              id="rollover-select"
              value={rolloverHour}
              onChange={(e) => setRolloverHour(Number(e.target.value))}
              className="w-full h-[46px] px-3.5 rounded-[12px] bg-frost border border-[#CBD5E1] text-sm text-ink focus:border-accent focus:ring-1 focus:ring-accent outline-none"
            >
              {ROLLOVER_HOURS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full h-[48px] rounded-[12px] bg-accent hover:bg-accent-hover text-white font-semibold text-sm transition-colors disabled:opacity-60 min-h-touch"
          >
            {saving ? 'Saving...' : 'Save preferences'}
          </button>
        </form>

        {/* Notifications Card */}
        <div className="mt-4 bg-white rounded-2xl border border-card-border p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-bold text-base text-ink">
              Notifications
            </h2>
            <span
              className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                notifStatus === 'granted'
                  ? 'bg-accent-tint text-accent'
                  : notifStatus === 'denied'
                  ? 'bg-red-50 text-red-700'
                  : 'bg-slate-100 text-ink-muted'
              }`}
            >
              {notifStatus === 'granted'
                ? 'Enabled'
                : notifStatus === 'denied'
                ? 'Blocked'
                : notifStatus === 'unsupported'
                ? 'Unsupported'
                : 'Off'}
            </span>
          </div>

          <p className="text-xs text-ink-muted leading-relaxed">
            Receive task reminders and instant Squad nudges on this device.
          </p>

          <button
            type="button"
            onClick={handleEnableNotifications}
            disabled={enablingPush || notifStatus === 'unsupported'}
            className="w-full h-[46px] rounded-[12px] border border-[#CBD5E1] bg-white hover:bg-slate-50 text-ink font-semibold text-sm transition-colors disabled:opacity-50 min-h-touch"
          >
            {enablingPush
              ? 'Enabling...'
              : notifStatus === 'granted'
              ? 'Sync push subscription'
              : 'Enable notifications on this device'}
          </button>
        </div>

        {/* Challenge Lifecycle Card */}
        <div className="mt-4 bg-white rounded-2xl border border-card-border p-4 shadow-2xs space-y-3">
          <h2 className="font-heading font-bold text-base text-ink">
            Active Challenge
          </h2>

          {challengeInfo ? (
            <p className="text-xs text-ink-muted">
              <span className="font-semibold text-ink">{challengeInfo.name}</span> ·{' '}
              {challengeInfo.length_days} days (started {challengeInfo.start_date})
            </p>
          ) : (
            <p className="text-xs text-ink-muted">No active challenge found.</p>
          )}

          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="w-full h-[46px] rounded-[12px] border border-[#CBD5E1] bg-white hover:bg-slate-50 text-ink font-semibold text-sm transition-colors min-h-touch"
            >
              Start a new / fresh challenge
            </button>
          ) : (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
              <p className="text-xs text-amber-900 leading-snug">
                Starting a new challenge switches Today &amp; Progress to your new daily task list. Past records remain saved.
              </p>
              <div className="flex items-center gap-2">
                <Link
                  href="/new"
                  className="flex-1 h-[44px] rounded-[10px] bg-accent text-white font-semibold text-xs flex items-center justify-center min-h-touch"
                >
                  Continue to New Challenge
                </Link>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="h-[44px] px-3 rounded-[10px] border border-amber-300 text-xs font-semibold text-amber-900 min-h-touch"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sign out */}
      <div className="mt-6">
        <button
          type="button"
          onClick={handleSignOut}
          className="w-full h-[48px] rounded-[12px] border border-card-border bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-200 text-ink-muted font-semibold text-sm transition-colors min-h-touch"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}
