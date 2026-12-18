import { definePartnerExtension } from '@jasara/conveyr-ui-extensions';

definePartnerExtension(() => {
    let wrap = false;
    let saved = false;

    return () => [{
        id: 'packing', element: 'Card', properties: { title: 'Packing preferences' },
        children: [{
            id: 'content', element: 'Stack', properties: { gap: 'lg' },
            children: [
                {
                    id: 'wrap', element: 'Switch', properties: { label: 'Wrap fragile items', modelValue: wrap },
                    onInput(value) {
                        wrap = value;
                        saved = false;
                    },
                },
                {
                    id: 'summary', element: 'Table', properties: { caption: 'Shipping rules' },
                    slots: {
                        header: [{
                            id: 'heading', element: 'TableRow', properties: {},
                            children: [{ id: 'rule', element: 'TableHeaderCell', properties: { text: 'Packaging' } }],
                        }],
                    },
                    children: [{
                        id: 'line', element: 'TableRow', properties: {},
                        children: [{
                            id: 'cell', element: 'TableCell', properties: {},
                            children: [{ id: 'result', element: 'Badge', properties: { text: wrap ? 'Wrapped' : 'Standard' } }],
                        }],
                    }],
                },
            ],
        }],
        slots: {
            footer: [{
                id: 'apply', element: 'ConfirmDialog',
                properties: {
                    trigger: saved ? 'Applied' : 'Apply preferences',
                    title: 'Apply packing preferences?',
                    description: 'This example only updates the preview.',
                    confirmLabel: 'Apply',
                },
                onClick() {
                    saved = true;
                },
            }],
        },
    }];
});
