import { defineListingExtension, fetchConveyrSignature, SignatureError } from '@jasara/conveyr-ui-extensions';

defineListingExtension((listing) => {
    let title = '';
    let draft = '';
    let feedback = 'Load the title from the partner service.';
    let busy = false;

    async function submit(action: 'read' | 'update'): Promise<void> {
        if (busy) return;
        busy = true;

        try {
            const url = `http://127.0.0.1:4389/v1/listings/${action}`;
            const payload = action === 'read' ? { id: listing.id } : { id: listing.id, title: draft.trim() };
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
            if (!result || typeof result !== 'object' || !('title' in result) || typeof result.title !== 'string') {
                feedback = 'The partner returned an invalid listing.';
                return;
            }

            title = result.title;
            feedback = action === 'update' ? 'Saved at the partner' : 'Current partner title';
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
            properties: { title: listing.sku, description: title ? `${feedback} · ${title}` : feedback, tone: 'info' },
        },
        {
            id: 'read', element: 'PrimaryButton',
            properties: { text: 'Load listing', disabled: busy },
            onClick: () => submit('read'),
        },
        {
            id: 'title', element: 'Input',
            properties: { label: 'New listing title', hint: 'Up to 100 characters' },
            onInput(value) {
                draft = value;
            },
        },
        {
            id: 'save', element: 'PrimaryButton',
            properties: { text: 'Update listing', disabled: busy || !title || !draft.trim() || draft.length > 100 || draft.trim() === title },
            onClick: () => submit('update'),
        },
    ];
});
