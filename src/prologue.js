/* =========================================================================
 * Prologue — a story-only opening, played after picking a difficulty and
 * before naming the hero. ESC skips it.
 *
 * PROLOGUE_SCRIPT below is the whole scene, one step per line. Edit freely:
 *   { card: [lines], ms }                 full-screen text card (ENTER skips it)
 *   { fade: 0 | 1, ms }                   fade the screen in (0) or out (1)
 *   { spawn: id, kind, at: [tx, ty], face, dir }   put an actor on stage
 *        kind: "peleth" | "skull" | "garran" | "merc";  face: -1 left, 1 right;
 *        dir: "down" | "up" | "side" (which way they're turned)
 *   { walk: id, to: [tx, ty], speed, wait }  walk there (speed px/frame, default 1.6);
 *        wait: false lets the next step start while they're still walking
 *   { face: id, dir: "left" | "right" | "up" | "down" }
 *   { pose: id, as: "talk" | "hurt" | "dead" | null }   null = back to standing
 *   { say: NAME, portrait, lines: [[...], [...]], who }  a dialogue box (one array
 *        per page, up to 3 lines); `who` = actor id to show talking while it's open
 *   { attack: id, target: id, hit: "hurt" | "dead" }  lunge + strike; target takes `hit`
 *   { wait: ms }   { shake: ms }   { sfx: name }   { music: track }   { remove: id }
 * Tiles are cave map coordinates (see buildCave); the chests sit along y = 10.
 * ========================================================================= */
const PROLOGUE_SCRIPT = [
  { music: "title" },
  { card: ["Beneath the hills east of Greenwood.", "Seven nights ago."], ms: 3600 },
  { spawn: "m1", kind: "merc", at: [21, 13], face: 1 },
  { spawn: "m2", kind: "merc", at: [17, 12], face: 1 },
  { spawn: "m3", kind: "merc", at: [25, 12], face: -1 },
  { spawn: "peleth", kind: "peleth", at: [21, 27], dir: "up" },
  { spawn: "guard", kind: "garran", at: [22.4, 28.2], face: 1 },
  { fade: 0, ms: 1400 },
  // Peleth walks in from the entrance with his bodyguard
  { walk: "peleth", to: [21, 17], wait: false },
  { walk: "guard", to: [22.6, 18.2] },
  { wait: 300 },
  { face: "guard", dir: "left" },
  { walk: "m1", to: [21, 14.4] },
  { say: "MERCENARY", portrait: "merc_idle_0", lines: [
    ["Lord Peleth. Right on time."],
    ["The coin's all here, like you asked.", "Every last crown of it."],
  ] },
  { say: "PELETH", portrait: "peleth_portrait", who: "peleth", lines: [
    ["Good. With this we can hire every", "sword between Koro and Xal'Korr."],
    ["Whatever is stirring in the City of Bone,", "we'll be ready to meet it."],
  ] },
  { say: "BODYGUARD", portrait: "portrait", lines: [
    ["My lord... the air's gone cold.", "Someone else is down here."],
  ] },
  { wait: 500 },
  { sfx: "encounter" },
  { say: "???", portrait: "skull_portrait", lines: [
    ["Every sword between Koro and Xal'Korr?", "How ambitious."],
  ] },
  // the Skull steps out of the side passage
  { spawn: "skull", kind: "skull", at: [9, 15], face: 1, dir: "side" },
  { walk: "skull", to: [16.4, 16.2], speed: 1.2, wait: false },
  { face: "peleth", dir: "left" },
  { face: "guard", dir: "left" },
  { wait: 2600 },
  { face: "skull", dir: "right" },
  { say: "PELETH", portrait: "peleth_portrait", who: "peleth", lines: [
    ["That mask... You."],
  ] },
  { say: "???", portrait: "skull_portrait", lines: [
    ["Your sellswords sold you to me, Peleth.", "Gold is a loyal friend — until it isn't."],
  ] },
  { say: "PELETH", portrait: "peleth_portrait", who: "peleth", lines: [
    ["Men! Seize him!"],
  ] },
  { wait: 900 },
  { music: "merc" },
  { face: "m1", dir: "left" },
  { walk: "m2", to: [18.6, 14.6], wait: false },
  { walk: "m3", to: [24, 15.6] },
  { say: "MERCENARY", portrait: "merc_idle_0", lines: [
    ["Sorry, my lord. He paid better."],
    ["Nothing personal. Just business."],
  ] },
  // the bodyguard steps in front of his lord
  { walk: "guard", to: [19.6, 17.2], speed: 2.6 },
  { face: "guard", dir: "left" },
  { say: "BODYGUARD", portrait: "portrait", lines: [
    ["Stay behind me, my lord!"],
  ] },
  { walk: "skull", to: [18.2, 17], speed: 1.4 },
  { attack: "skull", target: "guard", hit: "stagger" },
  { walk: "guard", to: [20.6, 19.2], speed: 3.2 },
  { walk: "skull", to: [19.8, 16.8], speed: 1.6 },
  { attack: "skull", target: "peleth", hit: "hurt" },
  { say: "PELETH", portrait: "peleth_portrait", lines: [
    ["Agh—!"],
    ["Go... get out of here!", "Make for Koro. My contact waits", "at the Dragon Den Inn."],
  ] },
  { say: "BODYGUARD", portrait: "portrait", lines: [
    ["I'm not leaving you!"],
  ] },
  { say: "PELETH", portrait: "peleth_portrait", lines: [
    ["That's an order!", "Go — warn them!"],
  ] },
  { attack: "skull", target: "peleth", hit: "dead" },
  { wait: 700 },
  { say: "???", portrait: "skull_portrait", lines: [
    ["Take him. Xal'Korr has a use for a lord."],
  ] },
  { say: "MERCENARY", portrait: "merc_idle_0", lines: [
    ["And the bodyguard?"],
  ] },
  { say: "???", portrait: "skull_portrait", lines: [
    ["Let him run.", "The forest will finish what I started."],
  ] },
  // the bodyguard flees out the way he came
  { face: "guard", dir: "right" },
  { walk: "guard", to: [22, 21.5], speed: 3.4 },
  { walk: "guard", to: [22, 28], speed: 3.4, wait: false },
  { wait: 900 },
  { fade: 1, ms: 1400 },
  { music: null },
];

