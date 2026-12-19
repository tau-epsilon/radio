# Radio App

Version 0.02 — listen to live radio and your own music in the browser.

## Stack

- **MongoDB** stores station information and listening statistics.
- **Express.js** and **Node.js** provide the API.
- **React** powers the player and `/stats` page.

## Run locally

Requirements: Node.js 22.9+ and Docker with the Compose plugin, or a MongoDB instance.

```sh
npm install
docker compose up -d mongo
npm run dev
```

Open `http://localhost:5173`. The API is available through the Vite proxy at `/api`.

The backend seeds Groove Salad, Drone Zone, and DEF CON into MongoDB the first time it connects. To use another MongoDB instance, copy `.env.example` to `.env` and set `MONGODB_URI`.

## Features

- Browse and play radio stations loaded from MongoDB.
- Add custom HTTPS radio stations, saved in MongoDB and shared by users of this app.
- Queue, reorder, and remove radio stations and local songs.
- Listen to MP3, OGG, and FLAC files stored locally in the browser; browser support for FLAC varies.
- Track active listening time in the player and save listening sessions to MongoDB.
- View total listening time, station and song breakdowns, and recent activity at [`/stats`](http://localhost:5173/stats).

Local audio files are never uploaded. Radio streams require an internet connection.
