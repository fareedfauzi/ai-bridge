// Bundles the Python engine with its own Python into .engine/dist/ai-bridge-engine. Needs Python 3.11 to build.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, "..", ".engine");
const repo = path.join(here, "..", "..");
const venv = path.join(work, "venv");
const windows = process.platform === "win32";
const python = windows ? path.join(venv, "Scripts", "python.exe") : path.join(venv, "bin", "python");
const run = (file, ...args) => execFileSync(file, args, { stdio: "inherit" });

if (!fs.existsSync(python)) run(process.env.AI_BRIDGE_PYTHON || (windows ? "python" : "python3.11"), "-m", "venv", venv);
const version = execFileSync(python, ["-c", "import sys; print('%d.%d' % sys.version_info[:2])"], { encoding: "utf8" }).trim();
if (version !== "3.11") throw new Error(`The engine is built with Python 3.11, not ${version}. Set AI_BRIDGE_PYTHON and delete .engine.`);
run(python, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "-r", path.join(here, "requirements.txt"));

const { version: app } = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8"));
const numbers = `(${app.split("-")[0].split(".").join(", ")}, 0)`;
const text = { CompanyName: "AI Bridge", FileDescription: "AI Bridge local engine", FileVersion: app, ProductName: "AI Bridge", ProductVersion: app, OriginalFilename: "ai-bridge-engine.exe" };
const versionFile = path.join(work, "version.txt");
fs.writeFileSync(versionFile, `VSVersionInfo(ffi=FixedFileInfo(filevers=${numbers}, prodvers=${numbers}), kids=[
  StringFileInfo([StringTable('040904B0', [${Object.entries(text).map(([k, v]) => `StringStruct('${k}', '${v}')`).join(", ")}])]),
  VarFileInfo([VarStruct('Translation', [1033, 1200])])])\n`);

run(python, "-m", "PyInstaller", "--noconfirm", "--clean", "--log-level", "WARN", "--console", "--noupx", "--name", "ai-bridge-engine",
  "--paths", repo, ...(windows ? ["--icon", path.join(here, "icon.ico"), "--version-file", versionFile] : []),
  ...["tkinter", "unittest", "pydoc", "test", "readline"].flatMap(name => ["--exclude-module", name]),
  "--distpath", path.join(work, "dist"), "--workpath", path.join(work, "work"), "--specpath", work, path.join(here, "engine.py"));

// The licence of this exact Python, which on Windows also covers the libraries that come with it.
const licence = execFileSync(python, ["-c", "import os, sys, sysconfig; print(next(p for p in (os.path.join(d, 'LICENSE.txt') for d in (sys.base_prefix, sysconfig.get_path('stdlib'))) if os.path.isfile(p)))"], { encoding: "utf8" }).trim();
fs.copyFileSync(licence, path.join(work, "dist", "ai-bridge-engine", "PYTHON-LICENSE.txt"));
run(path.join(work, "dist", "ai-bridge-engine", windows ? "ai-bridge-engine.exe" : "ai-bridge-engine"), "--help");
