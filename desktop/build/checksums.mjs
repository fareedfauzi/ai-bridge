// Writes release/SHA256SUMS.txt for the packages of the current version.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const release = path.join(here, "..", "release");
const { version } = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8"));
const names = fs.readdirSync(release).filter(name => name.startsWith(`AI-Bridge-${version}-`) && /\.(exe|AppImage|deb|dmg|zip)$/.test(name)).sort();
if (!names.length) throw new Error(`No packages of version ${version} in ${release}.`);
const lines = names.map(name => `${createHash("sha256").update(fs.readFileSync(path.join(release, name))).digest("hex")}  ${name}`);
fs.writeFileSync(path.join(release, "SHA256SUMS.txt"), lines.join("\n") + "\n");
console.log(lines.join("\n"));
