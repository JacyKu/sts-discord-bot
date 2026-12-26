// Runestone card helpers shared by the Runestone Discord commands.

export const DECK_MAX = 45;
export const MANA_COLORS = ['A', 'D', 'E', 'F', 'L', 'W'];
export const MANA_INFO = {
    A: { key: 'air', name: 'Air' },
    D: { key: 'dark', name: 'Dark' },
    E: { key: 'earth', name: 'Earth' },
    F: { key: 'fire', name: 'Fire' },
    L: { key: 'light', name: 'Light' },
    W: { key: 'water', name: 'Water' },
};

export function parseImportString(value) {
    const text = String(value || '').trim();
    if (!text) return { ok: false, error: 'Enter a `/runestonebag import [...]` string.' };
    let content = text;
    const commandMatch = text.match(/^\/?runestonebag\s+import\s*\[([\s\S]*)\]$/i);
    if (commandMatch) {
        content = commandMatch[1];
    } else if (/^\[[\s\S]*\]$/.test(text)) {
        content = text.slice(1, -1);
    }
    const tokens = content
        .split(/[,\s]+/)
        .map((token) => token.trim())
        .filter(Boolean);
    if (tokens.length === 0) {
        return { ok: false, error: 'That import string does not contain any card IDs.' };
    }
    if (tokens.some((token) => !/^\d+$/.test(token) || Number(token) <= 0)) {
        return { ok: false, error: 'Import strings must contain only positive numeric card IDs.' };
    }
    return { ok: true, ids: tokens.map(Number) };
}

export function groupImportIds(ids) {
    const counts = {};
    for (const id of ids) counts[id] = (counts[id] || 0) + 1;
    return counts;
}

export function copyLimit(card) {
    if (!card) return 0;
    if (card.tier === 'Token') return 0;
    if (card.tier === 'Boss' || card.tier === 'Elite') return 1;
    return 3;
}

export function parseCost(cost) {
    const result = { nihilo: 0, A: 0, D: 0, E: 0, F: 0, L: 0, W: 0, total: 0 };
    const text = String(cost || '');
    const numbers = text.match(/\d+/g);
    if (numbers) {
        result.nihilo = numbers.reduce((sum, value) => sum + Number(value), 0);
    }
    for (const char of text.replace(/\d+/g, '')) {
        if (MANA_INFO[char]) result[char] += 1;
    }
    result.total = result.nihilo + MANA_COLORS.reduce((sum, color) => sum + result[color], 0);
    return result;
}

export function formatCost(cost) {
    const parsed = parseCost(cost);
    const parts = [];
    if (parsed.nihilo) parts.push(`${parsed.nihilo} Nihilo`);
    for (const color of MANA_COLORS) {
        if (parsed[color]) parts.push(`${parsed[color]} ${MANA_INFO[color].name}`);
    }
    if (parts.length === 0) return '0 mana';
    return `${parts.join(' + ')} (${parsed.total} total)`;
}

export function formatDescription(text) {
    return String(text || '').replace(/\{([^}]+)\}/g, (_, token) => {
        if (/^\d+$/.test(token)) return `${token} Nihilo`;
        if (MANA_INFO[token]) return MANA_INFO[token].name;
        return token;
    });
}

export function indexCards(cards) {
    return new Map((cards || []).map((card) => [Number(card.id), card]));
}

export function entriesFromCounts(counts, cardMap) {
    const entries = [];
    for (const [id, rawCopies] of Object.entries(counts || {})) {
        const card = cardMap.get(Number(id));
        const copies = Math.floor(Number(rawCopies) || 0);
        if (card && copies > 0) entries.push({ card, copies });
    }
    return entries;
}

export function formatDeckImport(entries) {
    const sorted = [...entries].sort((a, b) => {
        if (a.card.tier === 'Boss' && b.card.tier !== 'Boss') return -1;
        if (b.card.tier === 'Boss' && a.card.tier !== 'Boss') return 1;
        return a.card.name.localeCompare(b.card.name);
    });
    const ids = [];
    for (const { card, copies } of sorted) {
        // In-game commands only understand base numeric card IDs, never
        // site-only alternative art IDs.
        const id = Number(card.id);
        if (!Number.isInteger(id) || id <= 0) continue;
        for (let i = 0; i < copies; i += 1) ids.push(id);
    }
    return `/runestonebag import [${ids.join(',')}]`;
}