/* the cave: a candle-lit hollow with Peleth's coin chests along the back wall,
 * an entrance tunnel to the south and a side passage to the west */
function buildCave() {
  const ground = Array.from({ length: MAP_H }, () => new Array(MAP_W).fill(G_BONE));
  const blocked = Array.from({ length: MAP_H }, () => new Array(MAP_W).fill(true));
  const r = { ground, blocked, objects: [], enemyDefs: [], enemies: [], npcs: [], exits: [], portals: [], chests: [] };
  const floor = (x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { ground[y][x] = G_DIRT; blocked[y][x] = false; } };
  floor(13, 9, 30, 21);                              // the hollow
  floor(20, 22, 23, 29);                             // entrance tunnel (south)
  floor(8, 14, 12, 16);                              // side passage (west)
  const rockAt = (x, y) => placeObj(r, (x + y) % 3 ? "rock" : "xk_boulder", x, y);
  for (let x = 11; x <= 31; x += 2) { placeObj(r, "xk_boulder", x, 7); placeObj(r, "xk_boulder", x + 1, 8); }   // back wall, two rows deep
  for (let x = 12; x <= 31; x++) if (x < 20 || x > 23) rockAt(x, 22);                                          // front wall
  for (let y = 9; y <= 21; y++) { if (y < 14 || y > 16) rockAt(12, y); rockAt(31, y); }                        // side walls
  for (let y = 23; y <= 29; y++) { placeObj(r, "rock", 19, y); placeObj(r, "rock", 24, y); }                  // tunnel walls
  for (let x = 7; x <= 11; x++) { placeObj(r, "rock", x, 13); placeObj(r, "rock", x, 17); }                    // passage walls
  placeObj(r, "xk_candles", 16, 10); placeObj(r, "xk_candles", 27, 10);
  placeObj(r, "crate", 25, 10); placeObj(r, "crate", 26, 10); placeObj(r, "crate", 15, 11);
  placeObj(r, "rock", 14, 19); placeObj(r, "rock", 29, 18);
  addChests(r, [{ tx: 18, ty: 10, gold: 1 }, { tx: 21, ty: 10, gold: 1 }, { tx: 23, ty: 10, gold: 1 }]);
  r.lights = [[16, 10], [27, 10], [21, 10]];           // candle / coin glow (tile coords)
  r.focus = { tx: 21.5, ty: 16 };                    // where the camera sits
  return r;
}

