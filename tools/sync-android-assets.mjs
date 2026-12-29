import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = process.cwd();
const webDist = path.join(root, 'apps', 'web', 'dist');
const androidPublic = path.join(root, 'apps', 'android', 'app', 'src', 'main', 'assets', 'public');

console.log('[sync] Building apps/web...');
execSync('npm --prefix apps/web run build', { stdio: 'inherit', cwd: root });

if (!fs.existsSync(webDist)) {
  throw new Error(`Missing build output: ${webDist}`);
}

const preserved = new Set(['cordova.js', 'cordova_plugins.js', 'plugins']);
if (fs.existsSync(androidPublic)) {
  for (const entry of fs.readdirSync(androidPublic)) {
    if (preserved.has(entry)) continue;
    fs.rmSync(path.join(androidPublic, entry), { recursive: true, force: true });
  }
} else {
  fs.mkdirSync(androidPublic, { recursive: true });
}

fs.cpSync(webDist, androidPublic, { recursive: true });
console.log(`[sync] Copied ${webDist} -> ${androidPublic} (preserved Capacitor/Cordova shims)`);
