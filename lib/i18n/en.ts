/**
 * lib/i18n/en.ts — English UI strings (TECH §8, B45).
 * Money never appears here as text (amounts come from formatRM).
 */

export const en = {
  nav: {
    inbox: 'Inbox',
    audit: 'Audit',
    ratecard: 'Rate card',
    inventory: 'Inventory',
    settings: 'Settings',
    newNote: 'New note',
  },
  login: {
    title: 'Sign in to Setia',
    subtitle: 'We will send a magic link to your email.',
    emailPlaceholder: 'you@business.com',
    send: 'Send magic link',
    sent: 'Check your email for the link.',
    error: 'Could not send the link. Try again.',
  },
  inbox: {
    empty: "Forward a client's voice note to the bot, or press New note.",
    tabs: { all: 'All', needsMe: 'Needs me', upcoming: 'Upcoming', done: 'Done' },
    status: {
      needs_answer: 'Needs answer',
      draft_ready: 'Draft ready',
      approved: 'Approved',
      change_pending: 'Change pending',
    },
    balanceDue: 'Balance due',
    updated: 'Updated',
  },
  common: {
    total: 'Total',
    deposit: 'Deposit',
    balanceDue: 'Balance due before load-out',
    subtotal: 'Subtotal',
    approve: 'Approve',
    cancel: 'Cancel',
    save: 'Save',
    loading: 'Loading…',
  },
  errors: {
    generic: 'Something went wrong. Try again.',
  },
};

export type Dict = typeof en;
