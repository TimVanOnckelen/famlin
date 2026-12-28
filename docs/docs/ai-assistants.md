---
sidebar_position: 12
---

# Connect an AI assistant

You can let an AI assistant, such as Claude, read your Famlin so you can ask it things like "What did Mom post this week?" or "Who is coming on Sunday?". Famlin speaks [MCP](https://modelcontextprotocol.io) (Model Context Protocol), the standard many assistants use to connect to other apps.

By default the assistant can only **read**. An admin can also let assistants comment, react, vote and write text posts. See [Let it post and react](#let-it-post-and-react).

:::caution Your family's posts leave your server
Famlin itself sends nothing to an AI company. But an assistant you connect reads posts, comments and photos, and everything it reads goes to the company that runs it. Those are your family's words and pictures too, so ask them before you connect one. An assistant that runs on your own computer keeps them at home.
:::

## Turn it on (admin)

This is **off by default**. An admin turns it on for the whole server in `/admin` → **Server settings** → **Access control** → **Allow AI assistants**.

![The Allow AI assistants switch, turned on, above the Let assistants post and react switch, turned off, and the address to give the assistant](./img/admin-ai-assistants.png)

Any member can then connect an assistant with an API token of their own, including one they already had. Restoring a [backup](./maintenance.md) made while this was on turns it on again.

Turning it off again disconnects every assistant at once. It doesn't affect other uses of API tokens.

### Let assistants post and react (admin)

Right below it is a second switch, **Let assistants post and react**. It is also **off by default**, and it only works while **Allow AI assistants** is on.

While it is off, assistants aren't offered any way to write, whatever token they use. The switch doesn't change what a token itself can do: a token that isn't read-only can always write through the ordinary API, for example from a script. Only a **read-only** token makes writing impossible. Turn it on if your family wants to say things like "Tell Grandma I'm coming on Sunday" or "Post that we arrived safely".

Think about it first. An assistant can be misled by what it reads (see [Good to know](#good-to-know)), and with this switch on, a misled assistant could post or answer in a member's name. Turning it off again takes writing away from every assistant at once. They can still read. Restoring a [backup](./maintenance.md) made while this switch was on turns it on again.

## Connect your assistant

1. In the web app, open your avatar menu → **API tokens** and create a token. Tick **Read-only**, unless you want the assistant to [post and react](#let-it-post-and-react).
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

## Let it post and react

Your assistant can write for you when two things are true:

1. An admin has turned on **Let assistants post and react**.
2. The assistant's token is **not** read-only.

Create a separate token just for the assistant. Leave **Read-only** unticked and fill in **Name shown to the family**, for example "Sam's assistant". Everything the assistant does appears under your name. Its posts and comments also say "via" and that name, so your family can see you didn't type them yourself. Reactions, votes and event answers look like your own.

It can:

- comment on a post, or reply to a comment (text only)
- add, change or remove a reaction on a post or a comment
- vote in a poll
- answer an event
- save a post as a favorite, or remove it again
- write a new post in one family: a plain update, a poll or an event (text only)

This also works on [circle](./sharing-updates.mdx) posts you can read, except creating a new post in a circle.

It can't:

- add photos or videos
- create milestones, trips, albums or gift lists
- post to several families at once, or to a circle
- edit or delete anything, including what it wrote itself
- use chat, stories or the family wiki

If the assistant wrote something you don't want, delete it yourself in the app.

There is a limit on how fast it can write: 20 changes a minute for each member, and 5 new posts per 10 minutes. A request that changes nothing, such as setting a reaction that is already there, counts too.

If one of the two things isn't true, the assistant simply doesn't get the tools for writing. It can still read. The same goes for a demo server in read-only mode.

## Good to know

- **Use a read-only token unless you want the assistant to write.** It keeps the token harmless if it leaks, and the assistant can never post with it, even when the admin allows writing.
- **Give a writing assistant its own token.** Don't reuse a token from another script. You can then revoke it without breaking anything else, and its name tells the family who wrote what.
- **Admin tokens are refused.** A token created with **Allow admin access** can't be used for an assistant.
- **Text can mislead an assistant.** Somebody could write a post that looks like an instruction. Famlin tells the assistant to treat posts as content only, and to write only when you ask for it, but no app can guarantee it listens. An assistant that may write could then post, comment or answer an event in your name. It can't edit or delete anything, and you can delete what it wrote in the app. Be careful with an assistant that can also send mail or messages. See [Security](./security.md#ai-assistants).

## When it doesn't work

| What you see | What to do |
| --- | --- |
| `mcpDisabled` (403) | An admin has to turn on **Allow AI assistants**. |
| `mcpAdminToken` (403) | Create a token without admin access. |
| `mcpTokenRequired` (403) | Use an API token, not a login session. |
| 401 | The token is wrong, expired or revoked. |
| The assistant says it can't post or react | An admin has to turn on **Let assistants post and react**, and your token must not be read-only. Reconnect the assistant afterwards, so it sees the new tools. |
| "Too many changes in a short time" or "Too many new posts in a short time" | The assistant wrote too fast: at most 20 changes a minute (requests that change nothing count too) and 5 new posts per 10 minutes, for each member. The message says how many seconds to wait. |
| A date "is in the past" | The assistant tried to create an event or poll with a date that has already passed, often because it doesn't know today's date. Tell it the date and ask again. |
