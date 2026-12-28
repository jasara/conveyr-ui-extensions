import { createHmac, timingSafeEqual } from 'node:crypto';

export type SignatureVerificationCode =
    | 'malformed_signature'
    | 'invalid_signature'
    | 'malformed_body'
    | 'unsupported_version'
    | 'invalid_envelope'
    | 'app_mismatch'
    | 'method_mismatch'
    | 'url_mismatch'
    | 'expired'
    | 'issued_in_future'
    | 'replayed_nonce';

export class SignatureVerificationError extends Error {
    readonly code: SignatureVerificationCode;

    constructor(code: SignatureVerificationCode, message: string) {
        super(message);
        this.name = 'SignatureVerificationError';
        this.code = code;
    }
}

export type SignedId = string | number;

// The JSON body Conveyr signs. The partner payload is nested under payload.
export interface SignedEnvelope<Payload extends Record<string, unknown> = Record<string, unknown>> {
    version: 1
    app_id: SignedId
    method: string
    url: string
    grant_id: SignedId
    user_id: SignedId
    account_type: string
    account_id: SignedId
    issued_at: string | number
    nonce: string
    payload: Payload
}

export interface VerifiedSignedRequest<Payload extends Record<string, unknown> = Record<string, unknown>> extends SignedEnvelope<Payload> {
    // issued_at as a Date.
    issuedAt: Date
}

export interface VerifySignedRequestOptions {
    // The exact request body, before any JSON parsing.
    body: string | Uint8Array
    // The Conveyr-Signature header.
    signature: string | readonly string[] | null | undefined
    // The app signing key. It is used as ASCII text.
    key: string
    // The app ID the key belongs to.
    appId: SignedId
    // The absolute URL the partner serves, e.g. https://api.partner.example/v1/settings/update.
    url: string
    // Defaults to POST.
    method?: string
    // Records a nonce and returns false if it was already used. Share the store across servers and keep entries for at least maxAge.
    consumeNonce: (nonce: string, request: VerifiedSignedRequest) => boolean | Promise<boolean>
    // Maximum age in seconds. Defaults to 60.
    maxAge?: number
    // Allowed clock skew in seconds for requests issued in the future. Defaults to 5.
    clockSkew?: number
    // Current time in milliseconds. Defaults to Date.now.
    now?: () => number
}

const fields = ['version', 'app_id', 'method', 'url', 'grant_id', 'user_id', 'account_type', 'account_id', 'issued_at', 'nonce', 'payload'] as const;
const header = /^v1=([0-9a-f]{64})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is SignedId {
    return (typeof value === 'string' && value.length > 0) || (Number.isSafeInteger(value) && (value as number) > 0);
}

function isText(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

// issued_at is Unix seconds or an ISO 8601 timestamp with a time zone.
function parseIssuedAt(value: unknown): Date | undefined {
    if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? new Date(value * 1000) : undefined;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return undefined;

    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? undefined : date;
}

function fail(code: SignatureVerificationCode, message: string): never {
    throw new SignatureVerificationError(code, message);
}

// Verifies a request a worker forwarded with fetchConveyrSignature. Resolves with the signed envelope or rejects with SignatureVerificationError.
export async function verifySignedRequest<Payload extends Record<string, unknown> = Record<string, unknown>>(
    options: VerifySignedRequestOptions,
): Promise<VerifiedSignedRequest<Payload>> {
    const { body, signature, key, appId, url, method = 'POST', consumeNonce, maxAge = 60, clockSkew = 5, now = Date.now } = options;
    if (!isText(key) || !/^[\x20-\x7e]+$/.test(key)) throw new TypeError('The signing key must be printable ASCII text.');
    if (!isId(appId)) throw new TypeError('appId must be the app ID the key belongs to.');
    if (typeof consumeNonce !== 'function') throw new TypeError('consumeNonce is required to prevent replays.');
    if (!(maxAge > 0) || !(clockSkew >= 0)) throw new TypeError('maxAge must be positive and clockSkew must not be negative.');

    // 1. Read the v1 signature from the header.
    const match = typeof signature === 'string' ? header.exec(signature) : null;
    if (!match) fail('malformed_signature', 'Conveyr-Signature must be v1= followed by 64 lowercase hex characters.');

    // 2. Compare the HMAC-SHA256 of the exact body bytes in constant time.
    const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
    const expected = createHmac('sha256', Buffer.from(key, 'ascii')).update(bytes).digest();
    if (!timingSafeEqual(expected, Buffer.from(match[1]!, 'hex'))) fail('invalid_signature', 'The signature does not match the body.');

    // 3. Parse the signed body.
    let envelope: unknown;
    try {
        envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
        fail('malformed_body', 'The signed body is not UTF-8 JSON.');
    }
    if (!isRecord(envelope)) fail('malformed_body', 'The signed body must be a JSON object.');

    // 4. Validate the version 1 envelope.
    if (envelope.version !== 1) fail('unsupported_version', 'Only version 1 signed requests are supported.');
    const unknown = Object.keys(envelope).find(name => !(fields as readonly string[]).includes(name));
    if (unknown !== undefined) fail('invalid_envelope', `The signed body has an unsupported field ${unknown}.`);
    for (const name of ['app_id', 'grant_id', 'user_id', 'account_id'] as const) {
        if (!isId(envelope[name])) fail('invalid_envelope', `The signed body must include ${name}.`);
    }
    for (const name of ['method', 'url', 'account_type', 'nonce'] as const) {
        if (!isText(envelope[name])) fail('invalid_envelope', `The signed body must include ${name}.`);
    }
    if (!isRecord(envelope.payload)) fail('invalid_envelope', 'The signed body must include a payload object.');
    const issuedAt = parseIssuedAt(envelope.issued_at);
    if (!issuedAt) fail('invalid_envelope', 'The signed body must include issued_at as Unix seconds or an ISO 8601 timestamp.');

    // 5. Match the app, method and URL this server expects.
    if (String(envelope.app_id) !== String(appId)) fail('app_mismatch', 'The request was signed for another app.');
    if (envelope.method !== method.toUpperCase()) fail('method_mismatch', `The request was signed for ${String(envelope.method)}, not ${method.toUpperCase()}.`);
    if (envelope.url !== url) fail('url_mismatch', 'The request was signed for another URL.');

    // 6. Enforce the lifetime.
    const age = (now() - issuedAt.getTime()) / 1000;
    if (age > maxAge) fail('expired', `The signed request is older than ${maxAge} seconds.`);
    if (age < -clockSkew) fail('issued_in_future', 'The signed request was issued in the future.');

    // 7. Accept each nonce once.
    const verified = { ...envelope, issuedAt } as unknown as VerifiedSignedRequest<Payload>;
    if (await consumeNonce(verified.nonce, verified) !== true) fail('replayed_nonce', 'The signed request was already used.');

    return verified;
}
