#!/usr/bin/env node
// Adds a "Diamonds: <count>" line to the spec list of every product that has none, from
// data/diamond-counts.json (counts read off the CAD spec sheets, keyed by design code).
//
// The line goes into the list every variant shares (the one under an "Every shape" heading on
// a merged shape product, otherwise the last list), after Clarity, or before Metal, or at the
// end. The product details drawer (blocks/product-about-drawer.liquid) turns it into the
// "No. of Diamonds" rows; the Style Details table shows it as it is.
//
//   node scripts/shopify/set-diamond-counts.mjs                  preview
//   node scripts/shopify/set-diamond-counts.mjs --apply          write (backup first)
//   node scripts/shopify/set-diamond-counts.mjs --force --apply  also replace an existing Diamonds line

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, paginate, gql, writeBackup } from './lib.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const force = args.includes('--force');
const cfg = config();

const here = dirname(fileURLToPath(import.meta.url));
const counts = JSON.parse(readFileSync(join(here, 'data', 'diamond-counts.json'), 'utf8'));
delete counts._comment;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const codeOf = (sku) => (String(sku || '').match(/^AJ[A-Z]{2}\d+/i) || [''])[0].toUpperCase();

// [start, end) of the shared list's inner HTML.
function sharedList(html) {
  const every = html.search(/<strong>\s*(every|both|all)\b[^<]*<\/strong>/i);
  const from = every === -1 ? html.lastIndexOf('<ul') : html.indexOf('<ul', every);
  if (from === -1) return null;
  const open = html.indexOf('>', from) + 1;
  const close = html.indexOf('</ul>', open);
  return close === -1 ? null : [open, close];
}

function withCount(html, value) {
  const span = sharedList(html);
  if (!span) return null;
  const [start, end] = span;
  let list = html.slice(start, end);
  const line = `<li>Diamonds: ${esc(value)}</li>`;
  const existing = list.match(/<li[^>]*>\s*Diamonds:[^<]*<\/li>\n?/i);
  if (existing) {
    if (!force) return html;
    list = list.replace(existing[0], line + (existing[0].endsWith('\n') ? '\n' : ''));
  } else {
    const nl = list.includes('</li>\n') ? '\n' : '';
    const clarity = list.match(/<li[^>]*>\s*Clarity:[\s\S]*?<\/li>\n?/i);
    const metal = list.match(/<li[^>]*>\s*Metal:/i);
    if (clarity) {
      const at = list.indexOf(clarity[0]) + clarity[0].length;
      list = list.slice(0, at) + line + nl + list.slice(at);
    } else if (metal) {
      list = list.slice(0, metal.index) + line + nl + list.slice(metal.index);
    } else {
      const trimmed = list.replace(/\s+$/, '');
      list = trimmed + nl + line + list.slice(trimmed.length);
    }
  }
  return html.slice(0, start) + list + html.slice(end);
}

const products = await paginate(
  cfg,
  `query($after: String) { products(first: 100, after: $after) {
     pageInfo { hasNextPage endCursor }
     nodes { id handle status descriptionHtml variants(first: 1) { nodes { sku } } }
  } }`,
  'products'
);

const changes = [];
const noList = [];
const seen = new Set();
for (const p of products) {
  const code = codeOf(p.variants.nodes[0]?.sku);
  if (!(code in counts)) continue;
  seen.add(code);
  const next = withCount(p.descriptionHtml || '', counts[code]);
  if (next === null) {
    noList.push(`${code} ${p.handle}`);
    continue;
  }
  if (next === p.descriptionHtml) continue;
  changes.push({ id: p.id, handle: p.handle, status: p.status, code, before: p.descriptionHtml, next });
}

if (process.env.SHOW) for (const c of changes.filter((x) => process.env.SHOW.split(",").includes(x.code))) console.log(c.next.slice(c.next.lastIndexOf("<ul"), c.next.lastIndexOf("</ul>") + 5));
for (const c of changes) console.log(`${c.code.padEnd(9)} ${c.handle} [${c.status}]  Diamonds: ${counts[c.code]}`);
const missing = Object.keys(counts).filter((c) => !seen.has(c));
console.log(`\n${changes.length} to write.`);
if (noList.length) console.log(`No spec list to add to: ${noList.join(', ')}`);
if (missing.length) console.log(`Codes with no product in the store: ${missing.join(', ')}`);

if (!apply) {
  console.log('Preview only. Run with --apply to write them.');
  process.exit(0);
}

const backup = writeBackup(cfg, 'diamond-counts', changes.map(({ id, handle, before }) => ({ id, handle, descriptionHtml: before })));
console.log(`Backup: ${backup}`);
let done = 0;
for (const c of changes) {
  await gql(
    cfg,
    `mutation($input: ProductInput!) { productUpdate(input: $input) { product { id } userErrors { field message } } }`,
    { input: { id: c.id, descriptionHtml: c.next } },
    'productUpdate'
  );
  done++;
}
console.log(`Wrote ${done} descriptions.`);
