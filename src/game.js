class Game {
  constructor(canvas, art) {
    this.cv = canvas; this.ctx = canvas.getContext("2d");
    this.art = art;
    this.audio = new GameAudio();   // procedural sound (lazily unlocked on first input)

    this.newGame();             // build the world + a fresh hero (re-run by New Game)

    // --- screen / flow state ---
    this.state = "title";       // title | difficulty | name | overworld
    this.t = 0;                 // running clock (ms), for animation
    this.titleSel = 0;          // 0 = New Game, 1 = Continue
    this.fade = 1;              // 1 = black; fades in on load
    this.exiting = false; this.exitTo = null;
    this.hud = document.getElementById("hud");
    this.hudArea = document.getElementById("hud-area");

    this.keys = {};
    addEventListener("keydown", e => {
      const key = e.key.toLowerCase();
      this.audio.unlock();                // resume audio on the first gesture
      // N toggles sound — but not while typing a name (where 'n' is a letter)
      if (key === "n" && this.state !== "name" && !this.naming) {
        const m = this.audio.toggleMute(); this.flash = { text: m ? "Sound off" : "Sound on", t: 1000 }; return;
      }
      if (["arrowup","arrowdown","arrowleft","arrowright"," ","enter","backspace","tab"].includes(key))
        e.preventDefault();
      if (!e.repeat) this.onKey(key);     // discrete (menu) actions
      this.keys[key] = true;              // continuous (movement) state
    });
    addEventListener("keyup", e => { this.keys[e.key.toLowerCase()] = false; });
    // drop held keys when the window loses focus, or the hero keeps walking after an Alt-Tab
    addEventListener("blur", () => { this.keys = {}; });
    // another tab / window in front: silence the game until it's back
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.keys = {}; this.audio.setBackground(document.hidden); });
    addEventListener("focus", () => this.audio.setBackground(document.hidden));
    // another tab changed the saves: re-read them next time
    addEventListener("storage", e => { if (!e.key || e.key === SAVE_KEY) this._saves = null; });

    // mouse (click-to-equip on Skills/Equip, yes/no prompt buttons)
    const toCanvas = e => {
      const r = this.cv.getBoundingClientRect();
      return [(e.clientX - r.left) * (this.cv.width / r.width), (e.clientY - r.top) * (this.cv.height / r.height)];
    };
    this.cv.addEventListener("mousedown", e => { this.audio.unlock(); const [x, y] = toCanvas(e); this.onMouse("down", x, y); });
    addEventListener("mousemove", e => { const [x, y] = toCanvas(e); this.onMouse("move", x, y); });
    addEventListener("mouseup", e => { const [x, y] = toCanvas(e); this.onMouse("up", x, y); });

    this.resize(); addEventListener("resize", () => this.resize());
    this.last = performance.now();
    requestAnimationFrame(t => this.loop(t));
  }

  /* (re)initialize a fresh run: rebuild every area, respawn enemies/NPCs, and
     reset the hero + all per-run flags. Called from the constructor and whenever
     the player picks New Game (otherwise a new game would inherit the last run's
     dead hero — 0 HP, last position). Screen/flow state is left to the caller. */
  newGame() {
    this.areas = {
      forest: buildWorld(1337), room2: buildRoom2(), room3: buildRoom3(), koro: buildKoro(),
      koro_def:   buildKoroInterior({ shop: "def",   returnEntry: "from_def" }),
      koro_off:   buildKoroInterior({ shop: "off",   returnEntry: "from_off", backRoom: "koro_back" }),
      koro_back:  buildKoroInterior({ returnTo: "koro_off", returnEntry: "from_back" }),   // empty until its boss has art (pass boss: "<type>")
      koro_skill: buildKoroInterior({ shop: "skill", returnEntry: "from_skill" }),
      koro_inn:   buildKoroInterior({ inn: true, returnEntry: "from_inn" }),
      koro_cards: buildKoroInterior({ cards: true, returnEntry: "from_cards" }),
      arena:      buildKoroInterior({ arena: true, returnEntry: "from_arena", returnTo: "worldmap" }),
      worldmap:   buildWorldMap(),
      xalkorr:    buildXalkorr(),
    };
    for (const id in this.areas) {                  // instantiate persistent enemies per area
      const w = this.areas[id];
      w.enemies = w.enemyDefs.map(d => ({
        id: d.id, type: d.type, x: d.tx * TILE + TILE / 2, y: d.ty * TILE + TILE,
        homeX: d.tx * TILE + TILE / 2, homeY: d.ty * TILE + TILE, footprint: d.footprint,
        alive: true, anim: "idle", animT: Math.random() * 1000, face: 0, wander: null,
      }));
      w.npcs = (w.npcs || []).map(n => ({
        ...n, x: n.tx * TILE + TILE / 2, y: (n.ty + 1) * TILE, animT: Math.random() * 1000,
      }));
    }
    this.area = "forest";
    this.world = this.areas.forest;

    this.player = {
      x: this.world.spawn.tx * TILE + TILE / 2,
      y: this.world.spawn.ty * TILE + TILE / 2,
      face: 1,            // 1 = right, -1 = left (frames are drawn facing left)
      moving: false,
      animT: 0, frame: 0,
      wTiles: 1.15,       // drawn width in tiles
      // --- RPG stats ---
      name: "GARRAN", job: "Warrior",
      lv: 1, exp: 0, expNext: 24,
      hp: 30, maxhp: 30, mp: 8, maxmp: 8,
      atk: 9, def: 5, gold: 150,
      skills: [],          // equipped skill ids (slots = floor(LV/3), see skillSlots)
      boughtSkills: [],    // skills purchased at the Spell Store (usable early)
      party: [],           // recruited allies, e.g. [{ id:'ally', name:'ELARA', sprite:'ally_idle' }]
      equipOwned: ["wood_sword", "cloak"],          // gear in the pack
      equip: { weapon: "wood_sword", armor: "cloak" },  // gear currently worn
      cards: {},           // monster trading cards collected: { type: count }
      items: { hpotion: 2 },  // consumables carried: { id: count } (see ITEMS)
    };
    this.shop = null;        // null | { id, sel } — open storefront
    this.cardshop = null;    // null | { sel, reveal? } — Monster Cards purchase screen
    this.sleeping = null;    // null | { t, dur, healed } — inn-rest blackout
    this.naming = null;      // null | { title, buf, onDone } — mid-game name-entry box
    this.trail = [];         // recent player poses, for party followers

    this.ui = null;          // null | { screen: 'main'|'status'|'skills'|'equip'|'quests', sel }
    this.dialogue = null;    // null | { name, lines, page, portrait, onClose }
    this.queuedDialogue = null; // shown once the next fade-transition settles
    this.introShown = false;
    this.cutscene = null;       // null | { type, actors, ... } — scripted overworld scene
    this.mercSceneDone = false; // the Dragon Den Inn mercenary ambush has played out
    this.mercDefeated = false;  // mercenaries beaten -> Koro's north gate is open

    this.enemies = this.world.enemies;   // overworld enemies in the current area
    this.npcs = this.world.npcs;         // shopkeepers in the current area
    this.encounter = null;   // { phase:'roar'|'whirl', t, target }
    this.battle = null;
    this.transition = null;  // area-to-area fade { to, entry, autosave, phase }
    this.autosaveAnim = null;// spinning-sword "saving" indicator
    this.prompt = null;      // yes/no confirmation { sel, target, text }
    this.nameBuf = "GARRAN"; // name-entry buffer
    this.bossTalkCD = 0;

    // --- quest log: ordered list of { id, done }; first quest is live from the start ---
    this.quests = [{ id: "reach_koro", done: false }];
    this.notifs = [];           // stacked toast notifications (quest updates, etc.)

    // --- achievements: a per-playthrough trophy case ({ [id]: unlockTime }),
    //     reset on New Game and carried in each save (see save/loadGame) ---
    this.ach = {};

    // --- difficulty (set on New Game; casual|normal|hard|hardcore) ---
    this.difficulty = "normal";
    this.difficultySel = 1;     // 0 Casual, 1 Normal, 2 Hard, 3 Hardcore

    // --- per-run stats, surfaced on the You Died screen ---
    this.resetRunStats();
    this.gameover = null;       // null | { sel: 0|1 }  (Continue / Home)
  }

  /* discrete key presses, routed by screen */
  onKey(key) {
    if (this.exiting) return;
    if (this.state === "title") {
      if (key === "arrowup" || key === "w" || key === "arrowdown" || key === "s")
        { this.titleSel ^= 1; this.audio.play("move"); }            // toggle the two options
      else if (key === "enter" || key === " ") {
        if (this.titleSel === 1) {                  // Continue -> save-picker
          if (this.hasSave()) { this.saveSel = 0; this.beginTransition("saveselect"); }
          else this.flash = { text: "No saved game found.", t: 1500 };
        } else { this.newGame(); this.beginTransition("difficulty"); } // New Game -> fresh hero + pick difficulty
      }
      return;
    }
    if (this.state === "difficulty") {
      const N = 4;
      if (key === "arrowleft" || key === "a" || key === "arrowup" || key === "w")
        this.difficultySel = (this.difficultySel + N - 1) % N;
      else if (key === "arrowright" || key === "d" || key === "arrowdown" || key === "s")
        this.difficultySel = (this.difficultySel + 1) % N;
      else if (key === "escape") this.beginTransition("title");
      else if (key === "enter" || key === " ") {
        this.difficulty = ["casual", "normal", "hard", "hardcore"][this.difficultySel];
        this.beginTransition("prologue");               // story opening, then naming (see prologue.js)
      }
      return;
    }
    if (this.state === "saveselect") {
      const list = this.listSaves(); const n = list.length;
      if (!n) { this.beginTransition("title"); return; }
      this.saveSel = Math.min(this.saveSel || 0, n - 1);
      const isDel = key === "delete" || key === "backspace";
      const armed = this.saveDelArm && this.saveDelArm === list[this.saveSel].id;
      if (!isDel) this.saveDelArm = null;             // any other key cancels a pending delete
      if (key === "arrowup" || key === "w") this.saveSel = (this.saveSel + n - 1) % n;
      else if (key === "arrowdown" || key === "s") this.saveSel = (this.saveSel + 1) % n;
      else if (key === "escape") this.beginTransition("title");
      else if (isDel && !armed) {                      // first press: ask to confirm
        this.saveDelArm = list[this.saveSel].id; this.audio.play("cancel");
      }
      else if (isDel) {                                // second press: delete
        this.saveDelArm = null;
        this.deleteSave(list[this.saveSel].id);
        const remaining = this.listSaves();
        if (!remaining.length) this.beginTransition("title");
        else this.saveSel = Math.min(this.saveSel, remaining.length - 1);
      }
      else if (key === "enter" || key === " ") {
        if (this.loadGame(list[this.saveSel].id)) this.beginTransition("overworld");
        else this.flash = { text: "Save load failed.", t: 1500 };
      }
      return;
    }
    if (this.state === "name") {
      if (key === "enter") {
        const nm = (this.nameBuf.trim() || "GARRAN").slice(0, 10);
        this.player.name = nm.toUpperCase();
        this.beginTransition("overworld");
      } else if (key === "backspace") {
        this.nameBuf = this.nameBuf.slice(0, -1);
      } else if (/^[a-z0-9 ]$/i.test(key) && this.nameBuf.length < 10) {
        this.nameBuf += key.length === 1 ? key.toUpperCase() : "";
      }
      return;
    }
    if (this.state === "prologue") { this.prologueKey(key); return; }
    if (this.state === "battle") { this.battleKey(key); return; }
    if (this.state === "gameover") { this.gameoverKey(key); return; }
    if (this.state === "overworld") {
      if (this.encounter) return;                 // locked during roar/whirl
      if (this.sleeping) return;                  // locked during the inn blackout
      if (this.transition) return;                // locked while fading between areas
      if (this.cutscene) {                        // scripted scene: only its dialogue takes input
        if (this.dialogue && (key === "enter" || key === " " || key === "escape")) this.advanceDialogue();
        return;
      }
      if (this.naming) { this.namingKey(key); return; }  // mid-game name-entry box
      if (this.prompt) {                           // yes/no confirmation (can sit over a shop)
        if (key === "arrowleft" || key === "a" || key === "arrowright" || key === "d") this.prompt.sel ^= 1;
        else if (key === "escape") this.resolvePrompt(false);   // same as answering No
        else if (key === "enter" || key === " ") this.resolvePrompt(this.prompt.sel === 0);
        return;
      }
      if (this.shop) { this.shopKey(key); return; }  // browsing a storefront
      if (this.cardshop) { this.cardShopKey(key); return; }  // buying monster card packs
      if (this.dialogue) {                         // advance / close dialogue
        if (key === "enter" || key === " " || key === "escape") this.advanceDialogue();
        return;
      }
      if (this.ui) { this.menuKey(key); return; }  // navigate the menu
      if (key === "escape" || key === "m") this.ui = { screen: "main", sel: 0 };
      else if (key === "enter" || key === " ") {
        if (this.tryTalkNPC()) return;
        if (this.tryReadSign()) return;
        if (this.tryLockedDoor()) return;
        this.tryOpenChest();   // action key opens a nearby chest; otherwise does nothing
      }
    }
  }

  /* menu navigation */
  menuKey(key) {
    const ui = this.ui;
    // backing out of a sub-screen puts the cursor back on the entry it came from
    const SCREEN_ENTRY = { items: "Items", skills: "Skills", equip: "Equip", status: "Status", bestiary: "Bestiary", achievements: "Achievements", quests: "Quests" };
    const back = () => {
      if (ui.screen === "main") { this.ui = null; return; }
      this.ui = { screen: "main", sel: Math.max(0, MAIN_MENU.indexOf(SCREEN_ENTRY[ui.screen])) };
    };
    if (ui.screen === "items" && ui.pick) {           // choosing who drinks it
      if (key === "escape") { ui.pick = null; this.audio.play("cancel"); }
      else if (["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d"].includes(key)) { ui.pick.sel ^= 1; this.audio.play("move"); }
      else if (key === "enter" || key === " ") this.useItemField(ITEMS[ui.sel].id, ui.pick.sel === 0 ? this.player : this.getChar("ally"));
      return;
    }
    if (key === "escape") return back();
    // Switch the active character with ← / → on the Skills/Equip screens (if an ally is recruited).
    const switchKey = (ui.screen === "skills" || ui.screen === "equip")
      && (key === "arrowright" || key === "arrowleft");
    if (switchKey) {
      if (this.player.party.some(m => m.id === "ally")) {
        ui.target = ui.target === "ally" ? "hero" : "ally";
        ui.hover = ui.screen === "skills" ? -1 : null;
        if (ui.screen === "skills") ui.sel = Math.min(ui.sel, this.skillCatalog(this.activeChar()).length - 1);
      }
      return;
    }

    if (ui.screen === "main") {
      const n = MAIN_MENU.length;
      if (key === "arrowup" || key === "w") { ui.sel = (ui.sel + n - 1) % n; this.audio.play("move"); }
      else if (key === "arrowdown" || key === "s") { ui.sel = (ui.sel + 1) % n; this.audio.play("move"); }
      else if (key === "enter" || key === " ") {
        const pick = MAIN_MENU[ui.sel];
        if (pick === "Items") this.ui = { screen: "items", sel: 0, pick: null };
        else if (pick === "Status") this.ui = { screen: "status", sel: 0 };
        else if (pick === "Skills") this.ui = { screen: "skills", sel: 0, hover: -1, target: "hero" };
        else if (pick === "Equip") this.ui = { screen: "equip", sel: 0, hover: null, target: "hero" };
        else if (pick === "Bestiary") this.ui = { screen: "bestiary", sel: 0 };
        else if (pick === "Achievements") this.ui = { screen: "achievements", sel: 0 };
        else if (pick === "Quests") this.ui = { screen: "quests", sel: 0 };
        else if (pick === "Save") {
          if (this.difficulty === "hardcore") this.flash = { text: "Hardcore — saving is disabled.", t: 1600 };
          else this.saveGame();
          this.ui = null;
        }
        else this.flash = { text: pick + " — not implemented yet", t: 1400 };
      }
    } else if (ui.screen === "items") {
      if (this.listNav(key, ITEMS.length)) return;
      if (key === "enter" || key === " ") {
        const it = ITEMS[ui.sel];
        if (!(this.player.items[it.id] > 0)) { this.flash = { text: "You don't have any.", t: 1300 }; this.audio.play("cancel"); }
        else if (this.hasAlly()) { ui.pick = { sel: 0 }; this.audio.play("move"); }
        else this.useItemField(it.id, this.player);
      }
    } else if (ui.screen === "bestiary") {
      this.gridNav(key, CARD_MONSTERS.length, ui.cols || 5);   // cols set by the renderer to match its grid
    } else if (ui.screen === "achievements") {
      this.gridNav(key, ACHIEVEMENTS.length, ui.cols || 4);
    } else if (ui.screen === "skills") {
      const cat = this.skillCatalog(this.activeChar());
      ui.sel = Math.min(ui.sel, cat.length - 1);
      if (this.listNav(key, cat.length)) return;
      if (key === "enter" || key === " ") this.toggleSkill(this.activeChar(), cat[ui.sel].id);
    } else if (ui.screen === "equip") {
      const owned = this.player.equipOwned;
      if (!owned.length) return;
      ui.sel = Math.min(ui.sel, owned.length - 1);
      if (this.listNav(key, owned.length)) return;
      if (key === "enter" || key === " ") this.toggleGear(this.activeChar(), owned[ui.sel]);
    }
  }
  /* up/down through a vertical list of n rows (this.ui.sel); true if handled */
  listNav(key, n) {
    const ui = this.ui;
    if (key === "arrowup" || key === "w") ui.sel = (ui.sel + n - 1) % n;
    else if (key === "arrowdown" || key === "s") ui.sel = (ui.sel + 1) % n;
    else return false;
    this.audio.play("move"); return true;
  }
  /* arrows / WASD through a grid of n cells laid out `cols` wide (this.ui.sel) */
  gridNav(key, n, cols) {
    const ui = this.ui;
    if (key === "arrowleft" || key === "a") ui.sel = (ui.sel + n - 1) % n;
    else if (key === "arrowright" || key === "d") ui.sel = (ui.sel + 1) % n;
    else if (key === "arrowup" || key === "w") {         // wrap to the bottom, same column
      let s = ui.sel - cols;
      if (s < 0) { s = Math.floor((n - 1) / cols) * cols + (ui.sel % cols); if (s >= n) s -= cols; }
      ui.sel = s;
    }
    else if (key === "arrowdown" || key === "s") {       // wrap to the top, same column
      const s = ui.sel + cols;
      ui.sel = s < n ? s : ui.sel % cols;
    }
    else return;
    this.audio.play("move");
  }

  /* ------------------------ skill & gear loadouts ------------------------ */
  /* usable if purchased, or (for non-shop skills) unlocked by the hero's level */
  skillKnown(id) {
    const sk = SKILL_BY_ID[id], p = this.player; if (!sk) return false;
    return p.boughtSkills.includes(id) || (!sk.shop && p.lv >= sk.unlock);
  }
  /* can character `c` use skill `id`? Elara knows her healer kit by her own level */
  knownBy(c, id) {
    const kit = HEALER_KIT.find(k => k.id === id);
    if (c !== this.player && kit && (c.lv || this.player.lv) >= kit.unlock) return true;
    if (HEALER_SKILLS.some(s => s.id === id)) return false;   // healer-only: never the hero's
    return this.skillKnown(id);
  }
  /* the skills listed on `c`'s Skills screen (Elara also sees her healer spells) */
  skillCatalog(c) { return c === this.player ? SKILLS : [...SKILLS, ...HEALER_SKILLS]; }
  /* pad / trim a character's skill slots to the current slot count */
  fitSkillSlots(c) {
    const n = skillSlots(this.player.lv);
    while (c.skills.length < n) c.skills.push(null);
    c.skills.length = n;
    return n;
  }
  /* keyboard: equip a skill into the first free slot, or take it off if worn.
     For Elara a healing spell goes into her green heal slot first. */
  toggleSkill(c, id) {
    const n = this.fitSkillSlots(c), sk = SKILL_BY_ID[id];
    const nope = text => { this.flash = { text, t: 1500 }; this.audio.play("cancel"); };
    const healer = c !== this.player, heals = isHealSkill(id);
    if (!this.knownBy(c, id)) return nope(HEALER_SKILLS.includes(sk) ? c.name + " learns it at Level " + sk.unlock + "."
      : sk.shop ? "Buy it at the Skill Shop first." : "Unlocks at Level " + sk.unlock + ".");
    if (healer && c.healSlot === id) { c.healSlot = null; this.audio.play("cancel"); return; }
    const at = c.skills.indexOf(id);
    if (at >= 0) { c.skills[at] = null; this.audio.play("cancel"); return; }
    if (healer && heals && !c.healSlot) { c.healSlot = id; this.audio.play("confirm"); return; }
    if (!n) return nope(healer && heals ? "The heal slot is full — remove its spell first." : "Skill slots unlock at Level 3.");
    const free = c.skills.indexOf(null);
    if (free < 0) return nope("All slots are full — remove a skill first.");
    c.skills[free] = id; this.audio.play("confirm");
  }
  /* put a piece of gear on `c`; one copy can only be worn by one character */
  wearGear(c, id) {
    const slot = EQUIP_BY_ID[id].slot;
    const other = c === this.player ? (this.getChar("ally")) : this.player;
    if (other && other.equip[slot] === id) other.equip[slot] = null;
    c.equip[slot] = id;
  }
  /* keyboard: wear the gear, or take it off if it's already worn */
  toggleGear(c, id) {
    const slot = EQUIP_BY_ID[id].slot;
    if (c.equip[slot] === id) { c.equip[slot] = null; this.audio.play("cancel"); }
    else { this.wearGear(c, id); this.audio.play("confirm"); }
  }

  /* drink a potion outside battle (from the Items screen) */
  useItemField(id, c) {
    const it = ITEM_BY_ID[id], p = this.player, pool = it.restores, max = pool === "hp" ? c.maxhp : c.maxmp;
    if (!(p.items[id] > 0)) return;
    if ((c[pool] ?? max) >= max) { this.flash = { text: c.name + "'s " + pool.toUpperCase() + " is already full.", t: 1400 }; this.audio.play("cancel"); return; }
    const amt = Math.min(itemAmount(it, max), max - (c[pool] || 0));
    c[pool] = (c[pool] || 0) + amt;
    p.items[id]--;
    if (this.ui) this.ui.pick = null;
    this.audio.play("heal");
    this.flash = { text: c.name + " recovers " + amt + " " + pool.toUpperCase() + ".", t: 1500 };
  }

  /* open the nearest unopened chest the hero is standing beside */
  tryOpenChest() {
    const p = this.player;
    for (const chest of (this.world.chests || [])) {
      if (chest.opened) continue;
      const cx = chest.tx * TILE + TILE / 2, cy = (chest.ty + 0.5) * TILE;
      if (Math.hypot(p.x - cx, p.y - cy) > TILE * 1.7) continue;
      chest.opened = true;
      if (this.stats) this.stats.chests = (this.stats.chests || 0) + 1;
      this.audio.play("chest");
      if (chest.gold) {                                // a pouch of coin
        p.gold += chest.gold;
        this.dialogue = { name: p.name, page: 0, lines: [
          ["A pouch of gold!", "+ " + chest.gold + " gold."],
        ]};
      } else {                                         // a piece of gear
        const it = EQUIP_BY_ID[chest.item];
        if (!p.equipOwned.includes(chest.item)) p.equipOwned.push(chest.item);
        this.dialogue = { name: p.name, page: 0, lines: [
          ["A " + it.name + "!", it.desc],
          ["Equip it from the menu", "(press M, then Equip)."],
        ]};
      }
      return true;
    }
    return false;
  }

  /* talk to a nearby NPC: shopkeeper opens a store, Elara can be recruited,
   * patrons offer a bit of flavour. */
  tryTalkNPC() {
    const p = this.player;
    for (const n of (this.npcs || [])) {
      if (n.ally && this.hasAlly()) continue;       // already recruited; she's a follower now
      if (Math.hypot(p.x - n.x, p.y - (n.y - TILE / 2)) > TILE * 1.8) continue;
      // NPC dialogue ALWAYS shows the NPC's own overworld sprite — never the hero's portrait.
      if (n.shop) {
        this.dialogue = {
          name: n.name, page: 0, portrait: n.sprite, lines: [SHOPS[n.shop].greeting],
          onClose: () => { this.shop = { id: n.shop, sel: 0 }; },
        };
      } else if (n.ally) {
        this.dialogue = {
          name: n.name, page: 0, portrait: "ally_portrait",
          lines: [
            ["You're the one who felled the Troll?", "Nice work. The boss said to", "go to Xal'Korr, City of Bone."],
            ["It's deadly, but", "we'd make a better profit."],
            ["Let me come with you.", "Two blades are better than one."],
            ["Let's talk to the innkeeper.", "He'll unlock the north gate for us."],
          ],
          onClose: () => this.beginNameContact(n),
        };
      } else if (n.cards) {
        this.dialogue = {
          name: n.name, page: 0, portrait: n.sprite,
          lines: [[
            "Monster cards! Every beast in the land,", "pressed onto a fine little card.",
            "Buy a pack — never know what you'll pull.",
          ]],
          onClose: () => { this.cardshop = { sel: 0, reveal: null }; },
        };
      } else if (n.innkeeper) {
        if (!this.hasAlly()) {
          // gated: you must speak with Elara (and take her on) before he'll deal with you
          this.dialogue = { name: n.name, page: 0, portrait: n.portrait, lines: [
            ["I've no words for you yet, stranger."],
          ]};
        } else if (this.mercSceneDone) {
          this.dialogue = { name: n.name, page: 0, portrait: n.portrait, lines: [[
            "Long road ahead of you, I'd wager.",
            "A warm bed's 250 gold — sleep it off", "and you'll wake without a scratch.",
          ]], onClose: () => this.offerInnRest() };
        } else {
          this.dialogue = { name: n.name, page: 0, portrait: n.portrait, lines: [
            ["So you're the pair the boss spoke of.", "Good. Koro needs blades it can trust."],
            ["The road to Xal'Korr is open.", "Peleth is waiting. Move swiftly."],
            ["Wait. The door...", "I didn't send for anyone else."],
          ], onClose: () => this.startMercScene(n) };
        }
      } else if (n.arena) {
        this.openArena(n);
      } else if (n.gateGuard) {
        this.dialogue = { name: n.name, page: 0, portrait: n.portrait, lines: [
          ["Hold. The north road's closed.", "Koro's got trouble within its own walls—", "no one leaves for Xal'Korr until it's settled."],
        ]};
      } else {
        this.dialogue = { name: n.name, page: 0, portrait: n.sprite, lines: n.talk || [["..."]] };
      }
      return true;
    }
    return false;
  }

  hasAlly() { return this.player.party.some(m => m.id === "ally"); }

  /* Elara has joined: take her NPC out of the inn and free the seat she held */
  removeContactFromInn() {
    const inn = this.areas.koro_inn; if (!inn) return;
    for (const n of inn.npcs) if (n.ally) inn.blocked[n.ty][n.tx] = false;
    inn.npcs = inn.npcs.filter(n => !n.ally);
    inn._mini = null;                                // minimap terrain changed
    if (this.world === inn) this.npcs = inn.npcs;
  }
  /* slain enemies with a solid footprint (the troll) stop blocking their tiles */
  applyEnemyFootprints() {
    for (const id in this.areas) {
      const w = this.areas[id];
      for (const e of w.enemies) {
        if (e.alive || !e.footprint) continue;
        for (const [x, y] of e.footprint) w.blocked[y][x] = false;
        w._mini = null;
      }
    }
  }

  /* ------------------------------- arena -------------------------------- */
  /* the Arena Master: a bit of patter, then a yes/no to enter the next bout.
   * Progress (cleared rungs) lives in stats.arenaWins so it saves with the run. */
  openArena(n) {
    const wins = this.stats.arenaWins || 0, total = ARENA_FOES.length;
    const champ = wins >= total;
    const idx = Math.min(wins, total - 1);            // after a full clear, the last foe replays
    const foeName = ENEMY_TYPES[ARENA_FOES[idx]].name;
    const intro = champ
      ? ["You've felled every challenger I keep.", "But the pit always thirsts for more —", "care for a rematch with the " + foeName + "?"]
      : wins === 0
        ? ["So you fancy yourself a fighter?", "Down here, names mean nothing —", "only who's left standing.", "First blood: the " + foeName + "."]
        : ["Back for more, are you?", "Challenger " + (idx + 1) + " of " + total + ":", "the " + foeName + " awaits your blade."];
    this.dialogue = {
      name: n.name, page: 0, portrait: n.portrait, lines: [intro],
      onClose: () => {
        this.prompt = { sel: 0, text: "Enter the pit against the " + foeName + "?",
          onYes: () => this.startArenaFight(idx), onNo: () => {} };
      },
    };
  }
  startArenaFight(idx) {
    this.dialogue = this.prompt = null;
    this.enterBattle({ type: ARENA_FOES[idx], alive: true, arena: true, arenaIdx: idx });
  }

  /* ------------------------------- inn rest ------------------------------ */
  /* the innkeeper's offer: 250 gold for a night's sleep that heals to full */
  offerInnRest() {
    const p = this.player;
    const full = p.hp >= p.maxhp && p.mp >= p.maxmp
      && p.party.every(m => (m.hp ?? m.maxhp) >= m.maxhp && (m.mp ?? m.maxmp) >= m.maxmp);
    if (full) { this.flash = { text: "You're healthy already — no need to rest.", t: 1700 }; return; }
    this.prompt = { sel: 0, text: "Rest at the inn for 250 gold?",
      onYes: () => this.restAtInn(), onNo: () => {} };
  }
  restAtInn() {
    const p = this.player;
    if (p.gold < 250) { this.flash = { text: "Not enough gold.", t: 1600 }; this.audio.play("cancel"); return; }
    p.gold -= 250;
    this.audio.play("buy");
    this.sleeping = { t: 0, dur: 2200, healed: false };   // fade to black, heal, fade back
    p.moving = false; p.frame = 0;
  }
  /* advance the blackout: heal at the darkest point, wake refreshed at the end */
  updateSleep(dt) {
    const s = this.sleeping; s.t += dt;
    if (!s.healed && s.t >= s.dur / 2) {
      const p = this.player;
      p.hp = p.maxhp; p.mp = p.maxmp;
      for (const m of p.party) { m.hp = m.maxhp; m.mp = m.maxmp; }   // allies recover HP and MP too
      s.healed = true;
    }
    if (s.t >= s.dur) {
      this.sleeping = null;
      this.flash = { text: "You wake fully rested.", t: 1800 };
    }
  }

  /* open the "Name the Contact" entry box before the recruit finalises */
  beginNameContact(n) {
    if (this.hasAlly()) return;
    this.naming = { title: "NAME THE CONTACT", buf: "ELARA", onDone: name => this.recruitAlly(n, name) };
  }

  /* Elara joins: add to the party, drop her from the inn, start her following */
  recruitAlly(n, name) {
    const p = this.player;
    if (this.hasAlly()) return;
    const nm = (name || n.name).toUpperCase();
    const lv = p.lv;
    p.party.push({
      id: "ally", name: nm, sprite: n.sprite,
      lv, exp: 0, expNext: 24 + (lv - 1) * 12,        // Elara levels up alongside the hero
      maxhp: 28 + lv * 4, hp: 28 + lv * 4,
      maxmp: 10 + lv * 3, mp: 10 + lv * 3,          // a healer: deep MP, a light blade
      atk: 6 + lv, def: 3 + ((lv / 2) | 0),
      skills: [],                                  // her equipped skill slots (shared catalog)
      healSlot: "heal",                            // her extra green slot: healing spells only
      equip: { weapon: null, armor: null },        // her worn gear (shared catalog)
    });
    this.removeContactFromInn();
    this.seedTrail();
    this.completeQuest("find_contact");
    this.flash = { text: nm + " joined the party!", t: 1800 };
  }

  /* prime the follow-trail so a new follower doesn't snap from the origin */
  seedTrail() {
    const p = this.player;
    this.trail = Array.from({ length: 80 }, () => ({ x: p.x, y: p.y, face: p.face, moving: false, frame: 0 }));
  }

  /* ------------------------------- quest log ----------------------------- */
  hasQuest(id) { return this.quests.some(q => q.id === id); }
  /* push a stacked toast (quest updates etc.) — these queue rather than clobber,
     so several can fire on the same beat (e.g. two quests complete at once). */
  pushNotif(text, color) {
    if (this.audio) this.audio.play("quest");
    this.notifs.push({ text, color: color || "#ffe9b0", t: 2600, max: 2600 });
    if (this.notifs.length > 4) this.notifs.shift();   // cap the stack
  }
  /* ----------------------------- achievements ---------------------------- *
   * Per-playthrough: `this.ach` is reset on New Game and stored in the save
   * file (see saveGame/loadGame), so each run keeps its own trophy case. */
  unlockAch(id) {
    if (this.ach[id]) return;                          // already earned this run
    const a = ACHIEVEMENTS.find(x => x.id === id);
    if (!a) return;
    this.ach[id] = Date.now();
    this.pushNotif("★  Achievement:  " + a.name, "#ffe9a0");
  }
  /* re-evaluate every achievement against live state; unlock newly-earned ones.
   * Idempotent and cheap, so it's safe to call each tick. */
  checkAchievements() {
    if (!this.player || !this.stats) return;
    // only while actually playing: never on the title, difficulty, name, save or game-over screens
    if (this.state !== "overworld" && this.state !== "battle") return;
    for (const a of ACHIEVEMENTS) {
      if (!this.ach[a.id] && a.test(this)) this.unlockAch(a.id);
    }
  }

  /* add a new quest (active) unless it's already in the log */
  addQuest(id) {
    if (!QUESTS[id] || this.hasQuest(id)) return;
    this.quests.push({ id, done: false });
    this.pushNotif("New Quest:  " + QUESTS[id].name, "#ffd479");
  }
  /* mark an existing quest complete */
  completeQuest(id) {
    const q = this.quests.find(q => q.id === id);
    if (q && !q.done) { q.done = true; this.pushNotif("Quest Complete:  " + QUESTS[id].name, "#9cf0a0"); }
  }
  /* the active (first unfinished) quest, or null if all are done */
  activeQuest() { return (this.quests || []).find(q => !q.done) || null; }
  /* tile {tx,ty} in the CURRENT area to point the minimap's quest marker at, or
     null if the objective isn't reachable from here. */
  questMarkerTile() {
    const q = this.activeQuest(); if (!q) return null;
    const w = this.world, area = this.area;
    const eastExit = () => {
      const ex = (w.exits || []).find(e => e.side === "east");
      return ex ? { tx: MAP_W - 2, ty: (ex.ty0 + ex.ty1) / 2 } : null;
    };
    const portalTo = pred => { const pp = (w.portals || []).find(pred); return pp ? { tx: pp.tx, ty: pp.ty } : null; };
    // inside a Koro building, the way onward is always back out the door
    const doorOut = () => portalTo(p => p.to === "koro" || p.to === "worldmap");
    if (q.id === "defeat_troll") {
      const boss = (this.enemies || []).find(e => e.alive && ENEMY_TYPES[e.type] && ENEMY_TYPES[e.type].boss);
      if (boss) return { tx: boss.x / TILE, ty: boss.y / TILE - 0.5 };
      return eastExit();
    }
    if (q.id === "find_contact") {
      const elara = (this.npcs || []).find(n => n.ally);
      if (elara) return { tx: elara.x / TILE, ty: elara.y / TILE - 0.5 };
      if (area === "koro") return portalTo(p => p.to === "koro_inn");
      if (area === "worldmap") return portalTo(p => p.to === "koro");
      return doorOut() || eastExit();
    }
    if (q.id === "reach_xalkorr") {
      if (area === "worldmap") return portalTo(p => p.to === "xalkorr");
      if (area === "koro") return portalTo(p => p.to === "worldmap");
      return doorOut() || eastExit();
    }
    return eastExit();   // reach_koro (default): press on east toward town
  }

  /* advance the quest log when the hero first sets foot in an area */
  updateQuestsForArea(id) {
    if (id === "room3") this.addQuest("defeat_troll");
    else if (id === "koro") {
      this.completeQuest("reach_koro");
      this.completeQuest("defeat_troll");
      this.addQuest("find_contact");
    }
    else if (id === "xalkorr") this.completeQuest("reach_xalkorr");
  }

  /* --------------------------- mercenary ambush -------------------------- */
  /* Four mercenaries stride in through the inn door and confront the party.
   * Spawned at the doorway, they walk to confront positions; once all have
   * arrived their leader speaks, then the screen drops into a battle. */
  startMercScene() {
    const door = (this.world.portals && this.world.portals[0]) || { tx: 21, ty: 22 };
    const px = (tx) => tx * TILE + TILE / 2, py = (ty) => (ty + 1) * TILE;
    // staggered spawns at the door, fanning out to confront the party near the bar
    const plan = [
      { tx: 26, ty: 11, delay: 0,   sx: door.tx,     sy: door.ty },
      { tx: 25, ty: 13, delay: 160, sx: door.tx - 1, sy: door.ty },
      { tx: 26, ty: 14, delay: 320, sx: door.tx + 1, sy: door.ty },
      { tx: 24, ty: 12, delay: 480, sx: door.tx,     sy: door.ty - 1 },
    ];
    this.cutscene = {
      type: "merc", t: 0, talked: false,
      actors: plan.map(a => ({
        x: px(a.sx), y: py(a.sy), tx: a.tx, ty: a.ty,
        delay: a.delay, moving: false, face: 1, frame: 0, animT: 0,
      })),
    };
    this.player.moving = false; this.player.frame = 0;
  }
  updateCutscene(dt) {
    const cs = this.cutscene; cs.t += dt;
    const px = (tx) => tx * TILE + TILE / 2, py = (ty) => (ty + 1) * TILE;
    let allArrived = true;
    for (const a of cs.actors) {
      if (cs.t < a.delay) { allArrived = false; continue; }
      const dx = px(a.tx) - a.x, dy = py(a.ty) - a.y, dist = Math.hypot(dx, dy);
      if (dist > 3) {
        const step = SPEED * 0.95 * (dt / (1000 / 60)), m = Math.min(step, dist);
        a.x += (dx / dist) * m; a.y += (dy / dist) * m;
        a.face = dx >= 0 ? 1 : -1; a.moving = true;
        a.animT += dt;
        if (a.animT > 1000 / 8) { a.animT = 0; a.frame = (a.frame + 1) % ANIM_FRAMES.merc_idle; }
        allArrived = false;
      } else { a.moving = false; a.frame = 0; }
    }
    if (allArrived && !cs.talked) {
      cs.talked = true;
      this.dialogue = {
        name: "MERCENARY", page: 0, portrait: "merc_idle_0",
        lines: [
          ["That's far enough. Our boss has new orders—", "and you two aren't in them anymore."],
          ["Nothing personal. Just business."],
        ],
        onClose: () => this.beginMercBattle(),
      };
    }
  }
  /* the parley ends — drop straight into the fight (one Mercenary stands in for
   * the band until the battle engine can field a whole group). */
  beginMercBattle() {
    this.mercSceneDone = true;
    this.cutscene = null;
    this.enterBattle({ type: "mercenary", alive: true, scripted: true });
  }

  /* read a signboard the hero is standing in front of */
  tryReadSign() {
    const p = this.player, ptx = Math.floor(p.x / TILE), pty = Math.floor(p.y / TILE);
    for (const s of (this.world.signs || [])) {
      if (Math.abs(ptx - s.tx) <= 1 && Math.abs(pty - s.ty) <= 1) {
        this.dialogue = { name: "", page: 0, lines: [s.text] };
        return true;
      }
    }
    return false;
  }

  /* bump the sealed (purple) house door */
  tryLockedDoor() {
    const p = this.player, ptx = Math.floor(p.x / TILE), pty = Math.floor(p.y / TILE);
    for (const d of (this.world.lockedDoors || [])) {
      if (d.needsAlly && this.hasAlly()) continue;   // Elara joined — the door now opens (handled by the portal)
      if (Math.abs(ptx - d.tx) <= 1 && Math.abs(pty - d.ty) <= 1) {
        const lines = d.text || ["The door is locked.", "No one answers."];
        this.dialogue = { name: "", page: 0, lines: [lines] };
        return true;
      }
    }
    return false;
  }

  /* ----------------------------- name-entry box -------------------------- */
  namingKey(key) {
    const nm = this.naming;
    if (key === "enter") {
      const done = nm.onDone, val = nm.buf.trim();
      this.naming = null; done(val);
    } else if (key === "backspace") {
      nm.buf = nm.buf.slice(0, -1);
    } else if (/^[a-z0-9 ]$/i.test(key) && nm.buf.length < 10) {
      nm.buf += key.length === 1 ? key.toUpperCase() : "";
    }
  }

  /* ------------------------------- storefront ---------------------------- */
  shopKey(key) {
    const shop = SHOPS[this.shop.id], n = shop.wares.length;
    if (key === "escape" || key === "m") { this.shop = null; return; }
    if (key === "arrowup" || key === "w") this.shop.sel = (this.shop.sel + n - 1) % n;
    else if (key === "arrowdown" || key === "s") this.shop.sel = (this.shop.sel + 1) % n;
    else if (key === "enter" || key === " ") this.confirmBuy(shop.wares[this.shop.sel]);
  }
  ownsWare(w) {
    const p = this.player;
    if (w.type === "item") return false;               // consumables: buy as many as you like
    return w.type === "skill" ? (p.boughtSkills.includes(w.id) || p.skills.includes(w.id))
                              : p.equipOwned.includes(w.id);
  }
  /* ask before spending: refusals (owned / too poor) answer straight away */
  confirmBuy(w) {
    if (this.ownsWare(w)) { this.flash = { text: "You already have that.", t: 1200 }; this.audio.play("cancel"); return; }
    if (this.player.gold < w.price) { this.flash = { text: "Not enough gold.", t: 1200 }; this.audio.play("cancel"); return; }
    const name = w.type === "skill" ? SKILL_BY_ID[w.id].name : w.type === "item" ? ITEM_BY_ID[w.id].name : EQUIP_BY_ID[w.id].name;
    this.prompt = { sel: 0, text: "Buy " + name + " for " + w.price + " gold?", onYes: () => this.buyWare(w), onNo: () => {} };
  }
  buyWare(w) {
    const p = this.player;
    if (this.ownsWare(w)) { this.flash = { text: "You already have that.", t: 1200 }; this.audio.play("cancel"); return; }
    if (p.gold < w.price) { this.flash = { text: "Not enough gold.", t: 1200 }; this.audio.play("cancel"); return; }
    p.gold -= w.price;
    this.audio.play("buy");
    if (w.type === "item") {
      p.items[w.id] = (p.items[w.id] || 0) + 1;
      this.flash = { text: "Bought a " + ITEM_BY_ID[w.id].name + "!  (" + p.items[w.id] + " carried)", t: 1600 };
    } else if (w.type === "skill") {
      p.boughtSkills.push(w.id);
      this.flash = { text: "Learned " + SKILL_BY_ID[w.id].name + "!", t: 1600 };
    } else {
      p.equipOwned.push(w.id);
      this.flash = { text: "Bought " + EQUIP_BY_ID[w.id].name + "!", t: 1600 };
    }
  }

  /* ----------------------- monster trading cards ------------------------- */
  cardShopKey(key) {
    const cs = this.cardshop;
    if (cs.reveal) {                                 // dismiss the pack-opening reveal
      if (key === "enter" || key === " " || key === "escape" || key === "m") {
        cs.reveal = null; this.audio.play("move");
      }
      return;
    }
    const n = CARD_PACKS.length;
    if (key === "escape" || key === "m") { this.cardshop = null; return; }
    if (key === "arrowup" || key === "w") { cs.sel = (cs.sel + n - 1) % n; this.audio.play("move"); }
    else if (key === "arrowdown" || key === "s") { cs.sel = (cs.sel + 1) % n; this.audio.play("move"); }
    else if (key === "enter" || key === " ") {
      const pack = CARD_PACKS[cs.sel];
      if (this.player.gold < pack.price) { this.flash = { text: "Not enough gold.", t: 1200 }; this.audio.play("cancel"); return; }
      this.prompt = { sel: 0, text: "Buy a " + pack.name + " for " + pack.price + " gold?", onYes: () => this.buyCardPack(pack), onNo: () => {} };
    }
  }
  /* roll `pack.count` monster types, weighted by each foe's card rarity */
  rollCards(pack) {
    const pool = [];
    for (const t of CARD_MONSTERS) {
      if (CARD_INFO[t].arena) continue;               // arena foes are earned in the pit, not sold in packs
      const w = pack.weights[CARD_INFO[t].rarity] || 1;
      for (let i = 0; i < w; i++) pool.push(t);
    }
    const out = [];
    for (let i = 0; i < pack.count; i++) out.push(pool[(Math.random() * pool.length) | 0]);
    return out;
  }
  buyCardPack(pack) {
    const p = this.player;
    if (p.gold < pack.price) { this.flash = { text: "Not enough gold.", t: 1200 }; this.audio.play("cancel"); return; }
    p.gold -= pack.price;
    this.audio.play("buy");
    if (!p.cards) p.cards = {};
    const got = this.rollCards(pack), isNew = [];
    for (const t of got) {
      if (!p.cards[t]) isNew.push(t);
      p.cards[t] = (p.cards[t] || 0) + 1;
    }
    this.cardshop.reveal = { cards: got, isNew };    // shown over the shop until dismissed
  }

  startIntro() {
    const nm = this.player.name;
    this.dialogue = {
      name: nm, page: 0,
      lines: [
        [AREA_NAME + ", at last.", "Quiet... but the air carries", "the scent of something restless."],
        ["I should press on toward", "the town of Koro.", "But mind what stalks the grass."],
      ],
    };
  }
  showQueuedDialogue() {
    if (this.queuedDialogue) { this.dialogue = this.queuedDialogue; this.queuedDialogue = null; }
  }
  advanceDialogue() {
    if (!this.dialogue) return;
    this.dialogue.page++;
    if (this.dialogue.page >= this.dialogue.lines.length) {
      const cb = this.dialogue.onClose; this.dialogue = null;
      if (cb) cb();                                  // chain scripted scenes
    }
  }

  beginTransition(to) { this.exiting = true; this.exitTo = to; }

  resetRunStats() {
    this.stats = freshRunStats();
    this.ach = {};               // fresh run -> empty trophy case
    this.runId = "r_" + Date.now() + "_" + Math.floor(Math.random() * 1e6).toString(36);
  }

  /* the hero's base stats at a given level (level-ups add +6 HP, +2 MP, +2 ATK, +1 DEF) */
  expectedBase(lv) {
    return { maxhp: 30 + 6 * (lv - 1), maxmp: 8 + 2 * (lv - 1), atk: 9 + 2 * (lv - 1), def: 5 + 1 * (lv - 1) };
  }

  /* enter the You Died screen — called from endBattle on a loss */
  beginGameOver() {
    const hardcore = this.difficulty === "hardcore";
    if (hardcore && this.runId) {                // permadeath: wipe this run's saves
      this.writeSaves(this.listSaves().filter(s => s.runId !== this.runId));
    }
    // Continue needs a save from THIS run; without one, only Home is offered (and the screen says why)
    const canContinue = !hardcore && this.listSaves().some(s => s.runId === this.runId);
    this.gameover = { sel: canContinue ? 0 : 1, canContinue };
    this.notifs = [];                            // no leftover toasts on the death screen
    this.state = "gameover"; this.fade = 0;
    this.battle = null; this.encounter = null;
  }

  gameoverKey(key) {
    const g = this.gameover; if (!g) return;
    if (key === "arrowleft" || key === "a" || key === "arrowright" || key === "d") {
      if (g.canContinue) g.sel ^= 1;             // toggle Continue / Home
    } else if (key === "enter" || key === " ") {
      const pickHome = !g.canContinue || g.sel === 1;
      this.gameover = null;
      if (pickHome) {
        this.titleSel = 0;
        this.beginTransition("title");
      } else {
        // Continue from death: load this run's most recent save and revive at full HP/MP
        const mine = this.listSaves().find(s => s.runId === this.runId);
        if (mine && this.loadGame(mine.id)) {
          const p = this.player;
          p.hp = p.maxhp; p.mp = p.maxmp;
          for (const m of p.party) { m.hp = m.maxhp; m.mp = m.maxmp; }   // the whole party revives
          this.beginTransition("overworld");
        } else { this.newGame(); this.titleSel = 0; this.beginTransition("title"); }
      }
    }
  }

  /* ------------------------------ save / load ----------------------------
   * Saves live in a list under localStorage key SAVE_KEY ("game_saves_v1").
   * Each entry has its own id + timestamp; a new entry is pushed every
   * time the player saves (manual or autosave). Cap = SAVE_CAP. */
  /* parsed once and cached: the title and save-select screens ask every frame */
  listSaves() {
    if (!this._saves) {
      try { this._saves = JSON.parse(localStorage.getItem(SAVE_KEY)) || []; }
      catch (e) { this._saves = []; }
    }
    return this._saves.slice();
  }
  /* returns false if the browser refused the write (storage full / disabled) */
  writeSaves(list) {
    this._saves = list.slice(0, SAVE_CAP);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this._saves)); return true; }
    catch (e) { return false; }
  }
  hasSave() { return this.listSaves().length > 0; }
  deleteSave(id) {
    this.writeSaves(this.listSaves().filter(s => s.id !== id));
  }
  saveGame(silent) {
    if (this.difficulty === "hardcore") return;       // permadeath: no saves, ever (no save-scumming)
    const p = this.player;
    const dead = {};                                  // per-area defeated-enemy flags
    for (const id in this.areas) dead[id] = this.areas[id].enemies.map(e => !e.alive);
    const now = Date.now();
    const data = {
      id: "s_" + now + "_" + Math.floor(Math.random() * 1e6).toString(36),
      runId: this.runId || null,
      v: 3, name: p.name, lv: p.lv, exp: p.exp, expNext: p.expNext,
      hp: p.hp, maxhp: p.maxhp, mp: p.mp, maxmp: p.maxmp, atk: p.atk, def: p.def,
      gold: p.gold, skills: p.skills.slice(), boughtSkills: p.boughtSkills.slice(),
      party: p.party.map(m => ({ ...m })),
      cards: { ...(p.cards || {}) },
      items: { ...(p.items || {}) },
      ach: { ...this.ach },                            // this run's earned achievements
      equipOwned: p.equipOwned.slice(), equip: { ...p.equip },
      chestsOpened: Object.fromEntries(Object.keys(this.areas)
        .filter(id => this.areas[id].chests)
        .map(id => [id, this.areas[id].chests.map(c => !!c.opened)])),
      area: this.area, dead, difficulty: this.difficulty,
      mercSceneDone: !!this.mercSceneDone, mercDefeated: !!this.mercDefeated,
      quests: this.quests.map(q => ({ id: q.id, done: !!q.done })),
      stats: { ...this.stats, skillUses: { ...this.stats.skillUses } },
      px: p.x, py: p.y, at: now,
    };
    const list = this.listSaves();
    list.unshift(data);
    const ok = this.writeSaves(list);
    if (!silent) this.flash = { text: ok ? "Game saved!" : "Save failed.", t: 1500 };
  }
  /* loadGame(id?) — loads the save with the given id, or the most recent. */
  loadGame(id) {
    const list = this.listSaves();
    const data = id ? list.find(s => s.id === id) : list[0];
    if (!data) return false;
    // start from a freshly built world, so nothing from the run that was just
    // played (a recruited Elara, an opened gate, dead enemies) leaks into this save
    this.newGame();
    const p = this.player;
    Object.assign(p, {
      name: data.name, lv: data.lv, exp: data.exp, expNext: data.expNext,
      hp: data.hp, maxhp: data.maxhp, mp: data.mp, maxmp: data.maxmp,
      atk: data.atk, def: data.def, gold: data.gold, skills: (data.skills || []).slice(),
      x: data.px, y: data.py,
    });
    p.boughtSkills = (data.boughtSkills || []).slice();
    p.cards = { ...(data.cards || {}) };
    p.items = { ...(data.items || {}) };
    p.party = (data.party || []).map(m => {
      const lv = (data.lv || p.lv || 1);
      return {
        skills: [], equip: { weapon: null, armor: null },
        maxmp: 6 + lv * 2, mp: 6 + lv * 2,
        ...m,
        equip: { weapon: null, armor: null, ...(m.equip || {}) },
        skills: Array.isArray(m.skills) ? m.skills.slice() : [],
        healSlot: m.healSlot === undefined ? "heal" : m.healSlot,   // older saves: start with Healing
      };
    });
    if (data.equipOwned) p.equipOwned = data.equipOwned.slice();
    if (data.equip) p.equip = { weapon: data.equip.weapon || null, armor: data.equip.armor || null };
    const co = data.chestsOpened;
    if (co && !Array.isArray(co)) {                               // per-area map (current format)
      for (const id in this.areas) {
        const cs = this.areas[id].chests; if (cs && co[id]) cs.forEach((c, i) => { c.opened = !!co[id][i]; });
      }
    } else if (Array.isArray(co)) {                              // back-compat: flat forest array
      (this.areas.forest.chests || []).forEach((c, i) => { c.opened = !!co[i]; });
    } else if (this.areas.forest.chests && this.areas.forest.chests[0]) {
      this.areas.forest.chests[0].opened = !!data.chestOpened;   // back-compat: v3 single chest
    }
    const dead = data.dead || { forest: data.dead };  // tolerate v1 saves (flat array)
    for (const id in this.areas)
      this.areas[id].enemies.forEach((e, i) => { e.alive = !(dead[id] && dead[id][i]); });
    this.mercDefeated = !!data.mercDefeated;
    // older builds let you run from the inn fight, which left saves with the scene
    // played but the gate shut forever; let the scene play again in that case
    this.mercSceneDone = !!data.mercSceneDone && this.mercDefeated;
    // restore the quest log (tolerate old saves with none)
    this.quests = Array.isArray(data.quests) && data.quests.length
      ? data.quests.filter(q => QUESTS[q.id]).map(q => ({ id: q.id, done: !!q.done }))
      : [{ id: "reach_koro", done: false }];
    if (this.mercDefeated) openKoroGate(this.areas.koro);   // restore the opened gate
    this.cutscene = null;
    if (data.difficulty) this.difficulty = data.difficulty;
    this.difficultySel = { casual: 0, normal: 1, hard: 2, hardcore: 3 }[this.difficulty] ?? 1;
    if (data.stats) this.stats = { ...freshRunStats(), ...data.stats, skillUses: { ...(data.stats.skillUses || {}) }, byType: { ...(data.stats.byType || {}) }, visited: { ...(data.stats.visited || {}) } };
    else this.resetRunStats();
    this.ach = { ...(data.ach || {}) };               // this run's earned achievements
    // older builds handed out Geared Up (for the starting gear) and Skill Master
    // (just for opening the Skills screen) unfairly; take them back unless this
    // save really qualifies (they re-earn as soon as it does)
    for (const id of ["geared_up", "spellsword"]) {
      const a = ACHIEVEMENTS.find(x => x.id === id);
      if (this.ach[id] && !a.test(this)) delete this.ach[id];
    }
    this.runId = data.runId || ("r_load_" + Date.now());
    this.area = this.areas[data.area] ? data.area : "forest";
    this.world = this.areas[this.area];
    this.enemies = this.world.enemies;
    this.npcs = this.world.npcs || [];
    if (this.hasAlly()) this.removeContactFromInn();   // she's following the hero, not sitting at her table
    this.applyEnemyFootprints();                        // a slain troll no longer blocks its lair
    if (p.party.length) this.seedTrail();
    // never resume onto a corpse: repair a missing/zero stat block to the level's
    // formula values
    const eb = this.expectedBase(Number.isFinite(p.lv) && p.lv >= 1 ? p.lv : (p.lv = 1));
    if (!(p.maxhp > 0)) p.maxhp = eb.maxhp;
    if (!(p.maxmp >= 0)) p.maxmp = eb.maxmp;
    if (!(p.atk > 0)) p.atk = eb.atk;
    if (!(p.def > 0)) p.def = eb.def;
    if (!(p.hp > 0)) { p.hp = p.maxhp; p.mp = p.maxmp; }
    this.introShown = true;
    this.portalArmed = false;                             // a save made beside a door doesn't fire it
    return true;
  }

  resize() {
    this.cv.width = Math.min(innerWidth, 1280);
    this.cv.height = Math.min(innerHeight, 800);
    this.ctx.imageSmoothingEnabled = false;   // crisp pixel-art scaling (resize resets ctx state)
  }

  /* feet-box collision against blocked tiles */
  blockedAt(px, py) {
    const half = 9;                     // feet half-width
    for (const [ox, oy] of [[-half, 0], [half, 0], [0, -half], [0, half], [-half,-half],[half,half]]) {
      const tx = Math.floor((px + ox) / TILE), ty = Math.floor((py + oy) / TILE);
      if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return true;
      if (this.world.blocked[ty][tx]) return true;
    }
    return false;
  }

  update(dt) {
    this.t += dt;

    // age out stacked toast notifications (they advance in every screen/state)
    if (this.notifs && this.notifs.length) {
      for (const nft of this.notifs) nft.t -= dt;
      this.notifs = this.notifs.filter(nft => nft.t > 0);
    }

    this.checkAchievements();   // unlock any newly-earned trophies (idempotent)

    // area-to-area transition: fade to black, swap rooms, fade back in
    if (this.transition) {
      const tr = this.transition;
      if (tr.phase === "out") {
        this.fade = Math.min(1, this.fade + dt / 300);
        if (this.fade >= 1) { this.enterArea(tr.to, tr.entry, tr.autosave); tr.phase = "in"; }
      } else {
        this.fade = Math.max(0, this.fade - dt / 450);
        if (this.fade <= 0) { this.transition = null; this.showQueuedDialogue(); }
      }
      if (this.flash) { this.flash.t -= dt; if (this.flash.t <= 0) this.flash = null; }
      if (this.autosaveAnim) { this.autosaveAnim.t -= dt; if (this.autosaveAnim.t <= 0) this.autosaveAnim = null; }
      return;
    }

    // fade-in on load; fade-out then switch when transitioning
    if (this.exiting) {
      this.fade = Math.min(1, this.fade + dt / 380);
      if (this.fade >= 1) {
        this.state = this.exitTo; this.exiting = false;
        if (this.state === "prologue") this.startPrologue();
        if (this.state === "overworld" && !this.introShown) { this.introShown = true; this.startIntro(); }
        else if (this.state === "overworld") this.showQueuedDialogue();
      }
    } else if (this.fade > 0) {
      this.fade = Math.max(0, this.fade - dt / 600);
    }

    if (this.flash) { this.flash.t -= dt; if (this.flash.t <= 0) this.flash = null; }

    // keep the on-canvas world HUD hidden unless we're roaming
    const wantHud = this.state === "overworld" ? "block" : "none";
    if (this.hud && this.hud.style.display !== wantHud) this.hud.style.display = wantHud;
    const hudName = areaName(this.area);
    if (this.hudArea && this.hudArea.textContent !== hudName) this.hudArea.textContent = hudName;

    if (this.state === "prologue") { this.updatePrologue(dt); return; }
    if (this.state === "battle") { this.updateBattle(dt); return; }
    if (this.state !== "overworld") return;

    const p = this.player;

    // enemies animate (idle / alert); count down timers
    for (const e of this.enemies) if (e.alive) e.animT += dt;
    if (this.encounterCD > 0) this.encounterCD -= dt;
    if (this.bossTalkCD > 0) this.bossTalkCD -= dt;
    if (this.portalCD > 0) this.portalCD -= dt;
    for (const n of (this.npcs || [])) n.animT += dt;
    if (this.autosaveAnim) { this.autosaveAnim.t -= dt; if (this.autosaveAnim.t <= 0) this.autosaveAnim = null; }

    if (this.sleeping) { this.updateSleep(dt); p.moving = false; p.frame = 0; return; }   // inn blackout
    if (this.encounter) { this.updateEncounter(dt); return; }
    if (this.cutscene) { this.updateCutscene(dt); return; }   // scripted scene: actors move, player frozen
    if (this.ui || this.dialogue || this.prompt || this.shop || this.cardshop || this.naming) { p.moving = false; p.frame = 0; return; }  // paused for UI
    this.updateWanderers(dt);

    const k = this.keys;
    let dx = 0, dy = 0;
    if (k["a"] || k["arrowleft"])  dx -= 1;
    if (k["d"] || k["arrowright"]) dx += 1;
    if (k["w"] || k["arrowup"])    dy -= 1;
    if (k["s"] || k["arrowdown"])  dy += 1;

    p.moving = dx !== 0 || dy !== 0;
    if (dx !== 0) p.face = dx > 0 ? 1 : -1;

    if (p.moving) {
      const len = Math.hypot(dx, dy) || 1;
      const run = (k["shift"]) ? RUN_MULT : 1;
      const step = SPEED * run * (dt / (1000 / 60));
      const nx = p.x + (dx / len) * step;
      const ny = p.y + (dy / len) * step;
      // resolve axes independently so we slide along walls
      if (!this.blockedAt(nx, p.y)) p.x = nx;
      if (!this.blockedAt(p.x, ny)) p.y = ny;
      // a living boss holds its ground: no slipping past it to the exit behind
      const boss = this.enemies.find(e => e.alive && ENEMY_TYPES[e.type].guardsEast);
      if (boss && p.x > boss.x - TILE * 2) p.x = boss.x - TILE * 2;

      p.animT += dt;
      if (p.animT > 1000 / WALK_FPS) { p.animT = 0; p.frame = (p.frame + 1) % 6; }
    } else {
      p.frame = 0; p.animT = 0;
    }

    // record the hero's pose so party followers can trail behind
    if (p.party.length) {
      this.trail.unshift({ x: p.x, y: p.y, face: p.face, moving: p.moving, frame: p.frame });
      if (this.trail.length > 120) this.trail.length = 120;
    }

    if (!this.dialogue && this.checkExits()) return;
    if (!this.dialogue && this.checkPortals()) return;
    if (!this.dialogue) this.checkEnemyProximity();
  }

  /* roaming foes wander around their spawn point: rest (lizards curl up and
     sleep), pick a spot within WANDER_RANGE tiles of home, walk to it (stopping
     at anything solid), rest again. They keep out of the area's safe zones. */
  updateWanderers(dt) {
    const RANGE = TILE * WANDER_RANGE, SPEED_PX = 0.75 * (dt / (1000 / 60));
    const restFor = ow => {
      const [lo, hi] = ow.nap || [1200, 3800];
      return lo + Math.random() * (hi - lo);
    };
    const safe = this.safeSpots(this.world), R = SAFE_ZONE * TILE;
    // distance from an enemy's body (feet minus half a tile, as in the encounter check) to the nearest safe spot
    const safeDist = (x, y) => {
      let d = Infinity;
      for (const s of safe) d = Math.min(d, Math.hypot(x - s.x, y - TILE / 2 - s.y));
      return d;
    };
    for (const e of this.enemies) {
      const ow = ENEMY_TYPES[e.type].ow;
      if (!e.alive || e.anim === "alert" || !ow.wander) continue;
      const w = e.wander || (e.wander = { wait: Math.random() * restFor(ow), tx: e.x, ty: e.y, moving: false });
      if (w.wait > 0) { w.wait -= dt; w.moving = false; continue; }
      if (!w.moving) {                                   // choose the next spot near home, outside the safe zones
        for (let tries = 0; tries < 8 && !w.moving; tries++) {
          const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * RANGE;   // even spread over the disc
          const tx = Math.max(TILE, Math.min(MAP_W * TILE - TILE, e.homeX + Math.cos(a) * r));
          const ty = Math.max(TILE, Math.min(MAP_H * TILE - TILE, e.homeY + Math.sin(a) * r));
          if (safeDist(tx, ty) > R) { w.tx = tx; w.ty = ty; w.moving = true; }
        }
        if (!w.moving) { w.wait = restFor(ow); continue; }   // nowhere suitable this time
      }
      const dx = w.tx - e.x, dy = w.ty - e.y, dist = Math.hypot(dx, dy);
      const nx = e.x + (dx / (dist || 1)) * Math.min(SPEED_PX, dist);
      const ny = e.y + (dy / (dist || 1)) * Math.min(SPEED_PX, dist);
      // a step may not enter a safe zone (one already inside may only move outward)
      const nd = safeDist(nx, ny);
      const intoSafe = nd <= R && nd <= safeDist(e.x, e.y);
      if (dist < 2 || intoSafe || this.blockedAt(nx, ny - TILE / 2)) {   // arrived, or bumped into something
        w.moving = false; w.wait = restFor(ow); continue;
      }
      if (Math.abs(dx) > 0.5) e.face = dx > 0 ? 1 : -1;
      e.x = nx; e.y = ny;
    }
  }
  /* pixel points roaming enemies keep SAFE_ZONE tiles away from: the area's
     start, every arrival point, every door tile and every map-edge exit.
     Built once per area. */
  safeSpots(w) {
    if (w._safe) return w._safe;
    const at = (tx, ty) => ({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 });
    const pts = [];
    if (w.spawn) pts.push(at(w.spawn.tx, w.spawn.ty));
    for (const k in (w.entries || {})) pts.push(at(w.entries[k].tx, w.entries[k].ty));
    for (const d of (w.portals || [])) pts.push(at(d.tx, d.ty));
    for (const ex of (w.exits || []))
      for (let ty = ex.ty0; ty <= ex.ty1; ty++) pts.push(at(ex.side === "east" ? MAP_W - 1 : 0, ty));
    return (w._safe = pts);
  }

  /* the door whose 3×3 trigger zone covers tile (tx,ty), if it's usable right now */
  portalAt(tx, ty) {
    const w = this.world;
    for (const d of (w.portals || [])) {
      if (d.needsAlly && !this.hasAlly()) continue;  // sealed until Elara joins
      if (d.gate && !w._gateOpen) continue;          // Koro's north gate: shut until the mercs are beaten
      if (Math.abs(tx - d.tx) <= 1 && Math.abs(ty - d.ty) <= 1) return d;
    }
    return null;
  }
  /* would standing at (px,py) trigger a door or map-edge exit in this area? */
  isWayOut(px, py) {
    const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE), w = this.world;
    if (this.portalAt(tx, ty)) return true;
    return (w.exits || []).some(ex => ty >= ex.ty0 && ty <= ex.ty1 && (ex.side === "east" ? tx >= MAP_W - 2 : tx <= 1));
  }

  /* leave through a doorway in the wall -> begin a fade to the next room */
  checkExits() {
    if (this.transition) return false;
    const p = this.player, tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
    for (const ex of (this.world.exits || [])) {
      if (ty < ex.ty0 || ty > ex.ty1) continue;
      const at = ex.side === "east" ? tx >= MAP_W - 2 : tx <= 1;
      if (at) { this.goToArea(ex.to, ex.entry, ex.autosave); return true; }
    }
    return false;
  }

  /* step within a tile of a door -> fade into / out of the interior. A door only
     arms once the hero has stood outside every door zone, so arriving next to the
     door you came through doesn't bounce you straight back. */
  checkPortals() {
    if (this.transition || this.portalCD > 0) return false;
    const p = this.player, d = this.portalAt(Math.floor(p.x / TILE), Math.floor(p.y / TILE));
    if (!this.portalArmed) { if (!d) this.portalArmed = true; return false; }
    if (d) { this.goToArea(d.to, d.entry, false); return true; }
    return false;
  }

  checkEnemyProximity() {
    const p = this.player;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const cfg = ENEMY_TYPES[e.type];
      const d = Math.hypot(p.x - e.x, p.y - (e.y - TILE / 2));
      if (cfg.boss) {                                 // bosses: gated by level, and they ask first
        // the troll guards the whole width of its lair: stepping up to its line counts as approaching
        const atLine = cfg.guardsEast && p.x >= e.x - TILE * 2.2;
        const near = d < TILE * 2.6 || atLine;
        if (!near) this.bossDeclined = false;          // stepped away: the next approach asks again
        if (near && !this.bossDeclined && !(this.bossTalkCD > 0)) {
          this.bossTalkCD = 5000;
          if (this.player.lv < (cfg.minLv || 1)) {   // too weak — only a warning
            this.dialogue = { name: this.player.name, page: 0, lines: cfg.warn || [["I'm no match for that. Not yet."]] };
          } else {                                    // ready — offer the fight
            this.prompt = { sel: 0, target: e, text: "Are you sure you want to start the fight?" };
          }
        }
      } else if (!(this.encounterCD > 0) && d < TILE * 1.7) {
        this.encounter = { phase: "roar", t: 0, target: e };
        e.anim = "alert"; e.animT = 0; this.audio.play("encounter"); return;
      }
    }
  }

  /* answer a yes/no prompt. Generic prompts carry onYes/onNo callbacks; the boss
   * fight prompt (no callbacks) falls through to the encounter-start path. */
  resolvePrompt(yes) {
    const pr = this.prompt; this.prompt = null;
    if (pr.onYes || pr.onNo) { if (yes) { if (pr.onYes) pr.onYes(); } else if (pr.onNo) pr.onNo(); return; }
    const target = pr.target;
    if (!yes) { this.bossDeclined = true; return; }   // not until the hero leaves and comes back
    this.encounter = { phase: "roar", t: 0, target };
    target.anim = "alert"; target.animT = 0; this.audio.play("encounter");
  }

  /* begin a fade-out; enterArea swaps the room once the screen is black */
  goToArea(to, entry, autosave) {
    this.transition = { to, entry, autosave: !!autosave, phase: "out" };
    this.encounter = null; this.player.moving = false; this.player.frame = 0;
  }
  enterArea(id, side, autosave) {
    this.area = id; this.world = this.areas[id]; this.enemies = this.world.enemies;
    this.npcs = this.world.npcs || [];
    const e = (this.world.entries && this.world.entries[side]) || this.world.spawn;
    this.player.x = e.tx * TILE + TILE / 2;
    this.player.y = e.ty * TILE + TILE / 2;
    this.encounter = null; this.dialogue = null; this.shop = null; this.cardshop = null; this.encounterCD = 1200; this.bossTalkCD = 0; this.bossDeclined = false;
    this.portalCD = 600;     // brief grace so we don't instantly re-trigger the door we arrived on
    this.portalArmed = false; // ...and doors stay off until the hero steps clear of their zones
    if (id === "koro" && this.stats && !(this.stats.visited || {}).koro) {
      this.queuedDialogue = { name: this.player.name, page: 0, lines: [   // first steps into town
        ["The Town of Koro.", "Civilization, at last."],
        ["I shall meet my contact at the", "Dragon Den Inn."],
      ]};
    }
    this.updateQuestsForArea(id);
    if (this.stats) { (this.stats.visited || (this.stats.visited = {}))[id] = true; this.checkAchievements(); }
    if (this.player.party.length) this.seedTrail();
    if (autosave && this.difficulty !== "hardcore") { this.saveGame(true); this.autosaveAnim = { t: 2000 }; }
  }

  /* roar -> whirl -> battle */
  updateEncounter(dt) {
    const e = this.encounter; e.t += dt;
    if (e.phase === "roar") {
      if (e.t > 950) {
        // snapshot the current overworld frame to spin during the whirl
        this.snapshot = document.createElement("canvas");
        this.snapshot.width = this.cv.width; this.snapshot.height = this.cv.height;
        this.snapshot.getContext("2d").drawImage(this.cv, 0, 0);
        e.phase = "whirl"; e.t = 0;
      }
    } else if (e.phase === "whirl") {
      if (e.t > 1050) { const tgt = e.target; this.encounter = null; this.enterBattle(tgt); }
    }
  }
  /* "hero" -> player; "ally" -> party member (or null if no ally). */
  getChar(target) {
    if (target === "ally") return this.player.party.find(m => m.id === "ally") || null;
    return this.player;
  }
  equipBonusFor(c, stat) {
    if (!c || !c.equip) return 0;
    let s = 0;
    for (const slot of EQUIP_SLOTS) { const id = c.equip[slot]; if (id) s += EQUIP_BY_ID[id][stat] || 0; }
    return s;
  }
  atkTotalFor(c) { return (c?.atk || 0) + this.equipBonusFor(c, "atk"); }
  defTotalFor(c) { return (c?.def || 0) + this.equipBonusFor(c, "def"); }
  equipBonus(stat) { return this.equipBonusFor(this.player, stat); }
  atkTotal() { return this.atkTotalFor(this.player); }
  defTotal() { return this.defTotalFor(this.player); }
  /* Slot count for a character (hero or ally) — driven off the hero's level. */
  slotCountFor() { return Math.floor(this.player.lv / 3); }

  /* pick the music track that matches the current screen (no-op if unchanged) */
  updateMusic() {
    const s = this.state, area = this.area || "";
    const foe = this.battle && this.battle.target && this.battle.target.type;
    const mercScene = this.cutscene && this.cutscene.type === "merc";
    let track;
    const bossFight = this.battle && this.battle.cfg && this.battle.cfg.boss;
    if (s === "gameover") track = "death";
    else if (s === "battle") track = bossFight ? "troll" : foe === "mercenary" ? "merc" : "battle";
    else if (s === "overworld") track = mercScene ? "merc"
      : area.startsWith("koro") ? "koro"
      : area === "worldmap" || area === "arena" ? "road"
      : area === "xalkorr" ? "xalkorr" : "overworld";
    else if (s === "prologue") track = this.prologue ? this.prologue.music : null;
    else if (s === "title" || s === "difficulty" || s === "name" || s === "saveselect") track = "title";
    else track = null;
    this.audio.playMusic(track);
  }

  loop(t) {
    const dt = Math.min(50, t - this.last); this.last = t;
    this.update(dt);
    this.updateMusic();
    this.render();
    requestAnimationFrame(tt => this.loop(tt));
  }
}
