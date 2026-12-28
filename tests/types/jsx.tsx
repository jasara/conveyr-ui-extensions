// Checked by npm run check-types. Each expectation fails the build if the SDK types loosen.
import { Badge, Card, defineExtension, definePartnerExtension, Fragment, Input, PrimaryButton, Stack, Switch, Table, TableCell, TableRow, Tabs, type Component } from '@prepbusiness/ui-extensions';

defineExtension('order.details', ({ order }) => () => <Badge text={order?.orderId ?? 'None'} />);
defineExtension('inbound_shipment.details', ({ inboundShipment }) => () => <Badge text={inboundShipment?.name ?? inboundShipment?.id ?? 'None'} />);
// @ts-expect-error Order details never receive a listing.
defineExtension('order.details', ({ listing }) => () => <Badge text={listing?.title ?? ''} />);
// @ts-expect-error The dashboard receives no entity.
defineExtension('dashboard', ({ order }) => () => <Badge text={String(order)} />);
// @ts-expect-error Only backend targets are accepted.
defineExtension('orders.details', () => () => null);

const legacy: Component = { id: 'legacy', element: 'Badge', properties: { text: 'Legacy' } };

definePartnerExtension(({ listing, outboundShipment }) => () => [
    <Stack gap="sm" key="stack">
        <Switch label="Wrap" modelValue={false} onInput={(value: boolean) => value} />
        {listing ? legacy : null}
    </Stack>,
    { id: 'plain', element: 'Switch', properties: { label: 'Plain', modelValue: true }, onInput(value) { value satisfies boolean; } },
    <>
        <Table caption="Rows" slots={{ header: <TableRow><TableCell text="Head" /></TableRow> }}>
            <TableRow><TableCell text={outboundShipment?.name ?? ''} /></TableRow>
        </Table>
        <Tabs label="Tabs" tabs={[{ id: 'first', label: 'First' }]} modelValue="first" onInput={() => {}} slots={{ 'panel-first': <Badge text="First" /> }} />
    </>,
    <Fragment key="fragment"><Input label="Name" hint="" onInput={(value: string) => value} /></Fragment>,
]);

const checks = [
    // @ts-expect-error Unknown properties are rejected.
    <Badge text="Badge" colour="red" />,
    // @ts-expect-error Required properties are enforced.
    <Badge />,
    // @ts-expect-error Clickable components need onClick.
    <PrimaryButton text="Save" disabled={false} />,
    // @ts-expect-error Input handlers receive the schema's value type.
    <Switch label="Wrap" modelValue={false} onInput={(value: string) => value} />,
    // @ts-expect-error Components without a default slot take no children.
    <Badge text="Badge"><Badge text="Nested" /></Badge>,
    // @ts-expect-error Text is passed through properties, not children.
    <Stack>Text</Stack>,
    // @ts-expect-error Only declared named slots are accepted.
    <Card slots={{ sidebar: <Badge text="Badge" /> }} />,
    // @ts-expect-error Lowercase host tags are not supported.
    <div />,
];
void checks;
