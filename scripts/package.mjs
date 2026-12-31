import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('static/manifest.json', 'utf8'));
mkdirSync('release', { recursive: true });
const out = `../release/kibitz-${version}.zip`;
rmSync(`release/kibitz-${version}.zip`, { force: true });
execFileSync('zip', ['-qr', out, '.'], { cwd: 'dist' });
console.log(`release/kibitz-${version}.zip`);
