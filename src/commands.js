import { EmbedBuilder, MessageFlags } from 'discord.js';
import { handleBrowseStart } from './browseViewer.js';
import { escapeMarkdown } from './markdown.js';
import {
    SITE_URL,
    searchItems,
    getItem,
    getBuildCard,
    searchBuilds,
    getMyBuilds,
    fetchTexture,
    postNotification,
    deleteNotification,
    getNotifications,
    convertBuild,
    saveBuild,
    fetchRunestoneCards,
    searchRunestoneDecks,
    saveRunestoneDeck,
} from './siteApi.js';
import {
    parseImportString,
    analyzeDeck,
    formatDeckEntries,
    formatManaCurve,
    formatCost,
    formatDescription,
    findRunestoneCard,
    groupImportIds,
    entriesFromCounts,
    indexCards,
    chunkLines,
    formatDeckImport,
} from './runestones.js';

const ACCENT = 0x33ccff;

// Rarity / tier colors, matching the site's item tile colors
// (app/_src/styles/Items.module.css). Items with no known rarity fall back to
// their location colour (items.json locationColor), then the default gray.
const TIER_COLORS = {
    uncommon: 0xbebebe,
    base: 0xfcf774,
    unique: 0xc6a0c6,
    rare: 0x49c0e2,
    artifact: 0xce2d27,
    epic: 0xb114e0,
    legendary: 0xfcd400,
    patron: 0x80d817,
    fish: 0x1dcc9a,
    tier5: 0x54fc54,
};
const TIER_DEFAULT = 0x545454;

function tierColor(item) {
    const tier = item && item.tier;
    const key = tier
        ? String(tier)
              .toLowerCase()
              .replace(/[\s']+/g, '')
        : '';
    // Site quirk: Tier 3 rings render with the Tier 5 (green) color.
    if (key === 'tier3' && item.region === 'Ring') return TIER_COLORS.tier5;
    const rarity =
        TIER_COLORS[key] ||
        (key.startsWith('tier') && Number(key.replace('tier', '')) === 5 ? TIER_COLORS.tier5 : null);
    if (rarity) return rarity;
    // No (or unknown) rarity: use the item's location colour when it has one.
    const locationColor = item && item.locationColor;
    if (typeof locationColor === 'string' && /^#[0-9a-f]{6}$/i.test(locationColor)) {
        return parseInt(locationColor.slice(1), 16);
    }
    return TIER_DEFAULT;
}

// Slash command definitions, registered globally. Both integration types are
// declared so the app can be installed to a server (0) or to a personal
// account (1); the contexts allow guilds (0), bot DMs (1) and group DMs (2).
// For user installs to work, the Developer Portal -> Installation tab must
// have "User Install" enabled on the application.
export const COMMANDS = [
    {
        name: 'items',
        description: 'Look up Monumenta items',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 1,
                name: 'info',
                description: 'Show full details for one item',
                options: [
                    {
                        type: 3,
                        name: 'name',
                        description: 'Pick an item (start typing to search)',
                        required: true,
                        autocomplete: true,
                    },
                    {
                        type: 4,
                        name: 'level',
                        description: 'Masterwork level to show (pick from the list above; defaults to max)',
                        required: false,
                        autocomplete: true,
                        min_value: 0,
                        max_value: 6,
                    },
                ],
            },
        ],
    },
    {
        name: 'builds',
        description: 'Share and search public builds',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 1,
                name: 'search',
                description: 'Search the public build database',
                options: [
                    {
                        type: 3,
                        name: 'query',
                        description: 'Keyword to match against build names',
                        required: false,
                    },
                ],
            },
            {
                type: 1,
                name: 'browse',
                description: 'Open the interactive build viewer (filter by class, spec, region, sort)',
            },
            {
                type: 1,
                name: 'mine',
                description: 'List your own builds',
            },
            {
                type: 1,
                name: 'send',
                description: 'Send one of your builds into the chat as a link',
                options: [
                    {
                        type: 3,
                        name: 'build',
                        description: 'Pick one of your builds (start typing to search)',
                        required: true,
                        autocomplete: true,
                    },
                ],
            },
        ],
    },
    {
        name: 'convert',
        description: 'Convert an old build link into a current STS builder link',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 3,
                name: 'link',
                description: 'The old build link or token (e.g. an odetomisery /builder/... link)',
                required: true,
                max_length: 6000,
            },
        ],
    },
    {
        name: 'save',
        description: 'Save and archive a Runestone deck',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 3,
                name: 'name',
                description: 'Name for the archived deck',
                required: true,
                max_length: 100,
            },
            {
                type: 3,
                name: 'boss',
                description: 'Boss card name or ID',
                required: true,
                max_length: 100,
            },
            {
                type: 3,
                name: 'import_string',
                description: 'The /runestonebag import [...] string',
                required: true,
                max_length: 6000,
            },
            {
                type: 3,
                name: 'notes',
                description: 'Optional notes about the deck',
                required: false,
                max_length: 500,
            },
        ],
    },
    {
        name: 'deck',
        description: 'Show an archived Runestone deck and its import string',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 3,
                name: 'name_or_boss',
                description: 'Deck name or Boss card to look up',
                required: true,
                max_length: 100,
            },
        ],
    },
    {
        name: 'decode',
        description: 'Decode a Runestone deck import string',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 3,
                name: 'import_string',
                description: 'The /runestonebag import [...] string to decode',
                required: true,
                max_length: 6000,
            },
        ],
    },
    {
        name: 'card',
        description: 'Look up a Runestone card by name or ID',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 3,
                name: 'name_or_id',
                description: 'Card name or real card ID',
                required: true,
                max_length: 100,
            },
        ],
    },
    {
        name: 'help',
        description: 'What can this bot do?',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
    },
    {
        name: 'ping',
        description: 'Check the bot is online',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
    },
];

