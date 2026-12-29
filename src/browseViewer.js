// Interactive builds database viewer: /build browse posts a private embed listing
// public builds with select menus to filter (class, spec, region, sort),
// buttons to page through the results, and a Stop button that ends the
// viewer (the session is dropped and the components are removed, keeping the
// embed). Every other interaction re-fetches the page from the site and
// edits the message in place.
//
// Sessions are kept in memory, keyed by a short id embedded in every
// component's custom id. A restart drops them - clicking a stale message
// then gets an ephemeral "viewer expired" hint instead of a dead click.

import crypto from 'node:crypto';
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
} from 'discord.js';
import { escapeMarkdown } from './markdown.js';
import { SITE_URL, searchBuilds } from './siteApi.js';

export const BROWSE_PREFIX = 'sts-browse';
const ACCENT = 0x33ccff;
const PER_PAGE = 5;
const DATABASE_URL = SITE_URL + '/database';

const REGIONS = ['Valley', 'Isles', 'Ring', 'Darkest Depths', 'Celestial Zenith'];
const SORTS = [
    { value: 'top', label: 'Top' },
    { value: 'new', label: 'Newest' },
];
const SORT_VALUES = new Set(SORTS.map((s) => s.value));

// Class/spec choices come from the site's skills data (same source as the
// builder's class and spec pickers). Cached briefly so a viewer open doesn't
// hit the endpoint on every button press.
const optionsCache = { at: 0, value: null };
const OPTIONS_TTL_MS = 10 * 60 * 1000;

async function filterOptions() {
    if (optionsCache.value && Date.now() - optionsCache.at < OPTIONS_TTL_MS) return optionsCache.value;
    let data = null;
    try {
        const res = await fetch(SITE_URL + '/api/v2/skills', { signal: AbortSignal.timeout(8000) });
        data = res.ok ? await res.json() : null;
    } catch (e) {
        data = null;
    }
    const classes = Array.isArray(data?.classes)
        ? data.classes
              .map((c) => String(c.className || '').trim())
              .filter(Boolean)
              .sort((a, b) => a.localeCompare(b))
        : [];
    const specs = Array.isArray(data?.classes)
        ? [
              ...new Set(
                  data.classes.flatMap((c) =>
                      Array.isArray(c.specs) ? c.specs.map((s) => String(s.specName || '').trim()).filter(Boolean) : []
                  )
              ),
          ].sort((a, b) => a.localeCompare(b))
        : [];
    const value = { classes, specs };
    optionsCache.at = Date.now();
    optionsCache.value = value;
    return value;
}

const sessions = new Map(); // sid -> { state, messageId, channelId, at }

function newSessionId() {
    return crypto.randomBytes(6).toString('hex');
}

function defaultState() {
    return { class: null, spec: null, region: null, sort: 'top', page: 1 };
}

