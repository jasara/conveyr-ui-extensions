import assert from 'node:assert/strict';
import test from 'node:test';
import { sign, verify } from '../scripts/demo-services.mjs';

const url = 'http://127.0.0.1:4389/v1/listings/update';
const request = { release_id: '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', method: 'POST', url, payload: { id: 'partner-205', title: 'Blue mug' } };

test('the partner rejects modified, stale, future, misdirected and replayed requests', () => {
    const signed = { ...sign(request, 100), url };

    assert.equal(verify({ ...signed, body: signed.body.replace('Blue', 'Red') }, 101), undefined);
    assert.equal(verify({ ...signed, url: url.replace('update', 'list') }, 101), undefined);
    assert.equal(verify(signed, 160), undefined);
    assert.equal(verify(signed, 99), undefined);
    assert.deepEqual(verify(signed, 101), request.payload);
    assert.equal(verify(signed, 102), undefined);
});

test('the signer owns identity and validates the destination and data', () => {
    const signed = sign(request, 100);
    const envelope = JSON.parse(signed.body);

    assert.equal(envelope.user_id, 'demo-editor');
    assert.equal(envelope.release_id, undefined);
    assert.match(envelope.nonce, /^[a-f0-9]{32}$/);
    assert.equal(sign({ ...request, user_id: 'other' }, 100), undefined);
    assert.equal(sign({ ...request, release_id: undefined }, 100), undefined);
    assert.equal(sign({ ...request, release_id: '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c' }, 100), undefined);
    assert.notEqual(signed.signature, sign(request, 100).signature);
    assert.equal(sign({ ...request, url: 'https://other.example/' }, 100), undefined);
    assert.equal(sign({ ...request, payload: { ...request.payload, key: 'billing' } }, 100), undefined);
    assert.equal(sign({ ...request, payload: { ...request.payload, user_id: 'other' } }, 100), undefined);
});

test('a signature alone cannot authorize an edit outside this partner account', () => {
    const input = { ...request, payload: { ...request.payload, id: 'other-account' } };
    const signed = sign(input, 100);

    assert.ok(signed);
    assert.equal(verify({ ...signed, url }, 101), undefined);
});

test('catalogue reads require no host record, and edits allow only the partner ID and title', () => {
    const list = { ...request, url: url.replace('update', 'list'), payload: { limit: 20 } };

    assert.deepEqual(verify({ ...sign(list, 100), url: list.url }, 101), list.payload);
    assert.equal(sign({ ...list, payload: { ...list.payload, sku: 'TOTE' } }, 100), undefined);
    assert.equal(sign({ ...request, payload: { ...request.payload, listing_id: 'listing-1' } }, 100), undefined);
    assert.equal(sign({ ...request, payload: { ...request.payload, title: ' ' } }, 100), undefined);
});
