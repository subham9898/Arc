'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { BottomNav } from '@/components/BottomNav';
import { Logo } from '@/components/Logo';
import { SquadSkeleton } from '@/components/Skeletons';
import { ErrorMessage } from '@/components/ErrorMessage';
import { EmptyState } from '@/components/EmptyState';
import { getCurrentAppDate } from '@/lib/challengeLogic';

interface SquadMemberProgress {
  user_id: string;
  username: string;
  display_name: string;
  is_you: boolean;
  tasks_done_today: number;
  tasks_total_today: number;
  is_today_complete: boolean;
  consistency_percent: number;
  nudged_today: boolean;
}

interface SquadInfo {
  id: string;
  name: string;
  invite_code: string;
}

export default function SquadPage() {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [squad, setSquad] = useState<SquadInfo | null>(null);
  const [members, setMembers] = useState<SquadMemberProgress[]>([]);
  const [copyToast, setCopyToast] = useState(false);
  const [nudgeLoadingId, setNudgeLoadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadSquadData = useCallback(async () => {
    setLoadError(null);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        router.replace('/login');
        return;
      }

      setUserId(user.id);

      // 1. Find user's squad
      const { data: memberRows, error: memberError } = await supabase
        .from('squad_members')
        .select('squad_id, squads(id, name, invite_code)')
        .eq('user_id', user.id)
        .limit(1);

      if (memberError) {
        console.error('Member query error:', memberError.message);
      }

      let currentSquad: SquadInfo | null = null;

      if (memberRows && memberRows.length > 0 && memberRows[0].squads) {
        const sq = Array.isArray(memberRows[0].squads)
          ? memberRows[0].squads[0]
          : memberRows[0].squads;
        currentSquad = {
          id: sq.id,
          name: sq.name,
          invite_code: sq.invite_code,
        };
      } else {
        const { data: ownedSquads } = await supabase
          .from('squads')
          .select('id, name, invite_code')
          .eq('owner_id', user.id)
          .limit(1);

        if (ownedSquads && ownedSquads.length > 0) {
          currentSquad = ownedSquads[0];
          await supabase
            .from('squad_members')
            .upsert({ squad_id: currentSquad.id, user_id: user.id });
        }
      }

      setSquad(currentSquad);

      if (currentSquad) {
        // 2. Fetch aggregate data from secure database RPC function
        const { data: progressData, error: progressError } = await supabase.rpc(
          'get_squad_progress',
          { p_squad_id: currentSquad.id }
        );

        if (progressError) {
          throw progressError;
        } else if (progressData) {
          setMembers(progressData);
        }
      }
    } catch (err: unknown) {
      console.error('Squad load error:', err);
      setLoadError('Unable to load squad. Please check your connection.');
    } finally {
      setLoading(false);
    }
  }, [router, supabase]);

  useEffect(() => {
    loadSquadData();
  }, [loadSquadData]);

  // Handle Create or Reuse Squad for Invite Link
  const handleCopyInviteLink = async () => {
    try {
      let activeSquad = squad;

      if (!activeSquad && userId) {
        const { data: newSquad, error } = await supabase
          .from('squads')
          .insert({
            name: 'Squad',
            owner_id: userId,
          })
          .select('id, name, invite_code')
          .single();

        if (error) throw error;

        await supabase
          .from('squad_members')
          .insert({ squad_id: newSquad.id, user_id: userId });

        activeSquad = newSquad;
        setSquad(newSquad);
        loadSquadData();
      }

      if (!activeSquad) return;

      const origin = window.location.origin;
      const inviteUrl = `${origin}/join/${activeSquad.invite_code}`;

      await navigator.clipboard.writeText(inviteUrl);
      setCopyToast(true);
      setTimeout(() => setCopyToast(false), 3000);
    } catch (err: unknown) {
      console.error('Copy link failed:', err);
      setActionError('Could not copy invite link. Please try again.');
    }
  };

  // Handle Nudge Action
  const handleNudge = async (targetUserId: string) => {
    if (!userId) return;

    setNudgeLoadingId(targetUserId);
    setActionError(null);

    // Optimistic update
    setMembers((prev) =>
      prev.map((m) =>
        m.user_id === targetUserId ? { ...m, nudged_today: true } : m
      )
    );

    try {
      const todayDate = getCurrentAppDate(new Date());

      const { error } = await supabase.from('nudges').insert({
        from_user: userId,
        to_user: targetUserId,
        date: todayDate,
      });

      if (error) {
        setMembers((prev) =>
          prev.map((m) =>
            m.user_id === targetUserId ? { ...m, nudged_today: false } : m
          )
        );
        throw error;
      }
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
      <div className="flex-1 flex flex-col justify-center px-4 sm:px-5 min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
        <ErrorMessage message={loadError} onRetry={loadSquadData} />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col justify-between min-h-screen bg-frost max-w-mobile mx-auto w-full pb-[88px]">
      {/* Header */}
      <header className="px-4 sm:px-5 pt-6 pb-2">
        <Logo size="sm" showText={true} />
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
        {copyToast && (
          <div
            role="status"
            className="mt-4 p-3 rounded-[12px] bg-accent-tint border border-accent/20 text-xs font-semibold text-accent flex items-center gap-2 animate-in fade-in"
          >
            <svg
              className="w-4 h-4 stroke-current"
              viewBox="0 0 24 24"
              fill="none"
              strokeWidth="2.5"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>Invite link copied to clipboard! Share it with your friends.</span>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-[12px] bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2"
          >
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="font-semibold hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Squad Members Card or Empty State */}
        {!squad ? (
          <div className="mt-6">
            <EmptyState
              title="No squad yet"
              description="A squad is a small group of up to 8 friends. Compare daily consistency, nudge each other, and stay accountable."
              actionText="Create squad & copy invite link"
              onAction={handleCopyInviteLink}
            />
          </div>
        ) : (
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
                      {/* Rank Number */}
                      <span className="w-4 text-center font-heading font-medium text-ink-muted text-sm shrink-0">
                        {rankNumber}
                      </span>

                      {/* Initial Avatar */}
                      <div className="w-10 h-10 rounded-full bg-accent-tint text-accent font-bold text-sm flex items-center justify-center shrink-0">
                        {initial}
                      </div>

                      {/* Name & Status */}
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

                    {/* Right: Nudge Button and Consistency % */}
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

                      {/* Consistency % */}
                      <span className="font-heading font-bold text-lg sm:text-xl text-ink min-w-[44px] text-right">
                        {member.consistency_percent}%
                      </span>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="p-6 text-center text-ink-muted text-sm">
                No members in this squad yet. Click &quot;Copy invite link&quot; below to invite friends.
              </div>
            )}
          </div>
        )}

        {/* Copy Invite Link Button & Privacy Note */}
        <div className="mt-5 space-y-3">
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
            <p>
              Friends see your completion %, never your task names.
            </p>
          </div>
        </div>
      </main>

      {/* Bottom Navigation */}
      <BottomNav />
    </div>
  );
}
