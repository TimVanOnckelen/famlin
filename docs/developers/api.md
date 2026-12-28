---
sidebar_position: 3
---

# Using the API

Every Famlin server exposes a REST API under `/api` — the same API the mobile and web apps use. With a **personal access token** you can build your own integrations on top of your family's server: a digital photo frame that shows the latest posts, a script that posts a daily photo, a home-dashboard widget with unread notifications, and so on.

This page covers authentication and the conventions shared by every endpoint. The endpoints themselves are documented per-operation — with schemas, examples, and a try-it-out panel — in the **[API reference](./api-reference/famlin-api)**.

The base URL is your own deployment, e.g. `https://famlin.example.com`. The examples below assume:

```bash
export FAMLIN_URL="https://famlin.example.com"
export FAMLIN_TOKEN="famlin_pat_..."
```

## Authentication

### Personal access tokens (recommended)

Create a token in the **web app**: open your avatar menu (top right) → **API tokens** → give it a name, optionally an expiry, and click **Create token**. The secret (`famlin_pat_...`) is shown **once** — copy it immediately; only a SHA-256 hash is stored on the server.

Send it as a standard bearer token on every request:

```bash
curl -H "Authorization: Bearer $FAMLIN_TOKEN" "$FAMLIN_URL/api/auth/me"
```

Things to know:

- A token **acts as you**: it can read and write exactly what your account can (your groups, your posts, your favorites). Treat it like a password.
- A token has **no admin rights by default**, even when you are an admin: it then acts as an ordinary member, so `/api/admin` returns `403` and it cannot moderate other people's content. An admin can tick **Allow admin access** when creating a token (`adminAccess: true`) for a script that really needs it, such as a scheduled export. Tokens created before this option existed keep the rights they had.
- A token can be **read-only** (tick **Read-only**, `readOnly: true`): it reads everything you can, but every request other than `GET` or `HEAD` returns `403` with `code: "readOnlyToken"`. Use this for anything that only displays content, and for an AI assistant you don't want posting for you.
- Posts and comments made with a token are **labelled for the family**: "via *name*", using the optional **Name shown to the family** (`publicName`, at most 50 characters), or "via an integration" without one. The token's own name stays private to you. In the API the label is the `via` field on posts and comments: `{ "name": "Family assistant" }`, `{ "name": null }` for a token without a public name, or `null` when a member wrote it themselves. It is set at creation, so editing an existing post or comment with a token doesn't add it, and it stays after the token is revoked. Anything posted before this feature existed has no label.
- Both options are chosen when you create the token and can't be changed afterwards; create a new token instead.
- Tokens are **revocable at any time** from the same web UI (or [`DELETE /api/api-tokens/:id`](./api-reference/revoke-api-token)); revocation takes effect immediately.
- An optional expiry (set at creation) makes the token stop working after that date.
- Changing your password does **not** invalidate personal access tokens — it signs out app sessions but deliberately keeps integrations running. Revoke tokens explicitly.
- A request authenticated with a token **cannot create new tokens** (`403`) — a leaked token can't mint replacements for itself and outlive revocation. Token creation always requires an interactive login session.
- Token management is web-only by design; the mobile app has no token screen.

### AI assistants (MCP)

