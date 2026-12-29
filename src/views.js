// Shared interactive views for builds, decks, and Runestone cards.
// Stateful viewers keep their page/filter state in memory keyed by a short
// session id embedded in the component custom ids.
import crypto from 'node:crypto';
import {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import { escapeMarkdown } from './markdown.js';
import {
    SITE_URL,
    searchBuilds,
    getMyBuilds,
    getBuildCard,
    listPublicDecks,
    getUserDecks,
    getDeck,
    saveOwnedDeck,
    fetchRunestoneCards,
    fetchRunestoneCardImage,
} from './siteApi.js';
import {
    parseImportString,
    analyzeDeck,
    entriesFromCounts,
    indexCards,
    formatDeckEntries,
    formatManaCurve,
    formatDeckImport,
    chunkLines,
    findRunestoneCard,
} from './runestones.js';

export const ACCENT = 0x33ccff;
const PER_PAGE = 5;

const listingSessions = new Map(); // sid -> { type, userId, ... }
const decodePending = new Map(); // sid -> { importString, at, userId }

function newSid() {
    return crypto.randomBytes(6).toString('hex');
}

export function pruneViewSessions(maxAgeMs = 60 * 60 * 1000) {
    const now = Date.now();
    for (const [sid, session] of listingSessions) {
        if (now - session.at > maxAgeMs) listingSessions.delete(sid);
    }
    for (const [sid, pending] of decodePending) {
        if (now - pending.at > maxAgeMs) decodePending.delete(sid);
    }
}

export function buildLink(build) {
    const name = escapeMarkdown(
        build.name || [build.region, build.class, build.spec].filter(Boolean).join(' · ') || 'Untitled build'
    );
    return `[${name}](${SITE_URL}${build.url})`;
}

function buildMeta(build) {
    return [build.class, build.spec, build.region].filter(Boolean).join(' · ');
}

function buildExtras(build) {
    return [
        build.power ? `Power ${build.power}` : null,
        build.enhancementCount ? `${build.enhancementCount} enhance` : null,
        build.favouriteCount ? `${build.favouriteCount} fav${build.favouriteCount === 1 ? '' : 's'}` : null,
    ]
        .filter(Boolean)
        .join(' · ');
}

function buildLine(index, build, showExtras = true) {
    const meta = buildMeta(build);
    const extras = showExtras ? buildExtras(build) : '';
    const name = escapeMarkdown(build.name || meta || 'Untitled build');
    const status = build.isPublic === false ? 'private' : null;
    const tail = [meta || '-', extras, status].filter(Boolean).join(' · ');
    return `${index}. [${name}](${SITE_URL}${build.url}) - ${tail}`;
}

function sendBuildsRow(builds, source, startNumber = 0) {
    if (!builds.length) return null;
    const row = new ActionRowBuilder();
    builds.slice(0, 5).forEach((build, index) => {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId(`sts-build-send:${source}:${build.id}`)
                .setLabel(`Send #${startNumber + index + 1}`)
                .setStyle(ButtonStyle.Secondary)
        );
    });
    return row;
}

function sendDecksRow(decks, startNumber = 0) {
    if (!decks.length) return null;
    const row = new ActionRowBuilder();
    decks.slice(0, 5).forEach((deck, index) => {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId(`sts-deck-send:${deck.id}`)
                .setLabel(`Send #${startNumber + index + 1}`)
                .setStyle(ButtonStyle.Secondary)
        );
    });
    return row;
}

function pageRow(sid, page, hasMore, extraLabel = null) {
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`sts-page:${sid}:prev`)
            .setLabel('◀ Previous')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page <= 1),
        new ButtonBuilder()
            .setCustomId(`sts-page:${sid}:next`)
            .setLabel('Next ▶')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(!hasMore)
    );
    if (extraLabel) {
        row.addComponents(
            new ButtonBuilder().setLabel(extraLabel.label).setStyle(ButtonStyle.Link).setURL(extraLabel.url)
        );
    }
    return row;
}

