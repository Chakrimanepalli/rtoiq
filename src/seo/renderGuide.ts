import { GUIDES, SITE_URL, type Guide, type GuideBlock } from './guides';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** JSON for a <script type="application/ld+json"> block, safe against "</script>". */
function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

const STYLE = `
*{box-sizing:border-box}
body{margin:0;font-family:"DM Sans",system-ui,-apple-system,"Segoe UI",sans-serif;color:#0F172A;background:#FAFAFA;line-height:1.7}
a{color:#00874E}
header,footer{border-bottom:1px solid #E5E5E5;background:#fff}
footer{border-top:1px solid #E5E5E5;border-bottom:0;margin-top:48px}
.wrap{max-width:760px;margin:0 auto;padding:0 20px}
.bar{display:flex;justify-content:space-between;align-items:center;height:60px}
.brand{font-weight:700;font-size:18px;color:#09090B;text-decoration:none}
.btn{display:inline-block;background:#00874E;color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px}
.btn:hover{background:#006F40}
nav.crumbs{font-size:13px;color:#525252;margin:28px 0 8px}
h1{font-size:clamp(28px,4vw,40px);line-height:1.15;margin:8px 0 12px}
h2{font-size:22px;margin:36px 0 8px}
h3{font-size:18px;margin:24px 0 6px}
.meta{font-size:13px;color:#737373}
.intro{font-size:18px;color:#404040}
.cta{margin:40px 0;padding:24px;border:1px solid #E5E5E5;border-radius:12px;background:#fff}
.related a{display:block;margin:6px 0}
.cards a{display:block;padding:18px;margin:12px 0;border:1px solid #E5E5E5;border-radius:12px;background:#fff;text-decoration:none;color:#0F172A}
.cards a strong{display:block;color:#00874E;margin-bottom:4px}
footer p{font-size:13px;color:#737373}
@media (prefers-color-scheme:dark){body{background:#09090B;color:#FAFAFA}header,footer,.cta,.cards a{background:#111113;border-color:#262626}.brand,.cards a{color:#FAFAFA}.intro{color:#D4D4D4}nav.crumbs,.meta,footer p{color:#A3A3A3}}
`;

function renderBlock(block: GuideBlock): string {
  switch (block.type) {
    case 'p':
      return `<p>${escapeHtml(block.text)}</p>`;
    case 'h3':
      return `<h3>${escapeHtml(block.text)}</h3>`;
    case 'ul':
    case 'ol':
      return `<${block.type}>${block.items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</${block.type}>`;
  }
}

interface ShellInput {
  path: string; // "/reduce-rto"
  title: string;
  description: string;
  ogType: 'article' | 'website';
  body: string;
  structuredData: unknown[];
}

function renderShell(input: ShellInput): string {
  const url = `${SITE_URL}${input.path}`;
  const ld = input.structuredData
    .map((d) => `<script type="application/ld+json">${jsonLd(d)}</script>`)
    .join('\n    ');
  return `<!doctype html>
<html lang="en-IN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(input.title)}</title>
    <meta name="description" content="${escapeHtml(input.description)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${url}" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <meta property="og:site_name" content="RTOIQ" />
    <meta property="og:locale" content="en_IN" />
    <meta property="og:type" content="${input.ogType}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${escapeHtml(input.title)}" />
    <meta property="og:description" content="${escapeHtml(input.description)}" />
    <meta property="og:image" content="${SITE_URL}/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="theme-color" content="#0D1821" />
    <style>${STYLE.trim()}</style>
    ${ld}
  </head>
  <body>
    <header><div class="wrap bar"><a class="brand" href="/">RTOIQ</a><a class="btn" href="/">Try RTOIQ free</a></div></header>
    <main class="wrap">
${input.body}
    </main>
    <footer><div class="wrap"><p><a href="/">RTOIQ</a> · <a href="/guides">RTO guides</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/contact">Contact</a></p></div></footer>
  </body>
</html>
`;
}

export function guidePath(guide: Guide): string {
  return `/${guide.slug}`;
}

