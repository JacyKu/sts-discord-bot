// STS Discord bot: connects to the STS site API and answers slash commands.
// Works as a user-installed personal app (no server membership needed) or as
// a server app - see the install links printed by `npm run register`.
import './env.js';
import { ActivityType, Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { handleCommand, handleAutocomplete } from './commands.js';
import { handleBrowseComponent, pruneSessions } from './browseViewer.js';

const token = process.env.DISCORD_TOKEN;
if (!token) {
    console.error('Set DISCORD_TOKEN (see .env.example) before starting the bot.');
    process.exit(1);
}

// Only interactions are handled, so no privileged intents are required.
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (c) => {
    console.log(`Logged in as ${c.user.tag} (${c.user.id})`);
    c.user.setActivity('Everyone wants to be my enemy', { type: ActivityType.Custom });
    // Forget inactive viewer sessions once an hour even if no interactions
    // arrive to trigger the sweep.
    setInterval(() => pruneSessions(), 60 * 60 * 1000);
});

client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand() && !interaction.isAutocomplete() && !interaction.isMessageComponent()) return;
    try {
        // Interactive viewers (/builds browse) keep their state in memory;
        // sweep stale ones whenever anything comes in.
        pruneSessions();
        if (interaction.isAutocomplete()) {
            await handleAutocomplete(interaction);
        } else if (interaction.isMessageComponent()) {
            await handleBrowseComponent(interaction);
        } else {
            await handleCommand(interaction, client);
        }
    } catch (err) {
        console.error('Command failed:', err);
        // Surface the underlying error (e.g. "build is not public") so the
        // user knows what went wrong; the generic text stays as a fallback.
        const message = {
            content: err && err.message ? `Error: ${err.message}` : 'Something went wrong. Try again later.',
            flags: MessageFlags.Ephemeral,
        };
        try {
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(message);
            } else {
                await interaction.reply(message);
            }
        } catch (e) {
            // interaction already expired
        }
    }
});

client.login(token);
