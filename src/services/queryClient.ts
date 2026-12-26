import { focusManager, QueryClient } from '@tanstack/react-query';
import { AppState } from 'react-native';

const DAY_MS = 24 * 60 * 60 * 1000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A cold backend can outlast one retry; a second one (same backoff:
      // 1s, then 2s) covers most of what we've seen without piling up
      // requests for a server that's genuinely down.
      retry: 2,
      staleTime: 30_000,
      // Cases must stay available for a whole day in the field, not just for
      // five minutes after their screen was closed (see caseCacheStorage).
      gcTime: 7 * DAY_MS,
    },
  },
});

// Coming back to the app refreshes what is on screen once it is out of date.
AppState.addEventListener('change', state => focusManager.setFocused(state === 'active'));
