/**
 * lib/db/auth.ts — requireUser / assertMember (TECH §11.1, B36).
 * requireUser(): 401 AUTH_REQUIRED if no session.
 * assertMember(ws, roles): 403 FORBIDDEN if not a member with one of the
 * given roles. Returns the membership row (source tagging uses is_team).
 *
 * Money rule reminder: no money handled here.
 */

import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { publicEnv } from '@/lib/env';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type MembershipRow = {
  workspace_id: string;
  user_id: string;
  role: 'owner' | 'manager' | 'viewer';
  is_team: boolean;
};

async function serverClient() {
  const cookieStore = await cookies();
  return createServerClient(publicEnv().NEXT_PUBLIC_SUPABASE_URL, publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(list) {
        try {
          for (const { name, value, options } of list) cookieStore.set(name, value, options);
        } catch {
          // Server Component context — middleware handles refresh.
        }
      },
    },
  });
}

/** Throws 401 HttpError when there is no authenticated user. */
export async function requireUser(): Promise<{ id: string; email: string | null }> {
  const supabase = await serverClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw new HttpError(401, 'AUTH_REQUIRED', 'Sign in required.');
  }
  return { id: data.user.id, email: data.user.email ?? null };
}

/** Throws 403 HttpError when the user is not a member with one of `roles`. */
export async function assertMember(
  workspaceId: string,
  roles: ('owner' | 'manager' | 'viewer')[] = ['owner', 'manager', 'viewer'],
): Promise<MembershipRow> {
  const user = await requireUser();
  const supabase = await serverClient();
  const { data, error } = await supabase
    .from('memberships')
    .select('workspace_id, user_id, role, is_team')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (error || !data) {
    throw new HttpError(403, 'FORBIDDEN', 'Not a member of this workspace.');
  }
  const membership = data as MembershipRow;
  if (!roles.includes(membership.role)) {
    throw new HttpError(403, 'FORBIDDEN', `Requires role: ${roles.join('|')}.`);
  }
  return membership;
}
