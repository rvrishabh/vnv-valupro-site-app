import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../src/stores/authStore', () => ({ authStore: { getState: jest.fn() } }));

import { caseQueryKeys } from '../src/queries/cases/caseQueryKeys';
import { queryClient } from '../src/services/queryClient';
import {
  clearCaseCache,
  restoreCaseCache,
  startCaseCacheSaving,
} from '../src/services/storage/caseCacheStorage';
import { authStore } from '../src/stores/authStore';

const signedInAs = (id: string | null) =>
  (authStore.getState as jest.Mock).mockReturnValue({ user: id ? { id } : null });
const list = caseQueryKeys.listInfinite({ limit: 100, search: undefined });
const saved = () => jest.advanceTimersByTimeAsync(1500);

let stop: () => void;
beforeEach(async () => {
  jest.useFakeTimers();
  await AsyncStorage.clear();
  queryClient.clear();
  signedInAs('u1');
  stop = startCaseCacheSaving();
});
afterEach(() => {
  stop();
  queryClient.clear();
  jest.useRealTimers();
});

it('gives back the list, cases and photos after a restart', async () => {
  queryClient.setQueryData(list, { pages: [{ data: [{ id: 'c1' }], total: 1 }], pageParams: [1] });
  queryClient.setQueryData(caseQueryKeys.byId('c1'), { id: 'c1' });
  queryClient.setQueryData(caseQueryKeys.photos('v1'), [{ id: 'p1' }]);
  await saved();
  queryClient.clear();

  await restoreCaseCache('u1');
  expect(queryClient.getQueryData(list)).toMatchObject({ pages: [{ total: 1 }] });
  expect(queryClient.getQueryState(list)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryData(caseQueryKeys.byId('c1'))).toEqual({ id: 'c1' });
  expect(queryClient.getQueryData(caseQueryKeys.photos('v1'))).toEqual([{ id: 'p1' }]);
});

it('keeps a case whose last refresh failed', async () => {
  const queryKey = caseQueryKeys.byId('c1');
  queryClient.setQueryData(queryKey, { id: 'c1' });
  await queryClient
    .fetchQuery({ queryKey, queryFn: () => Promise.reject(new Error('offline')), retry: false, staleTime: 0 })
    .catch(() => undefined);
  await saved();
  queryClient.clear();

  await restoreCaseCache('u1');
  expect(queryClient.getQueryState(queryKey)).toMatchObject({ status: 'success', data: { id: 'c1' } });
});

it('never shows the cases to another engineer', async () => {
  queryClient.setQueryData(caseQueryKeys.byId('c1'), { id: 'c1' });
  await saved();
  queryClient.clear();
  await restoreCaseCache('u2');
  expect(queryClient.getQueryData(caseQueryKeys.byId('c1'))).toBeUndefined();
});

it('forgets everything on sign-out, also a save still waiting', async () => {
  queryClient.setQueryData(caseQueryKeys.byId('c1'), { id: 'c1' });
  signedInAs(null);
  await clearCaseCache();
  await saved();
  expect(await AsyncStorage.getItem('vnv_case_cache')).toBeNull();
});

it('drops the oldest cases, not the list, when there is too much to store', async () => {
  queryClient.setQueryData(caseQueryKeys.byId('old'), { text: 'x'.repeat(600_000) }, { updatedAt: 1 });
  queryClient.setQueryData(caseQueryKeys.byId('new'), { text: 'x'.repeat(600_000) }, { updatedAt: 2 });
  queryClient.setQueryData(list, { pages: [], pageParams: [] }, { updatedAt: 0 });
  await saved();
  queryClient.clear();
  await restoreCaseCache('u1');
  expect(queryClient.getQueryData(list)).toBeDefined();
  expect(queryClient.getQueryData(caseQueryKeys.byId('new'))).toBeDefined();
  expect(queryClient.getQueryData(caseQueryKeys.byId('old'))).toBeUndefined();
});
