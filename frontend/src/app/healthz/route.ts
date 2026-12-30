export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(
    { ok: true, revision: process.env.WORKSPACE_WEB_REVISION || 'local' },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
