#!/usr/bin/env node
/**
 * One-time seed helper for pre-loading existing Apple Notes into Cloudflare D1 + R2.
 *
 * Usage:
 *   node scripts/seed-notes.mjs --input notes-import/notes.txt --photos notes-import/photos --target local
 *   node scripts/seed-notes.mjs --input notes-import/notes.json --photos notes-import/photos --target remote
 *
 * Without --apply, prints a dry-run summary and writes SQL to notes-import/seed.sql.
 * With --apply, executes D1 SQL and uploads matched photos to R2 via wrangler.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const out = { input: '', photos: '', target: 'local', apply: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) out.input = argv[++i];
    else if (arg === '--photos' && argv[i + 1]) out.photos = argv[++i];
    else if (arg === '--target' && argv[i + 1]) out.target = argv[++i];
    else if (arg === '--apply') out.apply = true;
  }
  return out;
}

function sqlString(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function normalizeName(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function mimeForExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return { mime: 'image/png', ext: 'png' };
  if (ext === '.webp') return { mime: 'image/webp', ext: 'webp' };
  return { mime: 'image/jpeg', ext: 'jpg' };
}

function parsePlainNotes(text) {
  const lines = text.split(/\r?\n/);
  const restaurants = [];
  let currentArea = 'Other';
  let current = null;
  const photoRe = /\[photo:\s*([^\]]+)\]/i;
  const patterns = [
    /^(.+?)\s*[-:|]\s*([1-5])(?:\/5)?(?:\s*[-:|]\s*(.+))?$/,
    /^(.+?)\s*\(([1-5])(?:\/5)?\)(?:\s*[-:]?\s*(.+))?$/,
    /^(.+?)\s+([1-5])(?:\/5)?$/,
  ];

  const ensure = (name, area) => {
    const cleanName = name.trim();
    const cleanArea = area.trim() || currentArea || 'Other';
    const hit = restaurants.find(
      (r) => r.name.toLowerCase() === cleanName.toLowerCase() && r.area.toLowerCase() === cleanArea.toLowerCase(),
    );
    if (hit) {
      current = hit;
      return;
    }
    const next = { name: cleanName, area: cleanArea, dishes: [] };
    restaurants.push(next);
    current = next;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#\s+/.test(line) && !/^##/.test(line)) {
      currentArea = line.replace(/^#\s+/, '').trim() || 'Other';
      continue;
    }
    if (/^##+\s+/.test(line)) {
      const h = line.replace(/^##+\s+/, '').trim();
      const m = h.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      if (m) ensure(m[1], m[2]);
      else ensure(h, currentArea);
      continue;
    }

    if (/^[-*•]\s+/.test(line) || current) {
      let working = line.replace(/^[-*•]\s*/, '').trim();
      let photoFile = null;
      const pm = working.match(photoRe);
      if (pm?.[1]) {
        photoFile = pm[1].trim();
        working = working.replace(photoRe, '').trim();
      }
      let matched = false;
      for (const pat of patterns) {
        const m = working.match(pat);
        if (m && current) {
          current.dishes.push({
            name: m[1].trim(),
            rating: Number(m[2]),
            notes: m[3]?.trim() || null,
            photoFile,
          });
          matched = true;
          break;
        }
      }
      if (matched) continue;
    }

    const m = line.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (m) ensure(m[1], m[2]);
    else ensure(line, currentArea);
  }
  return restaurants;
}

const args = parseArgs(process.argv.slice(2));
if (!args.input) {
  console.error('Usage: node scripts/seed-notes.mjs --input <notes.txt|notes.json> [--photos <dir>] [--target local|remote] [--apply]');
  process.exit(1);
}

const raw = fs.readFileSync(args.input, 'utf8');
const restaurants = args.input.endsWith('.json') ? JSON.parse(raw) : parsePlainNotes(raw);
const now = Date.now();
const statements = [];
const uploads = [];

let dishTotal = 0;
for (const place of restaurants) {
  const restId = crypto.randomUUID();
  statements.push(
    `INSERT INTO restaurants (id, name, normalized_name, area, address, lat, lng, external_place_id, created_at, updated_at) VALUES (${sqlString(restId)}, ${sqlString(place.name)}, ${sqlString(normalizeName(place.name))}, ${sqlString(place.area || 'Other')}, ${sqlString(place.address ?? null)}, ${place.lat ?? 'NULL'}, ${place.lng ?? 'NULL'}, NULL, ${now}, ${now});`,
  );

  for (const dish of place.dishes ?? []) {
    const dishId = crypto.randomUUID();
    let photoKey = null;
    let photoMime = null;
    if (dish.photoFile && args.photos) {
      const localPath = path.resolve(args.photos, dish.photoFile);
      if (fs.existsSync(localPath)) {
        const info = mimeForExt(localPath);
        photoKey = `dishes/${dishId}.${info.ext}`;
        photoMime = info.mime;
        uploads.push({ key: photoKey, localPath, contentType: info.mime });
      }
    }
    statements.push(
      `INSERT INTO dishes (id, restaurant_id, name, rating, notes, photo_key, photo_mime, logged_by, eaten_at, created_at, updated_at) VALUES (${sqlString(dishId)}, ${sqlString(restId)}, ${sqlString(dish.name ?? '')}, ${Number(dish.rating)}, ${sqlString(dish.notes ?? null)}, ${sqlString(photoKey)}, ${sqlString(photoMime)}, NULL, ${now}, ${now}, ${now});`,
    );
    dishTotal += 1;
  }
}

fs.mkdirSync(path.resolve('notes-import'), { recursive: true });
const sqlPath = path.resolve('notes-import', 'seed.sql');
fs.writeFileSync(sqlPath, `${statements.join('\n')}\n`, 'utf8');

console.log(`Parsed ${restaurants.length} restaurant(s), ${dishTotal} dish(es), ${uploads.length} photo(s).`);
console.log(`Wrote SQL to ${sqlPath}`);

if (args.apply) {
  const flag = args.target === 'remote' ? '--remote' : '--local';
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'dishbook-db', flag, '--file', sqlPath], { stdio: 'inherit' });
  for (const u of uploads) {
    execFileSync(
      'npx',
      ['wrangler', 'r2', 'object', 'put', `dishbook-photos/${u.key}`, '--file', u.localPath, '--content-type', u.contentType, flag],
      { stdio: 'inherit' },
    );
  }
  console.log(`Seed applied to ${args.target} D1 and R2.`);
}