// ---- Build search -------------------------------------------------------

function buildSearchEmbed(query, result, page) {
    const lines = result.builds.map((b, i) => buildLine((page - 1) * PER_PAGE + i + 1, b, false));
    const embed = new EmbedBuilder()
        .setTitle(query ? `Public builds matching “${escapeMarkdown(query)}”` : 'Top public builds')
        .setURL(`${SITE_URL}/database`)
        .setColor(ACCENT)
        .setDescription(lines.length > 0 ? lines.join('\n').slice(0, 4000) : 'No public builds match that search.')
        .setFooter({
            text: `Page ${page} · ${PER_PAGE} per page · sent builds post publicly in the channel`,
        });
    return embed;
}

export async function startBuildSearch(interaction, query) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const q = String(query || '').trim();
    const result = await searchBuilds({ ...(q ? { q } : {}), page: '1', limit: String(PER_PAGE) });
    if (!result.builds.length) {
        await interaction.editReply({
            content: q ? `No public builds found for “${escapeMarkdown(q)}”.` : 'No public builds found.',
        });
        return;
    }
    const sid = newSid();
    listingSessions.set(sid, {
        type: 'build-search',
        userId: interaction.user.id,
        query: q,
        page: 1,
        builds: result.builds,
        hasMore: Boolean(result.hasMore),
        at: Date.now(),
    });
    const components = [];
    const sendRow = sendBuildsRow(result.builds, 'public');
    if (sendRow) components.push(sendRow);
    components.push(pageRow(sid, 1, Boolean(result.hasMore), { label: 'Open database', url: `${SITE_URL}/database` }));
    await interaction.editReply({ embeds: [buildSearchEmbed(q, result, 1)], components });
}

// ---- Build mine ---------------------------------------------------------

function buildMineEmbed(builds, page, total) {
    const lines = builds.map((b, i) => buildLine((page - 1) * PER_PAGE + i + 1, b));
    const publicCount = builds.filter((b) => b.isPublic).length;
    const embed = new EmbedBuilder()
        .setTitle('Your builds')
        .setURL(`${SITE_URL}/my-builds`)
        .setColor(ACCENT)
        .setDescription(lines.join('\n').slice(0, 4000))
        .setFooter({
            text: `${total} build${total === 1 ? '' : 's'} · Page ${page} · ${PER_PAGE} per page`,
        });
    if (builds.length) {
        embed.addFields({
            name: 'Page summary',
            value: `${publicCount} public · ${builds.length - publicCount} private`,
        });
    }
    return embed;
}

export async function startBuildMine(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { builds } = await getMyBuilds(interaction.user.id);
    if (!builds || builds.length === 0) {
        await interaction.editReply({ content: 'You have no saved builds yet. Save one on the site first!' });
        return;
    }
    const sid = newSid();
    listingSessions.set(sid, {
        type: 'build-mine',
        userId: interaction.user.id,
        builds,
        page: 1,
        at: Date.now(),
    });
    const pageBuilds = builds.slice(0, PER_PAGE);
    const components = [];
    const sendRow = sendBuildsRow(pageBuilds, 'own');
    if (sendRow) components.push(sendRow);
    if (builds.length > PER_PAGE) {
        components.push(
            pageRow(sid, 1, builds.length > PER_PAGE, { label: 'Open my builds', url: `${SITE_URL}/my-builds` })
        );
    }
    await interaction.editReply({ embeds: [buildMineEmbed(pageBuilds, 1, builds.length)], components });
}

// ---- Deck browse --------------------------------------------------------

function deckListLine(index, deck) {
    const name = escapeMarkdown(deck.name || 'Untitled deck');
    const author = deck.anonymous ? 'Anonymous' : deck.authorName || 'Unknown';
    const count = deck.cardCount ?? Object.values(deck.state?.deck || {}).reduce((a, b) => a + (Number(b) || 0), 0);
    return `${index}. [${name}](${SITE_URL}${deck.url || '/d/' + deck.id}) - ${count} cards · by ${escapeMarkdown(author)}`;
}

