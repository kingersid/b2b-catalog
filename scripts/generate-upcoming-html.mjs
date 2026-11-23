import fs from "node:fs";

let html = fs.readFileSync("c:/Users/ADMIN/b2b-catalog/index.html", "utf8");

// Normalize line endings to LF for clean regex/replace, then we can write with CRLF or LF
const isCRLF = html.includes("\r\n");
if (isCRLF) {
  html = html.replace(/\r\n/g, "\n");
}

// 1. Title and description
html = html.replace("<title>Chandni Silk Mills — Catalog</title>", "<title>Chandni Silk Mills — Upcoming Designs</title>");
html = html.replace('content="Chandni Silk Mills — product catalog. Browse all designs in a grid, tap to view full-screen."',
                    'content="Chandni Silk Mills — upcoming product catalog. Browse exclusive upcoming fabric designs."');

// 2. Topbar in upcoming.html
const oldTopbar = `  <header class="topbar">\n    <div class="pill"><span class="dot"></span>Chandni Silk Mills</div>\n    <div class="pill muted" id="visits" title="People who viewed the catalog today">👁 <span id="visits-count">–</span></div>\n  </header>`;
const newTopbar = `  <header class="topbar">\n    <div style="display:flex; gap:8px; align-items:center;">\n      <div class="pill"><span class="dot" style="background:var(--accent-2)"></span>Upcoming Collection</div>\n      <a class="pill" href="/" style="text-decoration:none; color:var(--accent); font-weight:700;">Ready Designs →</a>\n    </div>\n    <div class="pill muted" id="visits" title="People who viewed the catalog today">👁 <span id="visits-count">–</span></div>\n  </header>`;
if (!html.includes(oldTopbar)) {
  console.error("Warning: oldTopbar not found!");
} else {
  html = html.replace(oldTopbar, newTopbar);
}

// 3. Subheading
html = html.replace('The full catalog at a glance — <b id="grid-count"></b> designs. <b>Tap any design</b> to view it full-screen.',
                    'The upcoming catalog preview — <b id="grid-count"></b> upcoming designs. <b>Tap any design</b> to view it full-screen.');

// 4. Morph CTA
html = html.replace('पूरा कैटलॉग देखने के लिए ऊपर स्वाइप करें<small>Swipe up to see all <b id="cta-count">52</b> designs</small>',
                    'पूरा अपकमिंग कैटलॉग देखने के लिए ऊपर स्वाइप करें<small>Swipe up to see all <b id="cta-count"></b> upcoming designs</small>');

// 5. loadDesigns API call with upcoming=1
html = html.replace('fetch(`${origin}/api/designs?format=pages&limit=500`)',
                    'fetch(`${origin}/api/designs?format=pages&limit=500&upcoming=1`)');

// 6. Support d.name or d.design_id mapping
html = html.replace('allFiles = designs.map((d) => d.name).filter(Boolean);',
                    'allFiles = designs.map((d) => d.name || d.design_id).filter(Boolean);');

html = html.replace('designs.forEach((d) => { if (d.name && d.design_id) idByStem[stem(d.name)] = d.design_id; });',
                    'designs.forEach((d) => { if (d.name) idByStem[stem(d.name)] = d.design_id; if (d.design_id) idByStem[d.design_id.toLowerCase()] = d.design_id; });');

// 7. WhatsApp enquiry text for upcoming designs
html = html.replaceAll('Hi Chandni Silk Mills! 👋 I saw design ', 'Hi Chandni Silk Mills! 👋 I saw upcoming design ');

if (isCRLF) {
  html = html.replace(/\n/g, "\r\n");
}

fs.writeFileSync("c:/Users/ADMIN/b2b-catalog/upcoming.html", html, "utf8");
console.log("Successfully regenerated upcoming.html from index.html!");