export function analyzeDeck(ids, cards, bossInput) {
    const cardMap = indexCards(cards);
    const unknown = [...new Set(ids.filter((id) => !cardMap.has(Number(id))))];
    if (unknown.length > 0) {
        return { ok: false, error: `Unknown card ID${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}` };
    }
    const counts = groupImportIds(ids);
    const entries = entriesFromCounts(counts, cardMap);
    const total = ids.length;
    if (total <= 0) return { ok: false, error: 'That deck is empty.' };
    if (total > DECK_MAX) {
        return { ok: false, error: `Deck has ${total} cards; the maximum is ${DECK_MAX}.` };
    }
    for (const { card, copies } of entries) {
        if (card.tier === 'Token') {
            return { ok: false, error: `Token cards cannot be included in a deck (${card.name} #${card.id}).` };
        }
        const limit = copyLimit(card);
        if (copies > limit) {
            return {
                ok: false,
                error: `Too many copies of ${card.name} (#${card.id}): ${copies} (max ${limit}).`,
            };
        }
    }

    const bossQuery = String(bossInput || '').trim().toLowerCase();
    const deckBosses = entries.filter(({ card }) => card.tier === 'Boss');
    if (deckBosses.length === 0) {
        return { ok: false, error: 'Deck has no Boss card. A deck must contain exactly one Boss card.' };
    }
    let boss = null;
    if (bossQuery) {
        const bossCards = cards.filter((card) => card.tier === 'Boss');
        if (/^\d+$/.test(bossQuery)) {
            boss = cardMap.get(Number(bossQuery)) || null;
        } else {
            boss =
                bossCards.find((card) => card.name.toLowerCase() === bossQuery) ||
                bossCards.find((card) => card.name.toLowerCase().startsWith(bossQuery)) ||
                bossCards.find((card) => card.name.toLowerCase().includes(bossQuery)) ||
                null;
        }
        if (!boss) return { ok: false, error: `No Boss card found matching "${bossInput}".` };
        if (boss.tier !== 'Boss') return { ok: false, error: `${boss.name} (#${boss.id}) is not a Boss card.` };
        if (!counts[boss.id]) {
            return { ok: false, error: `The Boss card ${boss.name} (#${boss.id}) is not in this deck.` };
        }
    } else {
        boss = deckBosses[0].card;
    }
    const bossCopies = counts[boss.id] || 0;
    if (deckBosses.length !== 1 || bossCopies !== 1) {
        return {
            ok: false,
            error: 'Deck must contain exactly one Boss card (and exactly one copy of it).',
        };
    }

    const cardsMap = {};
    for (const [id, copies] of Object.entries(counts)) cardsMap[id] = copies;
    return {
        ok: true,
        entries,
        boss,
        total,
        cards: cardsMap,
        importString: formatDeckImport(entries),
    };
}

export function manaCurve(entries) {
    const buckets = new Map();
    let totalCost = 0;
    let totalCards = 0;
    for (const { card, copies } of entries) {
        const cost = parseCost(card.cost).total;
        totalCost += cost * copies;
        totalCards += copies;
        buckets.set(cost, (buckets.get(cost) || 0) + copies);
    }
    return {
        counts: [...buckets.entries()].sort((a, b) => a[0] - b[0]),
        average: totalCards ? totalCost / totalCards : 0,
        totalCards,
    };
}

export function formatManaCurve(entries) {
    const curve = manaCurve(entries);
    if (curve.counts.length === 0) return { text: 'No cards', average: 0 };
    const max = Math.max(...curve.counts.map(([, count]) => count), 1);
    const lines = curve.counts.map(([cost, count]) => {
        const bar = '█'.repeat(Math.max(1, Math.round((count / max) * 10)));
        return `${String(cost).padStart(2, ' ')} | ${bar} ${count}`;
    });
    lines.push(`Average mana value: ${curve.average.toFixed(1)}`);
    return { text: lines.join('\n'), average: curve.average };
}

export function formatDeckEntries(entries) {
    const sorted = [...entries].sort((a, b) => {
        if (a.card.tier === 'Boss' && b.card.tier !== 'Boss') return -1;
        if (b.card.tier === 'Boss' && a.card.tier !== 'Boss') return 1;
        return a.card.name.localeCompare(b.card.name);
    });
    return sorted.map(
        ({ card, copies }) => `${copies}x ${card.name} (#${card.id}) · ${parseCost(card.cost).total} mana`
    );
}

export function chunkLines(lines, maxLength = 950) {
    const chunks = [];
    let current = '';
    for (const line of lines) {
        const next = current ? `${current}\n${line}` : line;
        if (next.length > maxLength && current) {
            chunks.push(current);
            current = line.slice(0, maxLength);
        } else {
            current = next;
        }
    }
    if (current) chunks.push(current);
    return chunks;
}

export function findRunestoneCard(cards, query) {
    const q = String(query || '').trim();
    if (!q) return { match: null, matches: [] };
    if (/^\d+$/.test(q)) {
        const found = cards.filter((card) => Number(card.id) === Number(q));
        return { match: found[0] || null, matches: found };
    }
    const lower = q.toLowerCase();
    const exact = cards.filter((card) => card.name.toLowerCase() === lower);
    if (exact.length > 0) return { match: exact[0], matches: exact };
    const starts = cards.filter((card) => card.name.toLowerCase().startsWith(lower));
    if (starts.length > 0) return { match: starts[0], matches: starts };
    const contains = cards.filter((card) => card.name.toLowerCase().includes(lower));
    return { match: contains[0] || null, matches: contains };
}