function deckBrowseEmbed(decks, page) {
    const lines = decks.map((d, i) => deckListLine((page - 1) * PER_PAGE + i + 1, d));
    return new EmbedBuilder()
        .setTitle('Public Runestone decks')
        .setURL(`${SITE_URL}/decks`)
        .setColor(ACCENT)
        .setDescription(lines.length ? lines.join('\n').slice(0, 4000) : 'No public decks found.')
        .setFooter({ text: `Page ${page} · ${PER_PAGE} per page · sent decks post publicly in the channel` });
}

export async function startDeckBrowse(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await listPublicDecks({ page: 1, limit: PER_PAGE, sort: 'updated' });
    if (!result.decks?.length) {
        await interaction.editReply({ content: 'No public decks have been shared yet.' });
        return;
    }
    const sid = newSid();
    listingSessions.set(sid, {
        type: 'deck-browse',
        userId: interaction.user.id,
        page: 1,
        decks: result.decks,
        hasMore: Boolean(result.hasMore),
        at: Date.now(),
    });
    const components = [];
    const sendRow = sendDecksRow(result.decks);
    if (sendRow) components.push(sendRow);
    components.push(
        pageRow(sid, 1, Boolean(result.hasMore), { label: 'Open deck database', url: `${SITE_URL}/decks` })
    );
    await interaction.editReply({ embeds: [deckBrowseEmbed(result.decks, 1)], components });
}

// ---- Deck rendering / saving -------------------------------------------

async function resolveDeckForUser(query, userId) {
    const q = String(query || '').trim();
    if (!q) return null;
    if (/^[A-Za-z0-9]{4,}$/.test(q)) {
        try {
            const deck = await getDeck(q);
            if (deck && !deck.deleted) {
                if (deck.isPublic) return deck;
                const own = await getUserDecks(userId).catch(() => ({ decks: [] }));
                if ((own.decks || []).some((d) => d.id === deck.id)) return deck;
            }
        } catch (e) {
            // Not a deck id, fall back to name lookup.
        }
    }
    const [ownResult, publicResult] = await Promise.all([
        getUserDecks(userId).catch(() => ({ decks: [] })),
        listPublicDecks({ q, page: 1, limit: 25, sort: 'updated' }).catch(() => ({ decks: [] })),
    ]);
    const candidates = [...(ownResult.decks || []), ...(publicResult.decks || [])];
    const lower = q.toLowerCase();
    const match =
        candidates.find((d) => d.id === q) ||
        candidates.find((d) => (d.name || '').toLowerCase() === lower) ||
        candidates.find((d) => (d.name || '').toLowerCase().startsWith(lower)) ||
        candidates[0];
    if (!match) return null;
    if (match.state) return match;
    return getDeck(match.id);
}

async function deckEmbed(deck, cards) {
    const cardMap = indexCards(cards);
    const state = deck.state && typeof deck.state === 'object' ? deck.state : {};
    const counts = state.deck || state.d || {};
    const entries = entriesFromCounts(counts, cardMap);
    const total = entries.reduce((sum, entry) => sum + entry.copies, 0);
    if (!entries.length || !cards?.length) return null;
    const boss = entries.find((entry) => entry.card.tier === 'Boss')?.card || null;
    const importString = formatDeckImport(entries);
    const curve = formatManaCurve(entries);
    const deckUrl = deck.url || `/d/${deck.id}`;
    const embed = new EmbedBuilder()
        .setTitle(deck.name || 'Runestone Deck')
        .setURL(`${SITE_URL}${deckUrl}`)
        .setColor(ACCENT)
        .addFields(
            {
                name: 'Boss',
                value: boss ? `${escapeMarkdown(boss.name)} (#${boss.id})` : 'Unknown',
                inline: true,
            },
            {
                name: 'Author',
                value: escapeMarkdown(deck.anonymous ? 'Anonymous' : deck.authorName || 'Unknown'),
                inline: true,
            },
            { name: 'Cards', value: `${total} cards`, inline: true }
        )
        .addFields({ name: 'Deck Link', value: `[Open deck on STS](${SITE_URL}${deckUrl})` });
    const decklistChunks = chunkLines(formatDeckEntries(entries), 950).slice(0, 8);
    decklistChunks.forEach((chunk, index) => {
        embed.addFields({
            name: index === 0 ? 'Decklist' : `Decklist (${index + 1})`,
            value: chunk || '-',
        });
    });
    embed.addFields(
        { name: 'Mana Curve', value: '```\n' + curve.text.slice(0, 1000) + '\n```' },
        { name: 'Import Command', value: '```\n' + importString.slice(0, 1000) + '\n```' }
    );
    if (deck.notes) embed.addFields({ name: 'Notes', value: escapeMarkdown(deck.notes).slice(0, 1024) });
    return embed;
}

