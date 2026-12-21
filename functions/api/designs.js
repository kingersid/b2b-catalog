// Chandni Silk Mills catalog — designs API (Pages Function).
//
//   GET /api/designs
//     -> { designs: [{ design_id, name, sort_order, created_at, active }] }
//
//   GET /api/designs?format=files
//     -> { files: ["design_id.jpg", ...] }  (compat for old FILES array consumers)
//
//   GET /api/designs?img=designs/original/{id}.jpg
//     -> raw image bytes (R2 proxy with caching)
//
//   DELETE /api/designs?id={design_id}&key={UPLOAD_KEY}
//     -> soft delete: sets active = 0 (hidden from all catalogs; R2 images kept)

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type",
};

// Soft-delete a design: flip active to 0. The row and its R2 images are kept so
// the design can be restored later (UPDATE designs SET active = 1). Protected by
// the same UPLOAD_KEY secret used by /api/upload.
async function deleteDesign(env, designId) {
  const row = await env.CATALOG_DB
    .prepare("SELECT design_id FROM designs WHERE design_id = ? AND active = 1")
    .bind(designId)
    .first();
  if (!row) return { error: "Design not found (or already deleted)" };
  await env.CATALOG_DB
    .prepare("UPDATE designs SET active = 0 WHERE design_id = ?")
    .bind(designId)
    .run();
  return { ok: true, designId, deleted: "soft" };
}

// Look up an image in R2, falling back from missing derived sizes (preview/mid/webp)
// to the original upload so clients never hit unnecessary 404s.
async function resolveR2Image(bucket, imgKey) {
  const direct = await bucket.get(imgKey);
  if (direct) return { object: direct, key: imgKey };

  const previewMatch = imgKey.match(/^designs\/preview\/(.+)\.jpg$/i);
  const derivedMatch = imgKey.match(/^designs\/(?:mid|webp)\/(.+)\.webp$/i);
  if (previewMatch || derivedMatch) {
    const id = (previewMatch || derivedMatch)[1];
    for (const candidate of [`designs/original/${id}.jpg`, `designs/original/${id}.webp`]) {
      const fallback = await bucket.get(candidate);
      if (fallback) return { object: fallback, key: candidate };
    }
    return null;
  }

  const origJpgMatch = imgKey.match(/^designs\/original\/(.+)\.jpg$/i);
  if (origJpgMatch) {
    const candidate = `designs/original/${origJpgMatch[1]}.webp`;
    const fallback = await bucket.get(candidate);
    if (fallback) return { object: fallback, key: candidate };
  }

  return null;
}

const isLocalHost = (hostname) => hostname === "localhost" || hostname === "127.0.0.1";

const json = (data, status = 200, cacheControl = "no-store") =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": cacheControl, ...CORS },
  });

