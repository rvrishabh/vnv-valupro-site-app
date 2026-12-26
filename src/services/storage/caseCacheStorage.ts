import AsyncStorage from '@react-native-async-storage/async-storage';
import { dehydrate, hydrate, Query } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { authStore } from '../../stores/authStore';
import { queryClient } from '../queryClient';

/**
 * The cases last seen by the signed-in engineer, kept on the phone so that the
 * app still opens them after a restart with no signal. Always refreshed from
 * the server when there is a connection.
 */
const KEY = 'vnv_case_cache';
const SAVE_DELAY_MS = 1000;
/** Android refuses to read back a single entry above about 2 MB. */
const MAX_CHARS = 900_000;

const isCaseData = ({ queryKey, state }: Query) => {
  if (state.data === undefined) {
    return false;
  }
  if (queryKey[0] === 'cases') {
    const params = queryKey[2] as { search?: string } | undefined;
    return !params?.search;
  }
  return queryKey[0] === 'valuations';
};

const save = async () => {
  const userId = authStore.getState().user?.id;
  if (!userId) {
    return;
  }
  const { queries } = dehydrate(queryClient, { shouldDehydrateQuery: isCaseData });
  let size = 0;
  const kept = queries
    // The list first, then the most recently loaded cases.
    .sort(
      (a, b) =>
        Number(b.queryKey[1] === 'infinite') - Number(a.queryKey[1] === 'infinite') ||
        b.state.dataUpdatedAt - a.state.dataUpdatedAt,
    )
    .map(({ queryKey, queryHash, state }) => ({
      queryKey,
      queryHash,
      // A failed refresh does not make the data it had before a failure.
      state: { ...state, status: 'success', error: null, fetchStatus: 'idle', fetchFailureCount: 0, fetchFailureReason: null },
    }))
    .filter(query => {
      size += JSON.stringify(query).length;
      return size <= MAX_CHARS;
    });
  await AsyncStorage.setItem(KEY, JSON.stringify({ userId, queries: kept }));
};

export const restoreCaseCache = async (userId: string) => {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const cached = raw ? JSON.parse(raw) : null;
    if (cached?.userId === userId) {
      hydrate(queryClient, { queries: cached.queries, mutations: [] });
      // Shown at once, but always checked with the server, however recent.
      await queryClient.invalidateQueries({ refetchType: 'none' });
    }
  } catch {
    // Unreadable copy: the cases load from the server as usual.
  }
};

/** Sign-out: the next person on this phone must not see these cases. */
export const clearCaseCache = async () => {
  queryClient.clear();
  await AsyncStorage.removeItem(KEY);
};

/** Keeps the copy up to date for as long as the app runs. */
export const startCaseCacheSaving = () => {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const saveNow = () => {
    if (handle) {
      clearTimeout(handle);
      handle = undefined;
      save().catch(() => undefined);
    }
  };
  const unsubscribe = queryClient.getQueryCache().subscribe(event => {
    if (event.type === 'updated' && event.action.type === 'success' && !handle) {
      handle = setTimeout(saveNow, SAVE_DELAY_MS);
    }
  });
  const appState = AppState.addEventListener('change', state => {
    if (state !== 'active') {
      saveNow();
    }
  });
  return () => {
    unsubscribe();
    appState.remove();
    if (handle) {
      clearTimeout(handle);
    }
  };
};
