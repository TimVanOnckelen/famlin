"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_MAP_CONFIG = void 0;
exports.fetchMapConfig = fetchMapConfig;
exports.openStreetMapLink = openStreetMapLink;
const client_1 = require("./client");
// What a server without `mapSettings` does: OpenStreetMap, as before.
exports.DEFAULT_MAP_CONFIG = {
    provider: 'openstreetmap',
    tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    geocodingUrl: 'https://nominatim.openstreetmap.org',
};
async function fetchMapConfig() {
    // requires-feature: mapSettings
    const response = await client_1.api.get('/maps/config');
    return response.data;
}
// A link to the place on openstreetmap.org, only when the server uses
// OpenStreetMap: with a custom server or maps off, opening it would send the
// location to a service the admin chose not to use.
function openStreetMapLink(config, latitude, longitude) {
    if (config.provider !== 'openstreetmap')
        return null;
    return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`;
}
