/**
 * POST /api/workspaces/:id/ratecard/import — TECH §7.11, B78.
 * Owner/manager. Multipart `file` (csv ≤ 1 MB — PDFs rejected; photos are
 * B79's vision path) or JSON { text }. Runs synchronously (< 50 s) and
 * returns 200 { import_id, proposed: ImportProposal }. The proposal is
 * persisted on ratecard_imports (status 'proposed') — NOTHING is live
 * until /confirm. file_path records the kind (no Storage write for text;
 * uploaded files stay in the request only).
 */

import { NextResponse } from 'next/server';
import { assertMember } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { buildImportProposalFromCsv, type ImportProposal } from '@/lib/ai/ratecard-import';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const CSV_MAX = 1_000_000;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  try {
    const { id: workspaceId } = await ctx.params;
    await assertMember(workspaceId, ['owner', 'manager']);

    const db = getAdminClient();

    let csvText: string;
    let filePath: string;
    let fileKind: 'csv' | 'text';

    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return errorResponse(400, 'BAD_REQUEST', 'Attach a CSV file or paste the text.', 'Lampirkan fail CSV atau tampal teks.');
      }
      const name = file.name.toLowerCase();
      if (name.endsWith('.pdf') || file.type === 'application/pdf') {
        return errorResponse(422, 'PDF_NOT_ACCEPTED', 'PDFs are not accepted — photograph or screenshot the page instead.', 'PDF tidak diterima — ambil gambar halaman tersebut.');
      }
      if (file.size > CSV_MAX) {
        return errorResponse(422, 'TOO_LARGE', 'CSV must be ≤ 1 MB.', 'CSV mesti ≤ 1 MB.');
      }
      csvText = await file.text();
      fileKind = 'csv';
      filePath = `imports/${workspaceId}/${crypto.randomUUID()}.csv`;
    } else {
      const body = (await request.json().catch(() => null)) as { text?: string } | null;
      if (!body?.text || body.text.trim().length === 0) {
        return errorResponse(400, 'BAD_REQUEST', 'Paste the rate card text.', 'Tampal teks rate card.');
      }
      if (body.text.length > CSV_MAX) {
        return errorResponse(422, 'TOO_LARGE', 'Text must be ≤ 1 MB.', 'Teks mesti ≤ 1 MB.');
      }
      csvText = body.text;
      fileKind = 'text';
      filePath = `imports/${workspaceId}/pasted.txt`;
    }

    const proposed: ImportProposal = buildImportProposalFromCsv(csvText);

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
