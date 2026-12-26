import React, {
  ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  AppState,
  Linking,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { AppButton } from '../components/AppButton';
import { getApiErrorMessage } from '../services/api/client';
import { useAuthStore } from '../stores/authStore';
import { darkColors, GradientBackground } from '../theme';

/** iPhone is not tracked, and the library is not linked there. */
const tracking = () => require('./tracking') as typeof import('./tracking');
const library = () =>
  require('react-native-background-geolocation')
    .default as typeof import('react-native-background-geolocation').default;

type Step = 'checking' | 'consent' | 'permission' | 'done';

const hasAlwaysPermission = async () => {
  const provider = await library().getProviderState();
  return tracking().permissionName(provider.status) === 'ALWAYS';
};

/** Android's settings screens say nothing about why they opened. */
const explain = (title: string, message: string) =>
  new Promise<void>(resolve => {
    Alert.alert(
      title,
      message,
      [{ text: 'Open settings', onPress: () => resolve() }],
      {
        cancelable: false,
      },
    );
  });

/**
 * Waits until the engineer is back. A dialog raised while Android settings is
 * still opening is silently lost, and setup would then hang.
 */
const visitSettings = (open: () => Promise<unknown>) =>
  new Promise<void>(resolve => {
    let left = false;
    const finish = () => {
      clearTimeout(timer);
      subscription.remove();
      resolve();
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') left = true;
      else if (left) finish();
    });
    // Nothing opened.
    const timer = setTimeout(() => left || finish(), 3000);
    open().catch(finish);
  });

const askPermissions = async (firstTime: boolean) => {
  // Refusing any of these rejects or returns "denied". The server is told which.
  await library()
    .requestPermission()
    .catch(() => {});
  if (Number(Platform.Version) >= 33) {
    await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    ).catch(() => {});
  }
  const { deviceSettings } = library();
  if (
    !(await deviceSettings.isIgnoringBatteryOptimizations().catch(() => true))
  ) {
    await explain(
      'Keep tracking running',
      'On the next screen, choose "All apps", open "VNV Site" and turn off battery optimisation.',
    );
    await visitSettings(async () =>
      deviceSettings.show(
        await deviceSettings.showIgnoreBatteryOptimizations(),
      ),
    );
  }
  // Without this, Android 14 and later may start and stop an hour late. There
  // is no way to read the setting from here, so it is asked for once.
  if (firstTime && Number(Platform.Version) >= 34) {
    await explain(
      'Start on time',
      'On the next screen, open "VNV Site" and turn on "Allow setting alarms and reminders".',
    );
    await Linking.sendIntent(
      'android.settings.REQUEST_SCHEDULE_EXACT_ALARM',
    ).catch(() => {});
  }
};

/** Asks the engineer to agree to tracking before the app is shown. */
export default function TrackingGate({ children }: { children: ReactNode }) {
  const userId = useAuthStore(s => s.user?.id);
  const [step, setStep] = useState<Step>(
    Platform.OS === 'android' ? 'checking' : 'done',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'android' || !userId) return;
    (async () => {
      if (await tracking().needsSetup(userId)) return setStep('consent');
      await tracking().resumeTracking(userId);
      setStep((await hasAlwaysPermission()) ? 'done' : 'permission');
    })().catch(() => setStep('done'));
  }, [userId]);

  const skipped = useRef(false);

  // The server can sign this phone out while the app is in the background.
  useEffect(() => {
    if (step !== 'done' || Platform.OS !== 'android' || !userId) return;
    const subscription = AppState.addEventListener('change', async state => {
      if (state !== 'active' || skipped.current) return;
      if (await tracking().needsSetup(userId)) setStep('consent');
    });
    return () => subscription.remove();
  }, [step, userId]);

  // Coming back from Android settings.
  useEffect(() => {
    if (step !== 'permission') return;
    const subscription = AppState.addEventListener('change', async state => {
      if (state === 'active' && (await hasAlwaysPermission())) {
        await tracking().checkIn();
        setStep('done');
      }
    });
    return () => subscription.remove();
  }, [step]);

  const run = useCallback(
    async (register: boolean) => {
      if (!userId) return;
      setBusy(true);
      setError(null);
      try {
        if (register) await tracking().registerAndStart(userId);
        await askPermissions(register);
        await tracking().checkIn();
        setStep((await hasAlwaysPermission()) ? 'done' : 'permission');
      } catch (failure) {
        setError(getApiErrorMessage(failure, 'Could not set up tracking'));
      } finally {
        setBusy(false);
      }
    },
    [userId],
  );

  if (step === 'done') return <>{children}</>;
  if (step === 'checking')
    return (
      <GradientBackground>
        <View />
      </GradientBackground>
    );

  const consent = step === 'consent';
  return (
    <GradientBackground>
      <ScrollView contentContainerStyle={styles.page}>
        <Text style={styles.title}>
          {consent ? 'Location tracking' : 'Location is not fully allowed'}
        </Text>
        <Text style={styles.body}>
          {consent
            ? 'From 9 a.m. to 9 p.m. every day, this phone sends its location and battery level to the VNV office, even when the app is closed.\n\nOffice administrators can see where you are and the route you took. The history is kept for 90 days.\n\nNothing is sent outside these hours, or after you sign out.'
            : 'The office cannot follow you while the app is closed. In Settings, open Permissions, then Location, and choose "Allow all the time".'}
        </Text>
        {error && <Text style={styles.error}>{error}</Text>}
        <View style={styles.actions}>
          <AppButton
            label={consent ? 'I agree' : 'Allow location'}
            loading={busy}
            onPress={() => run(consent)}
          />
          <AppButton
            label="Not now"
            variant="secondary"
            onPress={() => {
              skipped.current = true;
              setStep('done');
            }}
          />
        </View>
      </ScrollView>
    </GradientBackground>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16 },
  title: { color: darkColors.onBackground, fontSize: 24, fontWeight: '700' },
  body: { color: darkColors.onBackground, fontSize: 16, lineHeight: 24 },
  error: { color: '#FF8A80', fontSize: 14 },
  actions: { gap: 12, marginTop: 8 },
});
