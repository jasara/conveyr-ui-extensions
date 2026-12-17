import { definePartnerExtension, fetchConveyrSignature, SignatureError } from '@jasara/conveyr-ui-extensions';

declare const partnerOrigin: string;

interface PartnerListing {
    id: string
    sku: string
    title: string
}

function isListing(value: unknown): value is PartnerListing {
    return typeof value === 'object' && value !== null
        && 'id' in value && typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 128
        && 'sku' in value && typeof value.sku === 'string' && value.sku.length > 0 && value.sku.length <= 100
        && 'title' in value && typeof value.title === 'string' && value.title.trim().length > 0 && value.title.length <= 100;
}

definePartnerExtension(() => {
    let listings: PartnerListing[] = [];
    let options: { value: string, label: string }[] = [];
    let selected: PartnerListing | undefined;
    const drafts = new Map<string, string>();
    let feedback = 'Load listings from your partner account.';
    let busy = false;

    function select(listing: PartnerListing | undefined): void {
        selected = listing;
        feedback = listing ? `Current title · ${listing.title}` : 'No partner listings found.';
    }

    async function submit(action: 'list' | 'update'): Promise<void> {
        if (busy) return;

        const current = selected;
        const title = current && drafts.get(current.id)?.trim();
        if (action === 'update' && (!current || !title || title.length > 100 || title === current.title)) return;

        busy = true;
        try {
            const url = `${partnerOrigin}/v1/listings/${action}`;
            const payload = action === 'list' ? { limit: 20 } : { id: current?.id, title };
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
                feedback = 'The partner declined this request. Your edits are still available.';
                return;
            }

            const result: unknown = await response.json();
            if (action === 'list') {
                if (!result || typeof result !== 'object' || !('listings' in result)
                    || !Array.isArray(result.listings) || result.listings.length > 20 || !result.listings.every(isListing)
                    || new Set(result.listings.map(item => item.id)).size !== result.listings.length) {
                    feedback = 'The partner returned an invalid list.';
                    return;
                }

                listings = result.listings;
                for (const id of drafts.keys()) {
                    if (!listings.some(item => item.id === id)) drafts.delete(id);
                }
                select(listings.find(item => item.id === current?.id) ?? listings[0]);
            } else {
                if (!current || !result || typeof result !== 'object' || !('listing' in result)
                    || !isListing(result.listing) || result.listing.id !== current.id) {
                    feedback = 'Could not confirm the saved listing. Reload to check its title.';
                    return;
                }

                const saved = result.listing;
                drafts.delete(saved.id);
                listings = listings.map(item => item.id === saved.id ? saved : item);
                select(saved);
                feedback = `Saved at the partner · ${saved.title}`;
            }

            options = listings.map(item => ({ value: item.id, label: `${item.sku} · ${item.title}` }));
        } catch (error) {
            if (!(error instanceof SignatureError || error instanceof TypeError || error instanceof SyntaxError
                || (error instanceof DOMException && error.name === 'TimeoutError'))) throw error;

            feedback = 'Could not complete the signed request. Try again.';
        } finally {
            busy = false;
        }
    }

    return () => {
        const draft = selected ? drafts.get(selected.id) ?? selected.title : '';

        return [
            {
                id: 'details', element: 'Alert',
                properties: { title: 'Partner catalogue', description: feedback, tone: 'info' },
            },
            {
                id: 'load', element: 'PrimaryButton',
                properties: { text: 'Load listings', disabled: busy },
                onClick: () => submit('list'),
            },
            {
                id: 'listing', element: 'NativeSelect',
                properties: { label: 'Partner listing', options, modelValue: selected?.id ?? '', disabled: busy || !selected },
                onInput(value) {
                    const listing = listings.find(item => item.id === value);
                    if (!busy && listing) select(listing);
                },
            },
            {
                id: 'title', element: 'Input',
                properties: { label: 'Listing title', hint: 'Up to 100 characters', modelValue: draft, disabled: busy || !selected },
                onInput(value) {
                    if (!selected || busy) return;
                    if (value === selected.title) drafts.delete(selected.id);
                    else drafts.set(selected.id, value);
                },
            },
            {
                id: 'save', element: 'PrimaryButton',
                properties: { text: 'Save title', disabled: busy || !selected || !draft.trim() || draft.length > 100 || draft.trim() === selected.title },
                onClick: () => submit('update'),
            },
        ];
    };
});
