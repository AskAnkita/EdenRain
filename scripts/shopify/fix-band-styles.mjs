/*
 * Puts each wedding band in the right one of Eternity and Anniversary (client, 2026-12-01).
 *
 *   Eternity     stones all the way round the band
 *   Anniversary  stones across the top only - a half eternity
 *
 * Every full eternity band also carried style:anniversary, so the Anniversary page showed the
 * eternity bands, and the one true half eternity (AJLR263, the east-west emerald) carried
 * style:eternity off the word in its title. Read off the renders, not the titles:
 *
 *   full eternity  AJLR244, AJLR255, AJLR618, AJLR628, AJLR629
 *   half eternity  AJLR263, AJLR602
 *
 * AJLR263 is retitled "... Half Eternity Band" so the title says what the band is, and
 * tag-rules.mjs no longer reads "half eternity" as eternity, so a re-tag will not undo this.
 *
 *   node scripts/shopify/fix-band-styles.mjs           # preview
 *   node scripts/shopify/fix-band-styles.mjs --apply   # write
 */
import { config, gql, writeBackup } from './lib.mjs';

const apply = process.argv.includes('--apply');
const cfg = config();

const FULL = ['AJLR244', 'AJLR255', 'AJLR618', 'AJLR628', 'AJLR629'];
const HALF = ['AJLR263', 'AJLR602'];
const RETITLE = { AJLR263: 'Emerald Cut Lab-Grown Diamond East-West Half Eternity Band' };

const d = await gql(
  cfg,
  `{ collectionByHandle(handle: "wedding-rings") { products(first: 250) { nodes { id title tags variants(first: 1) { nodes { sku } } } } } }`
);
const products = d.collectionByHandle.products.nodes;
writeBackup(cfg, 'band-styles', products);
const code = (p) => (p.variants.nodes[0]?.sku || '').split('-')[0].toUpperCase();

const plan = [];
for (const p of products) {
  const c = code(p);
  const want = FULL.includes(c) ? 'eternity' : HALF.includes(c) ? 'anniversary' : null;
  if (!want) continue;
  const other = want === 'eternity' ? 'anniversary' : 'eternity';
  const add = p.tags.includes(`style:${want}`) ? [] : [`style:${want}`];
  const remove = p.tags.includes(`style:${other}`) ? [`style:${other}`] : [];
  const title = RETITLE[c] && RETITLE[c] !== p.title ? RETITLE[c] : null;
  if (add.length || remove.length || title) plan.push({ p, c, add, remove, title });
}

for (const { p, c, add, remove, title } of plan) {
  console.log(`${c}  ${p.title}`);
  if (add.length) console.log(`   + ${add}`);
  if (remove.length) console.log(`   - ${remove}`);
  if (title) console.log(`   title -> ${title}`);
}
if (!plan.length) console.log('Nothing to change.');
if (!apply) {
  console.log('\nPreview only. Re-run with --apply to write.');
  process.exit(0);
}

for (const { p, add, remove, title } of plan) {
  if (remove.length)
    await gql(cfg, `mutation($id: ID!, $t: [String!]!) { tagsRemove(id: $id, tags: $t) { userErrors { field message } } }`, { id: p.id, t: remove }, 'tagsRemove');
  if (add.length)
    await gql(cfg, `mutation($id: ID!, $t: [String!]!) { tagsAdd(id: $id, tags: $t) { userErrors { field message } } }`, { id: p.id, t: add }, 'tagsAdd');
  if (title)
    await gql(cfg, `mutation($p: ProductUpdateInput!) { productUpdate(product: $p) { userErrors { field message } } }`, { p: { id: p.id, title } }, 'productUpdate');
}
console.log(`\n${plan.length} products updated.`);