function capitalize(value) {
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function filterLabel(state) {
    const parts = [];
    if (state.class) parts.push(`Class ${capitalize(state.class)}`);
    if (state.spec) parts.push(`Spec ${state.spec}`);
    if (state.region) parts.push(`Region ${state.region}`);
    if (state.sort && state.sort !== 'top')
        parts.push(`Sort: ${SORTS.find((s) => s.value === state.sort)?.label || state.sort}`);
    return parts.length > 0 ? parts.join(' · ') : null;
}

// One embed line per build. Names can be long, so the Discord preview embeds
// keep names as hyperlinks and the meta stays short.
function buildLine(index, build) {
    const meta = [build.class, build.spec, build.region].filter(Boolean).map(capitalize).join(' · ');
    const title = escapeMarkdown(build.name || meta || 'Untitled build');
    const tail = meta || '-';
    return `${index}. [${title}](${SITE_URL}${build.url}) - ${tail}`;
}

async function fetchPage(state) {
    const params = {
        page: String(state.page),
        limit: String(PER_PAGE),
        sort: SORT_VALUES.has(state.sort) ? state.sort : 'top',
    };
    if (state.class) params.class = state.class;
    if (state.spec) params.spec = state.spec;
    if (state.region) params.region = state.region;
    return searchBuilds(params);
}

function selectRow(...menus) {
    const row = new ActionRowBuilder();
    for (const menu of menus) row.addComponents(menu);
    return row;
}

// One select per action row: Discord's layout rejects a row whose children
// exceed its width (selects are full-width, so two selects in one row fail
// with COMPONENT_LAYOUT_WIDTH_EXCEEDED).
function filterMenus(sid, state, options, builds = [], hasMore = false) {
    const classMenu = new StringSelectMenuBuilder()
        .setCustomId(`${BROWSE_PREFIX}:${sid}:class`)
        .setPlaceholder('Class: Any')
        .setMinValues(0)
        .setMaxValues(1)
        .addOptions(
            [
                { label: 'Any class', value: 'any' },
                ...options.classes.map((c) => ({ label: capitalize(c), value: c })),
            ].map((o) => ({ ...o, default: state.class === o.value }))
        );
    const specMenu = new StringSelectMenuBuilder()
        .setCustomId(`${BROWSE_PREFIX}:${sid}:spec`)
        .setPlaceholder('Spec: Any')
        .setMinValues(0)
        .setMaxValues(1)
        .addOptions(
            [{ label: 'Any spec', value: 'any' }, ...options.specs.map((s) => ({ label: s, value: s }))].map((o) => ({
                ...o,
                default: state.spec === o.value,
            }))
        );
    const regionMenu = new StringSelectMenuBuilder()
        .setCustomId(`${BROWSE_PREFIX}:${sid}:region`)
        .setPlaceholder('Region: Any')
        .setMinValues(0)
        .setMaxValues(1)
        .addOptions(
            [{ label: 'Any region', value: 'any' }, ...REGIONS.map((r) => ({ label: r, value: r }))].map((o) => ({
                ...o,
                default: state.region === o.value,
            }))
        );
    const rows = [selectRow(classMenu), selectRow(specMenu), selectRow(regionMenu)];
    if (builds.length > 0) {
        const sendRow = new ActionRowBuilder();
        const startIndex = (Math.max(1, Number(state.page) || 1) - 1) * PER_PAGE;
        builds.slice(0, 5).forEach((build, index) => {
            sendRow.addComponents(
                new ButtonBuilder()
                    .setCustomId(`sts-build-send:public:${build.id}`)
                    .setLabel(`Send #${startIndex + index + 1}`)
                    .setStyle(ButtonStyle.Secondary)
            );
        });
        rows.push(sendRow);
    }
    const sortLabel = SORTS.find((s) => s.value === state.sort)?.label || 'Top';
    rows.push(
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`${BROWSE_PREFIX}:${sid}:prev`)
                .setLabel('◀ Previous')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(state.page <= 1),
            new ButtonBuilder()
                .setCustomId(`${BROWSE_PREFIX}:${sid}:next`)
                .setLabel('Next ▶')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(!hasMore),
            new ButtonBuilder()
                .setCustomId(`${BROWSE_PREFIX}:${sid}:sorttoggle`)
                .setLabel(`Sort: ${sortLabel}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(`${BROWSE_PREFIX}:${sid}:reset`)
                .setLabel('Reset')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(`${BROWSE_PREFIX}:${sid}:stop`)
                .setLabel('Stop')
                .setStyle(ButtonStyle.Danger)
        )
    );
    return rows;
}

function buildEmbed(state, result) {
    const { builds, hasMore } = result;
    const lines = builds.map((b, i) => buildLine((state.page - 1) * PER_PAGE + i + 1, b));
    const embed = new EmbedBuilder()
        .setTitle('Public builds database')
        .setColor(ACCENT)
        .setURL(DATABASE_URL)
        .setDescription(lines.length > 0 ? lines.join('\n').slice(0, 4000) : 'No public builds match those filters.');
    const filterLine = filterLabel(state);
    if (filterLine) embed.addFields({ name: 'Filters', value: filterLine });
    embed.setFooter({
        text: `Page ${state.page}${hasMore ? '+' : ''} · ${PER_PAGE} per page · use \`/build send\` to post one publicly`,
    });
    return embed;
}

