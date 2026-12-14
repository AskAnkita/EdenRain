#!/usr/bin/env node
// Gives a stud earring a Carat option (0.50 to 5 CTW in half-carat steps) beside its metal, priced
// per carat from scripts/shopify/stud-carat-prices.csv. The client asked for every carat on the
// studs (2026-12-11); until their prices arrive the CSV is blank and this script writes nothing.
//
//   node scripts/shopify/add-carat-option.mjs                 preview only, changes nothing
//   node scripts/shopify/add-carat-option.mjs --apply         write it
//   node scripts/shopify/add-carat-option.mjs --only=AJER666
//   node scripts/shopify/add-carat-option.mjs --sheet=other.csv  a different price file
//
// stud-carat-prices.csv
//   One row per code and carat, in the client's four tiers, the same columns as client-prices.csv:
//   Code,Carat,USD_18K,USD_14K,USD_9K,USD_Silver. A code is READY only when every one of its rows
//   has all four prices; a code with any blank is reported as waiting and left untouched, so the
//   studs can be filled in one at a time. Prices round down to a whole $10, the store's rule.
//
// What --apply does to a ready product
//   1. Adds the option "Carat". The product's existing variants become its current carat (the
//      variant metafield custom.total_carat_weight, else "3 CTW" in the title or handle), so
//      their SKUs, orders and photos stay as they are.
//   2. Creates a variant for every other metal x carat: SKU <CODE>-<METAL>-<COLOUR>-<CARAT>CT,
//      with any -c&b suffix kept at the end, the same metal's photo, and the existing variant's
//      inventory policy.
//   3. Prices every variant, the existing ones included, from the CSV, and writes each one's
//      custom.total_carat_weight so the "Total Carat Weight" row and the title follow the pick.
//   4. Sorts the Carat values smallest first, and takes the fixed "3 CTW " off the front of the
//      title (the page prefixes the selected carat itself). The handle is never changed.
//   A re-run after a price change only updates prices; nothing is created twice.
//
// The picker hides the Carat choice until the theme setting "Show the Carat choice on product
// pages" (Theme settings > Features) is ticked. Hidden, the page sells the default variant -
// the existing one, at the current carat - so the variants can be checked in admin first.
// sync-client-prices.mjs and sync-carat-weights.mjs both skip Carat variants.
//
// Every product's variants and prices are written to scripts/shopify/backups/ before a change.

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, gql, writeBackup } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const onlyArg = args.find((a) => a.startsWith('--only='));
const ONLY = onlyArg ? onlyArg.slice(7).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) : [];

const OPTION = 'Carat';
const NAMESPACE = 'custom';
const KEY = 'total_carat_weight';
const ROUND_DOWN_TO = 10;
const METAL_COLUMN = { S925: 'USD_Silver', G10K: 'USD_9K', G14K: 'USD_14K', G18K: 'USD_18K' };

const codeOf = (s) => (String(s || '').toUpperCase().replace(/\s+/g, '').match(/^[A-Z]+\d+/) || [''])[0];
const roundDown = (n) => (n < ROUND_DOWN_TO ? n : Math.floor(n / ROUND_DOWN_TO + 1e-9) * ROUND_DOWN_TO);
/** 0.5 -> "0.50 CTW", 1 -> "1 CTW", 1.5 -> "1.5 CTW": the way the client wrote them. */
const label = (c) => `${c < 1 ? c.toFixed(2) : String(c)} CTW`;
const skuCarat = (c) => `${c < 1 ? c.toFixed(2) : String(c)}CT`;

// ---------- the price sheet ----------

function readSheet(file) {
  const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/);
  const head = lines.shift().split(',').map((h) => h.trim());
  const byCode = new Map();
  for (const line of lines) {
    const cells = line.split(',');
    const code = codeOf(cells[0]);
    const carat = Number(cells[head.indexOf('Carat')]);
    if (!code || !(carat > 0)) continue;
    const prices = {};
    let blank = 0;
    for (const col of Object.values(METAL_COLUMN)) {
      const n = Number((cells[head.indexOf(col)] || '').replace(/[$\s]/g, ''));
      if (n > 0) prices[col] = n; else blank++;
    }
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push({ carat, prices, blank });
  }
  for (const rows of byCode.values()) rows.sort((a, b) => a.carat - b.carat);
  return byCode;
}

const sheetArg = args.find((a) => a.startsWith('--sheet='));
const sheet = readSheet(sheetArg ? resolve(sheetArg.slice(8)) : resolve(here, 'stud-carat-prices.csv'));
const codes = [...sheet.keys()].filter((c) => !ONLY.length || ONLY.includes(c));
const ready = codes.filter((c) => sheet.get(c).every((r) => !r.blank));
const waiting = codes.filter((c) => !ready.includes(c));

