/**
 * The playlist the music tab falls back to when nothing has been queued yet.
 * Swap this for your own Spotify playlist link. Tracks are matched to
 * YouTube audio on demand, so it needs no credentials.
 */
export const DEFAULT_PLAYLIST_URL =
  "https://open.spotify.com/playlist/5gwWSmBG4CPtoSWxHkwbXU?si=f8663a902a6847a6"; // Today's Top Hits

/** Upper bound on tracks pulled from one playlist/album link. */
export const TRACK_LIMIT = 50;
