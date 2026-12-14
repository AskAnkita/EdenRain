#!/usr/bin/env node
// Folds products that are the same ring in a different centre-stone shape into one product with a
// "Shape" option, so the shape icons the cards and the product page already draw come from real
// variants instead of two separate listings.
//
//   node scripts/shopify/merge-shape-products.mjs                   preview only, changes nothing
//   node scripts/shopify/merge-shape-products.mjs --apply           do the merge
//   node scripts/shopify/merge-shape-products.mjs --group=twist-engagement-ring --apply
//   node scripts/shopify/merge-shape-products.mjs --apply --keep-donors   leave the folded-in products Active
//
// What a merge does to the keeper product:
//   - adds a "Shape" option in position 1, every existing variant taking the keeper's own shape
//   - copies each donor's photos across, and rewrites every photo's media-grouping alt text from
//     "#Jewelry material_Gold" to "#Jewelry material_Pear Gold", so product-metal-media.js filters
//     the gallery by shape *and* metal without any change to the theme's JS
//   - creates one variant per (donor shape x donor material), keeping the donor's own price, SKU,
//     weight and photo
//   - takes the union of the tags, so the tag-driven shape collections
//     (cushion-engagement-rings, pear-engagement-rings, ...) each keep listing it
//   - sets the merged title, handle and description from MERGES below
//
// And to each donor: status ARCHIVED (reversible, and its order history stays intact) plus a
// /products/<donor> -> /products/<keeper> redirect so the old link never 404s. A redirect is also
// created for the keeper's previous handle when the merge renames it.
//
// Nothing is deleted. Before any change, the full before-state of every product involved is
// written to scripts/shopify/backups/ (git-ignored). Re-running is safe: each step checks whether
// it has already been done.

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config, gql } from './lib.mjs';

// ---------- what to merge ----------

