import { useMutation, useQueryClient } from '@tanstack/react-query';
import { authStore } from '../../stores/authStore';
import { clearAllSiteVisitDrafts } from '../../services/storage/siteVisitDraftStorage';
import { pendingPhotoStore } from '../../stores/pendingPhotoStore';

/** JWTs are stateless on the backend — logging out just discards them locally. */
export const useLogoutMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      await Promise.all([clearAllSiteVisitDrafts(), pendingPhotoStore.clearAll()]);
    },
    onSettled: async () => {
      await authStore.setUnauthenticated();
      queryClient.clear();
    },
  });
};
