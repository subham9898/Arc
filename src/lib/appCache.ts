/**
 * Unified Client-Side SWR Cache & Auth Deduplication for Arc
 * Eliminates redundant Supabase requests and auth rate limits during tab navigation.
 */
import type { SupabaseClient, User } from '@supabase/supabase-js';

export const CACHE_TTL_MS = 60_000; // 60s fresh window across tab switches
const AUTH_USER_TTL_MS = 60_000;

const STORAGE_KEYS = {
  TODAY: 'arc_swr_today_v2',
  SQUAD: 'arc_swr_squad_v2',
  PROGRESS: 'arc_swr_progress_v2',
  SQUAD_STRIP: 'arc_swr_squad_strip_v2',
};

export interface CachedTaskItem {
  id: string;
  label: string;
  position: number;
  remind_minutes: number | null;
  remind_style: string;
  added_date?: string | null;
  phase?: 'morning' | 'day' | 'night';
  place?: string | null;
  min_floor?: string | null;
  is_first_win?: boolean;
}

export interface CachedChallengeData {
  id: string;
  name: string;
  start_date: string;
  length_days: number;
  grace_days_total: number;
}

export interface TodayCachePayload {
  userId: string;
  userEmail: string;
  displayName?: string;
  avatarUrl?: string | null;
  timezone: string;
  rolloverHour: number;
  sleepHour?: number;
  wakeWindowStart?: number;
  wakeWindowEnd?: number;
  sosRedirect?: string;
  squadId: string | null;
  challenge: CachedChallengeData;
  tasks: CachedTaskItem[];
  checksByDate: Record<string, string[]>;
  fetchedAt: number;
}

export interface SquadInfoCache {
  id: string;
  name: string;
  invite_code: string;
  owner_id?: string;
}

export interface SquadMemberCache {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url?: string | null;
  is_you: boolean;
  tasks_done_today: number;
  tasks_total_today: number;
  is_today_complete: boolean;
  consistency_percent: number;
  challenge_day?: number;
  challenge_length?: number;
  nudged_today: boolean;
}

export interface SquadCachePayload {
  userId: string;
  squad: SquadInfoCache | null;
  allSquads?: SquadInfoCache[];
  members: SquadMemberCache[];
  timezone: string;
  rolloverHour: number;
  fetchedAt: number;
}

export interface ProgressCachePayload {
  userId: string;
  challenge: CachedChallengeData & { analysis_downloaded_at?: string | null };
  tasksCount: number;
  tasksList?: Array<{
    id: string;
    label: string;
    added_date?: string | null;
    phase?: string | null;
    place?: string | null;
    min_floor?: string | null;
    is_first_win?: boolean;
  }>;
  dailyChecks: Record<string, number>;
  checkedTaskIdsByDate?: Record<string, string[]>;
  timezone: string;
  rolloverHour: number;
  fetchedAt: number;
}

export interface SquadStripCachePayload {
  squadId: string;
  members: SquadMemberCache[];
  fetchedAt: number;
}

// In-memory store for instant 0ms reads between Next.js route changes
const memoryStore: {
  authUser: { user: User | null; fetchedAt: number } | null;
  inFlightAuth: Promise<User | null> | null;
  inFlightProfile: Record<string, Promise<void> | undefined> | null;
  today: TodayCachePayload | null;
  squad: SquadCachePayload | null;
  progress: ProgressCachePayload | null;
  squadStrip: SquadStripCachePayload | null;
} = {
  authUser: null,
  inFlightAuth: null,
  inFlightProfile: null,
  today: null,
  squad: null,
  progress: null,
  squadStrip: null,
};

function readStorage<T>(key: string): T | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStorage<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function isCacheFresh(fetchedAt: number | undefined, ttlMs = CACHE_TTL_MS): boolean {
  if (!fetchedAt) return false;
  return Date.now() - fetchedAt < ttlMs;
}

/**
 * Deduplicated, session-first auth user lookup.
 * Reads local session cookies first (0 network requests) so tab switches never hit auth rate limits.
 */
export async function getCachedAuthUser(supabase: SupabaseClient): Promise<User | null> {
  if (memoryStore.authUser && isCacheFresh(memoryStore.authUser.fetchedAt, AUTH_USER_TTL_MS)) {
    return memoryStore.authUser.user;
  }

  if (memoryStore.inFlightAuth) {
    return memoryStore.inFlightAuth;
  }

  memoryStore.inFlightAuth = (async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (session?.user) {
        memoryStore.authUser = { user: session.user, fetchedAt: Date.now() };
        return session.user;
      }

      const {
        data: { user },
      } = await supabase.auth.getUser();

      memoryStore.authUser = { user: user ?? null, fetchedAt: Date.now() };
      return user ?? null;
    } catch {
      return null;
    } finally {
      memoryStore.inFlightAuth = null;
    }
  })();

  return memoryStore.inFlightAuth;
}

/**
 * Ensures the signed-in user has a row in `public.profiles` (prevents FK errors on squads/challenges).
 * Cached once per session per userId.
 */
