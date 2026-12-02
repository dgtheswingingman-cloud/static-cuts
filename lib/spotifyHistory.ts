// Reads a Spotify data download (the .zip Spotify emails you, or the .json
// files inside it) in the browser: nothing is uploaded. Used by Your Year for
// people without Last.fm (owner, 2 Dec). Works with both kinds of download:
//   "Extended streaming history": Streaming_History_Audio_*.json, with
//     spotify_track_uri. Spotify doesn't log local-file plays on its servers,
//     so they're normally missing here (2 Dec research); any that do show up
//     with a "spotify:local:" uri are marked as local.
//   "Account data": StreamingHistory_music_*.json (the last year, no uris).

export type HistoryPlay = { artist: string; title: string; ms: number; at: string; local: boolean };
export type HistorySong = { artist: string; title: string; plays: number; local: boolean };

const HISTORY_FILE = /(Streaming_History_Audio[^/]*|StreamingHistory_music[^/]*|StreamingHistory\d*)\.json$/i;

// A small zip reader using the browser's own decompression (zips from Spotify
// are plain "deflate" or "stored" entries).
async function zipEntries(buf: ArrayBuffer): Promise<{ name: string; text: () => Promise<string> }[]> {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("That doesn't look like a zip file.");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: { name: string; text: () => Promise<string> }[] = [];
  for (let k = 0; k < count; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const lNameLen = v.getUint16(local + 26, true), lExtraLen = v.getUint16(local + 28, true);
    const start = local + 30 + lNameLen + lExtraLen;
    out.push({
      name,
      text: async () => {
        const data = new Uint8Array(buf, start, size);
        if (method === 0) return dec.decode(data);
        if (method !== 8) throw new Error(`Can't open ${name} (unusual zip).`);
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return await new Response(stream).text();
      },
    });
  }
  return out;
}

function rowsToPlays(rows: unknown[]): HistoryPlay[] {
  const out: HistoryPlay[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    // Extended streaming history.
    if ("ms_played" in r) {
      const title = String(r.master_metadata_track_name ?? "");
      const artist = String(r.master_metadata_album_artist_name ?? "");
      const uri = String(r.spotify_track_uri ?? "");
      if (!title || !artist) continue;
      out.push({ title, artist, ms: Number(r.ms_played) || 0, at: String(r.ts ?? ""), local: uri.startsWith("spotify:local:") });
    } else if ("msPlayed" in r) {
      // Account data (no uris, so local files can't be told apart here).
      const title = String(r.trackName ?? ""), artist = String(r.artistName ?? "");
      if (!title || !artist || artist === "Unknown Artist") continue;
      out.push({ title, artist, ms: Number(r.msPlayed) || 0, at: String(r.endTime ?? ""), local: false });
    }
  }
  return out;
}

// Every play in the files given (a zip, or json files).
export async function readSpotifyHistory(files: File[]): Promise<HistoryPlay[]> {
  const plays: HistoryPlay[] = [];
  let found = 0;
  for (const f of files) {
    const texts: string[] = [];
    if (/\.zip$/i.test(f.name) || f.type.includes("zip")) {
      for (const e of await zipEntries(await f.arrayBuffer())) {
        if (HISTORY_FILE.test(e.name)) texts.push(await e.text());
      }
    } else if (/\.json$/i.test(f.name)) {
      texts.push(await f.text());
    }
    for (const t of texts) {
      try {
        const rows = JSON.parse(t);
        if (Array.isArray(rows)) { plays.push(...rowsToPlays(rows)); found++; }
      } catch { /* not a history file */ }
    }
  }
  if (!found) throw new Error("No listening history found. Pick the zip Spotify emailed you (or the Streaming_History files inside it).");
  return plays;
}

// Songs by plays in one year (a play counts at 30 seconds, like Spotify).
export function topSongs(plays: HistoryPlay[], year: number, limit = 1000): { songs: HistorySong[]; years: number[] } {
  const years = [...new Set(plays.map((p) => Number(p.at.slice(0, 4))).filter(Boolean))].sort();
  const m = new Map<string, HistorySong>();
  for (const p of plays) {
    if (p.ms < 30000 || !p.at.startsWith(String(year))) continue;
    const k = `${p.artist.toLowerCase()}\u0000${p.title.toLowerCase()}`;
    const s = m.get(k) ?? { artist: p.artist, title: p.title, plays: 0, local: false };
    s.plays++;
    s.local = s.local || p.local;
    m.set(k, s);
  }
  return { songs: [...m.values()].sort((a, b) => b.plays - a.plays).slice(0, limit), years };
}
