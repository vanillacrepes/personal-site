import { MusicError, getStreamUrl } from "@/lib/server/music";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const FORWARD = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "last-modified",
  "etag",
];

/** GET /api/music/audio?id=<youtube video id>
 *  Proxies the audio bytes so the browser can stream and seek with Range. */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) {
    return new Response("bad video id", { status: 400 });
  }

  // googlevideo only answers ranged requests, and the URL is tied to this
  // server's IP, so the browser always goes through here.
  const range = req.headers.get("range") ?? "bytes=0-";

  for (let attempt = 0; attempt < 2; attempt++) {
    let upstream: Response;
    try {
      const url = await getStreamUrl(id, attempt > 0);
      upstream = await fetch(url, {
        headers: { range, "user-agent": UA },
        cache: "no-store",
      });
    } catch (err) {
      const message =
        err instanceof MusicError ? err.message : "could not fetch audio.";
      return new Response(message, { status: 502 });
    }

    if (upstream.ok && upstream.body) {
      const headers = new Headers();
      for (const name of FORWARD) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      headers.set("cache-control", "no-store");
      return new Response(upstream.body, { status: upstream.status, headers });
    }

    // an expired signed URL: refresh it once
    if (upstream.status !== 403 && upstream.status !== 410) break;
  }

  return new Response("audio unavailable", { status: 502 });
}
