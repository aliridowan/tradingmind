# Trading Notes — study site

Notes from trading YouTubers, with screenshots taken straight from the videos,
chapters, descriptions and full transcripts. Built with [Zola](https://www.getzola.org/).

- **Brad Goh** (`content/brad-goh/`): all 34 episodes of *Market Mechanics*
- **JeaFx** (`content/jeafx/`): 3 lessons

## Use it

```bash
./setup.sh serve   # live preview at http://127.0.0.1:1111 (auto-reloads as you edit)
./setup.sh         # build the final site into public/
```

## Edit notes

Each video is one Markdown file inside its creator's folder, e.g.
`content/brad-goh/ep05.md` or `content/jeafx/timing-your-trades.md`.

- Normal Markdown: headings, lists, **bold**, tables, `> quotes`.
- `## Heading @12:34` adds a "▶ 12:34" button that opens the video at that time.
- Add a screenshot from the video at any moment:

  ```
  {{ frame(t="12:34", cap="What the screenshot shows") }}
  ```

  `./setup.sh` cuts that exact frame from the video automatically.
- `thumb = "12:34"` in the front matter (between the `+++` lines) sets the
  card image.

Other pages: `content/glossary.md`. The creator list (navbar and home page) is
in `config.toml`. Each creator's description (and Brad's curriculum groups) is
in `content/<creator>/_index.md`.

## Add a new video

```bash
Y=yt-dlp   # any recent yt-dlp
# 1. metadata + transcript (replace VIDEO_ID)
$Y --skip-download --write-info-json --write-auto-subs --sub-langs "en.*,en" \
   --sub-format json3 -o "source/info/%(id)s.%(ext)s" VIDEO_ID
mv source/info/VIDEO_ID*.json3 source/subs/
# 2. the video itself (needed for screenshots)
$Y -f "bv*[height<=720][ext=mp4]" -o "_work/vids/%(id)s.%(ext)s" VIDEO_ID
```

3. Create `content/<creator>/<slug>.md`:

   ```
   +++
   title = "Video title"
   weight = 4            # position in the list

   [extra]
   yt = "VIDEO_ID"
   thumb = "1:20"        # card image
   +++
   Your notes… {{ frame(t="1:20", cap="…") }}
   ```

4. Run `./setup.sh`.

## Add a new creator

1. Add a line to `creators` in `config.toml` (name, section folder, channel, accent colour).
2. Create `content/<section>/_index.md` (copy `content/jeafx/_index.md` and edit it).
3. Add videos as above.

## Backtest page

`/backtest/` is a chart for practising market reading: 28 forex pairs, gold and
BTC, every timeframe from M1 to monthly, about 5 years back.

- **Price data** is not in git (~2 GB). Download and build it once, and again
  whenever you want newer candles:

  ```bash
  python3 tools/prices.py          # fetch what's missing, then build static/market/
  python3 tools/prices.py fetch    # only download
  python3 tools/prices.py build    # only rebuild timeframes from the downloads
  ```

  Forex and gold come from histdata.com (free 1-minute bars, monthly archives),
  topped up to the latest candle from Dukascopy's chart feed; BTC from
  Binance's public data and API. Daily candles close at 17:00 New York like
  most forex brokers; BTC days run on UTC. If `./setup.sh serve` is running,
  restart it after an update so it serves the new files.
- **Drawing tools** (left bar): trend line, ray, extended/horizontal/vertical
  lines, channel, rectangle, Fib retracement, measure, text note, and long/short
  position. Magnet snaps to candle prices. Click a drawing to get its toolbar:
  colour, line width, solid/dashed/dotted, text, settings, lock and delete.
  Double-click (or the gear) opens a TradingView-style settings dialog
  (`static/assets/drawings.js`): Style / Text / Coordinates tabs, with the full
  option sets for trend line (extend, arrows, price labels, stats), rectangle
  (background, middle line, extend, text alignment) and Fib retracement (each
  level's value, colour and on/off, labels, background, reverse). Text can be
  bold, italic, multi-line and any size. *Template* saves a named style per tool.
  Right-click a drawing for Settings, Clone, Bring to front / Send to back, Lock
  and Remove. Each tool remembers the style you used last. Drawings are saved per
  symbol in the browser and show on every timeframe. The Delete key removes the
  selected drawing.
- **Chart**: candles or line (buttons next to the timeframes). The gear beside
  them sets the background and the candle colours (body, border, wick, up and
  down) and the line colour; *Reset to default* goes back to the theme.
- **Indicators**: EMA (any periods) and Asia/London/New York session boxes (M1-H1).
- **Replay**: click *Replay*, then a candle (or pick a date). The future is hidden;
  press → for the next candle, Space to play/pause. Switching timeframe keeps
  the same moment, so you can read structure top-down.
- **Journal**: long/short positions are graded on 1-minute candles (fill when
  price touches entry, then stop or target; a tie counts as a loss). The
  Journal panel shows win rate and R, and keeps a note per trade.

## Layout

| Path | What |
|---|---|
| `content/` | Your notes (edit these) |
| `templates/` | Page layouts (Zola/Tera) |
| `static/assets/` | CSS + JS |
| `static/img/<creator>/<video>/` | Screenshots (generated) |
| `data/<creator>/` | Transcripts + metadata per video (generated) |
| `source/info/`, `source/subs/` | Downloaded metadata and subtitles (by video ID) |
| `tools/update.py` | Generates `data/` and screenshots |
| `tools/prices.py` | Downloads price data and builds `static/market/` |
| `static/market/` | Candles for the Backtest page (generated, not in git) |
| `_work/prices/raw/` | Downloaded price zips (needed only to rebuild) |
| `_work/vids/<id>.mp4` | The 720p videos (needed only for new screenshots) |
