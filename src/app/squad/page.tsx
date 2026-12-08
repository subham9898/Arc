'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';
import { Avatar } from '@/components/Avatar';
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
  fetchUserSquads,
  createOrGetSquad,
  joinSquadByCode,
  leaveSquad,
  switchActiveSquad,
  renameSquad,
  regenerateInviteCode,
  removeSquadMember,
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
  const [allSquads, setAllSquads] = useState<SquadInfoCache[]>([]);
  const [members, setMembers] = useState<SquadMemberCache[]>([]);
  const [userTimezone, setUserTimezone] = useState<string>('UTC');
  const [rolloverHour, setRolloverHour] = useState<number>(4);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [nudgeLoadingId, setNudgeLoadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Friend Profile Subwindow state
  const [selectedMemberIndex, setSelectedMemberIndex] = useState<number | null>(null);

  // Create / Rename / Join state
  const [newSquadName, setNewSquadName] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameInput, setRenameInput] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [rotatingCode, setRotatingCode] = useState(false);
  const [removingUserId, setRemovingUserId] = useState<string | null>(null);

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

      if (inFlightRef.current && !force) {
        return inFlightRef.current;
      }

      const task = (async () => {
        const existingCache = getSquadCache();
        if (existingCache) {
          setUserId(existingCache.userId);
          setSquad(existingCache.squad);
          setAllSquads(existingCache.allSquads || (existingCache.squad ? [existingCache.squad] : []));
          setMembers(existingCache.members);
          setUserTimezone(existingCache.timezone);
          setRolloverHour(existingCache.rolloverHour);
          setLoading(false);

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

          const userCache = getSquadCache(user.id);
          if (userCache && !force && isCacheFresh(userCache.fetchedAt)) {
            setSquad(userCache.squad);
            setAllSquads(userCache.allSquads || (userCache.squad ? [userCache.squad] : []));
            setMembers(userCache.members);
            setUserTimezone(userCache.timezone);
            setRolloverHour(userCache.rolloverHour);
            setLoading(false);
            return;
          }

          const [profileRes, squadsList] = await Promise.all([
            supabase
              .from('profiles')
              .select('timezone, day_rollover_hour')
              .eq('id', user.id)
              .maybeSingle(),
            fetchUserSquads(supabase, user),
          ]);

          const tz =
            profileRes.data?.timezone ||
            (typeof Intl !== 'undefined'
              ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
              : 'UTC');
          const rHour = profileRes.data?.day_rollover_hour ?? 4;
          setUserTimezone(tz);
          setRolloverHour(rHour);

          const currentSquad = squadsList[0] ?? null;
          setAllSquads(squadsList);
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
            allSquads: squadsList,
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
        activeSquad = await createOrGetSquad(supabase, user, newSquadName || 'Squad');
        setSquad(activeSquad);
        setNewSquadName('');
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

  const handleShareInvite = async () => {
    if (!squad) return;
    const inviteUrl = `${window.location.origin}/join/${squad.invite_code}`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `Join ${squad.name} on Arc`,
          text: `Join ${squad.name} on Arc with code ${squad.invite_code}:`,
          url: inviteUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    handleCopyInviteLink();
  };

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

  const handleSwitchSquad = async (targetSquadId: string) => {
    if (!squad || squad.id === targetSquadId) return;
    setActionError(null);
    setSelectedMemberIndex(null);
    try {
      const user = await getCachedAuthUser(supabase);
      if (!user) return;
      await switchActiveSquad(supabase, user, targetSquadId);
      await loadSquadData({ force: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not switch squad.';
      setActionError(msg);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!squad || !renameInput.trim()) return;
    setSavingRename(true);
    setActionError(null);

    try {
      const user = await getCachedAuthUser(supabase);
      if (!user) return;
      const updated = await renameSquad(supabase, user, squad.id, renameInput);
      setSquad(updated);
      setIsRenaming(false);
      showToast('Squad name updated.');
      await loadSquadData({ force: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not rename squad.';
      setActionError(msg);
    } finally {
      setSavingRename(false);
    }
  };

  const handleRotateInvite = async () => {
    if (!squad) return;
    setRotatingCode(true);
    setActionError(null);

    try {
      const user = await getCachedAuthUser(supabase);
      if (!user) return;
      const updated = await regenerateInviteCode(supabase, user, squad.id);
      setSquad(updated);
      showToast('New invite code generated.');
      await loadSquadData({ force: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not rotate invite code.';
      setActionError(msg);
    } finally {
      setRotatingCode(false);
    }
  };

  const handleRemoveMember = async (targetUserId: string, displayName: string) => {
    if (!squad) return;
    setRemovingUserId(targetUserId);
    setActionError(null);

    try {
      await removeSquadMember(supabase, squad.id, targetUserId);
      setSelectedMemberIndex(null);
      showToast(`Removed ${displayName} from ${squad.name}.`);
      await loadSquadData({ force: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not remove member.';
      setActionError(msg);
    } finally {
      setRemovingUserId(null);
    }
  };

  const handleLeaveSquad = async () => {
    if (!squad || !userId) return;
    setLeaving(true);
    setActionError(null);
    try {
      const user = await getCachedAuthUser(supabase);
      if (!user) return;
      await leaveSquad(supabase, user, squad.id);
      setSelectedMemberIndex(null);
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

  const handleNudge = async (targetUserId: string) => {
    if (!userId) return;

    setNudgeLoadingId(targetUserId);
    setActionError(null);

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
          allSquads,
          members: updatedMembers,
          timezone: userTimezone,
          rolloverHour,
        });
      }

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

  const isOwner = Boolean(squad && userId && squad.owner_id === userId);
  const selectedMember =
    selectedMemberIndex !== null && members[selectedMemberIndex]
      ? members[selectedMemberIndex]
      : null;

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
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[96px]">
      {/* Header */}
      <header className="px-4 sm:px-5 pt-6 pb-2 flex items-center justify-between">
        <Logo size="sm" showText={true} />
        <button
          type="button"
          onClick={() => loadSquadData({ force: true })}
          disabled={refreshing}
          aria-label="Refresh squad progress"
          className="text-xs font-semibold text-ink-muted hover:text-ink px-3.5 py-2 rounded-full border border-[#E2E8F0] bg-white hover:bg-slate-50 transition-all min-h-touch flex items-center gap-1.5 shadow-2xs disabled:opacity-60"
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
        {/* Multi-Squad Switcher */}
        {allSquads.length > 1 && (
          <div className="mb-3 flex items-center gap-2 overflow-x-auto pb-1">
            {allSquads.map((sq) => {
              const active = sq.id === squad?.id;
              return (
                <button
                  key={sq.id}
                  type="button"
                  onClick={() => handleSwitchSquad(sq.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 transition-all min-h-touch flex items-center ${
                    active
                      ? 'bg-ink text-white shadow-xs'
                      : 'bg-white border border-[#E2E8F0] text-ink-muted hover:text-ink'
                  }`}
                >
                  {sq.name}
                </button>
              );
            })}
          </div>
        )}

        {/* Title + Owner Rename (wrapped properly) */}
        <div className="flex items-start justify-between gap-2">
          {isRenaming && squad ? (
            <form onSubmit={handleRenameSubmit} className="flex-1 flex items-center gap-2">
              <input
                type="text"
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                maxLength={40}
                placeholder="Squad name"
                aria-label="Squad name"
                className="flex-1 min-w-0 h-[44px] px-3 rounded-xl bg-white border border-[#CBD5E1] text-base font-heading font-bold text-ink outline-none focus:border-accent"
                autoFocus
              />
              <button
                type="submit"
                disabled={savingRename || !renameInput.trim()}
                className="h-[44px] px-3.5 rounded-xl bg-accent text-white text-xs font-semibold min-h-touch"
              >
                {savingRename ? 'Saving' : 'Save'}
              </button>
              <button
                type="button"
                onClick={() => setIsRenaming(false)}
                className="h-[44px] px-2.5 rounded-xl border border-card-border bg-white text-xs font-semibold text-ink-muted min-h-touch"
              >
                Cancel
              </button>
            </form>
          ) : (
            <>
              <h1 className="font-heading font-bold text-[30px] sm:text-[34px] leading-tight text-ink break-words min-w-0">
                {squad ? squad.name : 'Squad'}
              </h1>
              {isOwner && squad && (
                <button
                  type="button"
                  onClick={() => {
                    setRenameInput(squad.name);
                    setIsRenaming(true);
                  }}
                  aria-label="Rename squad"
                  className="text-xs font-semibold text-accent hover:underline px-2 py-1 min-h-touch shrink-0"
                >
                  Rename
                </button>
              )}
            </>
          )}
        </div>

        {/* Subheadings (wrapped nicely) */}
        {rankHeadline && (
          <p className="mt-1 text-sm sm:text-[15px] font-medium text-ink leading-snug break-words">
            {rankHeadline}
          </p>
        )}
        <p className="mt-0.5 text-xs text-ink-muted leading-relaxed">
          Tap any friend to view their brief stats. Ranked by tasks done fairly.
        </p>

        {/* Toast / Action Error alerts */}
        {toastMsg && (
          <div
            role="status"
            className="mt-4 p-3 rounded-2xl bg-accent-tint border border-accent/20 text-xs font-semibold text-accent flex items-center gap-2 animate-in fade-in"
          >
            <svg
              className="w-4 h-4 stroke-current shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              strokeWidth="2.5"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span className="break-words">{toastMsg}</span>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2"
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
            <div className="bg-white rounded-[20px] border border-[#E2E8F0] p-4 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)]">
              <label
                htmlFor="new-squad-name"
                className="block font-heading font-bold text-sm text-ink mb-2"
              >
                Name your squad (optional)
              </label>
              <input
                id="new-squad-name"
                type="text"
                value={newSquadName}
                onChange={(e) => setNewSquadName(e.target.value)}
                maxLength={40}
                placeholder="e.g. Winter Crew"
                className="w-full h-[46px] px-3.5 rounded-xl bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none"
              />
            </div>

            <EmptyState
              title="No squad yet"
              description="A squad is a small group of up to 8 friends. Compare daily consistency, nudge each other, and stay accountable."
              actionText="Create squad & copy invite link"
              onAction={handleCopyInviteLink}
            />

            <form
              onSubmit={handleJoinByCode}
              className="bg-white rounded-[20px] border border-[#E2E8F0] p-4 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)] space-y-3"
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
                  className="flex-1 min-w-0 h-[44px] px-3.5 rounded-xl bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none"
                />
                <button
                  type="submit"
                  disabled={joining || !joinInput.trim()}
                  className="h-[44px] px-4 rounded-xl bg-ink text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-50 min-h-touch shrink-0"
                >
                  {joining ? 'Joining...' : 'Join'}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <>
            <div className="mt-5 bg-white rounded-[20px] border border-[#E2E8F0] overflow-hidden shadow-[0_6px_24px_-8px_rgba(15,27,45,0.07)] divide-y divide-[#F1F5F9]">
              {members.length > 0 ? (
                members.map((member, idx) => {
                  const rankNumber = idx + 1;

                  return (
                    <div
                      key={member.user_id}
                      className={`px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2 min-h-[68px] transition-colors ${
                        member.is_you ? 'bg-accent-tint/25' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      {/* Clickable Friend Profile Trigger (wrapped text, zero clipping) */}
                      <button
                        type="button"
                        onClick={() => setSelectedMemberIndex(idx)}
                        aria-label={`View ${member.is_you ? 'your' : member.display_name} metrics`}
                        className="flex-1 min-w-0 flex items-center gap-2.5 sm:gap-3 text-left py-1 min-h-touch rounded-xl focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <span className="w-5 text-center font-heading font-bold text-ink-muted text-xs shrink-0">
                          #{rankNumber}
                        </span>

                        <Avatar
                          avatarUrl={member.avatar_url}
                          name={member.display_name}
                          seed={member.user_id}
                          size="md"
                          highlight={member.is_today_complete}
                        />

                        <div className="min-w-0 flex-1">
                          <p className="font-heading font-bold text-sm sm:text-[15px] text-ink leading-snug break-words">
                            {member.is_you ? `${member.display_name} (You)` : member.display_name}
                          </p>
                          <p className="text-xs text-ink-muted mt-0.5 leading-snug break-words">
                            {member.is_today_complete
                              ? 'Done today ✓'
                              : `${member.tasks_done_today} of ${member.tasks_total_today} today`}
                          </p>
                        </div>
                      </button>

                      {/* Right: Nudge, %, and Owner Remove */}
                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        {!member.is_you && !member.is_today_complete && (
                          <button
                            type="button"
                            aria-label={`Nudge ${member.display_name}`}
                            disabled={member.nudged_today || nudgeLoadingId === member.user_id}
                            onClick={() => handleNudge(member.user_id)}
                            className={`text-xs font-semibold px-2.5 py-1.5 rounded-xl flex items-center gap-1 transition-all min-h-touch focus-visible:ring-2 focus-visible:ring-accent ${
                              member.nudged_today
                                ? 'bg-slate-100 text-ink-muted cursor-default'
                                : 'bg-white border border-[#CBD5E1] text-accent hover:bg-accent-tint/50 active:scale-95 shadow-2xs'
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

                        <button
                          type="button"
                          onClick={() => setSelectedMemberIndex(idx)}
                          aria-label={`Open ${member.display_name} stats`}
                          className="font-heading font-bold text-base sm:text-lg text-ink min-w-[42px] text-right py-2 rounded-lg hover:text-accent transition-colors"
                        >
                          {member.consistency_percent}%
                        </button>

                        {isOwner && !member.is_you && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(member.user_id, member.display_name)}
                            disabled={removingUserId === member.user_id}
                            aria-label={`Remove ${member.display_name} from squad`}
                            title={`Remove ${member.display_name}`}
                            className="w-9 h-11 flex items-center justify-center rounded-xl text-ink-muted hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50"
                          >
                            <svg
                              className="w-4 h-4 stroke-current"
                              viewBox="0 0 24 24"
                              fill="none"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                            >
                              <line x1="18" y1="6" x2="6" y2="18" />
                              <line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                          </button>
                        )}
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

            {/* Invite Code Pill & Owner Rotate + Share Actions */}
            <div className="mt-4 bg-white rounded-[20px] border border-[#E2E8F0] p-4 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)] flex items-center justify-between gap-2 flex-wrap">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Squad invite code
                </p>
                <p className="font-heading font-bold text-base text-ink tracking-wider mt-0.5 select-all break-all">
                  {squad.invite_code}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isOwner && (
                  <button
                    type="button"
                    onClick={handleRotateInvite}
                    disabled={rotatingCode}
                    className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-frost text-ink-muted hover:text-ink font-semibold text-xs transition-colors min-h-touch disabled:opacity-50"
                  >
                    {rotatingCode ? '...' : 'New code'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleShareInvite}
                  className="px-3.5 py-2 rounded-xl bg-accent-tint text-accent font-semibold text-xs hover:bg-blue-100 transition-colors min-h-touch"
                >
                  Share code
                </button>
              </div>
            </div>

            {/* Copy Invite Link Button & Secondary Join/Leave Controls */}
            <div className="mt-4 space-y-3">
              <button
                type="button"
                onClick={handleCopyInviteLink}
                aria-label="Copy squad invite link to clipboard"
                className="w-full h-[52px] rounded-2xl bg-gradient-to-r from-[#2358D8] to-[#2F68F2] hover:from-[#1D4CB8] hover:to-[#2358D8] text-white font-semibold text-base flex items-center justify-center gap-2 transition-all active:scale-[0.99] shadow-[0_8px_20px_-6px_rgba(35,88,216,0.45)] min-h-touch focus-visible:ring-2 focus-visible:ring-accent"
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

              <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowJoinForm((prev) => !prev)}
                  className="text-xs font-semibold text-accent hover:underline min-h-touch px-1"
                >
                  {showJoinForm ? 'Hide invite code box' : 'Join another squad by code'}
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
                  className="bg-white rounded-[20px] border border-[#E2E8F0] p-3.5 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)] flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="Paste friend's code or link"
                    aria-label="Friend invite code or link"
                    className="flex-1 min-w-0 h-[44px] px-3 rounded-xl bg-frost border border-[#CBD5E1] text-sm text-ink placeholder:text-[#94A3B8] focus:border-accent focus:ring-1 focus:ring-accent outline-none"
                  />
                  <button
                    type="submit"
                    disabled={joining || !joinInput.trim()}
                    className="h-[44px] px-4 rounded-xl bg-ink text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-50 min-h-touch shrink-0"
                  >
                    {joining ? 'Joining...' : 'Join'}
                  </button>
                </form>
              )}

              <div className="flex items-center gap-2 pt-1 text-xs text-ink-muted justify-center text-center">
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

      {/* Friend Brief Metrics Subwindow / Modal */}
      {selectedMember && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="friend-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink/40 backdrop-blur-[2px] p-4"
          onClick={() => setSelectedMemberIndex(null)}
        >
          <div
            className="w-full max-w-[390px] bg-white rounded-[24px] border border-[#E2E8F0] p-5 shadow-2xl space-y-4 animate-in fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Bar */}
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-accent-tint text-accent">
                Rank #{(selectedMemberIndex ?? 0) + 1} in {squad?.name || 'Squad'}
              </span>
              <button
                type="button"
                onClick={() => setSelectedMemberIndex(null)}
                aria-label="Close member profile"
                className="w-10 h-10 rounded-full hover:bg-slate-100 flex items-center justify-center text-ink-muted hover:text-ink transition-colors"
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

            {/* Avatar & Name */}
            <div className="flex flex-col items-center text-center pt-1">
              <Avatar
                avatarUrl={selectedMember.avatar_url}
                name={selectedMember.display_name}
                seed={selectedMember.user_id}
                size="xl"
                highlight={selectedMember.is_today_complete}
              />
              <h2
                id="friend-modal-title"
                className="mt-3 font-heading font-bold text-xl text-ink break-words max-w-full"
              >
                {selectedMember.is_you ? `${selectedMember.display_name} (You)` : selectedMember.display_name}
              </h2>
              {selectedMember.username && (
                <p className="text-xs text-ink-muted mt-0.5 break-all">
                  @{selectedMember.username}
                </p>
              )}
            </div>

            {/* Brief Metrics Cards */}
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="p-3 rounded-2xl bg-frost border border-[#E2E8F0]/80 text-center">
                <p className="font-heading font-bold text-lg text-ink">
                  {selectedMember.consistency_percent}%
                </p>
                <p className="text-[11px] text-ink-muted mt-0.5">Consistency</p>
              </div>
              <div className="p-3 rounded-2xl bg-frost border border-[#E2E8F0]/80 text-center">
                <p className="font-heading font-bold text-lg text-ink">
                  {selectedMember.tasks_done_today}/{selectedMember.tasks_total_today}
                </p>
                <p className="text-[11px] text-ink-muted mt-0.5">Done today</p>
              </div>
              <div className="p-3 rounded-2xl bg-frost border border-[#E2E8F0]/80 text-center">
                <p className="font-heading font-bold text-lg text-ink">
                  {selectedMember.challenge_length
                    ? `${selectedMember.challenge_day || 1}/${selectedMember.challenge_length}`
                    : '—'}
                </p>
                <p className="text-[11px] text-ink-muted mt-0.5">Arc day</p>
              </div>
            </div>

            {/* Consistency Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>Overall completion</span>
                <span className="font-semibold text-ink">
                  {selectedMember.is_today_complete ? 'Locked in today ✓' : 'In progress today'}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#E5EAF1] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#2358D8] to-[#4C80FA] transition-all duration-300"
                  style={{ width: `${selectedMember.consistency_percent}%` }}
                />
              </div>
            </div>

            {/* Actions */}
            <div className="pt-1 flex items-center gap-2">
              {!selectedMember.is_you && !selectedMember.is_today_complete && (
                <button
                  type="button"
                  disabled={
                    selectedMember.nudged_today || nudgeLoadingId === selectedMember.user_id
                  }
                  onClick={() => handleNudge(selectedMember.user_id)}
                  className={`flex-1 h-[46px] rounded-xl font-semibold text-sm transition-all min-h-touch ${
                    selectedMember.nudged_today
                      ? 'bg-slate-100 text-ink-muted cursor-default'
                      : 'bg-accent hover:bg-accent-hover text-white shadow-xs'
                  }`}
                >
                  {selectedMember.nudged_today ? 'Nudged today ✓' : 'Send friendly nudge'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedMemberIndex(null)}
                className="flex-1 h-[46px] rounded-xl border border-[#E2E8F0] bg-white hover:bg-slate-50 text-ink font-semibold text-sm min-h-touch"
              >
                Close
              </button>
            </div>

            <p className="text-[11px] text-ink-muted text-center">
              Private by design — personal task names stay hidden.
            </p>
          </div>
        </div>
      )}

      <BottomNav />
    </div>
  );
}
