/**
 * B31 tests — question (§6.6) and reply (§6.7) prompts, validators,
 * fallback templates, placeholder filling.
 * Acceptance: every RM in a filled reply equals an engine figure.
 */

import { describe, it, expect, vi } from 'vitest';

import { QUESTION_SYSTEM, buildQuestionMessages } from '../prompts/question';
import { askQuestion, validateQuestion, FALLBACK_QUESTIONS, type Questioned } from '../question';
import { REPLY_SYSTEM, buildReplyMessages } from '../prompts/reply';
import { draftReply, validateReplyDraft, fillReplyPlaceholders, FALLBACK_REPLY_EN, FALLBACK_REPLY_MS, type ReplyFillValues } from '../reply';
import { formatRM } from '../../engine/money';

// ---------------------------------------------------------------------------
// question prompt (§6.6)

describe('question prompt (verbatim §6.6)', () => {
  it('system prompt is spec text', () => {
    expect(QUESTION_SYSTEM).toContain('You write ONE short clarifying question for the OWNER of');
    expect(QUESTION_SYSTEM).toContain('max 140 characters; one question only');
    expect(QUESTION_SYSTEM).toContain('You may NOT add, remove or reorder options. Output JSON only.');
  });
  it('user message carries context, ambiguity, client words, options', () => {
    const msgs = buildQuestionMessages({
      workspace_name: 'Demo AV Co',
      owner_language: 'mixed',
      job_title: 'MITEC dinner, 1,500 pax',
      show_dates_human: '14 Dec 2026 (Mon)',
      pax_human: '1,500 pax',
      code: 'MISSING_SIZE',
      field_path: 'lines[3].size',
      evidence: 'one big LED screen',
      options: [
        { id: 'o1', meaning: 'Standard 6m × 3.5m P4.8' },
        { id: 'o2', meaning: 'Widescreen 10m × 3.5m P4.8' },
      ],
    });
    expect(msgs[1]!.content).toContain('AMBIGUITY: MISSING_SIZE on lines[3].size');
    expect(msgs[1]!.content).toContain('CLIENT WORDS: "one big LED screen"');
    expect(msgs[1]!.content).toContain('- id: o1 | meaning: Standard 6m × 3.5m P4.8');
  });
});

describe('validateQuestion (TECH §6.6)', () => {
  const good = { question: 'Which size did they mean?', options: [{ id: 'o1', label: 'Standard 6m × 3.5m P4.8' }, { id: 'o2', label: 'Widescreen 10m × 3.5m P4.8' }] };
  it('accepts matching ids in order, 2–4 options, ends with ?', () => {
    expect(validateQuestion(good, ['o1', 'o2'])).not.toBeNull();
  });
  it('rejects reordered / added / removed options', () => {
    expect(validateQuestion(good, ['o2', 'o1'])).toBeNull();
    expect(validateQuestion(good, ['o1', 'o2', 'o3'])).toBeNull();
    expect(validateQuestion(good, ['o1'])).toBeNull();
  });
  it('rejects a question not ending with ?', () => {
    expect(validateQuestion({ ...good, question: 'Which size' }, ['o1', 'o2'])).toBeNull();
  });
  it('rejects labels > 40 chars', () => {
    expect(
      validateQuestion({ ...good, options: [{ id: 'o1', label: 'x'.repeat(41) }, good.options[1]!] }, ['o1', 'o2']),
    ).toBeNull();
  });
});

