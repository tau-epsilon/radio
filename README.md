# Radio App

A web app for listening to live radio streams in the browser.

## Current version: 0.01

The current prototype is a static HTML and CSS page with native browser audio controls and three SomaFM stations:

- Groove Salad
- Drone Zone
- DEF CON

Run the prototype by opening `index.html` in a browser, or serve it locally:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Planned stack: MERN

The next development phase will move the app to:

- **MongoDB** for storing station data
- **Express.js** and **Node.js** for the backend API
- **React.js** for the frontend

The app will be developed with a maintainable structure, input validation, error handling, and tests for its main workflows and API operations.
