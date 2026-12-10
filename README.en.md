# Forest Watch · Лісова варта

[Українською](README.md)

Forest Watch helps people plan preventive inspections in Ukraine before periods of extreme heat and wildfire danger. It brings the weather forecast, satellite thermal observations, mapped water sources and a field inspection journal together.

## Run the current source

Install Node.js 24.15 or later. In a terminal, run:

```sh
git clone https://github.com/horiskok-dot/lisova-varta.git
cd lisova-varta
npm ci
npm start
```

Open [the app at localhost](http://localhost:4173/#/map). The interface is in Ukrainian. The local app requires no account or API key. Online maps, fresh source data and new road routes require internet access.

## Try the demonstration

1. On the map, search for **Дніпро** (Dnipro).
2. Open **Перед виїздом** (Before the trip) and choose **Оновити умови** (Update conditions). See the forecast for the selected area and any thermal observations in the loaded extent.
3. Zoom in and select a water outline. Choose an inspection point on the shore and record details about water and access in the journal.
4. Open **Маршрут** (Route), choose a start, time budget and travel mode, and build a return trip along mapped roads or paths. Export the route as GPX if needed.

## How it works

The JavaScript interface uses Leaflet. Node.js serves the app locally and runs the test suite. OpenStreetMap provides mapped water features and the road network, with road routes calculated by OSRM. Open-Meteo provides model forecasts and NASA FIRMS provides VIIRS NOAA-20 thermal observations. The planner ranks eligible journal records and allows time for each stop and the return trip. Satellite observations remain in the journal and are excluded from automatic inspection routes.

The journal stays on the device and can be exported as JSON. Weather data are model estimates. Satellite detections require confirmation, and mapped water or access needs field verification. The project is a prototype for preparedness. Fire conditions, road closures and the safety of a route require independent verification.

AI tools assisted coding, debugging and testing during development. Forecasts, observations and routing come from the sources above.

```sh
npm test
npm run build
```

See [data sources and limitations](LIVE-DATA.md), [app packaging](APPS.md) and the [QA record](QA.md).
