import { Alert, defineExtension, fetchConveyrSignature, Input, PrimaryButton, SignatureError } from '@prepbusiness/ui-extensions';

declare const partnerOrigin: string;

const preview = partnerOrigin === 'https://api.partner.example';
const url = `${partnerOrigin}/v1/settings/update`;
const prompt = preview
    ? 'Demo only. Conveyr signs the request, but no information is sent to a partner or saved.'
    : 'These instructions apply to shipments packed by your partner.';

defineExtension('app.settings', () => {
    let instructions = '';
    let feedback = prompt;
    let complete = false;
    let busy = false;

    function canSubmit(): boolean {
        return !busy && !complete && instructions.trim().length > 0 && instructions.length <= 200;
    }

    async function submit(): Promise<void> {
        if (!canSubmit()) return;

        busy = true;
        try {
            const payload = { packingInstructions: instructions.trim() };
            const { body, signature } = await fetchConveyrSignature({ method: 'POST', url, payload });

            // The seeded origin is reserved and has no server. Never simulate success for a real partner.
            if (preview) {
                feedback = 'Conveyr signed the example request. No changes were saved.';
                complete = true;
                return;
            }

            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Conveyr-Signature': signature },
                body,
                credentials: 'omit',
                redirect: 'error',
                signal: AbortSignal.timeout(4000),
            });

            complete = response.ok;
            feedback = complete ? 'The partner accepted your instructions.' : 'The partner declined the request. You can try again.';
        } catch (error) {
            if (!(error instanceof SignatureError || error instanceof TypeError
                || (error instanceof DOMException && error.name === 'TimeoutError'))) throw error;

            feedback = 'Could not complete the signed request. Try again.';
        } finally {
            busy = false;
        }
    }

    return () => (
        <>
            <Alert id="details" title="Packing preferences" description={feedback} tone={complete ? 'success' : 'info'} />
            <Input
                id="instructions"
                label="Packing instructions"
                hint="Up to 200 characters"
                modelValue={instructions}
                disabled={busy}
                onInput={(value) => {
                    if (busy) return;

                    instructions = value;
                    feedback = prompt;
                    complete = false;
                }}
            />
            <PrimaryButton id="save" text={preview ? 'Simulate save' : 'Save settings'} disabled={!canSubmit()} onClick={submit} />
        </>
    );
});
