/**
 * Write the read-only snapshot for the hosted showcase into dist/web/data.
 * Usage: npx tsx scripts/export-static.ts [outputDir]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportStaticSnapshot } from '../server/exportStatic.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(process.argv[2] || path.join(root, 'dist', 'web'));
const result = exportStaticSnapshot(outDir);
console.log(
  `Static snapshot written to ${result.outDir} (${result.jobs} jobs, ${result.applications} applications, ${result.runs} runs, ${result.screenshots} screenshots).`,
);
