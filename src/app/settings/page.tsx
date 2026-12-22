'use client';

import React, { useEffect, useState, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { Logo } from '@/components/Logo';
import { Avatar } from '@/components/Avatar';
import { resizeAvatarFileToDataUrl } from '@/lib/avatarUtils';
import { getCurrentAppDate, getChallengeLifecycleStatus } from '@/lib/challengeLogic';
import {
  getCachedAuthUser,
  ensureUserProfile,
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

const SLEEP_HOURS = [
  { value: 21, label: '9:00 PM' },
  { value: 22, label: '10:00 PM (Target)' },
  { value: 23, label: '11:00 PM' },
];

const WAKE_TARGETS = [
  { value: 300, label: 'By 5:00 AM (4:00–5:00 AM)' },
  { value: 315, label: 'By 5:15 AM (4:00–5:15 AM)' },
  { value: 330, label: 'By 5:30 AM (4:00–5:30 AM)' },
  { value: 360, label: 'By 6:00 AM' },
];

interface ChallengeHistoryItem {
  id: string;
  name: string;
  start_date: string;
  length_days: number;
  created_at: string;
}

function SettingsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const isPasswordResetFlow = searchParams.get('reset') === '1';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState('');

  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [timezone, setTimezone] = useState('UTC');
  const [rolloverHour, setRolloverHour] = useState<number>(4);
  const [sleepHour, setSleepHour] = useState<number>(22);
  const [wakeWindowEnd, setWakeWindowEnd] = useState<number>(315);
  const [sosRedirect, setSosRedirect] = useState<string>(
    'Put phone outside · 20 pushups · Drink water'
  );

  const [challenges, setChallenges] = useState<ChallengeHistoryItem[]>([]);
  const activeChallenge = challenges[0] ?? null;
  const pastChallenges = challenges.slice(1);

  const [notifStatus, setNotifStatus] = useState<'granted' | 'denied' | 'default' | 'unsupported'>('default');
  const [enablingPush, setEnablingPush] = useState(false);

  // Challenge lifecycle confirmations
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [confirmDeleteChallenge, setConfirmDeleteChallenge] = useState(false);
  const [deletingChallenge, setDeletingChallenge] = useState(false);
  const [confirmNewChallenge, setConfirmNewChallenge] = useState(false);

  // Password change state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);

  // Account deletion state
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(
    isPasswordResetFlow ? 'Enter a new password below to finish resetting your account.' : null
  );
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

      const profileQuery = supabase
        .from('profiles')
        .select('display_name, username, avatar_url, timezone, day_rollover_hour, sleep_hour, wake_window_end, sos_redirect')
        .eq('id', user.id)
        .maybeSingle();

      const [initialProfileRes, challengesRes] = await Promise.all([
        profileQuery,
        supabase
          .from('challenges')
          .select('id, name, start_date, length_days, created_at')
          .eq('owner_id', user.id)
          .order('created_at', { ascending: false })
          .limit(15),
      ]);

      let profileData: {
        display_name?: string | null;
        username?: string | null;
        avatar_url?: string | null;
        timezone?: string | null;
        day_rollover_hour?: number | null;
        sleep_hour?: number | null;
        wake_window_end?: number | null;
        sos_redirect?: string | null;
      } | null = initialProfileRes.data;

      if (
        initialProfileRes.error &&
        (initialProfileRes.error.message.includes('avatar_url') ||
          initialProfileRes.error.message.includes('sleep_hour') ||
          initialProfileRes.error.message.includes('sos_redirect'))
      ) {
        const fallbackRes = await supabase
          .from('profiles')
          .select('display_name, username, timezone, day_rollover_hour')
          .eq('id', user.id)
          .maybeSingle();
        profileData = fallbackRes.data;
      }

      if (profileData) {
        setDisplayName(
          profileData.display_name ||
            profileData.username ||
            user.email?.split('@')[0] ||
            ''
        );
        setAvatarUrl(profileData.avatar_url || null);
        setTimezone(profileData.timezone || detectedTz);
        setRolloverHour(profileData.day_rollover_hour ?? 4);
        setSleepHour(profileData.sleep_hour ?? 22);
        setWakeWindowEnd(profileData.wake_window_end ?? 315);
        if (profileData.sos_redirect) {
          setSosRedirect(profileData.sos_redirect);
        }
      } else {
        setDisplayName(user.email?.split('@')[0] || '');
        setAvatarUrl(null);
        setTimezone(detectedTz);
      }

      setChallenges((challengesRes.data || []) as ChallengeHistoryItem[]);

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

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !userId) return;

    setUploadingAvatar(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const dataUrl = await resizeAvatarFileToDataUrl(file);
      const { error } = await supabase
        .from('profiles')
        .update({
          avatar_url: dataUrl,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      if (error) throw error;

      setAvatarUrl(dataUrl);
      clearAllAppCaches();
      setStatusMessage('Profile picture updated!');
      setTimeout(() => setStatusMessage(null), 3000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not update profile picture.';
      setErrorMessage(msg);
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    if (!userId) return;
    setUploadingAvatar(true);
    setErrorMessage(null);

    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          avatar_url: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      if (error) throw error;

      setAvatarUrl(null);
      clearAllAppCaches();
      setStatusMessage('Profile picture removed.');
      setTimeout(() => setStatusMessage(null), 3000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not remove profile picture.';
      setErrorMessage(msg);
    } finally {
      setUploadingAvatar(false);
    }
  };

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

      let { error } = await supabase
        .from('profiles')
        .update({
          display_name: trimmedName,
          timezone,
          day_rollover_hour: rolloverHour,
          sleep_hour: sleepHour,
          wake_window_end: wakeWindowEnd,
          sos_redirect: sosRedirect.trim() || 'Put phone outside · 20 pushups · Drink water',
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId);

      if (
        error &&
        (error.message.includes('sleep_hour') ||
          error.message.includes('sos_redirect') ||
          error.message.includes('wake_window_end'))
      ) {
        const fallbackRes = await supabase
          .from('profiles')
          .update({
            display_name: trimmedName,
            timezone,
            day_rollover_hour: rolloverHour,
            updated_at: new Date().toISOString(),
          })
          .eq('id', userId);
        error = fallbackRes.error;
      }

      if (error) throw error;

      clearAllAppCaches();
      setStatusMessage('Preferences saved.');
      setTimeout(() => setStatusMessage(null), 3000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save preferences.';
      setErrorMessage(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleRestartFromDayOne = async () => {
    if (!activeChallenge || !userId) return;
    setRestarting(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const todayAppDate = getCurrentAppDate(new Date(), rolloverHour, timezone);

      // 1. Collect task IDs belonging to the active challenge
      const { data: taskRows, error: tasksErr } = await supabase
        .from('tasks')
        .select('id')
        .eq('challenge_id', activeChallenge.id);

      if (tasksErr) throw tasksErr;
      const taskIds = (taskRows || []).map((t) => t.id as string);

      // 2. Delete task checks for this challenge so Day 1 begins cleanly
      if (taskIds.length > 0) {
        const { error: checksErr } = await supabase
          .from('task_checks')
          .delete()
          .eq('user_id', userId)
          .in('task_id', taskIds);

        if (checksErr) throw checksErr;
      }

      // 3. Reset challenge start date to today
      const { error: updateErr } = await supabase
        .from('challenges')
        .update({
          start_date: todayAppDate,
          locked_at: new Date().toISOString(),
        })
        .eq('id', activeChallenge.id)
        .eq('owner_id', userId);

      if (updateErr) throw updateErr;

      clearAllAppCaches();
      setConfirmRestart(false);
      setStatusMessage('Challenge reset! Back at Day 1.');
      await loadSettings();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not reset challenge.';
      setErrorMessage(msg);
    } finally {
      setRestarting(false);
    }
  };

  const handleDeleteCurrentChallenge = async () => {
    if (!activeChallenge || !userId) return;
    setDeletingChallenge(true);
    setErrorMessage(null);

    try {
      const { error } = await supabase
        .from('challenges')
        .delete()
        .eq('id', activeChallenge.id)
        .eq('owner_id', userId);

      if (error) throw error;

      clearAllAppCaches();
      setConfirmDeleteChallenge(false);
      if (pastChallenges.length === 0) {
        router.replace('/new');
        return;
      }
      setStatusMessage('Challenge deleted.');
      await loadSettings();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not delete challenge.';
      setErrorMessage(msg);
    } finally {
      setDeletingChallenge(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (newPassword.length < 8) {
      setErrorMessage('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setUpdatingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;

      setNewPassword('');
      setConfirmPassword('');
      setStatusMessage('Password updated successfully.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not update password.';
      setErrorMessage(msg);
    } finally {
      setUpdatingPassword(false);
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

  const handleDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') {
      setErrorMessage('Type DELETE to confirm account deletion.');
      return;
    }

    setDeletingAccount(true);
    setErrorMessage(null);

    try {
      const res = await fetch('/api/account/delete', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; error?: string };

      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not delete account.');
      }

      clearAllAppCaches();
      await supabase.auth.signOut();
      router.replace('/login');
      router.refresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not delete account.';
      setErrorMessage(msg);
      setDeletingAccount(false);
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

  const todayAppDate = getCurrentAppDate(new Date(), rolloverHour, timezone);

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
          className="mt-5 bg-white rounded-[20px] border border-card-border p-4 sm:p-5 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.08)] space-y-4"
        >
          <h2 className="font-heading font-bold text-base text-ink">
            Profile &amp; Schedule
          </h2>

          {/* Profile Picture Uploader */}
          <div className="flex items-center gap-4 p-3 rounded-2xl bg-frost/80 border border-card-border/70">
            <Avatar
              avatarUrl={avatarUrl}
              name={displayName || userEmail}
              seed={userId || userEmail}
              size="lg"
            />
            <div className="flex-1 min-w-0 space-y-1.5">
              <p className="text-xs font-semibold text-ink">Profile picture</p>
              <div className="flex items-center gap-2 flex-wrap">
                <label className="cursor-pointer inline-flex items-center justify-center h-[36px] px-3.5 rounded-xl bg-white border border-[#CBD5E1] hover:bg-slate-50 text-xs font-semibold text-ink shadow-2xs transition-colors">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={handleAvatarChange}
                    disabled={uploadingAvatar}
                    className="sr-only"
                  />
                  <span>{uploadingAvatar ? 'Uploading...' : avatarUrl ? 'Change photo' : 'Upload photo'}</span>
                </label>
                {avatarUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatar}
                    disabled={uploadingAvatar}
                    className="h-[36px] px-2.5 rounded-xl text-xs font-semibold text-ink-muted hover:text-red-600 transition-colors"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="display-name"
              className="block text-xs font-semibold text-ink-muted mb-1.5"
            >
              Display name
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
              Day rollover hour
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

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="sleep-hour-select"
                className="block text-xs font-semibold text-ink-muted mb-1.5"
              >
                Lights-out target
              </label>
              <select
                id="sleep-hour-select"
                value={sleepHour}
                onChange={(e) => setSleepHour(Number(e.target.value))}
                className="w-full h-[46px] px-3 rounded-[12px] bg-frost border border-[#CBD5E1] text-xs sm:text-sm text-ink focus:border-accent outline-none"
              >
                {SLEEP_HOURS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="wake-target-select"
                className="block text-xs font-semibold text-ink-muted mb-1.5"
              >
                Wake-up window
              </label>
              <select
                id="wake-target-select"
                value={wakeWindowEnd}
                onChange={(e) => setWakeWindowEnd(Number(e.target.value))}
                className="w-full h-[46px] px-3 rounded-[12px] bg-frost border border-[#CBD5E1] text-xs sm:text-sm text-ink focus:border-accent outline-none"
              >
                {WAKE_TARGETS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="sos-redirect-input"
              className="block text-xs font-semibold text-ink-muted mb-1.5"
            >
              Urge SOS physical action
            </label>
            <input
              id="sos-redirect-input"
              type="text"
              value={sosRedirect}
              onChange={(e) => setSosRedirect(e.target.value)}
              maxLength={100}
              placeholder="Put phone outside · 20 pushups · Drink water"
              className="w-full h-[46px] px-3.5 rounded-[12px] bg-frost border border-[#CBD5E1] text-sm text-ink focus:border-accent focus:ring-1 focus:ring-accent outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full h-[48px] rounded-[12px] bg-accent hover:bg-accent-hover text-white font-semibold text-sm transition-colors disabled:opacity-60 min-h-touch"
          >
            {saving ? 'Saving...' : 'Save preferences'}
          </button>
        </form>

        {/* Challenge Lifecycle Card */}
        <div className="mt-4 bg-white rounded-2xl border border-card-border p-4 shadow-2xs space-y-3">
          <h2 className="font-heading font-bold text-base text-ink">
            Active Challenge
          </h2>

          {activeChallenge ? (
            <p className="text-xs text-ink-muted">
              <span className="font-semibold text-ink">{activeChallenge.name}</span> ·{' '}
              {activeChallenge.length_days} days (started {activeChallenge.start_date})
            </p>
          ) : (
            <p className="text-xs text-ink-muted">No active challenge found.</p>
          )}

          {/* Reset Current Challenge to Day 1 */}
          {activeChallenge && (
            !confirmRestart ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmRestart(true);
                  setConfirmDeleteChallenge(false);
                  setConfirmNewChallenge(false);
                }}
                className="w-full h-[46px] rounded-[12px] border border-[#CBD5E1] bg-white hover:bg-slate-50 text-ink font-semibold text-sm transition-colors min-h-touch"
              >
                Reset streak &amp; restart from Day 1
              </button>
            ) : (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
                <p className="text-xs text-amber-900 leading-snug">
                  This clears all checks for <strong>{activeChallenge.name}</strong> and resets Day 1 to today ({todayAppDate}). Your task list &amp; reminders stay intact.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRestartFromDayOne}
                    disabled={restarting}
                    className="flex-1 h-[44px] rounded-[10px] bg-ink text-white font-semibold text-xs min-h-touch disabled:opacity-50"
                  >
                    {restarting ? 'Resetting...' : 'Confirm reset to Day 1'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRestart(false)}
                    className="h-[44px] px-3 rounded-[10px] border border-amber-300 text-xs font-semibold text-amber-900 min-h-touch"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )
          )}

          {/* Start Fresh Challenge */}
          {!confirmNewChallenge ? (
            <button
              type="button"
              onClick={() => {
                setConfirmNewChallenge(true);
                setConfirmRestart(false);
                setConfirmDeleteChallenge(false);
              }}
              className="w-full h-[46px] rounded-[12px] border border-[#CBD5E1] bg-white hover:bg-slate-50 text-ink font-semibold text-sm transition-colors min-h-touch"
            >
              Start a new challenge
            </button>
          ) : (
            <div className="p-3 rounded-xl bg-accent-tint border border-accent/20 space-y-2.5">
              <p className="text-xs text-ink leading-snug">
                Start a brand-new challenge with a fresh set of tasks. Your previous challenges stay in your archive below.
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
                  onClick={() => setConfirmNewChallenge(false)}
                  className="h-[44px] px-3 rounded-[10px] border border-accent/30 text-xs font-semibold text-accent min-h-touch"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Delete Active Challenge */}
          {activeChallenge && (
            !confirmDeleteChallenge ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteChallenge(true);
                  setConfirmRestart(false);
                  setConfirmNewChallenge(false);
                }}
                className="w-full h-[44px] rounded-[12px] text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors min-h-touch"
              >
                Delete current challenge
              </button>
            ) : (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-2.5">
                <p className="text-xs text-red-800 leading-snug">
                  Permanently delete <strong>{activeChallenge.name}</strong> and all of its daily checks?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDeleteCurrentChallenge}
                    disabled={deletingChallenge}
                    className="flex-1 h-[44px] rounded-[10px] bg-red-600 text-white font-semibold text-xs min-h-touch disabled:opacity-50"
                  >
                    {deletingChallenge ? 'Deleting...' : 'Delete permanently'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteChallenge(false)}
                    className="h-[44px] px-3 rounded-[10px] border border-red-300 text-xs font-semibold text-red-800 min-h-touch"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )
          )}
        </div>

        {/* Past Challenges Archive */}
        {pastChallenges.length > 0 && (
          <div className="mt-4 bg-white rounded-2xl border border-card-border p-4 shadow-2xs space-y-2.5">
            <h2 className="font-heading font-bold text-base text-ink">
              Past Challenges
            </h2>
            <div className="divide-y divide-[#F1F5F9]">
              {pastChallenges.map((ch) => {
                const status = getChallengeLifecycleStatus(
                  ch.start_date,
                  todayAppDate,
                  ch.length_days
                );
                return (
                  <div key={ch.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink truncate">{ch.name}</p>
                      <p className="text-xs text-ink-muted">
                        {ch.length_days} days · Started {ch.start_date}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-ink-muted shrink-0">
                      {status.isCompleted ? 'Completed' : 'Archived'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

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

        {/* Password Update Card */}
        <form
          onSubmit={handleUpdatePassword}
          className="mt-4 bg-white rounded-2xl border border-card-border p-4 shadow-2xs space-y-3"
        >
          <h2 className="font-heading font-bold text-base text-ink">
            Password &amp; Security
          </h2>
          <div>
            <label
              htmlFor="new-password"
              className="block text-xs font-semibold text-ink-muted mb-1"
            >
              New password
            </label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              minLength={8}
              className="w-full h-[46px] px-3.5 rounded-[12px] bg-frost border border-[#CBD5E1] text-sm text-ink focus:border-accent focus:ring-1 focus:ring-accent outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="confirm-password"
              className="block text-xs font-semibold text-ink-muted mb-1"
            >
              Confirm new password
            </label>
            <input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat password"
              minLength={8}
              className="w-full h-[46px] px-3.5 rounded-[12px] bg-frost border border-[#CBD5E1] text-sm text-ink focus:border-accent focus:ring-1 focus:ring-accent outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={updatingPassword || !newPassword || !confirmPassword}
            className="w-full h-[46px] rounded-[12px] bg-ink text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-50 min-h-touch"
          >
            {updatingPassword ? 'Updating...' : 'Update password'}
          </button>
        </form>

        {/* Danger Zone: Delete Account */}
        <div className="mt-4 bg-white rounded-2xl border border-card-border p-4 shadow-2xs space-y-3">
          {!showDeleteAccount ? (
            <button
              type="button"
              onClick={() => setShowDeleteAccount(true)}
              className="w-full h-[44px] rounded-[12px] text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors min-h-touch"
            >
              Delete account
            </button>
          ) : (
            <div className="space-y-2.5">
              <p className="text-xs text-red-700 leading-snug">
                This permanently removes your account, challenges, checks, and squad memberships. Type <strong>DELETE</strong> to confirm:
              </p>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="Type DELETE"
                aria-label="Type DELETE to confirm account deletion"
                className="w-full h-[44px] px-3 rounded-[10px] bg-red-50 border border-red-200 text-sm text-ink outline-none focus:border-red-500"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDeleteAccount}
                  disabled={deletingAccount}
                  className="flex-1 h-[44px] rounded-[10px] bg-red-600 text-white font-semibold text-xs min-h-touch disabled:opacity-50"
                >
                  {deletingAccount ? 'Deleting...' : 'Confirm delete account'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteAccount(false);
                    setDeleteConfirmText('');
                  }}
                  className="h-[44px] px-3 rounded-[10px] border border-card-border text-xs font-semibold text-ink-muted min-h-touch"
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

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex-1 flex items-center justify-center min-h-screen bg-frost">
          <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin" />
        </div>
      }
    >
      <SettingsContent />
    </Suspense>
  );
}
