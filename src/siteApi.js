// HTTP client for the STS site API. The bot only ever talks to the site's
// endpoints - it never needs server membership or user tokens. Personal
// build lookups (getMyBuilds) authenticate with the shared STS_BOT_API_KEY.
export const SITE_URL = (process.env.STS_BOT_SITE_URL || 'https://sts.deepa.cat').replace(/\/+$/, '');

async function get(path, headers = {}) {
    let res;
    try {
        res = await fetch(SITE_URL + path, { headers: { Accept: 'application/json', ...headers } });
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

// /api/v1/items/search?q=...&limit=... -> { count, results }. An empty q
// returns the first `limit` items (initial autocomplete list).
export function searchItems(query, limit) {
    const qs = new URLSearchParams();
    if (query) qs.set('q', query);
    if (limit) qs.set('limit', String(limit));
    return get('/api/v1/items/search?' + qs.toString());
}

// /api/v1/items/texture?name=... -> { buffer, contentType } or null. The bot
// fetches this itself and attaches it to the reply - Discord re-hosts
// attachments on its CDN, so the texture renders for everyone even when the
// site isn't publicly reachable (e.g. localhost during development).
export async function fetchTexture(name) {
    let res;
    try {
        res = await fetch(SITE_URL + '/api/v1/items/texture?name=' + encodeURIComponent(name), {
            signal: AbortSignal.timeout(10000),
        });
    } catch (err) {
        return null;
    }
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    return { buffer, contentType: res.headers.get('content-type') || 'image/png' };
}

// /api/v1/items?name=...&masterwork=... -> { item }. Without masterwork the
// site returns the item's highest masterwork variant (max by default).
export function getItem(name, masterwork) {
    const qs = masterwork != null ? '&masterwork=' + encodeURIComponent(String(masterwork)) : '';
    return get('/api/v1/items?name=' + encodeURIComponent(name) + qs);
}

// /api/v1/builds/<id>/card -> public build card (404 for private builds).
// Passing the caller's own user_id (with the shared key) also serves the
// caller's PRIVATE builds - /builds send relies on this.
export function getBuildCard(id, userId) {
    const qs = userId ? '?user_id=' + encodeURIComponent(userId) : '';
    const headers = userId ? { Authorization: 'Bearer ' + apiKey() } : {};
    return get('/api/v1/builds/' + encodeURIComponent(id) + '/card' + qs, headers);
}

// /api/v1/builds/public?q=&page=&limit=&sort= -> { builds, hasMore }
export function searchBuilds(params = {}) {
    const qs = new URLSearchParams({ page: '1', limit: '10', sort: 'top', ...params });
    return get('/api/v1/builds/public?' + qs);
}

// /api/v1/builds/by-user?discord_id=... -> { builds } (the user's own builds,
// public and private). Authenticated with the shared bot API key.
export function getMyBuilds(discordId) {
    return get('/api/v1/builds/by-user?discord_id=' + encodeURIComponent(discordId), {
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
