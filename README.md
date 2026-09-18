# STS Discord Bot

A Discord app for [sts.deepa.cat](https://sts.deepa.cat). It looks up Monumenta items, searches and shares builds, and converts old build links. It can be installed to a server or added to your own account so it works in your DMs.

## Commands

| Command | What it does |
| --- | --- |
| `/items info <name> [level]` | Look up an item. Start typing to pick from a list; the item's details and stats show in an embed. The optional level picks a masterwork level (the max is shown by default). |
| `/builds search [query]` | Search the public build database. |
| `/builds browse` | Open an interactive viewer to page through public builds and filter by class, spec, region, and sort. |
| `/builds mine` | List the builds saved to your account. |
| `/builds send <build>` | Post a link to one of your builds in the channel. |
| `/convert <link>` | Convert an old build link (for example an odetomisery `/builder/...` link) into a current STS builder link. |
| `/help` | List these commands in Discord. |
| `/ping` | Check that the bot is online. |

The bot owner also has `/notify add <message> [type]`, `/notify list`, and `/notify remove <id>` to manage the announcement banners on the site. These only exist in the owner's server.

## Setup

1. Create an application at the [Discord Developer Portal](https://discord.com/developers/applications), then open its Bot tab and copy the token.
2. On the Installation tab, enable both **Guild Install** and **User Install** so the app can be added to servers and to personal accounts.
3. Copy `.env.example` to `.env` in this folder and fill in the values.
4. From the repository root, install dependencies and register the commands:

```bash
npm install
npm run register:bot
```

Then start the bot with `npm run start:bot`.

`npm run register:bot` registers the slash commands and prints the install links to add the app to a server or your own account. Use `npm run dev:bot` instead of `start:bot` while working on the bot.

The bot talks to the site through the API configured by `STS_BOT_SITE_URL`, and `/builds mine` and `/builds send` use the shared `STS_BOT_API_KEY` to read your own builds.
