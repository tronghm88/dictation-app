import { useQuery } from '@tanstack/react-query';
import { useAuth } from './auth/AuthContext';

/**
 * Query key of the learner's role. Invalidate it when an editor call answers `403 not_moderator`
 * (spec 005 FR-003), so the entry points disappear at once.
 */
export const roleQueryKey = ['me', 'role'] as const;

export interface Role {
  /** `true` only while the api says so; `false` until loaded, when signed out and on errors. */
  isModerator: boolean;
  /** The account is an admin's: show the admin button (the admin api still checks its session). */
  isAdmin: boolean;
  loaded: boolean;
  /** The question was answered, or failed. */
  settled: boolean;
}

/**
 * Whether the signed-in learner is a moderator now (spec 005 FR-003, research R10), from
 * `GET /me/role`. The role is never read from the token: it is asked again whenever the window
 * gets the focus back, so a removed role hides the editor entry points without a new sign-in
 * (the api still checks every editor call, FR-005).
 *
 * Kept outside the lazy `features/lesson-editor` chunk: the lesson page and the nav import it.
 */
export function useRole(): Role {
  const { api, status } = useAuth();
  const q = useQuery({
    queryKey: roleQueryKey,
    queryFn: () => api.get('/me/role'),
    enabled: status === 'authenticated',
    refetchOnWindowFocus: 'always',
  });
  return {
    isModerator: q.data?.isModerator === true,
    isAdmin: q.data?.isAdmin === true,
    loaded: q.isSuccess,
    settled: q.isSuccess || q.isError,
  };
}