// `keep` and `donors` are SKU prefixes (the style codes). `shape` is the option value that product
// becomes — it has to contain one of the shape names the theme ships an icon for (round, oval,
// cushion, emerald, princess, radiant, asscher, heart, marquise, pear) or the icon falls back to
// plain text.
const MERGES = [
  {
    id: 'twist-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR257', shape: 'Cushion' },
    // AJLR254-261 arrived 2026-11-03 in Render/Ring/3.Halo — the same twist with a hidden halo,
    // cut in six more shapes. 8 shapes x 10 metals = 80 variants.
    donors: [
      { sku: 'AJLR262', shape: 'Pear' },
      { sku: 'AJLR254', shape: 'Round' },
      { sku: 'AJLR256', shape: 'Oval' },
      { sku: 'AJLR258', shape: 'Princess' },
      { sku: 'AJLR259', shape: 'Emerald' },
      { sku: 'AJLR260', shape: 'Radiant' },
      { sku: 'AJLR261', shape: 'Marquise' },
    ],
    title: '2.2 CTW Twist Lab-Grown Diamond Engagement Ring',
    handle: '2-2-ctw-lab-grown-diamond-twist-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A lab-grown diamond raised in fine claws above a band that splits and crosses beneath it,',
      ' each strand pavé-set with round accents. Choose the centre stone below — the twisted',
      ' shoulders and the hidden halo beneath the stone are the same on every shape.</p>',
      '<p>The twist lifts the centre stone and carries light along the shoulders, so the ring sparkles',
      ' even where there is no large stone.</p>',
      '<p><strong>Cushion cut</strong></p>',
      '<ul>',
      '<li>Shape: Cushion Cut</li>',
      '<li>Carat: 2.27 CTW</li>',
      '<li>Measurement: 7 mm centre, 0.9–1 mm accents</li>',
      '<li>Diamonds: 67</li>',
      '<li>Metal Weight: Silver 2.8 g, 14K 3.4 g, 18K 4.1 g</li>',
      '</ul>',
      '<p><strong>Pear cut</strong></p>',
      '<ul>',
      '<li>Shape: Pear Cut</li>',
      '<li>Carat: 2.29 CTW</li>',
      '<li>Measurement: 9 x 7 mm centre, 0.9–1 mm accents</li>',
      '<li>Diamonds: 75</li>',
      '<li>Metal Weight: Silver 3 g, 14K 3.7 g, 18K 4.4 g</li>',
      '</ul>',
      '<p><strong>Round brilliant</strong></p>',
      '<ul><li>Shape: Round Brilliant</li><li>Carat: 2.28 CTW</li></ul>',
      '<p><strong>Oval cut</strong></p>',
      '<ul><li>Shape: Oval Cut</li><li>Carat: 2.27 CTW</li></ul>',
      '<p><strong>Princess cut</strong></p>',
      '<ul><li>Shape: Princess Cut</li><li>Carat: 2.28 CTW</li></ul>',
      '<p><strong>Emerald cut</strong></p>',
      '<ul><li>Shape: Emerald Cut</li><li>Carat: 2.29 CTW</li></ul>',
      '<p><strong>Radiant cut</strong></p>',
      '<ul><li>Shape: Radiant Cut</li><li>Carat: 2.29 CTW</li></ul>',
      '<p><strong>Marquise cut</strong></p>',
      '<ul><li>Shape: Marquise Cut</li><li>Carat: 2.32 CTW</li></ul>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Twist Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    // The pear-sided three stone from Render/Ring/4.Trilogy (2026-11-18): AJLR290-296, every
    // shape 2.20 CTW. AJLR299 is the heart of the same design but stays its own product - it was
    // already live with ring sizes (90 variants), and folding it in would cost it the Size option.
    // 7 shapes x 10 metals = 70 variants, no ring sizes (see shape-merges-use-up-the-variant-cap).
    id: 'pear-three-stone-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR290', shape: 'Round' },
    donors: [
      { sku: 'AJLR293', shape: 'Oval' },
      { sku: 'AJLR291', shape: 'Emerald' },
      { sku: 'AJLR292', shape: 'Radiant' },
      { sku: 'AJLR294', shape: 'Cushion' },
      { sku: 'AJLR296', shape: 'Princess' },
      { sku: 'AJLR295', shape: 'Asscher' },
    ],
    title: '2.2 CTW Three Stone Lab-Grown Diamond Engagement Ring',
    handle: '2-2-ctw-lab-grown-diamond-three-stone-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A lab-grown diamond with a pear-cut diamond to either side, claw-set above an open scrolled',
      ' gallery on a slim tapering band. Choose the centre stone below — the pears and the band are the',
      ' same on every one.</p>',
      '<p>The pears turn outward from the centre so the three stones read as one shape, and the open',
      ' gallery lets light in beneath the centre stone.</p>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Carat: 2.20 CTW</li>',
      '<li>Side stones: Pear cut</li>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Three Stone Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    // The classic halo, 3 CTW, from Render/Ring/3.Halo (2026-11-03). The marquise (AJLR188) is
    // the client's 1 CTW version of the same setting, so the title carries no carat figure.
    // 7 shapes x 10 metals = 70 variants, no ring sizes (see shape-merges-use-up-the-variant-cap).
    id: 'halo-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR181', shape: 'Round' },
    donors: [
      { sku: 'AJLR182', shape: 'Oval' },
      { sku: 'AJLR183', shape: 'Emerald' },
      { sku: 'AJLR184', shape: 'Radiant' },
      { sku: 'AJLR186', shape: 'Cushion' },
      { sku: 'AJLR187', shape: 'Princess' },
      { sku: 'AJLR188', shape: 'Marquise' },
    ],
    title: 'Halo Lab-Grown Diamond Engagement Ring',
    handle: 'lab-grown-diamond-halo-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A lab-grown diamond ringed by a halo of small round brilliants, set on a slim polished band.',
      ' Choose the centre stone below — the halo follows each shape, and the band is the same on every one.</p>',
      '<p>A halo makes the centre stone read a size larger than its weight, and frames it with a bright',
      ' border from every angle.</p>',
      '<p><strong>Round brilliant</strong></p>',
      '<ul><li>Shape: Round Brilliant</li><li>Carat: 3.21 CTW</li></ul>',
      '<p><strong>Oval cut</strong></p>',
      '<ul><li>Shape: Oval Cut</li><li>Carat: 3.22 CTW</li></ul>',
      '<p><strong>Emerald cut</strong></p>',
      '<ul><li>Shape: Emerald Cut</li><li>Carat: 3.22 CTW</li></ul>',
      '<p><strong>Radiant cut</strong></p>',
      '<ul><li>Shape: Radiant Cut</li><li>Carat: 3.22 CTW</li></ul>',
      '<p><strong>Cushion cut</strong></p>',
      '<ul><li>Shape: Cushion Cut</li><li>Carat: 3.19 CTW</li></ul>',
      '<p><strong>Princess cut</strong></p>',
      '<ul><li>Shape: Princess Cut</li><li>Carat: 3.22 CTW</li></ul>',
      '<p><strong>Marquise cut</strong></p>',
      '<ul><li>Shape: Marquise Cut</li><li>Carat: 1.13 CTW</li></ul>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Halo Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    id: 'side-stone-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR199', shape: 'Round' },
    donors: [
      { sku: 'AJLR200', shape: 'Oval' },
      { sku: 'AJLR201', shape: 'Emerald' },
      { sku: 'AJLR206', shape: 'Radiant' },
      { sku: 'AJLR207', shape: 'Asscher' },
      { sku: 'AJLR208', shape: 'Cushion' },
      { sku: 'AJLR209', shape: 'Princess' },
      { sku: 'AJLR210', shape: 'Marquise' },
    ],
    title: 'Side Stone Lab-Grown Diamond Engagement Ring',
    handle: 'lab-grown-diamond-side-stone-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A 4.00 carat lab-grown diamond raised on claws, with a small cluster of marquise and round',
      ' accents gathered at each shoulder. Choose the centre stone below — the setting and the',
      ' shoulders are the same on every shape.</p>',
      '<p>The accents sit where the shoulders meet the setting, so the brightness carries out along the',
      ' band instead of stopping dead at the centre.</p>',
      '<p><strong>Round brilliant</strong></p>',
      '<p>The most forgiving of cuts at this scale: it returns light from every angle, and the accents',
      ' carry that brightness out along the band.</p>',
      '<p><strong>Oval cut</strong></p>',
      '<p>The oval already reads longer than its weight; the marquise accents repeat that line outward,',
      ' drawing the eye along the finger rather than across it.</p>',
      '<p><strong>Emerald cut</strong></p>',
      '<p>An emerald cut trades fire for clarity — long, open facets that flash in broad planes. The',
      ' pointed accents alongside give the step cut the sparkle it holds back on its own.</p>',
      '<p><strong>Radiant cut</strong></p>',
      '<p>The compromise cut, and an unusually good one: square shoulders, cropped corners, and the',
      ' scatter of a brilliant across the whole table.</p>',
      '<p><strong>Asscher cut</strong></p>',
      '<p>Look into an asscher straight down and the steps draw the eye to the centre in a series of',
      ' squares. The most architectural of the step cuts, and the least restless.</p>',
      '<p><strong>Cushion cut</strong></p>',
      '<p>The oldest shape still in common use, and the rounded corners keep a stone of this size from',
      ' reading severe.</p>',
      '<p><strong>Princess cut</strong></p>',
      '<p>The princess keeps its corners square and its crown flat, so it sits closer to the finger than',
      ' a round of the same weight and shows a wider face.</p>',
      '<p><strong>Marquise cut</strong></p>',
      '<p>The accents sit where the marquise is widest, turning the outline into something closer to a',
      ' compass point than a plain navette.</p>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    id: 'crossover-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR300', shape: 'Round' },
    donors: [
      { sku: 'AJLR301', shape: 'Cushion' },
      { sku: 'AJLR304', shape: 'Princess' },
    ],
    title: 'Crossover Lab-Grown Diamond Engagement Ring',
    handle: 'lab-grown-diamond-crossover-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A 2.00 carat lab-grown diamond on a crossover band, with small accent stones tucked in at each',
      ' side of the setting. Choose the centre stone below — the band is the same on every shape.</p>',
      '<p>The band splits below the setting and crosses over itself, so the shoulders lift away from the',
      ' finger and leave the centre standing clear.</p>',
      '<p><strong>Round brilliant</strong></p>',
      '<p>A pair of small round accents at each side of the centre, following the line of the crossover.</p>',
      '<p><strong>Cushion cut</strong></p>',
      '<p>Pear and round accents set low against the setting, so the softened corners of the cushion keep',
      ' the widest part of the outline.</p>',
      '<p><strong>Princess cut</strong></p>',
      '<p>Pear-shaped accents against each side of the centre, pointing back along the crossing shoulders.</p>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    // AJLR605-607 arrived 2026-12-12 in Render/Ring/1.Solitaire: one six-claw design, 2.00 ct,
    // drawn in three shapes. 3 shapes x 10 metals = 30 variants, no ring sizes yet.
    id: 'six-prong-solitaire-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR605', shape: 'Pear' },
    donors: [
      { sku: 'AJLR606', shape: 'Marquise' },
      { sku: 'AJLR607', shape: 'Heart' },
    ],
    title: 'Six-Prong Solitaire Lab-Grown Diamond Engagement Ring',
    handle: 'lab-grown-diamond-six-prong-solitaire-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A 2.00 carat lab-grown diamond held in six slim claws above a plain polished band. Choose the',
      ' centre stone below — the band and the setting are the same on every shape.</p>',
      '<p>Six claws hold a fancy shape more securely than four and guard its points, while staying fine',
      ' enough to leave the stone almost entirely on show.</p>',
      '<p><strong>Pear cut</strong></p>',
      '<p>10.9 x 7.1mm, set point upward. The claws trace the curve of the belly and a V-claw guards the tip.</p>',
      '<p><strong>Marquise cut</strong></p>',
      '<p>13.75 x 6.75mm, set north-south. The longest of the three on the finger, with a V-claw protecting',
      ' each point.</p>',
      '<p><strong>Heart cut</strong></p>',
      '<p>8.5 x 8.5mm. The claws follow each lobe and close over the point, keeping the outline crisp.</p>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Solitaire Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    id: 'cathedral-solitaire-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR348', shape: 'Cushion' },
    donors: [
      { sku: 'AJLR349', shape: 'Oval' },
      { sku: 'AJLR350', shape: 'Emerald' },
    ],
    title: 'Cathedral Solitaire Lab-Grown Diamond Engagement Ring',
    handle: 'lab-grown-diamond-cathedral-solitaire-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A lab-grown diamond carried on four claws above shoulders that sweep up to meet it. Choose the',
      ' centre stone below — nothing else on the ring changes.</p>',
      '<p>Cathedral shoulders lift the stone clear of the band and give the ring its arch. From the side',
      ' it is the more interesting ring; from above, still a solitaire.</p>',
      '<p><strong>Cushion cut</strong></p>',
      '<p>Softened corners and a full brilliant facet pattern, set high enough that the arch reads from',
      ' every angle.</p>',
      '<p><strong>Oval cut</strong></p>',
      '<p>Set north-south in claws. The oval already reads larger than its weight; lifting it on cathedral',
      ' shoulders adds height without adding width.</p>',
      '<p><strong>Emerald cut</strong></p>',
      '<p>A 2.00 carat step cut on a plain band — no accents, no detail. The arch of the shoulders does',
      ' the work, and the long facets are left to themselves.</p>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Solitaire Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    id: 'bezel-set-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR248', shape: 'Emerald' },
    donors: [
      { sku: 'AJLR249', shape: 'Radiant' },
      { sku: 'AJLR250', shape: 'Cushion' },
      { sku: 'AJLR251', shape: 'Princess' },
      { sku: 'AJLR252', shape: 'Asscher' },
      { sku: 'AJLR253', shape: 'Pear' },
    ],
    title: 'Bezel Set Lab-Grown Diamond Engagement Ring',
    handle: 'lab-grown-diamond-bezel-set-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A lab-grown diamond closed into a full bezel, the metal following the outline of the stone',
      ' exactly and sitting flush against a plain band. Choose the centre stone below — the band and',
      ' the setting are the same on every shape.</p>',
      '<p>A bezel is the quietest way to set a stone and the safest: no claws to catch, no edges left',
      ' exposed. It is the setting to choose for a ring that is worn through everything.</p>',
      '<p><strong>Emerald cut</strong></p>',
      '<p>Held in a full bezel with the metal stepped to follow the stone’s cut corners. The stepped',
      ' frame echoes the step cut inside it.</p>',
      '<p><strong>Radiant cut</strong></p>',
      '<p>Brilliant-cut faceting inside an emerald outline, so it sparkles like a round but reads',
      ' rectangular. The bezel traces the octagon exactly and keeps the shape crisp.</p>',
      '<p><strong>Cushion cut</strong></p>',
      '<p>The old mine cut softened — rounded corners, a deeper crown, light that pools rather than',
      ' scatters. The bezel rounds it further still.</p>',
      '<p><strong>Princess cut</strong></p>',
      '<p>Princess cut keeps its corners sharp, which is exactly where a claw-set stone is most',
      ' vulnerable. A bezel covers them and squares off the whole ring.</p>',
      '<p><strong>Asscher cut</strong></p>',
      '<p>A square emerald cut with deeper steps, drawing the eye down through the stone. Bezelled, it',
      ' sits like a small tile on the finger.</p>',
      '<p><strong>Pear cut</strong></p>',
      '<p>The bezel follows the curve of the belly and closes over the point — the weak spot on any',
      ' pear — without a V-claw sitting across the stone.</p>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Bezel Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    id: 'plain-band-solitaire-engagement-ring',
    option: 'Shape',
    keep: { sku: 'AJLR133', shape: 'Round' },
    // AJLR135 is the emerald solitaire; AJLR137 is the radiant. AJLR137's first renders came back
    // emerald by mistake — its donor now carries only the three re-rendered front views (one per
    // metal), so Radiant has one photo per metal where the other shapes have four. Drop the
    // re-rendered Y2-Y4/W2-W4/R2-R4 onto the donor and re-run to fill the rest in.
    donors: [
      { sku: 'AJLR135', shape: 'Emerald' },
      { sku: 'AJLR136', shape: 'Pear' },
      { sku: 'AJLR137', shape: 'Radiant' },
    ],
    title: 'Solitaire Lab-Grown Diamond Engagement Ring',
    handle: 'lab-grown-diamond-solitaire-engagement-ring',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A lab-grown diamond raised on slim claws above a plain polished band, with nothing between the',
      ' eye and the stone. Choose the centre stone below — the band and the setting are the same on',
      ' every shape.</p>',
      '<p>A solitaire has nowhere to hide: no accents, no detail on the band, nothing to carry the ring',
      ' but the cut itself.</p>',
      '<p><strong>Round brilliant</strong></p>',
      '<p>Four slim claws and nothing else. The most forgiving of the cuts and the one that throws the',
      ' most light — left on its own like this, it has only itself to answer for.</p>',
      '<p><strong>Emerald cut</strong></p>',
      '<p>An elongated step cut in a four-claw setting, longer than it is wide. The drawn-out table gives',
      ' a stiller kind of light — long flashes down the length of the stone rather than scatter — and the',
      ' extra length reads slimmer on the finger.</p>',
      '<p><strong>Pear cut</strong></p>',
      '<p>Set point upward, held by a V-claw at the tip and a pair of claws at the shoulders. The pear',
      ' borrows from both the round and the marquise — brilliance at the belly, a taper at the point.</p>',
      '<p><strong>Radiant cut</strong></p>',
      '<p>An emerald outline with brilliant faceting inside it — the cut corners and long shape of a step',
      ' cut, but the scatter of a round. It is the shape to choose for someone drawn to the emerald’s',
      ' outline who wants the fire rather than the stillness.</p>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Style: Solitaire Engagement Ring</li>',
      '</ul>',
    ].join(''),
  },
  {
    // The pavé-halo pendant, east–west on a cable chain. AJPD403 (1.35 emerald) is the same pendant a
    // size up and stays its own listing; AJPD405 (1.43 marquise) has bezel stations on the chain and
    // is a different design; AJPD201 is a cluster, not a single stone.
    // Every donor is 10 metals x 5 lengths = 50 variants, so 6 shapes with length would be 300 — over
    // the Basic plan's 100. `fixed` drops the Length option and sells each shape at its 18 in price.
    id: 'halo-necklace',
    option: 'Shape',
    fixed: { Length: '18 in' },
    keep: { sku: 'AJPD413', shape: 'Round' },
    donors: [
      { sku: 'AJPD404', shape: 'Oval' },
      { sku: 'AJPD409', shape: 'Emerald' },
      { sku: 'AJPD412', shape: 'Pear' },
      { sku: 'AJPD411', shape: 'Marquise' },
      { sku: 'AJPD410', shape: 'Heart' },
    ],
    title: 'Halo Lab-Grown Diamond Necklace',
    handle: 'lab-grown-diamond-halo-necklace',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A lab-grown diamond centre ringed by a pavé halo of small round brilliants, set east–west on a',
      ' fine cable chain. Choose the centre stone below — the halo follows each shape, and the chain and',
      ' setting are the same on every one.</p>',
      '<p>A halo makes the centre stone read a size larger than its weight, and keeps the pendant bright',
      ' from every angle.</p>',
      '<p><strong>Round brilliant</strong></p>',
      '<p>The most classic halo there is, and still the one that gives the most light for the money.</p>',
      '<ul><li>Carat: 1.17 CTW</li><li>Measurement: 6.5 mm centre, 1.3 mm accents</li><li>Diamonds: 18</li>',
      '<li>Metal Weight: 14K 0.65 g, 18K 0.8 g (without chain)</li></ul>',
      '<p><strong>Oval cut</strong></p>',
      '<p>The oval follows the line of the collarbone, and oval and halo read together as one larger stone.</p>',
      '<ul><li>Carat: 1.41 CTW</li><li>Measurement: 8.2 x 5.75 mm centre, 1.3–2.1 mm accents</li><li>Diamonds: 25</li>',
      '<li>Metal Weight: 14K 1.3 g, 18K 1.6 g (without chain)</li></ul>',
      '<p><strong>Emerald cut</strong></p>',
      '<p>A step cut inside a close pavé frame — the halo softens its hard corners and frames a long rectangle.</p>',
      '<ul><li>Carat: 1.15 CTW</li><li>Measurement: 7.2 x 4.8 mm centre, 1.1–1.3 mm accents</li><li>Diamonds: 19</li>',
      '<li>Metal Weight: 14K 0.7 g, 18K 0.8 g (without chain)</li></ul>',
      '<p><strong>Pear cut</strong></p>',
      '<p>The halo tapers with the stone rather than circling it, which keeps the point crisp.</p>',
      '<ul><li>Carat: 1.18 CTW</li><li>Measurement: 9.1 x 5.6 mm centre, 1.2–1.3 mm accents</li><li>Diamonds: 20</li>',
      '<li>Metal Weight: 14K 0.6 g, 18K 0.75 g (without chain)</li></ul>',
      '<p><strong>Marquise cut</strong></p>',
      '<p>An elongated eye of light: the halo widens the silhouette while the centre stone keeps its length.</p>',
      '<ul><li>Carat: 1.2 CTW</li><li>Measurement: 10.5 x 5.25 mm centre, 1.3 mm accents</li><li>Diamonds: 21</li>',
      '<li>Metal Weight: 14K 0.75 g, 18K 0.85 g (without chain)</li></ul>',
      '<p><strong>Heart cut</strong></p>',
      '<p>Pavé follows the heart all the way round, including into the cleft, so the shape still reads clearly at this size.</p>',
      '<ul><li>Carat: 1.17 CTW</li><li>Measurement: 6.5 mm centre, 1–1.3 mm accents</li><li>Diamonds: 19</li>',
      '<li>Metal Weight: 14K 0.6 g, 18K 0.75 g (without chain)</li></ul>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Chain Length: 18 in — other lengths on request</li>',
      '<li>Style: Halo Necklace</li>',
      '</ul>',
    ].join(''),
  },
  {
    // The claw-set solitaire on a cable chain with bezel-set stations, AJNT59–64. Two carat tiers
    // (1.09 and 2.09 CTW), so the title carries no CTW. Same 300-variant problem as the halo, so the
    // Length option is pinned to 18 in. Not to be confused with the AJPD solitaire *pendants*, which
    // hang from a bale and have no stations.
    id: 'solitaire-station-necklace',
    option: 'Shape',
    fixed: { Length: '18 in' },
    keep: { sku: 'AJNT60', shape: 'Round' },
    donors: [
      { sku: 'AJNT59', shape: 'Oval' },
      { sku: 'AJNT64', shape: 'Emerald' },
      { sku: 'AJNT62', shape: 'Asscher' },
      { sku: 'AJNT63', shape: 'Marquise' },
      { sku: 'AJNT61', shape: 'Heart' },
    ],
    title: 'Solitaire Lab-Grown Diamond Necklace',
    handle: 'lab-grown-diamond-solitaire-necklace',
    descriptionHtml: [
      '<p><strong>Description</strong></p>',
      '<p>A lab-grown diamond claw-set at the centre of a fine cable chain, with small bezel-set diamonds',
      ' spaced along its length. Choose the centre stone below — the chain, the stations and the setting',
      ' are the same on every shape.</p>',
      '<p>The stations carry the sparkle out along the chain, so the necklace still catches the light',
      ' when the centre stone turns.</p>',
      '<p><strong>Round brilliant — 2.09 CTW</strong></p>',
      '<p>The most forgiving of all the cuts — it returns light from every angle. A two carat centre is',
      ' substantial without being showy.</p>',
      '<p><strong>Oval cut — 1.09 CTW</strong></p>',
      '<p>Set east–west, lying along the collarbone rather than pointing down it. It reads wider and',
      ' lighter than the same stone set upright. 8.1 x 5.5 mm centre.</p>',
      '<p><strong>Emerald cut — 1.09 CTW</strong></p>',
      '<p>Set east–west, its long step facets running across the collarbone. Clarity shows in a step cut',
      ' in a way it never does in a brilliant, which is the point of choosing one. 7.2 x 4.8 mm centre.</p>',
      '<p><strong>Asscher cut — 2.09 CTW</strong></p>',
      '<p>A square step cut: concentric facets that give long flashes of light rather than scatter. Deco in',
      ' origin and quietly architectural.</p>',
      '<p><strong>Marquise cut — 2.09 CTW</strong></p>',
      '<p>Set east–west, the marquise spans the hollow of the throat. Two carats in a marquise looks larger',
      ' than two carats in a round — the shape spreads its weight across the surface.</p>',
      '<p><strong>Heart cut — 2.09 CTW</strong></p>',
      '<p>A heart only works at scale, and two carats is where the outline reads clearly from across a room.',
      ' Cut so the cleft stays crisp and the lobes stay even.</p>',
      '<p><strong>Every shape</strong></p>',
      '<ul>',
      '<li>Color: E-F</li>',
      '<li>Clarity: VVS-VS</li>',
      '<li>Metal: 925 Sterling Silver, 10K, 14K &amp; 18K Gold</li>',
      '<li>Chain Length: 18 in — other lengths on request</li>',
      '<li>Style: Solitaire Necklace</li>',
      '</ul>',
    ].join(''),
  },
];

