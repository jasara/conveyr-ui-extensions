import { definePartnerExtension } from '@jasara/conveyr-ui-extensions';

definePartnerExtension(({ listing }) => () => [
    {
        id: 'listing',
        element: 'Alert',
        properties: {
            title: listing?.title || 'Conveyr listing',
            description: listing
                ? `SKU: ${listing.sku} - Sync status: ${listing.status}`
                : 'This app needs listing access to display details from Conveyr.',
            tone: 'info',
        },
    },
]);
