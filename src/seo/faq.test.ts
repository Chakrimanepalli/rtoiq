import { describe, expect, it } from 'vitest';
import { buildFaqJsonLd, LANDING_FAQ } from './faq';

describe('buildFaqJsonLd', () => {
  it('emits valid FAQPage JSON-LD with every visible question', () => {
    const parsed = JSON.parse(buildFaqJsonLd());
    expect(parsed['@type']).toBe('FAQPage');
    expect(parsed.mainEntity).toHaveLength(LANDING_FAQ.length);
    expect(parsed.mainEntity[0]).toEqual({
      '@type': 'Question',
      name: LANDING_FAQ[0].question,
      acceptedAnswer: { '@type': 'Answer', text: LANDING_FAQ[0].answer },
    });
  });

  it('cannot break out of the script tag', () => {
    const out = buildFaqJsonLd([{ question: '</script><b>x', answer: 'a' }]);
    expect(out).not.toContain('</script>');
    expect(JSON.parse(out).mainEntity[0].name).toBe('</script><b>x');
  });
});