// ---------- arguments ----------

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const keepDonors = args.includes('--keep-donors');
const onlyGroup = (args.find((a) => a.startsWith('--group=')) || '').split('=')[1] || null;

const cfg = config();
const log = (...m) => console.log(...m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- reading the store ----------

const PRODUCT_FIELDS = `
  id handle title status descriptionHtml tags vendor productType
  options { id name position optionValues { id name } }
  media(first: 100) {
    nodes {
      id alt mediaContentType status
      ... on MediaImage { image { url width height } }
    }
  }
  variants(first: 100) {
    nodes {
      id title sku price compareAtPrice taxable barcode inventoryPolicy
      selectedOptions { name value }
      media(first: 1) { nodes { id alt } }
      inventoryItem {
        tracked requiresShipping
        measurement { weight { value unit } }
      }
    }
  }
  collections(first: 50) { nodes { id handle title ruleSet { rules { column } } } }
`;

// The style code is the SKU prefix, which is also in every photo's filename, so a plain product
// search finds it whichever field Shopify happens to index.
// `exclude` is the keeper, when we are resolving a donor. Once a donor has been folded in, its
// SKUs live on the keeper too, so a bare search matches both products and every completed group
// would look ambiguous on a re-run. Dropping the keeper from the candidates leaves the donor's own
// product, which is the one we need to archive and copy photos from.
async function productBySkuPrefix(prefix, exclude) {
  const data = await gql(
    cfg,
    `query($q: String!) { products(first: 20, query: $q) { nodes { ${PRODUCT_FIELDS} } } }`,
    { q: prefix }
  );
  let matches = data.products.nodes.filter((p) =>
    p.variants.nodes.some((v) => (v.sku || '').toUpperCase().startsWith(prefix.toUpperCase()))
  );
  if (matches.length === 0) throw new Error(`No product has a variant whose SKU starts with "${prefix}".`);
  if (exclude && matches.length > 1) {
    const withoutKeeper = matches.filter((p) => p.id !== exclude.id);
    if (withoutKeeper.length) matches = withoutKeeper;
  }
  if (matches.length > 1) {
    throw new Error(
      `"${prefix}" matches more than one product (${matches.map((p) => p.handle).join(', ')}); ` +
        'merge those by hand or make the SKU prefixes distinct.'
    );
  }
  return matches[0];
}

// ---------- the pieces of a merge ----------

const optionValues = (product, name) => {
  const option = product.options.find((o) => o.name.toLowerCase() === name.toLowerCase());
  return option ? option.optionValues.map((v) => v.name) : null;
};

// `fixed` options (a merge's { Length: '18 in' }) are pinned to one value and dropped, so they are
// never the material option either.
const materialOption = (product, shapeOptionName, fixed = {}) => {
  const skip = [shapeOptionName, ...Object.keys(fixed)].map((n) => n.toLowerCase());
  return product.options.find((o) => !skip.includes(o.name.toLowerCase()));
};

// True when a variant carries the pinned value of every `fixed` option the product still has.
const matchesFixed = (variant, fixed = {}) =>
  Object.entries(fixed).every(([name, value]) => {
    const option = variant.selectedOptions.find((o) => o.name.toLowerCase() === name.toLowerCase());
    return !option || option.value === value;
  });

// "#Jewelry material_Gold" -> "#Jewelry material_Pear Gold". The group name is only ever compared
// to itself (product-metal-media.js matches a variant's photo group against each photo's), so the
// shape can be folded into it freely; what matters is that cushion and pear end up in different
// groups. Media with no "#" group is left alone — the theme never hides those.
function scopedAlt(alt, shape) {
  const text = (alt || '').trim();
  const match = text.match(/^#([^_]+)_(.*)$/);
  if (!match) return null;
  const [, prefix, rest] = match;
  if (rest.toLowerCase().startsWith(`${shape.toLowerCase()} `)) return text; // already scoped
  return `#${prefix}_${shape} ${rest}`;
}

function describeProduct(product) {
  return `${product.handle} ("${product.title}", ${product.status}, ${product.variants.nodes.length} variants, ${product.media.nodes.length} photos)`;
}

// Everything a merge would change, worked out before anything is written.
function planMerge(merge, keeper, donors) {
  const shapeName = merge.option;
  const fixed = merge.fixed || {};
  const keeperMaterial = materialOption(keeper, shapeName, fixed);
  if (!keeperMaterial) throw new Error(`${keeper.handle} has no option other than "${shapeName}".`);

  const problems = [];
  const ungrouped = [];

  for (const product of [keeper, ...donors.map((d) => d.product)]) {
    const material = materialOption(product, shapeName, fixed);
    if (!material) {
      problems.push(`${product.handle} has no material option`);
      continue;
    }
    if (material.name !== keeperMaterial.name) {
      problems.push(
        `${product.handle} calls its material option "${material.name}" but ${keeper.handle} calls it "${keeperMaterial.name}"`
      );
    }
    for (const m of product.media.nodes) {
      if (!scopedAlt(m.alt, 'x')) ungrouped.push(`${product.handle}: ${(m.image?.url || m.id).split('/').pop()}`);
    }
  }

  const existingShapes = optionValues(keeper, shapeName) || [];
  const newMedia = [];
  const newVariants = [];
  const tags = new Set(keeper.tags);
  const collectionsToJoin = [];
  const keeperSkus = new Set(keeper.variants.nodes.map((v) => v.sku));

  for (const donor of donors) {
    const { product, shape } = donor;
    for (const m of product.media.nodes) {
      if (m.mediaContentType !== 'IMAGE' || !m.image?.url) {
        problems.push(`${product.handle} has a ${m.mediaContentType} (${m.id}); only photos are copied`);
        continue;
      }
      newMedia.push({ donorMediaId: m.id, url: m.image.url, alt: scopedAlt(m.alt, shape) || m.alt, shape });
    }
    for (const v of product.variants.nodes) {
      if (!matchesFixed(v, fixed)) continue;
      const material = v.selectedOptions.find((o) => o.name === materialOption(product, shapeName, fixed).name);
      if (!material) {
        problems.push(`${product.handle} variant ${v.sku} has no ${keeperMaterial.name} value`);
        continue;
      }
      if (keeperSkus.has(v.sku)) continue; // already merged on an earlier run
      newVariants.push({
        shape,
        material: material.value,
        donorMediaId: v.media.nodes[0]?.id || null,
        price: v.price,
        compareAtPrice: v.compareAtPrice,
        taxable: v.taxable,
        barcode: v.barcode,
        inventoryPolicy: v.inventoryPolicy,
        sku: v.sku,
        tracked: v.inventoryItem?.tracked ?? false,
        requiresShipping: v.inventoryItem?.requiresShipping ?? true,
        weight: v.inventoryItem?.measurement?.weight || null,
      });
      if (!optionValues(keeper, keeperMaterial.name).includes(material.value)) {
        problems.push(
          `${product.handle} has the ${keeperMaterial.name} "${material.value}", which ${keeper.handle} does not — it will be added`
        );
      }
    }
    for (const t of product.tags) tags.add(t);
    for (const c of product.collections.nodes) {
      const automated = Boolean(c.ruleSet);
      const alreadyIn = keeper.collections.nodes.some((k) => k.id === c.id);
      if (!automated && !alreadyIn) collectionsToJoin.push(c);
    }
  }

  const renames = [];
  if (merge.title && merge.title !== keeper.title) renames.push(['title', keeper.title, merge.title]);
  if (merge.handle && merge.handle !== keeper.handle) renames.push(['handle', keeper.handle, merge.handle]);
  if (merge.descriptionHtml && merge.descriptionHtml !== keeper.descriptionHtml)
    renames.push(['description', `${keeper.descriptionHtml.length} characters`, `${merge.descriptionHtml.length} characters`]);

  const redirects = donors.map((d) => [`/products/${d.product.handle}`, `/products/${merge.handle || keeper.handle}`]);
  if (merge.handle && merge.handle !== keeper.handle)
    redirects.unshift([`/products/${keeper.handle}`, `/products/${merge.handle}`]);

  // The keeper's own variants off the pinned value go, and then the pinned option itself.
  const fixedOptions = keeper.options.filter((o) => Object.keys(fixed).some((n) => n.toLowerCase() === o.name.toLowerCase()));
  const variantsToDrop = keeper.variants.nodes.filter((v) => !matchesFixed(v, fixed));
  for (const o of fixedOptions) {
    const want = Object.entries(fixed).find(([n]) => n.toLowerCase() === o.name.toLowerCase())[1];
    if (!o.optionValues.some((v) => v.name === want)) problems.push(`${keeper.handle} has no ${o.name} "${want}" to keep`);
  }

  return {
    shapeName,
    materialName: keeperMaterial.name,
    fixedOptions,
    variantsToDrop,
    needsShapeOption: !existingShapes.length,
    shapeValuesToAdd: [merge.keep.shape, ...donors.map((d) => d.shape)].filter(
      (s) => !existingShapes.includes(s)
    ),
    newMedia,
    newVariants,
    tags: [...tags],
    addedTags: [...tags].filter((t) => !keeper.tags.includes(t)),
    collectionsToJoin,
    renames,
    redirects,
    problems,
    ungrouped,
  };
}

// ---------- writing ----------

async function dropFixedOptions(keeper, plan) {
  if (plan.variantsToDrop.length) {
    await gql(
      cfg,
      `mutation($productId: ID!, $variantsIds: [ID!]!) {
        productVariantsBulkDelete(productId: $productId, variantsIds: $variantsIds) { userErrors { field message } }
      }`,
      { productId: keeper.id, variantsIds: plan.variantsToDrop.map((v) => v.id) },
      'productVariantsBulkDelete'
    );
  }
  if (plan.fixedOptions.length) {
    // Only one value is left on each, so POSITION has nothing to choose between — no variant is lost.
    await gql(
      cfg,
      `mutation($productId: ID!, $options: [ID!]!) {
        productOptionsDelete(productId: $productId, options: $options, strategy: POSITION) {
          deletedOptionsIds userErrors { field message }
        }
      }`,
      { productId: keeper.id, options: plan.fixedOptions.map((o) => o.id) },
      'productOptionsDelete'
    );
  }
}

async function addShapeOption(keeper, plan, shape) {
  const data = await gql(
    cfg,
    `mutation($productId: ID!, $options: [OptionCreateInput!]!) {
      productOptionsCreate(productId: $productId, options: $options, variantStrategy: LEAVE_AS_IS) {
        product { options { id name position optionValues { id name } } }
        userErrors { field message }
      }
    }`,
    {
      productId: keeper.id,
      options: [{ name: plan.shapeName, position: 1, values: [{ name: shape }] }],
    },
    'productOptionsCreate'
  );
  return data.productOptionsCreate.product.options;
}

async function addShapeValues(keeper, optionId, values) {
  await gql(
    cfg,
    `mutation($productId: ID!, $option: OptionUpdateInput!, $add: [OptionValueCreateInput!]) {
      productOptionUpdate(productId: $productId, option: $option, optionValuesToAdd: $add, variantStrategy: LEAVE_AS_IS) {
        userErrors { field message }
      }
    }`,
    { productId: keeper.id, option: { id: optionId }, add: values.map((name) => ({ name })) },
    'productOptionUpdate'
  );
}

async function copyMedia(keeper, newMedia) {
  const created = [];
  // Shopify caps a media batch; stay well under it and keep the submitted order so each new
  // photo can be matched back to the donor photo it came from.
  for (let i = 0; i < newMedia.length; i += 10) {
    const batch = newMedia.slice(i, i + 10);
    const data = await gql(
      cfg,
      `mutation($productId: ID!, $media: [CreateMediaInput!]!) {
        productCreateMedia(productId: $productId, media: $media) {
          media { ... on MediaImage { id status } }
          mediaUserErrors { field message }
          userErrors { field message }
        }
      }`,
      {
        productId: keeper.id,
        media: batch.map((m) => ({ originalSource: m.url, alt: m.alt, mediaContentType: 'IMAGE' })),
      },
      'productCreateMedia'
    );
    const errors = data.productCreateMedia.mediaUserErrors || [];
    if (errors.length) throw new Error(`productCreateMedia: ${errors.map((e) => e.message).join('; ')}`);
    const made = data.productCreateMedia.media;
    if (made.length !== batch.length)
      throw new Error(`Asked Shopify for ${batch.length} photos and got ${made.length} back.`);
    made.forEach((m, index) => created.push({ ...batch[index], newMediaId: m.id }));
  }
  return created;
}

// A copied photo is fetched and processed in the background; it cannot be attached to a variant
// until it is READY.
// Waits for copied photos to finish processing and reports the ones Shopify gave up on rather
// than throwing: a copy can fail just because the CDN read timed out, and the caller retries.
async function waitForMedia(ids) {
  const pending = new Set(ids);
  const failed = [];
  for (let attempt = 1; attempt <= 80 && pending.size; attempt++) {
    const data = await gql(
      cfg,
      `query($ids: [ID!]!) { nodes(ids: $ids) { ... on MediaImage { id status } } }`,
      { ids: [...pending] }
    );
    for (const node of data.nodes) {
      if (!node) continue;
      if (node.status === 'READY') pending.delete(node.id);
      if (node.status === 'FAILED') {
        pending.delete(node.id);
        failed.push(node.id);
      }
    }
    if (pending.size) await sleep(1500);
  }
  if (pending.size) throw new Error(`${pending.size} copied photo(s) were still processing after two minutes.`);
  return failed;
}

// Which of the planned copies are already on the keeper, so a re-run after a failure resumes
// instead of copying everything a second time. Shopify renames a copy ("AJLR301-2cts-Y1.png" ->
// "AJLR301-2cts-Y1_<uuid>.png"), so a photo is matched by its donor filename plus its alt group.
// Anything that failed to process is deleted here and copied again by the caller.
async function existingCopies(keeper, newMedia) {
  const data = await gql(
    cfg,
    `query($id: ID!) {
      product(id: $id) {
        media(first: 250) { nodes { id status alt ... on MediaImage { image { url } } } }
      }
    }`,
    { id: keeper.id }
  );
  const nodes = data.product.media.nodes;

  const broken = nodes.filter((n) => n.status === 'FAILED');
  if (broken.length) {
    await gql(
      cfg,
      `mutation($productId: ID!, $mediaIds: [ID!]!) {
        productDeleteMedia(productId: $productId, mediaIds: $mediaIds) {
          deletedMediaIds mediaUserErrors { field message } userErrors { field message }
        }
      }`,
      { productId: keeper.id, mediaIds: broken.map((n) => n.id) },
      'productDeleteMedia'
    );
  }

  const basename = (url) => (url || '').split('/').pop().split('?')[0].replace(/\.[a-z0-9]+$/i, '');
  const pool = nodes.filter((n) => n.status !== 'FAILED');
  const present = [];
  const todo = [];
  for (const m of newMedia) {
    const base = basename(m.url);
    const index = pool.findIndex((n) => {
      const name = basename(n.image?.url);
      return (n.alt || '').trim() === m.alt && (name === base || name.startsWith(`${base}_`));
    });
    if (index === -1) {
      todo.push(m);
    } else {
      present.push({ ...m, newMediaId: pool[index].id });
      pool.splice(index, 1);
    }
  }
  return { present, todo, removed: broken.length };
}

// Folds the keeper's own shape into its photo alt groups. Photos copied from a donor on an
// earlier run are already scoped to their own shape, and a photo still processing cannot be
// updated at all, so both are left alone — otherwise a re-run would stack one shape on another
// ("#Jewelry material_Round Cushion Gold") or fail outright.
async function rescopeExistingAlts(keeper, shape, donorShapes = []) {
  const files = [];
  for (const m of keeper.media.nodes) {
    if (m.status && m.status !== 'READY') continue;
    const text = (m.alt || '').trim();
    const match = text.match(/^#([^_]+)_(.*)$/);
    if (!match) continue;
    const rest = match[2].toLowerCase();
    if (donorShapes.some((s) => rest.startsWith(`${s.toLowerCase()} `))) continue;
    const next = scopedAlt(text, shape);
    if (next && next !== text) files.push({ id: m.id, alt: next });
  }
  if (!files.length) return 0;
  await gql(
    cfg,
    `mutation($files: [FileUpdateInput!]!) {
      fileUpdate(files: $files) { files { id } userErrors { field message } }
    }`,
    { files },
    'fileUpdate'
  );
  return files.length;
}

async function createVariants(keeper, plan, copied) {
  const byDonorMedia = new Map(copied.map((m) => [m.donorMediaId, m.newMediaId]));
  const variants = plan.newVariants.map((v) => {
    const input = {
      optionValues: [
        { optionName: plan.shapeName, name: v.shape },
        { optionName: plan.materialName, name: v.material },
      ],
      price: v.price,
      taxable: v.taxable,
      inventoryPolicy: v.inventoryPolicy,
      inventoryItem: {
        sku: v.sku,
        tracked: v.tracked,
        requiresShipping: v.requiresShipping,
      },
    };
    if (v.compareAtPrice) input.compareAtPrice = v.compareAtPrice;
    if (v.barcode) input.barcode = v.barcode;
    if (v.weight) input.inventoryItem.measurement = { weight: { value: v.weight.value, unit: v.weight.unit } };
    const mediaId = v.donorMediaId ? byDonorMedia.get(v.donorMediaId) : null;
    if (mediaId) input.mediaId = mediaId;
    return input;
  });

  const created = [];
  for (let i = 0; i < variants.length; i += 25) {
    const data = await gql(
      cfg,
      `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkCreate(productId: $productId, variants: $variants, strategy: REMOVE_STANDALONE_VARIANT) {
          productVariants { id title sku }
          userErrors { field message }
        }
      }`,
      { productId: keeper.id, variants: variants.slice(i, i + 25) },
      'productVariantsBulkCreate'
    );
    created.push(...data.productVariantsBulkCreate.productVariants);
  }
  return created;
}

async function updateKeeper(keeper, merge, plan) {
  const input = { id: keeper.id, tags: plan.tags };
  if (merge.title) input.title = merge.title;
  if (merge.handle) input.handle = merge.handle;
  if (merge.descriptionHtml) input.descriptionHtml = merge.descriptionHtml;
  await gql(
    cfg,
    `mutation($input: ProductUpdateInput!) {
      productUpdate(product: $input) { product { id handle title } userErrors { field message } }
    }`,
    { input },
    'productUpdate'
  );
}

async function joinCollections(keeper, collections) {
  for (const c of collections) {
    await gql(
      cfg,
      `mutation($id: ID!, $productIds: [ID!]!) {
        collectionAddProducts(id: $id, productIds: $productIds) { userErrors { field message } }
      }`,
      { id: c.id, productIds: [keeper.id] },
      'collectionAddProducts'
    );
  }
}

async function archive(product) {
  await gql(
    cfg,
    `mutation($input: ProductUpdateInput!) {
      productUpdate(product: $input) { product { id status } userErrors { field message } }
    }`,
    { input: { id: product.id, status: 'ARCHIVED' } },
    'productUpdate'
  );
}

async function createRedirect(path, target) {
  try {
    await gql(
      cfg,
      `mutation($redirect: UrlRedirectInput!) {
        urlRedirectCreate(urlRedirect: $redirect) { urlRedirect { id path target } userErrors { field message } }
      }`,
      { redirect: { path, target } },
      'urlRedirectCreate'
    );
    return 'created';
  } catch (error) {
    // A redirect for this path already exists, which is the state we wanted anyway.
    if (/already|taken|exists/i.test(error.message)) return 'already there';
    throw error;
  }
}

// ---------- run ----------

function backup(groups) {
  const dir = resolve(cfg.repoRoot, 'scripts/shopify/backups');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = resolve(dir, `merge-shape-products-${stamp}.json`);
  writeFileSync(file, JSON.stringify(groups, null, 2));
  return file;
}

async function main() {
  const wanted = onlyGroup ? MERGES.filter((m) => m.id === onlyGroup) : MERGES;
  if (!wanted.length) {
    log(`No merge group called "${onlyGroup}". Known groups: ${MERGES.map((m) => m.id).join(', ')}`);
    process.exit(1);
  }

  const groups = [];
  for (const merge of wanted) {
    const keeper = await productBySkuPrefix(merge.keep.sku);
    const donors = [];
    for (const d of merge.donors) donors.push({ ...d, product: await productBySkuPrefix(d.sku, keeper) });
    groups.push({ merge, keeper, donors, plan: planMerge(merge, keeper, donors) });
  }

  for (const { merge, keeper, donors, plan } of groups) {
    log(`\n=== ${merge.id} ===`);
    log(`  keep   ${describeProduct(keeper)} as "${merge.keep.shape}"`);
    for (const d of donors) log(`  fold   ${describeProduct(d.product)} as "${d.shape}"`);
    log(`  option "${plan.shapeName}" ${plan.needsShapeOption ? 'to be created in position 1' : 'already exists'}` +
      (plan.shapeValuesToAdd.length ? `, values to add: ${plan.shapeValuesToAdd.join(', ')}` : ''));
    for (const o of plan.fixedOptions)
      log(`  option "${o.name}" removed from the keeper, keeping only "${merge.fixed[o.name]}" (${plan.variantsToDrop.length} variants deleted)`);
    log(`  photos ${plan.newMedia.length} copied across; all of the keeper's alt groups get "${merge.keep.shape} " folded in`);
    log(`  variants ${plan.newVariants.length} to create:`);
    for (const v of plan.newVariants) log(`           ${v.shape} / ${v.material.padEnd(20)} ${String(v.price).padStart(8)}  ${v.sku}`);
    if (plan.addedTags.length) log(`  tags   + ${plan.addedTags.join(', ')}`);
    for (const [field, from, to] of plan.renames) log(`  ${field.padEnd(6)} "${from}" -> "${to}"`);
    if (plan.collectionsToJoin.length)
      log(`  joins  ${plan.collectionsToJoin.map((c) => c.handle).join(', ')} (the tag-driven ones follow the tags)`);
    for (const [path, target] of plan.redirects) log(`  redirect ${path} -> ${target}`);
    log(`  donors ${keepDonors ? 'left Active (--keep-donors)' : 'set to ARCHIVED'}`);
    if (plan.ungrouped.length) {
      log(`  ! ${plan.ungrouped.length} photo(s) carry no "#..._..." media group, so they will show for every shape:`);
      for (const u of plan.ungrouped) log(`      ${u}`);
    }
    for (const p of plan.problems) log(`  ! ${p}`);
  }

  if (!apply) {
    log('\nPreview only — nothing was changed. Re-run with --apply to do the merge.');
    return;
  }

  log(`\nBefore-state written to ${backup(groups)}`);

  for (const { merge, keeper, donors, plan } of groups) {
    log(`\n=== applying ${merge.id} ===`);

    if (plan.fixedOptions.length || plan.variantsToDrop.length) {
      await dropFixedOptions(keeper, plan);
      log(`  deleted ${plan.variantsToDrop.length} variant(s) and the ${plan.fixedOptions.map((o) => `"${o.name}"`).join(', ')} option`);
    }

    let shapeOptionId = keeper.options.find((o) => o.name.toLowerCase() === plan.shapeName.toLowerCase())?.id;
    if (!shapeOptionId) {
      const options = await addShapeOption(keeper, plan, merge.keep.shape);
      shapeOptionId = options.find((o) => o.name.toLowerCase() === plan.shapeName.toLowerCase()).id;
      log(`  added the "${plan.shapeName}" option; every existing variant is now "${merge.keep.shape}"`);
    }

    const haveValues = optionValues(keeper, plan.shapeName) || [merge.keep.shape];
    const missing = donors.map((d) => d.shape).filter((s) => !haveValues.includes(s));
    if (missing.length) {
      await addShapeValues(keeper, shapeOptionId, missing);
      log(`  added the shape value(s) ${missing.join(', ')}`);
    }

    const rescoped = await rescopeExistingAlts(keeper, merge.keep.shape, donors.map((d) => d.shape));
    if (rescoped) log(`  rewrote ${rescoped} of the keeper's photo alt groups to "${merge.keep.shape} ..."`);

    let copied = [];
    if (plan.newMedia.length) {
      for (let attempt = 1; ; attempt++) {
        const { present, todo, removed } = await existingCopies(keeper, plan.newMedia);
        if (removed) log(`  removed ${removed} photo(s) Shopify could not process`);
        if (present.length && todo.length) log(`  ${present.length} photo(s) already copied across`);
        if (todo.length) {
          const made = await copyMedia(keeper, todo);
          log(`  copied ${made.length} photo(s) across; waiting for Shopify to process them`);
          present.push(...made);
        }
        const failed = await waitForMedia(present.map((m) => m.newMediaId));
        if (!failed.length) {
          copied = present;
          break;
        }
        if (attempt >= 3) {
          throw new Error(`${failed.length} photo(s) could not be copied after ${attempt} attempts.`);
        }
        log(`  ${failed.length} photo(s) failed to process; copying those again`);
      }
      log('  photos ready');
    }

    if (plan.newVariants.length) {
      const created = await createVariants(keeper, plan, copied);
      log(`  created ${created.length} variant(s)`);
    }

    await updateKeeper(keeper, merge, plan);
    log(`  updated the keeper's title, handle, description and tags`);

    if (plan.collectionsToJoin.length) {
      await joinCollections(keeper, plan.collectionsToJoin);
      log(`  added it to ${plan.collectionsToJoin.map((c) => c.handle).join(', ')}`);
    }

    for (const [path, target] of plan.redirects) {
      const how = await createRedirect(path, target);
      log(`  redirect ${path} -> ${target} (${how})`);
    }

    if (!keepDonors) {
      for (const d of donors) {
        await archive(d.product);
        log(`  archived ${d.product.handle}`);
      }
    }
  }

  log('\nDone. Open the keeper product on the storefront and check that picking a shape swaps the gallery.');
}

main().catch((error) => {
  console.error(`\nFailed: ${error.message}`);
  process.exit(1);
});
