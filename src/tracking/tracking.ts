import AsyncStorage from '@react-native-async-storage/async-storage';
import BackgroundGeolocation from 'react-native-background-geolocation';
import Config from 'react-native-config';
import { apiClient } from '../services/api/client';
import { ApiEnvelope } from '../types/common.types';
import { buildConfig, UPLOAD_EVERY_MS } from './config';

/** The token can only send location, so ordinary storage is enough for it. */
const DEVICE_KEY = 'tracking.device';
const SIGN_OUT_WAIT_MS = 5000;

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

/** Never lets sign-out hang on a dead network. */
const briefly = (work: Promise<unknown>) =>
  Promise.race([
    work.catch(() => {}),
    new Promise<void>(resolve => {
      const timer = setTimeout(resolve, SIGN_OUT_WAIT_MS);
      work.finally(() => clearTimeout(timer)).catch(() => {});
    }),
  ]);

export const needsSetup = async (userId: string) =>
  (await readDevice())?.userId !== userId;

const start = async (token: string) => {
  await BackgroundGeolocation.ready(buildConfig(apiBaseUrl(), token));
  await BackgroundGeolocation.startSchedule();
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

const stopLocally = async () => {
  await AsyncStorage.removeItem(DEVICE_KEY);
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
    await fetch(`${apiBaseUrl()}/tracking/points`, {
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
  } catch {
    // Offline. The next heartbeat tries again.
  }
};

const upload = async () => {
  lastUpload = Date.now();
  // Rejects when offline or already uploading; points stay queued.
  await BackgroundGeolocation.sync().catch(() => {});
};

/** Shared by the running app and the background task, which gets the same events. */
export const handleTrackingEvent = async (name: string, params: any) => {
  if (!(await readDevice())) return;
  if (name === 'heartbeat') {
    // A phone judged "stationary" gets no location updates. Some never notice
    // they have moved again, so ask for one fix; it is stored like any other.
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
