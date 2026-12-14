/**
 * Developer page (/developers). Rendered to static HTML at build time by
 * scripts/buildSeoPages.ts with the same template as the guides.
 *
 * Technical API and webhook details live here so the homepage can speak to
 * sellers. Only describe endpoints that exist in server/app.ts.
 */
import type { Guide } from './guides';

export const DEVELOPER_PAGE: Guide = {
  slug: 'developers',
  title: 'RTOIQ for Developers: COD Risk API and Webhooks',
  h1: 'RTOIQ for developers: COD risk API and webhooks',
  description:
    'Call the RTOIQ pre-dispatch risk API from your checkout or OMS, and send signed Shopify, WooCommerce, Shiprocket and Delhivery webhooks into an isolated workspace.',
  intro:
    'Most sellers use RTOIQ from the workspace: upload an order CSV or connect a store and download confirmation lists. If you run your own checkout or order system, you can also ask RTOIQ for a decision on each COD order before dispatch, and stream order and courier events in with webhooks.',
  updated: '2026-12-14',
  sections: [
    {
      heading: 'Pre-dispatch risk check',
      blocks: [
        {
          type: 'p',
          text: 'Send POST /api/risk/check with a scoped workspace API key in the X-Tenant-Api-Key header (a signed-in session token also works). The body takes the order fields you have: orderId, customerId, phone, address, pincode, paymentMode and orderValue.',
        },
        {
          type: 'p',
          text: 'The response contains a decision you can act on before the parcel leaves:',
        },
        {
          type: 'ul',
          items: [
            'ALLOW_COD: ship as cash on delivery.',
            'VERIFY_WHATSAPP: confirm the order with the buyer first.',
            'REQUIRE_PREPAID: ask the buyer to pay by UPI or card before dispatch.',
          ],
        },
        {
          type: 'p',
          text: 'Every decision comes with plain-language reasons, such as past RTOs on the same phone number or a high-RTO pincode. Create and revoke API keys from the workspace connector settings after signing in.',
        },
      ],
    },
    {
      heading: 'Store and courier webhooks',
      blocks: [
        {
          type: 'p',
          text: 'Each workspace gets its own webhook URLs, shown in the workspace connector settings:',
        },
        {
          type: 'ul',
          items: [
            'Shopify orders: /api/webhooks/t/<workspace-slug>/shopify/orders',
            'WooCommerce orders: /api/webhooks/t/<workspace-slug>/woocommerce/orders',
            'Shiprocket NDR: /api/webhooks/t/<workspace-slug>/shiprocket/ndr',
            'Delhivery NDR: /api/webhooks/t/<workspace-slug>/delhivery/ndr',
          ],
        },
        {
          type: 'p',
          text: 'Incoming events are checked against the HMAC signature from the sending platform using the shared secret you save for that connector. Unsigned or wrongly signed events are rejected.',
        },
      ],
    },
    {
      heading: 'Limits during the beta',
      blocks: [
        {
          type: 'p',
          text: 'RTOIQ is free during the beta, with fair-use rate limits on the API and webhooks. During the beta, please test with sample or anonymised order data, as set out in the Terms and Privacy Policy.',
        },
      ],
    },
  ],
};
