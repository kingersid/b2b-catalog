import fs from "node:fs";
import { exec } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(exec);
const manifestPath = "c:/Users/ADMIN/b2b-catalog/.staging_mahavir/manifest.json";
const designs = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

const BUCKET = "chandni-catalog-assets";
const progressFile = "c:/Users/ADMIN/b2b-catalog/.staging_mahavir/uploaded_keys.json";

let uploadedKeys = new Set();
if (fs.existsSync(progressFile)) {
  try {
    uploadedKeys = new Set(JSON.parse(fs.readFileSync(progressFile, "utf8")));
  } catch (e) {}
}

const allTasks = [];
for (const d of designs) {
  allTasks.push(
    { key: `designs/original/${d.designId}.jpg`, file: d.destOriginal, type: "image/jpeg", name: d.name },
    { key: `designs/mid/${d.designId}.webp`, file: d.destMid, type: "image/webp", name: d.name },
    { key: `designs/webp/${d.designId}.webp`, file: d.destWebp, type: "image/webp", name: d.name }
  );
}

const pendingTasks = allTasks.filter(t => !uploadedKeys.has(t.key));
console.log(`Total tasks: ${allTasks.length}, already uploaded: ${uploadedKeys.size}, pending: ${pendingTasks.length}`);

// Concurrency pool
const CONCURRENCY = 6;
let completedCount = allTasks.length - pendingTasks.length;
let failedCount = 0;

async function worker(tasks) {
  while (tasks.length > 0) {
    const task = tasks.shift();
    if (!task) break;

    try {
      await execAsync(
        `npx wrangler r2 object put "${BUCKET}/${task.key}" --file="${task.file}" --content-type="${task.type}" --remote`,
        { timeout: 60000 }
      );
      uploadedKeys.add(task.key);
      fs.writeFileSync(progressFile, JSON.stringify([...uploadedKeys], null, 2), "utf8");
      completedCount++;
      console.log(`[${completedCount}/${allTasks.length}] ✓ ${task.name}: ${task.key}`);
    } catch (err) {
      failedCount++;
      console.error(`[FAIL] ${task.key}:`, err.message.slice(0, 120));
      tasks.push(task); // retry once
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

console.log(`Launching ${CONCURRENCY} parallel upload workers...`);
const workers = [];
for (let i = 0; i < CONCURRENCY; i++) {
  workers.push(worker(pendingTasks));
}

await Promise.all(workers);

console.log(`\nAll R2 uploads complete! (${uploadedKeys.size}/${allTasks.length} objects in R2)`);

// Now insert into remote D1
console.log("\n--- Executing D1 insert batch for 21 upcoming designs ---");
const sqlStatements = [];
for (const d of designs) {
  const designSql = `INSERT OR REPLACE INTO designs (design_id, name, sort_order, active, is_upcoming) VALUES ('${d.designId}', '${d.name}', ${d.sortOrder}, 1, 1);`;
  const metaSql = `INSERT OR REPLACE INTO design_metadata (design_id, title, availability) VALUES ('${d.designId}', '${d.name}', 'available');`;
  sqlStatements.push(designSql);
  sqlStatements.push(metaSql);
}

const sqlFile = "c:/Users/ADMIN/b2b-catalog/.staging_mahavir/insert_upcoming.sql";
fs.writeFileSync(sqlFile, sqlStatements.join("\n"), "utf8");
console.log(`Wrote SQL batch to ${sqlFile}`);

try {
  const { stdout } = await execAsync(`npx wrangler d1 execute chandni-catalog --remote --file="${sqlFile}"`);
  console.log("D1 execute success:\n", stdout);
  console.log("\n🎉 ALL 21 UPCOMING DESIGNS SUCCESSFULLY INGESTED!");
} catch (err) {
  console.error("D1 execute error:", err.message);
  process.exit(1);
}
