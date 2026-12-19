export type MusicProvider = "youtube" | "spotify";
export type LinkKind = "video" | "playlist" | "track" | "album";

/** A link the player understands, already parsed into provider + id. */
export type ParsedLink = {
  provider: MusicProvider;
  kind: LinkKind;
  id: string;
};

/** One entry in the play queue. `videoId` is null for Spotify tracks whose
 *  YouTube match is looked up lazily the first time they're played.
 *  `src` is set for tracks from the pre-downloaded local playlist. */
export type Track = {
  key: string;
  videoId: string | null;
  src?: string;
  title: string;
  artist: string;
  duration: number; // seconds, 0 when unknown
};

/** Where a queue came from. "local" means the bundled default playlist. */
export type QueueSource = {
  provider: MusicProvider | "local";
  kind: LinkKind | "local";
  id: string;
  url: string;
};

/** A playlist or single track loaded into the player. */
export type Queue = {
  source: QueueSource;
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
