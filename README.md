# STS Discord Bot

A Discord app for [sts.deepa.cat](https://sts.deepa.cat). It looks up Monumenta items, searches and shares builds, converts old build links, manages Runestone decks, and renders Runestone cards. It can be installed to a server or added to your own account so it works in your DMs.

## Commands

| Command | What it does |
| --- | --- |
| `/items info <name> [level]` | Look up an item. Start typing to pick from a list; the item's details and colored stats show in an embed. The optional level picks a masterwork level (the max is shown by default). |
| `/build search [query]` | Search the public build database. Results are private, 5 per page, with a button to post each build publicly. |
| `/build browse` | Open a private interactive viewer to page through public builds and filter by class, spec, region, and sort. |
| `/build mine` | List the builds saved to your account in a private, paged embed. |
| `/build send <public/own> <build>` | Post a link to a public build or one of your own builds in the channel. |
| `/build convert <link> [own]` | Convert an old build link into a current STS build link; `own` saves it to your account. |
| `/deck save <name> <import_string>` | Save a Runestone deck privately to STS. The single Boss card is detected automatically; decks without exactly one Boss are rejected. The response is private to the invoker. |
| `/deck browse` | Open a private, paged viewer of public Runestone decks, with buttons to post a deck publicly. |
| `/deck send <name>` | Post a public or own private Runestone deck in the channel. |
| `/deck decode <import_string>` | Decode an import string into a readable card list, with a button to save it to STS. |
| `/card <name_or_id>` | Render a Runestone card exactly as it appears on the site, with buttons for its alternate art. |
| `/help` | List these commands in Discord. |
| `/ping` | Check that the bot is online. |

## Setup

1. Create an application at the [Discord Developer Portal](https://discord.com/developers/applications), then open its Bot tab and copy the token.
2. On the Installation tab, enable both **Guild Install** and **User Install** so the app can be added to servers and to personal accounts.
3. Copy `.env.example` to `.env` in this folder and fill in the values:
   - `DISCORD_TOKEN` - the bot token from the Discord Developer Portal.
   - `DISCORD_CLIENT_ID` - the application/client ID.
   - `STS_BOT_SITE_URL` - optional; the site the bot talks to. Defaults to `https://sts.deepa.cat`.
   - `STS_BOT_API_KEY` - shared key used for your own builds/decks, conversions, and card rendering.
4. From the repository root, install dependencies and register the commands:

```bash
npm install
npm run register:bot
```

Then start the bot with `npm run start:bot`.

`npm run register:bot` registers the slash commands and prints the install links to add the app to a server or your own account. Use `npm run dev:bot` instead of `start:bot` while working on the bot.

## Source

The source for the bot lives at [JacyKu/sts-discord-bot](https://github.com/JacyKu/sts-discord-bot).
