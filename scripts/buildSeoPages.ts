// Generates static SEO guide pages + sitemap into public/ before `vite build`.
// Run: npx tsx scripts/buildSeoPages.ts   (also runs automatically in `npm run build`)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GUIDES } from '../src/seo/guides.ts';
import { DEVELOPER_PAGE } from '../src/seo/developers.ts';
import { renderGuidePage, renderGuidesIndex, renderSitemap } from '../src/seo/renderGuide.ts';

const publicDir = join(process.cwd(), 'public');
mkdirSync(publicDir, { recursive: true });

// Served as /<slug> thanks to "cleanUrls": true in vercel.json.
for (const guide of GUIDES) {
  writeFileSync(join(publicDir, `${guide.slug}.html`), renderGuidePage(guide));
}
writeFileSync(join(publicDir, 'guides.html'), renderGuidesIndex());
writeFileSync(join(publicDir, 'developers.html'), renderGuidePage(DEVELOPER_PAGE));
writeFileSync(join(publicDir, 'sitemap.xml'), renderSitemap());

console.log(`SEO pages: ${GUIDES.length} guides + /guides index + /developers + sitemap.xml`);
