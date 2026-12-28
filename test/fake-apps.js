// Made-up app lists and a made-up desktop for the tests of src/apps and src/agent/aim.js, direct.js. Nothing here is read from
// a real computer.
export const app = (id, name, more = {}) => ({ id, name, names: [name], open: id, running: false, hidden: false, active: false, dock: false, agent: false, ...more });
export const APPS = () => [
  app("com.example.orca", "Orca", { running: true, active: true, dock: true }),
  app("com.google.Chrome", "Google Chrome", { running: true, dock: true }),
  app("com.tencent.xinWeChat", "微信", { names: ["微信", "WeChat"], running: true, dock: true }),
  app("com.apple.Notes", "备忘录", { names: ["备忘录", "Notes"] }),
  app("com.apple.calculator", "计算器", { names: ["计算器", "Calculator"] }),
  app("org.example.escrcpy", "Escrcpy", { running: true }),
  app("com.apple.Terminal", "终端", { names: ["终端", "Terminal"] }),
];
export const inventory = (list = APPS()) => ({ known: list, list: async () => list, warm: async () => list });

/** A desktop whose front app the test moves; it counts the looks and the pictures asked for. */
export function fakeDesk(front = "com.example.orca") {
  const d = { id: front, looks: 0, pictures: 0, fail: false,
    async look({ picture = false } = {}) {
      d.looks++;
      const out = { line: `[Screen now: in front: ${d.id} "secret title ${d.looks}"]`, front: d.id, ms: 1 };
      if (!picture) return out;
      d.pictures++;
      return { ...out, picture: Promise.resolve(d.fail ? { image: null, why: "test" } : { image: Buffer.from(`shot ${d.pictures}`), hidden: false, ms: 2 }) };
    },
    async front() { return { id: d.id, name: d.id }; } };
  return d;
}
