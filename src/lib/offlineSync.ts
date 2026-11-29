/**
 * Offline Cache & Sync Queue Manager for Arc
 */
import { SupabaseClient } from '@supabase/supabase-js';

const CACHE_KEYS = {
  CHALLENGE: 'arc_cache_challenge',
  TASKS: 'arc_cache_tasks',
  CHECKS: 'arc_cache_checks',
  QUEUE: 'arc_offline_queue',
};

export interface OfflineAction {
  id: string;
  type: 'check' | 'uncheck';
  taskId: string;
  userId: string;
  date: string;
  timestamp: number;
}

// 1. Save data to local cache
export function saveTodayToCache(data: {
  challenge: any;
  tasks: any[];
  checksByDate: Record<string, string[]>;
}) {
  try {
    if (typeof window === 'undefined') return;
    localStorage.setItem(CACHE_KEYS.CHALLENGE, JSON.stringify(data.challenge));
    localStorage.setItem(CACHE_KEYS.TASKS, JSON.stringify(data.tasks));
    localStorage.setItem(CACHE_KEYS.CHECKS, JSON.stringify(data.checksByDate));
  } catch (err) {
    console.warn('Failed to cache today data:', err);
  }
}

// 2. Load cached data
export function loadTodayFromCache(): {
  challenge: any | null;
  tasks: any[];
  checksByDate: Record<string, Set<string>>;
} {
  try {
    if (typeof window === 'undefined') {
      return { challenge: null, tasks: [], checksByDate: {} };
    }

    const c = localStorage.getItem(CACHE_KEYS.CHALLENGE);
    const t = localStorage.getItem(CACHE_KEYS.TASKS);
    const k = localStorage.getItem(CACHE_KEYS.CHECKS);

    const challenge = c ? JSON.parse(c) : null;
    const tasks = t ? JSON.parse(t) : [];
    const rawChecks = k ? JSON.parse(k) : {};

    const checksByDate: Record<string, Set<string>> = {};
    Object.keys(rawChecks).forEach((date) => {
      checksByDate[date] = new Set(rawChecks[date]);
    });

    return { challenge, tasks, checksByDate };
  } catch (err) {
    console.warn('Failed to load from cache:', err);
    return { challenge: null, tasks: [], checksByDate: {} };
  }
}

// 3. Queue action when offline
export function queueOfflineAction(action: Omit<OfflineAction, 'id' | 'timestamp'>) {
  try {
    if (typeof window === 'undefined') return;
    const raw = localStorage.getItem(CACHE_KEYS.QUEUE);
    const queue: OfflineAction[] = raw ? JSON.parse(raw) : [];

    // Deduplicate: if an action for this task+date already exists in queue, update it
    const filtered = queue.filter(
      (a) => !(a.taskId === action.taskId && a.date === action.date)
    );

    filtered.push({
      ...action,
      id: `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      timestamp: Date.now(),
    });

    localStorage.setItem(CACHE_KEYS.QUEUE, JSON.stringify(filtered));
  } catch (err) {
    console.warn('Failed to queue offline action:', err);
  }
}

// 4. Sync queue to Supabase when back online
export async function syncOfflineQueue(supabase: SupabaseClient): Promise<number> {
  try {
    if (typeof window === 'undefined') return 0;
    const raw = localStorage.getItem(CACHE_KEYS.QUEUE);
    if (!raw) return 0;

    const queue: OfflineAction[] = JSON.parse(raw);
    if (queue.length === 0) return 0;

    let syncedCount = 0;

    for (const item of queue) {
      if (item.type === 'check') {
        const { error } = await supabase.from('task_checks').upsert({
          task_id: item.taskId,
          user_id: item.userId,
          date: item.date,
        });
        if (!error) syncedCount++;
      } else {
        const { error } = await supabase
          .from('task_checks')
          .delete()
          .eq('task_id', item.taskId)
          .eq('user_id', item.userId)
          .eq('date', item.date);
        if (!error) syncedCount++;
      }
    }

    localStorage.removeItem(CACHE_KEYS.QUEUE);
    return syncedCount;
  } catch (err) {
    console.warn('Failed to sync offline queue:', err);
    return 0;
  }
}