export function renderGuidePage(guide: Guide, all: Guide[] = GUIDES): string {
  const path = guidePath(guide);
  const url = `${SITE_URL}${path}`;
  const sections = guide.sections
    .map((s) => `      <h2>${escapeHtml(s.heading)}</h2>\n      ${s.blocks.map(renderBlock).join('\n      ')}`)
    .join('\n');
  const related = all
    .filter((g) => g.slug !== guide.slug)
    .map((g) => `<a href="${guidePath(g)}">${escapeHtml(g.h1)}</a>`)
    .join('');

  const body = `      <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/guides">Guides</a> › ${escapeHtml(guide.h1)}</nav>
      <article>
      <h1>${escapeHtml(guide.h1)}</h1>
      <p class="meta">Updated <time datetime="${guide.updated}">${guide.updated}</time> · RTOIQ</p>
      <p class="intro">${escapeHtml(guide.intro)}</p>
${sections}
      </article>
      <div class="cta"><h2 style="margin-top:0">Check your COD orders for RTO risk</h2><p>Upload an order CSV or try the sample data. RTOIQ flags repeat returners, shared phone numbers and high-RTO pincodes before you ship.</p><a class="btn" href="/">Open the free workspace</a></div>
      <section class="related"><h2>More RTO guides</h2>${related}</section>`;

  return renderShell({
    path,
    title: guide.title,
    description: guide.description,
    ogType: 'article',
    body,
    structuredData: [
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: guide.h1,
        description: guide.description,
        datePublished: guide.updated,
        dateModified: guide.updated,
        inLanguage: 'en-IN',
        mainEntityOfPage: url,
        author: { '@type': 'Organization', name: 'RTOIQ', url: `${SITE_URL}/` },
        publisher: { '@type': 'Organization', name: 'RTOIQ', url: `${SITE_URL}/` },
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
          { '@type': 'ListItem', position: 2, name: 'Guides', item: `${SITE_URL}/guides` },
          { '@type': 'ListItem', position: 3, name: guide.h1, item: url },
        ],
      },
    ],
  });
}

export function renderGuidesIndex(all: Guide[] = GUIDES): string {
  const cards = all
    .map(
      (g) =>
        `<a href="${guidePath(g)}"><strong>${escapeHtml(g.h1)}</strong>${escapeHtml(g.description)}</a>`
    )
    .join('\n      ');
  const body = `      <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › Guides</nav>
      <h1>RTO guides for Indian D2C sellers</h1>
      <p class="intro">Practical guides to reduce RTO (Return to Origin) on cash-on-delivery orders, for Shopify, WooCommerce and any online store.</p>
      <div class="cards">
      ${cards}
      </div>`;
  return renderShell({
    path: '/guides',
    title: 'RTO Guides: Reduce Return to Origin on COD Orders | RTOIQ',
    description:
      'Free guides for Indian online sellers on RTO (Return to Origin): what it is, how to reduce RTO on COD orders, and setup for Shopify and WooCommerce.',
    ogType: 'website',
    body,
    structuredData: [
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: 'RTO guides for Indian D2C sellers',
        url: `${SITE_URL}/guides`,
        hasPart: all.map((g) => ({ '@type': 'Article', headline: g.h1, url: `${SITE_URL}${guidePath(g)}` })),
      },
    ],
  });
}

const STATIC_ROUTES: Array<{ path: string; changefreq: string; priority: string }> = [
  { path: '/', changefreq: 'weekly', priority: '1.0' },
  { path: '/guides', changefreq: 'weekly', priority: '0.8' },
  { path: '/privacy', changefreq: 'monthly', priority: '0.4' },
  { path: '/terms', changefreq: 'monthly', priority: '0.4' },
  { path: '/refund-policy', changefreq: 'monthly', priority: '0.4' },
  { path: '/security', changefreq: 'monthly', priority: '0.4' },
  { path: '/dpa', changefreq: 'monthly', priority: '0.3' },
  { path: '/contact', changefreq: 'monthly', priority: '0.4' },
  { path: '/developers', changefreq: 'monthly', priority: '0.5' },
];

export function renderSitemap(all: Guide[] = GUIDES, lastmod = '2026-11-29'): string {
  const entries = [
    ...STATIC_ROUTES.map((r) => ({ ...r, lastmod })),
    ...all.map((g) => ({ path: guidePath(g), changefreq: 'monthly', priority: '0.8', lastmod: g.updated })),
  ];
  const urls = entries
    .map(
      (e) =>
        `  <url>\n    <loc>${SITE_URL}${e.path === '/' ? '/' : e.path}</loc>\n    <lastmod>${e.lastmod}</lastmod>\n    <changefreq>${e.changefreq}</changefreq>\n    <priority>${e.priority}</priority>\n  </url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
