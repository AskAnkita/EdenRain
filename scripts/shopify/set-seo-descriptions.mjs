#!/usr/bin/env node
// Fills every product's SEO meta description (Search engine listing > Description) from its body.
//
// A product with a blank SEO description makes Shopify and Google fall back to the body, and every
// body opens on a bold "Description" heading, so the search snippet read "DescriptionA 2.00 carat
// ...". This writes the first sentences of the prose under that heading instead, at most 155
// characters and cut at a sentence (or, failing that, a word) - never the heading, never the spec
// list underneath.
//
//   node scripts/shopify/set-seo-descriptions.mjs                 preview: blank or broken SEO descriptions
//   node scripts/shopify/set-seo-descriptions.mjs --apply         write them (backup first)
//   node scripts/shopify/set-seo-descriptions.mjs --all --apply   rewrite every product's, even hand-written ones
//
// Run it after every import: new products arrive with a blank SEO description.

import { config, gql, paginate, writeBackup } from './lib.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const rewriteAll = args.includes('--all');
const MAX = 155;
const cfg = config();

const decode = (s) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&times;/g, '×')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

const text = (html) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// Prose paragraphs of the body, in order: <p> that are not just a bold heading ("Description",
// "Diamond Details"), stopping at nothing - lists are never paragraphs, so the specs drop out.
function paragraphs(html) {
  const out = [];
  for (const m of html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    // Some bodies put the heading and the prose in one paragraph: <strong>Description</strong><br>...
    const inner = m[1].trim().replace(/^<(strong|b)>[^<]*<\/\1>\s*<br\s*\/?>/i, '').trim();
    if (/^<(strong|b)>[^<]*<\/(strong|b)>$/i.test(inner)) continue; // a heading
    const t = text(inner);
    if (t.length >= 40) out.push(t);
  }
  return out;
}

function seoDescription(html) {
  const prose = paragraphs(html || '').join(' ');
  if (!prose) return '';
  if (prose.length <= MAX) return prose;
  // A sentence ends at . ! or ? followed by a space and a capital, so "2.00 carats" stays whole.
  const sentences = prose.split(/(?<=[.!?])\s+(?=[A-Z"'])/);
  let out = '';
  for (const s of sentences) {
    if ((out ? `${out} ${s}` : s).length > MAX) break;
    out = out ? `${out} ${s}` : s;
  }
  if (out.length >= 70) return out;
  const cut = prose.slice(0, MAX + 1);
  return cut.slice(0, cut.lastIndexOf(' ')).replace(/[\s,;:–—-]+$/, '') + '…';
}

// A description is broken when it was never written, opens on the heading, or starts mid-word in
// lower case (an earlier fix that sliced off "Description A").
const isBroken = (s) => !s || /^\s*description/i.test(s) || /^[a-z]/.test(s);

const products = await paginate(
  cfg,
  `query($after: String) { products(first: 100, after: $after) {
     pageInfo { hasNextPage endCursor }
     nodes { id handle status seo { title description } descriptionHtml }
  } }`,
  'products'
);

const changes = [];
const skipped = [];
for (const p of products) {
  if (!rewriteAll && !isBroken(p.seo.description)) continue;
  const next = seoDescription(p.descriptionHtml);
  if (!next) {
    skipped.push(p.handle);
    continue;
  }
  if (next === p.seo.description) continue;
  changes.push({ id: p.id, handle: p.handle, status: p.status, seo: p.seo, next });
}

for (const c of changes) console.log(`${c.handle} [${c.status}]\n  ${c.next}  (${c.next.length})`);
console.log(`\n${changes.length} to write, ${skipped.length} with no prose to use: ${skipped.join(', ') || 'none'}`);

if (!apply) {
  console.log('Preview only. Run with --apply to write them.');
  process.exit(0);
}

const backup = writeBackup(cfg, 'seo-descriptions', changes.map(({ id, handle, seo }) => ({ id, handle, seo })));
console.log(`Backup: ${backup}`);

let done = 0;
for (const c of changes) {
  await gql(
    cfg,
    `mutation($input: ProductInput!) { productUpdate(input: $input) { product { id } userErrors { field message } } }`,
    { input: { id: c.id, seo: { description: c.next } } },
    'productUpdate'
  );
  done++;
}
console.log(`Wrote ${done} SEO descriptions.`);
