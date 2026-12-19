import { searchTrack } from "@/lib/server/music";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/music/search?q=<artist title> -> SearchHit */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  const hit = await searchTrack(q);
  if (!hit) {
    return Response.json({ error: "no match found on youtube." }, { status: 404 });
  }
  return Response.json(hit);
}
