import { config } from './config.js';
import { getUserRoleNames } from './logto.js';
import type { RoleMetadata } from './discord.js';

/** Map Logto roles to Discord metadata. Staff implies Member. */
export async function computeMetadata(logtoUserId: string): Promise<RoleMetadata> {
  const roles = await getUserRoleNames(logtoUserId);
  const isStaff = roles.includes(config.ROLE_STAFF);
  const isMember = roles.includes(config.ROLE_MEMBER) || isStaff;
  return { is_member: isMember, is_staff: isStaff };
}
