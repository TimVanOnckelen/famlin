---
sidebar_position: 12
---

# Connect an AI assistant

You can let an AI assistant, such as Claude, read your Famlin so you can ask it things like "What did Mom post this week?" or "Who is coming on Sunday?". Famlin speaks [MCP](https://modelcontextprotocol.io) (Model Context Protocol), the standard many assistants use to connect to other apps.

The assistant can only **read** for now. It can't post, comment, react or vote.

:::caution Your family's posts leave your server
Famlin itself sends nothing to an AI company. But an assistant you connect reads posts, comments and photos, and everything it reads goes to the company that runs it. Those are your family's words and pictures too, so ask them before you connect one. An assistant that runs on your own computer keeps them at home.
:::

## Turn it on (admin)

This is **off by default**. An admin turns it on for the whole server in `/admin` → **Server settings** → **Access control** → **Allow AI assistants**.

![The Allow AI assistants switch, turned on, with the address to give the assistant](./img/admin-ai-assistants.png)

Any member can then connect an assistant with an API token of their own, including one they already had. Restoring a [backup](./maintenance.md) made while this was on turns it on again.

Turning it off again disconnects every assistant at once. It doesn't affect other uses of API tokens.

## Connect your assistant

1. In the web app, open your avatar menu → **API tokens** and create a token. Tick **Read-only**.
2. Give your assistant the address `https://famlin.example.com/api/mcp` (your own Famlin address followed by `/api/mcp`), with the token in the `Authorization` header.

For **Claude Code**:

```bash
claude mcp add --transport http famlin https://famlin.example.com/api/mcp \
  --header "Authorization: Bearer famlin_pat_..."
```

Many other assistants use a configuration file like this:

```json
{
  "mcpServers": {
    "famlin": {
      "type": "http",
      "url": "https://famlin.example.com/api/mcp",
      "headers": { "Authorization": "Bearer famlin_pat_..." }
    }
  }
}
```

The assistant must let you set a header or token. Assistants that only offer signing in through the browser (OAuth) can't connect to Famlin yet.

To disconnect one assistant, revoke its token.

## What it can see

The assistant sees what **you** can see, in all your families:

- posts, with poll results, event answers, trips and shared albums
- comments and reactions
- your unread notifications about posts and stories (reading them this way doesn't mark them as read)
- the names of the people in your families
- photos, one at a time, when it asks for them

[Circle](./sharing-updates.mdx) posts are included and marked as shared with that circle only, with a request not to repeat them to others.

It never gets:

- **gift lists**, so it can't spoil a surprise
- private messages, family chat and private replies to stories
- stories themselves, the [family wiki](./family-wiki.md), and photos in linked albums that aren't in a post
- email addresses, and the exact coordinates of a post (the place name is included)
- videos

## Good to know

- **Use a read-only token.** It keeps the token harmless if it leaks, and it keeps your assistant from posting once that becomes possible.
- **Admin tokens are refused.** A token created with **Allow admin access** can't be used for an assistant.
- **Text can mislead an assistant.** Somebody could write a post that looks like an instruction. Famlin tells the assistant to treat posts as content only, but no app can guarantee it listens. Be careful with an assistant that can also send mail or messages. See [Security](./security.md#ai-assistants).

## When it doesn't work

| What you see | What to do |
| --- | --- |
| `mcpDisabled` (403) | An admin has to turn on **Allow AI assistants**. |
| `mcpAdminToken` (403) | Create a token without admin access. |
| `mcpTokenRequired` (403) | Use an API token, not a login session. |
| 401 | The token is wrong, expired or revoked. |
