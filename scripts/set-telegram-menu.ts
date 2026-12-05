/**
 * scripts/set-telegram-menu.ts — plain-words descriptions for the bot's "Menu" button.
 *   npx tsx --env-file=.env.local scripts/set-telegram-menu.ts
 */
import { Api } from 'grammy';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error('TELEGRAM_BOT_TOKEN is required');

void new Api(token)
  .setMyCommands([
    { command: 'menu', description: 'Show the buttons and how to use Setia' },
    { command: 'kerja', description: 'See my upcoming jobs' },
  ])
  .then(() => console.info('Menu updated.'));
