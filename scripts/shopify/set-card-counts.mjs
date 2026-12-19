#!/usr/bin/env node
// Saves how many grid cards each product gets in a collection, so collections over 50 products
// show a card count (every shape of a merged ring counted) instead of Shopify's product count.
//
// A merged shape product (crossover, halo, twist...) is one product but one card per cut. The
// collection grid counts those cards itself, but Liquid can only see 50 products at once outside
// the paginate tag, so a bigger collection needs the count worked out here and stored:
//
//   collection metafield eden.card_counts   "1,8,1,7,..."  one entry per product, in the
//                                           collection's own order
//   shop metafield eden.card_counts_all     the same for /collections/all (not a real collection)
//
// The theme (sections/main-collection-product-grid-banner-adv.liquid) only trusts the list
// while it has exactly as many entries as the collection has products, so a stale list falls
// back to Shopify's count rather than showing a wrong one. Re-run after any import, merge,
// publish or archive:
//
//   node scripts/shopify/set-card-counts.mjs            preview: card totals per collection
//   node scripts/shopify/set-card-counts.mjs --apply    write the metafields
//   node scripts/shopify/set-card-counts.mjs --min=0    include collections of 50 or fewer
//
// Only Active products published to the Online Store are counted (what shoppers can see). The
// per-product rule is the one in snippets/card-shape-list.liquid; keep the two in step.

import { config, gql, paginate } from './lib.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const minProducts = Number((args.find((a) => a.startsWith('--min=')) || '--min=51').split('=')[1]);
const cfg = config();
const log = (...m) => console.log(...m);

const SHAPE_KEYS = ['round', 'oval', 'cushion', 'emerald', 'princess', 'radiant', 'asscher', 'heart', 'marquise', 'pear'];

// Mirrors snippets/card-shape-list.liquid: one card per cut that has a photographed variant (and
// a priced one, when the product mixes priced and unpriced variants); a product with fewer than
// two such cuts gets one ordinary card.
function cardsFor(product) {
  const shapeOption = product.options.find((o) => o.name.toLowerCase().includes('shape'));
  if (!shapeOption) return 1;
  const variants = product.variants.nodes;
  const prices = variants.map((v) => Number(v.price));
  const mixedPricing = Math.min(...prices) === 0 && Math.max(...prices) > 0;
  const seen = new Set();
  for (const { name: value } of shapeOption.optionValues) {
    const key = SHAPE_KEYS.find((k) => value.toLowerCase().includes(k));
    if (!key || seen.has(key)) continue;
    const matching = variants.filter((v) => v.selectedOptions.some((o) => o.name === shapeOption.name && o.value === value));
    if (mixedPricing && !matching.some((v) => Number(v.price) > 0)) continue;
    if (!matching.some((v) => v.media.nodes.length > 0)) continue;
    seen.add(key);
  }
  return seen.size > 1 ? seen.size : 1;
}

const publications = (await gql(cfg, `{ publications(first: 50) { nodes { id name } } }`)).publications.nodes;
const onlineStore = publications.find((p) => p.name === 'Online Store');
if (!onlineStore) throw new Error('This store has no Online Store sales channel.');

const PRODUCT = `
  id status publishedOnPublication(publicationId: "${onlineStore.id}")
  options { name optionValues { name } }
  variants(first: 250) { nodes { price selectedOptions { name value } media(first: 1) { nodes { id } } } }
`;
const visible = (p) => p.status === 'ACTIVE' && p.publishedOnPublication;

// Every product, once; collections then refer to them by id in their own order.
const allProducts = await paginate(
  cfg,
  `query($after: String) { products(first: 50, after: $after, sortKey: CREATED_AT, reverse: true) { nodes { ${PRODUCT} } pageInfo { hasNextPage endCursor } } }`,
  'products',
);
const cards = new Map(allProducts.filter(visible).map((p) => [p.id, cardsFor(p)]));

const collections = await paginate(
  cfg,
  `query($after: String) { collections(first: 250, after: $after) { nodes { id handle } pageInfo { hasNextPage endCursor } } }`,
  'collections',
);
const shop = (await gql(cfg, `{ shop { id } }`)).shop;

const lists = [{ ownerId: shop.id, handle: 'all', key: 'card_counts_all', ids: [...cards.keys()] }];
for (const c of collections) {
  const ids = [];
  for (let after = null; ; ) {
    const data = await gql(
      cfg,
      `query($id: ID!, $after: String) { collection(id: $id) { products(first: 250, after: $after, sortKey: COLLECTION_DEFAULT) { nodes { id } pageInfo { hasNextPage endCursor } } } }`,
      { id: c.id, after },
    );
    const page = data.collection.products;
    ids.push(...page.nodes.map((n) => n.id));
    if (!page.pageInfo.hasNextPage) break;
    after = page.pageInfo.endCursor;
  }
  lists.push({ ownerId: c.id, handle: c.handle, key: 'card_counts', ids: ids.filter((id) => cards.has(id)) });
}

const writes = [];
for (const list of lists) {
  if (list.ids.length < minProducts) continue;
  const counts = list.ids.map((id) => cards.get(id));
  const total = counts.reduce((a, b) => a + b, 0);
  log(`${list.handle.padEnd(32)} ${String(counts.length).padStart(4)} products  ${String(total).padStart(5)} cards`);
  writes.push({ ownerId: list.ownerId, namespace: 'eden', key: list.key, type: 'multi_line_text_field', value: counts.join(',') });
}

if (!apply) {
  log(`\nPreview only. Run with --apply to save ${writes.length} card count list(s).`);
  process.exit(0);
}

for (let i = 0; i < writes.length; i += 25) {
  await gql(
    cfg,
    `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { metafields { id } userErrors { field message } } }`,
    { m: writes.slice(i, i + 25) },
    'metafieldsSet',
  );
}
log(`\nSaved ${writes.length} card count list(s).`);
