# dibu_laser

Web app for people to draw with their finger on their phone. The drawings show up one after another in a player that MadMapper picks up, for projection or laser.

## Screens

| URL | What it is |
|---|---|
| `/` | **Sender.** Drawing on the phone: color (free picker + presets), stroke width, assisted stroke on/off with smoothing intensity, undo, clear, send with a name. |
| `/admin` | **Receiver.** Gallery of all entries (newest first): hide/show, delete, search by name, see the stroke animation, download SVG, export JSON, event QR. |
| `/player` | **Output.** Full screen with a black background. It plays visible drawings in order of arrival, with the "draws itself" animation. |

Multiple events (prepared for later): add `?e=event-name` to the three URLs. With no parameter, the `main` event is used.

## Moderation

Post-moderation: every drawing comes out right away. Hiding or deleting one in `/admin` takes it out of the player within ~3 s, even if it is playing at that moment. **The admin has no password yet.**

## Player

Keys: `H` panel · `F` full screen · `N` next · `R` restart queue. Double click = panel.

URL parameters (all optional):

| Param | Default | Meaning |
|---|---|---|
| `hold` | 4 | seconds with the finished drawing |
| `speed` | 1 | animation speed multiplier |
| `max` | 15 | maximum animation duration (s) |
| `fade` | 0.8 | fade-out (s) |
| `names` | 1 | `0` hides the author's name |
| `pad` | 0.08 | margin (0–0.4) |
| `bg` | 000000 | background color (hex without #) |
| `reset` | – | `1` restarts the queue from the beginning |

Queue: first the drawings not yet shown, in order of arrival. When it runs out, it loops. A new drawing goes in right after the current one.

**No wifi:** in production a Service Worker saves the page and all the drawings. If the connection drops (or you reload the page offline), the player keeps looping what it already had, and the panel shows "sin conexión".

## Getting it into MadMapper

- **Projection:** OBS → Browser source with the `/player` URL (1920×1080) → NDI output (DistroAV plugin) → MadMapper receives NDI.
- **Laser:** to be defined depending on the hardware. Each drawing is also available as a vector at `/api/drawings/<id>/svg` (and "SVG" in the admin).

## Data format

Each drawing is stored as vectors: strokes with color, width and points `[x, y, t]` normalized 0..1 on a square canvas (`t` = ms since the start). That allows the real-time animation and a clean export to laser/SVG.

## Development

```bash
npm install
npm run dev
```

With no environment variables, the data is saved in `.data/` (local JSON files).

## Deploying to Vercel

1. Create the project on Vercel from the repo.
2. **Storage → Marketplace → Upstash Redis** → connect it to the project. This injects `KV_REST_API_URL` and `KV_REST_API_TOKEN`. `UPSTASH_REDIS_REST_URL`/`_TOKEN` also work.
3. Redeploy. Without Redis, the deployed app cannot save drawings.
