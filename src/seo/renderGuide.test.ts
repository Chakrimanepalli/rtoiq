import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GUIDES, SITE_URL } from './guides';
import { escapeHtml, renderGuidePage, renderGuidesIndex, renderSitemap } from './renderGuide';

function jsonLdBlocks(html: string): unknown[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) =>
    JSON.parse(m[1])
  );
}

describe('SEO guide pages', () => {
  it('have unique slugs and titles with search-friendly lengths', () => {
    expect(new Set(GUIDES.map((g) => g.slug)).size).toBe(GUIDES.length);
    expect(new Set(GUIDES.map((g) => g.title)).size).toBe(GUIDES.length);
    for (const g of GUIDES) {
      expect(g.slug).toMatch(/^[a-z0-9-]+$/);
      expect(g.title.length).toBeLessThanOrEqual(70);
      expect(g.description.length).toBeGreaterThanOrEqual(110);
      expect(g.description.length).toBeLessThanOrEqual(200);
    }
  });

  it.each(GUIDES)('renders $slug with canonical, one h1, and valid structured data', (guide) => {
    const html = renderGuidePage(guide);
    expect(html).toContain(`<link rel="canonical" href="${SITE_URL}/${guide.slug}" />`);
    expect(html).toContain('<meta name="robots" content="index, follow');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    const types = jsonLdBlocks(html).map((d) => (d as { '@type': string })['@type']);
    expect(types).toEqual(['Article', 'BreadcrumbList']);
    // Links to every other guide
    for (const other of GUIDES.filter((g) => g.slug !== guide.slug)) {
      expect(html).toContain(`href="/${other.slug}"`);
    }
  });

  it('escapes HTML in content', () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
    const html = renderGuidePage({ ...GUIDES[0], h1: '</script><img src=x>' });
    expect(html).not.toContain('<img src=x>');
    expect(jsonLdBlocks(html)).toHaveLength(2);
  });

  it('index page links to all guides', () => {
    const html = renderGuidesIndex();
    for (const g of GUIDES) expect(html).toContain(`href="/${g.slug}"`);
    expect(jsonLdBlocks(html)).toHaveLength(1);
  });

  it('sitemap lists home, guides index and every guide on the www host', () => {
    const xml = renderSitemap();
    expect(xml).toContain(`<loc>${SITE_URL}/</loc>`);
    expect(xml).toContain(`<loc>${SITE_URL}/guides</loc>`);
    for (const g of GUIDES) expect(xml).toContain(`<loc>${SITE_URL}/${g.slug}</loc>`);
    expect(xml).not.toContain('https://rtoiq.com');
  });

  it('committed files in public/ are up to date (run `npm run build:seo` if this fails)', () => {
    const pub = join(process.cwd(), 'public');
    // Ignore CRLF vs LF (git on Windows may convert line endings on checkout).
    const read = (name: string) => readFileSync(join(pub, name), 'utf8').replace(/\r\n/g, '\n');
    for (const g of GUIDES) {
      expect(read(`${g.slug}.html`)).toBe(renderGuidePage(g));
    }
    expect(read('guides.html')).toBe(renderGuidesIndex());
    expect(read('sitemap.xml')).toBe(renderSitemap());
  });
});
