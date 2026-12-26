import { NativeModules } from 'react-native';

/** Android only: see PhoneSettingsModule.kt and TrackingWatchdog.kt. */
interface PhoneSettings {
  isBatteryUnrestricted(): Promise<boolean>;
  askBatteryUnrestricted(): Promise<void>;
  canSetExactAlarms(): Promise<boolean>;
  openExactAlarmSettings(): Promise<void>;
}

export const phoneSettings = NativeModules.PhoneSettings as PhoneSettings;

export const watchdog = NativeModules.TrackingWatchdog as {
  arm(delayMs: number): void;
  cancel(): void;
};
