// Writes ../THIRD-PARTY-NOTICES.md from the packages that Vite really puts into the application. Run after changing dependencies.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, "..");
const folders = new Set(["@fontsource/jetbrains-mono", "@fontsource/plus-jakarta-sans", "material-symbols"].map(name => path.join(root, "node_modules", name).replace(/\\/g, "/")));
await build({ root, logLevel: "error", build: { write: false }, plugins: [{ name: "packages", generateBundle(_options, bundle) {
  for (const chunk of Object.values(bundle)) for (const [id, module] of Object.entries(chunk.modules ?? {})) {
    const folder = module.renderedLength && id.replace(/\\/g, "/").replace(/^\0/, "").match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
    if (folder) folders.add(folder);
  }
} }] });

const texts = new Map(); // licence text -> packages that share it
const add = (name, licence, text) => { const key = text.replace(/\r\n/g, "\n").trim(); texts.set(key, { licence, names: [...(texts.get(key)?.names ?? []), name] }); };
for (const folder of [...folders].sort()) {
  const { name, version, license } = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
  const file = fs.readdirSync(folder).find(f => /^licen[sc]e/i.test(f));
  if (!file) throw new Error(`${name} has no licence file.`);
  add(`${name} ${version}`, license, fs.readFileSync(path.join(folder, file), "utf8"));
}
add("@lobehub/icons-static-svg 1.107.0 (provider marks)", "MIT", fs.readFileSync(path.join(here, "licenses", "lobe-icons.txt"), "utf8"));

add("elevate.exe by Johannes Passing (Windows packages, from electron-builder)", "MIT", fs.readFileSync(path.join(here, "licenses", "elevate.txt"), "utf8"));

const sections = [...texts].map(([text, { licence, names }]) => `### ${names.join(", ")}\n\nLicense: ${licence}\n\n\`\`\`text\n${text}\n\`\`\`\n`);
const intro = fs.readFileSync(path.join(here, "licenses", "intro.md"), "utf8").replace(/\r\n/g, "\n").trim();
fs.writeFileSync(path.join(root, "..", "THIRD-PARTY-NOTICES.md"), `${intro}\n\n## Interface libraries, fonts and icons\n\n${sections.join("\n")}`);
console.log(`${folders.size + 2} components`);
