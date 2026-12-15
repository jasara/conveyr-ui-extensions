import {
    MUTATION_TYPE_INSERT_CHILD,
    MUTATION_TYPE_UPDATE_PROPERTY,
    NODE_TYPE_ELEMENT,
    ROOT_ID,
    type RemoteMutationRecord,
} from '@remote-dom/core';

// Bypass the SDK on purpose to exercise the host's independent allowlist.
self.addEventListener('message', ({ data }: MessageEvent<{ type: string }>) => {
    if (data.type !== 'probe') return;

    const html = '<b>Untrusted HTML</b>';
    const records: RemoteMutationRecord[] = [
        [MUTATION_TYPE_INSERT_CHILD, ROOT_ID, {
            id: 'html', type: NODE_TYPE_ELEMENT, element: 'div', properties: { innerHTML: html }, children: [],
        }, 3],
        [MUTATION_TYPE_UPDATE_PROPERTY, 'summary', 'innerHTML', html],
        [MUTATION_TYPE_UPDATE_PROPERTY, 'summary', 'style', 'display:none'],
        [MUTATION_TYPE_UPDATE_PROPERTY, 'note', 'inputClass', 'hidden'],
        [MUTATION_TYPE_UPDATE_PROPERTY, 'save', 'class', 'hidden'],
    ];

    self.postMessage({ type: 'mutate', records });
});
