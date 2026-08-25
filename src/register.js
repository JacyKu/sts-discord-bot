// Registers the global slash commands for the Discord application, then
// prints the install links.
//
// Before running:
//   1. Create the application at https://discord.com/developers/applications
//   2. Set DISCORD_TOKEN and DISCORD_CLIENT_ID in .env (see .env.example)
//   3. Developer Portal -> Installation: enable BOTH "Guild Install" and
//      "User Install" (so people can add it as a personal app) - commands
//      registered with integration_types [0, 1] require both.
import './env.js';
import { REST, Routes } from 'discord.js';
import { COMMANDS } from './commands.js';

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
if (!token || !clientId) {
    console.error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID (see .env.example) before registering.');
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);
await rest.put(Routes.applicationCommands(clientId), { body: COMMANDS });
console.log(`Registered ${COMMANDS.length} global command(s) for application ${clientId}`);

console.log('\nInstall links:');
console.log(`  Server (add to a server):`);
console.log(`    https://discord.com/oauth2/authorize?client_id=${clientId}&scope=applications.commands`);
console.log(`  User (add to your personal account - works in DMs):`);
console.log(
    `    https://discord.com/oauth2/authorize?client_id=${clientId}&scope=applications.commands&integration_type=1`
);
