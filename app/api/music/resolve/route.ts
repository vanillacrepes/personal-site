import { MusicError, resolveLink } from "@/lib/server/music";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/music/resolve?url=<youtube or spotify link> -> Queue */
export async function GET(req: Request) {
  const url = new URL(req.url).searchParams.get("url") ?? "";
  try {
    const queue = await resolveLink(url);
    return Response.json(queue);
  } catch (err) {
    const status = err instanceof MusicError ? err.status : 502;
    const error = err instanceof MusicError ? err.message : "could not load that link.";
    return Response.json({ error }, { status });
  }
}