When an admin has turned on **Allow AI assistants**, the server also speaks [MCP](https://modelcontextprotocol.io) at `POST /api/mcp` (Streamable HTTP, stateless, JSON responses), so an MCP client can discover typed tools instead of calling REST. It takes the same bearer token, but only an API token without admin access: anything else gets a `403` with `code` `mcpDisabled`, `mcpTokenRequired` or `mcpAdminToken`. A read-only token works. By default every tool only reads. When an admin has also turned on **Let assistants post and react** (`mcpWriteEnabled`) and the token is not read-only, `tools/list` adds tools that write as the token's owner: `add_comment`, `set_reaction`, `vote_poll`, `rsvp_event`, `set_favorite` and `create_post` (a text-only update, poll or event in one family). Posts and comments they create carry the usual `via` label. The write tools have their own limits per member: 20 calls a minute, counting calls that change nothing, and 5 new posts per 10 minutes. Past either one a tool answers with an error that says how many seconds to wait. `create_post` refuses an event or poll date in the past, and `me` returns the server's current time as `now`. The overall limit is 120 requests per minute per member, and the REST calls a tool makes count towards the ordinary limit of your address.

Tools: `me`, `list_families`, `list_posts`, `get_post`, `list_comments`, `search_posts`, `on_this_day`, `unread_notifications` and `view_photo`. All of them only read; the write tools are listed above. Setup and what is left out: [Connect an AI assistant](/docs/ai-assistants).

### Session tokens

Alternatively, [`POST /api/auth/login`](./api-reference/login) with your email and password returns a JWT valid for 30 days — this is what the apps themselves use. It's fine for quick experiments, but for anything long-lived prefer a personal access token: session tokens expire, and all of them are invalidated whenever you change your password.

```bash
curl -X POST "$FAMLIN_URL/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email": "you@example.com", "password": "..."}'
# → { "token": "eyJ...", "user": { ... } }
```

Both token kinds are sent the same way (`Authorization: Bearer <token>`), and every endpoint works identically with either.

### Media tokens (reading photos and videos)

Files under `/uploads/*` and the Immich proxy under `/api/immich/assets/*` are auth-gated. You can read them with your normal `Authorization` header (personal access tokens work), but for contexts that can't send headers — an `<img>` tag, a video player — request a narrow-scope **media token** via [`GET /api/uploads/media-token`](./api-reference/get-media-token) and append it as a query parameter:

```bash
curl -H "Authorization: Bearer $FAMLIN_TOKEN" "$FAMLIN_URL/api/uploads/media-token"
# → { "token": "eyJ..." }

# then:
#   $FAMLIN_URL/uploads/<file>.jpg?token=<media token>
```

Media tokens are valid for 7 days, can only read media (they are not a session credential), and are safe-ish to embed in URLs — that's exactly why they exist, so the full credential never lands in access logs.

## Conventions

**Requests and responses are JSON** (`Content-Type: application/json`), except file uploads (multipart) and media downloads. IDs are opaque strings (cuid). Timestamps are ISO 8601 in UTC, e.g. `"2026-07-08T09:00:00.000Z"`.

**Errors** always have the shape `{ "error": "<message>" }`. Validation failures (400) add a `details` object describing the offending fields. Error messages are translated: send `Accept-Language: nl` for Dutch, `Accept-Language: zh` for Simplified Chinese `Accept-Language: pt-PT` for European Portuguese `Accept-Language: fr` for French or `Accept-Language: es` for Spanish (default English; any other `pt` variant also gets European Portuguese).

| Status | Meaning |
| --- | --- |
| `400` | Invalid body/query (see `details`) or a domain rule violation |
| `401` | Missing, invalid, expired, or revoked credential |
| `403` | Authenticated, but not allowed — usually: not a member of that group, or a [read-only token](#personal-access-tokens-recommended) making a change |
| `404` | Resource doesn't exist (or is deliberately indistinguishable from one you can't see) |
| `413` | Uploaded file too large |
| `429` | Rate limited |

**Rate limits:** 300 requests/minute per IP overall; `POST /api/uploads` is additionally limited to 60 uploads per 10 minutes, login/setup/OIDC/password-change/invite-registration endpoints to 10 attempts per 15 minutes, and the invite-preview endpoint (`GET /api/invites/{token}`) to 30 attempts per 15 minutes. `429` responses include standard `retry-after` headers.

**Pagination:** list endpoints that can grow large ([`GET /api/posts`](./api-reference/list-posts), [`/api/posts/search`](./api-reference/search-posts), [`/api/favorites`](./api-reference/list-favorites), and the conversation history routes) take `?cursor=` and `?take=` (default 30, max 100) and return:

```json
{ "items": [ ... ], "nextCursor": "cmb1..." }
```

Pass `nextCursor` back as `?cursor=` for the next page; `null` means you've reached the end.

**Authorization model:** family content belongs to one or more family boundaries, and you can only see or touch it through current membership. Private direct-message conversations are the deliberate exception to “one group”: each has exactly two explicit participants, and access additionally requires that pair to share at least one family **at the time of every request**. There is no stored creation-time grant. A private conversation, its history, its read position, and its uploads all return `404` once that shared-family relationship no longer exists; even an admin cannot bypass it. A plain group request you're not a member of is a `403`. Admin-only management endpoints live under `/api/admin` and require an admin account; they're not part of the documented API (see [Architecture](./architecture.md) for the full route map).

**Comment threads are one level deep.** `parentId` on [`POST /api/posts/{postId}/comments`](./api-reference/create-comment) may name a reply, but the comment is then stored under that thread's top-level comment, so the returned `parentId` can differ from the one you sent.

**Server capabilities:** a newer client must check `GET /api/auth/server-info`'s `features` array before calling feature-only routes. Direct-message calls are gated by the stable `directMessages` id. On an older server, leave the original family-chat screen and `/api/chat/groups/...` calls in place instead of attempting the conversation routes.

## Recipe: post a photo update

Upload first, then reference the returned path in the post:

```bash
URLS=$(curl -s -X POST "$FAMLIN_URL/api/uploads" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -F "file=@beach.jpg" | jq -r '.urls[0]')

curl -X POST "$FAMLIN_URL/api/posts" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"groupId\": \"cmb1ghi...\", \"content\": \"Beach day ☀️\", \"uploadedAssetUrls\": [\"$URLS\"]}"
```

## Recipe: start a direct message

Servers that advertise `directMessages` expose a combined inbox while preserving the legacy family-chat routes. First find an eligible person, then create (or reopen) the canonical pair:

```bash
PEOPLE=$(curl -s -H "Authorization: Bearer $FAMLIN_TOKEN" \
  "$FAMLIN_URL/api/chat/people")

# The recipient must currently share at least one family with you.
RECIPIENT_ID=$(printf '%s' "$PEOPLE" | jq -r '.items[] | select(.name == "Sophie") | .id' | head -1)

CONVERSATION=$(curl -s -X POST "$FAMLIN_URL/api/chat/conversations" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"kind\":\"PRIVATE\",\"participantIds\":[\"$RECIPIENT_ID\"]}")
CONVERSATION_ID=$(printf '%s' "$CONVERSATION" | jq -r '.id')

# Upload first if you want to send a photo/video, then pass that /uploads/ path.
curl -s -X POST "$FAMLIN_URL/api/chat/conversations/$CONVERSATION_ID/messages" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"content":"Are you joining Sunday lunch?"}'
```

History is newest-first and cursor-paginated:

```bash
curl -s -H "Authorization: Bearer $FAMLIN_TOKEN" \
  "$FAMLIN_URL/api/chat/conversations/$CONVERSATION_ID/messages?take=30"
```

Call `POST /api/chat/conversations/{id}/read` after displaying the latest page, and poll `/api/chat/conversations/unread` for the aggregate and per-conversation badge. Direct-message uploads follow the same live shared-family authorization as the conversation.

### Conversation response compatibility

Generalized messages carry `encryption` and nullable `encryptedPayload` fields for future formats. Current servers write `encryption: "none"` and do not accept encryption input; this is **not** an end-to-end-encryption feature.

Clients support only `none`. For any other marker, render a generic unsupported-message placeholder instead of inferring text or media content, including in inbox previews.

The old-server path is additive: do not probe generalized conversation routes blindly. `directMessages` appears only on supporting servers; otherwise use the existing family inbox and `/api/chat/groups/...` endpoints. Their `ChatMessage` response schema and behavior remain the compatibility contract for installed clients.

## Recipe: create a poll and vote on it

`type: "POLL"` creates a poll instead of a plain update: `content` is the question, and `typeData.options` is 2-10 choices (each 1-100 characters). Voting is a separate call to [`POST /api/posts/{postId}/interactions`](./api-reference/interact-with-post) with `key: "vote"`:

```bash
POST_ID=$(curl -s -X POST "$FAMLIN_URL/api/posts" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"groupId": "cmb1ghi...", "type": "POLL", "content": "Pizza or tacos tonight?", "typeData": {"options": [{"text": "Pizza"}, {"text": "Tacos"}]}}' \
  | jq -r '.id')

# Grab an option id from typeData.options (assigned by the server at creation)
OPTION_ID=$(curl -s -H "Authorization: Bearer $FAMLIN_TOKEN" "$FAMLIN_URL/api/posts/$POST_ID" \
  | jq -r '.typeData.options[0].id')

# Vote — the response is the full post, with the live tally in `poll`
curl -X POST "$FAMLIN_URL/api/posts/$POST_ID/interactions" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"key\": \"vote\", \"value\": {\"optionId\": \"$OPTION_ID\"}}"
```

Sending the same `{"key": "vote", "value": {"optionId": "..."}}` again **removes** your vote; sending a different `optionId` **switches** it — the same toggle-or-switch behavior as reactions. Votes are public to group members (not anonymous), and everyone can see the tally whether or not they've voted yet.

## Recipe: create an event and RSVP

`type: "EVENT"` creates an event: `content` is its title, and `typeData` carries `{startsAt, endsAt?, location?, rsvpDeadline?}` (ISO 8601 date-times; only `startsAt` is required). RSVPs go through [`POST /api/posts/{postId}/interactions`](./api-reference/interact-with-post) with `key: "rsvp"` and a plain-string `value` of `"yes"`, `"maybe"` or `"no"`:

```bash
EVENT_ID=$(curl -s -X POST "$FAMLIN_URL/api/posts" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"groupId": "cmb1ghi...", "type": "EVENT", "content": "Sunday lunch at grandma'"'"'s", "typeData": {"startsAt": "2026-11-15T13:00:00+00:00", "location": "Grandma'"'"'s house", "rsvpDeadline": "2026-11-13T20:00:00Z"}}' \
  | jq -r '.id')

# Answer — the response is the full post, with counts and the guest list in `event`
curl -X POST "$FAMLIN_URL/api/posts/$EVENT_ID/interactions" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"key": "rsvp", "value": "yes"}'
```

Sending your current answer again **clears** it; a different answer **switches** it. Answers are public to the post's audience and close once `rsvpDeadline` passes, or when the event starts if no deadline was set. A cross-posted event (pass `groupIds`) keeps one answer per person. Each family's copy shows all of its own members' answers, wherever they answered, plus the answers from any other copy you can see — so the author sees everyone's, and nobody learns about members of families they're not in.

## Recipe: start a trip and check in

`type: "TRIP"` creates a living travel journal instead of a plain update: `typeData` carries `{title, destination?, startDate, endDate?, coverPhotoUrl?, travelerUserIds?}` — only `title` and `startDate` (`YYYY-MM-DD`) are required. The author is always an implicit traveler alongside anyone listed in `travelerUserIds`. Trips cross-post like any other type (pass `groupIds`), but stay **one** journal: check-ins, closing, and traveler changes apply to every group's copy, so every `travelerUserIds` entry must be a member of every target group.

```bash
TRIP_ID=$(curl -s -X POST "$FAMLIN_URL/api/posts" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"groupId": "cmb1ghi...", "type": "TRIP", "typeData": {"title": "Portugal 2026", "destination": "Lisbon", "startDate": "2026-08-01", "endDate": "2026-08-14"}}' \
  | jq -r '.id')

# Add a journal entry — the author or any listed traveler can do this, as
# long as the trip isn't closed
curl -X POST "$FAMLIN_URL/api/posts/$TRIP_ID/interactions" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"key": "checkin", "value": {"place": "Lisbon, Portugal", "text": "Arrived, first pastel de nata already eaten."}}'

# Close it early (author only) — otherwise it auto-closes once endDate's day
# has fully elapsed
curl -X POST "$FAMLIN_URL/api/posts/$TRIP_ID/interactions" \
  -H "Authorization: Bearer $FAMLIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"key": "close"}'
```

Each check-in is stored as an ordinary comment under the hood (so it can be liked and replied to), but it doesn't trigger a `new_comment` notification — instead the group gets a push-only `trip_checkin` notification, with multiple same-day check-ins from the same author bundled into one (and, on a cross-posted trip, members of several target groups notified only once). On a cross-posted trip each group gets its own copy of the check-in comment, all sharing the same `metadata.checkinId` — deleting your check-in in one group deletes it everywhere. Fetch the post (`GET /api/posts/{id}`) to read its live aggregates — day counter, stop/photo counts, latest check-in, a small photo collage — from the `trip` field.

## Recipe: a photo-frame script

Fetch the newest photo across your groups and download it — the skeleton of a digital photo frame:

```bash
#!/bin/sh
FAMLIN_URL="https://famlin.example.com"
FAMLIN_TOKEN="famlin_pat_..."

# 1. Newest post that has a photo
ASSET=$(curl -s -H "Authorization: Bearer $FAMLIN_TOKEN" \
  "$FAMLIN_URL/api/posts?take=30" \
  | jq -r '[.items[] | select(.uploadedAssetUrls | length > 0)][0].uploadedAssetUrls[0]')

# 2. Download it (works for /uploads/* and Immich proxy paths alike)
curl -s -H "Authorization: Bearer $FAMLIN_TOKEN" -o latest.jpg "$FAMLIN_URL$ASSET"
```

## Webhooks

An admin can make Famlin call your server when something happens in a family (see [Webhooks](/managing-users-and-content#webhooks) in the admin guide). Webhooks are **per family**, deliberately carry **IDs only**, and are signed so you can check they came from your Famlin server. Fetch details with a [personal access token](#personal-access-tokens-recommended) and the normal API, so access rules stay in one place.

Managing webhooks (`/api/admin/webhooks`) needs a signed-in admin session; an admin API token gets `403`.

### Request

Famlin sends `POST <your URL>` with `Content-Type: application/json` and `User-Agent: famlin-webhooks`. Any `2xx` response within 5 seconds counts as delivered; anything else (including a redirect, which is never followed) is a failure and is retried after 30 s, 2 min, 10 min, 1 h and 6 h, then given up. A message counts as failed once its retries are exhausted (about 7.5 hours later); a webhook with 5 failed messages in a row is switched off (`webhook.test` never counts, and any delivered message resets the count). Respond quickly and do the work afterwards. Deliveries can arrive more than once and out of order (a retry reuses the same `id`), so deduplicate on `id`.

| Header | Value |
| --- | --- |
| `X-Famlin-Event` | the event name, e.g. `post.created` |
| `X-Famlin-Delivery` | the delivery id, equal to the body's `id` and stable across retries |
| `X-Famlin-Timestamp` | Unix time in seconds when this attempt was signed |
| `X-Famlin-Signature` | `sha256=` + hex HMAC-SHA256 of `<timestamp>.<raw body>`, keyed with the webhook's secret (`whsec_...`) |

Body:

```json
{
  "id": "6c0f6f5e-0b6e-4f0a-9a43-6a2a3f1d2b7e",
  "event": "post.created",
  "occurredAt": "2026-11-18T10:00:00.000Z",
  "groupId": "cmx4ibyou0002gw7dxc9hys0n",
  "data": { "postId": "cmx4icddl0009gw7de52ibkf1", "postType": "MILESTONE", "actorId": "cmx4ibynd0000gw7dsx8gub8k" }
}
```

`groupId` is the family the webhook belongs to. A post cross-posted to several families produces one delivery per family. Retries re-send the same body with a fresh `X-Famlin-Timestamp` and signature.

### Events

`postType` is the post's type (`UPDATE`, `MILESTONE`, `POLL`, `TRIP`, `ALBUM`, `EVENT`, ...), so you can filter without an API call. `actorId` is the user who did it.

| Event | `data` |
| --- | --- |
| `post.created` | `postId`, `postType`, `actorId` (the author) |
| `post.updated` | `postId`, `postType`, `actorId` (whoever edited: the author or an admin) |
| `post.deleted` | `postId` only (the post is gone, so there is nothing to fetch) |
| `comment.created` | `commentId`, `postId`, `postType`, `actorId`. A trip check-in is a comment and arrives here too |
| `reaction.added` | `postId`, `commentId` (`null` for a reaction on the post itself), `postType`, `reactionType` (`LIKE`, `LOVE`, `HAHA`, `WOW`, `SAD` or `CARE`), `actorId`. Fires when a reaction is set or switched, not when it is removed |
| `event.rsvp` | `postId`, `postType` (`EVENT`), `response` (`yes`, `maybe`, `no`, or `null` when the guest cleared their answer), `actorId` |
| `member.joined` | `userId`. Fires when someone becomes a member of the family (invite, admin adding them), not if they already were |
| `story.created` | `storyId`, `actorId` |
| `webhook.test` | `{}`. Only sent by the admin's **Send test** button |

Never sent: anything for a Family Circle's posts, comments, reactions, RSVPs or stories, and anything for gift lists.

### Verifying the signature

Compute the HMAC over the **raw request body bytes** (not a re-serialized JSON object), compare in constant time, and reject old timestamps to stop replays. Five minutes of tolerance is a good default.

```js
// Node.js (Express): keep the raw body for this route
import crypto from 'node:crypto'
import express from 'express'

const SECRET = process.env.FAMLIN_WEBHOOK_SECRET // whsec_...
const TOLERANCE_SECONDS = 5 * 60

function verify(rawBody, headers) {
  const timestamp = headers['x-famlin-timestamp']
  const signature = headers['x-famlin-signature'] ?? ''
  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false
  const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(`${timestamp}.`).update(rawBody).digest('hex')
  const a = Buffer.from(signature)
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

const app = express()
app.post('/famlin', express.raw({ type: 'application/json' }), (req, res) => {
  if (!verify(req.body, req.headers)) return res.sendStatus(401)
  const event = JSON.parse(req.body.toString('utf8'))
  console.log(event.event, event.data)
  res.sendStatus(204)
})
app.listen(8080)
```

```python
# Python
import hashlib, hmac, time

def verify(secret: str, raw_body: bytes, headers) -> bool:
    timestamp = headers.get("X-Famlin-Timestamp", "")
    signature = headers.get("X-Famlin-Signature", "")
    if not timestamp.isdigit() or abs(time.time() - int(timestamp)) > 300:
        return False
    expected = "sha256=" + hmac.new(
        secret.encode(), timestamp.encode() + b"." + raw_body, hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(signature, expected)
```

### Example: Home Assistant

Home Assistant's [webhook trigger](https://www.home-assistant.io/docs/automation/trigger/#webhook-trigger) receives the request at `/api/webhook/<webhook_id>`, so in Famlin the URL is `http://homeassistant.local:8123/api/webhook/<webhook_id>` (a LAN address is fine). This automation flashes a light whenever a milestone is posted:

```yaml
automation:
  - alias: Famlin milestone
    triggers:
      - trigger: webhook
        webhook_id: famlin-7f3c9a1e4b8d42a6b0c5e91d
        allowed_methods: [POST]
        local_only: true
    conditions:
      - condition: template
        value_template: "{{ trigger.json.event == 'post.created' and trigger.json.data.postType == 'MILESTONE' }}"
    actions:
      - action: light.turn_on
        target:
          entity_id: light.kiosk
        data:
          flash: long
          color_name: teal
```

Subscribe the webhook to **Post created** only. Two things to know:

- Home Assistant's webhook trigger **can't verify the HMAC signature**. Instead, pick a long random `webhook_id` (it is the only secret in the URL, and Famlin stores and shows the URL as a secret too) and keep `local_only: true` so only devices on your network can call it. If you need real verification, put a small receiver like the one above in front of Home Assistant.
- Home Assistant only gets IDs. To show *what* was posted (the text of a milestone, who wrote it), call the Famlin API from the automation with a personal access token, for example with a `rest_command` that does `GET /api/posts/{{ post_id }}` and `Authorization: Bearer <token>` (see [Personal access tokens](#personal-access-tokens-recommended)), and read the result with `response_variable`. The token can only see what its owner can see.

## Using the TypeScript client

The repo's [`packages/api-client`](https://github.com/TimVanOnckelen/famlin/tree/main/packages/api-client) (`@famlin/api-client`) is the typed axios layer the official web and mobile apps use — auth, posts, comments, uploads, chat conversations, react-query cache helpers, and the `fetchApiTokens`/`createApiToken`/`revokeApiToken` functions behind the token UI. It gates direct-message calls by server capability and handles unknown message formats safely. It isn't published to npm, but if you're building in TypeScript you can depend on it from a checkout (`file:` dependency) and get the full typed surface instead of hand-rolling requests.

## Keeping the reference up to date

The [API reference](./api-reference/famlin-api) is generated from [`docs/openapi/famlin.yaml`](https://github.com/TimVanOnckelen/famlin/blob/main/docs/openapi/famlin.yaml) by [docusaurus-plugin-openapi-docs](https://github.com/PaloAltoNetworks/docusaurus-openapi-docs). After editing the spec, run `npm run clean-api-docs` followed by `npm run gen-api-docs` in `docs/` (the build does both automatically). Never hand-edit generated reference files.
