// Cross-platform unit runner: node --test over every tests/unit/*.test.mjs and *.test.cjs.
// OPENCV_JS defaults to the vendored opencv.js so extract-palette.node.test.cjs runs instead of skipping.
import { readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'tests', 'unit');
const files = readdirSync(dir).filter((f) => /\.test\.(mjs|cjs)$/.test(f)).sort().map((f) => path.join(dir, f));
const OPENCV_JS = process.env.OPENCV_JS || path.join(root, 'public', 'vendor', 'opencv-4.13.0', 'opencv.js');
if (!existsSync(OPENCV_JS)) { console.error('OPENCV_JS not found: ' + OPENCV_JS); process.exit(1); }
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', env: { ...process.env, OPENCV_JS }, cwd: root });
process.exit(r.status ?? 1);
