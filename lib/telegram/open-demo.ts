/**
 * lib/telegram/open-demo.ts — open demo: anyone who messages the bot is joined
 * to the demo company straight away, no code needed. Only ever joins a
 * workspace flagged is_demo, so real company data is never exposed this way.
 *
 * Each Telegram user gets their own placeholder login (no password, no real
 * email) so approvals and payments are still recorded against a person.
 */

import { getAdminClient } from '@/lib/db/admin';

/** The demo company new Telegram users join. */
export const OPEN_DEMO_SLUG = process.env.OPEN_DEMO_SLUG ?? 'tsl-demo';

const placeholderEmail = (telegramUserId: number): string => `tg${telegramUserId}@demo.setia.invalid`;

async function placeholderUser(telegramUserId: number, name: string): Promise<string> {
  const db = getAdminClient();
  const email = placeholderEmail(telegramUserId);
  const made = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { telegram_user_id: telegramUserId, name } });
  if (!made.error) return made.data.user.id;
  // already created on an earlier visit
  for (let page = 1; page < 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`user lookup: ${error.message}`);
    const hit = data.users.find((u) => u.email === email);
    if (hit) return hit.id;
    if (data.users.length < 200) break;
  }
  throw new Error(`could not create demo user: ${made.error.message}`);
}

/** Join this chat to the demo company. Returns the company name, or null when there is no demo company to join. */
export async function joinOpenDemo(chatId: number, telegramUserId: number, name: string): Promise<string | null> {
  const db = getAdminClient();
  const { data: ws } = await db.from('workspaces').select('id, name, is_demo').eq('slug', OPEN_DEMO_SLUG).maybeSingle();
  const workspace = ws as { id: string; name: string; is_demo: boolean } | null;
  if (!workspace?.is_demo) return null;

  const userId = await placeholderUser(telegramUserId, name);
  const member = await db.from('memberships').upsert({ workspace_id: workspace.id, user_id: userId, role: 'owner', is_team: false }, { onConflict: 'workspace_id,user_id' });
  if (member.error) throw new Error(`demo membership: ${member.error.message}`);

  const row = { workspace_id: workspace.id, user_id: userId, telegram_user_id: telegramUserId, chat_id: chatId, active: true };
  const { data: existing } = await db.from('telegram_links').select('id').eq('telegram_user_id', telegramUserId).maybeSingle();
  const saved = existing
    ? await db.from('telegram_links').update(row).eq('telegram_user_id', telegramUserId)
    : await db.from('telegram_links').insert(row);
  if (saved.error) throw new Error(`demo link: ${saved.error.message}`);
  return workspace.name.replace(/\s*\(demo data\)\s*$/i, '');
}

/** First message a new person sees: who Setia is, what to do, and that it's safe to play. */
export function welcome(name: string, company: string): string {
  return [
    `Hi ${name}! Welcome to Setia, ${company} 👋`,
    '',
    'I’m your back-office secretary. Send me what your client asked for — forward their voice note, record one, or just type it — and I’ll:',
    '• price it from your rate card',
    '• check your gear isn’t booked elsewhere',
    '• write the reply and the PDF quotation for you to send',
    '',
    'When the client changes something or pays, just tell me and I’ll update everything.',
    '',
    'This is a demo copy of your company — every price, booking and client is made up, and nothing is ever sent to anyone. Try anything.',
  ].join('\n');
}
