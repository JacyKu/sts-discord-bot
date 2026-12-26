// HTTP client for the STS site API. The bot only ever talks to the site's
// endpoints - it never needs server membership or user tokens. Personal
// build lookups (getMyBuilds) authenticate with the shared STS_BOT_API_KEY.
export const SITE_URL = (process.env.STS_BOT_SITE_URL || 'https://sts.deepa.cat').replace(/\/+$/, '');

async function request(path, { method = 'GET', headers = {}, body } = {}) {
    let res;
    try {
        res = await fetch(SITE_URL + path, {
            method,
            headers: { Accept: 'application/json', ...headers },
            body: body != null ? JSON.stringify(body) : undefined,
        });
    } catch (err) {
        throw new Error(`Cannot reach ${SITE_URL}: ${err.cause?.code || err.message}`);
    }
    if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
            const body = await res.json();
            if (body && body.error) detail = body.error;
        } catch (err) {
            // non-JSON error body; keep the status code
        }
        throw new Error(detail);
    }
    return res.json();
}

async function get(path, headers = {}) {
    return request(path, { headers });
}

// /api/v2/items/search?q=...&limit=... -> { count, results }. An empty q
// returns the first `limit` items (initial autocomplete list).
export function searchItems(query, limit) {
    const qs = new URLSearchParams();
    if (query) qs.set('q', query);
    if (limit) qs.set('limit', String(limit));
    return get('/api/v2/items/search?' + qs.toString());
}

// /api/v2/items/texture?name=... -> { buffer, contentType } or null. The bot
// fetches this itself and attaches it to the reply - Discord re-hosts
// attachments on its CDN, so the texture renders for everyone even when the
// site isn't publicly reachable (e.g. localhost during development).
export async function fetchTexture(name) {
    let res;
    try {
        res = await fetch(SITE_URL + '/api/v2/items/texture?name=' + encodeURIComponent(name), {
            signal: AbortSignal.timeout(10000),
        });
    } catch (err) {
        return null;
    }
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    return { buffer, contentType: res.headers.get('content-type') || 'image/png' };
}

// /api/v2/items?name=...&masterwork=... -> { item }. Without masterwork the
// site returns the item's highest masterwork variant (max by default).
export function getItem(name, masterwork) {
    const qs = masterwork != null ? '&masterwork=' + encodeURIComponent(String(masterwork)) : '';
    return get('/api/v2/items?name=' + encodeURIComponent(name) + qs);
}

// /api/v2/builds/<id>/card -> public build card (404 for private builds).
// Passing the caller's own user_id (with the shared key) also serves the
// caller's PRIVATE builds - /builds send relies on this.
export function getBuildCard(id, userId) {
    const qs = userId ? '?user_id=' + encodeURIComponent(userId) : '';
    const headers = userId ? { Authorization: 'Bearer ' + apiKey() } : {};
    return get('/api/v2/builds/' + encodeURIComponent(id) + '/card' + qs, headers);
}

// /api/v2/builds/public?q=&page=&limit=&sort= -> { builds, hasMore }
export function searchBuilds(params = {}) {
    const qs = new URLSearchParams({ page: '1', limit: '10', sort: 'top', ...params });
    return get('/api/v2/builds/public?' + qs);
}

// /api/v2/builds/by-user?discord_id=... -> { builds } (the user's own builds,
// public and private). Authenticated with the shared bot API key.
export function getMyBuilds(discordId) {
    return get('/api/v2/builds/by-user?discord_id=' + encodeURIComponent(discordId), {
        Authorization: 'Bearer ' + apiKey(),
    });
}

function apiKey() {
    const key = process.env.STS_BOT_API_KEY;
    if (!key) {
        throw new Error('The bot is not configured (STS_BOT_API_KEY missing).');
    }
    return key;
}

// GET /api/v2/builds/convert?link=... -> { token, url }. The site converts an
// old build link (any format the builder's import bar accepts) into a current
// /builder/<token> link, using the same decoder/encoder as the builder page.
export function convertBuild(link) {
    return get('/api/v2/builds/convert?link=' + encodeURIComponent(link));
}

// POST /api/v2/builds -> { id, url, ... } - saves a token as an unowned link
// snapshot and returns its short /b/<id> link. The bot key (when configured)
// marks the request as the bot's, so its conversions do not consume the
// anonymous per-IP daily quota.
export function saveBuild(token) {
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.STS_BOT_API_KEY) headers.Authorization = 'Bearer ' + process.env.STS_BOT_API_KEY;
    return request('/api/v2/builds', { method: 'POST', headers, body: { token } });
}

// POST /api/v2/builds/convert with bot auth -> creates a converted build owned
// by the invoking Discord user (even before they have a site account).
export function convertOwnedBuild(link, discordId) {
    return request('/api/v2/builds/convert', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + apiKey(),
        },
        body: { link, discord_id: discordId },
    });
}

// GET /api/v2/notifications -> { notifications } (public, newest first).
export function getNotifications() {
    return get('/api/v2/notifications');
}

// POST /api/v2/notifications -> { notification } - owner-only /notify; shows
// a banner on the site (type: info | warning | error). Deleting goes through
// DELETE below.
export function postNotification(message, author, type) {
    return request('/api/v2/notifications', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey() },
        body: { message, author, type },
    });
}

// DELETE /api/v2/notifications/<id> -> { ok }
export function deleteNotification(id) {
    return request('/api/v2/notifications/' + encodeURIComponent(id), {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ' + apiKey() },
    });
}

// Runestone card catalogue.

export function fetchRunestoneCards() {
    return get('/api/v2/runestones/cards');
}

// GET /api/v2/runestones/cards/<id>/image?art=<altId> -> PNG bytes rendered
// by the site to match the Runestone cards page.
export async function fetchRunestoneCardImage(cardId, altId = null, mode = null) {
    const qs = mode === 'ingame' ? '?mode=ingame' : altId ? '?art=' + encodeURIComponent(altId) : '';
    let res;
    try {
        res = await fetch(
            SITE_URL + '/api/v2/runestones/cards/' + encodeURIComponent(String(cardId)) + '/image' + qs,
            { headers: { Accept: 'image/png' }, signal: AbortSignal.timeout(20000) }
        );
    } catch (err) {
        throw new Error(`Cannot reach ${SITE_URL}: ${err.cause?.code || err.message}`);
    }
    if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
            const body = await res.json();
            if (body && body.error) detail = body.error;
        } catch (e) {
            // non-JSON error body
        }
        throw new Error(detail);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    return { buffer, contentType: res.headers.get('content-type') || 'image/png' };
}

// Live deck database (replaces the Runestone archive).

export function listPublicDecks(params = {}) {
    const qs = new URLSearchParams({ page: '1', limit: '10', sort: 'updated', ...params });
    return get('/api/v2/decks/public?' + qs);
}

// Bot-authenticated list of a Discord user's own decks (public and private).
export function getUserDecks(discordId) {
    return get('/api/v2/decks/by-user?discord_id=' + encodeURIComponent(discordId), {
        Authorization: 'Bearer ' + apiKey(),
    });
}

export function getDeck(id) {
    return get('/api/v2/decks/' + encodeURIComponent(id));
}

// POST /api/v2/decks with bot auth + Discord user id: creates a private live
// deck owned by that Discord user.
export function saveOwnedDeck(payload) {
    return request('/api/v2/decks', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + apiKey(),
        },
        body: payload,
    });
}
