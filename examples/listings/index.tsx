import { Alert, defineExtension } from '@prepbusiness/ui-extensions';

defineExtension('listing.details', ({ listing }) => () => (
    <Alert
        id="listing"
        title={listing?.title || 'Conveyr listing'}
        description={listing
            ? `SKU: ${listing.sku} - Sync status: ${listing.status}`
            : 'This app needs listing access to display details from Conveyr.'}
        tone="info"
    />
));
