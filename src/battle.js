/* Game battle methods (attached to the prototype) */
const SKILL_LUNGE_MS = 180;   // an enemy special's strike: faster than the 300ms normal lunge
Object.assign(Game.prototype, {

  /* ------------------------------- battle -------------------------------- */
  enterBattle(target) {
    this.state = "battle"; this.fade = 0;
    const cfg = ENEMY_TYPES[target.type];
    const am = this.player.party.find(m => m.id === "ally");   // Elara fights alongside the hero
    const m = { casual: 0.45, normal: 1, hard: 1.25, hardcore: 1.40 }[this.difficulty] ?? 1;
    const eHp = Math.max(1, Math.round(cfg.hp * m));
    const eAtk = Math.max(1, Math.round(cfg.atk * m));
    this.battle = {
      target, cfg,
      enemy: { name: cfg.name, hp: eHp, maxhp: eHp, atk: eAtk, def: cfg.def, hurtT: 0, dead: false, deathT: 0,
               meter: 0, meterMax: cfg.skillMeter || 60 },   // hidden charge meter for enemy skills
      ally: am ? {
        name: am.name, sprite: am.sprite, lv: am.lv ?? this.player.lv,
        // pull in her current pools and equip bonuses so battle reads everything off `b.ally`
        hp: am.hp ?? am.maxhp, maxhp: am.maxhp,
        mp: am.mp ?? (am.maxmp ?? 0), maxmp: am.maxmp ?? 0,
        atk: this.atkTotalFor(am), def: this.defTotalFor(am),
        skills: Array.isArray(am.skills) ? am.skills.slice() : [],
        healSlot: am.healSlot === undefined ? "heal" : am.healSlot,
        hurtT: 0, ko: false, lunge: 0,
      } : null,
      heroCmds: ["Attack", "Skill", "Item", "Defend", "Run"],
      allyCmds: ["Attack", "Skill", "Item", "Defend", "Run"],
      actor: "hero",
      cmds: ["Attack", "Skill", "Item", "Defend", "Run"], sel: 0,
      phase: "intro", step: "", timer: 1100, msg: cfg.intro,
      heroKO: false,
      heroLunge: 0, eLunge: 0, heroHurt: 0, allyLunge: 0, enemySkill: null, skillFlash: null,
      heroAttackStreak: 0,   // consecutive hero Attacks — 4 triggers the troll's combo punish

      defending: false, allyDefending: false, shieldBuff: false, allyShieldBuff: false,
      floats: [], animT: 0, fx: null, sub: null,
    };
  },
  battleMsg(s) { this.battle.msg = s; },
  calcDmg(atk, def) { return Math.max(1, atk - def + (Math.floor(Math.random() * 4) - 1)); },
  /* damage an enemy deals: atk² / (atk + def), ±10%, times the move's power.
     Defense softens a blow but can't erase it (with atk − def, armor soon cut
     ordinary hits to 1 and only specials hurt); a special of power 1.7 hits
     exactly 1.7× as hard as a normal attack. */
  enemyDmg(atk, def, power = 1) {
    const base = (atk * atk) / (atk + Math.max(0, def));
    return Math.max(1, Math.round(base * power * (0.9 + Math.random() * 0.2)));
  },

  /* critical-hit chance (as a fraction): the hero/ally crit at LV%, the enemy at
   * (maxHP / 20)% — so tougher foes land crits more often — capped at 10%, or the
   * big arena foes (20%+) turn fights into coin flips. */
  critChance(side) {
    if (side === "player") return Math.max(0, this.player.lv) / 100;
    return Math.min(0.10, Math.max(0, this.battle.enemy.maxhp / 20) / 100);
  },
  /* resolve a heal skill on its chosen target ("hero" | "ally"); healing a
     knocked-out character brings them back into the fight */
  applyHeal(sk) {
    const b = this.battle;
    const bonus = b.actor === "ally" ? HEALER_BONUS : 1;   // Elara is the party's healer
    if (sk.kind === "healall") {                     // Sanctuary: everyone standing or fallen
      const names = [];
      for (const who of b.ally ? ["hero", "ally"] : ["hero"]) {
        const got = this.healOne(who, Math.round(healAmount(sk, (who === "ally" ? b.ally : this.player).maxhp) * bonus));
        names.push((who === "ally" ? b.ally : this.player).name + " +" + got);
      }
      this.battleMsg(sk.name + " washes over the party!  (" + names.join(", ") + ")");
      return;
    }
    const who = b.healTarget || (b.actor === "ally" ? "ally" : "hero");
    const t = who === "ally" ? b.ally : this.player, wasDown = who === "ally" ? b.ally.ko : b.heroKO;
    const heal = this.healOne(who, Math.round(healAmount(sk, t.maxhp) * bonus));
    this.battleMsg(wasDown ? t.name + " is back on their feet!  (+" + heal + " HP)" : t.name + " restores " + heal + " HP!");
  },
  /* restore up to `amt` HP to "hero" | "ally" (reviving them if down); returns HP gained */
  healOne(who, amt) {
    const b = this.battle, t = who === "ally" ? b.ally : this.player;
    const hp = Math.max(0, t.hp), heal = Math.min(amt, t.maxhp - hp);
    t.hp = hp + heal;
    if (t.hp > 0) { if (who === "ally") b.ally.ko = false; else b.heroKO = false; }
    this.addFloat(who, "+" + heal, "#9cf0a0");
    return heal;
  },
  /* roll for a crit and, on success, scale the damage: hero/ally 3x–5x, enemy 2x–4x.
   * returns { dmg, crit }. */
  applyCrit(dmg, side) {
    if (Math.random() >= this.critChance(side)) return { dmg, crit: false };
    const mult = side === "player" ? (3 + Math.random() * 2) : (2 + Math.random() * 2);
    return { dmg: Math.max(1, Math.round(dmg * mult)), crit: true };
  },
  addFloat(who, val, color) { this.battle.floats.push({ who, text: "" + val, color, t: 900 }); },

  /* the enemy lands a blow on "hero" or "ally": applies defend/shield mitigation,
     hp + KO bookkeeping, and a damage float. Returns the damage dealt. */
  enemyHit(who, atkVal, announce, power = 1) {
    const b = this.battle;
    if (who === "ally") {
      let dmg = this.enemyDmg(atkVal, b.ally.def, power);
      const c = this.applyCrit(dmg, "enemy"); dmg = c.dmg;
      if (b.allyShieldBuff) { dmg = Math.max(1, Math.floor(dmg * 0.3)); b.allyShieldBuff = false; }
      else if (b.allyDefending) dmg = Math.max(1, Math.floor(dmg / 2));
      b.ally.hp = Math.max(0, b.ally.hp - dmg); b.ally.hurtT = 400;
      this.audio.play(c.crit ? "crit" : "hurt");
      this.addFloat("ally", dmg, c.crit ? "#ff3030" : "#ff8a8a");
      b.enemy.meter += Math.ceil(dmg * 0.5);          // dealing damage also charges its meter
      if (b.ally.hp <= 0) { b.ally.ko = true; this.battleMsg(b.ally.name + " is knocked out!"); }
      else if (c.crit) this.battleMsg("A CRITICAL blow! " + b.ally.name + " takes " + dmg + " damage!");
      else if (announce) this.battleMsg(b.ally.name + " takes " + dmg + " damage!");
      return dmg;
    }
    let dmg = this.enemyDmg(atkVal, this.defTotal(), power);
    const c = this.applyCrit(dmg, "enemy"); dmg = c.dmg;
    if (b.shieldBuff) { dmg = Math.max(1, Math.floor(dmg * 0.3)); b.shieldBuff = false; }
    else if (b.defending) dmg = Math.max(1, Math.floor(dmg / 2));
    this.player.hp = Math.max(0, this.player.hp - dmg); b.heroHurt = 400;
    this.audio.play(c.crit ? "crit" : "hurt");
    this.addFloat("hero", dmg, c.crit ? "#ff3030" : "#ff8a8a");
    b.enemy.meter += Math.ceil(dmg * 0.5);            // dealing damage also charges its meter
    // a fallen hero is only "down", not game over, while Elara still stands
    if (this.player.hp <= 0 && !b.heroKO) { b.heroKO = true; this.battleMsg(this.player.name + " is knocked out!"); }
    else if (c.crit) this.battleMsg("A CRITICAL blow! " + this.player.name + " takes " + dmg + " damage!");
    else if (announce) this.battleMsg(this.player.name + " takes " + dmg + " damage!");
    return dmg;
  },

  /* resolve a charged enemy skill (called at the impact frame) */
  applyEnemySkill(sk) {
    const b = this.battle, e = b.enemy, nm = "The " + e.name;
    if (sk.kind === "combo") {                       // Boulder Throw, then a Frenzy that buffs future turns
      const who = b.heroKO ? "ally" : (b.ally && !b.ally.ko && Math.random() < 0.4 ? "ally" : "hero");
      this.enemyHit(who, e.atk, true, sk.power || 1.7);
      e.atk = Math.round(e.atk * (sk.buff || 1.2));
      this.battleMsg(nm + " hurls a boulder and flies into a frenzy!");
    } else if (sk.kind === "heal") {
      const amt = Math.round(e.maxhp * (sk.heal || 0.25));
      const heal = Math.min(amt, e.maxhp - e.hp); e.hp += heal;
      this.addFloat("enemy", "+" + heal, "#9cf0a0");
      this.battleMsg(nm + " recovers " + heal + " HP!");
    } else if (sk.kind === "buff") {
      e.atk = Math.round(e.atk * (sk.buff || 1.3));
      this.battleMsg(nm + " works into a frenzy — its attack rises!");
    } else if (sk.kind === "double") {
      if (!b.heroKO) this.enemyHit("hero", e.atk, false, sk.power || 1);   // don't pile onto a downed hero
      if (b.ally && !b.ally.ko) this.enemyHit("ally", e.atk, false, sk.power || 1);
      this.battleMsg(nm + "'s " + sk.name + " tears through the party!");
    } else { // "hit" — a heavy single-target strike
      const allyUp = b.ally && !b.ally.ko;
      const who = b.heroKO ? "ally" : (allyUp && Math.random() < 0.4 ? "ally" : "hero");
      this.enemyHit(who, e.atk, true, sk.power || 1.5);
    }
  },

  grantRewards() {
    const p = this.player, b = this.battle, cfg = b.cfg, exp = cfg.exp, gold = cfg.gold;
    p.gold += gold;
    const levelups = [];                             // one entry per character who leveled

    // --- hero ---
    {
      const fromLv = p.lv, gains = { hp: 0, mp: 0, atk: 0, def: 0 }, newSkills = [];
      p.exp += exp;
      while (p.exp >= p.expNext) {                    // possibly several levels
        p.exp -= p.expNext; p.lv++; p.expNext += 12;
        p.maxhp += 6; p.maxmp += 2; p.atk += 2; p.def += 1;
        gains.hp += 6; gains.mp += 2; gains.atk += 2; gains.def += 1;
      }
      if (p.lv > fromLv) {
        p.hp = p.maxhp; p.mp = p.maxmp;
        for (const s of SKILLS) if (s.unlock > fromLv && s.unlock <= p.lv) newSkills.push(s.name);
        const totals = { hp: p.maxhp, mp: p.maxmp, atk: p.atk, def: p.def };
        levelups.push({ name: p.name, fromLv, toLv: p.lv, gains, totals, newSkills });
      }
    }

    // --- Elara (each recruited ally levels up too) ---
    for (const am of p.party) {
      if (am.id !== "ally") continue;
      if (am.lv == null) { am.lv = p.lv; am.exp = 0; am.expNext = 24 + (am.lv - 1) * 12; }  // back-compat for old saves
      const fromLv = am.lv, gains = { hp: 0, mp: 0, atk: 0, def: 0 };
      am.exp += exp;
      while (am.exp >= am.expNext) {
        am.exp -= am.expNext; am.lv++; am.expNext += 12;
        am.maxhp += 5; am.maxmp += 3; am.atk += 1; am.def += 1;     // healer: MP over muscle
        gains.hp += 5; gains.mp += 3; gains.atk += 1; gains.def += 1;
      }
      if (am.lv > fromLv) {
        am.hp = am.maxhp; am.mp = am.maxmp;            // level-up fully restores (and revives) her
        if (b.ally) {                                 // reflect into the live battle copy so it shows + persists
          b.ally.ko = false; b.ally.lv = am.lv;
          b.ally.hp = am.hp; b.ally.maxhp = am.maxhp;
          b.ally.mp = am.mp; b.ally.maxmp = am.maxmp;
          b.ally.atk = this.atkTotalFor(am); b.ally.def = this.defTotalFor(am);
        }
        const totals = { hp: am.maxhp, mp: am.maxmp, atk: am.atk, def: am.def };
        const learned = HEALER_KIT.filter(k => k.unlock > fromLv && k.unlock <= am.lv).map(k => SKILL_BY_ID[k.id].name);
        levelups.push({ name: am.name, fromLv, toLv: am.lv, gains, totals, newSkills: learned });
      }
    }

    // gear drop (e.g. goblins drop the Rusty Dagger)
    let drop = null;
    if (cfg.drop && Math.random() < cfg.drop.rate) {
      const g = EQUIP_BY_ID[cfg.drop.id];
      if (!p.equipOwned.includes(g.id)) p.equipOwned.push(g.id);
      drop = g.name;
    }
    b.levelups = levelups; b.levelIdx = 0;
    b.reward = { exp, gold, drop, leveled: levelups.length > 0 };
  },
  enemyDies() {
    const b = this.battle;
    b.phase = "enemy_die"; b.timer = 1300; b.enemy.dead = true; b.enemy.deathT = 0;
    this.stats.kills++;
    const bt = (this.stats.byType || (this.stats.byType = {}));   // per-type tally (powers some achievements)
    const et = b.target && b.target.type;
    if (et) bt[et] = (bt[et] || 0) + 1;
    this.battleMsg("The " + b.enemy.name + " collapses!");
  },
  afterHeroAction() {
    const b = this.battle;
    if (b.enemy.hp <= 0) return this.enemyDies();
    if (b.ally && !b.ally.ko) {                       // Elara now picks her own action
      b.actor = "ally"; b.cmds = b.allyCmds.slice();
      b.sel = 0; b.phase = "menu"; b.msg = "";
      b.allyDefending = false;
      return;
    }
    b.actor = "hero";
    b.phase = "enemy_pre"; b.timer = 600;
  },
  afterAllyAction() {
    const b = this.battle;
    if (b.enemy.hp <= 0) return this.enemyDies();
    b.actor = "hero";
    b.phase = "enemy_pre"; b.timer = 600;
  },
  /* begin the next round: the hero acts, unless he's down — then Elara carries on.
     Game over only fires when every party member has fallen. */
  startHeroTurn() {
    const b = this.battle;
    const allyUp = b.ally && !b.ally.ko;
    if (!b.heroKO) {
      b.actor = "hero"; b.cmds = b.heroCmds.slice();
      b.sel = 0; b.phase = "menu"; b.msg = "";
    } else if (allyUp) {
      b.actor = "ally"; b.cmds = b.allyCmds.slice();
      b.sel = 0; b.phase = "menu"; b.msg = ""; b.allyDefending = false;
    } else if (b.target && b.target.arena) {           // the pit never kills: the bout is simply lost
      b.phase = "lose"; b.msg = this.player.name + " is beaten — the bout is over.  (ENTER)";
      this.audio.play("cancel");
    } else {
      this.stats.lastKiller = b.enemy.name;
      b.phase = "lose"; b.msg = this.player.name + " has fallen...  (ENTER)";
      this.audio.play("gameover");
    }
  },
  endBattle(result) {
    const tgt = this.battle && this.battle.target;
    // persist Elara's hp/mp back to the party member before tearing down the battle state
    if (this.battle && this.battle.ally) {
      const am = this.player.party.find(m => m.id === "ally");
      if (am) {
        am.hp = Math.max(0, this.battle.ally.hp);
        if (typeof am.maxmp === "number") am.mp = Math.max(0, this.battle.ally.mp);
        if (am.hp <= 0) am.hp = 1;                    // revive at 1 HP if she fell during battle
      }
    }
    if (result !== "lose" && this.player.hp <= 0) this.player.hp = 1;  // a downed hero comes to after the fight
    this.battle = null; this.encounterCD = 1700;
    if (result === "lose" && tgt && tgt.arena) {      // arena loss: patched up in full, no game over
      const p = this.player;
      p.hp = p.maxhp; p.mp = p.maxmp;
      for (const m of p.party) { m.hp = m.maxhp; m.mp = m.maxmp; }
      this.state = "overworld"; this.exiting = false; this.exitTo = null; this.fade = 1;
      this.dialogue = { name: "ARENA MASTER", page: 0, portrait: "npc_keeper", lines: [
        ["Ha! The pit's not done with you yet.", "My people dragged you out and patched you up —", "you're good as new. Come back when you're ready."],
      ]};
      return;
    }
    if (result === "lose") {                          // -> You Died screen with run stats
      this.beginGameOver();
      return;
    }
    if (result === "win" && tgt && tgt.arena) {       // arena bout: bank progress + a purse, no overworld changes
      const total = ARENA_FOES.length, cleared = this.stats.arenaWins || 0;
      if (tgt.arenaIdx === cleared && cleared < total) this.stats.arenaWins = cleared + 1;  // advanced a rung
      const purse = 80 + tgt.arenaIdx * 40;
      this.player.gold += purse;
      // earn the slain foe's Bestiary card (arena cards aren't sold in packs)
      const p = this.player; if (!p.cards) p.cards = {};
      const newCard = !p.cards[tgt.type];
      p.cards[tgt.type] = (p.cards[tgt.type] || 0) + 1;
      const champ = (this.stats.arenaWins || 0) >= total;
      this.state = "overworld"; this.exiting = false; this.exitTo = null; this.fade = 1;
      const last = newCard ? "A card for the " + ENEMY_TYPES[tgt.type].name + " joins your bestiary!"
                           : "Come back when you're ready for more.";
      this.dialogue = { name: "ARENA MASTER", page: 0, portrait: "npc_keeper", lines: [
        champ
          ? ["The crowd is on its feet!", "You've bested every fighter I keep.", "Champion of the Pit — purse: +" + purse + " gold.", last]
          : ["A clean kill — the crowd roars!", "Purse: +" + purse + " gold.", last],
      ]};
      return;
    }
    if (result === "flee" && tgt && tgt.alive) {
      // the foe calms down (otherwise it stays frozen in its alert pose and never
      // roams again) and rests a moment; the hero backs off so the fight doesn't
      // restart the instant the encounter cooldown runs out
      tgt.anim = "idle"; tgt.animT = 0;
      if (tgt.wander) { tgt.wander.moving = false; tgt.wander.wait = 3000; }
      const boss = ENEMY_TYPES[tgt.type].boss;
      if (boss) this.bossTalkCD = 5000;
      const p = this.player, d = TILE * 2.2;
      const dirs = boss ? [[-d, 0], [-d * 2, 0]] : [[0, d], [0, -d], [-d, 0], [d, 0]];
      for (const [dx, dy] of dirs) {
        const nx = p.x + dx, ny = p.y + dy;
        if (!this.blockedAt(nx, ny) && !this.isWayOut(nx, ny)) { p.x = nx; p.y = ny; break; }
      }
      if (p.party.length) this.seedTrail();
    }
    if (result === "win" && tgt) {
      tgt.alive = false;                              // slain
      this.applyEnemyFootprints();                    // e.g. the troll's bulk no longer blocks the lair
      if (tgt.type === "mercenary" && !this.mercDefeated) {
        this.mercDefeated = true;
        this.addQuest("reach_xalkorr");               // the road north is finally open
        openKoroGate(this.areas.koro);                // Koro's north gate swings open
        // Garran catches his breath, then the innkeeper announces the open gate
        this.queuedDialogue = { name: this.player.name, page: 0, lines: [
          ["(pant, pant)", "Whoever sent them wants us gone..."],
        ], onClose: () => {
          this.dialogue = { name: "INNKEEPER", page: 0, portrait: "npc_keeper", lines: [
            ["The north gate stands open now —", "the road to Xal'Korr lies beyond."],
          ]};
        }};
      }
      if (ENEMY_TYPES[tgt.type].boss) this.queueBossOutro(tgt.type);   // the hero says the boss's outro lines
      else {
        // back away from where it stood: the first of down / up / left / right that
        // lands on open ground and not on a doorway or exit (which would whisk the
        // hero off to another area); otherwise stay put
        const p = this.player, d = TILE * 2.2;
        for (const [dx, dy] of [[0, d], [0, -d], [-d, 0], [d, 0]]) {
          const nx = p.x + dx, ny = p.y + dy;
          if (!this.blockedAt(nx, ny) && !this.isWayOut(nx, ny)) { p.x = nx; p.y = ny; break; }
        }
      }
    }
    // We're already standing in the overworld, so don't fade out to black and
    // back in (that read as an extra blackout). Just hold black and fade in once.
    this.state = "overworld"; this.exiting = false; this.exitTo = null;
    this.fade = 1;
    this.showQueuedDialogue();
  },

  /* a boss is down: the hero says its outro lines (from the boss's config) once
     the battle fades back to the room it was fought in */
  queueBossOutro(type) {
    const lines = ENEMY_TYPES[type].outro;
    if (lines) this.queuedDialogue = { name: this.player.name, page: 0, lines };
  },

  /* an attack skill lands: (atk × power + base) − def, ±2, then ×WEAK_MULT if it
     hits the foe's weakness (skeletons: fire, wolves: lightning), then a crit roll */
  skillDamage(sk, atk) {
    const b = this.battle;
    let dmg = Math.max(1, Math.round(atk * sk.power + (sk.kind === "bolt" ? 10 : 6)) - b.enemy.def + (Math.floor(Math.random() * 5) - 2));
    const weak = b.cfg.weak && b.cfg.weak === sk.kind;
    if (weak) dmg = Math.round(dmg * WEAK_MULT);
    const c = this.applyCrit(dmg, "player"); dmg = c.dmg;
    b.enemy.hp = Math.max(0, b.enemy.hp - dmg); b.enemy.hurtT = 420;
    this.stats.dmgDealt += dmg; b.enemy.meter += dmg;   // taking hits charges its skill meter
    this.addFloat("enemy", dmg, c.crit ? "#ffd24a" : (sk.kind === "fire" ? "#ffb24a" : "#9fd8ff"));
    if (weak) b.floats.push({ who: "enemy", text: "WEAK!", color: "#ff6a3a", t: 1100, dy: -38 });
    this.battleMsg((weak ? "Effective!  " : "") + (c.crit ? sk.name + " CRITICALS for " + dmg + "!" : sk.name + " hits for " + dmg + "!"));
  },

  battleKey(key) {
    const b = this.battle; if (!b) return;
    const enter = key === "enter" || key === " ";
    if (b.phase === "victory") {
      if (enter) {
        if (b.reward.leveled) { b.phase = "levelup"; b.levelT = 0; b.levelIdx = 0; this.audio.play("levelup"); }
        else this.endBattle("win");
      }
      return;
    }
    if (b.phase === "levelup") {
      if (enter) {
        b.levelIdx++;
        if (b.levelIdx < b.levelups.length) b.levelT = 0;   // show the next character's screen
        else this.endBattle("win");
      }
      return;
    }
    if (b.phase === "lose") { if (enter) this.endBattle("lose"); return; }

    if (b.phase === "submenu") {
      const list = b.sub.list, n = list.length;
      if (key === "escape") { b.phase = "menu"; b.sub = null; this.audio.play("cancel"); }
      else if (key === "arrowup" || key === "w") { b.sub.sel = (b.sub.sel + n - 1) % n; this.audio.play("move"); }
      else if (key === "arrowdown" || key === "s") { b.sub.sel = (b.sub.sel + 1) % n; this.audio.play("move"); }
      else if (enter) this.confirmSub();
      return;
    }
    if (b.phase === "target") {                       // choosing who a heal lands on
      if (key === "escape") { b.phase = "submenu"; b.tgt = null; this.audio.play("cancel"); }
      else if (["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d"].includes(key)) { b.tgt.sel ^= 1; this.audio.play("move"); }
      else if (enter) {
        const who = b.tgt.sel === 0 ? "hero" : "ally";
        if (b.tgt.item) this.useItem(b.tgt.item, who); else this.castSkill(b.tgt.sk, who);
      }
      return;
    }
    if (b.phase !== "menu") return;
    const n = b.cmds.length;
    if (key === "arrowup" || key === "w") { b.sel = (b.sel + n - 1) % n; this.audio.play("move"); }
    else if (key === "arrowdown" || key === "s") { b.sel = (b.sel + 1) % n; this.audio.play("move"); }
    else if (enter) this.chooseCommand(b.cmds[b.sel]);
  },

  chooseCommand(cmd) {
    const b = this.battle;
    const ally = b.actor === "ally";
    if (ally) b.allyDefending = false; else b.defending = false;
    if (cmd === "Attack") {
      if (ally) { b.phase = "ally_attack"; b.step = "lunge"; b.timer = 260; b.allyLunge = 0; }
      else { b.phase = "hero_attack"; b.step = "lunge"; b.timer = 260; b.heroLunge = 0; b.heroAttackStreak++; }
    }
    else if (cmd === "Defend") {
      if (!ally) b.heroAttackStreak = 0;
      if (ally) {
        b.allyDefending = true;
        this.battleMsg(b.ally.name + " takes a guarded stance.");
        this.afterAllyAction();
      } else {
        b.defending = true;
        this.battleMsg(this.player.name + " takes a guarded stance.");
        this.afterHeroAction();
      }
    }
    else if (cmd === "Skill") {
      const src = ally ? [b.ally.healSlot, ...(b.ally.skills || [])] : this.player.skills;
      const eq = [...new Set((src || []).filter(Boolean))];   // Elara: her heal slot first, then her slots
      if (!eq.length) { this.battleMsg("No skills equipped! (set them in menu after battle)"); return; }
      b.phase = "submenu"; b.sub = { type: "skill", sel: 0, list: eq };
    }
    else if (cmd === "Item") {
      const have = ITEMS.filter(it => (this.player.items[it.id] || 0) > 0).map(it => it.id);
      if (!have.length) { this.battleMsg("No items! (buy potions at the Skill Shop in Koro)"); return; }
      b.phase = "submenu"; b.sub = { type: "item", sel: 0, list: have };
    }
    else if (cmd === "Run") {
      // the inn ambush is a story fight: fleeing it would leave the north gate shut for good
      if (b.target && b.target.scripted) { this.battleMsg("There's no escape — they've blocked the door!"); return; }
      if (!ally) b.heroAttackStreak = 0;
      if (Math.random() < 0.6) { this.battleMsg("Got away safely!"); b.phase = "flee"; b.timer = 900; }
      else { this.battleMsg("Couldn't escape!"); b.phase = "enemy_pre"; b.timer = 750; }
    }
  },

  confirmSub() {
    const b = this.battle, p = this.player;
    const ally = b.actor === "ally";
    if (b.sub.type === "item") {                      // a potion: pick who drinks it
      const id = b.sub.list[b.sub.sel];
      if (b.ally) { b.phase = "target"; b.tgt = { item: id, sel: this.neediest(ITEM_BY_ID[id].restores) }; this.audio.play("move"); }
      else this.useItem(id, "hero");
      return;
    }
    const sk = SKILL_BY_ID[b.sub.list[b.sub.sel]];
    const caster = ally ? b.ally : p;
    if (caster.mp < sk.mp) { this.battleMsg("Not enough MP for " + sk.name + "!"); return; }
    // a heal with two people in the fight: pick who receives it (the caster by default)
    if (sk.kind === "healall") { this.castSkill(sk, "all"); return; }   // Sanctuary needs no target
    if (sk.kind === "heal" && b.ally) {
      b.phase = "target"; b.tgt = { sk, sel: this.neediest("hp") }; this.audio.play("move");
      return;
    }
    this.castSkill(sk, ally ? "ally" : "hero");
  },

  /* drink a potion in battle: takes the actor's turn. Potions can't wake the fallen
     (that's a healer's job — Elara's heals revive). */
  useItem(id, who) {
    const b = this.battle, p = this.player, it = ITEM_BY_ID[id];
    const t = who === "ally" ? b.ally : p, down = who === "ally" ? b.ally.ko : b.heroKO;
    if (down) { this.battleMsg(t.name + " is down — a potion won't help. Heal them!"); this.audio.play("cancel"); return; }
    const pool = it.restores, max = pool === "hp" ? t.maxhp : t.maxmp;
    const amt = Math.min(itemAmount(it, max), max - Math.max(0, t[pool]));
    t[pool] = Math.max(0, t[pool]) + amt;
    p.items[id]--;
    if (b.actor === "hero") b.heroAttackStreak = 0;
    this.addFloat(who, "+" + amt + (pool === "mp" ? " MP" : ""), pool === "mp" ? "#9fd8ff" : "#9cf0a0");
    this.audio.play("heal");
    this.battleMsg(t.name + " drinks a " + it.name + "  (+" + amt + " " + pool.toUpperCase() + ")");
    b.sub = null; b.tgt = null; b.healTarget = who;
    b.fx = { kind: pool === "mp" ? "mpotion" : "hpotion", t: 0 };
    b.phase = "item"; b.timer = 800;
  },

  /* which party member the target picker starts on: 0 = hero, 1 = ally — whoever
     has the lowest share of `pool` left (a downed member counts as empty for HP;
     potions can't help the downed, so for items they're skipped) */
  neediest(pool) {
    const b = this.battle, p = this.player;
    const frac = (c, down) => down ? (pool === "hp" ? -1 : 2) : Math.max(0, c[pool]) / Math.max(1, pool === "hp" ? c.maxhp : c.maxmp);
    const fh = frac(p, b.heroKO), fa = frac(b.ally, b.ally.ko);
    return fa < fh ? 1 : 0;
  },

  /* spend MP and start the cast; `target` ("hero" | "ally") only matters for heals */
  castSkill(sk, target) {
    const b = this.battle, p = this.player;
    const ally = b.actor === "ally";
    const after = () => ally ? this.afterAllyAction() : this.afterHeroAction();
    const caster = ally ? b.ally : p;
    caster.mp -= sk.mp; b.sub = null; b.tgt = null; b.skill = sk; b.healTarget = target;
    if (!ally) b.heroAttackStreak = 0;            // a skill breaks the attack streak
    this.stats.skillUses[sk.id] = (this.stats.skillUses[sk.id] || 0) + 1;
    if (sk.kind === "shield") {
      if (ally) { b.allyShieldBuff = true; } else { b.shieldBuff = true; }
      this.audio.play("confirm");
      this.battleMsg(caster.name + " raises the Blue Shield!");
      after();
    } else { // heal / fire / bolt — play a cast animation, resolve at the impact frame
      if (ally) {
        b.phase = "ally_skill"; b.step = "cast"; b.timer = 520; b.allyLunge = 0;
      } else {
        b.phase = "hero_skill"; b.step = "cast"; b.timer = 520; b.heroLunge = 0;
      }
      b.fx = { kind: sk.id, t: 0 };   // FX keyed on the specific skill, not just its kind
      const heals = sk.kind === "heal" || sk.kind === "healall";
      this.audio.play(heals ? "heal" : sk.kind);   // 'heal' | 'fire' | 'bolt'
      this.battleMsg(caster.name + (heals ? " casts " : " unleashes ") + sk.name + "!");
    }
  },

  updateBattle(dt) {
    const b = this.battle; if (!b) return;
    b.animT += dt; b.timer -= dt;
    if (b.enemy.hurtT > 0) b.enemy.hurtT -= dt;
    if (b.heroHurt > 0) b.heroHurt -= dt;
    if (b.ally && b.ally.hurtT > 0) b.ally.hurtT -= dt;   // otherwise her hurt frame sticks forever
    if (b.fx) b.fx.t += dt;
    if (b.phase === "victory") b.victoryT = (b.victoryT || 0) + dt;
    if (b.phase === "levelup") b.levelT = (b.levelT || 0) + dt;
    for (const f of b.floats) f.t -= dt;
    b.floats = b.floats.filter(f => f.t > 0);

    switch (b.phase) {
      case "intro": if (b.timer <= 0) { b.phase = "menu"; b.msg = ""; } break;
      case "hero_attack":
        if (b.step === "lunge") {
          b.heroLunge = Math.min(1, 1 - b.timer / 260);
          if (b.timer <= 0) {
            let dmg = this.calcDmg(this.atkTotal(), b.enemy.def);
            const c = this.applyCrit(dmg, "player"); dmg = c.dmg;
            b.enemy.hp = Math.max(0, b.enemy.hp - dmg); b.enemy.hurtT = 380;
            this.stats.dmgDealt += dmg; b.enemy.meter += dmg;   // taking hits charges its skill meter
            this.audio.play(c.crit ? "crit" : "hit");
            this.addFloat("enemy", dmg, c.crit ? "#ffd24a" : "#ffffff");
            this.battleMsg(c.crit ? this.player.name + " lands a CRITICAL hit for " + dmg + "!"
                                  : this.player.name + " strikes for " + dmg + "!");
            b.step = "return"; b.timer = 420;
          }
        } else {
          b.heroLunge = Math.max(0, b.timer / 420);
          if (b.timer <= 0) this.afterHeroAction();
        }
        break;
      case "hero_skill":
        if (b.step === "cast") {
          if (b.timer <= 0) {
            const sk = b.skill;
            if (sk.kind === "heal" || sk.kind === "healall") this.applyHeal(sk);
            else {
              this.skillDamage(sk, this.atkTotal());
            }
            b.step = "impact"; b.timer = 520;
          }
        } else if (b.timer <= 0) { b.fx = null; this.afterHeroAction(); }
        break;
      case "item":
        if (b.timer <= 0) { b.fx = null; b.actor === "ally" ? this.afterAllyAction() : this.afterHeroAction(); }
        break;
      case "ally_pre":
        if (b.timer <= 0) { b.phase = "ally_attack"; b.step = "lunge"; b.timer = 260; b.allyLunge = 0; this.battleMsg(b.ally.name + " strikes!"); }
        break;
      case "ally_attack":
        if (b.step === "lunge") {
          b.allyLunge = Math.min(1, 1 - b.timer / 260);
          if (b.timer <= 0) {
            let dmg = this.calcDmg(b.ally.atk, b.enemy.def);
            const c = this.applyCrit(dmg, "player"); dmg = c.dmg;
            b.enemy.hp = Math.max(0, b.enemy.hp - dmg); b.enemy.hurtT = 380;
            this.stats.dmgDealt += dmg; b.enemy.meter += dmg;   // taking hits charges its skill meter
            this.audio.play(c.crit ? "crit" : "hit");
            this.addFloat("enemy", dmg, c.crit ? "#ffd24a" : "#ffd0a0");
            this.battleMsg(c.crit ? b.ally.name + " lands a CRITICAL hit for " + dmg + "!"
                                  : b.ally.name + " hits for " + dmg + "!");
            b.step = "return"; b.timer = 380;
          }
        } else {
          b.allyLunge = Math.max(0, b.timer / 380);
          if (b.timer <= 0) this.afterAllyAction();
        }
        break;
      case "ally_skill":
        if (b.step === "cast") {
          if (b.timer <= 0) {
            const sk = b.skill;
            if (sk.kind === "heal" || sk.kind === "healall") this.applyHeal(sk);
            else {
              this.skillDamage(sk, b.ally.atk);
            }
            b.step = "impact"; b.timer = 520;
          }
        } else if (b.timer <= 0) { b.fx = null; this.afterAllyAction(); }
        break;
      case "enemy_pre":
        if (b.timer <= 0) {
          // punish turtling: four hero Attacks in a row earns a Boulder Throw + Frenzy combo
          if (b.heroAttackStreak >= 4 && b.cfg.comboPunish) {
            b.heroAttackStreak = 0;
            b.enemySkill = { name: "Boulder Throw & Frenzy", kind: "combo", power: 1.7, buff: 1.2 };
            b.phase = "enemy_skill"; b.step = "wind"; b.timer = 1680; b.eLunge = 0;
            this.battleMsg("The " + b.enemy.name + " has had enough!");
          }
          // when the hidden meter is full, the enemy unleashes one of its two skills
          else if (b.enemy.meter >= b.enemy.meterMax && b.cfg.skills && b.cfg.skills.length) {
            b.enemy.meter = 0;
            b.enemy.meterMax = Math.round(b.enemy.meterMax * 1.5);   // each use makes the next cost 50% more
            b.enemySkill = b.cfg.skills[(Math.random() * b.cfg.skills.length) | 0];
            b.phase = "enemy_skill"; b.step = "wind"; b.timer = 1680; b.eLunge = 0;   // hold the "uses skill" banner ~3x longer
            this.battleMsg("The " + b.enemy.name + " uses " + b.enemySkill.name + "!");
          } else {
            b.phase = "enemy_attack"; b.step = "lunge"; b.timer = 300; b.eLunge = 0;
            this.battleMsg("The " + b.enemy.name + " attacks!");
          }
        }
        break;
      case "enemy_attack":
        if (b.step === "lunge") {
          b.eLunge = Math.min(1, 1 - b.timer / 300);
          if (b.timer <= 0) {
            // the enemy sometimes lunges at Elara instead of the hero
            // (and always targets her if the hero is already down)
            const allyUp = b.ally && !b.ally.ko;
            const atAlly = allyUp && (b.heroKO || Math.random() < 0.4);
            this.enemyHit(atAlly ? "ally" : "hero", b.enemy.atk, true);
            b.step = "return"; b.timer = 420;
          }
        } else {
          b.eLunge = Math.max(0, b.timer / 420);
          if (b.timer <= 0) this.startHeroTurn();
        }
        break;
      case "enemy_skill":
        // a special: hold the wind-up pose (trembling) while the "uses X!" banner
        // reads, then strike with the normal attack animation played FASTER
        // (SKILL_LUNGE_MS vs a normal 300ms lunge) and snap back quickly
        if (b.step === "wind") {
          b.eLunge = b.timer > SKILL_LUNGE_MS ? 0 : Math.min(1, 1 - b.timer / SKILL_LUNGE_MS);
          if (b.timer <= 0) { this.applyEnemySkill(b.enemySkill); b.step = "impact"; b.timer = 620; b.skillFlash = b.enemySkill.kind; }
        } else {
          b.eLunge = Math.max(0, (b.timer - 320) / 300);   // back in 300ms; the flash lingers for the rest
          if (b.timer <= 0) { b.skillFlash = null; this.startHeroTurn(); }
        }
        break;
      case "enemy_die":
        b.enemy.deathT += dt;
        if (b.timer <= 0) { this.grantRewards(); b.phase = "victory"; b.victoryT = 0; b.msg = ""; this.audio.play("victory"); }
        break;
      case "flee": if (b.timer <= 0) this.endBattle("flee"); break;
    }
  },

  drawBattleSprite(img, cx, baseY, targetH, flip, smooth) {
    const ctx = this.ctx, w = targetH * (img.width / img.height);
    ctx.save();
    if (smooth) ctx.imageSmoothingEnabled = true;   // bilinear scale for low-res art (skeletons)
    if (flip) { ctx.translate(cx, 0); ctx.scale(-1, 1); ctx.translate(-cx, 0); }
    ctx.drawImage(img, cx - w / 2, baseY - targetH, w, targetH);
    ctx.restore();
  },

  /* a weapon swung in the attacker's forward hand during an Attack.
     swing 0 = wound up over the shoulder, 1 = chopped forward toward the foe.
     facing left (toward the enemy) unless `faceRight`. */
  drawHandWeapon(cx, baseY, charH, swing, weaponId, faceRight) {
    const ctx = this.ctx, dir = faceRight ? -1 : 1;     // dir 1 = thrust to the left
    const eq = weaponId && EQUIP_BY_ID[weaponId];
    const dagger = eq && /dagger/i.test(eq.id);
    const len = charH * (dagger ? 0.34 : 0.52);
    // a forward thrust: the blade stays level, leveled at the foe, and jabs
    // forward along the facing direction as the swing builds (no overhead chop)
    const reach = swing * charH * 0.5;
    const hx = cx - dir * (charH * 0.1 + reach), hy = baseY - charH * 0.42;
    const angle = -dir * Math.PI / 2 + dir * 0.08;      // blade held horizontal, point toward the foe
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(angle);
    if (dir < 0) ctx.scale(-1, 1);                      // keep art upright when facing right
    const img = eq && eq.sprite && this.art[eq.sprite];
    if (img) {
      const w = len * (img.width / img.height);
      ctx.drawImage(img, -w / 2, -len, w, len);
    } else {
      this.drawBlade(len, dagger);
    }
    ctx.restore();
  },
  /* a simple procedural sword/dagger, hilt at the origin, blade pointing up (-y) */
  drawBlade(len, dagger) {
    const ctx = this.ctx, bw = Math.max(4, len * (dagger ? 0.16 : 0.11));
    ctx.fillStyle = "#5a3a1c";                          // grip
    ctx.fillRect(-bw * 0.45, 0, bw * 0.9, len * 0.2);
    ctx.fillStyle = "#3a2410";                          // pommel
    ctx.beginPath(); ctx.arc(0, len * 0.2, bw * 0.55, 0, 7); ctx.fill();
    ctx.fillStyle = "#caa83c";                          // crossguard
    ctx.fillRect(-bw * 1.5, -2, bw * 3, 5);
    ctx.beginPath();                                    // blade
    ctx.moveTo(-bw * 0.7, 0); ctx.lineTo(bw * 0.7, 0);
    ctx.lineTo(bw * 0.32, -len * 0.85); ctx.lineTo(0, -len); ctx.lineTo(-bw * 0.32, -len * 0.85);
    ctx.closePath();
    const g = ctx.createLinearGradient(-bw, 0, bw, 0);
    g.addColorStop(0, "#8b97a4"); g.addColorStop(0.5, "#f2f6fa"); g.addColorStop(1, "#717d8b");
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = "rgba(40,50,60,0.5)"; ctx.lineWidth = 1; ctx.stroke();
  },

  /* a burst of `n` little particles streaking from (sx,sy) to (tx,ty), staggered
     so they trail. shape "sq" = square spark, "plus" = a small plus sign. */
  fxSparks(sx, sy, tx, ty, t, n, palette, shape) {
    const ctx = this.ctx;
    for (let i = 0; i < n; i++) {
      const prog = (t - i * 26) / 340;                 // staggered launch per spark
      if (prog <= 0 || prog >= 1.25) continue;
      const e = Math.min(1, prog), ang = (i / n) * Math.PI * 2 + i * 0.7;
      const curve = (1 - e) * 34;
      const x = sx + (tx - sx) * e + Math.cos(ang) * curve;
      const y = sy + (ty - sy) * e + Math.sin(ang) * curve - Math.sin(e * Math.PI) * 24;
      ctx.globalAlpha = Math.max(0, prog < 1 ? 1 : (1.25 - prog) / 0.25);
      ctx.fillStyle = palette[i % palette.length];
      const s = 7;
      if (shape === "plus") { ctx.fillRect(x - s, y - 2, s * 2, 4); ctx.fillRect(x - 2, y - s, 4, s * 2); }
      else ctx.fillRect(x - s / 2, y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  },
  /* `n` particles converging inward onto (cx,cy) — used for self-target heals */
  fxConverge(cx, cy, t, n, palette) {
    const ctx = this.ctx;
    for (let i = 0; i < n; i++) {
      const prog = (t - i * 22) / 360;
      if (prog <= 0 || prog >= 1.2) continue;
      const e = Math.min(1, prog), ang = (i / n) * Math.PI * 2;
      const R = 84 * (1 - e);
      const x = cx + Math.cos(ang) * R, y = cy + Math.sin(ang) * R - Math.sin(e * Math.PI) * 12;
      ctx.globalAlpha = Math.max(0, prog < 1 ? 1 : (1.2 - prog) / 0.2);
      ctx.fillStyle = palette[i % palette.length];
      ctx.fillRect(x - 3, y - 3, 7, 7);
    }
    ctx.globalAlpha = 1;
  },

  renderBattle() {
    const ctx = this.ctx, W = this.cv.width, H = this.cv.height, b = this.battle, p = this.player, art = this.art;

    // --- backdrop: matches the area the fight is in (see backdrop.js) ---
    this.drawBattleBackdrop(W, H);

    const exX = W * 0.27, eBaseY = H * 0.64;
    // the party stands side by side on one ground line, the hero nearer the foe;
    // both drawn PARTY_H tall (their art lines up at equal heights, as in the overworld)
    const PARTY_H = H * 0.26;
    const hxX = W * 0.70, hBaseY = H * 0.66;
    const ayX = W * 0.86, ayBaseY = hBaseY;

    // --- enemy, faces right toward the hero (sprite groups vary by type) ---
    if (b.phase !== "victory" && b.phase !== "levelup") {
      const A = b.cfg.battle;
      const nf = g => ANIM_FRAMES[g] - 1;             // last frame index of a group
      let grp = A.idle, fr = 0, eOff = 0, jitter = 0;
      if (b.enemy.dead) { grp = A.death; fr = Math.min(nf(grp), (b.enemy.deathT / (1000 / 6)) | 0); }
      else if (b.enemy.hurtT > 0) { grp = A.hurt; fr = Math.min(nf(grp), ((380 - b.enemy.hurtT) / (380 / ANIM_FRAMES[grp])) | 0); jitter = (Math.random() - 0.5) * 6; }
      else if (b.phase === "enemy_attack" || b.phase === "enemy_skill") {
        grp = A.attack; fr = Math.min(nf(grp), (b.eLunge * ANIM_FRAMES[grp]) | 0); eOff = b.eLunge * 80;
        if (b.phase === "enemy_skill" && b.step === "wind" && b.eLunge === 0) jitter = (Math.random() - 0.5) * 5;   // charging up
      }
      else { grp = A.idle; fr = ((b.animT / 180) | 0) % ANIM_FRAMES[grp]; }
      const eAlpha = b.enemy.dead ? Math.max(0, 1 - b.enemy.deathT / 1300) : 1;
      ctx.globalAlpha = eAlpha;
      this.drawBattleSprite(art[`${grp}_${fr}`], exX + eOff + jitter, eBaseY, H * A.h, A.flip, A.smooth);
      ctx.globalAlpha = 1;
      // above its head, but never up under the message bar (tall bosses would reach it)
      if (!b.enemy.dead) this.drawStrengthMeter(exX, Math.max(eBaseY - H * A.h - 26, (b.cfg.boss ? 172 : 80) + 26));
    }

    // --- hero, faces left toward the enemy ---
    let hOff = 0, hjit = 0;
    if (b.phase === "hero_attack") hOff = -b.heroLunge * 90;
    if (b.heroHurt > 0) hjit = (Math.random() - 0.5) * 7;
    const casting = b.phase === "hero_skill";
    const hFrame = (b.phase === "hero_attack" && b.step === "lunge") || casting ? art.walk_2 : art.idle;
    if (b.phase !== "victory" && b.phase !== "levelup") {
      ctx.globalAlpha = b.heroKO ? 0.4 : 1;           // a downed hero is greyed out
      const hcx = hxX + hOff + hjit;
      this.drawBattleSprite(hFrame, hcx, hBaseY, PARTY_H, false);
      if (b.phase === "hero_attack") this.drawHandWeapon(hcx, hBaseY, PARTY_H, b.heroLunge, this.player.equip.weapon, false);
      ctx.globalAlpha = 1;
    }

    // --- Elara, fighting beside the hero ---
    if (b.ally && b.phase !== "victory" && b.phase !== "levelup") {
      let aOff = 0, ajit = 0, aImg = art.ally_idle;
      if (b.ally.ko) aImg = art.ally_hurt;
      else if (b.ally.hurtT > 0) { aImg = art.ally_hurt; ajit = (Math.random() - 0.5) * 6; }
      else if (b.phase === "ally_attack" && b.step === "lunge") { aImg = art.ally_walk_1; aOff = -b.allyLunge * 80; }
      const acx = ayX + aOff + ajit;
      ctx.globalAlpha = b.ally.ko ? 0.45 : 1;
      this.drawBattleSprite(aImg, acx, ayBaseY, PARTY_H, false);
      if (b.phase === "ally_attack") {
        const am = this.player.party.find(m => m.id === "ally");
        this.drawHandWeapon(acx, ayBaseY, PARTY_H, b.allyLunge, am && am.equip && am.equip.weapon, false);
      }
      ctx.globalAlpha = 1;
    }

    // --- skill FX (visual keyed on the specific skill id) ---
    if (b.fx) {
      const id = b.fx.kind, t = b.fx.t;
      const eFxX = exX, eFxY = eBaseY - H * 0.16;                       // over the enemy
      const csx = b.actor === "ally" ? ayX : hxX;                       // caster origin
      const csy = (b.actor === "ally" ? ayBaseY : hBaseY) - H * 0.14;
      if (id === "ember") {
        this.fxSparks(csx, csy, eFxX, eFxY, t, 8, ["#141414", "#ff5a1e", "#cc2410", "#ff9a3a"], "sq");
      } else if (id === "jolt") {
        this.fxSparks(csx, csy, eFxX, eFxY, t, 8, ["#5ab0ff", "#bfe6ff", "#2f7fe0"], "plus");
      } else if (id === "mend" || id === "heal" || id === "sanctuary" || id === "hpotion" || id === "mpotion") {
        // sparkles gather on whoever is healed (both, for Sanctuary); blue for MP
        const pal = id === "mpotion" ? ["#7cc8ff", "#2f7fe0", "#cfe8ff"] : ["#7cff7c", "#2ecc40", "#bfffbf"];
        const onHero = b.healTarget !== "ally", onAlly = b.ally && (b.healTarget === "ally" || b.healTarget === "all");
        if (onHero) this.fxConverge(hxX, hBaseY - H * 0.14, t, 8, pal);
        if (onAlly) this.fxConverge(ayX, ayBaseY - H * 0.14, t, 8, pal);
      } else if (id === "inferno") {
        const pulse = Math.sin(Math.min(1, t / 520) * Math.PI);         // fade in then out
        ctx.fillStyle = `rgba(${(Math.floor(t / 60) % 2) ? "255,60,20" : "255,150,30"},${0.6 * pulse})`;
        ctx.fillRect(0, 0, W, H);
      } else if (id === "fire") {
        const prog = Math.min(1, t / 900), r = 28 + prog * 90;
        const g = ctx.createRadialGradient(eFxX, eFxY, 0, eFxX, eFxY, r);
        g.addColorStop(0, `rgba(255,244,190,${0.9 * (1 - prog)})`);
        g.addColorStop(0.5, `rgba(255,140,40,${0.7 * (1 - prog)})`);
        g.addColorStop(1, "rgba(255,80,0,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(eFxX, eFxY, r, 0, 7); ctx.fill();
      } else if (id === "bolt") {
        const prog = Math.min(1, t / 900);
        ctx.fillStyle = `rgba(180,220,255,${0.35 * (1 - prog)})`; ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = `rgba(170,220,255,${1 - prog})`; ctx.lineWidth = 6; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(eFxX, 0);
        for (let yy = 0; yy < eBaseY - 16; yy += 26) ctx.lineTo(eFxX + (Math.random() - 0.5) * 44, yy);
        ctx.stroke();
      }
    }

    // --- floating damage numbers ---
    ctx.textAlign = "center";
    for (const f of b.floats) {
      const rise = (900 - f.t) * 0.06;
      const fx = f.who === "enemy" ? exX : f.who === "ally" ? ayX : hxX;
      const fy = (f.who === "enemy" ? eBaseY : f.who === "ally" ? ayBaseY : hBaseY) - H * 0.22 - rise + (f.dy || 0);
      ctx.globalAlpha = Math.min(1, f.t / 300);
      this.text(f.text, fx, fy, { align: "center", size: 30, bold: true, color: f.color });
      ctx.globalAlpha = 1;
    }

    // --- enemy-skill impact flash (color cues the kind of skill) ---
    if (b.phase === "enemy_skill" && b.step === "impact" && b.skillFlash) {
      const fade = Math.max(0, b.timer / 620);
      const col = b.skillFlash === "heal" ? "120,220,120"
        : b.skillFlash === "buff" ? "240,150,40" : "210,40,40";
      ctx.fillStyle = `rgba(${col},${0.32 * fade})`; ctx.fillRect(0, 0, W, H);
    }

    // --- boss banner (top): small epithet, big name, then a wide red HP bar ---
    const boss = b.cfg.boss;
    if (boss && b.phase !== "victory" && b.phase !== "levelup") {
      const bw = Math.min(W - 120, 720), bx = (W - bw) / 2, bh = 22, byr = 80;
      if (b.cfg.bossTitle)                            // epithet line above the name
        this.text(b.cfg.bossTitle, W / 2, 30, { align: "center", size: 16, color: "#e6d2b0" });
      this.text(b.enemy.name.toUpperCase(), W / 2, 64,
        { align: "center", size: Math.min(40, W * 0.046), bold: true, color: "#f4ead2" });
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.beginPath(); ctx.roundRect(bx, byr, bw, bh, 6); ctx.fill();
      const frac = Math.max(0, b.enemy.hp / b.enemy.maxhp);
      const fg = ctx.createLinearGradient(0, byr, 0, byr + bh);
      fg.addColorStop(0, "#ff7a6a"); fg.addColorStop(1, "#b01818");
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.roundRect(bx + 2, byr + 2, Math.max(0, (bw - 4) * frac), bh - 4, 5); ctx.fill();
      ctx.strokeStyle = "#ffd0c0"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(bx + 0.5, byr + 0.5, bw - 1, bh - 1, 6); ctx.stroke();
    }

    // --- message bar (top, dropped below the boss banner when present) ---
    if (b.msg) {
      const my = boss ? 116 : 24;
      this.drawWindow(40, my, W - 80, 56);
      this.text(b.msg, W / 2, my + 36, { align: "center", size: 20, color: "#eef1ff" });
    }

    // --- status window (bottom-left) ---
    const sy = H - 150, sh = 126, sw = 320, sr = 40 + sw - 16;
    this.drawWindow(40, sy, sw, sh);
    this.text(p.name, 64, sy + 34, { size: 20, bold: true, color: b.heroKO ? "#e88" : "#ffe9a0" });
    if (b.heroKO) this.text("DOWN", sr, sy + 34, { size: 16, align: "right", color: "#e88" });
    else this.text("LV " + p.lv, sr, sy + 34, { size: 16, align: "right", color: "#cfd6ff" });
    this.text("HP", 64, sy + 66, { size: 15, color: "#bfe8c0" });
    this.text(p.hp + " / " + p.maxhp, sr, sy + 66, { size: 15, align: "right", color: "#eef" });
    this.bar(96, sy + 74, sw - 120, 9, p.hp / p.maxhp, "#5cd06a");
    this.text("MP", 64, sy + 104, { size: 15, color: "#bcd0f0" });
    this.text(p.mp + " / " + p.maxmp, sr, sy + 104, { size: 15, align: "right", color: "#eef" });
    this.bar(96, sy + 112, sw - 120, 9, p.mp / p.maxmp, "#5aa6f0");

    // --- Elara status (its own panel between the hero's panel and the action menu) ---
    if (b.ally) {
      const ax = 40 + sw + 24, ar = ax + sw - 16;
      this.drawWindow(ax, sy, sw, sh);
      this.text(b.ally.name, ax + 24, sy + 34, { size: 20, bold: true, color: b.ally.ko ? "#e88" : "#ffe9a0" });
      if (b.ally.ko) this.text("DOWN", ar, sy + 34, { size: 16, align: "right", color: "#e88" });
      else this.text("LV " + (b.ally.lv || p.lv), ar, sy + 34, { size: 16, align: "right", color: "#cfd6ff" });
      this.text("HP", ax + 24, sy + 66, { size: 15, color: "#bfe8c0" });
      this.text(b.ally.hp + " / " + b.ally.maxhp, ar, sy + 66, { size: 15, align: "right", color: "#eef" });
      this.bar(ax + 56, sy + 74, sw - 120, 9, Math.max(0, b.ally.hp / b.ally.maxhp), "#5cd06a");
      if ((b.ally.maxmp || 0) > 0) {
        this.text("MP", ax + 24, sy + 104, { size: 15, color: "#bcd0f0" });
        this.text(b.ally.mp + " / " + b.ally.maxmp, ar, sy + 104, { size: 15, align: "right", color: "#eef" });
        this.bar(ax + 56, sy + 112, sw - 120, 9, b.ally.mp / b.ally.maxmp, "#5aa6f0");
      }
    }

    // --- bottom-right panel: command list / submenu (the rest are overlays) ---
    if (b.phase === "menu") {
      const cw = 300, bh = 244, cx = W - cw - 40, rh = 34, cyy = H - bh - 24;
      this.drawWindow(cx, cyy, cw, bh);
      const actorName = b.actor === "ally" ? (b.ally && b.ally.name) : this.player.name;
      this.text(actorName + "'s turn", cx + 20, cyy + 30, { size: 15, color: "#9fb0e8" });
      b.cmds.forEach((c, i) => {
        const yy = cyy + 74 + i * rh, sel = i === b.sel;
        if (sel) this.cursor(cx + 26, yy - 8);
        this.text(c, cx + 52, yy, { size: 23, color: sel ? "#ffe9a0" : "#dfe4ff", bold: sel });
      });
    } else if (b.phase === "submenu") this.drawBattleSub();
    else if (b.phase === "target") {
      // bouncing arrow over the chosen character, plus the pick list
      const onAlly = b.tgt.sel === 1, ax = onAlly ? ayX : hxX;
      const ay = (onAlly ? ayBaseY : hBaseY) - PARTY_H - 18 + Math.sin(this.t / 140) * 5;
      ctx.fillStyle = "#ffe9a0";
      ctx.beginPath(); ctx.moveTo(ax - 12, ay - 14); ctx.lineTo(ax + 12, ay - 14); ctx.lineTo(ax, ay); ctx.closePath(); ctx.fill();
      this.drawHealTarget();
    }
    else if (b.phase === "victory") this.drawVictory();
    else if (b.phase === "levelup") this.drawLevelUp();
    else if (b.phase === "lose") this.drawLose();
  },

  drawBattleSub() {
    const W = this.cv.width, H = this.cv.height, b = this.battle, sub = b.sub;
    const cw = 320, bh = 244, cx = W - cw - 40, cyy = H - bh - 24;
    const rh = Math.min(30, Math.floor(140 / Math.max(1, sub.list.length - 1)));   // squeeze rows so 6+ skills stay above "ESC back"
    const caster = b.actor === "ally" ? b.ally : this.player;
    this.drawWindow(cx, cyy, cw, bh);
    const items = sub.type === "item";
    this.text((items ? "ITEMS  ·  " : "SKILLS  ·  ") + caster.name, cx + 20, cyy + 30, { size: 15, color: "#9fb0e8" });
    sub.list.forEach((entry, i) => {
      const yy = cyy + 70 + i * rh, sel = i === sub.sel;
      if (sel) this.cursor(cx + 26, yy - 8);
      if (items) {
        this.text(ITEM_BY_ID[entry].name, cx + 52, yy, { size: 21, color: sel ? "#ffe9a0" : "#dfe4ff", bold: sel });
        this.text("×" + (this.player.items[entry] || 0), cx + cw - 18, yy, { size: 16, align: "right", color: "#9cf0a0" });
        return;
      }
      const sk = SKILL_BY_ID[entry], can = caster.mp >= sk.mp;
      this.text(sk.name, cx + 52, yy, { size: 21, color: sel ? "#ffe9a0" : (can ? "#dfe4ff" : "#8890b0"), bold: sel });
      this.text(sk.mp + " MP", cx + cw - 18, yy, { size: 16, align: "right", color: can ? "#9fd8ff" : "#8890b0" });
    });
    this.text("ESC  back", cx + cw - 18, cyy + bh - 16, { size: 14, align: "right", color: "rgba(220,228,255,.6)" });
  },

  /* the enemy's STRENGTH meter: fills as it deals and takes damage; when full, its
     next turn is a special. Shades from blue (calm) to orange (about to blow),
     and pulses once full so the player can brace (Defend / Blue Shield). */
  drawStrengthMeter(cx, y) {
    const ctx = this.ctx, e = this.battle.enemy;
    const f = Math.max(0, Math.min(1, e.meter / e.meterMax));
    const mix = (a, b) => Math.round(a + (b - a) * f);
    const col = `rgb(${mix(58, 255)},${mix(132, 138)},${mix(255, 30)})`;   // #3a84ff -> #ff8a1e
    const w = 150, h = 12, x = cx - w / 2;
    const full = f >= 1, pulse = full ? 0.5 + 0.5 * Math.sin(this.t / 90) : 0;
    this.text("STRENGTH", cx, y - 6, { align: "center", size: 13, bold: true, color: full ? `rgb(255,${180 + Math.round(60 * pulse)},90)` : "#dfe6ff" });
    ctx.save();
    if (full) { ctx.shadowColor = "rgba(255,140,30,0.9)"; ctx.shadowBlur = 8 + 10 * pulse; }
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 4); ctx.fill();
    ctx.restore();
    if (f > 0) {
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.roundRect(x + 2, y + 2, Math.max(2, (w - 4) * f), h - 4, 3); ctx.fill();
    }
    ctx.strokeStyle = full ? "#ffd29a" : "rgba(220,228,255,0.7)"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 4); ctx.stroke();
  },

  /* "heal whom?" — the two party members with their HP; a downed one is marked */
  drawHealTarget() {
    const W = this.cv.width, H = this.cv.height, b = this.battle, p = this.player;
    const cw = 320, bh = 244, cx = W - cw - 40, cyy = H - bh - 24;
    this.drawWindow(cx, cyy, cw, bh);
    const what = b.tgt.item ? ITEM_BY_ID[b.tgt.item].name + "  ·  give to?" : b.tgt.sk.name + "  ·  heal whom?";
    this.text(what, cx + 20, cyy + 30, { size: 15, color: "#9fb0e8" });
    [[p, b.heroKO], [b.ally, b.ally.ko]].forEach(([c, down], i) => {
      const yy = cyy + 76 + i * 48, sel = i === b.tgt.sel;
      if (sel) this.cursor(cx + 26, yy - 8);
      this.text(c.name, cx + 52, yy, { size: 21, bold: sel, color: sel ? "#ffe9a0" : "#dfe4ff" });
      this.text(down ? "DOWN" : Math.max(0, c.hp) + " / " + c.maxhp, cx + cw - 18, yy,
        { size: 16, align: "right", color: down ? "#e88" : "#bfe8c0" });
    });
    this.text("ESC  back", cx + cw - 18, cyy + bh - 16, { size: 14, align: "right", color: "rgba(220,228,255,.6)" });
  },

  drawVictory() {
    const W = this.cv.width, H = this.cv.height, r = this.battle.reward;
    const pulse = 0.5 + 0.5 * Math.sin(this.t / 180);
    const bw = 460, bh = r.drop ? 232 : 196, bx = (W - bw) / 2, by = H * 0.28;
    this.drawWindow(bx, by, bw, bh);
    this.text("VICTORY!", W / 2, by + 56, { align: "center", size: 42, bold: true, color: `rgb(255,${(200 + 40 * pulse) | 0},120)` });
    this.text("EXP gained", bx + 44, by + 108, { size: 20, color: "#dfe4ff" });
    this.text("+ " + r.exp, bx + bw - 44, by + 108, { align: "right", size: 20, color: "#ffe9a0" });
    this.text("Gold gained", bx + 44, by + 142, { size: 20, color: "#dfe4ff" });
    this.text("+ " + r.gold + " GOLD", bx + bw - 44, by + 142, { align: "right", size: 20, color: "#ffe9a0" });
    if (r.drop) {
      this.text("Found", bx + 44, by + 176, { size: 20, color: "#dfe4ff" });
      this.text(r.drop + "!", bx + bw - 44, by + 176, { align: "right", size: 20, bold: true, color: "#9cf0a0" });
    }
    this.text("Press ENTER", W / 2, by + bh - 14, { align: "center", size: 14, color: "rgba(230,235,255,.7)" });
  },

  drawLevelUp() {
    const W = this.cv.width, H = this.cv.height, ctx = this.ctx, b = this.battle, t = b.levelT;
    const ups = b.levelups || [], r = ups[b.levelIdx] || { name: "", fromLv: 0, toLv: 0, gains: {}, totals: {}, newSkills: [] };
    const cx = W / 2, cy = H * 0.42, a = 0.28 + 0.18 * Math.sin(this.t / 140);
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 340);
    glow.addColorStop(0, `rgba(255,230,150,${a})`); glow.addColorStop(1, "rgba(255,210,80,0)");
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 16; i++) {                    // rising sparkles
      const sx = cx + Math.sin(i * 2.3 + this.t / 400) * (120 + i * 8);
      const sy = cy + 160 - ((this.t / 6 + i * 50) % 320);
      ctx.fillStyle = `rgba(255,240,180,${0.6})`; ctx.fillRect(sx | 0, sy | 0, 3, 3);
    }
    const bw = 440, bh = 330, bx = (W - bw) / 2, by = H * 0.16;
    this.drawWindow(bx, by, bw, bh);
    const pop = Math.min(1, t / 260);
    ctx.save(); ctx.translate(W / 2, by + 54); ctx.scale(0.6 + 0.4 * pop, 0.6 + 0.4 * pop);
    this.text("LEVEL  UP!", 0, 0, { align: "center", size: 40, bold: true, color: "#ffe9a0" });
    ctx.restore();
    this.text(r.name, W / 2, by + 92, { align: "center", size: 26, bold: true, color: "#fff3c8" });
    this.text("LV " + r.fromLv + "   →   " + r.toLv, W / 2, by + 124, { align: "center", size: 22, color: "#fff" });
    const tot = r.totals || {};
    const rows = [["Max HP", r.gains.hp, tot.hp], ["Max MP", r.gains.mp, tot.mp], ["Attack", r.gains.atk, tot.atk], ["Defense", r.gains.def, tot.def]];
    rows.forEach(([k, v, total], i) => {
      if (t < 340 + i * 200) return;                  // cascade in
      const yy = by + 166 + i * 30;
      // show both the gain and the resulting total, e.g. "+ 6,  Max HP = 36"
      this.text("+ " + v, bx + 64, yy, { size: 18, color: "#9cf0a0" });
      this.text(k + " = " + total, bx + bw - 64, yy, { align: "right", size: 18, color: "#cfd6ff" });
    });
    if (r.newSkills.length && t > 340 + 4 * 200)
      this.text("Learned: " + r.newSkills.join(", "), W / 2, by + 296, { align: "center", size: 16, color: "#ffd479" });
    // page dots when more than one character leveled
    if (ups.length > 1) {
      const dotY = by + bh - 34;
      for (let i = 0; i < ups.length; i++) {
        ctx.fillStyle = i === b.levelIdx ? "#ffe9a0" : "rgba(220,228,255,0.35)";
        ctx.beginPath(); ctx.arc(W / 2 + (i - (ups.length - 1) / 2) * 20, dotY, 5, 0, 7); ctx.fill();
      }
    }
    const more = ups.length > 1 && b.levelIdx < ups.length - 1;
    this.text(more ? "Press ENTER  ▶" : "Press ENTER", W / 2, by + bh - 14, { align: "center", size: 14, color: "rgba(230,235,255,.7)" });
  },

  drawLose() {
    const W = this.cv.width, H = this.cv.height, ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.fillRect(0, 0, W, H);
    const arena = this.battle.target && this.battle.target.arena;
    this.text(arena ? "Defeated in the pit..." : this.player.name + " has fallen...", W / 2, H * 0.44, { align: "center", size: 30, bold: true, color: "#e8a0a0" });
    this.text("Press ENTER", W / 2, H * 0.44 + 40, { align: "center", size: 16, color: "rgba(230,235,255,.7)" });
  }
});
