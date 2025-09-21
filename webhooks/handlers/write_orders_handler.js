// webhooks/handlers/write_orders_handler.js
import { Session } from '@shopify/shopify-api';
import { shopify } from '../../server.js';
import dotenv from 'dotenv';
dotenv.config();

const TARIFF_RATE = 0.19;
const TARIFF_TITLE = '19% Tariff Surcharge';

export const handle = async (payload, req) => {
  try {
    const orderId = payload.admin_graphql_api_id;
    const shopDomain = req.get('X-Shopify-Shop-Domain');

    if (!orderId) {
      console.log('Invalid order payload. Skipping.');
      return;
    }

    // Apply tariff only for US orders
    const countryCode =
      payload.shipping_address?.country_code || payload.billing_address?.country_code;
    if (countryCode !== 'US') {
      console.log('Tariff not applicable. Order is not from the US. Skipping.');
      return;
    }

    // Init Shopify GraphQL client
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

    // ----- Proper tariff calculation -----
    let totalPriceOfGoods = payload.line_items.reduce((sum, item) => {
      const price = parseFloat(item.price);
      const qty = parseInt(item.quantity, 10);
      return sum + (isNaN(price) ? 0 : price) * (isNaN(qty) ? 0 : qty);
    }, 0);

    // Subtract cart discounts if available
    let cartDiscount = 0;
    if (payload.total_discounts_set?.presentment_money?.amount) {
      cartDiscount = parseFloat(payload.total_discounts_set.presentment_money.amount);
    } else if (payload.current_total_discounts) {
      cartDiscount = parseFloat(payload.current_total_discounts);
    }

    totalPriceOfGoods -= isNaN(cartDiscount) ? 0 : cartDiscount;

    // Ensure 2 decimals and string type for Shopify
    const tariffAmount = (totalPriceOfGoods * TARIFF_RATE).toFixed(2);
    console.log('Line items total:', totalPriceOfGoods + (isNaN(cartDiscount) ? 0 : cartDiscount));
    console.log('Cart discount:', cartDiscount);
    console.log(`Calculated ${TARIFF_RATE * 100}% tariff: ${tariffAmount} USD`);

    // ------------------------------
    // Order Edit Flow
    // ------------------------------

    // 1. Begin edit
    const beginEditMutation = `
      mutation orderEditBegin($id: ID!) {
        orderEditBegin(id: $id) {
          calculatedOrder { id }
          userErrors { field message }
        }
      }
    `;
    const beginRes = await client.request(beginEditMutation, { variables: { id: orderId } });
    const calculatedOrderId = beginRes.data?.orderEditBegin?.calculatedOrder?.id;
    if (!calculatedOrderId) {
      console.error('Could not start order edit:', beginRes.data?.orderEditBegin?.userErrors);
      return;
    }

    // 2. Add tariff as custom item
    const addItemMutation = `
      mutation orderEditAddCustomItem($id: ID!, $title: String!, $price: MoneyInput!, $quantity: Int!) {
        orderEditAddCustomItem(id: $id, title: $title, price: $price, quantity: $quantity) {
          calculatedOrder { id }
          userErrors { field message }
        }
      }
    `;
    const addItemRes = await client.request(addItemMutation, {
      variables: {
        id: calculatedOrderId,
        title: TARIFF_TITLE,
        price: { amount: tariffAmount.toString(), currencyCode: payload.currency || 'USD' },
        quantity: 1,
      },
    });

    if (addItemRes.data?.orderEditAddCustomItem?.userErrors?.length > 0) {
      console.error('Error adding tariff item:', addItemRes.data.orderEditAddCustomItem.userErrors);
      return;
    }

    // 3. Commit edit
    const commitMutation = `
      mutation orderEditCommit($id: ID!) {
        orderEditCommit(id: $id) {
          order {
            id
            name
            totalPriceSet {
              shopMoney { amount currencyCode }
            }
          }
          userErrors { field message }
        }
      }
    `;
    const commitRes = await client.request(commitMutation, { variables: { id: calculatedOrderId } });

    if (commitRes.data?.orderEditCommit?.userErrors?.length > 0) {
      console.error('Error committing edit:', commitRes.data.orderEditCommit.userErrors);
    } else {
      console.log('Tariff surcharge added to frontend order:', commitRes.data.orderEditCommit.order);
    }

  } catch (error) {
    console.error('Error in orders_create webhook handler:', error.message);
    if (error.response) {
      console.error('Shopify API response:', JSON.stringify(error.response, null, 2));
    }
  }
};

export default { handle };
