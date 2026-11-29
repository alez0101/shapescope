# Shapescope

A kaleidoscope for kids that works with the tablet and TV you already have.

Kids build a picture from shapes on a phone or tablet.  A TV, projector, or laptop shows it
as a mirrored floor or a spinning kaleidoscope, updating live as they build.  Several phones
and tablets can join the same picture by scanning a QR code.

Live: <https://scope.alexgreimann.com> · 20-second tour: <https://scope.alexgreimann.com/video> ·
Write-up: <https://alexgreimann.com/projects/shapescope.html>

It started with a museum exhibit: a touch table where you build a pattern from shapes and a
projector repeats it across the floor.  I wanted a version that needs no extra hardware.

## How to use it

1. On the TV, projector, or laptop, open the site and click **Start a new picture**.  Press
   **F** for full screen.  To get it onto a TV, cast that browser tab.
2. On a phone or tablet, scan the QR code on the big screen, or open the site and type the
   4-letter room code.
3. Tap shapes to add them.  Drag with one finger, and pinch with two to resize and twist.

No big screen?  **Play on this device** and tap 👁 Preview.

## Features

**Simple mode** (the default, for little ones): 8 shapes, 10 colors, turn, resize, 💃 dance
(spin, pulse, orbit, wobble), delete, three big-screen patterns, Undo, and Surprise.  Every
shape plays a note from a pentatonic scale, so nothing ever clashes.

**Grown-up settings** unlock with a two-digit addition question that a preschooler can't
answer yet.  The unlock is remembered per device.

- All 7 patterns: Mirror floor, Tiles, Pinwheel, Kaleido 6, 8, 12, and Kaleido ∞ (six
  mirrored triangles on a hexagon grid, like a real three-mirror kaleidoscope).  Motion
  (still, drift, spin), zoom, and background.
- 📷 Photos become round pieces.
- ✏️ Finger drawing.
- 🎤 Dance to music: the big screen listens through its microphone and pulses and spins with the beat.
  It calibrates itself to the room, shows a small level meter, and explains what to do if the
  microphone is blocked or missing.
- 🧩 A corner for each kid: each device gets its own quarter of the tile, enforced by the server.
- 🎯 A copy-the-picture game with outlines to fill in, and confetti when it's solved.
- ⭐ A shared gallery, 📸 PNG export, and Clear all.

**Big screen keys:** F full screen, Q cycles the join card, P saves a 4K poster, R records 10 seconds of video.

**💡 Suggest an idea** saves feedback (idea or "something broke") with the device type.

## Running it

Needs Node.js 18 or newer.

    npm install
    npm start            # http://localhost:8796

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `8796` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `./data` | Where `rooms.json` and `suggestions.jsonl` are kept |
| `NOTIFY_CMD` | unset | Optional command that receives each suggestion on stdin, such as a chat-notifier script |

Browsers only allow the microphone, screen wake lock, and some sharing features over HTTPS,
so put it behind a TLS proxy or tunnel for real use.  The QR code uses the request's host
and `X-Forwarded-Proto`.

The Open Graph tags in `public/index.html` and `public/video.html` point at
scope.alexgreimann.com.  Change them if you host your own copy.

## How it works

- Plain HTML, CSS, and JavaScript with no framework or build step.  Everything is drawn on a canvas.
- Every pattern comes from one square tile.  The mirrored floor is a mirrored two-by-two
  block, the kaleidoscopes alternate mirrored wedges around a center, and Kaleido ∞ repeats a
  hexagon of six mirrored triangles (`public/render.js`).
- `public/shared.js` defines the picture and every allowed change.  The server runs each
  change through it before relaying it to the other screens over WebSockets, so a bad message
  can't corrupt a room.  Zone rules, the game, and the gallery are handled on the server.
- Sound is generated with Web Audio (`public/sound.js`).
- The server (`server.js`) is a small Node.js app with two dependencies, `ws` and `qrcode`.
  It serves the files, relays changes per room, and answers byte-range requests for the
  video, which iPhone and iPad Safari need.

## Privacy and limits

- Photos are cropped and shrunk on the device, kept in server memory only, and never written
  to disk.  They disappear when the room is cleared or the server restarts.
- Rooms are saved to `rooms.json` without photos and expire after 30 days idle.  Limits: 150
  shapes and 12 gallery pictures per room, 300 rooms, and a per-connection message rate limit.
- Suggestions store the time, the text, an optional name, the room, and a device type parsed
  from the user agent.  IP addresses are not stored.  Limits: 5 per IP per hour, 100 per day.
- There are no logins.  Anyone with a room code can join that picture.

## Tests

    npm install
    npx playwright install chromium   # skip if you already have a Playwright Chromium
    npm test

`tests/e2e.mjs` starts a throwaway server and drives a big screen, an iPad, and a phone
together: simple mode, the grown-up gate (wrong answer, then right), drawing, photos, dancing
shapes, the gallery, corners with a second device, the copy game through to the win, music mode
(a clear message with no microphone, and a meter that reacts with one), the suggestion form and its rate limit, the poster download, and the video page.  Any page error
fails the run.

## Still open

Tested at home on real devices in November 2026: everything worked except the music mode,
which was rebuilt the same day (self-calibrating loudness, beat detection, a level meter, and
clear microphone messages).  It runs on one small server and has not been tested with a crowd.

## License

MIT.  See [LICENSE](LICENSE).