async function sendDeckById(interaction, deckId, { publicReply = true } = {}) {
    if (publicReply) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const deck = await getDeck(deckId);
    if (!deck || deck.deleted) {
        return { error: `No deck found for “${escapeMarkdown(deckId)}”.` };
    }
    if (!deck.isPublic) {
        const own = await getUserDecks(interaction.user.id).catch(() => ({ decks: [] }));
        if (!(own.decks || []).some((d) => d.id === deck.id)) {
            return { error: `No deck found for “${escapeMarkdown(deckId)}”.` };
        }
    }
    const { cards } = await fetchRunestoneCards();
    if (!cards?.length) return { error: 'Could not load Runestone cards right now.' };
    const embed = await deckEmbed(deck, cards);
    if (!embed) return { error: 'That deck has no readable cards.' };
    return { deck, embed };
}

async function publicDeckReply(interaction, deckId) {
    await interaction.deferReply();
    try {
        const result = await sendDeckById(interaction, deckId, { publicReply: false });
        if (result.error) {
            await interaction.editReply({ content: result.error });
            return;
        }
        await interaction.editReply({ embeds: [result.embed] });
    } catch (err) {
        console.error('Sending deck failed:', err);
        await interaction.editReply({ content: 'Could not send that deck. Try again later.' }).catch(() => {});
    }
}

export async function saveDeckFromImport(name, importString, userId) {
    const deckName = String(name || '').trim();
    if (!deckName) return { ok: false, error: 'Give the deck a name.' };
    const { cards } = await fetchRunestoneCards();
    if (!cards?.length) return { ok: false, error: 'Could not load Runestone cards right now.' };
    const parsed = parseImportString(importString || '');
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const analysis = analyzeDeck(parsed.ids, cards);
    if (!analysis.ok) return { ok: false, error: analysis.error };
    const saved = await saveOwnedDeck({
        discord_id: userId,
        name: deckName,
        state: { deck: analysis.cards, standardRules: false },
    });
    const deckUrl = saved?.url || (saved?.id ? `/d/${saved.id}` : null);
    const embed = new EmbedBuilder()
        .setTitle('Deck Saved')
        .setDescription(`Saved **${escapeMarkdown(deckName)}** as a private deck on STS.`)
        .setColor(ACCENT)
        .addFields(
            { name: 'Name', value: escapeMarkdown(saved?.name || deckName), inline: true },
            { name: 'Boss', value: `${escapeMarkdown(analysis.boss.name)} (#${analysis.boss.id})`, inline: true },
            { name: 'Cards', value: `${analysis.total} cards`, inline: true }
        );
    if (deckUrl) {
        embed.setURL(`${SITE_URL}${deckUrl}`);
        embed.addFields({ name: 'Deck Link', value: `[Open deck on STS](${SITE_URL}${deckUrl})` });
    }
    embed
        .addFields({ name: 'Import Command', value: '```\n' + analysis.importString.slice(0, 1000) + '\n```' })
        .setFooter({ text: 'Private - anyone with the link can view it' });
    const components = [];
    if (saved?.id && deckUrl) {
        components.push(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder().setLabel('Open deck').setStyle(ButtonStyle.Link).setURL(`${SITE_URL}${deckUrl}`),
                new ButtonBuilder()
                    .setCustomId(`sts-deck-send:${saved.id}`)
                    .setLabel('Send deck')
                    .setStyle(ButtonStyle.Secondary)
            )
        );
    }
    return { ok: true, embed, components, analysis, saved };
}

