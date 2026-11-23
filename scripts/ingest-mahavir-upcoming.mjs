import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import sharp from "sharp";

const db = new DatabaseSync("C:/Users/ADMIN/projects/oss-perisclaw/data/oss.db", { readOnly: true });

const jid = "919427560385@s.whatsapp.net";
const lid = "223188025917634@lid";

// 1. Fetch the 21 incoming image messages from Sandeep Bhai Mahavir Art
const msgs = db.prepare(`
  SELECT id, media_path, ts
  FROM messages 
  WHERE (chat_id = ? OR chat_id = ?) AND from_me = 0 AND type = 'imageMessage' AND ts >= ?
  ORDER BY ts ASC, id ASC
`).all(jid, lid, Math.floor(Date.parse("2026-11-23T14:50:00+05:30")/1000));

console.log(`Found ${msgs.length} designs received from Sandeep Bhai Mahavir Art.`);
if (msgs.length === 0) {
  console.error("No images found!");
  process.exit(1);
}

const stagingDir = "c:/Users/ADMIN/b2b-catalog/.staging_mahavir";
fs.mkdirSync(`${stagingDir}/original`, { recursive: true });
fs.mkdirSync(`${stagingDir}/mid`, { recursive: true });
fs.mkdirSync(`${stagingDir}/webp`, { recursive: true });

const preparedDesigns = [];

console.log("\n--- Processing image variants with sharp ---");
for (let i = 0; i < msgs.length; i++) {
  const m = msgs[i];
  const designId = crypto.randomUUID().toLowerCase();
  const numStr = String(i + 1).padStart(2, "0");
  const name = `Mahavir Art ${numStr}`;
  const origPath = m.media_path;

  if (!fs.existsSync(origPath)) {
    console.error(`Media missing on disk: ${origPath}`);
    continue;
  }

  const destOriginal = `${stagingDir}/original/${designId}.jpg`;
  const destMid = `${stagingDir}/mid/${designId}.webp`;
  const destWebp = `${stagingDir}/webp/${designId}.webp`;

  // Original: auto-orient, clean JPEG
  await sharp(origPath)
    .rotate()
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(destOriginal);

  // Mid: 1000px max, q72
  await sharp(origPath)
    .rotate()
    .resize(1000, 1000, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 72 })
    .toFile(destMid);

  // Webp: 1600px max, q75
  await sharp(origPath)
    .rotate()
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toFile(destWebp);

  const origSize = fs.statSync(destOriginal).size;
  const midSize = fs.statSync(destMid).size;
  const webpSize = fs.statSync(destWebp).size;

  console.log(`[${i+1}/${msgs.length}] ${name} (id=${designId}): orig=${origSize}B, mid=${midSize}B, webp=${webpSize}B`);

  preparedDesigns.push({
    designId,
    name,
    destOriginal,
    destMid,
    destWebp,
    sortOrder: 109 + i,
  });
}

console.log(`\nProcessed ${preparedDesigns.length} designs.`);

// Save manifest
fs.writeFileSync(`${stagingDir}/manifest.json`, JSON.stringify(preparedDesigns, null, 2), "utf8");
console.log(`Manifest saved to ${stagingDir}/manifest.json`);
