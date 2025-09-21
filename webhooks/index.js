import { Session } from '@shopify/shopify-api';
import express from 'express';
import crypto from 'crypto';
import dotenv from 'dotenv';

import writeDraftOrdersHandler from './handlers/write_draft_orders_handler.js';
import writeDraftOrdersCreateHandler from './handlers/write_draft_orders_create_handler.js';
import OrdersCreateHandler from './handlers/write_orders_handler.js';
import { shopify } from '../server.js'; // Initialized Shopify API

dotenv.config();

const HOST = process.env.SHOPIFY_HOST;

/**
 * Reusable Shopify webhook verifier
 */
function verifyShopifyWebhook(req) {
  const hmacHeader = req.get('X-Shopify-Hmac-Sha256');
  const rawBody = req.body;

  if (!hmacHeader || !rawBody) {
    throw new Error('Missing HMAC header or request body.');
  }

  const bodyBuffer = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(JSON.stringify(rawBody));

  const generatedHmac = crypto
    .createHmac('sha256', process.env.SHOPIFY_API_SECRET)
    .update(bodyBuffer)
    .digest('base64');

  if (generatedHmac !== hmacHeader) {
    throw new Error('HMAC validation failed.');
  }

  return JSON.parse(bodyBuffer.toString('utf-8'));
}

/**
 * Register webhooks (via GraphQL)
 */
export const registerWebhooks = async (shop, accessToken) => {
  try {
    const session = new Session({ shop, accessToken, isOnline: true });
    const client = new shopify.clients.Graphql({ session });

    const mutation = `
      mutation webhookSubscriptionCreate(
        $topic: WebhookSubscriptionTopic!,
        $webhookSubscription: WebhookSubscriptionInput!
      ) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
          userErrors { field message }
          webhookSubscription {
            id topic endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } }
          }
        }
      }
    `;

    const variables = {
      topic: 'DRAFT_ORDERS_UPDATE',
      webhookSubscription: {
        callbackUrl: `${HOST}/webhooks/draft_orders_update`,
        format: 'JSON',
      },
    };

    const response = await client.query({ data: { query: mutation, variables } });

    const errors = response.body.data.webhookSubscriptionCreate.userErrors;
    if (errors.length > 0) {
      console.error(' Failed to register webhook:', errors);
    } else {
      console.log('Successfully registered webhook!');
    }
  } catch (error) {
    console.error('Error registering webhook:', error);
  }
};

/**
 * Init all webhook routes
 */
export const init = (app) => {
  // Manual registration endpoint
  app.post('/register-webhook', async (req, res) => {
    const { shop, accessToken } = req.body;
    await registerWebhooks(shop, accessToken);
    res.status(200).send('Webhook registration requested.');
  });

  // Draft Orders Update
  app.post('/webhooks/draft_orders_update', express.raw({ type: 'application/json' }), async (req, res) => {
    try {
      const payload = verifyShopifyWebhook(req);
      await writeDraftOrdersHandler.handle(payload, req);
      console.log('draft_orders_update processed successfully.');
      res.status(200).send('Webhook received and processed.');
    } catch (error) {
      console.error('draft_orders_update error:', error.message);
      res.status(error.message.includes('HMAC') ? 401 : 500).send(error.message);
    }
  });

  // Draft Orders Create
  app.post('/webhooks/draft_orders_create', express.raw({ type: 'application/json' }), async (req, res) => {
    try {
      const payload = verifyShopifyWebhook(req);
      await writeDraftOrdersCreateHandler.handle(payload, req);
      console.log('draft_orders_create processed successfully.');
      res.status(200).send('Webhook received and processed.');
    } catch (error) {
      console.error('draft_orders_create error:', error.message);
      res.status(error.message.includes('HMAC') ? 401 : 500).send(error.message);
    }
  });

  // Orders Create Frontend
  app.post('/webhooks/orders_create', express.raw({ type: 'application/json' }), async (req, res) => {
    console.log("Inside orders_create webhook");  
    try {
      const payload = verifyShopifyWebhook(req);
      await OrdersCreateHandler.handle(payload, req);
      console.log('orders_create processed successfully.');
      res.status(200).send('Webhook received and processed.');
    } catch (error) {
      console.error('orders_create error:', error.message);
      res.status(error.message.includes('HMAC') ? 401 : 500).send(error.message);
    }
  });
};

export default { init, registerWebhooks };
