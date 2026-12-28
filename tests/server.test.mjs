import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { SignatureVerificationError, verifySignedRequest } from '../dist/sdk/node/server.js';

const key = 'k'.repeat(32) + 'K'.repeat(32);
const url = 'https://api.partner.example/v1/settings/update';
const now = Date.parse('2026-01-01T00:00:30Z');
const appId = '0196a4a8-0000-7000-8000-000000000001';
const issuedAt = Date.parse('2026-01-01T00:00:00Z') / 1000;
// Keys in the order Conveyr signs them.
const envelope = {
    version: 1,
    app_id: appId,
    grant_id: '0196a4a8-0000-7000-8000-000000000002',
    user_id: '0196a4a8-0000-7000-8000-000000000003',
    account_type: 'merchant',
    account_id: '0196a4a8-0000-7000-8000-000000000004',
    method: 'POST',
    url,
    issued_at: issuedAt,
    nonce: '00112233445566778899aabbccddeeff',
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
        appId,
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
    assert.equal(verified.grant_id, envelope.grant_id);
    assert.equal(verified.account_type, 'merchant');
    assert.equal(verified.issued_at, issuedAt);
    assert.equal(verified.issuedAt.toISOString(), '2026-01-01T00:00:00.000Z');

    const bytes = await verifySignedRequest({ ...request(), body: new TextEncoder().encode(options.body) });
    assert.equal(bytes.nonce, envelope.nonce);
});

test('accepts service providers, longer nonces and an async nonce store', async () => {
    const seen = [];
    const nonce = 'ab'.repeat(32);
    const verified = await verifySignedRequest(request(
        { account_type: 'service_provider', nonce },
        { appId: appId.toUpperCase(), consumeNonce: async (value, signed) => (seen.push([value, signed.grant_id]), true) },
    ));

    assert.equal(verified.account_type, 'service_provider');
    assert.deepEqual(seen, [[nonce, envelope.grant_id]]);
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
    for (const [field, value] of [
        ['user_id', 56], ['account_id', 'acct_1'], ['grant_id', ''], ['app_id', appId.slice(1)],
        ['account_type', 'admin'], ['account_type', 'Merchant'],
        ['nonce', ''], ['nonce', 'b3f1c1d2-5e7a-4b8f-9f2a-0c9d8e7f6a5b'], ['nonce', 'AB'.repeat(16)], ['nonce', 'ab'.repeat(15)],
        ['payload', []], ['payload', null],
        ['issued_at', '2026-01-01T00:00:00Z'], ['issued_at', String(issuedAt)], ['issued_at', issuedAt + 0.5], ['issued_at', 0],
        ['method', 1],
    ]) {
        await rejects(request({ [field]: value }), 'invalid_envelope');
    }
});

test('rejects a mismatched app, method or URL', async () => {
    await rejects(request({}, { appId: '0196a4a8-0000-7000-8000-000000000009' }), 'app_mismatch');
    await rejects(request({ method: 'PUT' }), 'method_mismatch');
    await rejects(request({}, { method: 'DELETE' }), 'method_mismatch');
    await rejects(request({}, { url: url + '/' }), 'url_mismatch');
    await rejects(request({}, { url: url.replace('https', 'http') }), 'url_mismatch');
});

test('enforces the lifetime and clock skew', async () => {
    await verifySignedRequest(request({}, { now: () => now + 30_000 }));
    await rejects(request({}, { now: () => now + 30_001 }), 'expired');
    await rejects(request({}, { now: () => now + 120_000, maxAge: 120 }), 'expired');
    await verifySignedRequest(request({}, { now: () => now + 90_000, maxAge: 120 }));

    await verifySignedRequest(request({ issued_at: issuedAt + 35 }));
    await rejects(request({ issued_at: issuedAt + 36 }), 'issued_in_future');
    await verifySignedRequest(request({ issued_at: issuedAt + 36 }, { clockSkew: 10 }));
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
    await assert.rejects(verifySignedRequest(request({}, { appId: 12 })), TypeError);
});
