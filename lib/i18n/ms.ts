/**
 * lib/i18n/ms.ts — BM UI strings (TECH §8, B45). Mirrors en.ts exactly.
 */

import type { Dict } from './en';

export const ms: Dict = {
  nav: {
    inbox: 'Inbox',
    audit: 'Audit',
    ratecard: 'Rate card',
    inventory: 'Inventori',
    settings: 'Tetapan',
    newNote: 'Nota baru',
  },
  login: {
    title: 'Log masuk Setia',
    subtitle: 'Kami akan hantar pautan ajaib ke emel anda.',
    emailPlaceholder: 'anda@bisnes.com',
    send: 'Hantar pautan ajaib',
    sent: 'Semak emel anda untuk pautan itu.',
    error: 'Tidak dapat hantar pautan. Cuba lagi.',
  },
  inbox: {
    empty: 'Forward nota suara klien kepada bot, atau tekan Nota baru.',
    tabs: { all: 'Semua', needsMe: 'Perlu saya', upcoming: 'Akan datang', done: 'Selesai' },
    status: {
      needs_answer: 'Perlu jawapan',
      draft_ready: 'Draf sedia',
      approved: 'Diluluskan',
      change_pending: 'Perubahan tertunda',
    },
    balanceDue: 'Baki',
    updated: 'Dikemas kini',
  },
  common: {
    total: 'Jumlah',
    deposit: 'Deposit',
    balanceDue: 'Baki sebelum load-out',
    subtotal: 'Subjumlah',
    approve: 'Luluskan',
    cancel: 'Batal',
    save: 'Simpan',
    loading: 'Memuat…',
  },
  errors: {
    generic: 'Ada masalah. Cuba lagi.',
  },
};