// ---- Deck decode / save action -----------------------------------------

export async function buildDeckDecodeReply(importString, userId) {
    const parsed = parseImportString(importString || '');
    if (!parsed.ok) return { content: parsed.error, flags: MessageFlags.Ephemeral };
    const { cards } = await fetchRunestoneCards();
    if (!cards?.length) {
        return { content: 'Could not load Runestone cards right now.', flags: MessageFlags.Ephemeral };
    }
    const map = indexCards(cards);
    const validIds = parsed.ids.filter((id) => map.has(id));
    const unknownIds = [...new Set(parsed.ids.filter((id) => !map.has(id)))];
    if (!validIds.length) {
        const suffix = unknownIds.length ? ` Unknown IDs: ${unknownIds.slice(0, 20).join(', ')}.` : '';
        return { content: 'No valid Runestone card IDs were found.' + suffix, flags: MessageFlags.Ephemeral };
    }
    const entries = entriesFromCounts(groupUnique(validIds), map);
    const sid = newSid();
    decodePending.set(sid, { importString, at: Date.now(), userId });
    const embed = new EmbedBuilder()
        .setTitle('Deck Decode')
        .setColor(ACCENT)
        .addFields(
            { name: 'Total Cards', value: `${validIds.length}`, inline: true },
            { name: 'Unique Cards', value: `${entries.length}`, inline: true }
        );
    const listChunks = chunkLines(formatDeckEntries(entries), 950).slice(0, 10);
    listChunks.forEach((chunk, index) => {
        embed.addFields({ name: index === 0 ? 'Card List' : `Card List (${index + 1})`, value: chunk || '-' });
    });
    if (unknownIds.length) {
        embed.addFields({ name: 'Unknown IDs', value: unknownIds.slice(0, 200).join(', ').slice(0, 1024) });
    }
    embed.addFields({
        name: 'Import String',
        value: '```\n' + formatDeckImport(entries).slice(0, 1000) + '\n```',
    });
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`sts-deck-decode:${sid}`)
            .setLabel('Save deck to STS')
            .setStyle(ButtonStyle.Primary)
    );
    return { embeds: [embed], components: [row] };
}

function groupUnique(ids) {
    const counts = {};
    for (const id of ids) counts[id] = (counts[id] || 0) + 1;
    return counts;
}

// ---- Card rendering -----------------------------------------------------

function cardEmbed(card, altLabel, fileName) {
    let color = ACCENT;
    if (typeof card.accent === 'string' && /^#[0-9a-f]{6}$/i.test(card.accent)) {
        color = parseInt(card.accent.slice(1), 16);
    }
    const embed = new EmbedBuilder()
        .setTitle(`${escapeMarkdown(card.name)} (#${card.id})`)
        .setURL(`${SITE_URL}/cards`)
        .setColor(color)
        .setImage(`attachment://${fileName}`);
    if (altLabel) embed.setFooter({ text: `Art: ${altLabel}` });
    return embed;
}

