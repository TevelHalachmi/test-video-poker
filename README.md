# Video Poker

HTML5 Canvas video poker game.

## Tech Stack

- HTML5 Canvas
- Express

## Install

```bash
npm install
```

## Run

```bash
node server.js
```

Or use Docker:

```bash
docker build -t test-video-poker . && docker run -p 8080:80 test-video-poker
```

## Integration

Connects to HopperRGS via local GDK client (`public/JS/gdk-client.js`).

## Environment

Copy `.env.example` to `.env` and configure as needed:

```
RGS_URL=http://localhost:5001
```

---

> Extracted from SHLOTS platform repo.