console.log(`\nstud-carat-prices.csv — ${codes.length} code(s): ${ready.length} priced, ${waiting.length} waiting for prices`);
for (const c of waiting) {
  const blanks = sheet.get(c).reduce((n, r) => n + r.blank, 0);
  console.log(`  waiting  ${c}  (${blanks} blank price${blanks === 1 ? '' : 's'}) — left untouched`);
}
if (!ready.length) {
  console.log('\nNothing is priced yet, so nothing would change. Fill in stud-carat-prices.csv and run again.\n');
  process.exit(0);
}

// ---------- the store ----------

const cfg = config();

const PRODUCT = `query($q: String!) { products(first: 5, query: $q) { nodes {
  id handle title status
  options { id name position optionValues { id name } }
  variants(first: 250) { nodes {
    id sku price inventoryPolicy taxable
    selectedOptions { name value }
    media(first: 1) { nodes { id } }
    inventoryItem { tracked requiresShipping }
    metafield(namespace: "${NAMESPACE}", key: "${KEY}") { value }
  } }
} } }`;

/** The one product whose variants carry this code. */
async function findProduct(code) {
  const data = await gql(cfg, PRODUCT, { q: `sku:${code}*` });
  const hits = data.products.nodes.filter((p) => p.variants.nodes.some((v) => codeOf(v.sku) === code));
  if (hits.length !== 1) throw new Error(`${code}: expected one product, found ${hits.length}`);
  return hits[0];
}

/** The carat the product is sold at today: variant metafield, else "3 CTW" in the title or "3-ctw" in the handle. */
function currentCarat(p) {
  const mf = Number(p.variants.nodes.find((v) => v.metafield)?.metafield.value);
  const title = Number((p.title.match(/([\d.]+)\s*CTW/i) || [])[1]);
  const handle = Number(((p.handle.match(/^(\d+(?:-\d+)?)-ctw/) || [])[1] || '').replace('-', '.'));
  return [mf, title, handle].find((n) => n > 0) || null;
}

const metalOf = (v) => String(v.sku || '').toUpperCase().split('-')[1];
const colourOf = (v) => String(v.sku || '').split('-')[2];
const optionOf = (v, name) => v.selectedOptions.find((o) => o.name === name)?.value;

const plans = [];
for (const code of ready) {
  const p = await findProduct(code);
  const rows = sheet.get(code);
  const hasOption = p.options.some((o) => o.name === OPTION);
  const now = hasOption ? null : currentCarat(p);
  if (!hasOption && !rows.some((r) => r.carat === now)) {
    console.log(`\n! ${code} ${p.title}: sold at ${now ?? 'an unknown'} CTW today, which is not one of the CSV's carats — skipped`);
    continue;
  }
  const others = p.options.filter((o) => o.name !== OPTION);
  if (others.length !== 1) {
    console.log(`\n! ${code} ${p.title}: expected one option beside Carat, found ${others.map((o) => o.name).join(', ')} — skipped`);
    continue;
  }
  const metalOption = others[0].name;
  const priceOf = (metal, carat) => {
    const col = METAL_COLUMN[metal];
    const row = rows.find((r) => r.carat === carat);
    return col && row ? roundDown(row.prices[col]).toFixed(2) : null;
  };

  // The variants as they stand, keyed metal value + carat.
  const variantCarat = (v) => (hasOption ? Number.parseFloat(optionOf(v, OPTION)) : now);
  const existing = new Map(p.variants.nodes.map((v) => [`${optionOf(v, metalOption)}|${variantCarat(v)}`, v]));
  // One template variant per metal value: its SKU parts, photo and policies.
  const template = new Map();
  for (const v of p.variants.nodes) if (!template.has(optionOf(v, metalOption))) template.set(optionOf(v, metalOption), v);

  const updates = [];
  const creates = [];
  const problems = [];
  for (const [metalValue, t] of template) {
    for (const { carat } of rows) {
      const price = priceOf(metalOf(t), carat);
      if (!price) { problems.push(`no price column for ${t.sku}`); continue; }
      const v = existing.get(`${metalValue}|${carat}`);
      const mf = String(carat);
      if (v) {
        if (Number(v.price) !== Number(price) || Number(v.metafield?.value) !== carat) {
          updates.push({ id: v.id, sku: v.sku, from: v.price, price, carat });
        }
        continue;
      }
      const tail = /-c&b$/i.test(t.sku) ? t.sku.slice(t.sku.length - 4) : '';
      const sku = `${code}-${metalOf(t)}-${colourOf(t)}-${skuCarat(carat)}${tail}`;
      creates.push({
        sku, price, carat,
        input: {
          optionValues: [{ optionName: metalOption, name: metalValue }, { optionName: OPTION, name: label(carat) }],
          price,
          inventoryPolicy: t.inventoryPolicy,
          taxable: t.taxable,
          inventoryItem: { sku, tracked: t.inventoryItem.tracked, requiresShipping: t.inventoryItem.requiresShipping },
          ...(t.media.nodes[0] ? { mediaId: t.media.nodes[0].id } : {}),
          metafields: [{ namespace: NAMESPACE, key: KEY, type: 'number_decimal', value: mf }],
        },
      });
    }
  }
  const newTitle = p.title.replace(/^\s*[\d.]+\s*CTW\s+/i, '');
  plans.push({ code, p, hasOption, now, metalOption, rows, updates, creates, problems, newTitle });
}

