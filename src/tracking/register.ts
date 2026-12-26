import { AppRegistry } from 'react-native';
import BackgroundGeolocation from 'react-native-background-geolocation';
import { handleTrackingEvent } from './tracking';

/** Imported once from index.js, before the app is mounted. */
BackgroundGeolocation.onHeartbeat(event =>
  handleTrackingEvent('heartbeat', event),
);
BackgroundGeolocation.onLocation(
  event => handleTrackingEvent('location', event),
  () => {},
);
BackgroundGeolocation.onProviderChange(event =>
  handleTrackingEvent('providerchange', event),
);
BackgroundGeolocation.onSchedule(state =>
  handleTrackingEvent('schedule', state),
);
BackgroundGeolocation.onHttp(event => handleTrackingEvent('http', event));

/** Runs the same handling when Android has closed the app. */
BackgroundGeolocation.registerHeadlessTask(async event => {
  await handleTrackingEvent(event.name, event.params);
});

/** Started by TrackingWatchdog.kt after a silence. */
AppRegistry.registerHeadlessTask(
  'TrackingWatchdog',
  () => () => handleTrackingEvent('watchdog', {}),
);