function cardComponents(card, selectedAltId, ingame = false) {
    const alts = Array.isArray(card.alts) ? card.alts : [];
    const entries = [
        { key: 'default', label: 'Default' },
        { key: 'ingame', label: 'In-game' },
        ...alts.slice(0, 23).map((alt, index) => ({
            key: alt.id,
            label: alt.label || `Alt ${index + 1}`,
            fullCard: alt.fullCard,
        })),
    ];
    const rows = [];
    for (let i = 0; i < entries.length; i += 5) {
        const row = new ActionRowBuilder();
        for (const entry of entries.slice(i, i + 5)) {
            const selected =
                entry.key === 'default'
                    ? !ingame && !selectedAltId
                    : entry.key === 'ingame'
                      ? ingame
                      : entry.key === selectedAltId;
            row.addComponents(
                new ButtonBuilder()
                    .setCustomId(`sts-card:${card.id}:${entry.key}`)
                    .setLabel(String(entry.label || 'Alt').slice(0, 80))
                    .setStyle(selected ? ButtonStyle.Primary : ButtonStyle.Secondary)
            );
        }
        rows.push(row);
    }
    return rows;
}

async function cardReply(card, selectedAltId = null, ingame = false) {
    const selectedAlt = !ingame && selectedAltId ? (card.alts || []).find((alt) => alt.id === selectedAltId) : null;
    const fileName = `card-${card.id}.png`;
    const image = await fetchRunestoneCardImage(
        card.id,
        ingame ? null : selectedAlt?.id || null,
        ingame ? 'ingame' : null
    );
    const altLabel = ingame ? 'In-game' : selectedAlt ? selectedAlt.label || 'Alt art' : null;
    return {
        embeds: [cardEmbed(card, altLabel, fileName)],
        files: [new AttachmentBuilder(image.buffer, { name: fileName })],
        components: cardComponents(card, selectedAlt?.id || null, ingame),
    };
}

