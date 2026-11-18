import { useMutation } from '@tanstack/react-query';
import { ApiResultError, unwrapApiResult } from '@web/api';
import { classifyDeletionError } from '@web/modules/profile/accountDeletionRules';
import type { DeletionErrorKind } from '@web/modules/profile/accountDeletionRules';
import { profileService } from '@web/modules/profile/services';
import type { DeleteMyAccountRequest } from '@web/modules/profile/types';

/** `POST /me/deletion` (FR-1.10). The caller signs out on success; this hook only sends. */
export function useDeleteMyAccountMutation() {
  return useMutation({
    mutationFn: (request: DeleteMyAccountRequest) =>
      profileService.deleteMyAccount(request).then(unwrapApiResult),
  });
}

/** What went wrong, in the three ways the dialog words differently. */
export function deletionErrorKind(error: unknown): DeletionErrorKind {
  return classifyDeletionError(error instanceof ApiResultError ? error.apiError.status : undefined);
}
