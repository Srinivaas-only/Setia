/**
 * scripts/add-owner.ts — give a person access to a company workspace.
 * Creates the login (by email) if it does not exist, then the membership.
 *
 *   npx tsx --env-file=.env.local scripts/add-owner.ts <email> <workspace-slug> [--team]
 *
 * --team marks hackathon/support staff so their activity never counts as real usage.
 */
import { createClient } from '@supabase/supabase-js';

async function main(): Promise<void> {
  const [email, slug] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!email || !slug) throw new Error('usage: add-owner.ts <email> <workspace-slug> [--team]');
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required');
  const db = createClient(url, key, { auth: { persistSession: false } });

  const { data: ws, error: wsErr } = await db.from('workspaces').select('id, name').eq('slug', slug).maybeSingle();
  if (wsErr || !ws) throw new Error(`workspace "${slug}" not found ${wsErr?.message ?? ''}`);

  let userId: string | undefined;
  for (let page = 1; !userId; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    userId = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())?.id;
    if (data.users.length < 200) break;
  }
  if (!userId) {
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true });
    if (error) throw new Error(error.message);
    userId = data.user.id;
  }

  const { error } = await db
    .from('memberships')
    .upsert({ workspace_id: ws.id, user_id: userId, role: 'owner', is_team: process.argv.includes('--team') }, { onConflict: 'workspace_id,user_id' });
  if (error) throw new Error(error.message);
  console.info(`${email} is now an owner of ${ws.name}. They can sign in at /login.`);
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