Object.assign(Game.prototype, {
  /* called when the difficulty screen hands over (see onKey / update) */
  startPrologue() {
    const p = this.player;
    this.prologue = { i: 0, stepT: 0, started: false, actors: {}, fade: 1, card: null, shake: 0, flash: null,
                      music: "title", home: { x: p.x, y: p.y } };
    this.world = buildCave(); this.enemies = []; this.npcs = [];
    p.x = this.world.focus.tx * TILE; p.y = this.world.focus.ty * TILE;   // the (hidden) hero holds the camera
    this.dialogue = null;
  },
  /* back to the real game: restore the forest and go on to naming the hero */
  endPrologue() {
    const pr = this.prologue; if (!pr) return;
    this.prologue = null; this.dialogue = null;
    this.world = this.areas[this.area]; this.enemies = this.world.enemies; this.npcs = this.world.npcs || [];
    this.player.x = pr.home.x; this.player.y = pr.home.y;
    this.fade = Math.max(this.fade, pr.fade);
    this.beginTransition("name");
  },
  prologueKey(key) {
    const pr = this.prologue; if (!pr) return;
    if (key === "escape") { this.endPrologue(); return; }
    if (key === "enter" || key === " ") {
      if (this.dialogue) this.advanceDialogue();
      else if (pr.card) pr.cardSkip = true;
    }
  },

  /* ------------------------------ update -------------------------------- */
  updatePrologue(dt) {
    const pr = this.prologue; if (!pr) return;
    const k = dt / (1000 / 60);
    for (const a of Object.values(pr.actors)) {
      a.animT += dt;
      if (a.target) {
        const dx = a.target.x - a.x, dy = a.target.y - a.y, dist = Math.hypot(dx, dy);
        const step = a.speed * k;
        if (dist <= step) { a.x = a.target.x; a.y = a.target.y; a.target = null; a.moving = false; }
        else {
          a.x += dx / dist * step; a.y += dy / dist * step; a.moving = true;
          if (Math.abs(dx) > Math.abs(dy) * 0.35) { a.face = dx > 0 ? 1 : -1; a.dir = "side"; }
          else a.dir = dy < 0 ? "up" : "down";
        }
      }
      if (a.atk) { a.atk.t += dt; if (a.atk.t >= 520) a.atk = null; }
      if (a.stagger > 0) a.stagger -= dt;
    }
    if (pr.shake > 0) pr.shake -= dt;
    if (pr.flash) { pr.flash.t -= dt; if (pr.flash.t <= 0) pr.flash = null; }

    pr.stepT += dt;
    for (let guard = 0; guard < 60 && this.prologue && pr.i < PROLOGUE_SCRIPT.length; guard++) {
      if (!this.runPrologueStep(PROLOGUE_SCRIPT[pr.i])) break;
      pr.i++; pr.stepT = 0; pr.started = false;
    }
    if (!this.prologue) return;                          // a step may have ended it
    this.fade = pr.fade;
    if (pr.i >= PROLOGUE_SCRIPT.length) this.endPrologue();
  },

  /* run (or keep running) one script step; true once it's finished */
  runPrologueStep(s) {
    const pr = this.prologue, first = !pr.started; pr.started = true;
    const px = t => t * TILE + TILE / 2;                 // tile -> pixel (tile centre)
    const A = id => pr.actors[id];
    if (s.card) {
      if (first) { pr.card = { lines: s.card, t: 0, ms: s.ms || 3000 }; pr.cardSkip = false; }
      pr.card.t = pr.stepT;
      if (pr.stepT >= pr.card.ms || pr.cardSkip) { pr.card = null; return true; }
      return false;
    }
    if ("fade" in s) {
      if (first) pr.fadeFrom = pr.fade;
      const u = Math.min(1, pr.stepT / (s.ms || 800));
      pr.fade = pr.fadeFrom + (s.fade - pr.fadeFrom) * u;
      return u >= 1;
    }
    if (s.spawn) {
      pr.actors[s.spawn] = { id: s.spawn, kind: s.kind, x: px(s.at[0]), y: px(s.at[1]), face: s.face || -1,
                             dir: s.dir || "side", pose: null, moving: false, animT: Math.random() * 500, target: null, speed: 1.6 };
      return true;
    }
    if (s.walk) {
      const a = A(s.walk); if (!a) return true;
      if (first) { a.target = { x: px(s.to[0]), y: px(s.to[1]) }; a.speed = s.speed || 1.6; a.pose = a.pose === "dead" ? "dead" : null; }
      return s.wait === false || !a.target;
    }
    if (s.face) {
      const a = A(s.face); if (!a) return true;
      if (s.dir === "left" || s.dir === "right") { a.face = s.dir === "left" ? -1 : 1; a.dir = "side"; }
      else a.dir = s.dir;
      return true;
    }
    if ("pose" in s) { const a = A(s.pose); if (a) a.pose = s.as || null; return true; }
    if (s.say) {
      const a = s.who && A(s.who);
      if (first) {
        this.dialogue = { name: s.say, page: 0, portrait: s.portrait, lines: s.lines };
        if (a && !a.pose) { a.pose = "talk"; a.talking = true; }
      }
      if (this.dialogue) return false;
      if (a && a.talking) { a.pose = null; a.talking = false; }
      return true;
    }
    if (s.attack) {
      const a = A(s.attack), tgt = A(s.target); if (!a) return true;
      if (first) { a.atk = { t: 0, toward: tgt ? Math.sign(tgt.x - a.x) || a.face : a.face }; a.face = a.atk.toward; a.dir = "side"; pr.hitDone = false; }
      if (!pr.hitDone && pr.stepT >= 230) {           // the blow lands
        pr.hitDone = true;
        this.audio.play(s.hit === "dead" ? "crit" : "hit");
        pr.shake = 380; pr.flash = { col: "255,40,30", t: 260, max: 260 };
        if (tgt) {
          if (s.hit === "stagger") tgt.stagger = 420;
          else { tgt.pose = s.hit || "hurt"; tgt.face = -a.atk.toward; }
        }
      }
      return pr.stepT >= 620;
    }
    if (s.wait != null) return pr.stepT >= s.wait;
    if (s.shake) { pr.shake = s.shake; return true; }
    if (s.sfx) { this.audio.play(s.sfx); return true; }
    if ("music" in s) { pr.music = s.music; return true; }
    if (s.remove) { delete pr.actors[s.remove]; return true; }
    return true;                                         // unknown step: skip it
  },

  /* ------------------------------ drawing ------------------------------- */
  /* one cast member, anchored at their feet (actors use tile-centre coords
     like the hero, so feet sit 14px below) */
  drawProloguePerson(a) {
    const art = this.art, fr = n => Math.floor(a.animT / 125) % n;
    let img, flip = false, wTiles, baseY = a.y + 14;
    const lunge = a.atk ? Math.sin(Math.min(1, a.atk.t / 460) * Math.PI) * 18 * a.atk.toward : 0;
    const shake = a.stagger > 0 ? (Math.random() - 0.5) * 6 : 0;
    const x = a.x + lunge + shake;
    if (a.kind === "peleth") {
      if (a.pose === "dead") img = art.peleth_dead;
      else if (a.pose === "hurt") img = art.peleth_hurt;
      else if (a.pose === "talk") img = art.peleth_talk;
      else if (a.moving) img = art[`peleth_${a.dir === "up" ? "up" : a.dir === "down" ? "down" : "left"}_${fr(3)}`];
      else img = a.dir === "up" ? art.peleth_up_0 : a.dir === "side" ? art.peleth_left_0 : art.peleth_down_0;
      flip = a.face === 1 && (a.dir === "side" || a.pose === "hurt" || a.pose === "dead") && a.pose !== "talk";
      wTiles = img.width * 0.33 / TILE;
    } else if (a.kind === "skull") {
      if (a.pose === "dead") img = art.skull_dead;
      else if (a.atk) img = art.skull_attack;
      else if (a.moving || a.dir === "side") img = a.moving ? art[`skull_left_${fr(3)}`] : art.skull_left_0;
      else img = art.skull_down_0;
      flip = a.face === 1 && (a.dir === "side" || a.atk || a.pose === "dead");
      wTiles = img.width * 0.38 / TILE;
    } else if (a.kind === "garran") {
      img = a.moving ? art["walk_" + fr(6)] : art.idle;
      flip = a.face === 1;                               // hero art faces left
      wTiles = 1.15;
    } else {                                             // mercenary (no walk cycle: idle frames)
      const thrust = a.atk ? Math.min(ANIM_FRAMES.merc_thrust - 1, (a.atk.t / 65) | 0) : -1;
      img = thrust >= 0 ? art["merc_thrust_" + thrust] : art["merc_idle_" + (a.moving ? fr(ANIM_FRAMES.merc_idle) : Math.floor(a.animT / 220) % ANIM_FRAMES.merc_idle)];
      flip = a.face === -1;
      wTiles = 2.0; baseY = a.y + TILE / 2 + 14;         // same framing as the inn ambush
    }
    if (!img) return;
    const ctx = this.ctx, cam = this.cam;
    ctx.save(); ctx.fillStyle = "rgba(0,0,0,0.32)";      // shadow
    ctx.beginPath(); ctx.ellipse(a.x - cam.x, a.y + 12 - cam.y, a.pose === "dead" ? 30 : 15, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    this.drawSprite(img, x, baseY, wTiles, flip);
  },

  /* darkness pooled around the edges, warm candle and coin glow, red hit flash */
  drawCaveLighting() {
    const ctx = this.ctx, W = this.cv.width, H = this.cv.height, cam = this.cam, pr = this.prologue;
    const f = this.world.focus, cx = f.tx * TILE - cam.x, cy = f.ty * TILE - cam.y;
    const dark = ctx.createRadialGradient(cx, cy, 200, cx, cy, Math.max(W, H) * 0.62);
    dark.addColorStop(0, "rgba(5,3,10,0)"); dark.addColorStop(0.55, "rgba(5,3,10,0.55)"); dark.addColorStop(1, "rgba(5,3,10,0.96)");
    ctx.fillStyle = dark; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    for (const [tx, ty] of this.world.lights) {
      const lx = tx * TILE + TILE / 2 - cam.x, ly = ty * TILE + TILE / 2 - cam.y;
      const flick = 0.85 + 0.15 * Math.sin(this.t / 90 + tx) * Math.sin(this.t / 53 + ty);
      const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, 190 * flick);
      g.addColorStop(0, "rgba(255,170,70,0.30)"); g.addColorStop(1, "rgba(255,120,40,0)");
      ctx.fillStyle = g; ctx.fillRect(lx - 200, ly - 200, 400, 400);
    }
    ctx.restore();
    if (pr && pr.flash) {
      ctx.fillStyle = `rgba(${pr.flash.col},${0.35 * pr.flash.t / pr.flash.max})`; ctx.fillRect(0, 0, W, H);
    }
  },

  /* full-screen story card, drawn over everything (including the fade) */
  drawPrologueCard() {
    const pr = this.prologue; if (!pr || !pr.card) return;
    const ctx = this.ctx, W = this.cv.width, H = this.cv.height, c = pr.card;
    const a = Math.min(1, c.t / 500, (c.ms - c.t) / 500);
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = Math.max(0, a);
    c.lines.forEach((ln, i) => this.text(ln, W / 2, H / 2 - (c.lines.length - 1) * 20 + i * 40,
      { align: "center", size: 24, color: "#e8dcc4" }));
    ctx.globalAlpha = 1;
  },
  drawPrologueHint() {
    this.text("ESC  skip", this.cv.width - 24, this.cv.height - 18, { align: "right", size: 14, color: "rgba(230,225,210,0.55)" });
  },
});
