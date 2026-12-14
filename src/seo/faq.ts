/**
 * Landing-page FAQ. Shown on the page AND emitted as FAQPage structured data,
 * so the two can never drift apart (Google requires structured data to match
 * visible content). Answers must stay truthful to what the product does.
 */
export interface FaqItem {
  question: string;
  answer: string;
}

export const LANDING_FAQ: FaqItem[] = [
  {
    question: 'What is RTO in e-commerce?',
    answer:
      'RTO (Return to Origin) is when a courier cannot deliver an order and ships it back to the seller. In India most RTO comes from cash-on-delivery (COD) orders that are refused, fake, or unreachable, and the seller pays forward and return shipping on every one.',
  },
  {
    question: 'How can I reduce RTO on COD orders?',
    answer:
      'Check each COD order before dispatch. RTOIQ flags buyers with past RTOs, phone numbers shared across many guest accounts, and pincodes with high courier RTO rates, then suggests an action: allow COD, confirm on WhatsApp, or ask for prepaid payment.',
  },
  {
    question: 'How does RTOIQ calculate the RTO risk score?',
    answer:
      'Every 0-100 score is broken into plain reasons from your own order history, such as prior returns by the same phone, shared addresses, and the delivery failure rate of the pincode. Pincode rates are only used once a zone has 30 or more orders.',
  },
  {
    question: 'Does RTOIQ work with Shopify and WooCommerce?',
    answer:
      'Yes. Upload an order CSV exported from any store, or connect Shopify, WooCommerce, Shiprocket and Delhivery. Developers can also call a pre-dispatch risk API, described on the developer page.',
  },
  {
    question: 'Is RTOIQ free to try?',
    answer:
      'Yes. RTOIQ is free during the beta. You can explore the workspace with built-in sample orders without signing in. Sign in to upload and save orders; during the beta, please use sample or anonymised order data.',
  },
];

export function buildFaqJsonLd(items: FaqItem[] = LANDING_FAQ): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  };
  // Escape "<" so the JSON can never close the surrounding <script> tag.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
