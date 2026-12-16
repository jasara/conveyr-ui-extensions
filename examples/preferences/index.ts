import { definePartnerExtension, fetchConveyrSignature, SignatureError } from '@jasara/conveyr-ui-extensions';

declare const partnerOrigin: string;

definePartnerExtension(() => {
    let instructions = '';
    let draft = '';
    let feedback = 'Load your default packing instructions from the partner.';
    let busy = false;

    async function submit(action: 'read' | 'update'): Promise<void> {
        if (busy) return;
        busy = true;

        try {
            const url = `${partnerOrigin}/v1/preferences/${action}`;
            const payload = action === 'read' ? { key: 'packing' } : { key: 'packing', instructions: draft.trim() };
            const { body, signature } = await fetchConveyrSignature({ method: 'POST', url, payload });

            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Conveyr-Signature': signature },
                body,
                credentials: 'omit',
                redirect: 'error',
                signal: AbortSignal.timeout(4000),
            });

            if (!response.ok) {
                feedback = 'The partner declined this request. Your draft is still available.';
                return;
            }

            const result: unknown = await response.json();
            if (!result || typeof result !== 'object' || !('instructions' in result) || typeof result.instructions !== 'string'
                || !result.instructions.trim() || result.instructions.length > 100) {
                feedback = 'The partner returned invalid packing instructions.';
                return;
            }

            instructions = result.instructions;
            feedback = action === 'update' ? 'Saved at the partner' : 'Current instructions';
        } catch (error) {
            if (!(error instanceof SignatureError || error instanceof TypeError || error instanceof SyntaxError
                || (error instanceof DOMException && error.name === 'TimeoutError'))) throw error;

            feedback = 'Could not complete the signed request. Try again.';
        } finally {
            busy = false;
        }
    }

    return () => [
        {
            id: 'details', element: 'Alert',
            properties: { title: 'Packing preferences', description: instructions ? `${feedback} · ${instructions}` : feedback, tone: 'info' },
        },
        {
            id: 'read', element: 'PrimaryButton',
            properties: { text: 'Load preference', disabled: busy },
            onClick: () => submit('read'),
        },
        {
            id: 'instructions', element: 'Input',
            properties: { label: 'New packing instructions', hint: 'Up to 100 characters' },
            onInput(value) {
                draft = value;
            },
        },
        {
            id: 'save', element: 'PrimaryButton',
            properties: { text: 'Save preference', disabled: busy || !instructions || !draft.trim() || draft.length > 100 || draft.trim() === instructions },
            onClick: () => submit('update'),
        },
    ];
});
