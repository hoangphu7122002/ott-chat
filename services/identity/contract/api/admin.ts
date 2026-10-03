/**
 * `GET /api/v1/admin/me` — "am I an admin?" for the admin app (D-125).
 * 200 `AdminMeDto` for a live row in `identity.admins`; 403 FORBIDDEN for any
 * other signed-in user; 401 without a valid token. The admin app shows its
 * screens only after a 200.
 */
export interface AdminMeDto {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
}