// Owner-only commands, registered as guild commands so they exist ONLY in the
// owner's server (see register.js - they need DISCORD_GUILD_ID and are never
// part of the global command list). Non-owners in that server still don't see
// them (default_member_permissions hides them from non-admins), and the
// handler double-checks the owner id regardless.
export const OWNER_COMMANDS = [
    {
        name: 'notify',
        description: 'Post site announcements on STS (owner only)',
        integration_types: [0],
        contexts: [0],
        default_member_permissions: '8',
        options: [
            {
                type: 1,
                name: 'add',
                description: 'Post a banner on the STS site',
                options: [
                    {
                        type: 3,
                        name: 'message',
                        description: 'The announcement text',
                        required: true,
                        max_length: 500,
                    },
                    {
                        type: 3,
                        name: 'type',
                        description: 'Banner style (defaults to info)',
                        required: false,
                        choices: [
                            { name: 'info', value: 'info' },
                            { name: 'warning', value: 'warning' },
                            { name: 'error', value: 'error' },
                        ],
                    },
                ],
            },
            {
                type: 1,
                name: 'list',
                description: 'List the current site banners',
            },
            {
                type: 1,
                name: 'remove',
                description: 'Remove a site banner by id',
                options: [
                    {
                        type: 4,
                        name: 'id',
                        description: 'The banner id from /notify list',
                        required: true,
                        min_value: 1,
                    },
                ],
            },
        ],
    },
];

// Stat rendering mirrors the site (StatFormatter): the display format is
// inferred from the stat key's naming convention and its value.
//   - "curse_*" / "*_fragility" / plain curse names -> "Curse of the Veil 3"
//   - "*_percent" / "*_flat"    -> attribute ("+15% Speed", "+5 ...")
//   - "*_base"                  -> base stat ("1.6 Attack Speed")
//   - plain name + positive int -> enchant ("Absorbing Barrier 4")
//   - anything else             -> attribute
const PLAIN_ATTRIBUTES = new Set(['armor', 'agility']);
const PLAIN_CURSES = new Set(['two_handed', 'starvation', 'ineptitude', 'cumbersome', 'oversized']);
const HIDDEN_STATS = new Set(['noglint']);

function inferStatFormat(name, value) {
    if (PLAIN_ATTRIBUTES.has(name)) return 'attribute';
    if (name.startsWith('curse_') || name.endsWith('_fragility') || PLAIN_CURSES.has(name)) return 'curse';
    if (name.endsWith('_percent') || name.endsWith('_flat')) return 'attribute';
    if (name.endsWith('_base')) return 'base';
    if (Number.isInteger(value) && value >= 1) return 'enchant';
    return 'attribute';
}

