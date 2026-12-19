// Cloudflare Pages Function: /share?id=... or /share?index=N
// Renders the share page with OG meta tags set in the HTML (not via JS),
// so WhatsApp/social crawlers can read them for preview cards.

function jpegDimensions(bytes) {
  const view = new DataView(bytes);
  let offset = 2;
  while (offset + 4 <= bytes.byteLength) {
    if (view.getUint8(offset) !== 0xff) { offset++; continue; }
    const marker = view.getUint8(offset + 1);
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    const length = view.getUint16(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.byteLength) break;
    if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const origin = url.origin;
  const params = url.searchParams;
  const id = params.get("id") || params.get("item");
  const idx = params.get("index");

  try {
    // Fetch only the requested design (with its position + total via window
    // functions) instead of loading the whole designs table per share hit.
    const ranked =
      "SELECT design_id, name, sort_order, ROW_NUMBER() OVER (ORDER BY sort_order DESC, created_at DESC) AS rn, COUNT(*) OVER () AS total FROM designs WHERE active = 1";
    let row = null;
    let total = 0;
    if (id) {
      const stmt = env.CATALOG_DB.prepare(
        `SELECT * FROM (${ranked}) WHERE lower(design_id) = lower(?) LIMIT 1`
      );
      const bound = typeof stmt.bind === "function" ? stmt.bind(id) : stmt;
      row = (await bound.all()).results[0] || null;
    } else if (idx !== null) {
      const i = parseInt(idx, 10);
      if (i >= 0) {
        const stmt = env.CATALOG_DB.prepare(
          `SELECT * FROM (${ranked}) ORDER BY rn LIMIT 1 OFFSET ?`
        );
        const bound = typeof stmt.bind === "function" ? stmt.bind(i) : stmt;
        row = (await bound.all()).results[0] || null;
      }
    }
    if (!row) {
      const countStmt = env.CATALOG_DB.prepare(
        "SELECT COUNT(*) AS total FROM designs WHERE active = 1"
      );
      total = Number((await countStmt.all()).results[0]?.total || 0);
    } else {
      total = Number(row.total || 0);
    }

    let file = null;
    let designNum = 0;
    if (row) { file = row.design_id + ".jpg"; designNum = Number(row.rn || 0); }

    const stem = (f) => f.replace(/\.[^.]+$/, "");
    // Preview images are generated at 600x900; mirror those dimensions in OG tags.
    const imgUrl = (f) => origin + "/api/designs?img=" + encodeURIComponent("designs/preview/" + stem(f) + ".jpg");

    const imageUrl = file ? imgUrl(file) : origin + "/landing.webp";
    let imageWidth = 600;
    let imageHeight = 900;
    if (file && env.DESIGNS_BUCKET) {
      // Prefer dimensions from R2 custom metadata (set at upload) via head();
      // only download the preview bytes as a fallback for older objects.
      const previewKey = `designs/preview/${stem(file)}.jpg`;
      let dimensions = null;
      if (typeof env.DESIGNS_BUCKET.head === "function") {
        const head = await env.DESIGNS_BUCKET.head(previewKey);
        const w = Number(head?.customMetadata?.width);
        const h = Number(head?.customMetadata?.height);
        if (w > 0 && h > 0) dimensions = { width: w, height: h };
      }
      if (!dimensions && typeof env.DESIGNS_BUCKET.get === "function") {
        const preview = await env.DESIGNS_BUCKET.get(previewKey);
        if (preview) dimensions = jpegDimensions(await preview.arrayBuffer());
      }
      if (dimensions) ({ width: imageWidth, height: imageHeight } = dimensions);
    }
    const title = file ? `Design #${designNum} — Chandni Silk Mills` : "Chandni Silk Mills";
    const description = file
      ? `Design #${designNum} of ${total} from Chandni Silk Mills catalog. Book a video call to discuss.`
      : "Chandni Silk Mills — product catalog. Browse all designs.";
    const ctaHtml = file
      ? `<a class="cta" href="https://wa.me/919537097267?text=${encodeURIComponent("Hi Chandni Silk Mills! 👋 I saw design " + file + " (#" + designNum + ") in your catalog and I'd like to book a video call to discuss it.")}" target="_blank" rel="noopener">💬 Book a video call</a>`
      : `<a class="cta" href="https://chandni-catalog.pages.dev" target="_blank" rel="noopener">Browse catalog</a>`;
    const errorHtml = !file ? `<p class="error">Design not found.</p>` : "";

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title}</title>
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Chandni Silk Mills" />
<meta property="og:title" content="${title}" />
<meta property="og:description" content="${description}" />
<meta property="og:image" content="${imageUrl}" />
<meta property="og:image:width" content="${imageWidth}" />
<meta property="og:image:height" content="${imageHeight}" />
<meta property="og:url" content="${origin}/share${file ? '?id=' + encodeURIComponent(stem(file)) : ''}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${title}" />
<meta name="twitter:description" content="${description}" />
<meta name="twitter:image" content="${imageUrl}" />
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><rect width='100' height='100' rx='22' fill='%230d1117'/><text x='50' y='68' font-size='46' text-anchor='middle' fill='%2334d399' font-family='Arial' font-weight='bold'>CS</text></svg>" />
<style>
  :root { --bg: #0b0b0e; --accent: #34d399; --accent-2: #f5c451; --text: #eef2f7; --muted: #9aa7b8; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: grid; place-items: center; min-height: 100dvh; padding: 20px; }
  .card { max-width: 400px; width: 100%; text-align: center; }
  .card img { width: 100%; border-radius: 16px; margin-bottom: 16px; box-shadow: 0 12px 40px rgba(0,0,0,0.5); }
  .card h1 { font-size: 18px; margin-bottom: 6px; }
  .card p { font-size: 13px; color: var(--muted); margin-bottom: 16px; }
  .cta { display: inline-flex; align-items: center; gap: 8px; background: linear-gradient(135deg, #25D366, #128C7E); color: #fff; font-weight: 700; font-size: 15px; padding: 14px 24px; border-radius: 999px; text-decoration: none; box-shadow: 0 8px 28px rgba(37, 211, 102, 0.45); }
  .cta:hover { filter: brightness(1.08); }
  .error { color: var(--muted); font-size: 14px; }
</style>
</head>
<body>
<div class="card">
  ${errorHtml}
  ${file ? `<img src="${imageUrl}" alt="Design #${designNum}">` : ""}
  <h1>Chandni Silk Mills</h1>
  ${file ? `<p>Design #${designNum} of ${total}</p>` : ""}
  ${ctaHtml}
</div>
</body>
</html>`;

    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=300",
      },
    });
  } catch (e) {
    return new Response("Error: " + e.message, { status: 500 });
  }
}
