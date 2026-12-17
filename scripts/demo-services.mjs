import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

// Local fixtures share a disposable key. Neither service is part of the published worker.
const key = randomBytes(32).toString('hex');
const releaseId = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const identity = {
    app_id: 'demo.listings',
    grant_id: 'demo-grant',
    account_type: 'merchant',
    account_id: 'demo-merchant',
    user_id: 'demo-editor',
};
const signingPath = '/api/platform-oauth/connections/demo-grant/ui-extension-signatures';
const partner = 'http://127.0.0.1:4389';
const list = partner + '/v1/listings/list';
const update = partner + '/v1/listings/update';
const used = new Map();

// This catalogue belongs to the single demo account identified by the signed envelope.
const listings = new Map([
    ['partner-101', { id: 'partner-101', sku: 'BAG-01', title: 'Canvas tote' }],
    ['partner-205', { id: 'partner-205', sku: 'MUG-02', title: 'Stoneware mug' }],
    ['partner-309', { id: 'partner-309', sku: 'PAD-03', title: 'Grid notebook' }],
]);

function valid({ method, url, payload }) {
    if (method !== 'POST' || !payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
    if (url === list) return Object.keys(payload).length === 1 && payload.limit === 20;

    return url === update && Object.keys(payload).length === 2 && typeof payload.id === 'string'
        && typeof payload.title === 'string' && payload.title.trim().length > 0 && payload.title.length <= 100;
}

function digest(body) {
    return createHmac('sha256', key).update(body).digest();
}

export function sign(request, now) {
    if (request.release_id !== releaseId || Object.keys(request).length !== 4) return;

    const { method, url, payload } = request;
    if (!valid({ method, url, payload })) return;

    const body = JSON.stringify({ version: 1, ...identity, method, url, issued_at: now, nonce: randomBytes(16).toString('hex'), payload });
    return { body, signature: 'v1=' + digest(body).toString('hex') };
}

export function verify({ body, signature, url }, now) {
    if (typeof signature !== 'string' || !/^v1=[a-f0-9]{64}$/.test(signature)) return;
    if (!timingSafeEqual(digest(body), Buffer.from(signature.slice(3), 'hex'))) return;

    const envelope = JSON.parse(body);
    if (envelope.version !== 1 || envelope.url !== url || !valid(envelope)) return;
    if (Object.entries(identity).some(([field, value]) => envelope[field] !== value)) return;
    // A valid signature does not authorize edits to records outside this account.
    if (url === update && !listings.has(envelope.payload.id)) return;
    if (envelope.issued_at > now || now - envelope.issued_at >= 60) return;

    for (const [nonce, expires] of used) {
        if (expires <= now) used.delete(nonce);
    }

    if (used.has(envelope.nonce)) return;
    used.set(envelope.nonce, envelope.issued_at + 60);

    return envelope.payload;
}

function respond(response, status, data) {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(data));
}

function listen(port, service) {
    return createServer(async (request, response) => {
        const origin = request.headers.origin;
        if (service === 'signer' && (!origin || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))) {
            return respond(response, 403);
        }

        response.setHeader('Access-Control-Allow-Origin', service === 'signer' ? origin : '*');
        response.setHeader('Access-Control-Allow-Methods', 'POST');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Conveyr-Signature');

        if (request.method === 'OPTIONS') return respond(response, 204);
        if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') return respond(response, 400);

        let body = '';
        request.setEncoding('utf8');
        for await (const chunk of request) {
            body += chunk;
            if (body.length > 8192) return respond(response, 413);
        }

        const now = Math.floor(Date.now() / 1000);
        if (service === 'signer') {
            if (request.url !== signingPath) return respond(response, 404);

            let input;
            try {
                input = JSON.parse(body);
            } catch (error) {
                if (error instanceof SyntaxError) return respond(response, 400);
                throw error;
            }

            const signed = input && sign(input, now);
            return respond(response, signed ? 200 : 403, signed);
        }

        const url = partner + request.url;
        const payload = verify({ body, signature: request.headers['conveyr-signature'], url }, now);
        if (!payload) return respond(response, 403);

        if (url === list) return respond(response, 200, { listings: [...listings.values()].slice(0, payload.limit) });

        const listing = listings.get(payload.id);
        listing.title = payload.title.trim();

        return respond(response, 200, { listing });
    }).listen(port, '127.0.0.1');
}

export function startDemoServices() {
    listen(4388, 'signer');
    listen(4389, 'partner');
}
