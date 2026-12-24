// Guards README front-page quality and flags zh-CN / zh-TW translations that fall behind README.md.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const READMES = ["README.md", "README.zh-CN.md", "README.zh-TW.md"];

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

// Strip fenced code blocks before inspecting headings or prose.
function stripCodeFences(md) {
  const out = [];
  let inFence = false;
  for (const line of md.split("\n")) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) out.push(line);
  }
  return out.join("\n");
}

// Return [{ h2, h3Count }] describing the H2/H3 outline of a README.
function outline(md) {
  const sections = [];
  for (const line of stripCodeFences(md).split("\n")) {
    if (/^##\s+/.test(line)) sections.push({ h2: line.replace(/^##\s+/, "").trim(), h3Count: 0 });
    else if (/^###\s+/.test(line) && sections.length > 0) sections[sections.length - 1].h3Count += 1;
  }
  return sections;
}

// Collect relative file paths from markdown links and HTML src/href attributes.
function localRefs(md) {
  const refs = new Set();
  const patterns = [
    /\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g,
    /\b(?:src|href)="([^"#]+)(?:#[^"]*)?"/g,
  ];
  for (const re of patterns) {
    for (const m of md.matchAll(re)) {
      const target = m[1];
      if (/^(?:https?:|mailto:|#)/.test(target)) continue;
      refs.add(target);
    }
  }
  return [...refs].sort();
}

describe("README translations and front-page coverage", () => {
  const texts = Object.fromEntries(READMES.map((f) => [f, read(f)]));
  const enOutline = outline(texts["README.md"]);

  it("includes a complete language switcher in every README", () => {
    for (const file of READMES) {
      const others = READMES.filter((f) => f !== file);
      for (const other of others) {
        assert.ok(
          texts[file].includes(`href="${other}"`) || texts[file].includes(`(${other})`),
          `${file} is missing a language switcher link to ${other}`,
        );
      }
    }
  });

  it("keeps zh-CN and zh-TW section structure aligned with README.md", () => {
    for (const file of ["README.zh-CN.md", "README.zh-TW.md"]) {
      const tr = outline(texts[file]);
      assert.equal(
        tr.length,
        enOutline.length,
        `${file} has ${tr.length} H2 sections, expected ${enOutline.length} to match README.md`,
      );
      for (let i = 0; i < enOutline.length; i += 1) {
        assert.equal(
          tr[i].h3Count,
          enOutline[i].h3Count,
          `${file} section #${i + 1} (${tr[i].h2}) has ${tr[i].h3Count} H3 subsections; README.md (${enOutline[i].h2}) has ${enOutline[i].h3Count}`,
        );
      }
    }
  });

  it("links every docs/clients/*.md guide in all three READMEs", () => {
    const clientDocs = readdirSync(join(root, "docs/clients"))
      .filter((f) => f.endsWith(".md"))
      .sort()
      .map((f) => `docs/clients/${f}`);
    assert.ok(clientDocs.length >= 10, "expected client guides in docs/clients/");

    for (const file of READMES) {
      const refs = new Set(localRefs(texts[file]));
      const missing = clientDocs.filter((doc) => !refs.has(doc));
      assert.deepEqual(missing, [], `${file} is missing client guide links: ${missing.join(", ")}`);
    }
  });

  it("resolves every local link and mirrors English doc links in translations", () => {
    const enDocs = localRefs(texts["README.md"]).filter((r) => r.startsWith("docs/") && r.endsWith(".md"));

    for (const file of READMES) {
      const refs = localRefs(texts[file]);
      for (const ref of refs) {
        const clean = ref.replace(/\/$/, "");
        assert.ok(existsSync(join(root, clean)), `${file} links to missing path: ${ref}`);
      }
      if (file !== "README.md") {
        const refSet = new Set(refs);
        const missing = enDocs.filter((doc) => !refSet.has(doc));
        assert.deepEqual(missing, [], `${file} is missing doc links present in README.md: ${missing.join(", ")}`);
      }
    }
  });

  it("keeps published benchmark numbers consistent with docs/benchmarks.md", () => {
    const bench = read("docs/benchmarks.md");
    const figures = ["35/35", "34/35", "12.2", "21,857", "18.9", "73,378", "38.8", "228,887", "557", "692", "1143", "1302", "2103"];
    for (const fig of figures) {
      assert.ok(bench.includes(fig), `docs/benchmarks.md does not contain expected figure ${fig}`);
      for (const file of READMES) {
        assert.ok(texts[file].includes(fig), `${file} is missing benchmark figure ${fig} from docs/benchmarks.md`);
      }
    }
  });

  it("has live badges and no private paths, internal hosts, or placeholders", () => {
    const forbidden = [
      { label: "macOS user path", re: /\/Users\// },
      { label: "local volume path", re: /\/Volumes\// },
      { label: "private IPv4", re: /\b(?:192\.168|10\.0)\.\d+\.\d+\b/ },
      { label: "unfilled clone placeholder", re: /<本仓库>|<本儲存庫>/ },
    ];
    for (const file of READMES) {
      assert.ok(
        texts[file].includes("img.shields.io/github/v/release/Mars-CRM-Agent/OpenSkydive"),
        `${file} is missing the live GitHub release badge`,
      );
      for (const { label, re } of forbidden) {
        assert.ok(!re.test(texts[file]), `${file} contains forbidden ${label}`);
      }
    }
  });

  it("uses Taiwan wording in README.zh-TW.md (outside inline code)", () => {
    const prose = stripCodeFences(texts["README.zh-TW.md"]).replace(/`[^`]*`/g, "");
    const mainlandOnly = ["软件", "默认", "屏幕录制", "辅助功能", "快捷方式", "服务器", "终端", "资源管理器", "剪贴板", "日志文件"];
    const found = mainlandOnly.filter((term) => prose.includes(term));
    assert.deepEqual(found, [], `README.zh-TW.md contains mainland-only terms: ${found.join(", ")}`);
  });
});
