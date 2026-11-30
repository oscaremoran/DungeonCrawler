/* Battle backdrops — one per kind of place, built from the game's own art so a
 * fight looks like the area it happens in. Each backdrop is painted once into an
 * offscreen canvas (cached per theme and screen size) and drawn each frame, with
 * a few cheap animated particles (fireflies, wisps, dust) layered on top.
 * Methods are attached to the Game prototype; renderBattle calls drawBattleBackdrop. */
Object.assign(Game.prototype, {

  /* which backdrop suits the area the fight started in */
  battleTheme() {
    const a = this.area || "forest";
    if (a === "room3") return "lair";
    if (a === "koro_inn") return "inn";
    if (a === "arena") return "arena";
    if (a.startsWith("koro")) return "town";
    if (a === "worldmap") return "road";
    if (a === "xalkorr") return "bone";
    return "forest";                                   // Greenwood + the Goblin Warren
  },

  drawBattleBackdrop(W, H) {
    const theme = this.battleTheme(), key = theme + "_" + W + "x" + H;
    this._backdrops = this._backdrops || {};
    if (!this._backdrops[key]) this._backdrops[key] = this.paintBackdrop(theme, W, H);
    this.ctx.drawImage(this._backdrops[key], 0, 0);
    this.drawBackdropParticles(theme, W, H);
  },

  /* ------------------------------ painting ------------------------------ */
  paintBackdrop(theme, W, H) {
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const c = cv.getContext("2d"); c.imageSmoothingEnabled = false;
    const art = this.art, rng = mulberry32(0xB47 + theme.length * 97);
    const HZ = Math.round(H * 0.5);                    // the horizon: sky above, ground below

    // helpers -------------------------------------------------------------
    const grad = (y0, y1, stops) => {
      const g = c.createLinearGradient(0, y0, 0, y1);
      stops.forEach(([at, col]) => g.addColorStop(at, col));
      return g;
    };
    const glow = (x, y, r, col) => {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, col); g.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
    };
    // fill a rectangle with a repeating ground texture at `size` px per tile
    const tiles = (k, x, y, w, h, size) => {
      const img = art[k]; if (!img) return;
      for (let ty = y; ty < y + h; ty += size)
        for (let tx = x; tx < x + w; tx += size) c.drawImage(img, Math.round(tx), Math.round(ty), size + 1, size + 1);
    };
    // a prop sprite, `width` px wide, bottom-centred at (cx, baseY), shaded toward `shade`
    const prop = (k, cx, baseY, width, shade, amt, flip) => {
      const img = this.tintedArt(k, shade, amt); if (!img) return;
      const h = width * (img.height / img.width);
      c.save();
      if (flip) { c.translate(cx, 0); c.scale(-1, 1); c.translate(-cx, 0); }
      c.drawImage(img, Math.round(cx - width / 2), Math.round(baseY - h), Math.round(width), Math.round(h));
      c.restore();
    };
    const sky = stops => { c.fillStyle = grad(0, HZ + 20, stops); c.fillRect(0, 0, W, HZ + 20); };
    // haze where the ground meets the sky, and a gentle darkening toward the bottom
    const groundShade = (haze, foot) => {
      c.fillStyle = grad(HZ, H, [[0, haze], [0.3, "rgba(0,0,0,0)"], [0.75, "rgba(0,0,0,0)"], [1, foot]]);
      c.fillRect(0, HZ, W, H - HZ);
    };
    // a patch of texture clipped to an ellipse: the trodden clearing the fight happens on
    const clearing = (k, size, alpha, rim) => {
      c.save(); c.beginPath(); c.ellipse(W * 0.5, H * 0.67, W * 0.47, H * 0.13, 0, 0, Math.PI * 2); c.clip();
      c.globalAlpha = alpha; tiles(k, 0, HZ, W, H - HZ, size); c.globalAlpha = 1; c.restore();
      c.strokeStyle = rim; c.lineWidth = 12;
      c.beginPath(); c.ellipse(W * 0.5, H * 0.67, W * 0.47, H * 0.13, 0, 0, Math.PI * 2); c.stroke();
    };
    const vignette = a => {
      const g = c.createRadialGradient(W / 2, H * 0.55, H * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.8);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(0,0,0,${a})`);
      c.fillStyle = g; c.fillRect(0, 0, W, H);
    };
    const treeRow = (baseY, step, wMin, wMax, shade, amt, jitter) => {
      for (let x = -step; x < W + step; x += step * (0.75 + rng() * 0.5))
        prop("tree", x, baseY + rng() * jitter, wMin + rng() * (wMax - wMin), shade, amt, rng() < 0.5);
    };

    if (theme === "forest" || theme === "lair") {
      const dark = theme === "lair";
      sky(dark ? [[0, "#060c08"], [0.6, "#132019"], [1, "#2a3a2a"]]
               : [[0, "#11241a"], [0.55, "#2b4d35"], [0.9, "#7d8f56"], [1, "#b09a5e"]]);
      if (!dark) glow(W * 0.55, HZ - 10, W * 0.42, "rgba(255,214,140,0.38)");   // low sun behind the trees
      treeRow(HZ + 4, 30, 64, 84, dark ? "#070d09" : "#18301f", 0.88, 8);       // far tree line
      treeRow(HZ + 30, 78, 120, 160, dark ? "#0b130d" : "#1f3a27", 0.6, 14);    // nearer trees
      if (dark) for (let i = 0; i < 6; i++) prop("rock", W * (0.08 + i * 0.17) + rng() * 40, HZ + 46, 70 + rng() * 40, "#101810", 0.55, rng() < 0.5);
      tiles(dark ? "dirt" : "grass", 0, HZ + 10, W, H - HZ, 72);
      if (!dark) clearing("dirt", 64, 0.9, "rgba(40,62,30,0.55)");
      groundShade(dark ? "rgba(8,14,10,0.8)" : "rgba(24,44,28,0.7)", dark ? "rgba(0,0,0,0.6)" : "rgba(0,0,0,0.4)");
      if (dark) {                                      // shafts of light through the canopy
        c.fillStyle = "rgba(200,235,170,0.07)";
        for (const x of [0.22, 0.48, 0.74]) {
          c.beginPath(); c.moveTo(W * x - 30, 0); c.lineTo(W * x + 30, 0);
          c.lineTo(W * x + 120, H * 0.78); c.lineTo(W * x - 10, H * 0.78); c.closePath(); c.fill();
        }
      } else {
        prop("bush", W * 0.05, H * 0.76, 130, "#000", 0.25, false);         // foreground framing
        prop("bush", W * 0.96, H * 0.74, 120, "#000", 0.25, true);
        prop("flowers_red", W * 0.14, H * 0.79, 70, "#000", 0.1, false);
        prop("flowers_orange", W * 0.88, H * 0.8, 80, "#000", 0.1, false);
      }
      vignette(dark ? 0.75 : 0.5);
    }

    else if (theme === "road") {
      sky([[0, "#3f6fa8"], [0.6, "#93b6d6"], [0.92, "#e9d3a6"], [1, "#f2c98a"]]);
      for (let i = 0; i < 5; i++) {                    // a few soft clouds
        const cx = W * (0.1 + i * 0.2) + rng() * 60, cy = H * (0.08 + rng() * 0.16);
        c.fillStyle = "rgba(255,255,255,0.55)";
        for (let j = 0; j < 4; j++) { c.beginPath(); c.ellipse(cx + j * 26, cy + (j % 2) * 6, 34, 16, 0, 0, Math.PI * 2); c.fill(); }
      }
      const ridge = (y, amp, wl, col) => {             // rolling hills
        c.fillStyle = col; c.beginPath(); c.moveTo(0, HZ + 30);
        for (let x = 0; x <= W; x += 8) c.lineTo(x, y + Math.sin(x / wl) * amp + Math.sin(x / (wl * 0.43)) * amp * 0.4);
        c.lineTo(W, HZ + 30); c.closePath(); c.fill();
      };
      ridge(HZ - 46, 18, 170, "#6f9a68");
      ridge(HZ - 18, 14, 120, "#58864f");
      treeRow(HZ + 8, 120, 50, 70, "#2c5232", 0.45, 10);
      tiles("grass", 0, HZ + 10, W, H - HZ, 72);
      c.save(); c.beginPath(); c.moveTo(0, H * 0.6);   // the dirt road running across the field
      for (let x = 0; x <= W; x += 20) c.lineTo(x, H * 0.6 + Math.sin(x / 90) * 5);
      for (let x = W; x >= 0; x -= 20) c.lineTo(x, H * 0.74 + Math.sin(x / 70 + 1) * 6);
      c.closePath(); c.clip(); tiles("dirt", 0, H * 0.55, W, H * 0.25, 64); c.restore();
      groundShade("rgba(120,140,100,0.45)", "rgba(0,0,0,0.35)");
      prop("rock", W * 0.06, H * 0.78, 110, "#000", 0.2, false);
      prop("bush", W * 0.95, H * 0.77, 120, "#000", 0.2, true);
      vignette(0.4);
    }

    else if (theme === "town") {
      sky([[0, "#2f4672"], [0.6, "#7389ad"], [1, "#e8bb86"]]);
      glow(W * 0.3, HZ - 20, W * 0.35, "rgba(255,200,130,0.3)");
      const houses = ["house_red", "house_blue", "house_green", "house_yellow", "house_purple"];
      for (let i = 0; i < 6; i++)
        prop(houses[i % houses.length], W * (0.04 + i * 0.185), HZ + 34, 190 + rng() * 30, "#26203a", 0.32, false);
      tiles("wood_floor", 0, HZ + 30, W, H - HZ, 64);
      groundShade("rgba(40,30,50,0.6)", "rgba(0,0,0,0.4)");
      prop("crate", W * 0.05, H * 0.78, 70, "#000", 0.15, false);
      prop("crate", W * 0.94, H * 0.79, 66, "#000", 0.15, false);
      vignette(0.45);
    }

    else if (theme === "inn") {
      c.fillStyle = "#3a2314"; c.fillRect(0, 0, W, HZ + 30);       // plank back wall
      c.fillStyle = "#2a180c";
      for (let x = 0; x < W; x += 38) c.fillRect(x, 0, 3, HZ + 30);
      c.fillStyle = "#22130a";
      c.fillRect(0, H * 0.1, W, 14); c.fillRect(0, HZ + 18, W, 14);  // beams
      for (const x of [0.2, 0.5, 0.8]) {                             // hanging lanterns
        glow(W * x, H * 0.2, 210, "rgba(255,180,90,0.42)");
        c.fillStyle = "#1c0f06"; c.fillRect(W * x - 1, H * 0.1, 2, H * 0.07);
        c.fillStyle = "#ffcf7a"; c.fillRect(W * x - 9, H * 0.17, 18, 22);
      }
      tiles("inn_floor", 0, HZ + 30, W, H - HZ, 60);
      prop("table", W * 0.16, HZ + 60, 170, "#1a0c04", 0.35, false);
      prop("patron_1", W * 0.12, HZ + 50, 52, "#1a0c04", 0.4, false);
      prop("table", W * 0.52, HZ + 56, 160, "#1a0c04", 0.4, false);
      for (let i = 0; i < 3; i++) prop("crate", W * 0.9 + (i % 2) * 34, HZ + 60 - (i === 2 ? 28 : 0), 70, "#1a0c04", 0.35, false);
      groundShade("rgba(40,20,8,0.6)", "rgba(0,0,0,0.45)");
      c.fillStyle = "rgba(255,170,80,0.06)"; c.fillRect(0, 0, W, H);   // warm cast
      vignette(0.6);
    }

    else if (theme === "arena") {
      sky([[0, "#232c46"], [0.6, "#5d6584"], [1, "#d1ad84"]]);
      const wallTop = HZ - 80;
      for (let i = 0; i < 70; i++) {                   // the crowd packed above the pit wall
        c.fillStyle = `rgba(${20 + (rng() * 30) | 0},${16 + (rng() * 20) | 0},${24 + (rng() * 30) | 0},1)`;
        const x = rng() * W, y = wallTop - 6 - rng() * 38;
        c.beginPath(); c.arc(x, y, 7 + rng() * 3, 0, Math.PI * 2); c.fill();
        c.fillRect(x - 8, y + 4, 16, 14);
      }
      c.fillStyle = "#5e554a"; c.fillRect(0, wallTop, W, HZ + 20 - wallTop);   // stone pit wall
      c.strokeStyle = "rgba(30,24,18,0.6)"; c.lineWidth = 2;
      for (let row = 0, y = wallTop; y < HZ + 20; y += 26, row++)
        for (let x = (row % 2) * 30 - 30; x < W; x += 60) c.strokeRect(x, y, 60, 26);
      c.fillStyle = "#3e352c"; c.fillRect(0, wallTop, W, 8);
      for (const x of [0.12, 0.34, 0.66, 0.88]) {      // banners
        c.fillStyle = "#8a1e1e"; c.beginPath();
        c.moveTo(W * x - 22, wallTop + 8); c.lineTo(W * x + 22, wallTop + 8); c.lineTo(W * x + 22, wallTop + 66);
        c.lineTo(W * x, wallTop + 52); c.lineTo(W * x - 22, wallTop + 66); c.closePath(); c.fill();
        c.fillStyle = "#e0b24a"; c.fillRect(W * x - 22, wallTop + 8, 44, 5);
      }
      tiles("dirt", 0, HZ + 20, W, H - HZ, 64);
      c.fillStyle = "rgba(225,185,120,0.32)"; c.fillRect(0, HZ + 20, W, H - HZ);   // sand
      for (const x of [0.05, 0.95]) prop("crate", W * x, HZ + 52, 80, "#000", 0.25, false);
      groundShade("rgba(60,45,30,0.55)", "rgba(0,0,0,0.4)");
      vignette(0.55);
    }

    else if (theme === "bone") {
      sky([[0, "#07040f"], [0.55, "#24113a"], [1, "#4d2a58"]]);
      for (let i = 0; i < 60; i++) {                   // stars
        c.fillStyle = `rgba(230,220,255,${0.3 + rng() * 0.6})`;
        c.fillRect((rng() * W) | 0, (rng() * HZ * 0.8) | 0, 2, 2);
      }
      glow(W * 0.78, H * 0.16, 150, "rgba(220,200,255,0.35)");   // the moon
      c.fillStyle = "#eee6ff"; c.beginPath(); c.arc(W * 0.78, H * 0.16, 44, 0, Math.PI * 2); c.fill();
      c.fillStyle = "rgba(160,140,200,0.35)";
      c.beginPath(); c.arc(W * 0.78 - 12, H * 0.16 - 8, 9, 0, Math.PI * 2); c.arc(W * 0.78 + 14, H * 0.16 + 10, 6, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#12091d";                         // distant spires of the city
      for (let x = -20; x < W + 40; x += 46 + rng() * 40) {
        const w = 18 + rng() * 26, top = HZ - 40 - rng() * 130;
        c.beginPath(); c.moveTo(x, HZ + 10); c.lineTo(x, top + 26); c.lineTo(x + w / 2, top); c.lineTo(x + w, top + 26); c.lineTo(x + w, HZ + 10); c.closePath(); c.fill();
      }
      const props = ["xk_deadtree", "xk_gravestone", "xk_statue", "xk_skull_totem", "xk_gravestone", "xk_deadtree"];
      for (let i = 0; i < 9; i++) {
        const k = props[(rng() * props.length) | 0];
        const width = k === "xk_deadtree" ? 120 : k === "xk_statue" ? 90 : 60;
        prop(k, W * (0.02 + i * 0.12) + rng() * 30, HZ + 26 + rng() * 14, width, "#150a22", 0.45, rng() < 0.5);
      }
      tiles("xk_ground", 0, HZ + 20, W, H - HZ, 80);
      c.fillStyle = grad(HZ, HZ + 90, [[0, "rgba(150,120,200,0.3)"], [1, "rgba(150,120,200,0)"]]);   // ground fog
      c.fillRect(0, HZ, W, 90);
      groundShade("rgba(30,15,45,0.55)", "rgba(0,0,0,0.5)");
      prop("xk_candles", W * 0.06, H * 0.78, 70, "#000", 0.2, false);
      prop("xk_skull_pile", W * 0.95, H * 0.79, 120, "#000", 0.3, false);
      vignette(0.7);
    }
    return cv;
  },

  /* a copy of an art sprite shaded toward `color` by `amt` (0..1), cached */
  tintedArt(key, color, amt) {
    const img = this.art[key]; if (!img) return null;
    if (!amt) return img;
    this._tinted = this._tinted || {};
    const k = key + "|" + color + "|" + amt;
    if (!this._tinted[k]) {
      const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
      const t = cv.getContext("2d");
      t.drawImage(img, 0, 0);
      t.globalCompositeOperation = "source-atop";      // shade only where the sprite is
      t.globalAlpha = amt; t.fillStyle = color; t.fillRect(0, 0, cv.width, cv.height);
      this._tinted[k] = cv;
    }
    return this._tinted[k];
  },

  /* ------------------------- animated particles ------------------------- */
  drawBackdropParticles(theme, W, H) {
    const ctx = this.ctx, t = this.t, HZ = H * 0.5;
    if (theme === "forest" || theme === "lair") {     // fireflies / drifting motes
      const n = theme === "forest" ? 16 : 12;
      for (let i = 0; i < n; i++) {
        const x = ((i * 197.3) % W) + Math.sin(t / 1400 + i * 1.7) * 50;
        const y = HZ + 20 + ((i * 61.7) % (H * 0.3)) + Math.sin(t / 900 + i * 2.3) * 16;
        const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t / 380 + i * 1.3));
        ctx.fillStyle = theme === "forest" ? `rgba(225,255,130,${a})` : `rgba(210,230,190,${a * 0.6})`;
        ctx.fillRect(x | 0, y | 0, 3, 3);
      }
    } else if (theme === "bone") {                    // pale wisps rising from the graves
      for (let i = 0; i < 14; i++) {
        const rise = (t / 45 + i * 83) % (H * 0.55);
        const x = ((i * 173.1) % W) + Math.sin(t / 700 + i) * 22, y = H * 0.82 - rise;
        const a = 0.45 * Math.sin(Math.PI * rise / (H * 0.55));
        ctx.fillStyle = `rgba(195,150,255,${a})`;
        ctx.fillRect(x | 0, y | 0, 3, 4);
      }
    } else if (theme === "arena" || theme === "road") {   // a little dust on the air
      for (let i = 0; i < 10; i++) {
        const x = (t / 30 + i * 131) % (W + 40) - 20, y = HZ + 40 + ((i * 47) % (H * 0.25)) + Math.sin(t / 600 + i) * 8;
        ctx.fillStyle = theme === "arena" ? "rgba(240,215,170,0.35)" : "rgba(255,255,240,0.25)";
        ctx.fillRect(x | 0, y | 0, 2, 2);
      }
    }
  },
});
