import assert from 'node:assert/strict';
import test from 'node:test';
import { sign, verify } from '../scripts/demo-services.mjs';

const url = 'http://127.0.0.1:4389/v1/preferences/update';
const request = { method: 'POST', url, payload: { key: 'packing', instructions: 'Blue tissue paper' } };

test('the partner rejects modified, stale, future, misdirected and replayed requests', () => {
    const signed = { ...sign(request, 100), url };

    assert.equal(verify({ ...signed, body: signed.body.replace('Blue', 'Red') }, 101), undefined);
    assert.equal(verify({ ...signed, url: url.replace('update', 'read') }, 101), undefined);
    assert.equal(verify(signed, 160), undefined);
    assert.equal(verify(signed, 99), undefined);
    assert.deepEqual(verify(signed, 101), request.payload);
    assert.equal(verify(signed, 102), undefined);
});

test('the signer owns identity and validates the destination and data', () => {
    const signed = sign({ ...request, user_id: 'other' }, 100);

    assert.equal(JSON.parse(signed.body).user_id, 'demo-editor');
    assert.notEqual(signed.signature, sign(request, 100).signature);
    assert.equal(sign({ ...request, url: 'https://other.example/' }, 100), undefined);
    assert.equal(sign({ ...request, payload: { ...request.payload, key: 'billing' } }, 100), undefined);
    assert.equal(sign({ ...request, payload: { ...request.payload, user_id: 'other' } }, 100), undefined);
});

test('packing preferences accept only the account setting and no host record identifiers', () => {
    const read = { ...request, url: url.replace('update', 'read'), payload: { key: 'packing' } };

    assert.deepEqual(verify({ ...sign(read, 100), url: read.url }, 101), read.payload);
    assert.equal(sign({ ...read, payload: { ...read.payload, sku: 'TOTE' } }, 100), undefined);
    assert.equal(sign({ ...request, payload: { ...request.payload, id: 'listing-1' } }, 100), undefined);
    assert.equal(sign({ ...request, payload: { ...request.payload, instructions: ' ' } }, 100), undefined);
});
