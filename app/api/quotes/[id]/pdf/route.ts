/**
 * GET /api/quotes/:id/pdf — TECH §7.7, B40.
 * Auth: workspace member OR ?token={public_token} matching the job.
 * Streams application/pdf (Content-Disposition inline,
 * "Quote-{workspace-slug}-v{n}.pdf"). Renders on the fly from the immutable
 * snapshot if not stored. 404 for anything else (no existence leaks).
 */

import { errorResponse, catchToEnvelope } from '@/lib/api/envelope';
import { requireUser } from '@/lib/db/auth';
import { getAdminClient } from '@/lib/db/admin';
import { renderQuotePdf } from '@/lib/pdf/render';
import type { QuoteResult, JobSpec } from '@/lib/engine/types';
import { JobSpec as JobSpecSchema } from '@/lib/domain/jobspec';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id: versionId } = await ctx.params;
    const url = new URL(request.url);
    const publicToken = url.searchParams.get('token');

    const db = getAdminClient();
    const { data: version } = await db
      .from('quote_versions')
      .select('id, version, spec, snapshot, job_id, workspace_id')
      .eq('id', versionId)
      .maybeSingle();
    if (!version) {
      return errorResponse(404, 'NOT_FOUND', 'Not found.', 'Tidak dijumpai.');
    }
    const versionRow = version as { id: string; version: number; spec: JobSpec; snapshot: QuoteResult; job_id: string; workspace_id: string };

    const { data: job } = await db.from('jobs').select('id, workspace_id, public_token').eq('id', versionRow.job_id).maybeSingle();
    if (!job) {
      return errorResponse(404, 'NOT_FOUND', 'Not found.', 'Tidak dijumpai.');
    }
    const jobRow = job as { id: string; workspace_id: string; public_token: string | null };

    // auth: public token match OR workspace member
    let authorised = false;
    if (publicToken && jobRow.public_token === publicToken) {
      authorised = true;
    } else {
      try {
        const user = await requireUser();
        const { data: membership } = await db
          .from('memberships')
          .select('role')
          .eq('workspace_id', jobRow.workspace_id)
          .eq('user_id', user.id)
          .maybeSingle();
        authorised = Boolean(membership);
      } catch {
        authorised = false;
      }
    }
    if (!authorised) {
      return errorResponse(404, 'NOT_FOUND', 'Not found.', 'Tidak dijumpai.'); // no existence leaks
    }

    // stored PDF?
    const { data: approval } = await db
      .from('approvals')
      .select('pdf_path')
      .eq('quote_version_id', versionRow.id)
      .maybeSingle();
    const storedPath = (approval as { pdf_path: string | null } | null)?.pdf_path;
    if (storedPath) {
      const { data: blob, error: dlErr } = await getAdminClient().storage.from('quotes').download(storedPath);
      if (!dlErr && blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return pdfResponse(bytes.buffer as ArrayBuffer, versionRow.version, jobIdToSlug(jobRow.workspace_id));
      }
      // fall through to on-demand render
    }

    // render on the fly from the immutable snapshot
    const { data: ws } = await db.from('workspaces').select('slug, name, brand, config').eq('id', jobRow.workspace_id).maybeSingle();
    const wsRow = (ws ?? {}) as { slug: string; name: string; brand: Record<string, unknown>; config: Record<string, unknown> };
    const pdfConfig = (wsRow.config as { pdf?: { language?: 'en' | 'ms'; show_explanations?: boolean; terms?: string[] } }).pdf;
    const spec = JobSpecSchema.parse(versionRow.spec);
    const buffer = await renderQuotePdf({
      slug: wsRow.slug,
      jobShortId: versionRow.job_id.slice(0, 8),
      version: versionRow.version,
      businessName: wsRow.name,
      addressLine: (wsRow.brand as { address_line?: string }).address_line ?? '',
      dateLabel: new Date().toISOString().slice(0, 10),
      clientLabel: 'Client A',
      spec,
      result: versionRow.snapshot,
      language: pdfConfig?.language ?? 'en',
      terms: pdfConfig?.terms ?? [],
      showExplanations: pdfConfig?.show_explanations ?? false,
    });
    return pdfResponse((new Uint8Array(buffer)).buffer as ArrayBuffer, versionRow.version, wsRow.slug);
  } catch (err) {
    return catchToEnvelope(err, 'GET /api/quotes/:id/pdf');
  }
}

function pdfResponse(bytes: ArrayBuffer, version: number, slug: string): Response {
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="Quote-${slug}-v${version}.pdf"`,
      'Cache-Control': 'no-store',
    },
  });
}

function jobIdToSlug(workspaceId: string): string {
  return workspaceId.slice(0, 8);
}
