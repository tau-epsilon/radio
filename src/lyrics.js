export function lyricsText(lyrics) {
  if (typeof lyrics?.syncedLyrics === "string" && lyrics.syncedLyrics.trim()) {
    return lyrics.syncedLyrics
      .split(/\r?\n/)
      .map((line) => line.replace(/^(?:\s*\[\d{1,3}:\d{2}(?:\.\d{1,3})?\])+\s*/, ""))
      .filter(Boolean)
      .join("\n");
  }
  if (typeof lyrics?.plainLyrics === "string" && lyrics.plainLyrics.trim()) {
    return lyrics.plainLyrics;
  }
  return "";
}

export function parseSyncedLyrics(syncedLyrics) {
  if (typeof syncedLyrics !== "string") return [];
  const timestampPattern = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  return syncedLyrics
    .split(/\r?\n/)
    .flatMap((line) => {
      const timestamps = [...line.matchAll(timestampPattern)];
      const text = line.replace(timestampPattern, "").trim();
      if (!text || timestamps.length === 0) return [];
      return timestamps.map((match) => ({
        time: Number(match[1]) * 60 + Number(match[2]) + (match[3] ? Number(`0.${match[3]}`) : 0),
        text,
      }));
    })
    .sort((left, right) => left.time - right.time);
}

export function activeLyricsIndex(lines, playbackTime) {
  let low = 0;
  let high = lines.length - 1;
  let activeIndex = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].time <= playbackTime) {
      activeIndex = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return activeIndex;
}
