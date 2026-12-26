// Registers the slash commands for the Discord application, then prints the
// install links. Commands are registered globally; any owner-only commands in
// OWNER_COMMANDS are registered (or cleared) as guild commands for
// DISCORD_GUILD_ID.
//
// Before running:
//   1. Create the application at https://discord.com/developers/applications
//   2. Set DISCORD_TOKEN, DISCORD_CLIENT_ID and DISCORD_GUILD_ID in .env
//      (see .env.example)
//   3. Developer Portal -> Installation: enable BOTH "Guild Install" and
//      "User Install" (so people can add it as a personal app) - commands
//      registered with integration_types [0, 1] require both.
import './env.js';
import { REST, Routes } from 'discord.js';
import { COMMANDS, OWNER_COMMANDS } from './commands.js';

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
if (!token || !clientId) {
    console.error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID (see .env.example) before registering.');
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);

// Global commands - visible everywhere the app is installed. The PUT replaces
// the whole global list, so re-running this also removes old commands.
await rest.put(Routes.applicationCommands(clientId), { body: COMMANDS });
console.log(`Registered ${COMMANDS.length} global command(s) for application ${clientId}`);

// Owner-only commands exist ONLY in the owner's guild. If there are none, an
// explicit empty PUT clears any previously registered owner commands.
const guildId = process.env.DISCORD_GUILD_ID;
if (!guildId) {
    if (OWNER_COMMANDS.length > 0) {
        console.warn(`Skipping ${OWNER_COMMANDS.length} owner command(s): set DISCORD_GUILD_ID to register them.`);
    }
} else if (OWNER_COMMANDS.length > 0) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: OWNER_COMMANDS });
    console.log(`Registered ${OWNER_COMMANDS.length} owner command(s) for guild ${guildId}`);
} else {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: [] });
    console.log(`Cleared guild command(s) for guild ${guildId}`);
}

console.log('\nInstall links:');
console.log(`  Server (add to a server):`);
console.log(`    https://discord.com/oauth2/authorize?client_id=${clientId}&scope=applications.commands`);
console.log(`  User (add to your personal account - works in DMs):`);
console.log(
    `    https://discord.com/oauth2/authorize?client_id=${clientId}&scope=applications.commands&integration_type=1`
);
