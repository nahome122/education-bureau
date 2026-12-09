const ALLOWED_PREVIEW_BACKEND_HOST =
  'wachale-woreda-backe-git-a9917e-tsegayeeshetu490-beeps-projects.vercel.app';

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'authorization',
  'content-type',
  'x-requested-with',
];

const FORWARDED_RESPONSE_HEADERS = [
  'cache-control',
  'content-disposition',
  'content-type',
  'ratelimit-limit',
  'ratelimit-policy',
  'ratelimit-remaining',
  'ratelimit-reset',
];

export const isPreviewProxyEnabled = (env = process.env) => env.VERCEL_ENV === 'preview';

export const resolvePreviewBackendOrigin = (backendUrl) => {
  if (typeof backendUrl !== 'string' || !backendUrl.trim()) {
    throw new Error('BACKEND_PREVIEW_URL is required.');
  }

  let parsed;
  try {
    parsed = new URL(backendUrl.trim());
  } catch {
    throw new Error('BACKEND_PREVIEW_URL must be a valid HTTPS URL.');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== ALLOWED_PREVIEW_BACKEND_HOST ||
    parsed.username ||
    parsed.password ||
    (parsed.pathname && parsed.pathname !== '/') ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('Invalid BACKEND_PREVIEW_URL configuration.');
  }

  return parsed.origin;
};

export const buildUpstreamApiUrl = (reqUrl, backendOrigin) => {
  const parsed = new URL(reqUrl || '/', 'http://localhost');
  if (parsed.pathname !== '/api' && !parsed.pathname.startsWith('/api/')) {
    throw new Error('Unsupported proxy path.');
  }
  parsed.searchParams.delete('...path');
  const query = parsed.searchParams.toString();
  return `${backendOrigin}${parsed.pathname}${query ? `?${query}` : ''}`;
};

export const buildUpstreamRequestHeaders = (incomingHeaders = {}, bypassSecret) => {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = incomingHeaders[name];
    if (typeof value === 'string' && value.trim()) {
      headers.set(name, value);
    }
  }
  headers.set('x-vercel-protection-bypass', bypassSecret);
  return headers;
};

const readRequestBody = async (req) => {
  if (req.method === 'GET' || req.method === 'HEAD') {
    return undefined;
  }
  if (!req.readableEnded && typeof req[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    if (chunks.length > 0) {
      return Buffer.concat(chunks);
    }
  }
  const parsedBody = req.body;
  if (Buffer.isBuffer(parsedBody)) {
    return parsedBody;
  }
  if (typeof parsedBody === 'string') {
    return Buffer.from(parsedBody);
  }
  if (parsedBody !== undefined && parsedBody !== null) {
    return Buffer.from(JSON.stringify(parsedBody));
  }
  return undefined;
};

const sendJson = (res, statusCode, payload) => {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
};

export const proxyPreviewApiRequest = async (
  req,
  res,
  env = process.env,
  fetchImpl = fetch
) => {
  if (!isPreviewProxyEnabled(env)) {
    return sendJson(res, 404, {
      success: false,
      message: 'Preview API proxy is only enabled in Preview deployments.',
    });
  }

  let backendOrigin;
  try {
    backendOrigin = resolvePreviewBackendOrigin(env.BACKEND_PREVIEW_URL);
  } catch {
    return sendJson(res, 503, {
      success: false,
      message: 'Preview API proxy backend target is not configured.',
    });
  }

  const bypassSecret = typeof env.BACKEND_PROTECTION_BYPASS_SECRET === 'string'
    ? env.BACKEND_PROTECTION_BYPASS_SECRET.trim()
    : '';
  if (!bypassSecret) {
    return sendJson(res, 503, {
      success: false,
      message: 'Preview API proxy credentials are not configured.',
    });
  }

  let upstreamUrl;
  try {
    upstreamUrl = buildUpstreamApiUrl(req.url, backendOrigin);
  } catch {
    return sendJson(res, 404, {
      success: false,
      message: 'Route not found.',
    });
  }

  let body;
  try {
    body = await readRequestBody(req);
  } catch {
    return sendJson(res, 400, {
      success: false,
      message: 'Invalid request body.',
    });
  }

  try {
    const upstreamRes = await fetchImpl(upstreamUrl, {
      method: req.method || 'GET',
      headers: buildUpstreamRequestHeaders(req.headers, bypassSecret),
      ...(body !== undefined ? { body } : {}),
      redirect: 'manual',
    });

    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      return sendJson(res, 503, {
        success: false,
        message: 'Preview backend protection rejected the proxy request.',
      });
    }

    res.statusCode = upstreamRes.status;
    for (const headerName of FORWARDED_RESPONSE_HEADERS) {
      const headerValue = upstreamRes.headers.get(headerName);
      if (headerValue) {
        res.setHeader(headerName, headerValue);
      }
    }
    const buffer = Buffer.from(await upstreamRes.arrayBuffer());
    return res.end(buffer);
  } catch {
    return sendJson(res, 502, {
      success: false,
      message: 'Unable to reach the Preview API backend.',
    });
  }
};
