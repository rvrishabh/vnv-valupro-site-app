import { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-config', () => ({ API_BASE_URL: 'http://test/api/v1' }));
jest.mock('../src/services/storage/secureAuthStorage', () => ({
  clearSession: jest.fn(async () => undefined),
  getAccessToken: jest.fn(async () => 'expired'),
  getRefreshToken: jest.fn(async () => 'refresh'),
  getUser: jest.fn(async () => ({ id: 'u1', name: 'Test' })),
  setTokens: jest.fn(async () => undefined),
  setUser: jest.fn(async () => undefined),
}));

import { bootstrapAuthSession } from '../src/queries/auth/useAuthBootstrap';
import {
  __resetClientInterceptorsForTests,
  apiClient,
  authlessClient,
  setOnAuthFailure,
} from '../src/services/api/client';
import { clearSession, getRefreshToken, setTokens } from '../src/services/storage/secureAuthStorage';
import { authStore } from '../src/stores/authStore';

const reject = (status: number | null) => async (config: InternalAxiosRequestConfig) => {
  const response = status ? ({ status, data: {}, headers: {}, config } as AxiosResponse) : undefined;
  throw new AxiosError('failed', undefined, config, undefined, response);
};

const onAuthFailure = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  setOnAuthFailure(onAuthFailure);
  apiClient.defaults.adapter = reject(401);
});

describe('when the access token has expired', () => {
  it.each([
    ['the network drops', null],
    ['the server is waking up', 503],
  ])('keeps the engineer signed in if %s during the refresh', async (_name, status) => {
    authlessClient.defaults.adapter = reject(status);
    await expect(apiClient.get('/cases')).rejects.toBeDefined();
    expect(clearSession).not.toHaveBeenCalled();
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  it.each([401, 403])('signs out when the server refuses the refresh with %s', async status => {
    authlessClient.defaults.adapter = reject(status);
    await expect(apiClient.get('/cases')).rejects.toBeDefined();
    expect(clearSession).toHaveBeenCalled();
    expect(onAuthFailure).toHaveBeenCalled();
  });
});

describe('at launch', () => {
  it.each([
    [null, 'authenticated'],
    [503, 'authenticated'],
    [401, 'unauthenticated'],
  ])('a refresh failing with %s leaves the engineer %s', async (status, expected) => {
    authlessClient.defaults.adapter = reject(status);
    await bootstrapAuthSession();
    expect(authStore.getState().status).toBe(expected);
  });
});

describe('at launch with signal but no working internet', () => {
  it('opens the app without waiting for the request to time out', async () => {
    authlessClient.defaults.adapter = () => new Promise(() => undefined);
    await bootstrapAuthSession(20);
    expect(authStore.getState().status).toBe('authenticated');
    __resetClientInterceptorsForTests();
  });
});

describe('when the engineer signs out and in again during a refresh', () => {
  it.each([200, 401])('an old answer (%s) leaves the new session alone', async status => {
    (getRefreshToken as jest.Mock).mockResolvedValueOnce('refresh').mockResolvedValue('newer');
    authlessClient.defaults.adapter =
      status === 401
        ? reject(401)
        : async config =>
            ({ status, config, headers: {}, data: { data: { accessToken: 'a', refreshToken: 'b', user: {} } } } as AxiosResponse);
    await expect(apiClient.get('/cases')).rejects.toBeDefined();
    expect(setTokens).not.toHaveBeenCalled();
    expect(clearSession).not.toHaveBeenCalled();
    expect(onAuthFailure).not.toHaveBeenCalled();
  });
});