function formatStat(name, value) {
    if (HIDDEN_STATS.has(name)) return null;
    if (value === undefined || value === null) return null;
    const human = name
        .split('_')
        .filter((part) => part !== 'm' && part !== 'p' && part !== 'bow' && part !== 'tool')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ')
        .replace(' Of ', ' of ')
        .replace(' The ', ' the ')
        .replace('Jungles', "Jungle's");
    const format = inferStatFormat(name, value);
    switch (format) {
        case 'enchant':
        case 'curse':
            return `${human} ${value}`;
        case 'base':
            return `${value} ${human.replace(' Base', '').replace(' Flat', '')}`;
        default: {
            const percent = human.includes(' Percent') || human === 'Spell Power Base';
            const sign = Number(value) > 0 ? '+' : '';
            return `${sign}${value}${percent ? '%' : ''} ${human.replace(' Percent', '').replace(' Base', '').replace(' Flat', '')}`;
        }
    }
}

// Rank for sorting (enchants first, then attributes, base stats, curses).
function statRank(format) {
    switch (format) {
        case 'enchant':
            return 0;
        case 'attribute':
            return 1;
        case 'base':
            return 2;
        default:
            return 3;
    }
}

function statLines(item) {
    if (!item || !item.stats) return [];
    const entries = [];
    for (const [name, v] of Object.entries(item.stats)) {
        const value = typeof v === 'object' && v !== null && 'value' in v ? v.value : v;
        const line = formatStat(name, value);
        if (line !== null) entries.push({ name, line, format: inferStatFormat(name, value) });
    }
    entries.sort((a, b) => {
        const rankDiff = statRank(a.format) - statRank(b.format);
        if (rankDiff !== 0) return rankDiff;
        return a.name.localeCompare(b.name);
    });
    return entries.map((e) => e.line);
}

// Exported for tests.
export { formatStat, statLines, tierColor };

// Render a build as a plain Discord link with its name hyperlinked (the
// site's page does the previewing via its OpenGraph tags).
function buildLink(build) {
    const name = escapeMarkdown(
        build.name || [build.region, build.class, build.spec].filter(Boolean).join(' · ') || 'Untitled build'
    );
    return `[${name}](${SITE_URL}${build.url})`;
}