export async function ensureUserProfile(supabase: SupabaseClient, user: User): Promise<void> {
  if (typeof window !== 'undefined') {
    const marker = sessionStorage.getItem(`arc_profile_ok_${user.id}`);
    if (marker === '1') return;
  }

  if (!memoryStore.inFlightProfile) {
    memoryStore.inFlightProfile = {};
  }
  const existingProfilePromise = memoryStore.inFlightProfile[user.id];
  if (existingProfilePromise) {
    return existingProfilePromise;
  }

  memoryStore.inFlightProfile[user.id] = (async () => {
    try {
      const { error: rpcError } = await supabase.rpc('ensure_user_profile');
      if (rpcError) {
        // Fallback if migration has not been applied yet
        const displayName =
          user.user_metadata?.full_name ||
          user.user_metadata?.name ||
          user.user_metadata?.display_name ||
          user.email?.split('@')[0] ||
          'Member';

        const timezone =
          typeof Intl !== 'undefined'
            ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
            : 'UTC';

        await supabase.from('profiles').upsert(
          {
            id: user.id,
            username: user.email?.split('@')[0] || null,
            display_name: displayName,
            timezone,
          },
          { onConflict: 'id', ignoreDuplicates: true }
        );
      }

      if (typeof window !== 'undefined') {
        sessionStorage.setItem(`arc_profile_ok_${user.id}`, '1');
      }
    } catch {
      // Non-fatal fallback
    } finally {
      if (memoryStore.inFlightProfile) {
        delete memoryStore.inFlightProfile[user.id];
      }
    }
  })();

  return memoryStore.inFlightProfile[user.id];
}

// ============================================================================
// Today Cache
// ============================================================================
export function getTodayCache(userId?: string): TodayCachePayload | null {
  const cached = memoryStore.today ?? readStorage<TodayCachePayload>(STORAGE_KEYS.TODAY);
  if (!cached) return null;
  if (userId && cached.userId !== userId) return null;
  memoryStore.today = cached;
  return cached;
}

export function setTodayCache(payload: Omit<TodayCachePayload, 'fetchedAt'>): TodayCachePayload {
  const full: TodayCachePayload = { ...payload, fetchedAt: Date.now() };
  memoryStore.today = full;
  writeStorage(STORAGE_KEYS.TODAY, full);
  return full;
}

export function updateTodayChecksInCache(
  userId: string,
  checksByDateSets: Record<string, Set<string>>
): void {
  const serializable: Record<string, string[]> = {};
  const counts: Record<string, number> = {};

  Object.keys(checksByDateSets).forEach((date) => {
    const arr = Array.from(checksByDateSets[date]);
    serializable[date] = arr;
    counts[date] = arr.length;
  });

  const existingToday = getTodayCache(userId);
  if (existingToday) {
    setTodayCache({
      ...existingToday,
      checksByDate: serializable,
    });
  }

  // Keep Progress cache synchronized immediately when user toggles a task
  const existingProgress = getProgressCache(userId);
  if (existingProgress) {
    setProgressCache({
      ...existingProgress,
      dailyChecks: counts,
      checkedTaskIdsByDate: serializable,
    });
  }

  // Mark Squad & SquadStrip stale so next view reflects updated tick count
  if (memoryStore.squad) {
    memoryStore.squad.fetchedAt = 0;
  }
  if (memoryStore.squadStrip) {
    memoryStore.squadStrip.fetchedAt = 0;
  }
}

export function updateTodayTaskReminderInCache(
  taskId: string,
  remindMinutes: number | null,
  remindStyle: string,
  extraMeta?: Partial<Pick<CachedTaskItem, 'phase' | 'place' | 'min_floor' | 'is_first_win'>>
): void {
  const existing = getTodayCache();
  if (!existing) return;
  const updatedTasks = existing.tasks.map((t) =>
    t.id === taskId
      ? {
          ...t,
          remind_minutes: remindMinutes,
          remind_style: remindStyle,
          ...(extraMeta || {}),
        }
      : t
  );
  setTodayCache({
    ...existing,
    tasks: updatedTasks,
  });
}

export function updateTodayTasksOrderInCache(tasks: CachedTaskItem[]): void {
  const existing = getTodayCache();
  if (!existing) return;
  setTodayCache({
    ...existing,
    tasks,
  });
}

export function updateTodayTaskLabelInCache(taskId: string, newLabel: string): void {
  const existing = getTodayCache();
  if (existing) {
    setTodayCache({
      ...existing,
      tasks: existing.tasks.map((t) => (t.id === taskId ? { ...t, label: newLabel } : t)),
    });
  }

  const existingProgress = getProgressCache();
  if (existingProgress && existingProgress.tasksList) {
    setProgressCache({
      ...existingProgress,
      tasksList: existingProgress.tasksList.map((t) =>
        t.id === taskId ? { ...t, label: newLabel } : t
      ),
    });
  }
}

