// Points products at their iJewel model so the product page shows the 3D tile and the
// "Try it on your hand" pill (blocks/ijewel-try-on.liquid reads custom.model_source_embed).
//
//   node scripts/shopify/set-try-on-models.mjs <iJewel /view link or file id> ...          (dry run)
//   node scripts/shopify/set-try-on-models.mjs --apply <links...>
//
// Each file's design code is read from its iJewel name (AJLR133-4cts.glb -> AJLR133) through
// iJewel's public file-resolve call, so a private or deleted file is reported and skipped.
// A product that holds only that design code gets the PRODUCT metafield; a shape-merged
// product (several codes) gets the VARIANT metafield on that code's variants only.

import { gql, config, paginate, writeBackup } from './lib.mjs';

const apply = process.argv.includes('--apply');
const inputs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!inputs.length) { console.error('Give one or more iJewel links or file ids.'); process.exit(1); }

const EMBED_FLAGS = 'isAutoplay=true&isRemoveLogoLink=true&isRemoveLoadingBgImg=true';
const designCode = (s) => (String(s || '').toUpperCase().match(/^([A-Z]+\d+)/) || [])[1];

const models = [];
for (const input of inputs) {
  const id = (input.match(/files\/([A-Za-z0-9_-]{22})/) || [, input])[1];
  const res = await fetch(`https://drive-weur-1.app.ijewel3d.com/api/proxy/file-resolve?id=${encodeURIComponent(id)}`);
  const file = await res.json().catch(() => ({}));
  if (!file.found) { console.log(`SKIP ${id}: iJewel says not found (private or deleted)`); continue; }
  const code = designCode(file.name);
  if (!code) { console.log(`SKIP ${id}: no design code in its name "${file.name}"`); continue; }
  const tryon = file.config?.tryonConfig || {};
  models.push({ id, code, name: file.name, url: `https://ijewel3d.com/drive/files/${id}/embedded?${EMBED_FLAGS}`, tryon: !!tryon.enabled, fitted: tryon.modelScaleFactor && +tryon.modelScaleFactor !== 1 });
}

const cfg = config();
const variants = await paginate(cfg, `query($after:String){productVariants(first:250,after:$after){pageInfo{hasNextPage endCursor} nodes{id sku metafield(namespace:"custom",key:"model_source_embed"){value} product{id title handle status metafield(namespace:"custom",key:"model_source_embed"){value}}}}}`, 'productVariants');

const byProduct = new Map();
for (const v of variants) {
  const p = byProduct.get(v.product.id) || { ...v.product, variants: [] };
  p.variants.push(v); byProduct.set(v.product.id, p);
}

const writes = []; const before = [];
for (const m of models) {
  const products = [...byProduct.values()].filter((p) => p.variants.some((v) => designCode(v.sku) === m.code));
  if (!products.length) { console.log(`MISS ${m.code} (${m.name}): no variant has this design code`); continue; }
  for (const p of products) {
    if (p.status === 'ARCHIVED') continue; // merged-away donors: nobody sees them
    const codes = new Set(p.variants.map((v) => designCode(v.sku)).filter(Boolean));
    const ar = m.tryon ? (m.fitted ? 'try-on on + fitted' : 'try-on on, NOT fitted') : 'try-on OFF in iJewel';
    if (codes.size === 1) {
      console.log(`${m.code} -> product  ${p.title} [${p.status}] (${ar})`);
      before.push({ owner: p.id, value: p.metafield?.value ?? null });
      writes.push({ ownerId: p.id, namespace: 'custom', key: 'model_source_embed', type: 'url', value: m.url });
    } else {
      const own = p.variants.filter((v) => designCode(v.sku) === m.code);
      console.log(`${m.code} -> ${own.length} variants of merged ${p.title} [${p.status}] (codes ${[...codes].join(' ')}; ${ar})`);
      for (const v of own) {
        before.push({ owner: v.id, value: v.metafield?.value ?? null });
        writes.push({ ownerId: v.id, namespace: 'custom', key: 'model_source_embed', type: 'url', value: m.url });
      }
    }
  }
}

if (!apply) { console.log(`\nDry run: ${writes.length} metafields would be set. Re-run with --apply.`); process.exit(0); }
console.log('Backup:', writeBackup(cfg, 'try-on-models', before));
for (let i = 0; i < writes.length; i += 25) {
  await gql(cfg, `mutation($m:[MetafieldsSetInput!]!){metafieldsSet(metafields:$m){userErrors{field message}}}`, { m: writes.slice(i, i + 25) }, 'metafieldsSet');
}
console.log(`Set ${writes.length} metafields.`);
