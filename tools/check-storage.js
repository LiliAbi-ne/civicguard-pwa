/**
 * check-storage.js — Verifica que el proyecto no use localStorage/sessionStorage
 * ni documentos síncronos bloqueantes. Se ejecuta en CI o manualmente: npm run lint:storage
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const IGNORE_DIRS = new Set(['node_modules', '.git', '.commandcode', 'dist', 'build', 'data']);
const CHECK_EXTENSIONS = new Set(['.js', '.html', '.css', '.json', '.webmanifest']);

const FORBIDDEN = [
  { pattern: /\blocalStorage\b/, label: 'localStorage' },
  { pattern: /\bsessionStorage\b/, label: 'sessionStorage' },
  { pattern: /\bdocument\.cookie\b/, label: 'document.cookie' },
];

const offenders = [];
let scanned = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name));
      continue;
    }

    const ext = path.extname(entry.name);
    if (!CHECK_EXTENSIONS.has(ext)) continue;
    // El propio verificador contiene los patrones: se excluye.
    if (entry.name === 'check-storage.js') continue;

    const filePath = path.join(dir, entry.name);
    const content = fs.readFileSync(filePath, 'utf8');
    scanned += 1;

    const lines = content.split(/\r?\n/);
    lines.forEach((line, index) => {
      // Ignora comentarios que documentan la prohibición.
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const rule of FORBIDDEN) {
        if (rule.pattern.test(line)) {
          offenders.push({
            file: path.relative(ROOT, filePath),
            line: index + 1,
            rule: rule.label,
            snippet: line.trim().slice(0, 100),
          });
        }
      }
    });
  }
}

walk(ROOT);

if (offenders.length) {
  console.error(`\n✗ Se detectaron ${offenders.length} uso(s) de almacenamiento síncrono prohibido:\n`);
  for (const item of offenders) {
    console.error(`  ${item.file}:${item.line}  [${item.rule}]  ${item.snippet}`);
  }
  console.error('\nUsa IndexedDB (js/db.js) o Cache API en su lugar.\n');
  process.exit(1);
}

console.log(`✓ ${scanned} archivos verificados. Sin localStorage, sessionStorage ni cookies síncronas.`);
