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

export type SignedAccountType = 'merchant' | 'service_provider';

// The compact JSON body Conveyr signs. IDs are UUID strings and the partner payload is nested under payload.
export interface SignedEnvelope<Payload extends Record<string, unknown> = Record<string, unknown>> {
    version: 1
    app_id: string
    grant_id: string
    user_id: string
    account_type: SignedAccountType
    account_id: string
    method: string
    url: string
    // Unix seconds.
    issued_at: number
    // At least 32 lowercase hex characters.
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
    appId: string
    // The absolute URL the partner serves, e.g. https://api.partner.example/v1/settings/update.
    url: string
    // Defaults to POST.
    method?: string
    // Records a nonce and returns false if it was already used. Share the store across servers and keep entries for longer than maxAge + clockSkew, the longest a nonce stays valid.
    consumeNonce: (nonce: string, request: VerifiedSignedRequest) => boolean | Promise<boolean>
    // Maximum age in seconds. Defaults to 60.
    maxAge?: number
    // Allowed clock skew in seconds for requests issued in the future. Defaults to 5.
    clockSkew?: number
    // Current time in milliseconds. Defaults to Date.now.
    now?: () => number
}

const fields = ['version', 'app_id', 'grant_id', 'user_id', 'account_type', 'account_id', 'method', 'url', 'issued_at', 'nonce', 'payload'] as const;
const accountTypes: readonly string[] = ['merchant', 'service_provider'] satisfies SignedAccountType[];
const header = /^v1=([0-9a-f]{64})$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nonce = /^[0-9a-f]{32,}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
    return typeof value === 'string' && uuid.test(value);
}

function isText(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

function fail(code: SignatureVerificationCode, message: string): never {
    throw new SignatureVerificationError(code, message);
}

// Verifies a request a worker forwarded with fetchConveyrSignature. Resolves with the signed envelope or rejects with SignatureVerificationError.
// The caller still checks the signed user, account and grant against its own identity links and authorizes the action.
export async function verifySignedRequest<Payload extends Record<string, unknown> = Record<string, unknown>>(
    options: VerifySignedRequestOptions,
): Promise<VerifiedSignedRequest<Payload>> {
    const { body, signature, key, appId, url, method = 'POST', consumeNonce, maxAge = 60, clockSkew = 5, now = Date.now } = options;
    if (!isText(key) || !/^[\x20-\x7e]+$/.test(key)) throw new TypeError('The signing key must be printable ASCII text.');
    if (!isId(appId)) throw new TypeError('appId must be the UUID of the app the key belongs to.');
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
    for (const name of ['method', 'url'] as const) {
        if (!isText(envelope[name])) fail('invalid_envelope', `The signed body must include ${name}.`);
    }
    if (typeof envelope.account_type !== 'string' || !accountTypes.includes(envelope.account_type)) {
        fail('invalid_envelope', 'The signed body must include account_type as merchant or service_provider.');
    }
    if (typeof envelope.nonce !== 'string' || !nonce.test(envelope.nonce)) fail('invalid_envelope', 'The signed body must include nonce as at least 32 lowercase hex characters.');
    if (!isRecord(envelope.payload)) fail('invalid_envelope', 'The signed body must include a payload object.');
    if (!Number.isSafeInteger(envelope.issued_at) || (envelope.issued_at as number) <= 0) {
        fail('invalid_envelope', 'The signed body must include issued_at as whole Unix seconds.');
    }
    const issuedAt = new Date((envelope.issued_at as number) * 1000);

    // 5. Match the app, method and URL this server expects.
    if ((envelope.app_id as string).toLowerCase() !== appId.toLowerCase()) fail('app_mismatch', 'The request was signed for another app.');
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
