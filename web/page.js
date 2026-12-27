// Browser half of the web front end. ../web.c calls the methods of XBillPage;
// user input goes back to C through the exported Module._web_* functions.
"use strict";

const SCORES_KEY = "xbill-scores";

const SITES_URL =
  "https://raw.githubusercontent.com/syxanash/syxanash.github.io/refs/heads/development/src/resources/remote-desktops.json";

const XBillPage = {
  canvas: document.getElementById("field"),
  sheet: null,       // the image holding every sprite
  frames: null,      // sprite path -> {x, y, w, h} within the sheet
  cursors: {},       // cache of generated cursor pictures
  computers: {},     // computer name -> {image, shift}, from DESKTOPS
  icons: {},         // OS name -> [{sprite, cursor}, ...] replacing its picture
  iconIndex: 0,      // which of those to use, set from C before each draw
  cursor: null,      // the cursor picture in use
  mouse: null,       // mouse position on the canvas, null when outside
  menuItems: {},

  // The custom icon to use for a picture, or undefined to use the sheet.
  customIcon(name) {
    const list = this.icons[name];
    return list && list[this.iconIndex % list.length];
  },

  async loadImage(url) {
    const img = new Image();
    img.src = url;
    await img.decode();              // wait until it can be drawn
    return img;
  },

  // Turn an image or canvas into the pictures of an OS.
  makeIcon(img) {
    // OS sprites are 28x24. Centre the image in that, at a size which fits
    // the screens of the computers in DESKTOPS.
    const c = document.createElement("canvas");
    c.width = 28;
    c.height = 24;
    const scale = Math.min(18 / img.width, 18 / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    c.getContext("2d").drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);

    const n = document.createElement("canvas");
    n.width = c.width;
    n.height = c.height;
    const nctx = n.getContext("2d");
    nctx.filter = "invert(1)";
    nctx.drawImage(c, 0, 0);

    return {
      sprite: c,                     // on computers, and carried by Bill
      cursor: n                      // while you're dragging it
    };
  },

  async loadSprites() {
    const response = await fetch("xbill-sheet.json");
    if (!response.ok) throw new Error("could not load xbill-sheet.json");
    this.frames = (await response.json()).frames;
    this.sheet = await this.loadImage("xbill-sheet.png");
  },

  // The computers, and a logo for each OS until its favicons have loaded.
  async loadDesktops() {
    await Promise.all(Object.entries(DESKTOPS).map(async ([os, desktop]) => {
      const image = await this.loadImage(`wd/${desktop.file}`);
      this.computers[`${os}cpu`] = { image, shift: desktop.shift ?? 6 };
      this.icons[os] ??= [this.makeIcon(this.spriteCanvas(this.picture(os)))];
    }));
  },

  frame(path) {
    const f = this.frames[path];
    if (!f) throw new Error("missing sprite: " + path);
    return f;
  },

  picture(name) {
    // These have no picture of their own in the sheet. The game only needs a
    // size for computers, which is the same for all of them.
    if (this.computers[name]) name = "toaster";
    else if (DESKTOPS[name]) name = DESKTOPS[name].logo;
    return this.frame(`pixmaps/${name}.xpm`);
  },

  blit(ctx, f, x, y) {
    ctx.drawImage(this.sheet, f.x, f.y, f.w, f.h, x, y, f.w, f.h);
  },

  // Copy one sprite to its own canvas.
  spriteCanvas(f) {
    const c = document.createElement("canvas");
    c.width = f.w;
    c.height = f.h;
    this.blit(c.getContext("2d"), f, 0, 0);
    return c;
  },

  // Bitmaps are black on opaque white in the sheet. Paint the black pixels
  // with the given grey level (0-255) and make the white ones transparent.
  bitmapCanvas(f, level) {
    const c = this.spriteCanvas(f);
    const ctx = c.getContext("2d");
    const image = ctx.getImageData(0, 0, f.w, f.h);
    const d = image.data;
    for (let i = 0; i < d.length; i += 4) {
      const ink = d[i] < 128;
      d[i] = d[i + 1] = d[i + 2] = level;
      d[i + 3] = ink ? 255 : 0;
    }
    ctx.putImageData(image, 0, 0);
    return c;
  },

  // MARK: ---- window, menus and input ----

  makeWindow(size) {
    const canvas = this.canvas;
    canvas.width = canvas.height = size;
    this.screen = canvas.getContext("2d");

    // As in the original, draw off screen and copy finished frames over.
    this.back = document.createElement("canvas");
    this.back.width = this.back.height = size;
    this.ctx = this.back.getContext("2d");
    this.ctx.lineWidth = 2;
    this.ctx.lineCap = "round";
    this.ctx.font = "13px sans-serif";

    const send = (fn, e) => {
      const r = canvas.getBoundingClientRect();
      fn(Math.floor((e.clientX - r.left) * size / r.width),
        Math.floor((e.clientY - r.top) * size / r.height));
    };
    // Runs before the game's own handlers, so the cursor is never out of place.
    const track = e => {
      const r = canvas.getBoundingClientRect();
      this.mouse = e.pointerType !== "mouse" || e.type === "pointerleave"
        ? null
        : {
          x: Math.floor((e.clientX - r.left) * size / r.width),
          y: Math.floor((e.clientY - r.top) * size / r.height)
        };
      if (this.cursor) this.refresh();
    };
    for (const type of ["pointerenter", "pointermove", "pointerdown", "pointerleave"])
      canvas.addEventListener(type, track);

    canvas.addEventListener("pointerdown", e => {
      if (e.button !== 0 || !e.isPrimary) return;
      canvas.setPointerCapture(e.pointerId); // see the release even if outside
      send(Module._web_button_press, e);
    });
    canvas.addEventListener("pointerup", e => {
      if (e.button === 0 && e.isPrimary) send(Module._web_button_release, e);
    });
    canvas.addEventListener("pointercancel", e => {
      if (e.isPrimary) send(Module._web_button_release, e);
    });

    // The original pauses while the mouse is outside the window. Fingers
    // "leave" on every tap, so this only applies to a mouse.
    canvas.addEventListener("pointerenter", e => {
      if (e.pointerType === "mouse") Module._web_enter_window();
    });
    canvas.addEventListener("pointerleave", e => {
      if (e.pointerType === "mouse") Module._web_leave_window();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) Module._web_leave_window();
      else Module._web_enter_window();
    });

    // Close an open menu when clicking elsewhere.
    document.addEventListener("pointerdown", e => {
      for (const menu of document.querySelectorAll("#menubar details"))
        if (!menu.contains(e.target)) menu.open = false;
    });
  },

  addMenuItem(menu, dialog, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      button.closest("details").open = false;
      Module._web_menu(dialog);
    });
    document.querySelector(`#menubar [data-menu="${menu}"]`).append(button);
    this.menuItems[dialog] = button;
  },

  setMenuEnabled(dialog, enabled) {
    this.menuItems[dialog].disabled = !enabled;
  },

  // MARK: ---- drawing ----

  clear() {
    this.ctx.fillStyle = "white";
    this.ctx.fillRect(0, 0, this.back.width, this.back.height);
    this.ctx.fillStyle = "black";
  },

  refresh() {
    this.screen.drawImage(this.back, 0, 0);
    if (this.cursor && this.mouse) {
      const { cursor, mouse } = this;
      this.screen.drawImage(cursor, mouse.x - (cursor.width >> 1),
        mouse.y - (cursor.height >> 1));
    }
  },

  drawImage(name, x, y) {
    const computer = this.computers[name];
    const custom = this.customIcon(name);
    if (computer) this.ctx.drawImage(computer.image, x - computer.shift, y);
    else if (custom) this.ctx.drawImage(custom.sprite, x, y);
    else this.blit(this.ctx, this.picture(name), x, y);
  },

  drawLine(x1, y1, x2, y2) {
    this.ctx.beginPath();
    this.ctx.moveTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.stroke();
  },

  drawString(str, x, y) {
    this.ctx.fillText(str, x, y);
  },

  // X cursors are a black bitmap over an optional white mask. They are drawn on
  // the canvas because Chrome drops CSS cursor images on click in an iframe.
  setCursor(name, masked) {
    const custom = this.customIcon(name);
    if (!custom && !this.cursors[name]) {
      const f = this.frame(`bitmaps/${name}.xbm`);
      const c = document.createElement("canvas");
      c.width = f.w;
      c.height = f.h;
      const ctx = c.getContext("2d");
      if (masked) {
        const mask = this.frame(`bitmaps/${name}_mask.xbm`);
        ctx.drawImage(this.bitmapCanvas(mask, 255), 0, 0);
      }
      ctx.drawImage(this.bitmapCanvas(f, 0), 0, 0);
      this.cursors[name] = c;
    }
    this.cursor = custom ? custom.cursor : this.cursors[name];
    this.canvas.style.cursor = "none";
    this.refresh();
  },

  // MARK: ---- dialogs ----

  // Resolves to {ok, value} once the user has answered.
  dialog({ text, pictures, button, cancel, input }) {
    return new Promise(resolve => {
      const dlg = document.createElement("dialog");
      const form = document.createElement("form");
      form.method = "dialog"; // submitting closes the dialog

      for (const name of pictures)
        form.append(this.spriteCanvas(this.picture(name)));

      const pre = document.createElement("pre");
      pre.textContent = text;
      form.append(pre);

      let field = null;
      if (input) {
        field = document.createElement("input");
        field.maxLength = 20;
        field.autocomplete = "off";
        field.setAttribute("aria-label", text);
        form.append(field);
      }

      const buttons = document.createElement("div");
      buttons.className = "buttons";
      const addButton = (label, value) => {
        const b = document.createElement("button");
        b.value = value;
        b.textContent = label;
        buttons.append(b);
      };
      addButton(button, "ok");
      if (cancel) addButton("Cancel", "cancel");
      form.append(buttons);

      dlg.append(form);
      // Escape closes the dialog too, leaving returnValue empty.
      dlg.addEventListener("close", () => {
        dlg.remove();
        resolve({
          ok: dlg.returnValue === "ok",
          value: field ? field.value.trim() : ""
        });
      });
      document.body.append(dlg);
      dlg.showModal();
      if (field) field.focus();
    });
  },

  // MARK: ---- scores ----

  // Storage can be unavailable (private browsing); the game works without it.
  saveScores(text) {
    try { localStorage.setItem(SCORES_KEY, text); } catch (e) { console.warn(e); }
  },

  savedScores() {
    try { return localStorage.getItem(SCORES_KEY); } catch (e) { return null; }
  },

  quit() {
    location.reload(); // back to the title screen
  }
};

