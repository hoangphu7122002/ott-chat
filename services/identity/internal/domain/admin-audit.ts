/**
 * What an admin did to an account, as `identity.admin_audit.action` records it
 * (D-126). The list lives here, not in a CHECK constraint (D-105).
 */
export const ADMIN_AUDIT_ACTIONS = ['lock', 'unlock', 'delete'] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

export const isAdminAuditAction = (value: string): value is AdminAuditAction =>
  (ADMIN_AUDIT_ACTIONS as readonly string[]).includes(value);
