/**
 * SEO guide pages. Rendered to static HTML at build time by
 * scripts/buildSeoPages.ts (no JavaScript needed for Google to read them).
 *
 * Keep every claim truthful: describe general practice, and only describe
 * RTOIQ features that exist in the product.
 */

export type GuideBlock =
  | { type: 'p'; text: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'h3'; text: string };

export interface GuideSection {
  heading: string;
  blocks: GuideBlock[];
}

export interface Guide {
  slug: string; // URL path without leading slash
  title: string; // <title>, ~60 chars
  h1: string;
  description: string; // meta description, ~155 chars
  intro: string;
  updated: string; // ISO date
  sections: GuideSection[];
}

export const SITE_URL = 'https://www.rtoiq.com';

export const GUIDES: Guide[] = [
  {
    slug: 'reduce-rto',
    title: 'How to Reduce RTO on COD Orders: 9 Checks Before Dispatch',
    h1: 'How to reduce RTO on COD orders: 9 checks before dispatch',
    description:
      'A practical checklist for Indian D2C sellers to reduce RTO (Return to Origin) on cash-on-delivery orders: buyer history, phone rings, pincode risk, WhatsApp confirmation and prepaid nudges.',
    intro:
      'Every RTO costs you twice: forward shipping to the buyer and return shipping back to your warehouse, plus packaging, blocked stock and sometimes damaged goods. Most of that loss comes from cash-on-delivery orders that never should have been shipped as they were. These nine checks, done before the parcel leaves, catch the riskiest orders while you can still act.',
    updated: '2026-11-29',
    sections: [
      {
        heading: '1. Check the buyer’s past RTOs',
        blocks: [
          {
            type: 'p',
            text: 'The strongest single signal is history. A buyer who refused COD parcels before is far more likely to refuse again. Look up the phone number and email across all past orders, not only the customer account, because many repeat refusers check out as guests.',
          },
        ],
      },
      {
        heading: '2. Look for one phone number behind many accounts',
        blocks: [
          {
            type: 'p',
            text: 'When the same phone number appears on several guest customers or different names, it often means someone is placing orders they do not intend to accept. Normalise numbers first (strip +91, spaces and leading zeros) so 98xxxxxx01 and +91 98xxxxxx01 are treated as the same person.',
          },
        ],
      },
      {
        heading: '3. Match repeated addresses',
        blocks: [
          {
            type: 'p',
            text: 'Addresses are written in many ways. Normalise case, punctuation and common abbreviations, then group orders by address. A single address with many failed COD deliveries deserves a confirmation call or a prepaid request.',
          },
        ],
      },
      {
        heading: '4. Know your high-RTO pincodes, but only with enough data',
        blocks: [
          {
            type: 'p',
            text: 'Some delivery zones fail far more often than others because of courier coverage, address quality or buyer behaviour. Calculate the RTO rate per pincode from your own shipments, and only trust it once a pincode has a meaningful number of orders. A pincode with 2 orders and 1 RTO is noise, not a 50% risk zone.',
          },
          {
            type: 'p',
            text: 'Keep courier delivery failures separate from size or quality returns. A buyer returning the wrong size is not the same problem as an undeliverable address.',
          },
        ],
      },
      {
        heading: '5. Treat high-value COD orders with extra care',
        blocks: [
          {
            type: 'p',
            text: 'The loss on a refused ₹4,000 order is much bigger than on a ₹400 one. Set a value threshold above which every first-time COD order is confirmed before dispatch.',
          },
        ],
      },
      {
        heading: '6. Confirm risky orders on WhatsApp',
        blocks: [
          {
            type: 'p',
            text: 'A short confirmation message ("Your order of ₹1,499 will arrive on Thursday, please reply YES to confirm") filters out many accidental, impulsive and fake orders. Orders that are not confirmed within a set time can be held or cancelled before you pay for shipping.',
          },
        ],
      },
      {
        heading: '7. Nudge risky buyers to prepaid',
        blocks: [
          {
            type: 'p',
            text: 'For the highest-risk orders, send a UPI or card payment link instead of shipping COD. Even a small prepaid discount or a partial advance changes buyer commitment. Buyers who pay upfront rarely refuse delivery.',
          },
        ],
      },
      {
        heading: '8. Fix address quality before handover',
        blocks: [
          {
            type: 'p',
            text: 'Incomplete addresses (no house number, no landmark, wrong pincode) cause courier failures that look like refusals. Validate that the pincode matches the city and ask the buyer to complete the address when key parts are missing.',
          },
        ],
      },
      {
        heading: '9. Measure RTO weekly and act on the reasons',
        blocks: [
          {
            type: 'p',
            text: 'Track RTO rate overall, for COD vs prepaid, per pincode and per product. When a rule (for example "confirm all COD orders above ₹2,500 in high-RTO pincodes") lowers RTO without hurting conversion, keep it. When it does not, change it.',
          },
        ],
      },
      {
        heading: 'How RTOIQ automates these checks',
        blocks: [
          {
            type: 'p',
            text: 'RTOIQ runs checks 1 to 5 on your own order data and gives each order a 0–100 risk score broken down into plain reasons. It then suggests an action: allow COD, confirm on WhatsApp, or require prepaid. You can export WhatsApp confirmation lists and pincode COD blocklists, or call the pre-dispatch API.',
          },
          {
            type: 'ul',
            items: [
              'Upload an order CSV from any store, or connect Shopify, WooCommerce, Shiprocket and Delhivery webhooks.',
              'Phone numbers and addresses are normalised automatically to catch repeat returners.',
              'Pincode risk is only used once a zone has 30 or more orders.',
              'Free to try with built-in sample orders, no sign-in needed to explore.',
            ],
          },
        ],
      },
    ],
  },
  {
    slug: 'what-is-rto',
    title: 'What Is RTO in E-commerce? Meaning, Causes and Cost',
    h1: 'What is RTO in e-commerce? Meaning, causes and cost',
    description:
      'RTO (Return to Origin) explained for Indian online sellers: what it means, why COD orders cause most RTO, how much it costs you and how to reduce it.',
    intro:
      'In e-commerce, RTO stands for Return to Origin. It happens when a courier cannot deliver a parcel to the buyer and ships it back to the seller’s warehouse. It is different from a customer return, and for Indian online sellers it is one of the biggest hidden costs of selling with cash on delivery.',
    updated: '2026-11-29',
    sections: [
      {
        heading: 'RTO meaning in simple words',
        blocks: [
          {
            type: 'p',
            text: 'An order is marked RTO when delivery fails and the parcel travels back to where it started (the origin). The buyer never receives it and you never get paid for it, but you still pay for shipping both ways.',
          },
        ],
      },
      {
        heading: 'RTO vs customer return',
        blocks: [
          {
            type: 'ul',
            items: [
              'RTO: the buyer never accepted the parcel. Delivery failed or was refused.',
              'Customer return (RVP): the buyer received the parcel, then sent it back, for example for size or quality.',
            ],
          },
          {
            type: 'p',
            text: 'They have different causes and different fixes, so track them separately.',
          },
        ],
      },
      {
        heading: 'Common causes of RTO',
        blocks: [
          {
            type: 'ul',
            items: [
              'Buyer refuses a cash-on-delivery parcel (changed mind, ordered on impulse, found it cheaper elsewhere).',
              'Fake or prank COD orders, often from numbers used across several accounts.',
              'Buyer not reachable or not available on delivery attempts.',
              'Incomplete or wrong address or pincode.',
              'Long delivery times that give the buyer time to cancel.',
              'Courier coverage problems in some delivery zones.',
            ],
          },
        ],
      },
      {
        heading: 'Why COD orders cause most RTO',
        blocks: [
          {
            type: 'p',
            text: 'With cash on delivery the buyer has paid nothing, so refusing the parcel costs them nothing. Prepaid buyers have already committed money and rarely refuse. That is why sellers with a high share of COD orders usually see much higher RTO than prepaid-heavy stores.',
          },
        ],
      },
      {
        heading: 'How much does RTO cost?',
        blocks: [
          {
            type: 'p',
            text: 'For every RTO you typically lose:',
          },
          {
            type: 'ul',
            items: [
              'Forward shipping charges.',
              'Return (RTO) shipping charges.',
              'COD handling fees, if your courier charges them.',
              'Packaging and labour.',
              'Stock that is blocked in transit for days, and sometimes damaged on the way back.',
            ],
          },
          {
            type: 'p',
            text: 'Add these up for a month and compare with your margin per order. For many D2C brands, cutting RTO is the fastest way to improve profit without spending more on ads.',
          },
        ],
      },
      {
        heading: 'How to calculate your RTO rate',
        blocks: [
          {
            type: 'p',
            text: 'RTO rate = (number of RTO orders ÷ number of shipped orders) × 100. Calculate it separately for COD and prepaid, and per pincode, to see where the losses come from.',
          },
        ],
      },
      {
        heading: 'How to reduce RTO',
        blocks: [
          {
            type: 'p',
            text: 'The most effective approach is to check every COD order before dispatch: look at the buyer’s history, catch phone numbers shared across accounts, know your high-RTO pincodes, confirm risky orders on WhatsApp and nudge the riskiest buyers to prepaid. Our step-by-step checklist covers each of these.',
          },
        ],
      },
    ],
  },
  {
    slug: 'shopify-rto',
    title: 'Reduce RTO on Shopify: COD Verification Guide for India',
    h1: 'How to reduce RTO on Shopify: a COD verification guide',
    description:
      'Reduce RTO on your Shopify store in India: find risky COD orders, verify on WhatsApp, nudge buyers to prepaid and block high-RTO pincodes, using your own order data.',
    intro:
      'Shopify makes it easy to offer cash on delivery in India, but it does not tell you which COD orders are likely to come back. This guide shows how Shopify sellers can find risky COD orders before fulfilment and cut RTO without turning off COD for everyone.',
    updated: '2026-11-29',
    sections: [
      {
        heading: 'Step 1: Export your Shopify orders',
        blocks: [
          {
            type: 'p',
            text: 'In Shopify admin go to Orders, select a date range that covers a few months, and export as CSV. Include fulfilment and payment status so you can see which COD orders were delivered and which came back.',
          },
        ],
      },
      {
        heading: 'Step 2: Find your repeat refusers',
        blocks: [
          {
            type: 'p',
            text: 'Group orders by normalised phone number and address. Buyers who refused COD before, and numbers used across several guest checkouts, are your highest-risk segment. These are the orders to verify or move to prepaid.',
          },
        ],
      },
      {
        heading: 'Step 3: Identify high-RTO pincodes',
        blocks: [
          {
            type: 'p',
            text: 'Calculate RTO rate per pincode from your shipped orders, and only act on pincodes with enough orders to be meaningful. Instead of disabling COD for whole states, require prepaid or confirmation only in the zones that actually fail.',
          },
        ],
      },
      {
        heading: 'Step 4: Verify risky COD orders before fulfilment',
        blocks: [
          {
            type: 'ul',
            items: [
              'Hold risky orders as unfulfilled.',
              'Send a WhatsApp confirmation with order value and expected delivery date.',
              'Fulfil when the buyer confirms, cancel if there is no reply within your time limit.',
            ],
          },
        ],
      },
      {
        heading: 'Step 5: Offer a prepaid nudge',
        blocks: [
          {
            type: 'p',
            text: 'For the riskiest orders, send a UPI or card payment link, optionally with a small prepaid discount. Converting even a part of risky COD orders to prepaid removes most of their RTO risk.',
          },
        ],
      },
      {
        heading: 'Using RTOIQ with Shopify',
        blocks: [
          {
            type: 'ul',
            items: [
              'Upload your Shopify order CSV, or connect Shopify order webhooks (HMAC-verified) for new orders.',
              'Each order gets a 0–100 RTO risk score with plain reasons: prior refusals, shared phones, pincode RTO rate.',
              'Suggested action per order: allow COD, verify on WhatsApp, or require prepaid.',
              'Export WhatsApp confirmation lists and pincode COD blocklists.',
            ],
          },
          {
            type: 'p',
            text: 'You can try it with sample orders before uploading your own.',
          },
        ],
      },
    ],
  },
  {
    slug: 'woocommerce-rto',
    title: 'Reduce RTO on WooCommerce: COD Risk Checks for India',
    h1: 'How to reduce RTO on WooCommerce stores',
    description:
      'Cut RTO on your WooCommerce store: spot risky cash-on-delivery orders, confirm them on WhatsApp, move risky buyers to prepaid and track high-RTO pincodes.',
    intro:
      'WooCommerce stores in India often rely on cash on delivery to convert first-time buyers. The trade-off is RTO. Here is how to keep COD available while checking the risky orders before they ship.',
    updated: '2026-11-29',
    sections: [
      {
        heading: 'Export your WooCommerce orders',
        blocks: [
          {
            type: 'p',
            text: 'From WooCommerce → Orders, export a few months of orders to CSV (built-in export or an export plugin). Include payment method, order status, phone, address and pincode.',
          },
        ],
      },
      {
        heading: 'Find the patterns behind your RTO',
        blocks: [
          {
            type: 'ul',
            items: [
              'Phone numbers with past failed COD deliveries.',
              'One phone number used across many names or accounts.',
              'Addresses that appear again and again with failed deliveries.',
              'Pincodes with a high RTO rate once there are enough orders to trust the number.',
              'High-value first-time COD orders.',
            ],
          },
        ],
      },
      {
        heading: 'Add a check before you ship',
        blocks: [
          {
            type: 'p',
            text: 'Put risky orders on hold, confirm them on WhatsApp, and send a payment link to the riskiest buyers. Ship low-risk COD orders as normal so conversion does not suffer.',
          },
        ],
      },
      {
        heading: 'Using RTOIQ with WooCommerce',
        blocks: [
          {
            type: 'ul',
            items: [
              'Upload your WooCommerce order CSV, or connect WooCommerce webhooks (signature-verified).',
              'Messy dates, phone formats and duplicates are cleaned automatically.',
              'Every order gets a transparent risk score and a suggested action.',
              'A pre-dispatch risk API returns ALLOW_COD, VERIFY_WHATSAPP or REQUIRE_PREPAID for each new order.',
            ],
          },
        ],
      },
    ],
  },
];
