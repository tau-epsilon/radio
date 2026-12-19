import assert from "node:assert/strict";
import test from "node:test";
import { activeLyricsIndex, lyricsText, parseSyncedLyrics } from "../src/lyrics.js";

test("parses and sorts LRC timestamps, including multiple times for one line", () => {
  const lyrics = parseSyncedLyrics(
    "[00:05.25]Later line\n[00:02.00][00:03.50]Repeated line\n[ar:Artist]\n[01:10]Final line",
  );

  assert.deepEqual(lyrics, [
    { time: 2, text: "Repeated line" },
    { time: 3.5, text: "Repeated line" },
    { time: 5.25, text: "Later line" },
    { time: 70, text: "Final line" },
  ]);
});

test("selects the line active at playback time", () => {
  const lyrics = parseSyncedLyrics("[00:02.00]First\n[00:05.00]Second");

  assert.equal(activeLyricsIndex(lyrics, 1.99), -1);
  assert.equal(activeLyricsIndex(lyrics, 2), 0);
  assert.equal(activeLyricsIndex(lyrics, 4.99), 0);
  assert.equal(activeLyricsIndex(lyrics, 5), 1);
  assert.equal(activeLyricsIndex(lyrics, 20), 1);
});

test("prefers timed lyrics and falls back to plain lyrics", () => {
  assert.equal(lyricsText({
    syncedLyrics: "[00:01.00]Timed line",
    plainLyrics: "Plain line",
  }), "Timed line");
  assert.equal(lyricsText({ plainLyrics: "Plain line", syncedLyrics: null }), "Plain line");
});
