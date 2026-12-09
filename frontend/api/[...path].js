import { proxyPreviewApiRequest } from './_proxy.js';

export default async function handler(req, res) {
  return proxyPreviewApiRequest(req, res);
}
