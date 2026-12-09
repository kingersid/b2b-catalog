const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-upload-key",
};

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS },
});

const encoder = new TextEncoder();
function keysMatch(given, expected) {
  const a = encoder.encode(String(given || ""));
  const b = encoder.encode(String(expected || ""));
  if (a.byteLength !== b.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < a.byteLength; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function authorized(request, env, bodyKey = "") {
  if (!env.UPLOAD_KEY) return false;
  const headerKey = request.headers.get("x-upload-key") || "";
  return keysMatch(headerKey || bodyKey, env.UPLOAD_KEY);
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet({ request, env }) {
  if (!(await authorized(request, env))) return json({ error: "Unauthorized" }, 401);
  const { results } = await env.CATALOG_DB.prepare(
    `SELECT d.design_id, d.name, d.sort_order, d.created_at, d.active,
            COALESCE(d.is_upcoming, 0) AS is_upcoming,
            COALESCE(d.is_gotapati, 0) AS is_gotapati,
            COALESCE(p_name.price, p_id.price) AS price,
            m.title, m.fabric_type, m.pattern, m.colors, m.use_cases,
            m.composition, m.width_cm, m.moq_meters, m.availability,
            m.keywords, m.updated_at AS metadata_updated_at
       FROM designs d
       LEFT JOIN prices p_name ON p_name.item_id = d.name
       LEFT JOIN prices p_id ON p_id.item_id = d.design_id
       LEFT JOIN design_metadata m ON m.design_id = d.design_id
      ORDER BY d.active DESC, d.sort_order DESC, d.created_at DESC`
  ).all();
  return json({ designs: results });
}

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => ({}));
  if (!(await authorized(request, env, body?.key))) return json({ error: "Unauthorized" }, 401);

  const designId = String(body?.designId || "").trim();
  if (!designId) return json({ error: "designId is required" }, 400);

  const updates = [];
  const bindings = [];

  if (body?.active !== undefined) {
    const active = body.active === true || body.active === 1 ? 1 : body.active === false || body.active === 0 ? 0 : null;
    if (active != null) {
      updates.push("active = ?");
      bindings.push(active);
    }
  }

  if (body?.is_upcoming !== undefined) {
    const isUpcoming = body.is_upcoming === true || body.is_upcoming === 1 || body.is_upcoming === "1" ? 1 : 0;
    updates.push("is_upcoming = ?");
    bindings.push(isUpcoming);
  }

  if (body?.is_gotapati !== undefined) {
    const isGotapati = body.is_gotapati === true || body.is_gotapati === 1 || body.is_gotapati === "1" ? 1 : 0;
    updates.push("is_gotapati = ?");
    bindings.push(isGotapati);
  }

  if (updates.length === 0) {
    return json({ error: "No fields to update (active, is_upcoming, or is_gotapati required)" }, 400);
  }

  bindings.push(designId);
  const sql = `UPDATE designs SET ${updates.join(", ")} WHERE design_id = ?`;
  const result = await env.CATALOG_DB.prepare(sql).bind(...bindings).run();

  if (!result.meta?.changes) return json({ error: "Design not found" }, 404);

  return json({ ok: true, designId, ...body });
}
