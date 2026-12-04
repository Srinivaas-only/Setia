/**
 * POST /api/workspaces/:id/ratecard/import — TECH §7.11, B78/B79.
 * Owner/manager. Multipart `file` (csv ≤ 1 MB; photo jpg/png/webp ≤ 4 MB —
 * the browser already downsized to ≤ 2,000 px / ≤ 2 MB; PDFs rejected) or
 * JSON { text }. Runs synchronously (< 50 s) and returns 200
 * { import_id, proposed: ImportProposal }. CSV parses deterministically;
 * photos run the ILMU vision prompt (every row needs_review). The
 * proposal persists on ratecard_imports (status 'proposed') — NOTHING is
 * live until /confirm.
 */

import { NextResponse } from 'next/server';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { buildImportProposalFromCsv, extractRatecardFromImage, type ImportProposal } from '@/lib/ai/ratecard-import';
import { getLLM } from '@/lib/ai/provider';

const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const CSV_MAX = 1_000_000;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: workspaceId } = await ctx.params;
    await assertMember(workspaceId, ['owner', 'manager']);

    const db = getAdminClient();

    let proposed: ImportProposal;
    let filePath: string;
    let fileKind: 'csv' | 'text' | 'image';

    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return errorResponse(400, 'BAD_REQUEST', 'Attach a CSV or photo, or paste the text.', 'Lampirkan CSV atau gambar, atau tampal teks.');
      }
      const name = file.name.toLowerCase();
      if (name.endsWith('.pdf') || file.type === 'application/pdf') {
        return errorResponse(422, 'PDF_NOT_ACCEPTED', 'PDFs are not accepted — photograph or screenshot the page instead.', 'PDF tidak diterima — ambil gambar halaman tersebut.');
      }
      const isImage = IMAGE_MIMES.includes(file.type) || name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.png') || name.endsWith('.webp');
      if (isImage) {
        // photo path (B79): vision extraction, every row needs_review
        if (file.size > 4_000_000) {
          return errorResponse(422, 'TOO_LARGE', 'Photo must be ≤ 4 MB (the browser downsizes before upload).', 'Gambar mesti ≤ 4 MB (pelayar mengecilkan sebelum muat naik).');
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await extractRatecardFromImage({ bytes, mime: file.type || 'image/jpeg' }, getLLM());
        if ('error' in res) {
          return errorResponse(422, 'IMPORT_FAILED', 'Could not read the price list from this photo — try a sharper shot or paste the text.', 'Tak dapat baca senarai harga dari gambar — cuba gambar lebih jelas atau tampal teks.');
        }
        proposed = res;
        fileKind = 'image';
        filePath = `imports/${workspaceId}/${crypto.randomUUID()}.jpg`;
      } else {
        if (file.size > CSV_MAX) {
          return errorResponse(422, 'TOO_LARGE', 'CSV must be ≤ 1 MB.', 'CSV mesti ≤ 1 MB.');
        }
        proposed = buildImportProposalFromCsv(await file.text());
        fileKind = 'csv';
        filePath = `imports/${workspaceId}/${crypto.randomUUID()}.csv`;
      }
    } else {
      const body = (await request.json().catch(() => null)) as { text?: string } | null;
      if (!body?.text || body.text.trim().length === 0) {
        return errorResponse(400, 'BAD_REQUEST', 'Paste the rate card text.', 'Tampal teks rate card.');
      }
      if (body.text.length > CSV_MAX) {
        return errorResponse(422, 'TOO_LARGE', 'Text must be ≤ 1 MB.', 'Teks mesti ≤ 1 MB.');
      }
      proposed = buildImportProposalFromCsv(body.text);
      fileKind = 'text';
      filePath = `imports/${workspaceId}/pasted.txt`;
    }

    const { data: row } = await db
      .from('ratecard_imports')
      .insert({
        workspace_id: workspaceId,
        file_path: filePath,
        file_kind: fileKind,
        status: 'proposed',
        proposed,
      })
      .select('id')
      .single();

    return NextResponse.json(
      { import_id: (row as { id: string } | null)?.id ?? null, proposed },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return catchToEnvelope(err, 'POST /api/workspaces/:id/ratecard/import');
  }
}
