import BackgroundGeolocation, { Config } from 'react-native-background-geolocation';

/** Sunday to Saturday. The server also refuses anything outside 9 to 9 IST. */
const SCHEDULE = ['1-7 09:00-21:00'];
export const UPLOAD_EVERY_MS = 2 * 60_000;
/** Longer than a heartbeat takes, well under the 10 minutes that mean offline. */
export const SILENCE_MS = 4 * 60_000;

/**
 * One stored point, in the shape `POST /tracking/points` accepts. The library
 * adds `"mock":true` by itself when the position came from a fake-GPS app.
 */
const LOCATION_TEMPLATE =
  '{"latitude":<%= latitude %>,"longitude":<%= longitude %>,"accuracy":<%= accuracy %>,' +
  '"speed":<%= speed %>,"battery":<%= battery.level %>,"recordedAt":"<%= timestamp %>"}';

export const buildConfig = (apiBaseUrl: string, token: string): Config => ({
  geolocation: {
    desiredAccuracy: BackgroundGeolocation.DesiredAccuracy.High,
    distanceFilter: 50,
    // Otherwise the 50 m grows with speed.
    disableElasticity: true,
    locationAuthorizationRequest: 'Always',
  },
  app: {
    schedule: SCHEDULE,
    scheduleUseAlarmManager: true,
    stopOnTerminate: false,
    startOnBoot: true,
    enableHeadless: true,
    heartbeatInterval: UPLOAD_EVERY_MS / 1000,
    notification: {
      title: 'VNV Site is sharing your location',
      text: 'From 9 a.m. to 9 p.m.',
      sticky: true,
    },
    backgroundPermissionRationale: {
      title: 'Allow location all the time',
      message:
        'The office sees where you are from 9 a.m. to 9 p.m., even when the app is closed. Choose "Allow all the time".',
      positiveAction: 'Open settings',
    },
  },
  http: {
    url: `${apiBaseUrl}/tracking/points`,
    headers: { 'X-Tracking-Token': token },
    rootProperty: 'points',
    batchSync: true,
    maxBatchSize: 200,
    // Uploads are sent on a timer; this is only the backstop.
    autoSync: true,
    autoSyncThreshold: 40,
  },
  logger: {
    // Kept on the phone only, to explain gaps an engineer reports.
    logLevel: BackgroundGeolocation.LogLevel.Info,
    logMaxDays: 3,
  },
  persistence: {
    locationTemplate: LOCATION_TEMPLATE,
    maxDaysToPersist: 7,
  },
});
