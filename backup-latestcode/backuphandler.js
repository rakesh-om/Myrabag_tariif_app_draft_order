import { Session } from '@shopify/shopify-api';
import { shopify } from '../../server.js';
import dotenv from 'dotenv';
dotenv.config();

const TARIFF_RATE = 0.19;
const TARIFF_TITLE = '19% Tariff Surcharge';

export const handle = async (payload, req) => {
  try {
    console.log('--- Received DRAFT_ORDERS_UPDATE Webhook ---');
    console.log('Payload:', JSON.stringify(payload, null, 2));

    const draftOrderId = payload.admin_graphql_api_id;
    const shopDomain = req.get('X-Shopify-Shop-Domain');

    if (!draftOrderId) {
      console.log('Invalid draft order. Skipping.');
      return;
    }

    // Apply tariff only for US orders
    const countryCode = payload.shipping_address?.country_code || payload.billing_address?.country_code;
    if (countryCode !== 'US') {
      console.log('Tariff not applicable. Order is not from the US. Skipping.');
      return;
    }

    const session = new Session({
      shop: shopDomain,
      accessToken: process.env.SHOPIFY_ACCESS_TOKEN,
      isOnline: false,
    });

    const client = new shopify.clients.Graphql({ session });

    // Prevent duplicate tariff surcharge
    const existingTariffItem = payload.line_items.find(
      (item) => item.title === TARIFF_TITLE
    );
    if (existingTariffItem) {
      console.log('Tariff surcharge already exists. Skipping.');
      return;
    }

    // Calculate total price of goods after applied discount
    let totalPriceOfGoods = payload.line_items
      .filter(item => item.title !== TARIFF_TITLE)
      .reduce((sum, item) => sum + parseFloat(item.price) * item.quantity, 0);

    // Subtract any applied discount
    if (payload.applied_discount && payload.applied_discount.amount) {
      totalPriceOfGoods -= parseFloat(payload.applied_discount.amount);
    }

    const tariffAmount = (totalPriceOfGoods * TARIFF_RATE).toFixed(2);
    console.log(`Calculated ${TARIFF_RATE * 100}% tariff after discount: ${tariffAmount} USD`);

    // Map existing items with variantId
    const updatedLineItems = payload.line_items
      .filter(item => item.title !== TARIFF_TITLE)
      .map((item) => ({
        variantId: item.variant_id ? `gid://shopify/ProductVariant/${item.variant_id}` : undefined,
        quantity: item.quantity,
        originalUnitPrice: item.price.toString(),
      }));

    // Add tariff line item (no variant)
    const tariffLineItem = {
      title: TARIFF_TITLE,
      quantity: 1,
      originalUnitPrice: tariffAmount.toString(),
    //   requiresShipping: false,
    //   taxable: false,
    };
    updatedLineItems.push(tariffLineItem);

    console.log('Updated line items:', JSON.stringify(updatedLineItems, null, 2));

    // GraphQL mutation
    const mutation = `
      mutation draftOrderUpdate($id: ID!, $input: DraftOrderInput!) {
        draftOrderUpdate(id: $id, input: $input) {
          draftOrder {
            id
            name
            lineItems(first: 25) {
              edges {
                node {
                  title
                  quantity
                  originalUnitPriceSet {
                    presentmentMoney {
                      amount
                      currencyCode
                    }
                  }
                  variant {
                    id
                  }
                }
              }
            }
            totalPriceSet {
              presentmentMoney {
                amount
                currencyCode
              }
            }
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const variables = {
      id: draftOrderId,
      input: { lineItems: updatedLineItems },
    };

    const response = await client.query({ data: { query: mutation, variables } });

    const userErrors = response.body.data.draftOrderUpdate.userErrors;
    if (userErrors && userErrors.length > 0) {
      console.error('Error updating draft order:', userErrors);
    } else {
      console.log('Draft order updated with tariff surcharge.');
      console.log(
        'Updated total price:',
        response.body.data.draftOrderUpdate.draftOrder.totalPriceSet.presentmentMoney
      );
    }
  } catch (error) {
    console.error(' Error in webhook handler:', error.message);
    if (error.response) {
      console.error('Shopify API response:', JSON.stringify(error.response, null, 2));
    }
  }
};

export default { handle };
