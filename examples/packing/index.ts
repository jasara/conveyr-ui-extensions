import { defineOrderExtension } from '@jasara/conveyr-ui-extensions';
import './probe';

defineOrderExtension((order) => {
    let note = '';
    let saved = '';

    return () => [
        {
            id: 'summary',
            element: 'Alert',
            properties: {
                title: `Order ${order.number} · ${order.destination}`,
                description: saved
                    ? `Saved in this demo: ${saved}`
                    : `${order.items} items ready to pack. Add a note for the packing team.`,
                tone: saved ? 'success' : 'info',
            },
        },
        {
            id: 'note',
            element: 'Input',
            properties: { label: 'Packing note', hint: `${note.length} of 500 characters` },
            onInput(value) {
                note = value;
            },
        },
        {
            id: 'save',
            element: 'PrimaryButton',
            properties: { text: 'Save note', disabled: !note.trim() || note.trim() === saved },
            async onClick() {
                const submitted = note.trim();

                await new Promise(resolve => setTimeout(resolve, 1200));

                saved = submitted;
            },
        },
    ];
});
