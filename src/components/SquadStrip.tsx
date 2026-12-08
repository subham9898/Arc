'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { createClient } from '@/utils/supabase/client';
import { Avatar } from '@/components/Avatar';
import {
  getSquadStripCache,
  setSquadStripCache,
  isCacheFresh,
  type SquadMemberCache,
} from '@/lib/appCache';

interface SquadStripProps {
  squadId: string | null;
}

export const SquadStrip: React.FC<SquadStripProps> = ({ squadId }) => {
  const supabase = createClient();
  const [members, setMembers] = useState<SquadMemberCache[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchProgress = useCallback(
    async (force = false) => {
      if (!squadId) {
        setMembers([]);
        setLoading(false);
        return;
      }

      const cached = getSquadStripCache(squadId);
      if (cached) {
        setMembers(cached.members);
        setLoading(false);
        if (!force && isCacheFresh(cached.fetchedAt)) {
          return;
        }
      }

      try {
        const { data, error } = await supabase.rpc('get_squad_progress', {
          p_squad_id: squadId,
        });

        if (error) {
          console.error('Error loading squad strip progress:', error.message);
        } else if (data) {
          const rows = data as SquadMemberCache[];
          setMembers(rows);
          setSquadStripCache(squadId, rows);
        }
      } catch (err: unknown) {
        console.error('Squad strip fetch error:', err);
      } finally {
        setLoading(false);
      }
    },
    [squadId, supabase]
  );

  useEffect(() => {
    fetchProgress(false);

    if (!squadId) return;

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
          fetchProgress(true);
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
    <Link
      href="/squad"
      className="block mt-4 bg-white rounded-[20px] border border-[#E2E8F0] p-4 shadow-[0_6px_24px_-8px_rgba(15,27,45,0.06)] hover:border-slate-300 transition-all"
    >
      {/* Header */}
      <div className="flex items-center justify-between mb-3 gap-2">
        <h3 className="font-heading font-semibold text-[15px] text-ink">
          Squad today
        </h3>
        <span className="text-xs text-ink-muted font-medium px-2.5 py-0.5 rounded-full bg-frost">
          {completedTodayCount === 0
            ? `0 of ${totalSquadCount} done`
            : `${completedTodayCount} of ${totalSquadCount} done`}
        </span>
      </div>

      {/* Horizontal Avatars List */}
      <div className="flex items-center justify-around gap-2.5 pt-0.5 overflow-x-auto">
        {members.map((member) => {
          const ratio =
            member.tasks_total_today > 0
              ? Math.min(1, member.tasks_done_today / member.tasks_total_today)
              : 0;

          const radius = 22;
          const circumference = 2 * Math.PI * radius;
          const strokeDashoffset = circumference - ratio * circumference;

          return (
            <div
              key={member.user_id}
              className="flex flex-col items-center gap-1.5 shrink-0"
              title={`${member.display_name}: ${member.tasks_done_today}/${member.tasks_total_today} done today`}
            >
              <div className="relative w-12 h-12 flex items-center justify-center">
                <svg className="w-12 h-12 -rotate-90" viewBox="0 0 52 52">
                  <circle
                    cx="26"
                    cy="26"
                    r={radius}
                    fill="none"
                    stroke="#E5EAF1"
                    strokeWidth="3"
                  />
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

                <Avatar
                  avatarUrl={member.avatar_url}
                  name={member.display_name}
                  seed={member.user_id}
                  size="sm"
                  highlight={member.is_today_complete}
                  className="absolute"
                />
              </div>

              <span className="text-[11px] font-medium text-ink truncate max-w-[60px] text-center">
                {member.is_you ? 'You' : member.display_name}
              </span>
            </div>
          );
        })}
      </div>
    </Link>
  );
};
