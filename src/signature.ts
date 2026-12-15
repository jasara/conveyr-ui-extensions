export interface PartnerRequest {
    method: 'POST'
    url: string
    payload: Record<string, unknown>
}

export interface SignedRequest {
    body: string
    signature: string
}

type SignatureResponse = { type: 'signature', request: number, signed?: SignedRequest };

export class SignatureError extends Error {}

let sequence = 0;

export function fetchConveyrSignature({ method, url, payload }: PartnerRequest): Promise<SignedRequest> {
    const request = ++sequence;

    return new Promise((resolve, reject) => {
        function cleanup(): void {
            self.removeEventListener('message', receive);
            clearTimeout(timeout);
        }

        function receive({ data }: MessageEvent<SignatureResponse>): void {
            if (data.type !== 'signature' || data.request !== request) return;

            cleanup();
            if (data.signed) resolve(data.signed);
            else reject(new SignatureError('Conveyr declined to sign the request.'));
        }

        const timeout = setTimeout(() => {
            cleanup();
            reject(new SignatureError('Signature request timed out.'));
        }, 5000);

        self.addEventListener('message', receive);
        try {
            self.postMessage({ type: 'sign', request, method, url, payload });
        } catch (error) {
            cleanup();
            throw error;
        }
    });
}
