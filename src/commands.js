import { EmbedBuilder, MessageFlags } from 'discord.js';
import { handleBrowseStart } from './browseViewer.js';
import { escapeMarkdown } from './markdown.js';
import {
    SITE_URL,
    searchItems,
    getItem,
    searchBuilds,
    getMyBuilds,
    fetchTexture,
    postNotification,
    deleteNotification,
    getNotifications,
    convertBuild,
    saveBuild,
    convertOwnedBuild,
    fetchRunestoneCards,
} from './siteApi.js';
import {
    startBuildSearch,
    startBuildMine,
    startDeckBrowse,
    sendDeckCommand,
    saveDeckFromImport,
    buildDeckDecodeReply,
    startCard,
    autocompletePublicDecks,
    autocompleteOwnDecks,
    resolveDeckQueryForAutocomplete,
} from './views.js';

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
        name: 'build',
        description: 'Share, search and convert Monumenta builds',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 1,
                name: 'search',
                description: 'Search the public build database (private results)',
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
                description: 'Send a public build or one of your builds into the chat',
                options: [
                    {
                        type: 3,
                        name: 'source',
                        description: 'Public builds or your own builds',
                        required: true,
                        choices: [
                            { name: 'Public build', value: 'public' },
                            { name: 'My own build', value: 'own' },
                        ],
                    },
                    {
                        type: 3,
                        name: 'build',
                        description: 'Pick a build (start typing to search)',
                        required: true,
                        autocomplete: true,
                    },
                ],
            },
            {
                type: 1,
                name: 'convert',
                description: 'Convert an old build link into a current STS build link',
                options: [
                    {
                        type: 3,
                        name: 'link',
                        description: 'Old build link or token (e.g. odetomisery /builder/... or /b/...)',
                        required: true,
                        max_length: 6000,
                    },
                    {
                        type: 5,
                        name: 'own',
                        description: 'Assign the converted build to your Discord account',
                        required: false,
                    },
                ],
            },
        ],
    },
    {
        name: 'deck',
        description: 'Save, browse, send and decode Runestone decks',
        integration_types: [0, 1],
        contexts: [0, 1, 2],
        options: [
            {
                type: 1,
                name: 'save',
                description: 'Save a Runestone import string as a private STS deck',
                options: [
                    {
                        type: 3,
                        name: 'name',
                        description: 'Name for the deck',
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
                ],
            },
            {
                type: 1,
                name: 'browse',
                description: 'Browse the public Runestone deck database',
            },
            {
                type: 1,
                name: 'send',
                description: 'Send a public deck or one of your private decks',
                options: [
                    {
                        type: 3,
                        name: 'name',
                        description: 'Pick a deck (start typing to search)',
                        required: true,
                        autocomplete: true,
                    },
                ],
            },
            {
                type: 1,
                name: 'decode',
                description: 'Decode a Runestone deck import string',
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
                description: 'Pick a card (start typing to search)',
                required: true,
                autocomplete: true,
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

// Discord ANSI colours are the classic 16-colour terminal palette. Map the
// exact API hex colours to the nearest entry so item stats keep their in-game
// colour inside ```ansi code blocks. Discord now supports 24-bit RGB ANSI
// foreground colours (`\u001b[38;2;R;G;Bm`), so the exact API/site hex colour
// can be emitted instead of being approximated by the old 16-colour palette.
function hexToRgb(hex) {
    if (typeof hex !== 'string') return null;
    const match = hex.trim().match(/^#?([0-9a-f]{6})$/i);
    if (!match) return null;
    const n = parseInt(match[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexToAnsi(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return null;
    return `\u001b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
}

function statColorFor(item, name, format, value) {
    const apiColor = item?.statColors?.[name];
    if (typeof apiColor === 'string' && hexToRgb(apiColor)) return apiColor;
    if (format === 'curse' || Number(value) < 0) return '#ff5555';
    if (format === 'enchant') return '#aaaaaa';
    if (format === 'base') return '#00aa00';
    if (name === 'armor' || name === 'agility') return '#33ccff';
    return '#5555ff';
}

function statEntries(item) {
    if (!item || !item.stats) return [];
    const entries = [];
    for (const [name, v] of Object.entries(item.stats)) {
        const value = typeof v === 'object' && v !== null && 'value' in v ? v.value : v;
        const line = formatStat(name, value);
        if (line === null) continue;
        const format = inferStatFormat(name, value);
        const color = statColorFor(item, name, format, value);
        entries.push({ name, line, format, value, color });
    }
    entries.sort((a, b) => {
        const rankDiff = statRank(a.format) - statRank(b.format);
        if (rankDiff !== 0) return rankDiff;
        return a.name.localeCompare(b.name);
    });
    return entries;
}

function statLines(item) {
    return statEntries(item).map((e) => e.line);
}

function ansiStatLines(item) {
    return statEntries(item).map((e) => {
        const ansi = hexToAnsi(e.color);
        return ansi ? `${ansi}${e.line}\u001b[0m` : e.line;
    });
}

// Exported for tests.
export { formatStat, statLines, ansiStatLines, hexToAnsi, tierColor };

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
        const stats = ansiStatLines(item).slice(0, 18);
        if (stats.length > 0) {
            embed.addFields({ name: 'Stats', value: '```ansi\n' + stats.join('\n').slice(0, 1000) + '\n```' });
        }
        if (texture) {
            embed.setThumbnail(`attachment://texture.${ext}`);
            return { embeds: [embed], files: [{ attachment: texture.buffer, name: `texture.${ext}` }] };
        }
        return { embeds: [embed] };
    },

    async buildSearch({ query }, _client, interaction) {
        await startBuildSearch(interaction, query);
        return null;
    },

    async buildBrowse(_args, _client, interaction) {
        await handleBrowseStart(interaction);
        return null; // handled (replied) above
    },

    async buildMine(_args, _client, interaction) {
        await startBuildMine(interaction);
        return null;
    },

    async buildSend({ source, build }, _client, interaction) {
        await interaction.deferReply();
        try {
            const buildData = await getBuildCard(build, source === 'own' ? interaction.user.id : undefined);
            await interaction.editReply({ content: buildLink(buildData) });
        } catch (err) {
            await interaction.editReply({ content: `Could not send that build: ${err.message}` }).catch(() => {});
        }
        return null; // handled (replied) above - nothing for handleCommand to send
    },

    async buildConvert({ link, own }, _client, interaction) {
        if (own) {
            const converted = await convertOwnedBuild(link, interaction.user.id);
            return {
                content: `Your converted build is now saved to your account: ${SITE_URL}${converted.url}`,
                flags: MessageFlags.Ephemeral,
            };
        }
        // Site converts through the same decode/encode pair as the builder's
        // import bar; raw tokens are saved so the reply is a short /b/<id> link.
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
                        { name: '/build search <query?>', value: 'Search the public build database privately; page through results and send a build publicly with its button.' },
                        {
                            name: '/build browse',
                            value: 'Open the private interactive build viewer: page through and filter public builds by class, spec, region and sort.',
                        },
                        { name: '/build mine', value: 'Privately list your own builds with links and send buttons.' },
                        {
                            name: '/build send <public|own> <build>',
                            value: 'Pick a public build or one of your own builds via autocomplete and send it publicly.',
                        },
                        {
                            name: '/build convert <link> [own]',
                            value: 'Convert an old build link into a current STS link; set own to save it to your Discord account.',
                        },
                        {
                            name: '/deck save <name> <import_string>',
                            value: 'Save a Runestone import string as a private STS deck. The Boss is detected automatically.',
                        },
                        { name: '/deck browse', value: 'Privately browse public Runestone decks with send buttons.' },
                        { name: '/deck send <name>', value: 'Send a public deck or one of your private decks via autocomplete.' },
                        {
                            name: '/deck decode <import_string>',
                            value: 'Decode a Runestone import string into a card list with a button to save it to STS.',
                        },
                        {
                            name: '/card <name_or_id>',
                            value: 'Render a Runestone card image exactly like the site, with buttons for alternative art.',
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

    async deckSave({ name, import_string }, _client, interaction) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await saveDeckFromImport(name, import_string, interaction.user.id);
        if (!result.ok) {
            await interaction.editReply({ content: result.error });
            return null;
        }
        await interaction.editReply({ embeds: [result.embed] });
        return null;
    },

    async deckBrowse(_args, _client, interaction) {
        await startDeckBrowse(interaction);
        return null;
    },

    async deckSend({ name }, _client, interaction) {
        await sendDeckCommand(interaction, name);
        return null;
    },

    async deckDecode({ import_string }) {
        return buildDeckDecodeReply(import_string);
    },

    async card({ name_or_id }, _client, interaction) {
        return startCard(interaction, name_or_id);
    },};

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
    build: {
        search: handlers.buildSearch,
        browse: handlers.buildBrowse,
        mine: handlers.buildMine,
        send: handlers.buildSend,
        convert: handlers.buildConvert,
    },
    deck: {
        save: handlers.deckSave,
        browse: handlers.deckBrowse,
        send: handlers.deckSend,
        decode: handlers.deckDecode,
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
    // Handlers that already responded (e.g. /build send) return null.
    if (reply) await interaction.reply(reply);
}

// Autocomplete for option pickers: /items info <name> lists matching item
// names above the input bar; /build send lists public builds or the caller's
// own builds depending on the selected source.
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
        } else if (interaction.commandName === 'build' && sub === 'send' && focused.name === 'build') {
            const userId = interaction.user.id;
            const query = String(focused.value || '').trim();
            const source = interaction.options.getString('source') || 'public';
            if (source === 'own') {
                const { builds } = await Promise.race([cached(`builds:${userId}`, () => getMyBuilds(userId)), timeout()]);
                const lower = query.toLowerCase();
                choices = builds
                    .filter((b) => {
                        if (!lower) return true;
                        const haystack = [b.name, b.class, b.spec, b.region, b.id].filter(Boolean).join(' ').toLowerCase();
                        return haystack.includes(lower);
                    })
                    .slice(0, 25)
                    .map((b) => ({
                        name: (b.name || [b.region, b.class, b.spec].filter(Boolean).join(' · ') || `Build ${b.id}`).slice(
                            0,
                            100
                        ),
                        value: b.id,
                    }));
            } else {
                const { builds } = await Promise.race([
                    cached(`publicbuilds:${query.toLowerCase()}`, () =>
                        searchBuilds({ ...(query ? { q: query } : {}), page: '1', limit: '25', sort: 'top' })
                    ),
                    timeout(),
                ]);
                choices = (builds || []).slice(0, 25).map((b) => {
                    const meta = [b.class, b.spec, b.region].filter(Boolean).join(' · ');
                    const label = [b.name || meta || `Build ${b.id}`, (b.power ? 'Power ' + b.power : null)].filter(Boolean).join(' · ');
                    return { name: label.slice(0, 100), value: b.id };
                });
            }
        } else if (interaction.commandName === 'deck' && sub === 'send' && focused.name === 'name') {
            const userId = interaction.user.id;
            const query = String(focused.value || '').trim();
            choices = await Promise.race([
                cached(`decks:${userId}:${query.toLowerCase()}`, () => resolveDeckQueryForAutocomplete(query, userId)),
                timeout(),
            ]);
            choices = (choices || []).slice(0, 25);
        } else if (interaction.commandName === 'card' && focused.name === 'name_or_id') {
            const query = String(focused.value || '').trim().toLowerCase();
            const { cards } = await Promise.race([
                cached('runestone-cards', () => fetchRunestoneCards()),
                timeout(),
            ]);
            choices = (cards || [])
                .filter((card) => {
                    if (!query) return true;
                    const haystack = [card.name, card.id, card.tierRaw || card.tier, card.type, card.rarity]
                        .filter(Boolean)
                        .join(' ')
                        .toLowerCase();
                    return haystack.includes(query);
                })
                .slice(0, 25)
                .map((card) => ({
                    name: `${card.name} (#${card.id})`.slice(0, 100),
                    value: String(card.id),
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
