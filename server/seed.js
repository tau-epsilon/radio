import Station from "./models/Station.js";

const stations = [
  {
    name: "Groove Salad",
    slug: "groove-salad",
    provider: "SomaFM",
    genre: "Ambient and downtempo",
    description: "A nicely chilled plate of ambient beats and grooves.",
    streamUrl: "https://ice1.somafm.com/groovesalad-128-mp3",
    sortOrder: 1,
  },
  {
    name: "Drone Zone",
    slug: "drone-zone",
    provider: "SomaFM",
    genre: "Atmospheric textures",
    description: "Atmospheric textures with minimal beats.",
    streamUrl: "https://ice1.somafm.com/dronezone-128-mp3",
    sortOrder: 2,
  },
  {
    name: "DEF CON",
    slug: "def-con",
    provider: "SomaFM",
    genre: "Electronic underground",
    description: "Music for hackers, from the underground electronic scene.",
    streamUrl: "https://ice1.somafm.com/defcon-128-mp3",
    sortOrder: 3,
  },
];

export async function seedStations() {
  await Station.bulkWrite(
    stations.map((station) => ({
      updateOne: {
        filter: { slug: station.slug },
        update: { $setOnInsert: station, $set: { shared: true } },
        upsert: true,
      },
    })),
  );
}