export async function handleBrowseStart(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const sid = newSessionId();
    const state = defaultState();
    let options;
    try {
        options = await filterOptions();
    } catch (e) {
        options = { classes: [], specs: [] };
    }
    let result;
    try {
        result = await fetchPage(state);
    } catch (err) {
        await interaction.editReply({
            content: 'The site is unreachable right now. Try again later.',
        });
        return;
    }
    sessions.set(sid, {
        state,
        messageId: null,
        channelId: interaction.channelId,
        userId: interaction.user.id,
        at: Date.now(),
    });
    await interaction.editReply({
        embeds: [buildEmbed(state, result)],
        components: filterMenus(sid, state, options, result.builds, Boolean(result.hasMore)),
    });
    const message = await interaction.fetchReply();
    const session = sessions.get(sid);
    if (session) session.messageId = message.id;
}

// Component handler for the viewer's selects and buttons. Returns when the
// interaction has been answered (update or ephemeral stale-message reply).
export async function handleBrowseComponent(interaction) {
    const parts = String(interaction.customId).split(':');
    if (parts.length !== 3 || parts[0] !== BROWSE_PREFIX) return;
    const sid = parts[1];
    const action = parts[2];
    const session = sessions.get(sid);
    if (
        !session ||
        (session.messageId && interaction.message && interaction.message.id !== session.messageId) ||
        (session.userId && interaction.user.id !== session.userId)
    ) {
        await interaction.reply({
            content: 'This viewer is no longer active - run `/build browse` again.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    session.at = Date.now();
    const state = { ...session.state };

    // Selects carry min 0 / max 1 values; "any" means the filter is cleared.
    const raw = interaction.values?.[0];
    if (action === 'class' || action === 'spec' || action === 'region' || action === 'sort') {
        const value = raw && raw !== 'any' ? raw : null;
        if (action === 'sort') state.sort = value || 'top';
        else state[action] = value;
        state.page = 1;
    } else if (action === 'sorttoggle') {
        state.sort = state.sort === 'top' ? 'new' : 'top';
        state.page = 1;
    } else if (action === 'prev') {
        state.page = Math.max(1, state.page - 1);
    } else if (action === 'next') {
        state.page += 1;
    } else if (action === 'reset') {
        Object.assign(state, defaultState());
    } else if (action === 'stop') {
        // End the viewer: drop the session and remove the components, but
        // keep the embed itself as a record of what was being looked at.
        sessions.delete(sid);
        await interaction.update({ components: [] }).catch(() => {});
        return;
    } else {
        await interaction.reply({
            content: 'That button is not part of the viewer anymore - run `/build browse` again.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    let result;
    try {
        result = await fetchPage(state);
    } catch (err) {
        await interaction.reply({
            content: 'The site is unreachable right now.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    // Clamp "next" when the fetched page came back empty (end of results).
    if (action === 'next' && result.builds.length === 0 && state.page > 1) {
        state.page -= 1;
        try {
            result = await fetchPage(state);
        } catch (err) {
            await interaction.reply({
                content: 'The site is unreachable right now.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }
    }
    session.state = state;
    const options = await filterOptions();
    const rows = filterMenus(sid, state, options, result.builds, Boolean(result.hasMore));
    await interaction.update({ embeds: [buildEmbed(state, result)], components: rows });
}

// Drop sessions that have not been touched for a while so a forgotten
// viewer doesn't pin its state (and options) in memory forever.
export function pruneSessions(maxAgeMs = 60 * 60 * 1000) {
    const now = Date.now();
    for (const [sid, session] of sessions) {
        if (now - session.at > maxAgeMs) sessions.delete(sid);
    }
}
