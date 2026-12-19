export type MusicProvider = "youtube" | "spotify";
export type LinkKind = "video" | "playlist" | "track" | "album";

/** A link the player understands, already parsed into provider + id. */
export type ParsedLink = {
  provider: MusicProvider;
  kind: LinkKind;
  id: string;
};

/** One entry in the play queue. `videoId` is null for Spotify tracks whose
 *  YouTube match is looked up lazily the first time they're played. */
export type Track = {
  key: string;
  videoId: string | null;
  title: string;
  artist: string;
  duration: number; // seconds, 0 when unknown
};

/** A playlist or single track loaded into the player. */
export type Queue = {
  source: ParsedLink & { url: string };
  title: string;
  tracks: Track[];
};

/** What /api/music/search returns for a YouTube lookup. */
export type SearchHit = {
  videoId: string;
  title: string;
  artist: string;
  duration: number;
};
