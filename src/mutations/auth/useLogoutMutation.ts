import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Platform } from 'react-native';
import { authStore } from '../../stores/authStore';
import { clearAllSiteVisitDrafts } from '../../services/storage/siteVisitDraftStorage';
import { pendingPhotoStore } from '../../stores/pendingPhotoStore';

/** JWTs are stateless on the backend — logging out just discards them locally. */
export const useLogoutMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      // First, while the login session can still tell the server.
      if (Platform.OS === 'android') {
        const { stopTracking } =
          require('../../tracking/tracking') as typeof import('../../tracking/tracking');
        await stopTracking().catch(() => {});
      }
      await Promise.all([clearAllSiteVisitDrafts(), pendingPhotoStore.clearAll()]);
    },
    onSettled: async () => {
      await authStore.setUnauthenticated();
      queryClient.clear();
    },
  });
};
