import { shopifyApi } from '@shopify/shopify-api';

if (!process.env.SHOPIFY_HOST) {
  throw new Error(" Missing SHOPIFY_HOST in .env file");
}

export const shopify = shopifyApi({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET,
  scopes: process.env.SHOPIFY_SCOPES ? process.env.SHOPIFY_SCOPES.split(',') : [],
  hostName: process.env.SHOPIFY_HOST.replace(/https?:\/\//, ''),
  apiVersion: process.env.SHOPIFY_API_VERSION,
  isEmbeddedApp: true,
});
