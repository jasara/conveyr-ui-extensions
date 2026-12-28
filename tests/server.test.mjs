import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { SignatureVerificationError, verifySignedRequest } from '../dist/sdk/node/server.js';

const key = 'k'.repeat(32) + 'K'.repeat(32);
const url = 'https://api.partner.example/v1/settings/update';
const now = Date.parse('2026-01-01T00:00:30Z');
const envelope = {
    version: 1,
    app_id: 12,
    method: 'POST',
    url,
    grant_id: 34,
    user_id: 56,
    account_type: 'merchant',
    account_id: 78,
    issued_at: '2026-01-01T00:00:00Z',
    nonce: 'b3f1c1d2-5e7a-4b8f-9f2a-0c9d8e7f6a5b',
    payload: { packingInstructions: 'Use paper ✓' },
};

const sign = (body, secret = key) => 'v1=' + createHmac('sha256', secret).update(body, 'utf8').digest('hex');

function request(changes = {}, overrides = {}) {
    const body = JSON.stringify({ ...envelope, ...changes });
    const used = new Set();

    return {
        body,
        signature: sign(body),
        key,
        appId: 12,
        url,
        now: () => now,
        consumeNonce: nonce => !used.has(nonce) && Boolean(used.add(nonce)),
        ...overrides,
    };
}

async function rejects(options, code) {
    await assert.rejects(verifySignedRequest(options), (error) => {
        assert.ok(error instanceof SignatureVerificationError);
        assert.equal(error.code, code);

        return true;
    });
}

test('accepts a valid request and returns the signed envelope', async () => {
    const options = request();
    const verified = await verifySignedRequest(options);

    assert.deepEqual(verified.payload, envelope.payload);
    assert.equal(verified.grant_id, 34);
    assert.equal(verified.account_type, 'merchant');
    assert.equal(verified.issuedAt.toISOString(), '2026-01-01T00:00:00.000Z');

    const bytes = await verifySignedRequest({ ...request(), body: new TextEncoder().encode(options.body) });
    assert.equal(bytes.nonce, envelope.nonce);
});

test('accepts Unix seconds, string IDs and an async nonce store', async () => {
    const seen = [];
    const verified = await verifySignedRequest(request(
        { issued_at: now / 1000 - 10, app_id: 'app_12', grant_id: 'g' },
        { appId: 'app_12', consumeNonce: async (nonce, signed) => (seen.push([nonce, signed.grant_id]), true) },
    ));

    assert.equal(verified.app_id, 'app_12');
    assert.deepEqual(seen, [[envelope.nonce, 'g']]);
});

test('rejects malformed signature headers', async () => {
    const options = request();
    const digest = options.signature.slice(3);
    for (const signature of [undefined, null, '', digest, 'v2=' + digest, 'v1=' + digest.toUpperCase(), 'v1=' + digest.slice(1), ` ${options.signature}`, [options.signature]]) {
        await rejects({ ...options, signature }, 'malformed_signature');
    }
});

test('rejects wrong signatures in constant time', async () => {
    const options = request();
    await rejects({ ...options, signature: sign(options.body, 'x'.repeat(64)) }, 'invalid_signature');
    await rejects({ ...options, body: options.body.replace('paper', 'Paper') }, 'invalid_signature');
    await rejects({ ...options, body: options.body + ' ' }, 'invalid_signature');
});

test('rejects bodies that are not a signed JSON object', async () => {
    for (const body of ['not json', '[]', 'null']) {
        await rejects({ ...request(), body, signature: sign(body) }, 'malformed_body');
    }

    const invalid = Uint8Array.of(0x7b, 0xff, 0x7d);
    const signature = 'v1=' + createHmac('sha256', key).update(invalid).digest('hex');
    await rejects({ ...request(), body: invalid, signature }, 'malformed_body');
});

test('rejects unsupported versions and missing or invalid fields', async () => {
    await rejects(request({ version: 2 }), 'unsupported_version');
    await rejects(request({ version: '1' }), 'unsupported_version');
    await rejects(request({ extra: true }), 'invalid_envelope');

    for (const field of ['app_id', 'method', 'url', 'grant_id', 'user_id', 'account_type', 'account_id', 'issued_at', 'nonce', 'payload']) {
        await rejects(request({ [field]: undefined }), 'invalid_envelope');
    }
    for (const [field, value] of [['user_id', 0], ['account_id', 1.5], ['nonce', ''], ['payload', []], ['issued_at', '2026-01-01'], ['issued_at', 'yesterday'], ['method', 1]]) {
        await rejects(request({ [field]: value }), 'invalid_envelope');
    }
});

test('rejects a mismatched app, method or URL', async () => {
    await rejects(request({}, { appId: 13 }), 'app_mismatch');
    await rejects(request({ method: 'PUT' }), 'method_mismatch');
    await rejects(request({}, { method: 'DELETE' }), 'method_mismatch');
    await rejects(request({}, { url: url + '/' }), 'url_mismatch');
    await rejects(request({}, { url: url.replace('https', 'http') }), 'url_mismatch');
});

test('enforces the lifetime and clock skew', async () => {
    await verifySignedRequest(request({ issued_at: '2025-12-31T19:00:30-05:00' }));
    await verifySignedRequest(request({}, { now: () => now + 30_000 }));
    await rejects(request({}, { now: () => now + 30_001 }), 'expired');
    await rejects(request({}, { now: () => now + 120_000, maxAge: 120 }), 'expired');
    await verifySignedRequest(request({}, { now: () => now + 90_000, maxAge: 120 }));

    await verifySignedRequest(request({ issued_at: '2026-01-01T00:00:35Z' }));
    await rejects(request({ issued_at: '2026-01-01T00:00:36Z' }), 'issued_in_future');
    await verifySignedRequest(request({ issued_at: '2026-01-01T00:00:36Z' }, { clockSkew: 10 }));
});

test('accepts each nonce once', async () => {
    const options = request();
    await verifySignedRequest(options);
    await rejects(options, 'replayed_nonce');

    await rejects(request({}, { consumeNonce: () => false }), 'replayed_nonce');
    await rejects(request({}, { consumeNonce: async () => undefined }), 'replayed_nonce');

    let called = false;
    await rejects(request({}, { url: 'https://other.example', consumeNonce: () => (called = true) }), 'url_mismatch');
    assert.equal(called, false);
});

test('rejects invalid configuration', async () => {
    await assert.rejects(verifySignedRequest(request({}, { key: '' })), TypeError);
    await assert.rejects(verifySignedRequest(request({}, { key: 'clé' })), TypeError);
    await assert.rejects(verifySignedRequest(request({}, { consumeNonce: undefined })), TypeError);
    await assert.rejects(verifySignedRequest(request({}, { appId: undefined })), TypeError);
});
