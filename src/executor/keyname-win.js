// xdotool-style key specs ("Return", "ctrl+a", "cmd+v") to Windows virtual keys for the foreground
// route (front-input-win.js). The same names as the helper's background keys
// (native-win/src/input/keyname.rs): super, cmd and meta mean Ctrl, so a plan written for a Mac keeps
// working; win names the Windows key. A punctuation key comes back as {ch}: its virtual key depends
// on the keyboard layout, so the driver resolves it with VkKeyScan.
const MODS = {
  super: 0x11, cmd: 0x11, command: 0x11, meta: 0x11, ctrl: 0x11, control: 0x11, primary: 0x11,
  shift: 0x10, alt: 0x12, opt: 0x12, option: 0x12, win: 0x5b, windows: 0x5b,
};
const v = (vk) => ({ vk, ext: false });
const x = (vk) => ({ vk, ext: true });
const NAMED = {
  return: v(0x0d), enter: v(0x0d), kp_enter: x(0x0d), escape: v(0x1b), esc: v(0x1b), tab: v(0x09), iso_left_tab: v(0x09),
  backspace: v(0x08), back_space: v(0x08), space: v(0x20), delete: x(0x2e), del: x(0x2e), insert: x(0x2d),
  home: x(0x24), end: x(0x23), page_up: x(0x21), pageup: x(0x21), prior: x(0x21), page_down: x(0x22), pagedown: x(0x22),
  next: x(0x22), left: x(0x25), up: x(0x26), right: x(0x27), down: x(0x28), menu: x(0x5d), caps_lock: v(0x14),
  print: x(0x2c), pause: v(0x13),
};
const CHARS = {
  minus: "-", plus: "+", equal: "=", comma: ",", period: ".", slash: "/", backslash: "\\", semicolon: ";",
  apostrophe: "'", grave: "`", bracketleft: "[", bracketright: "]",
};

function keyOf(token) {
  if ([...token].length === 1) {
    if (/[a-z]/.test(token)) return v(token.toUpperCase().charCodeAt(0));
    if (/[A-Z0-9]/.test(token)) return v(token.charCodeAt(0));
    if (token === " ") return v(0x20);
    return { ch: token };
  }
  const n = token.toLowerCase();
  if (n in NAMED) return NAMED[n];
  if (n in CHARS) return { ch: CHARS[n] };
  const kp = /^kp_([0-9])$/.exec(n);
  if (kp) return v(0x60 + Number(kp[1]));
  const f = /^f([0-9]{1,2})$/.exec(n);
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 24) return v(0x6f + Number(f[1]));
  return null;
}

/** A key spec -> {vk, ext, mods: [modifier vks]} or {ch, mods}; throws on an unknown key or modifier. */
export function parseKeyWin(spec) {
  const s = String(spec).trim();
  let head;
  let last;
  if (s.endsWith("++")) [head, last] = [s.slice(0, -2), "+"];
  else if (s === "+") [head, last] = ["", "+"];
  else {
    const i = s.lastIndexOf("+");
    [head, last] = i < 0 ? ["", s] : [s.slice(0, i), s.slice(i + 1)];
  }
  if (!last) throw new Error("empty key spec");
  const mods = [];
  for (const m of head.split("+").map((t) => t.trim()).filter(Boolean)) {
    const vk = MODS[m.toLowerCase()];
    if (!vk) throw new Error(`unknown modifier: ${m}`);
    if (!mods.includes(vk)) mods.push(vk);
  }
  // A modifier named alone ("ctrl", "win") is a press of that modifier.
  const alone = MODS[last.toLowerCase()];
  const key = keyOf(last) ?? (alone ? { vk: alone, ext: alone === 0x5b } : null);
  if (!key) throw new Error(`unknown key: ${last}`);
  return { ...key, mods };
}
