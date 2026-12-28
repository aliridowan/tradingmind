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

4. Run `./setup.sh` before you commit. It also strips `source/info/` down to the
   fields the site uses: raw yt-dlp metadata contains links with your IP address.

## Add a new creator

1. Add a line to `creators` in `config.toml` (name, section folder, channel, accent colour).
2. Create `content/<section>/_index.md` (copy `content/jeafx/_index.md` and edit it).
3. Add videos as above.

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
| `_work/vids/<id>.mp4` | The 720p videos (needed only for new screenshots) |
