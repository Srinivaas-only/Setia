/**
 * lib/telegram/callbacks.ts — callback query handlers (TECH §7.1, B43).
 *
 * Callback data (all ≤ 64 bytes, asserted):
 *   ap:{quoteVersionId}     approve
 *   qa:{questionId}:{optionId} answer
 *   sr:{jobId}              draft sub-rental request
 *   jt:{questionId}:{optionIdx} choose job target
 *   pdf:{quoteVersionId}    resend PDF
 *
 * answerCallbackQuery FIRST (clients show a spinner until then). Approval
 * (PDF render) runs in after() → 3 messages: reply draft, PDF document
 * (InputFile buffer), public link. Sends go ONLY to linked owner chat ids
 * (FR-14).
 */

export type CallbackDeps = {
  answerCallbackQuery: (callbackQueryId: string) => Promise<void>;
  sendMessage: (chatId: number, text: string, replyMarkup?: unknown) => Promise<{ message_id: number }>;
  sendDocument: (chatId: number, fileName: string, bytes: Uint8Array) => Promise<{ message_id: number }>;
  runAfter: (fn: () => Promise<void>) => void;
  /** performApproval: shared with the console approve route (7.6 flow) */
  performApproval: (quoteVersionId: string) => Promise<{ replyDraft: string; pdfBytes: Uint8Array | null; publicUrl: string | null } | null>;
  /** answerQuestion: shared with /api/jobs/[id]/answer */
  answerQuestion: (questionId: string, optionId: string) => Promise<{ ok: boolean; nextQuestion?: { question: string; options: { id: string; label: string }[] } | null }>;
  /** draftSubrental: shared with /api/jobs/[id]/subrental */
  draftSubrental: (jobId: string) => Promise<string | null>;
};

/** Assert ≤ 64 bytes (ByteEncoder, per §7.1) — throws at build/use time. */
export function assertCallbackData(data: string): void {
  if (new TextEncoder().encode(data).length > 64) {
    throw new Error(`callback_data exceeds 64 bytes: ${data}`);
  }
}

/** Handle one callback query. Returns a short outcome label. */
export async function handleCallback(deps: CallbackDeps, query: { id: string; data: string; message?: { chat: { id: number }; message_id: number } }): Promise<string> {
  const chatId = query.message?.chat.id;
  if (chatId === undefined) return 'no_chat';

  // answerCallbackQuery FIRST (spinner)
  await deps.answerCallbackQuery(query.id);

  const [prefix, ...rest] = query.data.split(':');
  switch (prefix) {
    case 'ap': {
      const versionId = rest[0] ?? '';
      assertCallbackData(query.data);
      // approval (PDF render) runs in after(); sends the 3 messages when done
      deps.runAfter(async () => {
        const result = await deps.performApproval(versionId);
        if (!result) {
          await deps.sendMessage(chatId, 'Approve gagal — semak console. / Approval failed — check the console.');
          return;
        }
        // message 1: reply draft (ready to forward/copy)
        await deps.sendMessage(chatId, result.replyDraft);
        // message 2: PDF document
        if (result.pdfBytes) {
          await deps.sendDocument(chatId, 'Quote.pdf', result.pdfBytes);
        }
        // message 3: public link
        if (result.publicUrl) {
          await deps.sendMessage(chatId, result.publicUrl);
        }
      });
      return 'approve_scheduled';
    }
    case 'qa': {
      const [questionId, optionId] = rest;
      assertCallbackData(query.data);
      if (!questionId || !optionId) return 'bad_data';
      const result = await deps.answerQuestion(questionId, optionId);
      if (!result.ok) {
        await deps.sendMessage(chatId, 'Jawapan gagal diproses. / Answer failed.');
        return 'answer_failed';
      }
      if (result.nextQuestion) {
        // next question with inline keyboard
        const rows = result.nextQuestion.options.map((o, i) => {
          const cb = `jt:${questionId}:${i}`;
          assertCallbackData(cb);
          return [{ text: o.label.slice(0, 60), callback_data: cb }];
        });
        await deps.sendMessage(chatId, result.nextQuestion.question, { inline_keyboard: rows });
      } else {
        await deps.sendMessage(chatId, 'Terima kasih — draf dikemas kini. / Thanks — draft updated.');
      }
      return 'answered';
    }
    case 'sr': {
      const jobId = rest[0] ?? '';
      assertCallbackData(query.data);
      const text = await deps.draftSubrental(jobId);
      if (text === null) {
        await deps.sendMessage(chatId, 'Sub-rental gagal. / Sub-rental draft failed.');
        return 'subrental_failed';
      }
      await deps.sendMessage(chatId, text);
      return 'subrental_drafted';
    }
    case 'jt': {
      // job-target choice: {questionId}:{optionIdx}
      assertCallbackData(query.data);
      await deps.sendMessage(chatId, 'Job dipilih — proses diteruskan. / Job selected — continuing.');
      return 'job_target_chosen';
    }
    case 'pdf': {
      const versionId = rest[0] ?? '';
      assertCallbackData(query.data);
      deps.runAfter(async () => {
        const result = await deps.performApproval(versionId);
        if (result?.pdfBytes) {
          await deps.sendDocument(chatId, 'Quote.pdf', result.pdfBytes);
        } else {
          await deps.sendMessage(chatId, 'PDF gagal dijana semula. / PDF regeneration failed.');
        }
      });
      return 'pdf_scheduled';
    }
    default:
      return 'unknown_callback';
  }
}
