# Wanderer

A top-down, turn-based RPG that runs in the browser. It's plain HTML5 canvas
and JavaScript, with no build step and no dependencies. You travel from
Greenwood Forest through the town of Koro and up the Northern Road to Xal'Korr,
the City of Bone. Along the way you fight with a companion, buy gear and skills,
collect monster cards and climb the Combat Arena ladder.

## Run it

The game loads images, so it has to be served over HTTP. Opening `index.html`
straight from disk (`file://`) won't load the art.

```bash
cd DungeonCrawler
python3 serve.py 8765
```

Then open <http://localhost:8765/>. `serve.py` is a small wrapper around
Python's built-in web server that turns off caching, so the browser always picks
up your latest edits. Plain `python3 -m http.server 8765` also works if you
don't mind hard-reloading.

## Controls

| Key | Action |
| --- | --- |
| **WASD** / **Arrows** | Move, or move the cursor in menus |
| **Shift** | Run |
| **Enter** / **Space** | Talk, read signs, open chests, confirm |
| **Esc** / **M** | Open or close the menu |
| **N** | Sound on/off |
| **← →** on Skills / Equip | Switch between the hero and the companion |
| **Del** twice on the save list | Delete a save |

On the Skills and Equip screens, **Enter** or a mouse click equips or removes
the selected entry. Clicking a filled slot empties it.

## How the game plays

- **Prologue:** after picking a difficulty, a cutscene in a candle-lit cave
  shows Peleth betrayed by his mercenaries and the masked Skull (Esc skips it);
  then you name the hero.
- **Story path:** Greenwood Forest → Goblin Warren → Troll's Lair (the boss
  needs Level 4) → Koro → Dragon Den Inn (recruit your contact, Elara, then
  the mercenary ambush) → Koro's north gate opens → Northern Road → Xal'Korr.
- **Battles** are turn-based (Attack / Skill / Defend / Run). Each enemy has a
  hidden meter that fills as damage is dealt; when it's full, the enemy uses
  one of its special skills. Running is not allowed in story fights.
- **Difficulty** (Casual / Normal / Hard / Hardcore) scales enemy HP and attack.
  Hardcore has no saving and deletes the run when you die.
- **Saves** live in the browser's `localStorage` under `game_saves_v1`. Moving
  between some areas autosaves. The list keeps the newest 30 saves.
- **Extras:** shops and an inn in Koro, monster card packs (the Bestiary),
  achievements, a quest log with a marker on the minimap, and the Combat Arena
  ladder off the Northern Road.

## Code layout

The scripts are plain `<script>` tags that share one global scope, so the load
order in `index.html` matters.

```
index.html        page shell, HUD, script load order
src/config.js     constants and game data: assets, skills, gear, enemies, shops,
                  cards, arena ladder, achievements, quests, area names; image loader
src/audio.js      procedural sound effects and step-sequenced music (Web Audio)
src/world.js      area builders: forest, warren, lair, Koro + interiors, Northern Road, Xal'Korr
src/game.js       the Game class: input, overworld update, NPCs and shops, quests,
                  achievements, saving and loading, area transitions
src/render.js     drawing: overworld, minimap, menus, dialogue, title and other screens
src/battle.js     the turn-based battle system and its drawing
src/backdrop.js   battle backgrounds, one per kind of place, built from the area art
src/prologue.js   the prologue: its script (PROLOGUE_SCRIPT), the cave map and the scene player
src/main.js       loads the images, then starts the game
assets/           sprites and tiles (assets/_* is generated scratch output, ignored by git)
tools/            dev pages (see below)
slice_*.py        scripts that cut source sprite sheets into assets/
gen_loot.py       draws the shop weapon and armor icons
serve.py          no-cache dev server
```

### Adding content

- **A new enemy:** add an entry to `ENEMY_TYPES` and its frame counts to an
  `*_ANIMS` table in `config.js`. Then place it in an area's `enemyDefs` in
  `world.js`. Set `ow.wander: true` (and optionally `ow.walk`) to make it roam.
- **A new prop:** add it to `ASSETS` and `KINDS` (set `solid` to block movement),
  then call `placeObj(r, kind, tx, ty)` in an area builder.
- **A new area:** write a `build*()` function in `world.js`, register it in
  `Game.newGame()`, connect it with `exits` (map edges) or `portals` (door tiles)
  plus `entries`, and give it a name in `AREA_NAMES`.
- **Prologue / cutscenes:** edit `PROLOGUE_SCRIPT` at the top of `src/prologue.js`.
  Each line is one step (say, walk, face, pose, attack, fade, text card, wait,
  music…); the comment above it lists every step type.
- **Music:** tracks are data in `GameAudio._tracks()`. `Game.updateMusic()` picks
  the track for the current screen and area.

## Dev tools

Run these through `serve.py` too.

- `tools/probe.html?which=<screen>` opens the game in a 1280×800 frame on a
  given screen (`title`, `name`, or a menu screen such as `skills` or `equip`).
  It's handy for screenshots.
- `tools/supersave.html` writes a Level 100 test save, standing in Koro before
  the mercenary fight. Then pick it from **Continue**.

The game is exposed as `window.GAME` for console debugging.

## Regenerating art

The `slice_*.py` scripts need Pillow (`pip install pillow`). They read their
source sheets from Claude's local image cache (`~/.claude/image-cache/...`),
which is not part of this repo and may be cleared. Keep a copy of any source
sheet you may want to re-slice.
