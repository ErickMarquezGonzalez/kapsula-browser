'use strict';
// Compila el instalador NSIS sin wine: usa el makensis nativo que descarga electron-builder.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const version = require(path.join(root, 'package.json')).version;
const src = path.join(root, 'dist', 'win-unpacked');
if (!fs.existsSync(path.join(src, 'Kapsula.exe'))) throw new Error('Falta dist/win-unpacked: ejecuta electron-builder antes');

const cache = process.env.ELECTRON_BUILDER_CACHE || path.join(os.homedir(), process.platform === 'win32' ? 'AppData/Local/electron-builder/Cache' : process.platform === 'darwin' ? 'Library/Caches/electron-builder' : '.cache/electron-builder');
const nsisRoot = fs.readdirSync(cache).filter((d) => /^nsis-\d/.test(d)).map((d) => path.join(cache, d)).flatMap((d) => fs.readdirSync(d).map((x) => path.join(d, x))).find((d) => fs.existsSync(path.join(d, 'Stubs')));
if (!nsisRoot) throw new Error('No se encontró NSIS en la caché de electron-builder');
const bin = process.platform === 'win32' ? path.join(nsisRoot, 'makensis.exe') : path.join(nsisRoot, process.platform === 'darwin' ? 'mac' : 'linux', 'makensis');
fs.chmodSync(bin, 0o755);
const out = path.join(root, 'dist', `Kapsula-Setup-${version}.exe`);
execFileSync(bin, ['-V2', `-DVERSION=${version}`, `-DSRCDIR=${src}`, `-DOUTFILE=${out}`, path.join(__dirname, 'kapsula.nsi')], { stdio: 'inherit', env: { ...process.env, NSISDIR: nsisRoot }, cwd: __dirname });
console.log('Instalador:', out);
