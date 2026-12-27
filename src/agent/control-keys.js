// Control characters in type_text are keys, never text. A model that meant to press Escape before typing sent
// "\u001b12*8=" as six literal characters: Calculator took the "1" of "001b" and computed 112*8 = 896 (Mac,
// 2026-12-26 live-cost bench, both arms). So an escape the model spelled out (\u001b, \x1b, \033, or \e before a
// non-letter) is the Escape key, as is a real ESC character; carriage return, backspace and DEL are Return and
// Backspace. Tab and newline stay in the text: the executors already press Tab and Return for them (tables, lines).
// Any other control character cannot be typed or pressed, so the call is refused with what to do instead.
const SPELLED_ESC = /\\(?:u001[bB]|x1[bB]|033|e(?![A-Za-z]))/g;
const KEY_OF = { "\x1b": "escape", "\r": "return", "\b": "backspace", "\x7f": "backspace" };
// C0 controls and DEL, except tab and newline.
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/;

const hex = (c) => `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;

// text -> { steps: [{ type } | { key }] } in order, or { error } for the model. `extra` goes on every type step.
export function controlSteps(text, extra = {}) {
  // A path such as C:\example keeps its backslashes (unescapeNewlines in tools.js leaves paths alone the same way).
  const t = /^[A-Za-z]:\\/.test(text) ? text : text.replace(SPELLED_ESC, "\x1b").replaceAll("\r\n", "\n");
  if (!CONTROL.test(t)) return { steps: [{ type: t, ...extra }] };
  const steps = [];
  let run = "";
  for (const c of t) {
    if (!CONTROL.test(c)) { run += c; continue; }
    const key = KEY_OF[c];
    if (!key) return { error: `text has the control character ${hex(c)}, which cannot be typed: nothing was typed. Type only the visible text, and use press_key for keys (Escape, Return, Tab, Backspace).` };
    if (run) steps.push({ type: run, ...extra });
    run = "";
    steps.push({ key });
  }
  if (run) steps.push({ type: run, ...extra });
  return { steps };
}
