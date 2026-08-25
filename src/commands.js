import { EmbedBuilder, MessageFlags } from 'discord.js';
import { SITE_URL, searchItems, getItem, getBuildCard, searchBuilds, getMyBuilds, fetchTexture } from './siteApi.js';

const ACCENT = 0x33ccff;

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

// snake_case -> "Title Case", with _percent turned into %.
function humanizeStat(stat) {
    return String(stat)
        .replace(/_percent$/, '%')
        .split('_')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
}

function statLines(item) {
    if (!item || !item.stats) return [];
    return Object.entries(item.stats)
        .map(([stat, v]) => {
            const value = typeof v === 'object' && v !== null && 'value' in v ? v.value : v;
            if (value === undefined || value === null) return null;
            const sign = typeof value === 'number' && value > 0 ? '+' : '';
            return `${sign}${value} ${humanizeStat(stat)}`;
        })
        .filter(Boolean);
}

// Render a build as a plain Discord link with its name hyperlinked (the
// site's page does the previewing via its OpenGraph tags).
function buildLink(build) {
    const name = build.name || [build.region, build.class, build.spec].filter(Boolean).join(' · ') || 'Untitled build';
    return `[${name}](${SITE_URL}${build.url})`;
}

const handlers = {
    async itemsInfo({ name }) {
        const { item } = await getItem(name);
        if (!item) {
            return {
                content: `No item named "${name}" found. Try /items info and pick from the list.`,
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
            .setColor(ACCENT)
            .addFields(
                { name: 'Type', value: item.type || '-', inline: true },
                { name: 'Tier', value: item.tier || '-', inline: true },
                { name: 'Location', value: item.location || '-', inline: true },
                { name: 'Base Item', value: item.base_item || '-', inline: true }
            );
        if (Number(item.masterwork) > 0) {
            embed.addFields({ name: 'Masterwork', value: `Level ${item.masterwork}`, inline: true });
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
            return `[${b.name || 'Untitled build'}](${SITE_URL}${b.url}) - ${meta || '-'}${power}${favs}`;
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
            const label = b.name || meta || 'Untitled build';
            const status = b.isPublic ? 'public' : 'private';
            return `${i + 1}. **${label}** - ${status}${b.power ? ` · Power ${b.power}` : ''}`;
        });
        const more = builds.length > lines.length ? `\n...and ${builds.length - lines.length} more` : '';
        return {
            content: `Your builds (${builds.length}):\n${lines.join('\n')}${more}\n\nSend one with **/builds send** - it lists your builds right above the input bar as you type.`,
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
                            name: '/items info <name>',
                            value: 'Pick an item (auto-lists above the input bar) and see its details.',
                        },
                        { name: '/builds search <query?>', value: 'Search the public build database.' },
                        { name: '/builds mine', value: 'List your own builds.' },
                        {
                            name: '/builds send <build>',
                            value: 'Pick one of your builds (auto-lists above the input bar) and send its link.',
                        },
                        { name: '/ping', value: 'Check the bot is online.' }
                    ),
            ],
        };
    },

    async ping(_args, client) {
        return { content: `Pong! Gateway latency: ${client.ws.ping}ms`, flags: MessageFlags.Ephemeral };
    },
};

const subHandlers = {
    items: {
        info: handlers.itemsInfo,
    },
    builds: {
        search: handlers.buildsSearch,
        mine: handlers.buildsMine,
        send: handlers.buildsSend,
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
        await interaction.reply({ content: 'Unknown command. Try /help.', flags: MessageFlags.Ephemeral });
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
export async function handleAutocomplete(interaction) {
    const sub = interaction.options.getSubcommand(false);
    const focused = interaction.options.getFocused(true);
    if (!focused) return;

    if (interaction.commandName === 'items' && sub === 'info' && focused.name === 'name') {
        const query = String(focused.value || '').trim();
        const { results } = await searchItems(query, 25);
        await interaction.respond(results.slice(0, 25).map((r) => ({ name: r.name.slice(0, 100), value: r.name })));
        return;
    }

    if (interaction.commandName === 'builds' && sub === 'send' && focused.name === 'build') {
        const { builds } = await getMyBuilds(interaction.user.id);
        const query = String(focused.value || '').toLowerCase();
        const choices = builds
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
        await interaction.respond(choices);
    }
}
