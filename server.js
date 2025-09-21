import '@shopify/shopify-api/adapters/node';
import dotenv from 'dotenv';
import express from 'express';
import { shopifyApi, ApiVersion } from '@shopify/shopify-api';
import webhookHandlers from './webhooks/index.js';

// Configure dotenv
dotenv.config();

// Initialize and export the Shopify API client
export const shopify = shopifyApi({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET,
  apiVersion: ApiVersion.April25,
  scopes: process.env.SHOPIFY_SCOPES.split(','),
  hostName: process.env.SHOPIFY_HOST.replace(/https?:\/\//, ''),
});

const app = express();

// --- IMPORTANT: Apply raw body parser globally FIRST for webhooks ---
// This ensures that the raw body is available for HMAC validation.
// You can apply it specifically to the webhook paths within webhookHandlers.init
// or globally here if you are sure no other routes need JSON parsing before it.
// For simplicity, let's apply it globally here for all webhook paths.
app.post('/webhooks/draft_orders_update', express.raw({ type: 'application/json' }));
app.post('/webhooks/draft_orders_create', express.raw({ type: 'application/json' }));
app.post('/webhooks/orders_create', express.raw({ type: 'application/json' }));

// --- Then, apply JSON middleware for other routes ---
app.use(express.json());

// Pass the configured shopify instance to the webhook handler's init function
// This ensures the webhook handlers are set up with the correct raw body parser
// already in place for the specific webhook routes.
webhookHandlers.init(app);

app.get('/', (req, res) => {
  res.send('Webhook server is running!');
});

const PORT = process.env.PORT || 3002;
app.listen(PORT, () => {
  console.log(`🚀 Server is listening on port ${PORT}`);
});