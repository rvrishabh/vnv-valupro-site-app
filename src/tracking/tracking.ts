import AsyncStorage from '@react-native-async-storage/async-storage';
import BackgroundGeolocation from 'react-native-background-geolocation';
import Config from 'react-native-config';
import { apiClient } from '../services/api/client';
import { ApiEnvelope } from '../types/common.types';
import { buildConfig, SILENCE_MS, UPLOAD_EVERY_MS } from './config';
import { watchdog } from './native';

/** The token can only send location, so ordinary storage is enough for it. */
const DEVICE_KEY = 'tracking.device';
const SIGN_OUT_WAIT_MS = 5000;
const UPLOAD_WAIT_MS = 60_000;

interface Device {
  userId: string;
  token: string;
}

let lastUpload = 0;

const readDevice = async (): Promise<Device | null> => {
  try {
    const raw = await AsyncStorage.getItem(DEVICE_KEY);
    return raw ? (JSON.parse(raw) as Device) : null;
  } catch {
    return null;
  }
};

const apiBaseUrl = () => (Config.API_BASE_URL ?? '').replace(/\/$/, '');

/** Never lets sign-out, or the next upload, hang on a dead network. */
const briefly = (work: Promise<unknown>, waitMs = SIGN_OUT_WAIT_MS) =>
  Promise.race([
    work.catch(() => {}),
    new Promise<void>(resolve => {
      const timer = setTimeout(resolve, waitMs);
      work.finally(() => clearTimeout(timer)).catch(() => {});
    }),
  ]);

export const needsSetup = async (userId: string) =>
  (await readDevice())?.userId !== userId;

const start = async (token: string) => {
  await BackgroundGeolocation.ready(buildConfig(apiBaseUrl(), token));
  await BackgroundGeolocation.startSchedule();
  watchdog.arm(SILENCE_MS);
};

/** Called once the engineer has agreed. */
export const registerAndStart = async (userId: string) => {
  const { data } = await apiClient.post<ApiEnvelope<{ token: string }>>(
    '/tracking/devices',
    { consent: true },
  );
  const token = data.data.token;
  const previous = await readDevice();
  if (previous?.userId !== userId) {
    // Anything still queued belongs to whoever used this phone before.
    await BackgroundGeolocation.destroyLocations().catch(() => {});
  }
  await AsyncStorage.setItem(DEVICE_KEY, JSON.stringify({ userId, token }));
  await start(token);
};

/** On each launch: the native side needs the settings again. */
export const resumeTracking = async (userId: string) => {
  const device = await readDevice();
  if (device?.userId === userId) await start(device.token);
};

/**
 * Alarms set before Android allowed exact ones can run an hour late, and
 * starting the schedule again leaves them alone. It has to be stopped first.
 */
export const resetAlarms = async () => {
  if (!(await readDevice())) return;
  await BackgroundGeolocation.stopSchedule();
  await BackgroundGeolocation.startSchedule();
};

const stopLocally = async () => {
  await AsyncStorage.removeItem(DEVICE_KEY);
  watchdog.cancel();
  await BackgroundGeolocation.stopSchedule().catch(() => {});
  await BackgroundGeolocation.stop().catch(() => {});
  await BackgroundGeolocation.destroyLocations().catch(() => {});
};

/** On sign-out, before the login session is thrown away. */
export const stopTracking = async () => {
  if (!(await readDevice())) return;
  await briefly(BackgroundGeolocation.sync());
  await briefly(apiClient.delete('/tracking/devices', { timeout: SIGN_OUT_WAIT_MS }));
  await stopLocally();
};

export const permissionName = (status: number) => {
  if (status === BackgroundGeolocation.AuthorizationStatus.Always) return 'ALWAYS';
  if (status === BackgroundGeolocation.AuthorizationStatus.WhenInUse) return 'WHEN_IN_USE';
  return 'DENIED';
};

/** Tells the server the phone is alive, moving or not. */
export const checkIn = async () => {
  const device = await readDevice();
  if (!device) return;
  try {
    const provider = await BackgroundGeolocation.getProviderState();
    const { status } = await fetch(`${apiBaseUrl()}/tracking/points`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tracking-Token': device.token,
      },
      body: JSON.stringify({
        points: [],
        gpsEnabled: provider.enabled && provider.gps,
        permission: permissionName(provider.status),
      }),
    });
    // Unless this phone was set up again while the request was on its way.
    if (status === 401 && (await readDevice())?.token === device.token) {
      await stopLocally();
    }
  } catch {
    // Offline. The next heartbeat tries again.
  }
};

let uploading: Promise<unknown> | null = null;

/** One at a time: two at once would send the same points twice. */
const upload = () => {
  lastUpload = Date.now();
  // Rejects when offline; points stay queued.
  uploading ??= briefly(BackgroundGeolocation.sync(), UPLOAD_WAIT_MS).finally(
    () => {
      uploading = null;
    },
  );
  return uploading;
};

/** Shared by the running app and the background task, which gets the same events. */
export const handleTrackingEvent = async (name: string, params: any) => {
  if (!(await readDevice())) return;
  if (name === 'watchdog') {
    // Off between 9 p.m. and 9 a.m. The 9 a.m. event sets the watchdog again.
    if (!(await BackgroundGeolocation.getState()).enabled) return;
  }
  watchdog.arm(SILENCE_MS);
  if (name === 'heartbeat' || name === 'watchdog') {
    // The fix below also arrives as a 'location', which must not upload as well.
    lastUpload = Date.now();
    // Neither event carries a new position, and some phones never notice they
    // have moved again, so ask for one fix; it is stored like any other.
    await BackgroundGeolocation.getCurrentPosition({
      samples: 1,
      persist: true,
      desiredAccuracy: 50,
      timeout: 30,
    }).catch(() => {});
    await upload();
    await checkIn();
  } else if (name === 'location') {
    if (Date.now() - lastUpload >= UPLOAD_EVERY_MS) await upload();
  } else if (name === 'schedule' && !params?.enabled) {
    // 9 p.m.: otherwise the last few minutes would wait until morning.
    await upload();
  } else if (name === 'providerchange') {
    await checkIn();
  } else if (name === 'http' && params?.status === 401) {
    // Signed out elsewhere, deactivated, or replaced by another phone.
    await stopLocally();
  }
};
