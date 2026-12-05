/**
 * scripts/telegram-code.ts — print a 6-digit /start code for a person, without
 * the web console. Valid 15 minutes, single use.
 *
 *   npx tsx --env-file=.env.local scripts/telegram-code.ts <email> [workspace-slug]
 *
 * Without a slug it uses the person's first company (what the console shows).
 */
import { createClient } from '@supabase/supabase-js';

async function main(): Promise<void> {
  const [email, slug] = process.argv.slice(2);
  if (!email) throw new Error('usage: telegram-code.ts <email> [workspace-slug]');
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are required');
  const db = createClient(url, key, { auth: { persistSession: false } });

  let userId: string | undefined;
  for (let page = 1; !userId; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    userId = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())?.id;
    if (data.users.length < 200) break;
  }
  if (!userId) throw new Error(`no login for ${email} — add them first with scripts/add-owner.ts`);

  const { data, error } = await db.from('memberships').select('workspace_id, workspaces(slug, name)').eq('user_id', userId).order('created_at');
  if (error) throw new Error(error.message);
  const mine = (data ?? []) as unknown as { workspace_id: string; workspaces: { slug: string; name: string } }[];
  const pick = slug ? mine.find((m) => m.workspaces.slug === slug) : mine[0];
  if (!pick) throw new Error(`${email} has no access to ${slug ?? 'any company'}`);

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0');
  const ins = await db.from('telegram_link_codes').insert({ code, workspace_id: pick.workspace_id, user_id: userId, expires_at: new Date(Date.now() + 15 * 60_000).toISOString() });
  if (ins.error) throw new Error(ins.error.message);
  console.info(`Company: ${pick.workspaces.name}\nSend this to @SetiaxBOT within 15 minutes:\n\n  /start ${code}\n\nor open https://t.me/SetiaxBOT?start=${code}`);
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exitCode = 1;
});
