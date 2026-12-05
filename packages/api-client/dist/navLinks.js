"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchNavLinks = fetchNavLinks;
const client_1 = require("./client");
async function fetchNavLinks() {
    // requires-feature: customNavLinks
    const response = await client_1.api.get('/nav-links');
    return response.data.links;
}
