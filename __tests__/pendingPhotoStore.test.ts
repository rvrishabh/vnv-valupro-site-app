import { Platform } from 'react-native';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

type StoreModule = typeof import('../src/stores/pendingPhotoStore');

const photo = (key: string) => ({
  key,
  uri: `file:///cache/${key}.jpg`,
  type: 'image/jpeg',
  fileName: `${key}.jpg`,
  status: 'uploading' as const,
});
const settle = () => new Promise(resolve => setTimeout(() => resolve(undefined), 20));

/** A fresh copy of the module over the same storage: what an app restart does. */
const restart = (): StoreModule['pendingPhotoStore'] => {
  const storage = require('@react-native-async-storage/async-storage');
  jest.resetModules();
  jest.doMock('@react-native-async-storage/async-storage', () => storage);
  return require('../src/stores/pendingPhotoStore').pendingPhotoStore;
};

beforeEach(async () => {
  Platform.OS = 'android';
  await require('@react-native-async-storage/async-storage').clear();
});

it('brings unsent photos back after a restart, ready to retry', async () => {
  const store = restart();
  store.add('v1', photo('a'));
  store.add('v1', photo('b'));
  store.remove('v1', 'a');
  await settle();

  const next = restart();
  await next.load('v1');
  expect(next.get('v1').map(p => [p.key, p.uri, p.status])).toEqual([
    ['b', 'file:///cache/b.jpg', 'failed'],
  ]);
});

it('keeps earlier unsent photos when a new one is taken before they are read', async () => {
  const store = restart();
  store.add('v1', photo('a'));
  await settle();

  const next = restart();
  next.add('v1', photo('b'));
  await settle();
  expect(next.get('v1').map(p => p.key)).toEqual(['a', 'b']);

  const last = restart();
  await last.load('v1');
  expect(last.get('v1').map(p => p.key)).toEqual(['a', 'b']);
});

it('forgets everything on sign-out', async () => {
  const store = restart();
  store.add('v1', photo('a'));
  await store.clearAll();
  expect(store.get('v1')).toEqual([]);
  await settle();

  const next = restart();
  await next.load('v1');
  expect(next.get('v1')).toEqual([]);
});
