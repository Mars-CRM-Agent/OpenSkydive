// Shared by the Windows installer tests: a fake staged app and a copy of the real script that is safe to run on a
// machine with a real OpenSkydive install (own AppId, nothing that touches shared state).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const issPath = process.env.OSD_TEST_ISS || join(repo, "app-win", "installer", "OpenSkydive.iss");
const iconPath = join(repo, "app-win", "src", "OpenSkydive.Win", "Assets", "OpenSkydive.ico");
export const testAppId = "{0D5E2F7A-5B1C-4C2E-9E64-0A57E57B0000}";

function findIscc() {
  if (process.env.OPENSKYDIVE_ISCC) return process.env.OPENSKYDIVE_ISCC;
  const roots = [join(process.env.LOCALAPPDATA || "", "Programs"), process.env["ProgramFiles(x86)"], process.env.ProgramFiles];
  for (const root of roots.filter(Boolean)) {
    for (const v of ["Inno Setup 7", "Inno Setup 6"]) {
      const p = join(root, v, "ISCC.exe");
      if (existsSync(p)) return p;
    }
  }
  return null;
}
export const iscc = process.platform === "win32" ? findIscc() : null;

// A copy of the real script under its own AppId, without what touches shared state (Start menu, openskydive://
// scheme and Run value, at install and at uninstall, launching the app). With lockDir, one file into lockDir after everything else, so a
// handle held on it fails the install after all program files were written.
export function testScript(lockDir) {
  const iss = readFileSync(issPath, "utf8")
    .replace(/^AppId=.*$/m, `AppId={${testAppId}`)
    .replace(/^#include "SetAside\.iss"$/m, `#include "${join(dirname(issPath), "SetAside.iss")}"`)
    .replace(/^\[(Icons|Registry|Run)\][\s\S]*?(?=^\[)/gm, "")
    .replace(/^\s*Reg(DeleteValue|DeleteKeyIncludingSubkeys)\(HKCU,.*$/gm, "");
  if (!lockDir) return iss;
  return iss.replace(/^(Source: "\{#StageDir\}\\\*".*)$/m,
    `$1\nSource: "{#StageDir}\\..\\late.txt"; DestDir: "${lockDir}"; Flags: ignoreversion`);
}

export function stage(dir, version) {
  for (const sub of ["runtime", join("service", "bin"), "Assets"]) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, "OpenSkydive.exe"), `app ${version}`);
  writeFileSync(join(dir, "runtime", "node.exe"), `node ${version}`);
  writeFileSync(join(dir, "service", "bin", "openskydive.js"), `service ${version}`);
  writeFileSync(join(dir, "Assets", "icon.png"), `icon ${version}`);
  writeFileSync(join(dir, "service", `only-in-${version}.js`), version);
}

export function compile(base, version, script) {
  const dir = join(base, `v${version}`, "stage");
  stage(dir, version);
  writeFileSync(join(base, `v${version}`, "late.txt"), version);
  const r = spawnSync(iscc, ["/Q", `/DAppVersion=${version}.0.0`, `/DStageDir=${dir}`, `/DOutDir=${join(base, "out")}`,
    `/DIconFile=${iconPath}`, `/FOpenSkydive-Setup-${version}`, script], { encoding: "utf8", windowsHide: true });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}