// Catalogue list JSON: brief edge cache so repeat visitors skip D1 entirely.
// Trade-off: a newly uploaded/hidden design or price change can take up to
// ~60s to appear in list responses (admin/manage endpoints are not cached).
const LIST_CACHE_CONTROL = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequest({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const format = url.searchParams.get("format") || "default";
  const imgKey = url.searchParams.get("img");
  const origin = url.origin;

  // Delete mode (soft): DELETE /api/designs?id={id}&key={UPLOAD_KEY}
  if (request.method === "DELETE") {
    const expectedKey = env.UPLOAD_KEY;
    if (!expectedKey) return json({ error: "UPLOAD_KEY not configured" }, 503);
    const givenKey = url.searchParams.get("key") || request.headers.get("x-upload-key") || "";
    if (givenKey !== expectedKey) return json({ error: "Wrong key" }, 401);
    const designId = (url.searchParams.get("id") || "").trim().slice(0, 255);
    if (!designId) return json({ error: "id required" }, 400);
    try {
      const result = await deleteDesign(env, designId);
      return result.ok ? json(result) : json(result, 404);
    } catch (e) {
      return json({ error: e.message }, 500);
    }
  }

  try {
    // Image proxy mode: serve raw bytes from R2 (with derived -> original fallback)
    if (imgKey) {
      // Edge-cache image responses so repeat views skip the R2 fetch.
      // Cache key is the full request URL.
      const cache = typeof caches !== "undefined" ? caches.default : null;
      if (cache) {
        const hit = await cache.match(request);
        if (hit) return hit;
      }
      const validPrefix = "designs/";
      if (!imgKey.startsWith(validPrefix) || imgKey.includes("..")) {
        return new Response("Invalid key", { status: 400 });
      }
      const resolved = await resolveR2Image(env.DESIGNS_BUCKET, imgKey);
      // Fallback: proxy from production ONLY when running on localhost and local R2 is empty
      if (!resolved) {
        if (isLocalHost(url.hostname) && request.headers.get("x-local-proxy") !== "1") {
          try {
            const remote = await fetch(
              "https://chandni-catalog.pages.dev/api/designs?img=" + encodeURIComponent(imgKey),
              { headers: { "x-local-proxy": "1" } }
            );
            if (remote.ok) return remote;
          } catch (_) { /* fall through to 404 */ }
        }
        return new Response("Not found", { status: 404 });
      }

      const headers = new Headers();
      if (typeof resolved.object.writeHttpMetadata === "function") {
        resolved.object.writeHttpMetadata(headers);
      }
      if (!headers.has("content-type")) {
        headers.set("content-type", resolved.key.toLowerCase().endsWith(".webp") ? "image/webp" : "image/jpeg");
      }
      headers.set("cache-control", "public, max-age=31536000, immutable");
      headers.set("access-control-allow-origin", "*");
      const imageResponse = new Response(resolved.object.body, { headers });
      if (cache && typeof waitUntil === "function") {
        waitUntil(cache.put(request, imageResponse.clone()));
      }
      return imageResponse;
    }

    // Highest order first; uploads receive a new maximum to stay at the top.
    // Edge-cache list JSON (see LIST_CACHE_CONTROL) so repeat views skip D1.
    const listCache = typeof caches !== "undefined" ? caches.default : null;
    if (listCache && request.method === "GET") {
      const hit = await listCache.match(request);
      if (hit) return hit;
    }
    const respondList = (data) => {
      const res = json(data, 200, LIST_CACHE_CONTROL);
      if (listCache && typeof waitUntil === "function") {
        waitUntil(listCache.put(request, res.clone()));
      }
      return res;
    };

    const fabricParam = (url.searchParams.get("fabric") || "").trim().toLowerCase();
    const upcomingParam = (url.searchParams.get("upcoming") || "").trim().toLowerCase();
    const gotapatiParam = (url.searchParams.get("gotapati") || "").trim().toLowerCase();

    let where = "d.active = 1";
    const params = [];

    if (gotapatiParam === "1" || gotapatiParam === "true") {
      where += " AND COALESCE(d.is_gotapati, 0) = 1";
    } else if (upcomingParam === "1" || upcomingParam === "true") {
      where += " AND COALESCE(d.is_upcoming, 0) = 1 AND COALESCE(d.is_gotapati, 0) = 0";
    } else {
      if (upcomingParam !== "all") {
        where += " AND COALESCE(d.is_upcoming, 0) = 0";
      }
      if (gotapatiParam !== "all") {
        where += " AND COALESCE(d.is_gotapati, 0) = 0";
      }
    }
    if (fabricParam) {
      // Filter in SQL instead of loading every row and filtering in JS.
      where += " AND instr(lower(COALESCE(m.fabric_type, '')), ?) > 0";
      params.push(fabricParam);
    }

    const baseQuery =
      "SELECT d.design_id, d.name, d.sort_order, d.created_at, d.active, COALESCE(d.is_upcoming, 0) AS is_upcoming, COALESCE(d.is_gotapati, 0) AS is_gotapati, COALESCE(m.fabric_type, '') AS fabric_type FROM designs d LEFT JOIN design_metadata m ON m.design_id = d.design_id WHERE " +
      where +
      " ORDER BY d.sort_order DESC, d.created_at DESC";

    const runQuery = async (sql, bindParams) => {
      const stmt = env.CATALOG_DB.prepare(sql);
      const bound = bindParams.length && typeof stmt.bind === "function" ? stmt.bind(...bindParams) : stmt;
      return (await bound.all()).results;
    };

    // Prices only for the designs being returned (rate lookup keys mirror
    // price-catalog.html: id, name, stem, lowercase variants), instead of
    // loading the whole prices table on every request.
    const priceKeysFor = (r) => {
      const name = String(r.name || "");
      const stem = name.replace(/\.[^.]+$/, "");
      const id = String(r.design_id || "");
      return [id, name, stem, id.toLowerCase(), name.toLowerCase(), stem.toLowerCase()].filter(Boolean);
    };
    const MAX_SQL_VARS = 90; // D1 enforces a max of 100 bound parameters per query.
    const loadRates = async (rows) => {
      const keys = [...new Set(rows.flatMap(priceKeysFor))];
      if (!keys.length) return () => null;
      const priceMap = {};
      for (let i = 0; i < keys.length; i += MAX_SQL_VARS) {
        const batch = keys.slice(i, i + MAX_SQL_VARS);
        const placeholders = batch.map(() => "?").join(",");
        const priceRows = await runQuery(
          `SELECT item_id, price FROM prices WHERE item_id IN (${placeholders})`,
          batch
        );
        for (const r of priceRows) priceMap[r.item_id] = r.price;
      }
      return (r) => {
        for (const key of priceKeysFor(r)) {
          if (Object.prototype.hasOwnProperty.call(priceMap, key)) return priceMap[key];
        }
        return null;
      };
    };

    if (format === "full" || format === "pages") {
      // Paginate in SQL (LIMIT/OFFSET + window COUNT) so each page request
      // only reads that page's rows, however often the client loops pages.
      const page = Math.max(1, Number(url.searchParams.get("page") || 1));
      const defaultLimit = format === "pages" ? 36 : 100;
      const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") || defaultLimit), 100));
      const offset = (page - 1) * limit;
      const pageQuery = baseQuery.replace(
        "SELECT d.design_id,",
        "SELECT COUNT(*) OVER () AS __total, d.design_id,"
      ) + " LIMIT ? OFFSET ?";
      const pageRows = await runQuery(pageQuery, [...params, limit, offset]);
      let total = pageRows.length ? Number(pageRows[0].__total) : 0;
      if (!pageRows.length && page > 1) {
        // Window count is absent on an empty page; count explicitly (rare).
        const countRows = await runQuery(
          "SELECT COUNT(*) AS total FROM designs d LEFT JOIN design_metadata m ON m.design_id = d.design_id WHERE " + where,
          params
        );
        total = Number(countRows[0]?.total || 0);
      }
      const rateFor = await loadRates(pageRows);
      const designs = pageRows.map((r) => {
        const { __total, ...row } = r;
        const urls = {
          url: `${origin}/api/designs?img=designs/original/${r.design_id}.jpg`,
          midUrl: `${origin}/api/designs?img=designs/mid/${r.design_id}.webp`,
          webpUrl: `${origin}/api/designs?img=designs/webp/${r.design_id}.webp`,
          previewUrl: `${origin}/api/designs?img=designs/preview/${r.design_id}.jpg`,
        };
        return format === "full"
          ? { ...row, rate: rateFor(r), ...urls }
          : {
              design_id: r.design_id,
              name: r.name,
              sort_order: r.sort_order,
              is_upcoming: r.is_upcoming || 0,
              is_gotapati: r.is_gotapati || 0,
              fabric_type: r.fabric_type || "",
              rate: rateFor(r),
              ...urls,
            };
      });
      return respondList({ designs, page, limit, total, totalPages: Math.ceil(total / limit) });
    }

    const results = await runQuery(baseQuery, params);

    if (format === "files") {
      // Compat: old FILES array was filenames; return design_id + ".jpg" for each
      return respondList({ files: results.map((r) => r.design_id + ".jpg") });
    }

    return respondList({ designs: results });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}
