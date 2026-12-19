# Radio App

Version 0.02 — listen to live radio and your own audio files in the browser.

## Features

- Stream SomaFM Groove Salad, Drone Zone, and DEF CON.
- Build a mixed queue of radio stations and local songs; play, reorder, and remove items.
- Automatically continue to the next queued song when a local track ends. Live stations continue until you choose another item.
- Track listening time while audio is playing. The clock pauses during pauses and buffering and is kept for the current browser session.
- Add MP3, OGG, and FLAC files. Files are stored in this browser using IndexedDB and are not uploaded. Browser support for FLAC varies.

## Run locally

Open `index.html` in a browser, or start a local server:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

The app has no build step or package dependencies. An internet connection is needed for the live radio streams.

## Planned stack

The current app is a browser-only prototype. The planned MERN architecture is MongoDB for station and queue data, Express.js and Node.js for the API, and React.js for the frontend.
