'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';
import { SquadSkeleton } from '@/components/Skeletons';
import { ErrorMessage } from '@/components/ErrorMessage';
import { EmptyState } from '@/components/EmptyState';
import { getCurrentAppDate } from '@/lib/challengeLogic';
import {
  getCachedAuthUser,
  getSquadCache,
  setSquadCache,
  isCacheFresh,
  type SquadInfoCache,
  type SquadMemberCache,
} from '@/lib/appCache';
import {
  fetchActiveSquadForUser,
  createOrGetSquad,
  joinSquadByCode,
  leaveSquad,
  copyTextWithFallback,
} from '@/lib/squadService';

export default function SquadPage() {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [squad, setSquad] = useState<SquadInfoCache | null>(null);
  const [members, setMembers] = useState<SquadMemberCache[]>([]);
  const [userTimezone, setUserTimezone] = useState<string>('UTC');
  const [rolloverHour, setRolloverHour] = useState<number>(4);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [nudgeLoadingId, setNudgeLoadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Join-by-code state
  const [joinInput, setJoinInput] = useState('');
  const [joining, setJoining] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [showJoinForm, setShowJoinForm] = useState(false);

  const inFlightRef = useRef<Promise<void> | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  const loadSquadData = useCallback(
    async (options?: { force?: boolean }) => {
      const force = options?.force ?? false;
      setLoadError(null);

      // Deduplicate simultaneous calls
      if (inFlightRef.current && !force) {
        return inFlightRef.current;
      }

      const task = (async () => {
        // Hydrate immediately from cache for instant tab switches
        const existingCache = getSquadCache();
        if (existingCache) {
          setUserId(existingCache.userId);
          setSquad(existingCache.squad);
          setMembers(existingCache.members);
          setUserTimezone(existingCache.timezone);
          setRolloverHour(existingCache.rolloverHour);
          setLoading(false);

          // Skip network refetch if cache is still fresh and not forced
          if (!force && isCacheFresh(existingCache.fetchedAt)) {
            return;
          }
        }

        if (force) setRefreshing(true);

        try {
          const user = await getCachedAuthUser(supabase);
          if (!user) {
            router.replace('/login');
            return;
          }

          setUserId(user.id);

          // Re-check user-scoped cache
          const userCache = getSquadCache(user.id);
          if (userCache && !force && isCacheFresh(userCache.fetchedAt)) {
            setSquad(userCache.squad);
            setMembers(userCache.members);
            setUserTimezone(userCache.timezone);
            setRolloverHour(userCache.rolloverHour);
            setLoading(false);
            return;
          }

          // Fetch profile timezone/rollover and active squad in parallel
          const [profileRes, currentSquad] = await Promise.all([
            supabase
              .from('profiles')
              .select('timezone, day_rollover_hour')
              .eq('id', user.id)
              .maybeSingle(),
            fetchActiveSquadForUser(supabase, user),
          ]);

          const tz =
            profileRes.data?.timezone ||
            (typeof Intl !== 'undefined'
              ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
              : 'UTC');
          const rHour = profileRes.data?.day_rollover_hour ?? 4;
          setUserTimezone(tz);
          setRolloverHour(rHour);

          setSquad(currentSquad);

          let progressMembers: SquadMemberCache[] = [];

          if (currentSquad) {
            const { data: progressData, error: progressError } = await supabase.rpc(
              'get_squad_progress',
              { p_squad_id: currentSquad.id }
            );

            if (progressError) {
              throw progressError;
            }
            if (progressData) {
              progressMembers = progressData as SquadMemberCache[];
            }
          }

          setMembers(progressMembers);
          setSquadCache({
            userId: user.id,
            squad: currentSquad,
            members: progressMembers,
            timezone: tz,
            rolloverHour: rHour,
          });
        } catch (err: unknown) {
          console.error('Squad load error:', err);
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'Unable to load squad. Please check your connection.';
          if (!getSquadCache()) {
            setLoadError(msg);
          } else {
            setActionError(msg);
          }
        } finally {
          setLoading(false);
          setRefreshing(false);
          inFlightRef.current = null;
        }
      })();

      inFlightRef.current = task;
      return task;
    },
    [router, supabase]
  );

  useEffect(() => {
    loadSquadData();
  }, [loadSquadData]);

  // Create or Reuse Squad & Copy Invite Link
  const handleCopyInviteLink = async () => {
    setActionError(null);
    try {
      const user = await getCachedAuthUser(supabase);
      if (!user) {
        router.replace('/login');
        return;
      }

      let activeSquad = squad;
      if (!activeSquad) {
        activeSquad = await createOrGetSquad(supabase, user);
        setSquad(activeSquad);
        await loadSquadData({ force: true });
      }

      const inviteUrl = `${window.location.origin}/join/${activeSquad.invite_code}`;
      const copied = await copyTextWithFallback(inviteUrl);

      if (copied) {
        showToast('Invite link copied! Share it with your friends.');
      } else {
        showToast(`Invite code: ${activeSquad.invite_code}`);
      }
    } catch (err: unknown) {
      console.error('Copy link failed:', err);
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not create or copy invite link. Please try again.';
      setActionError(msg);
    }
  };

  // Native Web Share sheet when supported
  const handleShareInvite = async () => {
    if (!squad) return;
    const inviteUrl = `${window.location.origin}/join/${squad.invite_code}`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'Join my Arc Squad',
          text: `Join my Arc squad with code ${squad.invite_code}:`,
          url: inviteUrl,
        });
        return;
      } catch {
        // User cancelled or share unsupported; fall back to copy
      }
    }
    handleCopyInviteLink();
  };

  // Join a friend's squad by code or URL directly inside /squad
  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinInput.trim()) return;

    setJoining(true);
    setActionError(null);

    try {
      const user = await getCachedAuthUser(supabase);
      if (!user) {
        router.replace('/login');
        return;
      }

      const joined = await joinSquadByCode(supabase, user, joinInput);
      setJoinInput('');
      setShowJoinForm(false);
      setSquad(joined);
      showToast(`Joined ${joined.name}!`);
      await loadSquadData({ force: true });
    } catch (err: unknown) {
      console.error('Join squad failed:', err);
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not join squad. Check the invite code and try again.';
      setActionError(msg);
    } finally {
      setJoining(false);
    }
  };

  // Leave current squad
  const handleLeaveSquad = async () => {
    if (!squad || !userId) return;
    setLeaving(true);
    setActionError(null);
    try {
      const user = await getCachedAuthUser(supabase);
      if (!user) return;
      await leaveSquad(supabase, user, squad.id);
      setSquad(null);
      setMembers([]);
      showToast('You left the squad.');
      await loadSquadData({ force: true });
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message ? err.message : 'Could not leave squad.';
      setActionError(msg);
    } finally {
      setLeaving(false);
    }
  };

  // Handle Nudge Action
  const handleNudge = async (targetUserId: string) => {
    if (!userId) return;

    setNudgeLoadingId(targetUserId);
    setActionError(null);

    // Optimistic update
    const updatedMembers = members.map((m) =>
      m.user_id === targetUserId ? { ...m, nudged_today: true } : m
    );
    setMembers(updatedMembers);

    try {
      const todayDate = getCurrentAppDate(new Date(), rolloverHour, userTimezone);

      const { error } = await supabase.from('nudges').insert({
        from_user: userId,
        to_user: targetUserId,
        date: todayDate,
      });

      if (error) {
        setMembers(members);
        throw error;
      }

      if (squad) {
        setSquadCache({
          userId,
          squad,
          members: updatedMembers,
          timezone: userTimezone,
          rolloverHour,
        });
      }

      // Best-effort Web Push notification to the friend
      fetch('/api/push/nudge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toUserId: targetUserId, date: todayDate }),
      }).catch(() => {});
    } catch (err: unknown) {
      console.error('Nudge error:', err);
      setActionError('Failed to send nudge. You can only nudge a friend once per day.');
    } finally {
      setNudgeLoadingId(null);
    }
  };

  // Dynamic ranking headline
  const rankHeadline = React.useMemo(() => {
    if (!members || members.length === 0) return null;

    const yourIndex = members.findIndex((m) => m.is_you);
    if (yourIndex === -1) return null;

    const rank = yourIndex + 1;
    const rankSuffix =
      rank === 1 ? '1st' : rank === 2 ? '2nd' : rank === 3 ? '3rd' : `${rank}th`;

    if (rank === 1) {
      if (members.length === 1) {
        return 'You are the only member in this squad. Invite friends!';
      }
      return 'You are 1st! Leading the squad.';
    }

    const leader = members[0];
    const diff = leader.consistency_percent - members[yourIndex].consistency_percent;

    return `You are ${rankSuffix}, ${Math.max(0, diff)}% behind ${leader.display_name}.`;
  }, [members]);

  if (loading) {
    return <SquadSkeleton />;
  }

  if (loadError) {
    return (
      <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
        <div className="flex-1 flex flex-col justify-center px-4 sm:px-5">
          <ErrorMessage message={loadError} onRetry={() => loadSquadData({ force: true })} />
        </div>
        <BottomNav />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
      {/* Header */}
      <header className="px-4 sm:px-5 pt-6 pb-2 flex items-center justify-between">
        <Logo size="sm" showText={true} />
        <button
          type="button"
          onClick={() => loadSquadData({ force: true })}
          disabled={refreshing}
          aria-label="Refresh squad progress"
          className="text-xs font-semibold text-ink-muted hover:text-ink px-3 py-2 rounded-lg border border-card-border bg-white hover:bg-slate-50 transition-colors min-h-touch flex items-center gap-1.5 shadow-2xs disabled:opacity-60"
        >
          <svg
            className={`w-3.5 h-3.5 stroke-current ${refreshing ? 'animate-spin' : ''}`}
            viewBox="0 0 24 24"
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          <span>{refreshing ? 'Syncing' : 'Refresh'}</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 px-4 sm:px-5 pt-3">
        {/* Title */}
        <h1 className="font-heading font-bold text-[30px] sm:text-[34px] leading-tight text-ink">
          Squad
        </h1>

        {/* Subheadings */}
        {rankHeadline && (
          <p className="mt-1 text-sm sm:text-[15px] font-medium text-ink">
            {rankHeadline}
          </p>
        )}
        <p className="mt-0.5 text-xs text-ink-muted">
          Ranked by tasks completed, so late joiners compete fairly.
        </p>

        {/* Toast / Action Error alerts */}
        {toastMsg && (
          <div
            role="status"
            className="mt-4 p-3 rounded-[12px] bg-accent-tint border border-accent/20 text-xs font-semibold text-accent flex items-center gap-2 animate-in fade-in"
          >
            <svg
              className="w-4 h-4 stroke-current shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              strokeWidth="2.5"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>{toastMsg}</span>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-[12px] bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2"
          >
            <span className="break-words">{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Squad Members Card or Empty State */}
        {!squad ? (
          <div className="mt-6 space-y-4">
            <EmptyState
              title="No squad yet"
              description="A squad is a small group of up to 8 friends. Compare daily consistency, nudge each other, and stay accountable."
              actionText="Create squad & copy invite link"
              onAction={handleCopyInviteLink}
            />

            {/* Join a Friend's Squad Form */}
            <form
              onSubmit={handleJoinByCode}
              className="bg-white rounded-2xl border border-card-border p-4 shadow-2xs space-y-3"
            >
              <label
                htmlFor="join-code-empty"
                className="block font-heading font-bold text-sm text-ink"
              >
                Have a friend&apos;s invite code or link?
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="join-code-empty"
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="Paste invite code or link"
                  className="flex-1 min-w-0 h-[44px] px-3.5 rounded-[12px] bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none"
                />
                <button
                  type="submit"
                  disabled={joining || !joinInput.trim()}
                  className="h-[44px] px-4 rounded-[12px] bg-ink text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-50 min-h-touch shrink-0"
                >
                  {joining ? 'Joining...' : 'Join'}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <>
            <div className="mt-5 bg-white rounded-2xl border border-card-border overflow-hidden shadow-2xs divide-y divide-[#F1F5F9]">
              {members.length > 0 ? (
                members.map((member, idx) => {
                  const rankNumber = idx + 1;
                  const initial = (
                    member.is_you ? 'Y' : (member.display_name || 'M')[0]
                  ).toUpperCase();

                  return (
                    <div
                      key={member.user_id}
                      className={`px-3.5 sm:px-4 py-3.5 flex items-center justify-between min-h-[64px] transition-colors ${
                        member.is_you ? 'bg-slate-50/50' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
                        <span className="w-4 text-center font-heading font-medium text-ink-muted text-sm shrink-0">
                          {rankNumber}
                        </span>

                        <div className="w-10 h-10 rounded-full bg-accent-tint text-accent font-bold text-sm flex items-center justify-center shrink-0">
                          {initial}
                        </div>

                        <div className="min-w-0">
                          <p className="font-heading font-bold text-sm sm:text-base text-ink truncate leading-tight">
                            {member.is_you ? 'You' : member.display_name}
                          </p>
                          <p className="text-xs text-ink-muted mt-0.5 truncate">
                            {member.is_today_complete
                              ? 'Done today'
                              : `${member.tasks_done_today} of ${member.tasks_total_today} today`}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                        {!member.is_you && !member.is_today_complete && (
                          <button
                            type="button"
                            aria-label={`Nudge ${member.display_name}`}
                            disabled={member.nudged_today || nudgeLoadingId === member.user_id}
                            onClick={() => handleNudge(member.user_id)}
                            className={`text-xs font-semibold px-2.5 sm:px-3 py-1.5 rounded-[10px] flex items-center gap-1.5 transition-all min-h-touch focus-visible:ring-2 focus-visible:ring-accent ${
                              member.nudged_today
                                ? 'bg-slate-100 text-ink-muted cursor-default'
                                : 'bg-white border border-[#CBD5E1] text-accent hover:bg-slate-50 active:scale-95 shadow-2xs'
                            }`}
                          >
                            <svg
                              className="w-3.5 h-3.5 stroke-current"
                              viewBox="0 0 24 24"
                              fill="none"
                              strokeWidth="2"
                            >
                              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                            </svg>
                            <span>{member.nudged_today ? 'Nudged' : 'Nudge'}</span>
                          </button>
                        )}

                        <span className="font-heading font-bold text-lg sm:text-xl text-ink min-w-[44px] text-right">
                          {member.consistency_percent}%
                        </span>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="p-6 text-center text-ink-muted text-sm">
                  No members in this squad yet. Share your invite code below to invite friends.
                </div>
              )}
            </div>

            {/* Invite Code Pill & Share Actions */}
            <div className="mt-4 bg-white rounded-2xl border border-card-border p-3.5 shadow-2xs flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Squad invite code
                </p>
                <p className="font-heading font-bold text-base text-ink tracking-wider mt-0.5 select-all">
                  {squad.invite_code}
                </p>
              </div>
              <button
                type="button"
                onClick={handleShareInvite}
                className="px-3.5 py-2 rounded-xl bg-accent-tint text-accent font-semibold text-xs hover:bg-blue-100 transition-colors min-h-touch shrink-0"
              >
                Share code
              </button>
            </div>

            {/* Copy Invite Link Button & Secondary Join/Leave Controls */}
            <div className="mt-4 space-y-3">
              <button
                type="button"
                onClick={handleCopyInviteLink}
                aria-label="Copy squad invite link to clipboard"
                className="w-full h-[52px] rounded-[14px] bg-accent hover:bg-accent-hover text-white font-semibold text-base flex items-center justify-center gap-2 transition-colors active:scale-[0.99] shadow-xs min-h-touch focus-visible:ring-2 focus-visible:ring-accent"
              >
                <svg
                  className="w-4 h-4 stroke-white"
                  viewBox="0 0 24 24"
                  fill="none"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
                <span>Copy invite link</span>
              </button>

              {/* Toggle Join another squad / Leave */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowJoinForm((prev) => !prev)}
                  className="text-xs font-semibold text-accent hover:underline min-h-touch px-1"
                >
                  {showJoinForm ? 'Hide invite code box' : 'Join a different squad by code'}
                </button>
                <button
                  type="button"
                  onClick={handleLeaveSquad}
                  disabled={leaving}
                  className="text-xs font-semibold text-ink-muted hover:text-red-600 min-h-touch px-1 disabled:opacity-50"
                >
                  {leaving ? 'Leaving...' : 'Leave squad'}
                </button>
              </div>

              {showJoinForm && (
                <form
                  onSubmit={handleJoinByCode}
                  className="bg-white rounded-2xl border border-card-border p-3.5 shadow-2xs flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="Paste friend's code or link"
                    aria-label="Friend invite code or link"
                    className="flex-1 min-w-0 h-[44px] px-3 rounded-[12px] bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none"
                  />
                  <button
                    type="submit"
                    disabled={joining || !joinInput.trim()}
                    className="h-[44px] px-4 rounded-[12px] bg-ink text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-50 min-h-touch shrink-0"
                  >
                    {joining ? 'Joining...' : 'Join'}
                  </button>
                </form>
              )}

              {/* Privacy Note */}
              <div className="flex items-center gap-2 pt-1 text-xs text-ink-muted justify-center">
                <svg
                  className="w-3.5 h-3.5 text-ink-muted shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                <p>Friends see your completion %, never your task names.</p>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Bottom Navigation */}
      <BottomNav />
    </div>
  );
}