export function addTaskToTodayCache(newTask: CachedTaskItem): void {
  const existing = getTodayCache();
  if (existing) {
    setTodayCache({
      ...existing,
      tasks: [...existing.tasks, newTask],
    });
  }

  const existingProgress = getProgressCache();
  if (existingProgress) {
    const updatedList = [
      ...(existingProgress.tasksList || []),
      { id: newTask.id, label: newTask.label, added_date: newTask.added_date },
    ];
    setProgressCache({
      ...existingProgress,
      tasksCount: updatedList.length,
      tasksList: updatedList,
    });
  }

  if (memoryStore.squad) memoryStore.squad.fetchedAt = 0;
  if (memoryStore.squadStrip) memoryStore.squadStrip.fetchedAt = 0;
}

// ============================================================================
// Squad Cache
// ============================================================================
export function getSquadCache(userId?: string): SquadCachePayload | null {
  const cached = memoryStore.squad ?? readStorage<SquadCachePayload>(STORAGE_KEYS.SQUAD);
  if (!cached) return null;
  if (userId && cached.userId !== userId) return null;
  memoryStore.squad = cached;
  return cached;
}

export function setSquadCache(payload: Omit<SquadCachePayload, 'fetchedAt'>): SquadCachePayload {
  const full: SquadCachePayload = { ...payload, fetchedAt: Date.now() };
  memoryStore.squad = full;
  writeStorage(STORAGE_KEYS.SQUAD, full);

  // Sync squadId into Today cache
  const existingToday = getTodayCache(payload.userId);
  if (existingToday && existingToday.squadId !== (payload.squad?.id ?? null)) {
    setTodayCache({
      ...existingToday,
      squadId: payload.squad?.id ?? null,
    });
  }

  // Sync SquadStrip cache if we have squad + members
  if (payload.squad) {
    setSquadStripCache(payload.squad.id, payload.members);
  }

  return full;
}

export function invalidateSquadCache(): void {
  if (memoryStore.squad) {
    memoryStore.squad.fetchedAt = 0;
  }
  if (memoryStore.squadStrip) {
    memoryStore.squadStrip.fetchedAt = 0;
  }
  if (typeof window !== 'undefined') {
    try {
      const existing = readStorage<SquadCachePayload>(STORAGE_KEYS.SQUAD);
      if (existing) {
        writeStorage(STORAGE_KEYS.SQUAD, { ...existing, fetchedAt: 0 });
      }
      localStorage.removeItem(STORAGE_KEYS.SQUAD_STRIP);
    } catch {
      // Ignore
    }
  }
}

// ============================================================================
// Squad Strip Cache
// ============================================================================
export function getSquadStripCache(squadId: string): SquadStripCachePayload | null {
  const cached =
    memoryStore.squadStrip ?? readStorage<SquadStripCachePayload>(STORAGE_KEYS.SQUAD_STRIP);
  if (!cached || cached.squadId !== squadId) return null;
  memoryStore.squadStrip = cached;
  return cached;
}

export function setSquadStripCache(
  squadId: string,
  members: SquadMemberCache[]
): SquadStripCachePayload {
  const full: SquadStripCachePayload = { squadId, members, fetchedAt: Date.now() };
  memoryStore.squadStrip = full;
  writeStorage(STORAGE_KEYS.SQUAD_STRIP, full);
  return full;
}

// ============================================================================
// Progress Cache
// ============================================================================
export function getProgressCache(userId?: string): ProgressCachePayload | null {
  const cached = memoryStore.progress ?? readStorage<ProgressCachePayload>(STORAGE_KEYS.PROGRESS);
  if (!cached) return null;
  if (userId && cached.userId !== userId) return null;
  memoryStore.progress = cached;
  return cached;
}

export function setProgressCache(
  payload: Omit<ProgressCachePayload, 'fetchedAt'>
): ProgressCachePayload {
  const full: ProgressCachePayload = { ...payload, fetchedAt: Date.now() };
  memoryStore.progress = full;
  writeStorage(STORAGE_KEYS.PROGRESS, full);
  return full;
}

export function invalidateAllDataCaches(): void {
  if (memoryStore.today) memoryStore.today.fetchedAt = 0;
  if (memoryStore.squad) memoryStore.squad.fetchedAt = 0;
  if (memoryStore.progress) memoryStore.progress.fetchedAt = 0;
  if (memoryStore.squadStrip) memoryStore.squadStrip.fetchedAt = 0;
}

/**
 * Clear all cached data on sign out so no state leaks between accounts.
 */
export function clearAllAppCaches(): void {
  memoryStore.authUser = null;
  memoryStore.inFlightAuth = null;
  memoryStore.today = null;
  memoryStore.squad = null;
  memoryStore.progress = null;
  memoryStore.squadStrip = null;

  if (typeof window !== 'undefined') {
    try {
      Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
      localStorage.removeItem('arc_cache_challenge');
      localStorage.removeItem('arc_cache_tasks');
      localStorage.removeItem('arc_cache_checks');
      localStorage.removeItem('arc_offline_queue');
    } catch {
      // Ignore
    }
  }
}
