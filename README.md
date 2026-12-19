# Radio App

Version 0.02 — listen to live radio and your own music in the browser.

## Stack

- **MongoDB** stores station information and listening statistics.
- **Express.js** and **Node.js** provide the API.
- **React** powers the player and `/stats` page.

## Run locally

Requirements: Node.js 22.9+ and Docker or Podman with Compose, or a MongoDB instance.

```sh
npm install
podman compose up -d mongo
npm run dev
```

Open `http://localhost:5173`. The API is available through the Vite proxy at `/api`.

The backend seeds Groove Salad, Drone Zone, and DEF CON into MongoDB the first time it connects. To use another MongoDB instance, copy `.env.example` to `.env` and set `MONGODB_URI`.

## Accounts

Accounts are created through the app and require administrator approval before sign-in. Passwords are stored as unique salted scrypt hashes; sessions use an HttpOnly cookie. Custom stations and listening history are private to the signed-in account, while the built-in stations remain shared. Existing custom stations without an owner are hidden, and existing listening records without an owner are not included in anyone’s private statistics.

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` before first startup to create the initial administrator. Use a valid email address and a password of 12–128 characters. The administrator can review and approve registration requests in the account panel. The bootstrap settings only create the administrator if that email is not already registered; they do not reset an existing password.

If `ADMIN_EMAIL` is set without `ADMIN_PASSWORD`, the server starts but logs a warning and does not create an administrator; registrations cannot be approved until both settings are configured.

For the Compose deployment, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the environment (or Compose `.env` file) before starting the app.

## Run the whole app with Podman

Pull the production image and start the app and MongoDB:

```sh
podman compose pull
podman compose up -d
```

Open `http://localhost:3001`. MongoDB data is stored in the `radio-mongodb-data` volume. Stop the services with `podman compose down`.

The image is published to `ghcr.io/tau-epsilon/radio` when changes are pushed to `main` or a `v*` version tag is created. If the package is private, authenticate first with `podman login ghcr.io`.

## Features

- Browse and play radio stations loaded from MongoDB.
- Add custom HTTPS radio stations, saved privately to your account.
- Queue, reorder, and remove radio stations and local songs.
- Listen to MP3, OGG, and FLAC files stored locally in the browser; browser support for FLAC varies.
- Search added song titles with Apple’s iTunes Search API and show matching cover art in the player.
- Look up LRCLIB lyrics for local songs, synchronizing timed lines to playback and falling back to plain text when needed; includes a public-domain “Auld Lang Syne” sample.
- Track active listening time in the player and save per-account listening sessions to MongoDB.
- View total listening time, station and song breakdowns, and recent activity at [`/stats`](http://localhost:5173/stats).

## Screenshots

### Home

![Radio app home page](screenshots/first.png)

### Browse radio stations

![Available radio stations](screenshots/second.png)

### Add a custom station

![Custom station form](screenshots/third.png)

### Music library and playback queue

![Local music library, queue, and player](screenshots/fourth.png)

### Synchronized lyrics

![Song playback with synchronized lyrics](screenshots/fifth.png)

### Listening statistics

![Listening statistics dashboard](screenshots/stats.png)

## Problems Faced During Creation

- **v0.01 stream prototype:** The initial Nightride stream URL returned 404 when tested with a GET request. It was replaced with the SomaFM DEF CON stream and verified before release.
- **MERN database setup:** MongoDB was not installed in the development environment and no connection URI was configured. A Docker Compose MongoDB service was added, bound to localhost, and the backend seeds the starter stations after connecting.
- **Dependency security:** The first dependency audit reported critical MongoDB driver advisories through Mongoose. Mongoose was upgraded, and the full `npm audit` then reported no vulnerabilities.
- **React runtime:** The production bundle built, but the development page rendered blank because Vite's JSX transform expected a `React` import in the component module. Adding the import fixed rendering on both the player and `/stats` pages.
- **Custom station input:** User-entered stream URLs and names needed validation before saving. The API now requires HTTPS, validates field lengths, and rejects duplicate station names.
- **Audio format support:** FLAC playback depends on the browser and operating system, so the interface notes this limitation while still allowing MP3, OGG, and FLAC files to be selected.

Audio files are never uploaded. Song metadata is sent to Apple’s iTunes Search API for cover-art lookup and to LRCLIB for lyrics; radio streams also require an internet connection.