// Emscripten attaches the compiled program to this global.
var Module = {};

async function getData(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Response status: ${response.status}`);
    }

    const result = await response.json();
    return result;
  } catch (error) {
    console.error(error.message);
  }
}

const favicon = domain =>
  `https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${domain}&size=48`;

const ICONS_PER_OS = 4;

function pickSites(sites) {
  const picks = {};

  for (const [os, { file }] of Object.entries(DESKTOPS)) {
    const candidates = sites.filter(site => site.icon === file);
    if (candidates.length === 0) continue; // keep the logo

    const chosen = [];
    while (chosen.length < ICONS_PER_OS && candidates.length > 0) {
      const i = Math.floor(Math.random() * candidates.length);
      chosen.push(...candidates.splice(i, 1)); // remove it, so no repeats
    }
    picks[os] = chosen.map(site => encodeURIComponent(site.url));
  }
  return picks;
}

// MARK: --- data model ---

// The kinds of computer in the game, named as in osname in ../OS.c.
// file:  its picture in wd/, which is also what "icon" is in the list of sites
// logo:  sprite to show on it if no favicon could be loaded
// shift: how far left to draw it, to get its screen behind the favicon
const DESKTOPS = {
  win3: { file: "win3.gif", logo: "wingdows" },
  windows: { file: "windows.gif", logo: "wingdows" },
  windows_new: { file: "windows_new.png", logo: "wingdows", shift: 11 },
  windows11: { file: "windows11.gif", logo: "wingdows" },
  mac: { file: "mac.gif", logo: "apple" },
  mac_new: { file: "mac_new.gif", logo: "apple" },
  linux: { file: "linux.gif", logo: "linux" },
  unix: { file: "unix.gif", logo: "sun" },
  amiga: { file: "amiga.gif", logo: "palm" },
  atari: { file: "atari.gif", logo: "palm" },
  next: { file: "next.gif", logo: "next" },
  ibm: { file: "IBM.gif", logo: "os2" },
  obscure: { file: "obscure.gif", logo: "hurd" },
};

let activeSites = [];   // downloaded once, reused for every new game

// Replace an OS's icons with the ones that load; keep the old if none do.
async function loadIcons(os, urls) {
  const results = await Promise.allSettled(urls.map(
    async url => XBillPage.makeIcon(await XBillPage.loadImage(url))
  ));
  const icons = results.filter(r => r.status === "fulfilled").map(r => r.value);
  if (icons.length > 0) XBillPage.icons[os] = icons;
  else console.warn(`no icons for ${os}`);
}

// Give every OS new random favicons. Also called from ../web.c on a new game
// and between levels.
function shuffleIcons() {
  for (const [os, domains] of Object.entries(pickSites(activeSites)))
    loadIcons(os, domains.map(favicon));
}

async function loadSiteIcons() {
  // Local file, so it doesn't depend on the JSON fetch below
  loadIcons("wingdows", ["AI.png"]);

  const wdgSites = await getData(SITES_URL);
  if (!wdgSites) return;

  activeSites = wdgSites.filter(site => !site.noFavicon && site.archive === "");
  shuffleIcons();
}

loadSiteIcons();

// MARK: --- main ---

// The C main() draws the logo straight away, so sprites have to come first.
XBillPage.loadSprites().then(() => XBillPage.loadDesktops()).then(() => {
  const script = document.createElement("script");
  script.src = "xbill.js";
  document.body.append(script);
}).catch(err => {
  console.error(err);
  document.getElementById("error").textContent =
    "XBill could not start: " + err.message;
});
