import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

/**
 * Check if the app is currently running inside the native iOS/Android Capacitor shell.
 */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * Request notification permissions across native mobile and web.
 */
export async function requestAlarmPermissions(): Promise<boolean> {
  if (isNativeApp()) {
    try {
      const status = await LocalNotifications.requestPermissions();
      return status.display === 'granted';
    } catch (err) {
      console.warn('Native permission request failed:', err);
      return false;
    }
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      const perm = await Notification.requestPermission();
      return perm === 'granted';
    } catch (err) {
      console.warn('Web notification permission request failed:', err);
      return false;
    }
  }

  return false;
}

/**
 * Setup High-Priority Alarm Notification Channel & Actions on Android/iOS.
 * - Importance: 5 (High / Heads-up alarm)
 * - Custom alarm audio stream
 * - Action buttons: "Mark done" and "Snooze 10 min"
 */
export async function initializeNativeAlarms(onMarkDone?: (taskId: string) => void): Promise<void> {
  if (!isNativeApp()) return;

  try {
    // 1. Create Android Notification Channel
    if (Capacitor.getPlatform() === 'android') {
      await LocalNotifications.createChannel({
        id: 'arc_alarms_channel',
        name: 'Arc Daily Task Alarms',
        description: 'High-priority task alarms that play audio and alert on time.',
        importance: 5, // MAX importance (heads-up banner with sound)
        visibility: 1, // Public on lockscreen
        sound: 'alarm.wav',
        vibration: true,
        lights: true,
        lightColor: '#2358D8',
      });
    }

    // 2. Register Notification Action Types (Mark done / Snooze)
    await LocalNotifications.registerActionTypes({
      types: [
        {
          id: 'ARC_TASK_ACTIONS',
          actions: [
            {
              id: 'mark_done',
              title: 'Mark done',
            },
            {
              id: 'snooze_10',
              title: 'Snooze 10 min',
            },
          ],
        },
      ],
    });

    // 3. Listen to Action clicks
    LocalNotifications.addListener('localNotificationActionPerformed', (notificationAction) => {
      const actionId = notificationAction.actionId;
      const extra = notificationAction.notification.extra;
      const taskId = extra?.taskId;

      if (actionId === 'mark_done' && taskId && onMarkDone) {
        onMarkDone(taskId);
      } else if (actionId === 'snooze_10' && taskId) {
        // Snooze: schedule follow-up in 10 minutes
        const snoozeTime = new Date(Date.now() + 10 * 60 * 1000);
        LocalNotifications.schedule({
          notifications: [
            {
              id: Math.abs(hashCode(`${taskId}_snooze`)),
              title: 'Arc (Snoozed)',
              body: notificationAction.notification.body,
              schedule: { at: snoozeTime },
              channelId: 'arc_alarms_channel',
              actionTypeId: 'ARC_TASK_ACTIONS',
              extra: { taskId },
            },
          ],
        });
      }
    });
  } catch (err) {
    console.warn('Failed to initialize native alarms:', err);
  }
}

/**
 * Schedules a daily recurring native alarm at the specified minutes after midnight.
 */
export async function scheduleNativeTaskAlarm(task: {
  id: string;
  label: string;
  remindMinutes: number;
  remindStyle: 'notification' | 'alarm';
}): Promise<void> {
  if (!isNativeApp()) return;

  const notificationId = Math.abs(hashCode(task.id));
  const hours = Math.floor(task.remindMinutes / 60);
  const minutes = task.remindMinutes % 60;

  // Calculate next occurrence
  const target = new Date();
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= Date.now()) {
    // If the time has already passed today, schedule starting tomorrow
    target.setDate(target.getDate() + 1);
  }

  try {
    // Cancel existing alarm for this task first
    await LocalNotifications.cancel({
      notifications: [{ id: notificationId }],
    });

    const isAlarmStyle = task.remindStyle === 'alarm';

    await LocalNotifications.schedule({
      notifications: [
        {
          id: notificationId,
          title: 'Arc',
          body: task.label,
          schedule: {
            at: target,
            repeats: true,
            every: 'day',
            allowWhileIdle: true, // Android AlarmManager setExactAndAllowWhileIdle equivalent
          },
          channelId: 'arc_alarms_channel',
          actionTypeId: 'ARC_TASK_ACTIONS',
          sound: isAlarmStyle ? 'alarm.wav' : undefined,
          extra: {
            taskId: task.id,
            remindStyle: task.remindStyle,
          },
        },
      ],
    });
  } catch (err) {
    console.warn(`Failed to schedule native alarm for task ${task.id}:`, err);
  }
}

/**
 * Schedules the evening Grace Shield warning at 9:00 PM if tasks are incomplete.
 */
export async function scheduleGraceShieldAlert(undoneCount: number): Promise<void> {
  if (!isNativeApp() || undoneCount <= 0) return;

  const target = new Date();
  target.setHours(21, 0, 0, 0); // 9:00 PM
  if (target.getTime() <= Date.now()) {
    return; // Already past 9 PM today
  }

  const notificationId = 999999;

  try {
    await LocalNotifications.cancel({
      notifications: [{ id: notificationId }],
    });

    await LocalNotifications.schedule({
      notifications: [
        {
          id: notificationId,
          title: 'Grace Shield Warning',
          body: `${undoneCount} task${undoneCount > 1 ? 's' : ''} left today. Finish before 4:00 AM to preserve your grace days.`,
          schedule: { at: target },
          channelId: 'arc_alarms_channel',
          actionTypeId: 'ARC_TASK_ACTIONS',
          sound: 'alarm.wav',
        },
      ],
    });
  } catch (err) {
    console.warn('Failed to schedule Grace Shield native alert:', err);
  }
}

/**
 * Cancel Grace Shield alert once all tasks are completed.
 */
export async function cancelGraceShieldAlert(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await LocalNotifications.cancel({
      notifications: [{ id: 999999 }],
    });
  } catch (err) {
    console.warn('Failed to cancel Grace Shield native alert:', err);
  }
}

/**
 * Cancel a scheduled native alarm for a task.
 */
export async function cancelNativeTaskAlarm(taskId: string): Promise<void> {
  if (!isNativeApp()) return;

  try {
    const notificationId = Math.abs(hashCode(taskId));
    await LocalNotifications.cancel({
      notifications: [{ id: notificationId }],
    });
  } catch (err) {
    console.warn(`Failed to cancel native alarm for task ${taskId}:`, err);
  }
}

/**
 * Generate a deterministic integer ID from a string UUID for notifications.
 */
function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}
