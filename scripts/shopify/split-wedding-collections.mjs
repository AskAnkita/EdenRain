/*
 * Splits the wedding range into two collections (client, 2026-12-01).
 *
 *   wedding-rings  "Wedding Rings"  every piece in the wedding range: the bands, the anniversary
 *                                   rings and the eternity rings. The top-level WEDDING menu link,
 *                                   "View all", the By Metal rows and the "All" card on the style
 *                                   strip open this one.
 *   wedding-bands  "Wedding Bands"  only the bands: nothing tagged style:anniversary or
 *                                   style:eternity, which have collections of their own.
 *
 * Until now wedding-bands was both - the menu's "Wedding" style and the strip's "All" card were
 * the same collection, so the two looked like one link printed twice.
 *
 * Both are MANUAL. Nothing tags a band as a band (half the range has no type:wedding-band), so a
 * new wedding piece has to be added to wedding-rings by hand, and to wedding-bands too if it is
 * neither anniversary nor eternity - the same as engagement-rings.
 *
 *   node scripts/shopify/split-wedding-collections.mjs           # preview
 *   node scripts/shopify/split-wedding-collections.mjs --apply   # write
 *
 * Safe to re-run: it only adds what is missing and removes what should not be there.
 */
import { config, gql, writeBackup } from './lib.mjs';

const apply = process.argv.includes('--apply');
const cfg = config();
const log = (...m) => console.log(...m);

const ALL = { handle: 'wedding-rings', title: 'Wedding Rings', templateSuffix: 'wedding-collections' };
const BANDS = 'wedding-bands';
// Anniversary rings count as bands since 2026-12-04: the client dropped Anniversary from the
// Wedding menu and wanted its rings under Wedding Bands. Only eternity stays out.
const notABand = (tags) => tags.includes('style:eternity');

async function collection(handle) {
  const d = await gql(
    cfg,
    `query($h: String!) { collectionByHandle(handle: $h) { id handle title templateSuffix ruleSet { rules { column } }
       products(first: 250) { nodes { id title tags } } } }`,
    { h: handle }
  );
  return d.collectionByHandle;
}

const bands = await collection(BANDS);
if (!bands) throw new Error(`No ${BANDS} collection`);
if (bands.ruleSet) throw new Error(`${BANDS} is automated; this script expects a manual collection`);

let all = await collection(ALL.handle);
const wedding = new Map(bands.products.nodes.map((p) => [p.id, p]));
if (all) for (const p of all.products.nodes) wedding.set(p.id, p);

writeBackup(cfg, 'wedding-collections', { bands, all });

const toAdd = [...wedding.values()].filter((p) => !all?.products.nodes.some((q) => q.id === p.id));
const toRemove = bands.products.nodes.filter((p) => notABand(p.tags));

log(`${ALL.handle}: ${all ? 'exists' : 'will be created'}; +${toAdd.length} products`);
for (const p of toAdd) log(`  + ${p.title}`);
log(`${BANDS}: -${toRemove.length} anniversary/eternity products, ${bands.products.nodes.length - toRemove.length} bands left`);
for (const p of toRemove) log(`  - ${p.title}`);

if (!apply) {
  log('\nPreview only. Re-run with --apply to write.');
  process.exit(0);
}

if (!all) {
  const d = await gql(
    cfg,
    `mutation($input: CollectionInput!) { collectionCreate(input: $input) { collection { id handle } userErrors { field message } } }`,
    { input: { title: ALL.title, handle: ALL.handle, templateSuffix: ALL.templateSuffix } },
    'collectionCreate'
  );
  all = { id: d.collectionCreate.collection.id, handle: ALL.handle };
  const pubs = await gql(cfg, `{ publications(first: 50) { nodes { id name } } }`);
  const store = pubs.publications.nodes.find((p) => p.name === 'Online Store');
  await gql(
    cfg,
    `mutation($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { field message } } }`,
    { id: all.id, input: [{ publicationId: store.id }] },
    'publishablePublish'
  );
  log(`created and published ${ALL.handle}`);
}

if (toAdd.length) {
  await gql(
    cfg,
    `mutation($id: ID!, $ids: [ID!]!) { collectionAddProducts(id: $id, productIds: $ids) { userErrors { field message } } }`,
    { id: all.id, ids: toAdd.map((p) => p.id) },
    'collectionAddProducts'
  );
  log(`added ${toAdd.length} to ${ALL.handle}`);
}

if (toRemove.length) {
  await gql(
    cfg,
    `mutation($id: ID!, $ids: [ID!]!) { collectionRemoveProducts(id: $id, productIds: $ids) { userErrors { field message } } }`,
    { id: bands.id, ids: toRemove.map((p) => p.id) },
    'collectionRemoveProducts'
  );
  log(`removed ${toRemove.length} from ${BANDS}`);
}
