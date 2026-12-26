import { useEffect } from 'react';
import { isSessionRejected, refreshSession } from '../../services/api/client';
import { restoreCaseCache, startCaseCacheSaving } from '../../services/storage/caseCacheStorage';
import { authStore } from '../../stores/authStore';

/**
 * How long the splash screen waits for the server. On a phone that shows
 * signal but has no working internet the request would otherwise hold the
 * engineer there until it times out.
 */
const MAX_WAIT_MS = 4000;

/**
 * There is no /me endpoint for mobile users, so a stored session is validated
 * by refreshing it: that both renews the 15-minute access token and re-checks
 * on the server that the engineer is still active and approved.
 */
export const bootstrapAuthSession = async (maxWaitMs = MAX_WAIT_MS) => {
  await authStore.hydrateFromStorage();
  const currentState = authStore.getState();

  if (!currentState.user) {
    await authStore.setUnauthenticated();
    return;
  }

  await restoreCaseCache(currentState.user.id);

  const validated = refreshSession().then(
    session => authStore.setAuthenticated(session),
    error => {
      // Offline, or the server is not up yet: keep the stored session rather
      // than signing the engineer out in the field; the interceptor retries the
      // refresh on the first request that gets a 401.
      if (isSessionRejected(error)) {
        return authStore.setUnauthenticated();
      }
      authStore.markAuthenticatedOffline();
    },
  );

  let handle: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<'late'>(resolve => {
    handle = setTimeout(() => resolve('late'), maxWaitMs);
  });
  const outcome = await Promise.race([validated, waited]);
  if (handle) {
    clearTimeout(handle);
  }
  if (outcome === 'late') {
    // Open with what is on the phone; the answer above still applies when it comes.
    authStore.markAuthenticatedOffline();
  }
};

export const useAuthBootstrap = () => {
  useEffect(() => {
    bootstrapAuthSession();
    return startCaseCacheSaving();
  }, []);
};
