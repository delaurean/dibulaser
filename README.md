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

**From the admin** (Player panel, saved in the database, the player applies it within ~3 s):
- **Stroke speed:** 0 = the drawing appears finished, 0.5 = slower, 1 = normal, 2 = double (up to 4).
- **Name below the drawing:** shown / hidden.
- **3D rotation (Y axis):** the drawing turns on its vertical axis with perspective.
  - **Start → end angle** (−360° to 360°, default 0° → 360°). If the difference is a whole number of turns it spins without stopping; if not (e.g. −40° → 40°) it goes back and forth smoothly. Each new drawing starts at the start angle.
  - **Rotation speed**, in degrees per second (36°/s = one turn every 10 s).
  - On turning it off (from the admin or with `G`) it doesn't stop abruptly: it keeps turning at the same speed until it's back at the start angle.
- **Wave:** the strokes wave like a flag (held on the left, waving more toward the right). **Width** = how long each wave is; **Height** = how much it moves. It combines with the rotation and with the rainbow.
  - **Depth between strokes** (0 = flat card): each stroke floats at a different depth, the last one in front. Seen from the front it lines up exactly with the original drawing; when it turns, the layers separate.

**Keys on the player:**

| Key | What it does |
|---|---|
| `Space` | pause / resume (paused, N and B still work and show the drawing finished) |
| `B` | back to the previous drawing |
| `N` | next drawing |
| `M` | show / hide the name (until the admin changes the settings again) |
| `R` | random mode on / off |
| `G` | 3D rotation on / off (on stopping, it keeps the same speed until it's back at the start angle) |
| `H` | status panel · `F` full screen · double click = panel |

URL parameters (all optional):

| Param | Default | Meaning |
|---|---|---|
| `hold` | 4 | seconds with the finished drawing |
| `max` | 15 | maximum animation duration at speed 1 (s) |
| `fade` | 0.8 | fade-out (s) |
| `pad` | 0.08 | margin (0–0.4) |
| `bg` | 000000 | background color (hex without #) |
| `reset` | – | `1` restarts the queue from the beginning |

Queue: first the drawings not yet shown, in order of arrival. When it runs out, it loops. A new drawing goes in right after the current one. In **random mode**, drawings that arrive while the player is open still go out first; after that, one at random without repeating the last few.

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