// ---------- report ----------

for (const pl of plans) {
  const { code, p } = pl;
  console.log(`\n${code}  ${p.title}  (${p.status.toLowerCase()})`);
  console.log(pl.hasOption
    ? `  already has a Carat option`
    : `  adds "${OPTION}": ${pl.rows.map((r) => label(r.carat)).join(' / ')} — the ${p.variants.nodes.length} existing variants become ${label(pl.now)}`);
  console.log(`  ${pl.creates.length} variant(s) to create, ${pl.updates.length} to reprice`);
  for (const u of pl.updates.slice(0, 4)) console.log(`    ${u.sku.padEnd(26)} $${u.from} -> $${u.price}  (${label(u.carat)})`);
  for (const c of pl.creates.slice(0, 4)) console.log(`    + ${c.sku.padEnd(24)} $${c.price}`);
  if (pl.updates.length + pl.creates.length > 8) console.log('    …');
  if (pl.newTitle !== p.title) console.log(`  title -> "${pl.newTitle}"`);
  for (const msg of pl.problems) console.log(`  ! ${msg}`);
  const total = p.variants.nodes.length + pl.creates.length;
  if (total > 2048) console.log(`  ! ${total} variants is over Shopify's limit`);
}

if (!APPLY) {
  console.log('\nPreview only. Add --apply to write it.\n');
  process.exit(0);
}

// ---------- write ----------

writeBackup(cfg, 'carat-option-before', plans.map(({ p }) => ({
  handle: p.handle, title: p.title, options: p.options,
  variants: p.variants.nodes.map((v) => ({ id: v.id, sku: v.sku, price: v.price, options: v.selectedOptions, carat: v.metafield?.value ?? null })),
})));

for (const pl of plans) {
  const { p } = pl;
  if (pl.problems.length) { console.log(`\nSkipped ${pl.code}: fix the problems above first.`); continue; }

  if (!pl.hasOption) {
    // One value only: every existing variant takes it. The rest arrive with the new variants.
    await gql(cfg, `mutation($id: ID!, $options: [OptionCreateInput!]!) {
      productOptionsCreate(productId: $id, options: $options, variantStrategy: LEAVE_AS_IS) { userErrors { field message } } }`,
      { id: p.id, options: [{ name: OPTION, values: [{ name: label(pl.now) }] }] }, 'productOptionsCreate');
  }

  if (pl.updates.length) {
    await gql(cfg, `mutation($id: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $id, variants: $variants) { userErrors { field message } } }`,
      { id: p.id, variants: pl.updates.map((u) => ({
        id: u.id, price: u.price,
        metafields: [{ namespace: NAMESPACE, key: KEY, type: 'number_decimal', value: String(u.carat) }],
      })) }, 'productVariantsBulkUpdate');
  }

  for (let i = 0; i < pl.creates.length; i += 50) {
    await gql(cfg, `mutation($id: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkCreate(productId: $id, variants: $variants) { userErrors { field message } } }`,
      { id: p.id, variants: pl.creates.slice(i, i + 50).map((c) => c.input) }, 'productVariantsBulkCreate');
  }

  // Carat values smallest first; the metal option keeps its own order.
  const fresh = (await gql(cfg, `query($id: ID!) { product(id: $id) { options { name optionValues { name } } } }`, { id: p.id })).product;
  const reorder = fresh.options.map((o) => ({
    name: o.name,
    values: (o.name === OPTION
      ? [...o.optionValues].sort((a, b) => Number.parseFloat(a.name) - Number.parseFloat(b.name))
      : o.optionValues).map((v) => ({ name: v.name })),
  }));
  await gql(cfg, `mutation($id: ID!, $options: [OptionReorderInput!]!) {
    productOptionsReorder(productId: $id, options: $options) { userErrors { field message } } }`,
    { id: p.id, options: reorder }, 'productOptionsReorder');

  if (pl.newTitle !== p.title) {
    await gql(cfg, `mutation($product: ProductUpdateInput!) { productUpdate(product: $product) { userErrors { field message } } }`,
      { product: { id: p.id, title: pl.newTitle } }, 'productUpdate');
  }
  console.log(`\nDone ${pl.code}: ${pl.creates.length} created, ${pl.updates.length} repriced`);
}
console.log('\nThe Carat choice stays hidden until Theme settings > Features > "Show the Carat choice on product pages" is ticked.\n');
