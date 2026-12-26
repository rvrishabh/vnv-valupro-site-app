import { useMutation } from '@tanstack/react-query';
import { Platform } from 'react-native';
import { revokeSession } from '../../services/api/client';
import { clearCaseCache } from '../../services/storage/caseCacheStorage';
import { authStore } from '../../stores/authStore';
import { clearAllSiteVisitDrafts } from '../../services/storage/siteVisitDraftStorage';
import { pendingPhotoStore } from '../../stores/pendingPhotoStore';

/** Ends the session on the server when it can be reached, and always on this phone. */
export const useLogoutMutation = () =>
  useMutation({
    mutationFn: async () => {
      // First, while the login session can still tell the server.
      if (Platform.OS === 'android') {
        const { stopTracking } =
          require('../../tracking/tracking') as typeof import('../../tracking/tracking');
        await stopTracking().catch(() => {});
      }
      // After the tracking stop, which still needs the session.
      await revokeSession();
      await Promise.all([clearAllSiteVisitDrafts(), pendingPhotoStore.clearAll()]);
    },
    onSettled: async () => {
      await authStore.setUnauthenticated();
      await clearCaseCache();
    },
  });
