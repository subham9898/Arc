'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { createClient } from '@/utils/supabase/client';

interface SquadMemberProgress {
  user_id: string;
  username: string;
  display_name: string;
  is_you: boolean;
  tasks_done_today: number;
  tasks_total_today: number;
  is_today_complete: boolean;
  consistency_percent: number;
}

interface SquadStripProps {
  squadId: string | null;
}

export const SquadStrip: React.FC<SquadStripProps> = ({ squadId }) => {
  const supabase = createClient();
  const [members, setMembers] = useState<SquadMemberProgress[]>([]);
  const [loading, setLoading] = useState(true);

  // Fetch squad progress via the secure aggregate RPC function
  const fetchProgress = useCallback(async () => {
    if (!squadId) {
      setLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase.rpc('get_squad_progress', {
        p_squad_id: squadId,
      });

      if (error) {
        console.error('Error loading squad strip progress:', error.message);
      } else if (data) {
        setMembers(data);
      }
    } catch (err: unknown) {
      console.error('Squad strip fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [squadId, supabase]);

  useEffect(() => {
    fetchProgress();

    if (!squadId) return;

    // Realtime subscription: updates live whenever task_checks change
    const channel = supabase
      .channel(`squad-strip-${squadId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'task_checks',
        },
        () => {
          fetchProgress();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [squadId, fetchProgress, supabase]);

  if (loading || !squadId || members.length === 0) {
    return null;
  }

  const completedTodayCount = members.filter((m) => m.is_today_complete).length;
  const totalSquadCount = members.length;

  return (
    <div className="mt-4 bg-white rounded-2xl border border-card-border p-4 shadow-2xs">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-heading font-semibold text-base text-ink">
          Squad today
        </h3>
        <span className="text-xs sm:text-sm text-ink-muted font-normal">
          {completedTodayCount === 0
            ? `0 of ${totalSquadCount} done · First to finish?`
            : `${completedTodayCount} of ${totalSquadCount} done`}
        </span>
      </div>

      {/* Horizontal Avatars List */}
      <div className="flex items-center justify-around gap-2 pt-1 overflow-x-auto">
        {members.map((member) => {
          const initial = (
            member.is_you ? 'Y' : (member.display_name || 'M')[0]
          ).toUpperCase();

          const ratio =
            member.tasks_total_today > 0
              ? Math.min(1, member.tasks_done_today / member.tasks_total_today)
              : 0;

          // SVG circular progress ring calculations
          const radius = 22;
          const circumference = 2 * Math.PI * radius;
          const strokeDashoffset = circumference - ratio * circumference;

          return (
            <div
              key={member.user_id}
              className="flex flex-col items-center gap-1.5 shrink-0"
              title={`${member.display_name}: ${member.tasks_done_today}/${member.tasks_total_today} done today`}
            >
              {/* Progress Ring with Avatar inside */}
              <div className="relative w-12 h-12 flex items-center justify-center">
                <svg
                  className="w-12 h-12 -rotate-90"
                  viewBox="0 0 52 52"
                >
                  {/* Background Track */}
                  <circle
                    cx="26"
                    cy="26"
                    r={radius}
                    fill="none"
                    stroke="#DDE4EC"
                    strokeWidth="3"
                  />
                  {/* Progress Arc */}
                  {ratio > 0 && (
                    <circle
                      cx="26"
                      cy="26"
                      r={radius}
                      fill="none"
                      stroke="#2358D8"
                      strokeWidth="3.5"
                      strokeDasharray={circumference}
                      strokeDashoffset={strokeDashoffset}
                      strokeLinecap="round"
                      className="transition-all duration-500 ease-out"
                    />
                  )}
                </svg>

                {/* Inner Initial Avatar */}
                <div
                  className={`absolute inset-1.5 rounded-full flex items-center justify-center font-heading font-bold text-sm ${
                    member.is_today_complete
                      ? 'bg-accent text-white'
                      : 'bg-[#E8EFFD] text-accent'
                  }`}
                >
                  {initial}
                </div>
              </div>

              {/* Name */}
              <span className="text-xs font-medium text-ink truncate max-w-[56px] text-center">
                {member.is_you ? 'You' : member.display_name}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