describe('askQuestion with fake provider', () => {
  const opts = {
    workspace_name: 'Demo AV Co',
    owner_language: 'mixed' as const,
    job_title: 'MITEC dinner, 1,500 pax',
    show_dates_human: '14 Dec 2026 (Mon)',
    pax_human: '1,500 pax',
    code: 'MISSING_SIZE',
    field_path: 'lines[3].size',
    evidence: 'one big LED screen',
    options: [
      { id: 'o1', meaning: 'Standard 6m × 3.5m P4.8' },
      { id: 'o2', meaning: 'Widescreen 10m × 3.5m P4.8' },
    ],
  };
  const providerOf = (text: string) => ({
    name: 'fake',
    capabilities: { asr: false, vision: false, jsonMode: true, acceptsAudio: [] },
    complete: vi.fn(async () => ({ text })),
    transcribe: vi.fn(async () => ({ text: '', language: null, segments: [], provider: 'fake', duration_s: null })),
  });

  it('valid LLM output passes through', async () => {
    const p = providerOf('{"question":"\\"One big LED screen\\" — standard 6m × 3.5m P4.8 backdrop, or the widescreen?","options":[{"id":"o1","label":"Standard 6m × 3.5m P4.8"},{"id":"o2","label":"Widescreen 10m × 3.5m P4.8"}]}');
    const res = await askQuestion(opts, p as never);
    expect(res.fallbackUsed).toBe(false);
    expect(res.question.endsWith('?')).toBe(true);
  });
  it('invalid output → fallback template for the code', async () => {
    const p = providerOf('{"question":"no options","options":[{"id":"zzz","label":"x"}]}');
    const res = await askQuestion(opts, p as never);
    expect(res.fallbackUsed).toBe(true);
    expect(res.question).toBe(FALLBACK_QUESTIONS.MISSING_SIZE!.en);
    expect(res.options.map((o) => o.id)).toEqual(['o1', 'o2']);
  });
  it('s1 example question validates (§6.6 example)', () => {
    const example = {
      question: '"One big LED screen" — our standard 6m × 3.5m P4.8 backdrop, or the widescreen?',
      options: [
        { id: 'o1', label: 'Standard 6m × 3.5m P4.8' },
        { id: 'o2', label: 'Widescreen 10m × 3.5m P4.8' },
      ],
    };
    expect(validateQuestion(example, ['o1', 'o2'])).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// reply prompt (§6.7)

describe('reply prompt (verbatim §6.7)', () => {
  it('system prompt is spec text with placeholder rules', () => {
    expect(REPLY_SYSTEM).toContain('You draft a WhatsApp-style reply that');
    expect(REPLY_SYSTEM).toContain('{{TOTAL}} {{DEPOSIT}} {{BALANCE}} {{QUOTE_LINK}} {{VERSION}} {{EVENT_DATE}}');
    expect(REPLY_SYSTEM).toContain('Payment: say "Payment details will be sent separately."');
    expect(REPLY_SYSTEM).toContain('Never mention Setia, AI, or that this was drafted automatically.');
  });
  it('user message carries tone samples, items, assumptions, changes', () => {
    const msgs = buildReplyMessages({
      workspace_name: 'Demo AV Co',
      owner_role_label: 'the boss',
      reply_language: 'mixed',
      kind: 'new_quote',
      tone_samples: ['Hi bro, quote attached…'],
      sign_off: 'Thanks bro — Demo AV Co',
      job_title: 'MITEC dinner, 1,500 pax',
      items_plain: 'line array sound (for 1,500 pax), 6 wireless handheld + 2 lapel mics',
      assumptions: ['LED screen size assumed Standard 6m × 3.5m'],
      diff_summary: '',
    });
    expect(msgs[1]!.content).toContain('KIND: new_quote');
    expect(msgs[1]!.content).toContain('Hi bro, quote attached…');
    expect(msgs[1]!.content).toContain('CHANGES: (none)');
  });
});

describe('validateReplyDraft (TECH §6.7 rejects)', () => {
  const ok = 'Quote ready: {{TOTAL}}, deposit {{DEPOSIT}}. {{QUOTE_LINK}}';
  it('accepts a placeholder-only reply', () => {
    expect(validateReplyDraft(ok)).toBe(true);
  });
  it('rejects missing {{TOTAL}} or {{QUOTE_LINK}}', () => {
    expect(validateReplyDraft('total {{DEPOSIT}} {{QUOTE_LINK}}')).toBe(false);
    expect(validateReplyDraft('{{TOTAL}} deposit, no link')).toBe(false);
  });
  it('rejects RM amounts written by the LLM', () => {
    expect(validateReplyDraft('{{TOTAL}} — actually RM47,900 total. {{QUOTE_LINK}}')).toBe(false);
  });
  it('rejects percentages', () => {
    expect(validateReplyDraft('50% deposit. {{TOTAL}} {{QUOTE_LINK}}')).toBe(false);
  });
  it('rejects phone numbers', () => {
    expect(validateReplyDraft('Call 012-3456789. {{TOTAL}} {{QUOTE_LINK}}')).toBe(false);
  });
  it('rejects IC numbers', () => {
    expect(validateReplyDraft('IC 900123-45-6789. {{TOTAL}} {{QUOTE_LINK}}')).toBe(false);
  });
  it('rejects bank account runs', () => {
    expect(validateReplyDraft('Account 123456789012. {{TOTAL}} {{QUOTE_LINK}}')).toBe(false);
  });
  it('rejects the word Setia', () => {
    expect(validateReplyDraft('Setia drafted this. {{TOTAL}} {{QUOTE_LINK}}')).toBe(false);
  });
});

describe('fillReplyPlaceholders — every RM equals an engine figure', () => {
  // T1 golden values (engine output)
  const v: ReplyFillValues = {
    total_sen: 4_790_000,
    deposit_sen: 2_250_000,
    balance_sen: 2_540_000,
    version: 1,
    event_date_human: '14 Dec 2026 (Mon)',
    quote_link: 'https://setia.example/q/abc123',
    items_plain: 'line array sound (for 1,500 pax), 6 wireless handheld + 2 lapel mics, 12 moving heads',
  };

  it('fills fallback EN template with exact engine figures', () => {
    const filled = fillReplyPlaceholders(FALLBACK_REPLY_EN, v);
    expect(filled).toContain('RM47,900.00'); // formatRM(4,790,000) — T1 total
    expect(filled).toContain('RM22,500.00'); // T1 deposit
    expect(filled).toContain('RM25,400.00'); // balance (T1: total - deposit)
    expect(filled).toContain('v1');
    expect(filled).toContain('14 Dec 2026 (Mon)');
    // ACCEPTANCE: every RM figure in the reply equals an engine figure
    const rmFigures = filled.match(/RM[\d,]+\.\d{2}/g) ?? [];
    const engineFigures = new Set([formatRM(v.total_sen), formatRM(v.deposit_sen), formatRM(v.balance_sen)]);
    for (const fig of rmFigures) expect(engineFigures.has(fig)).toBe(true);
    expect(filled).not.toContain('{{');
  });

  it('fills fallback MS template too', () => {
    const filled = fillReplyPlaceholders(FALLBACK_REPLY_MS, v);
    expect(filled).toContain('RM47,900.00');
    expect(filled).not.toContain('{{');
  });
});

describe('draftReply with fake provider', () => {
  const opts = {
    workspace_name: 'Demo AV Co',
    owner_role_label: 'the boss',
    reply_language: 'mixed' as const,
    kind: 'new_quote' as const,
    tone_samples: ['Hi bro, quote attached…'],
    sign_off: 'Thanks bro — Demo AV Co',
    job_title: 'MITEC dinner, 1,500 pax',
    items_plain: 'line array sound',
    assumptions: [] as string[],
    diff_summary: '',
  };
  const providerOf = (text: string) => ({
    name: 'fake',
    capabilities: { asr: false, vision: false, jsonMode: true, acceptsAudio: [] },
    complete: vi.fn(async () => ({ text })),
    transcribe: vi.fn(async () => ({ text: '', language: null, segments: [], provider: 'fake', duration_s: null })),
  });

  it('valid draft passes through', async () => {
    const p = providerOf('{"reply":"Hi bro, quote attached. {{TOTAL}} all in, {{DEPOSIT}} deposit. {{QUOTE_LINK}}","language":"mixed"}');
    const res = await draftReply(opts, p as never);
    expect(res.fallbackUsed).toBe(false);
  });
  it('LLM writing a number → fallback (never trusted)', async () => {
    const p = providerOf('{"reply":"Total RM47,900.00 deposit RM22,500.00 {{QUOTE_LINK}}","language":"mixed"}');
    const res = await draftReply(opts, p as never);
    expect(res.fallbackUsed).toBe(true);
    expect(res.draft).toContain('{{TOTAL}}');
  });
  it('provider failure → bilingual fallback template', async () => {
    const p = providerOf('not json');
    const res = await draftReply(opts, p as never);
    expect(res.fallbackUsed).toBe(true);
  });
});

// Questioned type import guard
export type { Questioned };