export async function startCard(interaction, query) {
    const q = String(query || '').trim();
    if (!q) return { content: 'Provide a card name or ID.', flags: MessageFlags.Ephemeral };
    const { cards } = await fetchRunestoneCards();
    if (!cards?.length) {
        return { content: 'Could not load Runestone cards right now.', flags: MessageFlags.Ephemeral };
    }
    const found = findRunestoneCard(cards, q);
    if (!found.match) {
        const suffix =
            found.matches?.length > 1
                ? ` Multiple matches: ${found.matches
                      .slice(0, 5)
                      .map((c) => `${c.name} (#${c.id})`)
                      .join(', ')}.`
                : '';
        return {
            content: `No Runestone card found for “${escapeMarkdown(q)}”.${suffix}`,
            flags: MessageFlags.Ephemeral,
        };
    }
    return cardReply(found.match, null);
}

// ---- Autocomplete helpers ----------------------------------------------

export async function autocompletePublicDecks(query) {
    const q = String(query || '').trim();
    const result = await listPublicDecks({ q, page: 1, limit: 25, sort: 'updated' });
    return (result.decks || []).map((d) => ({
        name: `${d.name || 'Untitled deck'} · ${d.cardCount ?? 0} cards`.slice(0, 100),
        value: d.id,
    }));
}

export async function autocompleteOwnDecks(userId) {
    const result = await getUserDecks(userId);
    return result.decks || [];
}

export async function resolveDeckQueryForAutocomplete(query, userId) {
    const q = String(query || '')
        .trim()
        .toLowerCase();
    const [publicDecks, ownDecks] = await Promise.all([
        listPublicDecks({ q, page: 1, limit: 25, sort: 'updated' })
            .then((r) => r.decks || [])
            .catch(() => []),
        getUserDecks(userId)
            .then((r) => r.decks || [])
            .catch(() => []),
    ]);
    const seen = new Set();
    const out = [];
    for (const deck of [...ownDecks, ...publicDecks]) {
        if (!deck || seen.has(deck.id)) continue;
        if (q) {
            const haystack = [deck.name, deck.id].filter(Boolean).join(' ').toLowerCase();
            if (!haystack.includes(q)) continue;
        }
        seen.add(deck.id);
        const isOwn = ownDecks.some((d) => d.id === deck.id);
        const privateLabel = isOwn && deck.isPublic === false ? ' · private' : '';
        out.push({
            name: `${deck.name || 'Untitled deck'}${privateLabel}`.slice(0, 100),
            value: deck.id,
        });
        if (out.length >= 25) break;
    }
    return out;
}

// ---- Component / modal dispatch ---------------------------------------

async function pageListing(interaction, parts) {
    const sid = parts[2];
    const action = parts[3];
    const session = listingSessions.get(sid);
    if (!session) {
        await interaction.reply({
            content: 'This list is no longer active - run the command again.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    if (session.userId && session.userId !== interaction.user.id) {
        await interaction.reply({ content: 'This list belongs to another user.', flags: MessageFlags.Ephemeral });
        return;
    }
    session.at = Date.now();
    let page = session.page || 1;
    if (action === 'prev') page = Math.max(1, page - 1);
    else if (action === 'next') page += 1;
    else return null;

    if (session.type === 'build-search') {
        let result = await searchBuilds({
            ...(session.query ? { q: session.query } : {}),
            page: String(page),
            limit: String(PER_PAGE),
        });
        if (action === 'next' && result.builds.length === 0 && page > 1) {
            page -= 1;
            result = await searchBuilds({
                ...(session.query ? { q: session.query } : {}),
                page: String(page),
                limit: String(PER_PAGE),
            });
        }
        session.page = page;
        session.builds = result.builds;
        session.hasMore = Boolean(result.hasMore);
        const components = [];
        const sendRow = sendBuildsRow(result.builds, 'public', (page - 1) * PER_PAGE);
        if (sendRow) components.push(sendRow);
        components.push(pageRow(sid, page, session.hasMore, { label: 'Open database', url: `${SITE_URL}/database` }));
        await interaction.update({
            embeds: [buildSearchEmbed(session.query, result, page)],
            components,
        });
        return;
    }

    if (session.type === 'build-mine') {
        const total = session.builds.length;
        const maxPage = Math.max(1, Math.ceil(total / PER_PAGE));
        page = Math.min(page, maxPage);
        session.page = page;
        const pageBuilds = session.builds.slice((page - 1) * PER_PAGE, page * PER_PAGE);
        const components = [];
        const sendRow = sendBuildsRow(pageBuilds, 'own', (page - 1) * PER_PAGE);
        if (sendRow) components.push(sendRow);
        if (total > PER_PAGE) {
            components.push(
                pageRow(sid, page, page < maxPage, { label: 'Open my builds', url: `${SITE_URL}/my-builds` })
            );
        }
        await interaction.update({ embeds: [buildMineEmbed(pageBuilds, page, total)], components });
        return;
    }

    if (session.type === 'deck-browse') {
        let result = await listPublicDecks({ page, limit: PER_PAGE, sort: 'updated' });
        if (action === 'next' && (result.decks || []).length === 0 && page > 1) {
            page -= 1;
            result = await listPublicDecks({ page, limit: PER_PAGE, sort: 'updated' });
        }
        session.page = page;
        session.decks = result.decks || [];
        session.hasMore = Boolean(result.hasMore);
        const components = [];
        const sendRow = sendDecksRow(session.decks, (page - 1) * PER_PAGE);
        if (sendRow) components.push(sendRow);
        components.push(pageRow(sid, page, session.hasMore, { label: 'Open deck database', url: `${SITE_URL}/decks` }));
        await interaction.update({
            embeds: [deckBrowseEmbed(session.decks, page)],
            components,
        });
    }
}

export async function handleCommandComponent(interaction) {
    const customId = String(interaction.customId || '');
    const parts = customId.split(':');

    if (customId.startsWith('sts-build-send:')) {
        const source = parts[1];
        const buildId = parts.slice(2).join(':');
        await interaction.deferReply();
        try {
            const buildData = await getBuildCard(buildId, source === 'own' ? interaction.user.id : undefined);
            await interaction.editReply({ content: buildLink(buildData) });
        } catch (err) {
            console.error('Sending build failed:', err);
            await interaction.editReply({ content: 'Could not send that build. Try again later.' }).catch(() => {});
        }
        return true;
    }

    if (customId.startsWith('sts-deck-send:')) {
        const deckId = parts.slice(1).join(':');
        await publicDeckReply(interaction, deckId);
        return true;
    }

    if (customId.startsWith('sts-page:')) {
        await pageListing(interaction, parts);
        return true;
    }

    if (customId.startsWith('sts-deck-decode:')) {
        const sid = parts[1];
        const pending = decodePending.get(sid);
        if (!pending || Date.now() - pending.at > 60 * 60 * 1000) {
            await interaction.reply({
                content: 'This decode result has expired - run `/deck decode` again.',
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        if (pending.userId !== interaction.user.id) {
            await interaction.reply({
                content: 'This decode result belongs to another user - run `/deck decode` yourself to save it.',
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        const modal = new ModalBuilder().setCustomId(`sts-deck-modal:${sid}`).setTitle('Save deck to STS');
        const input = new TextInputBuilder()
            .setCustomId('name')
            .setLabel('Deck name')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(60)
            .setPlaceholder('My Runestone deck');
        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await interaction.showModal(modal);
        return true;
    }

    if (customId.startsWith('sts-card:')) {
        const cardId = Number(parts[1]);
        const altPart = parts.slice(2).join(':');
        const ingame = altPart === 'ingame';
        const altId = !ingame && altPart && altPart !== 'default' ? altPart : null;
        await interaction.deferUpdate();
        try {
            const { cards } = await fetchRunestoneCards();
            const card = (cards || []).find((c) => Number(c.id) === cardId);
            if (!card) {
                await interaction.followUp({
                    content: 'That card is no longer available.',
                    flags: MessageFlags.Ephemeral,
                });
                return true;
            }
            const reply = await cardReply(card, altId, ingame);
            await interaction.editReply({ ...reply, attachments: [] });
        } catch (err) {
            console.error('Rendering card failed:', err);
            await interaction
                .followUp({ content: 'Could not render that card. Try again later.', flags: MessageFlags.Ephemeral })
                .catch(() => {});
        }
        return true;
    }

    return false;
}

export async function handleModalSubmit(interaction) {
    const customId = String(interaction.customId || '');
    if (!customId.startsWith('sts-deck-modal:')) return false;
    const sid = customId.split(':')[1];
    const pending = decodePending.get(sid);
    if (!pending || Date.now() - pending.at > 60 * 60 * 1000) {
        await interaction.reply({
            content: 'This decode result has expired - run `/deck decode` again.',
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }
    if (pending.userId !== interaction.user.id) {
        await interaction.reply({
            content: 'This decode result belongs to another user - run `/deck decode` yourself to save it.',
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }
    const name = interaction.fields.getTextInputValue('name').trim();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
        const result = await saveDeckFromImport(name, pending.importString, interaction.user.id);
        if (!result.ok) {
            await interaction.editReply({ content: result.error });
            return true;
        }
        decodePending.delete(sid);
        await interaction.editReply({ embeds: [result.embed], components: result.components });
    } catch (err) {
        console.error('Saving deck failed:', err);
        await interaction.editReply({ content: 'Could not save that deck. Try again later.' }).catch(() => {});
    }
    return true;
}

export async function sendDeckCommand(interaction, query) {
    await interaction.deferReply();
    try {
        const deck = await resolveDeckForUser(query, interaction.user.id);
        if (!deck) {
            await interaction.editReply({ content: `No deck found for “${escapeMarkdown(query)}”.` });
            return;
        }
        const { cards } = await fetchRunestoneCards();
        if (!cards?.length) {
            await interaction.editReply({ content: 'Could not load Runestone cards right now.' });
            return;
        }
        const embed = await deckEmbed(deck, cards);
        if (!embed) {
            await interaction.editReply({ content: 'That deck has no readable cards.' });
            return;
        }
        await interaction.editReply({ embeds: [embed] });
    } catch (err) {
        console.error('Sending deck failed:', err);
        await interaction.editReply({ content: 'Could not send that deck. Try again later.' }).catch(() => {});
    }
}
