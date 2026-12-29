// Prepares the character editor:
//   1. clones 3d-gen into ./vendor/3d-gen and downloads its CC0 assets (~420 MB the first time)
//   2. copies its source into ./src/ara   (the editor imports its character builder and exporter)
//   3. copies its built assets into ./public/assets
//   4. adds any npm packages 3d-gen needs to this project's package.json
// Needs Node 20+ and git. Safe to run again to update.
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const run = (cmd, cwd) => execSync(cmd, { stdio: "inherit", cwd });

mkdirSync("vendor", { recursive: true });
if (existsSync("vendor/3d-gen/.git")) run("git pull --ff-only", "vendor/3d-gen");
else run("git clone https://github.com/olatunde85/3d-gen.git vendor/3d-gen");

// Copy the code first, so a failed asset download below doesn't leave src/ara empty.
rmSync("src/ara", { recursive: true, force: true });
cpSync("vendor/3d-gen/src", "src/ara", { recursive: true });
if (!existsSync("src/ara/core/looks.ts") && !existsSync("src/ara/core/looks")) {
  console.error("src/ara/core/looks is missing after the copy. 3d-gen's folder layout may have changed.");
  process.exit(1);
}

run("npm install", "vendor/3d-gen");
run("npm run setup-assets", "vendor/3d-gen");
rmSync("public/assets", { recursive: true, force: true });
cpSync("vendor/3d-gen/public/assets", "public/assets", { recursive: true });

// Merge dependencies. For three.js we take 3d-gen's version, since its code was tested against it.
const theirs = JSON.parse(readFileSync("vendor/3d-gen/package.json", "utf8"));
const ours = JSON.parse(readFileSync("package.json", "utf8"));
const added = [];
for (const [name, version] of Object.entries(theirs.dependencies ?? {})) {
  if (!ours.dependencies[name] || name === "three") {
    if (ours.dependencies[name] !== version) added.push(`${name}@${version}`);
    ours.dependencies[name] = version;
  }
}
const types = theirs.devDependencies?.["@types/three"];
if (types) ours.devDependencies["@types/three"] = types;
writeFileSync("package.json", JSON.stringify(ours, null, 2) + "\n");

console.log("\nDone." + (added.length ? ` Dependencies added or changed: ${added.join(", ")}.` : ""));
console.log("Now run:  npm install   then   npm run dev   and open http://localhost:3000/create");
