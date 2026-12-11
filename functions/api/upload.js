// Chandni Silk Mills catalog — upload endpoint (Pages Function).
//
//   POST /api/upload   multipart/form-data:
//     key         -> must equal the UPLOAD_KEY secret (only the owner can upload)
//     design      -> one image file (the optimized JPG produced client-side)
//     is_upcoming -> "1" or "true" for upcoming designs; defaults to 0 (ready designs)
//
// What it does:
//   1. Verifies the shared key.
//   2. Puts the original image to R2 as designs/original/{id}.jpg
//   3. Inserts a row into the `designs` table.
//   4. Returns the design record — live in the catalog in ~1 second.
//
// Required secrets (set once):
//   npx wrangler pages secret put UPLOAD_KEY

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS },
  });

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost({ request, env }) {
  const expectedKey = env.UPLOAD_KEY;
  if (!expectedKey) return json({ error: "UPLOAD_KEY not configured" }, 503);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Expected multipart/form-data" }, 400);
  }

  // Timing-safe-ish key comparison
  const key = String(form.get("key") || "");
  if (key !== expectedKey) return json({ error: "Wrong key" }, 401);

  const file = form.get("design");
  if (!(file instanceof File)) return json({ error: "Missing design file" }, 400);
  const preview = form.get("preview");
  const previewWidth = Number(form.get("preview_width"));
  const previewHeight = Number(form.get("preview_height"));
  if (!(preview instanceof File) || !/^image\/jpe?g$/i.test(preview.type)) {
    return json({ error: "Missing JPEG preview image" }, 400);
  }
  if (!Number.isInteger(previewWidth) || !Number.isInteger(previewHeight) || previewWidth < 300 || previewWidth / previewHeight > 4 || previewHeight < 1) {
    return json({ error: "Invalid preview dimensions" }, 400);
  }

  // Only accept JPEG/WEBP (the client produces these)
  if (!/\.(jpg|jpeg|webp)$/i.test(file.name)) {
    return json({ error: "Only JPG and WEBP accepted" }, 400);
  }

  // Unique ID from UUID; friendly name from the original filename stem
  const designId = crypto.randomUUID().toLowerCase();
  const ext = file.name.split(".").pop().toLowerCase() === "webp" ? "webp" : "jpg";
  const name = file.name.replace(/\.[^.]+$/, "").slice(0, 80); // filename stem for display

  // Upcoming / Gota Pati sub-catalog toggles: status quo is ready designs (both 0)
  const gotapatiVal = String(form.get("is_gotapati") || form.get("gotapati") || "").toLowerCase();
  const isGotapati = gotapatiVal === "1" || gotapatiVal === "true" || gotapatiVal === "on" ? 1 : 0;
  const upcomingVal = String(form.get("is_upcoming") || form.get("upcoming") || "").toLowerCase();
  const isUpcoming = !isGotapati && (upcomingVal === "1" || upcomingVal === "true" || upcomingVal === "on") ? 1 : 0;

  // Prevent duplicate uploads by normalized name or design_id reuse
  const normalized = name.toLowerCase();
  const exists = await env.CATALOG_DB.prepare(
    "SELECT 1 FROM designs WHERE LOWER(name) = ? OR design_id = ? LIMIT 1"
  ).bind(normalized, designId).first();
  if (exists) {
    return json({ error: "This design is already in the catalog" }, 409);
  }

  try {
    const bytes = await file.arrayBuffer();
    const previewBytes = await preview.arrayBuffer();
    if (previewBytes.byteLength > 600 * 1024) return json({ error: "Preview must be under 600 KB" }, 400);

    // 1. Put image to R2 (original + derived sizes remain a client concern;
    //    for now we store the original — catalog renders via this object).
    const r2Key = `designs/original/${designId}.${ext}`;
    await env.DESIGNS_BUCKET.put(r2Key, bytes, {
      httpMetadata: { contentType: ext === "webp" ? "image/webp" : "image/jpeg" },
    });

    // The browser sends a 600px-wide JPEG thumbnail sized for social crawlers.
    await env.DESIGNS_BUCKET.put(`designs/preview/${designId}.jpg`, previewBytes, {
      httpMetadata: { contentType: "image/jpeg" },
      customMetadata: { width: String(previewWidth), height: String(previewHeight) },
    });

    // 2. Assign the highest order so new uploads appear first in the catalog.
    await env.CATALOG_DB.prepare(
      "INSERT INTO designs (design_id, name, sort_order, is_upcoming, is_gotapati) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM designs), ?, ?)"
    ).bind(designId, name, isUpcoming, isGotapati).run();

    const created = await env.CATALOG_DB.prepare(
      "SELECT design_id, name, sort_order, created_at, active, is_upcoming, is_gotapati FROM designs WHERE design_id = ?"
    ).bind(designId).first();

    return json({ ok: true, design: created, url: `/designs/original/${designId}.${ext}`, previewUrl: `/designs/preview/${designId}.jpg` });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
