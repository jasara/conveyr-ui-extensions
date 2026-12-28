import { Alert, Badge, Card, DescriptionList, DescriptionListItem, defineExtension, PrimaryButton, Stack, Textarea } from '@prepbusiness/ui-extensions';

defineExtension('order.details', ({ order }) => {
    let note = '';
    let saved = '';

    if (!order) return () => <Alert title="Order details" description="This app needs order access to display details from Conveyr." tone="info" />;

    return () => (
        <Card title={`Order ${order.orderId}`} slots={{ actions: <Badge text={order.status} tone="info" /> }}>
            <Stack gap="md">
                <DescriptionList slots={{ items: <DescriptionListItem label="Conveyr ID" value={order.id} /> }} />
                <Textarea label="Packing note" modelValue={note} disabled={false} onInput={(value) => { note = value.slice(0, 500); }} />
                {saved ? <Alert title="Note added" description={saved} tone="success" /> : null}
            </Stack>
            <PrimaryButton id="add-note" text="Add note" disabled={!note.trim()} onClick={() => { saved = note.trim(); }} />
        </Card>
    );
});