const handlers = {
    async itemsInfo({ name, level }) {
        const { item } = await getItem(name, level != null ? Number(level) : null);
        if (!item) {
            return {
                content: `No item named "${name}" found. Try \`/items info\` and pick from the list.`,
                flags: MessageFlags.Ephemeral,
            };
        }
        // Autocomplete is advisory: reject a typed level that the item
        // doesn't actually have, and tell the user what is available.
        if (level != null && Array.isArray(item.masterworkLevels) && !item.masterworkLevels.includes(Number(level))) {
            return {
                content: `${item.name} does not have masterwork level ${level}. Available: ${item.masterworkLevels.join(
                    ', '
                )}.`,
                flags: MessageFlags.Ephemeral,
            };
        }
        // The texture, fetched by the bot itself and attached to the reply
        // (Discord re-hosts attachments on its CDN, so the image renders for
        // everyone - no public URL needed). Animated items are GIFs.
        const texture = await fetchTexture(item.name);
        const ext = texture && texture.contentType === 'image/gif' ? 'gif' : 'png';
        const embed = new EmbedBuilder()
            .setTitle(item.name)
            .setURL(`${SITE_URL}/items`)
            .setColor(tierColor(item))
            .addFields(
                { name: 'Type', value: item.type || '-', inline: true },
                { name: 'Tier', value: item.tier || '-', inline: true },
                { name: 'Location', value: item.location || '-', inline: true },
                { name: 'Base Item', value: item.base_item || '-', inline: true }
            );
        if (Number(item.masterwork) > 0) {
            const max = Number(item.masterworkMax) || Number(item.masterwork);
            embed.addFields({
                name: 'Masterwork',
                value: max > Number(item.masterwork) ? `Level ${item.masterwork} / ${max}` : `Level ${item.masterwork}`,
                inline: true,
            });
        }
        const stats = statLines(item).slice(0, 18);
        if (stats.length > 0) {
            embed.addFields({ name: 'Stats', value: '```\n' + stats.join('\n').slice(0, 1000) + '\n```' });
        }
        if (texture) {
            embed.setThumbnail(`attachment://texture.${ext}`);
            return { embeds: [embed], files: [{ attachment: texture.buffer, name: `texture.${ext}` }] };
        }
        return { embeds: [embed] };
    },

    async buildsSearch({ query }) {
        const { builds } = await searchBuilds(query ? { q: query } : {});
        if (builds.length === 0) {
            return {
                content: 'No public builds found' + (query ? ` for "${query}"` : '') + '.',
                flags: MessageFlags.Ephemeral,
            };
        }
        const lines = builds.slice(0, 5).map((b) => {
            const meta = [b.region, b.class, b.spec].filter(Boolean).join(' · ');
            const power = b.power ? ` · Power ${b.power}` : '';
            const favs = b.favouriteCount ? ` · ${b.favouriteCount} fav(s)` : '';
            return `[${escapeMarkdown(b.name || 'Untitled build')}](${SITE_URL}${b.url}) - ${meta || '-'}${power}${favs}`;
        });
        const more = builds.length > lines.length ? `\n...and ${builds.length - lines.length} more` : '';
        return {
            embeds: [
                new EmbedBuilder()
                    .setTitle(query ? `Public builds matching "${query}"` : 'Top public builds')
                    .setDescription((lines.join('\n') + more).slice(0, 4096))
                    .setColor(ACCENT)
                    .setFooter({ text: `${SITE_URL}/database` }),
            ],
        };
    },

    async buildsBrowse(_args, _client, interaction) {
        // The viewer replies + edits its own interactive message.
        await handleBrowseStart(interaction);
        return null; // handled (replied) above
    },

    async buildsMine(_args, _client, interaction) {
        // The interaction itself identifies the caller (Discord guarantees
        // interaction.user.id), so no linking flow is needed: the site trusts
        // the bot via the shared STS_BOT_API_KEY, and the bot only ever asks
        // about the caller's own id.
        const { builds } = await getMyBuilds(interaction.user.id);
        if (builds.length === 0) {
            return {
                content: 'You have no saved builds yet. Save one on the site first!',
                flags: MessageFlags.Ephemeral,
            };
        }
        const lines = builds.slice(0, 15).map((b, i) => {
            const meta = [b.region, b.class, b.spec].filter(Boolean).join(' · ');
            const label = escapeMarkdown(b.name || meta || 'Untitled build');
            const status = b.isPublic ? 'public' : 'private';
            return `${i + 1}. **${label}** - ${status}${b.power ? ` · Power ${b.power}` : ''}`;
        });
        const more = builds.length > lines.length ? `\n...and ${builds.length - lines.length} more` : '';
        return {
            content: `Your builds (${builds.length}):\n${lines.join('\n')}${more}\n\nSend one with \`/builds send\` - it lists your builds right above the input bar as you type.`,
            flags: MessageFlags.Ephemeral,
        };
    },

    async buildsSend({ build }, _client, interaction) {
        // The caller's own id lets the site serve private builds too - the
        // bot only ever asks about the caller, never an id they supply.
        const buildData = await getBuildCard(build, interaction.user.id);
        // Post the link as the command's own (non-ephemeral) response: it
        // appears in the channel for EVERYONE. channel.send() can't be relied
        // on - a user-installed app isn't a server member, so sending to a
        // channel fails with 403 and the message would end up ephemeral
        // (visible only to the invoker).
        await interaction.deferReply();
        await interaction.followUp({ content: buildLink(buildData) });
        return null; // handled (replied) above - nothing for handleCommand to send
    },

    async convert({ link }) {
        // The site converts through the same decode/encode pair as the
        // builder's import bar (it reads the old token, decodes it to the
        // canonical legacy build string, and re-encodes it as a current
        // token). A raw token is then saved through the API so the reply is a
        // short /b/<id> link; an input that was already a saved link comes
        // back as one.
        const { token, url } = await convertBuild(link);
        let target = url;
        if (token && !url.startsWith('/b/')) {
            try {
                const saved = await saveBuild(token);
                if (saved && saved.url) target = saved.url;
            } catch (err) {
                // Saving is a convenience: fall back to the builder link.
            }
        }
        return {
            content: `Your converted build: ${SITE_URL}${target}`,
            flags: MessageFlags.Ephemeral,
        };
    },

    async help() {
        return {
            embeds: [
                new EmbedBuilder()
                    .setTitle('STS Discord Bot')
                    .setDescription(
                        `Everything this bot does connects to ${SITE_URL}. It works as a personal app (in your DMs) or installed to a server.`
                    )
                    .setColor(ACCENT)
                    .addFields(
                        {
                            name: '/items info <name> [level]',
                            value: 'Pick an item (auto-lists above the input bar) and see its details. An optional masterwork level (auto-lists the levels the item actually has) shows that tier of stats; the max is shown by default.',
                        },
                        { name: '/builds search <query?>', value: 'Search the public build database.' },
                        {
                            name: '/builds browse',
                            value: 'Open the interactive build viewer: page through public builds and filter them by class, spec, region and sort right in Discord.',
                        },
                        { name: '/builds mine', value: 'List your own builds.' },
                        {
                            name: '/builds send <build>',
                            value: 'Pick one of your builds (auto-lists above the input bar) and send its link.',
                        },
                        {
                            name: '/convert <link>',
                            value: 'Convert an old build link (e.g. an odetomisery /builder/... link) into a current STS builder link.',
                        },
                        {
                            name: '/save <name> <boss> <import_string> [notes]',
                            value: 'Validate and archive a Runestone deck.',
                        },
                        {
                            name: '/deck <name_or_boss>',
                            value: 'Show an archived decklist, its mana curve, and its import command.',
                        },
                        {
                            name: '/decode <import_string>',
                            value: 'Decode a Runestone import string into a readable card list.',
                        },
                        {
                            name: '/card <name_or_id>',
                            value: 'Show a Runestone card\'s stats, cost, effect, and real ID.',
                        },
                        { name: '/ping', value: 'Check the bot is online.' }
                    ),
            ],
        };
    },

    async ping(_args, client) {
        return { content: `Pong! Gateway latency: ${client.ws.ping}ms`, flags: MessageFlags.Ephemeral };
    },

    // Owner-only (DISCORD_OWNER_ID, see .env.example). /notify posts banners
    // on the STS site through the shared-key API; /notify list + remove
    // manage them. Non-owners get a denial even if the command somehow shows
    // up (default_member_permissions doesn't apply to user-install DMs).
    async notifyAdd({ message, type }, _client, interaction) {
        if (!isOwner(interaction)) return OWNER_DENIAL;
        // Defer before the site call: the response can take a second.
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const safeType = ['info', 'warning', 'error'].includes(type) ? type : 'info';
        const { notification } = await postNotification(message, interaction.user.username, safeType);
        await interaction.followUp({ content: `Posted a site banner (id ${notification.id}).` });
        return null; // already replied
    },

    async notifyList(_args, _client, interaction) {
        if (!isOwner(interaction)) return OWNER_DENIAL;
        const { notifications } = await getNotifications();
        if (notifications.length === 0) {
            return { content: 'No site banners right now.', flags: MessageFlags.Ephemeral };
        }
        const lines = notifications.map(
            (n) => `**${n.id}.** [${n.type}] ${n.message}${n.author ? ` - ${n.author}` : ''}`
        );
        return {
            content: `Current site banners (${notifications.length}):\n${lines.join('\n').slice(0, 1900)}`,
            flags: MessageFlags.Ephemeral,
        };
    },

    async notifyRemove({ id }, _client, interaction) {
        if (!isOwner(interaction)) return OWNER_DENIAL;
        const { ok } = await deleteNotification(id);
        return {
            content: ok ? `Removed site banner ${id}.` : `No site banner with id ${id}.`,
            flags: MessageFlags.Ephemeral,
        };
    },

    async save({ name, boss, import_string, notes }, _client, interaction) {
        const deckName = String(name || '').trim();
        if (!deckName) {
            return { content: 'Give the deck a name.', flags: MessageFlags.Ephemeral };
        }
        const notesText = String(notes || '').trim();
        const { cards } = await fetchRunestoneCards();
        if (!cards?.length) {
            return { content: 'Could not load Runestone cards right now.', flags: MessageFlags.Ephemeral };
        }
        const parsed = parseImportString(import_string || '');
        if (!parsed.ok) {
            return { content: parsed.error, flags: MessageFlags.Ephemeral };
        }
        const analysis = analyzeDeck(parsed.ids, cards, boss);
        if (!analysis.ok) {
            return { content: analysis.error, flags: MessageFlags.Ephemeral };
        }
        const saved = await saveRunestoneDeck({
            name: deckName,
            bossId: analysis.boss.id,
            bossName: analysis.boss.name,
            importString: analysis.importString,
            cards: analysis.cards,
            notes: notesText,
            authorId: interaction.user.id,
            authorName: interaction.user.globalName || interaction.user.username,
        });
        const deckUrl = saved?.deck?.deckUrl || null;
        const embed = new EmbedBuilder()
            .setTitle('Deck Saved')
            .setDescription(`Saved **${escapeMarkdown(deckName)}** to the Runestone deck archive.`)
            .setColor(ACCENT)
            .addFields(
                { name: 'Name', value: escapeMarkdown(deckName), inline: true },
                { name: 'Boss', value: `${escapeMarkdown(analysis.boss.name)} (#${analysis.boss.id})`, inline: true },
                { name: 'Cards', value: `${analysis.total} cards`, inline: true }
            );
        if (deckUrl) {
            embed.setURL(`${SITE_URL}${deckUrl}`);
            embed.addFields({
                name: 'Deck Link',
                value: `[Open deck on STS](${SITE_URL}${deckUrl})`,
            });
        }
        if (notesText) {
            embed.addFields({ name: 'Notes', value: escapeMarkdown(notesText).slice(0, 1024) });
        }
        embed.addFields({
            name: 'Import String',
            value: '```\n' + analysis.importString.slice(0, 1000) + '\n```',
        });
        if (saved?.deck?.id) {
            embed.setFooter({ text: `Archive ID: ${saved.deck.id}` });
        }
        return { embeds: [embed] };
    },

    async deck({ name_or_boss }, _client, interaction) {
        const query = String(name_or_boss || '').trim();
        if (!query) {
            return { content: 'Provide a deck name or boss to search for.', flags: MessageFlags.Ephemeral };
        }
        const { decks = [] } = await searchRunestoneDecks(query);
        if (!decks.length) {
            return {
                content: `No archived Runestone deck found for "${escapeMarkdown(query)}".`,
                flags: MessageFlags.Ephemeral,
            };
        }
        const lower = query.toLowerCase();
        const selected =
            decks.find((d) => (d.name || '').toLowerCase() === lower) ||
            decks.find((d) => (d.bossName || '').toLowerCase() === lower) ||
            decks[0];
        const { cards } = await fetchRunestoneCards();
        if (!cards?.length) {
            return { content: 'Could not load Runestone cards right now.', flags: MessageFlags.Ephemeral };
        }
        const map = indexCards(cards);
        let entries = entriesFromCounts(selected.cards || {}, map);
        if (!entries.length) {
            const parsed = parseImportString(selected.importString || '');
            if (parsed.ok) entries = entriesFromCounts(groupImportIds(parsed.ids), map);
        }
        if (!entries.length) {
            return {
                content: 'That archived deck has no readable cards.',
                flags: MessageFlags.Ephemeral,
            };
        }
        const total = entries.reduce((sum, entry) => sum + entry.copies, 0);
        const importString = selected.importString || formatDeckImport(entries);
        const curve = formatManaCurve(entries);
        const deckUrl =
            selected.deckUrl ||
            (selected.deckId
                ? `/cards/deck/${encodeURIComponent(selected.deckId)}?v=${selected.deckRevision || 1}`
                : null);
        const embed = new EmbedBuilder()
            .setTitle(selected.name || 'Runestone Deck')
            .setURL(deckUrl ? `${SITE_URL}${deckUrl}` : `${SITE_URL}/cards/deck`)
            .setColor(ACCENT)
            .addFields(
                {
                    name: 'Boss',
                    value: `${escapeMarkdown(selected.bossName || 'Unknown')}${
                        selected.bossId ? ` (#${selected.bossId})` : ''
                    }`,
                    inline: true,
                },
                { name: 'Author', value: escapeMarkdown(selected.authorName || 'Unknown'), inline: true },
                { name: 'Cards', value: `${total} cards`, inline: true }
            );
        if (deckUrl) {
            embed.addFields({
                name: 'Deck Link',
                value: `[Open deck on STS](${SITE_URL}${deckUrl})`,
            });
        }
        const decklistChunks = chunkLines(formatDeckEntries(entries), 950).slice(0, 8);
        decklistChunks.forEach((chunk, index) => {
            embed.addFields({
                name: index === 0 ? 'Decklist' : `Decklist (${index + 1})`,
                value: chunk || '—',
            });
        });
        embed.addFields(
            { name: 'Mana Curve', value: '```\n' + curve.text.slice(0, 1000) + '\n```' },
            { name: 'Import Command', value: '```\n' + importString.slice(0, 1000) + '\n```' }
        );
        if (selected.notes) {
            embed.addFields({ name: 'Notes', value: escapeMarkdown(selected.notes).slice(0, 1024) });
        }
        return { embeds: [embed] };
    },

    async decode({ import_string }, _client, interaction) {
        const parsed = parseImportString(import_string || '');
        if (!parsed.ok) {
            return { content: parsed.error, flags: MessageFlags.Ephemeral };
        }
        const { cards } = await fetchRunestoneCards();
        if (!cards?.length) {
            return { content: 'Could not load Runestone cards right now.', flags: MessageFlags.Ephemeral };
        }
        const map = indexCards(cards);
        const validIds = parsed.ids.filter((id) => map.has(id));
        const unknownIds = [...new Set(parsed.ids.filter((id) => !map.has(id)))];
        if (!validIds.length) {
            const suffix = unknownIds.length ? ` Unknown IDs: ${unknownIds.slice(0, 20).join(', ')}.` : '';
            return {
                content: 'No valid Runestone card IDs were found.' + suffix,
                flags: MessageFlags.Ephemeral,
            };
        }
        const entries = entriesFromCounts(groupImportIds(validIds), map);
        const embed = new EmbedBuilder()
            .setTitle('Deck Decode')
            .setColor(ACCENT)
            .addFields(
                { name: 'Total Cards', value: `${validIds.length}`, inline: true },
                { name: 'Unique Cards', value: `${entries.length}`, inline: true }
            );
        const listChunks = chunkLines(formatDeckEntries(entries), 950).slice(0, 10);
        listChunks.forEach((chunk, index) => {
            embed.addFields({
                name: index === 0 ? 'Card List' : `Card List (${index + 1})`,
                value: chunk || '—',
            });
        });
        if (unknownIds.length) {
            embed.addFields({
                name: 'Unknown IDs',
                value: unknownIds.slice(0, 200).join(', ').slice(0, 1024),
            });
        }
        embed.addFields({
            name: 'Import String',
            value: '```\n' + formatDeckImport(entries).slice(0, 1000) + '\n```',
        });
        return { embeds: [embed] };
    },

    async card({ name_or_id }, _client, interaction) {
        const query = String(name_or_id || '').trim();
        if (!query) {
            return { content: 'Provide a card name or ID.', flags: MessageFlags.Ephemeral };
        }
        const { cards } = await fetchRunestoneCards();
        if (!cards?.length) {
            return { content: 'Could not load Runestone cards right now.', flags: MessageFlags.Ephemeral };
        }
        const found = findRunestoneCard(cards, query);
        if (!found.match) {
            const suffix =
                found.matches?.length > 1
                    ? ` Multiple matches: ${found.matches
                          .slice(0, 5)
                          .map((c) => `${c.name} (#${c.id})`)
                          .join(', ')}.`
                    : '';
            return {
                content: `No Runestone card found for "${escapeMarkdown(query)}".${suffix}`,
                flags: MessageFlags.Ephemeral,
            };
        }
        const card = found.match;
        const embed = new EmbedBuilder()
            .setTitle(`${escapeMarkdown(card.name)} (#${card.id})`)
            .setColor(ACCENT)
            .setURL(`${SITE_URL}/cards`)
            .addFields(
                { name: 'Real ID', value: `#${card.id}`, inline: true },
                { name: 'Cost', value: escapeMarkdown(formatCost(card.cost)), inline: true },
                { name: 'Type', value: escapeMarkdown(card.tierRaw || card.type || 'Unknown'), inline: true }
            );
        if (card.power != null || card.health != null) {
            embed.addFields({
                name: 'Stats',
                value: `Power ${card.power ?? '-'} / Health ${card.health ?? '-'}`,
                inline: true,
            });
        }
        if (card.rarity) {
            embed.addFields({ name: 'Rarity', value: escapeMarkdown(card.rarity), inline: true });
        }
        if (Array.isArray(card.species) && card.species.length) {
            embed.addFields({ name: 'Species', value: escapeMarkdown(card.species.join(' / ')), inline: true });
        }
        const description = formatDescription(card.description || '');
        const effectChunks = description ? chunkLines(description.split('\n'), 950).slice(0, 12) : [];
        if (effectChunks.length) {
            effectChunks.forEach((chunk, index) => {
                embed.addFields({
                    name: index === 0 ? 'Effect' : `Effect (${index + 1})`,
                    value: chunk || '—',
                });
            });
        } else {
            embed.addFields({ name: 'Effect', value: '—' });
        }
        return { embeds: [embed] };
    },
};

// Replies to the owner-only handlers when a non-owner invokes them.
const OWNER_DENIAL = {
    content: 'This command is for the bot owner only.',
    flags: MessageFlags.Ephemeral,
};

function isOwner(interaction) {
    const ownerId = process.env.DISCORD_OWNER_ID;
    return Boolean(ownerId) && interaction.user.id === ownerId;
}

const subHandlers = {
    items: {
        info: handlers.itemsInfo,
    },
    builds: {
        search: handlers.buildsSearch,
        browse: handlers.buildsBrowse,
        mine: handlers.buildsMine,
        send: handlers.buildsSend,
    },
    notify: {
        add: handlers.notifyAdd,
        list: handlers.notifyList,
        remove: handlers.notifyRemove,
    },
};

function plainArgs(options) {
    if (!options) return {};
    return Object.fromEntries(options.map((o) => [o.name, o.value]));
}

export async function handleCommand(interaction, client) {
    const { commandName, options } = interaction;
    const sub = options?.data?.[0];
    const isSub = sub && (sub.type === 1 || sub.type === 2);
    const fn = isSub ? subHandlers[commandName]?.[sub.name] : handlers[commandName];
    if (!fn) {
        await interaction.reply({ content: 'Unknown command. Try `/help`.', flags: MessageFlags.Ephemeral });
        return;
    }
    // options.data for top-level commands (subcommands carry their own array).
    const args = isSub ? plainArgs(sub.options) : plainArgs(options.data);
    const reply = await fn(args, client, interaction);
    // Handlers that already responded (e.g. /builds send) return null.
    if (reply) await interaction.reply(reply);
}

// Autocomplete for option pickers: /items info <name> lists matching item
// names above the input bar; /builds send <build> lists the caller's own
// builds, filtered by what they typed.
//
// Discord gives autocomplete 3 seconds to respond - a slow site fetch past
// that window makes respond() fail with 10062 (Unknown interaction). The
// fetch races a timeout and an empty response is always sent on failure, so
// the picker just shows no options instead of erroring.
const AUTOCOMPLETE_TIMEOUT_MS = 2500;
const autocompleteCache = new Map();
const AUTOCACHE_TTL_MS = 5 * 60 * 1000;

export async function handleAutocomplete(interaction) {
    const sub = interaction.options.getSubcommand(false);
    const focused = interaction.options.getFocused(true);
    if (!focused) return;

    const timeout = () =>
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error('autocomplete timed out')), AUTOCOMPLETE_TIMEOUT_MS)
        );
    const cached = (key, load) => {
        const hit = autocompleteCache.get(key);
        if (hit && Date.now() - hit.at < AUTOCACHE_TTL_MS) return Promise.resolve(hit.value);
        return load().then((value) => {
            autocompleteCache.set(key, { at: Date.now(), value });
            return value;
        });
    };

    try {
        let choices = [];
        if (interaction.commandName === 'items' && sub === 'info' && focused.name === 'name') {
            const query = String(focused.value || '').trim();
            const results = await Promise.race([cached(`items:${query}`, () => searchItems(query, 25)), timeout()]);
            choices = results.results.slice(0, 25).map((r) => ({ name: r.name.slice(0, 100), value: r.name }));
        } else if (interaction.commandName === 'items' && sub === 'info' && focused.name === 'level') {
            // The level picker lists the available masterwork levels of the
            // item already chosen in the name field (levels are exact - the
            // site returns every level the item actually has).
            const itemName = interaction.options.getString('name');
            if (itemName) {
                const { item } = await Promise.race([
                    cached(`itemlevels:${itemName}`, () => getItem(itemName)),
                    timeout(),
                ]);
                const levels = Array.isArray(item?.masterworkLevels) ? item.masterworkLevels : [];
                choices = levels.slice(0, 25).map((lv) => ({ name: `Level ${lv}`, value: Number(lv) }));
            }
        } else if (interaction.commandName === 'builds' && sub === 'send' && focused.name === 'build') {
            const userId = interaction.user.id;
            const { builds } = await Promise.race([cached(`builds:${userId}`, () => getMyBuilds(userId)), timeout()]);
            const query = String(focused.value || '').toLowerCase();
            choices = builds
                .filter((b) => {
                    if (!query) return true;
                    const haystack = [b.name, b.class, b.spec, b.region, b.id].filter(Boolean).join(' ').toLowerCase();
                    return haystack.includes(query);
                })
                .slice(0, 25)
                .map((b) => ({
                    name: (b.name || [b.region, b.class, b.spec].filter(Boolean).join(' · ') || `Build ${b.id}`).slice(
                        0,
                        100
                    ),
                    value: b.id,
                }));
        }
        await interaction.respond(choices);
    } catch (err) {
        console.error('Autocomplete failed:', err.message);
        try {
            await interaction.respond([]);
        } catch (e) {
            // interaction already expired; nothing more to do
        }
    }
}
