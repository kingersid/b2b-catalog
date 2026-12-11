#!/usr/bin/env node
// Generate 600x900 JPEG preview variants for originals in R2.
// Dry-run is the default: previews are written locally for review. Pass --upload
// to upload them to R2 with the locally authenticated Wrangler CLI.
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

const ACCOUNT_ID = 'e80e472d0cd0037855bc396a3b7f7d97';
const BUCKET = 'chandni-catalog-assets';
const SITE = 'https://chandni-catalog.pages.dev';
const MAX_BYTES = 600 * 1024;
const args = process.argv.slice(2);
const upload = args.includes('--upload');
const ids = args.filter((arg) => !arg.startsWith('--'));
const outputDir = path.resolve('downloads/whatsapp-previews');

function wrangler(args, options = {}) {
  return execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', ...options });
}

async function main() {
  await fs.mkdir(outputDir, { recursive: true });
  let designIds = ids;
  if (!designIds.length) {
    designIds = [];
    for (let page = 1; ; page++) {
      const response = await fetch(`${SITE}/api/designs?format=full&limit=100&page=${page}&upcoming=all&gotapati=all`);
      if (!response.ok) throw new Error(`Could not list designs: HTTP ${response.status}`);
      const data = await response.json();
      designIds.push(...data.designs.map((design) => design.design_id));
      if (page >= data.totalPages) break;
    }
  }

  for (const id of designIds) {
    const response = await fetch(`${SITE}/api/designs?img=${encodeURIComponent(`designs/original/${id}.jpg`)}`);
    if (!response.ok) throw new Error(`Could not fetch original for ${id}: HTTP ${response.status}`);
    const source = Buffer.from(await response.arrayBuffer());
    let quality = 82;
    let preview;
    let metadata;
    do {
      preview = await sharp(source).rotate().resize({ width: 600, height: 900, fit: 'inside', withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer();
      metadata = await sharp(preview).metadata();
      quality -= 7;
    } while (preview.length > MAX_BYTES && quality >= 40);
    if (preview.length > MAX_BYTES) throw new Error(`${id} cannot be reduced below ${MAX_BYTES} bytes`);

    await fs.writeFile(path.join(outputDir, `${id}.jpg`), preview);
    if (upload) wrangler(['r2', 'object', 'put', `${BUCKET}/designs/preview/${id}.jpg`, '--remote', '--file', path.join(outputDir, `${id}.jpg`), '--content-type', 'image/jpeg']);
    console.log(`${id}: ${source.length} -> ${preview.length} bytes, ${metadata.width}x${metadata.height}${upload ? ' (uploaded)' : ' (dry-run)'}`);
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
