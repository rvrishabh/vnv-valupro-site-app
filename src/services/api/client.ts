import axios, {
  AxiosError,
  AxiosRequestConfig,
  InternalAxiosRequestConfig,
} from 'axios';
import Config from 'react-native-config';
import { AuthResponse } from '../../types/auth.types';
import { ApiEnvelope, ApiErrorEnvelope } from '../../types/common.types';
import {
  clearSession,
  getAccessToken,
  getRefreshToken,
  setTokens,
  setUser,
} from '../storage/secureAuthStorage';

const BASE_URL = Config.API_BASE_URL;

let onAuthFailureHandler: (() => void) | null = null;
let refreshPromise: Promise<AuthResponse> | null = null;

type RetriableRequest = AxiosRequestConfig & {
  _retry?: boolean;
};

// The backend (Render free tier) spins down after ~15 min idle; the next
// request then waits for a cold container instead of the usual few hundred
// ms. 20s wasn't always enough to survive that wait, so both clients give a
// cold start real room — this only affects the rare slow request, not the
// normal-case latency.
const REQUEST_TIMEOUT_MS = 45000;

export const authlessClient = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  headers: { 'Content-Type': 'application/json' },
});

export const apiClient = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  headers: { 'Content-Type': 'application/json' },
});

export const setOnAuthFailure = (handler: (() => void) | null) => {
  onAuthFailureHandler = handler;
};

/**
 * Fired once as soon as the app launches (before the engineer has typed
 * anything) so a cold backend starts waking up behind the splash/login
 * screen instead of behind whatever the engineer taps first. Best-effort:
 * failures here are silent — the request that actually needs the data will
 * retry and surface its own error if the server is still unreachable.
 */
export const warmBackend = () => {
  const origin = BASE_URL?.replace(/\/api\/v1\/?$/, '');
  if (!origin) {
    return;
  }
  fetch(origin).catch(() => {});
};

/** Shown when a request never got a response — most often a cold Render instance waking up. */
export const NETWORK_ERROR_MESSAGE =
  "Couldn't reach the server — it may be waking up after being idle. Wait a few seconds and try again.";

/**
 * True for the specific "never got a response" failure `getApiErrorMessage`
 * produces — i.e. likely a cold start, not a real 4xx/5xx from the server.
 * API functions re-throw a plain `Error(getApiErrorMessage(...))`, so by the
 * time a mutation's `retry` predicate sees it, message-matching is the only
 * signal left; used to retry only the safe, idempotent case (auth calls
 * that never reached the server) without retrying a genuine rejection.
 */
export const isNetworkErrorMessage = (error: unknown): boolean =>
  error instanceof Error && error.message === NETWORK_ERROR_MESSAGE;

/**
 * The backend reports failures as `{ success: false, error, statusCode }`, where
 * `error` is an array of messages when class-validator rejects a body.
 */
export const getApiErrorMessage = (
  error: unknown,
  fallback = 'Something went wrong',
): string => {
  const axiosError = error as AxiosError<ApiErrorEnvelope>;
  if (axiosError?.isAxiosError && !axiosError.response) {
    return NETWORK_ERROR_MESSAGE;
  }
  const apiError = axiosError?.response?.data?.error;
  if (Array.isArray(apiError)) {
    return apiError.join('\n');
  }
  if (typeof apiError === 'string' && apiError) {
    return apiError;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
};

const NO_SESSION_MESSAGE = 'No refresh session';

/**
 * True only when the session itself is gone: there is no refresh token, or the
 * server looked at it and refused. A dropped connection, a timeout or a server
 * that is still waking up says nothing about the session, and must not sign an
 * engineer out in the field.
 */
export const isSessionRejected = (error: unknown): boolean => {
  const status = (error as AxiosError)?.response?.status;
  return (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    (error instanceof Error && error.message === NO_SESSION_MESSAGE)
  );
};

/**
 * Mobile refresh sends the refresh token in the body (the web portal uses a
 * cookie). The backend re-checks that the account is still active/approved,
 * so a deactivated engineer is signed out on their next refresh.
 */
const requestSession = async (): Promise<AuthResponse> => {
  const refreshToken = await getRefreshToken();
  if (!refreshToken) {
    throw new Error(NO_SESSION_MESSAGE);
  }

  // The engineer may sign out, or in again, while the request is running. Its
  // answer, good or bad, then says nothing about the session there is now.
  const assertStillCurrent = async () => {
    if ((await getRefreshToken()) !== refreshToken) {
      throw new Error('The session changed during the refresh');
    }
  };

  const { data } = await authlessClient
    .post<ApiEnvelope<AuthResponse>>('/auth/refresh', { refreshToken })
    .catch(async error => {
      await assertStillCurrent();
      throw error;
    });

  const session = data?.data;
  if (!session?.accessToken || !session?.refreshToken) {
    throw new Error('Invalid refresh response');
  }
  await assertStillCurrent();

  await Promise.all([
    setTokens(session.accessToken, session.refreshToken),
    setUser(session.user),
  ]);

  return session;
};

/** One refresh at a time, shared by the launch check and every request that hit a 401. */
export const refreshSession = (): Promise<AuthResponse> => {
  if (!refreshPromise) {
    refreshPromise = requestSession().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
};

/**
 * Tells the server to stop accepting this sign-in. Best effort: signing out
 * must also work with no signal.
 */
export const revokeSession = async () => {
  const token = await getAccessToken();
  if (token) {
    authlessClient
      .post('/auth/logout', {}, { headers: { Authorization: `Bearer ${token}` } })
      .catch(() => undefined);
  }
};

apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const token = await getAccessToken();
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    // Default Content-Type is application/json. For FormData uploads that forces
    // a broken body — let RN set multipart + boundary itself.
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      const headers = config.headers as {
        delete?: (name: string) => void;
        ['Content-Type']?: string;
      };
      if (typeof headers?.delete === 'function') {
        headers.delete('Content-Type');
      } else if (headers) {
        delete headers['Content-Type'];
      }
    }

    return config;
  },
  error => Promise.reject(error),
);

apiClient.interceptors.response.use(
  response => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as RetriableRequest;

    if (!error.response || error.response.status !== 401 || originalRequest?._retry) {
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    try {
      const { accessToken: nextAccessToken } = await refreshSession();
      originalRequest.headers = {
        ...(originalRequest.headers ?? {}),
        Authorization: `Bearer ${nextAccessToken}`,
      };
    } catch (refreshError) {
      if (isSessionRejected(refreshError)) {
        await clearSession();
        onAuthFailureHandler?.();
      }
      return Promise.reject(refreshError);
    }
    return apiClient(originalRequest);
  },
);

export const __resetClientInterceptorsForTests = () => {
  refreshPromise = null;
  onAuthFailureHandler = null;
};
