import BackgroundGeolocation from 'react-native-background-geolocation';
import { apiClient } from '../src/services/api/client';
import { buildConfig } from '../src/tracking/config';
import { handleTrackingEvent, needsSetup, registerAndStart, stopTracking } from '../src/tracking/tracking';

jest.mock('react-native-config', () => ({ API_BASE_URL: 'http://localhost:3999/api/v1' }));
jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    getItem: jest.fn(async (k: string) => store.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    removeItem: jest.fn(async (k: string) => void store.delete(k)),
  };
});
jest.mock('../src/services/api/client', () => ({
  apiClient: { post: jest.fn(), delete: jest.fn() },
}));
jest.mock('react-native-background-geolocation', () => ({
  __esModule: true,
  default: {
    ready: jest.fn(async () => ({})),
    start: jest.fn(async () => ({})),
    stop: jest.fn(async () => ({})),
    startSchedule: jest.fn(async () => ({})),
    stopSchedule: jest.fn(async () => ({})),
    sync: jest.fn(async () => []),
    destroyLocations: jest.fn(async () => true),
    getCurrentPosition: jest.fn(async () => ({})),
    LogLevel: { Info: 3 },
    getProviderState: jest.fn(async () => ({ enabled: true, gps: true, status: 3 })),
    DesiredAccuracy: { High: 0 },
    AuthorizationStatus: { Always: 3, WhenInUse: 4 },
    NotificationPriority: { Low: -1 },
    Event: {},
  },
}));

const lib = BackgroundGeolocation as unknown as Record<string, jest.Mock>;
const fetchMock = jest.fn(async () => ({ status: 200 }));
globalThis.fetch = fetchMock as any;
const post = apiClient.post as jest.Mock;

beforeEach(async () => {
  await stopTracking();
  jest.clearAllMocks();
  post.mockResolvedValue({ data: { data: { token: 'tok' } } });
  (apiClient.delete as jest.Mock).mockResolvedValue({});
});

it('sends what the server expects, on the schedule', () => {
  const config = buildConfig('http://x/api/v1', 'abc');
  expect(config.app?.schedule).toEqual(['1-7 09:00-21:00']);
  expect(config.app?.stopOnTerminate).toBe(false);
  expect(config.app?.startOnBoot).toBe(true);
  expect(config.geolocation?.distanceFilter).toBe(50);
  expect(config.http).toMatchObject({
    url: 'http://x/api/v1/tracking/points',
    headers: { 'X-Tracking-Token': 'abc' },
    rootProperty: 'points',
    batchSync: true,
  });
  expect(config.http?.maxBatchSize).toBeLessThanOrEqual(500);
});

it('asks a new engineer, not one already set up', async () => {
  expect(await needsSetup('u1')).toBe(true);
  await registerAndStart('u1');
  expect(await needsSetup('u1')).toBe(false);
  expect(await needsSetup('u2')).toBe(true);
});

it("never uploads one engineer's points as another's", async () => {
  await registerAndStart('u1');
  lib.destroyLocations.mockClear();
  await registerAndStart('u2');
  expect(lib.destroyLocations).toHaveBeenCalled();
});

it('starts nothing when the server cannot be reached', async () => {
  post.mockRejectedValue(new Error('offline'));
  await expect(registerAndStart('u1')).rejects.toThrow();
  expect(lib.startSchedule).not.toHaveBeenCalled();
});

it('stops on sign-out even with no network', async () => {
  await registerAndStart('u1');
  (apiClient.delete as jest.Mock).mockRejectedValue(new Error('offline'));
  lib.sync.mockRejectedValue(new Error('offline'));
  await stopTracking();
  expect(lib.stopSchedule).toHaveBeenCalled();
  expect(lib.stop).toHaveBeenCalled();
  expect(await needsSetup('u1')).toBe(true);
});

it('checks in on a heartbeat with GPS and permission state', async () => {
  await registerAndStart('u1');
  fetchMock.mockClear();
  lib.getProviderState.mockResolvedValueOnce({ enabled: false, gps: false, status: 4 });
  await handleTrackingEvent('heartbeat', {});
  expect(fetchMock).toHaveBeenCalledWith(
    'http://localhost:3999/api/v1/tracking/points',
    expect.objectContaining({
      headers: expect.objectContaining({ 'X-Tracking-Token': 'tok' }),
      body: JSON.stringify({ points: [], gpsEnabled: false, permission: 'WHEN_IN_USE' }),
    }),
  );
  expect(lib.sync).toHaveBeenCalled();
});

it('takes a fresh fix on each heartbeat, in case motion detection never fires', async () => {
  await registerAndStart('u1');
  await handleTrackingEvent('heartbeat', {});
  expect(lib.getCurrentPosition).toHaveBeenCalledWith(
    expect.objectContaining({ persist: true, samples: 1 }),
  );
  expect(lib.getCurrentPosition.mock.invocationCallOrder[0]).toBeLessThan(
    lib.sync.mock.invocationCallOrder[0],
  );
});

it('still checks in when no fix can be had', async () => {
  await registerAndStart('u1');
  fetchMock.mockClear();
  lib.getCurrentPosition.mockRejectedValueOnce(408);
  await handleTrackingEvent('heartbeat', {});
  expect(fetchMock).toHaveBeenCalled();
});

it("sends the day's last points when the schedule ends", async () => {
  await registerAndStart('u1');
  await handleTrackingEvent('schedule', { enabled: false });
  expect(lib.sync).toHaveBeenCalled();
});

it('does nothing when nobody is set up', async () => {
  await handleTrackingEvent('heartbeat', {});
  expect(fetchMock).not.toHaveBeenCalled();
});

it('stops once the server refuses the phone', async () => {
  await registerAndStart('u1');
  await handleTrackingEvent('http', { status: 401 });
  expect(lib.stopSchedule).toHaveBeenCalled();
  expect(await needsSetup('u1')).toBe(true);
});

it('keeps tracking through server errors', async () => {
  await registerAndStart('u1');
  lib.stopSchedule.mockClear();
  await handleTrackingEvent('http', { status: 500 });
  fetchMock.mockRejectedValueOnce(new Error('offline'));
  await expect(handleTrackingEvent('heartbeat', {})).resolves.toBeUndefined();
  expect(lib.stopSchedule).not.toHaveBeenCalled();
});
