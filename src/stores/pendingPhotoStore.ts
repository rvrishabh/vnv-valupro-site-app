import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { LocalPhoto } from '../types/site-visit.types';

/**
 * Site photos that have not reached the office yet. They live outside the
 * visit form, and are listed on the phone's storage, so that leaving the form
 * or restarting the app with no signal does not silently drop them. On Android
 * the file's location is enough. iOS empties React Native's temporary folder on
 * the next launch, so there the picture itself is copied to storage as well.
 */
const PREFIX = 'vnv_pending_photos:';
const COPY_PREFIX = 'vnv_pending_photo_copy:';

export type PendingUpload = LocalPhoto & {
  key: string;
  status: 'uploading' | 'failed';
  error?: string;
};

const NONE: PendingUpload[] = [];
const lists = new Map<string, PendingUpload[]>();
const loads = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let writes: Promise<unknown> = Promise.resolve();

const saveCopy = async (valuationId: string, photo: PendingUpload) => {
  if (Platform.OS !== 'ios' || photo.uri.startsWith('data:')) {
    return;
  }
  try {
    const blob = await (await fetch(photo.uri)).blob();
    const copy = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    await AsyncStorage.setItem(COPY_PREFIX + photo.key, copy);
    // It may have been uploaded or discarded while it was being copied.
    if (!pendingPhotoStore.get(valuationId).some(p => p.key === photo.key)) {
      await AsyncStorage.removeItem(COPY_PREFIX + photo.key);
    }
  } catch {
    // The upload still works from the original file in this run.
  }
};

const persist = (valuationId: string) => {
  const key = PREFIX + valuationId;
  // One write at a time, and never before the saved list has been read, so
  // neither an older list nor an empty one can overwrite what is stored.
  writes = writes
    .then(() => pendingPhotoStore.load(valuationId))
    .then(() => {
      const photos = pendingPhotoStore.get(valuationId);
      return photos.length
        ? AsyncStorage.setItem(
            key,
            JSON.stringify(
              photos.map(({ uri, type, fileName, key: id }) => ({
                // A restored picture is its own copy; do not store it twice.
                uri: uri.startsWith('data:') ? '' : uri,
                type,
                fileName,
                key: id,
              })),
            ),
          )
        : AsyncStorage.removeItem(key);
    })
    .catch(() => undefined);
};

const change = (
  valuationId: string,
  next: (photos: PendingUpload[]) => PendingUpload[],
  save: boolean,
) => {
  lists.set(valuationId, next(pendingPhotoStore.get(valuationId)));
  listeners.forEach(listener => listener());
  if (save) {
    persist(valuationId);
  }
};

export const pendingPhotoStore = {
  get: (valuationId: string): PendingUpload[] => lists.get(valuationId) ?? NONE,

  add: (valuationId: string, photo: PendingUpload) => {
    change(valuationId, photos => [...photos, photo], true);
    saveCopy(valuationId, photo);
  },

  remove: (valuationId: string, key: string) => {
    change(valuationId, photos => photos.filter(photo => photo.key !== key), true);
    AsyncStorage.removeItem(COPY_PREFIX + key).catch(() => undefined);
  },

  setStatus: (valuationId: string, key: string, status: PendingUpload['status'], error?: string) =>
    change(
      valuationId,
      photos => photos.map(photo => (photo.key === key ? { ...photo, status, error } : photo)),
      false,
    ),

  /** Brings back what a previous run of the app could not upload, ready to retry. */
  load: (valuationId: string): Promise<void> => {
    const started = loads.get(valuationId);
    if (started) {
      return started;
    }
    const load = (async () => {
      try {
        const raw = await AsyncStorage.getItem(PREFIX + valuationId);
        const saved = raw ? (JSON.parse(raw) as Array<LocalPhoto & { key: string }>) : [];
        const known = new Set(pendingPhotoStore.get(valuationId).map(photo => photo.key));
        const restored = await Promise.all(
          saved
            .filter(photo => !known.has(photo.key))
            .map(async (photo): Promise<PendingUpload> => ({
              ...photo,
              uri: (await AsyncStorage.getItem(COPY_PREFIX + photo.key)) ?? photo.uri,
              status: 'failed',
              error: 'not sent yet',
            })),
        );
        if (restored.length) {
          change(valuationId, photos => [...restored, ...photos], true);
        }
      } catch {
        // Unreadable list: nothing to bring back.
      }
    })();
    loads.set(valuationId, load);
    return load;
  },

  /** Sign-out: the next person on this phone must not see or send these. */
  clearAll: async () => {
    await writes;
    lists.clear();
    loads.clear();
    listeners.forEach(listener => listener());
    const keys = (await AsyncStorage.getAllKeys()).filter(
      key => key.startsWith(PREFIX) || key.startsWith(COPY_PREFIX),
    );
    if (keys.length) {
      await AsyncStorage.multiRemove(keys);
    }
  },
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const usePendingPhotos = (valuationId: string) => {
  useEffect(() => {
    pendingPhotoStore.load(valuationId);
  }, [valuationId]);
  const read = () => pendingPhotoStore.get(valuationId);
  return useSyncExternalStore(subscribe, read, read);
};
