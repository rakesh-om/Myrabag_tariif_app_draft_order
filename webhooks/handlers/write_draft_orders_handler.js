import { Session } from '@shopify/shopify-api';
import { shopify } from '../../server.js';
import dotenv from 'dotenv';
dotenv.config();

const TARIFF_RATE = 0.19;
const TARIFF_TITLE = '19% Tariff Surcharge';

export const handle = async (payload, req) => {
  try {
    // console.log('--- Received DRAFT_ORDERS_UPDATE Webhook ---');
    // console.log('Payload:', JSON.stringify(payload, null, 2));

    const draftOrderId = payload.admin_graphql_api_id;
    const shopDomain = req.get('X-Shopify-Shop-Domain');

    if (!draftOrderId) {
      console.log('Invalid draft order. Skipping.');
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

    // --------------------------------------------
    // Case 1: Completed Draft Order → Order Edit API
    // --------------------------------------------
    if (payload.status === 'completed') {
      console.log('Draft order is completed. Adding tariff using Order Edit API...');

      const orderId = `gid://shopify/Order/${payload.order_id}`;

      // 1. Begin edit
      const beginEditMutation = `
        mutation orderEditBegin($id: ID!) {
          orderEditBegin(id: $id) {
            calculatedOrder { id }
            userErrors { field message }
          }
        }
      `;
      const beginRes = await client.request(beginEditMutation, {
        variables: { id: orderId },
      });

      const calculatedOrderId = beginRes.data?.orderEditBegin?.calculatedOrder?.id;
      if (!calculatedOrderId) {
        console.error('Could not start order edit:', beginRes.data?.orderEditBegin?.userErrors);
        return;
      }

      // 2. Add tariff as custom item
    //   const tariffAmount = (parseFloat(payload.total_price) * TARIFF_RATE).toFixed(2);
    // Calculate tariff
    let totalPriceOfGoods = payload.line_items
      .filter((item) => item.title !== TARIFF_TITLE)
      .reduce((sum, item) => sum + parseFloat(item.price) * item.quantity, 0);

    if (payload.applied_discount?.amount) {
      totalPriceOfGoods -= parseFloat(payload.applied_discount.amount);
    }

    const tariffAmount = (totalPriceOfGoods * TARIFF_RATE).toFixed(2);
    console.log(`Calculated ${TARIFF_RATE * 100}% tariff: ${tariffAmount} USD`);
      const addItemMutation = `
        mutation orderEditAddCustomItem(
          $id: ID!
          $title: String!
          $price: MoneyInput!
          $quantity: Int!
        ) {
          orderEditAddCustomItem(
            id: $id
            title: $title
            price: $price
            quantity: $quantity
          ) {
            calculatedOrder { id }
            userErrors { field message }
          }
        }
      `;
      const addItemRes = await client.request(addItemMutation, {
        variables: {
          id: calculatedOrderId,
          title: TARIFF_TITLE,
          price: {
            amount: tariffAmount,
            currencyCode: payload.currency || 'USD',
          },
          quantity: 1,
        },
      });

      if (addItemRes.data?.orderEditAddCustomItem?.userErrors?.length > 0) {
        console.error(
          'Error adding tariff item:',
          addItemRes.data.orderEditAddCustomItem.userErrors
        );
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
      const commitRes = await client.request(commitMutation, {
        variables: { id: calculatedOrderId },
      });

      if (commitRes.data?.orderEditCommit?.userErrors?.length > 0) {
        console.error('Error committing edit:', commitRes.data.orderEditCommit.userErrors);
      } else {
        console.log(
          'Tariff surcharge added to completed order:',
          commitRes.data.orderEditCommit.order
        );
      }

      return; // stop here
    }

    // --------------------------------------------
    //  Case 2: Open Draft Order → draftOrderUpdate
    // --------------------------------------------

    // Calculate tariff
    let totalPriceOfGoods = payload.line_items
      .filter((item) => item.title !== TARIFF_TITLE)
      .reduce((sum, item) => sum + parseFloat(item.price) * item.quantity, 0);

    if (payload.applied_discount?.amount) {
      totalPriceOfGoods -= parseFloat(payload.applied_discount.amount);
    }

    const tariffAmount = (totalPriceOfGoods * TARIFF_RATE).toFixed(2);
    console.log(`Calculated ${TARIFF_RATE * 100}% tariff: ${tariffAmount} USD`);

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
        console.error('Error in webhook handler:', error.message);
        if (error.response) {
          console.error('Shopify API response:', JSON.stringify(error.response, null, 2));
        }
      }
    };
    
    export default { handle };
    