/**
 * The queue sent with the app closed: the system wakes the app's JS now and then when there is
 * signal (WorkManager on Android, no more than every 15 minutes; BGTaskScheduler on iOS, when it
 * sees fit), and whatever was saved in a car park goes out without the app being opened. What was
 * sent stays drawn over the cached screens until they are read again (`lib/offline`'s sent list).
 *
 * The task is defined as the bundle loads (`index.ts`): launched in the background, the app mounts
 * no screen, so a task defined in one would never be found.
 *
 * Only on a build with the native modules. An over-the-air update can land on one without them,
 * and loading either package there throws while the module graph loads — so they are asked for
 * by name first, as `lib/places` does for expo-location.
 */

import { requireOptionalNativeModule } from 'expo';
import type * as BackgroundTaskModule from 'expo-background-task';
import type * as TaskManagerModule from 'expo-task-manager';
import { flush } from './offline';

const TASK = 'garajj.send-queue';

function nativeModules() {
  if (!requireOptionalNativeModule('ExpoBackgroundTask')) return null;
  if (!requireOptionalNativeModule('ExpoTaskManager')) return null;
  /* eslint-disable @typescript-eslint/no-require-imports */
  return {
    BackgroundTask: require('expo-background-task') as typeof BackgroundTaskModule,
    TaskManager: require('expo-task-manager') as typeof TaskManagerModule,
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
}

const native = nativeModules();

native?.TaskManager.defineTask(TASK, async () => {
  try {
    // A refusal is set aside in the queue as ever; only a run that could not finish failed.
    await flush();
    return native.BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return native.BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/**
 * Asks the system to wake the app for the queue. Once is enough — the registration outlives
 * restarts — so a second call finds it registered and does nothing. Quiet where the system says
 * no (iOS Background App Refresh off, a build without the module).
 */
export async function scheduleBackgroundSync(): Promise<void> {
  if (!native) return;
  try {
    const { BackgroundTask, TaskManager } = native;
    if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available) {
      return;
    }
    if (await TaskManager.isTaskRegisteredAsync(TASK)) return;
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
  } catch {
    // The app still sends on launch, on return and on reconnect.
  }
}

/** Stops the wake-ups: signed out, there is no account to send to. */
export async function cancelBackgroundSync(): Promise<void> {
  if (!native) return;
  try {
    if (await native.TaskManager.isTaskRegisteredAsync(TASK)) {
      await native.BackgroundTask.unregisterTaskAsync(TASK);
    }
  } catch {
    // Nothing registered, nothing to stop.
  }
}
