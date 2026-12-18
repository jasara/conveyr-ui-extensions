// Generated from conveyr-ui/resources/js/uiExtensions/schemaV1.ts by npm run sync:schema. Do not edit.
// This file is also the source of the partner SDK types. Keep it independent of Vue and the host.
type Validator<T> = (value: unknown, origins: readonly string[]) => value is T;
type Infer<Rule> = Rule extends Validator<infer T> ? T : never;
type Fields = Record<string, Validator<unknown>>;
type Properties<Shape extends Fields> = {
    [Key in keyof Shape as undefined extends Infer<Shape[Key]> ? never : Key]: Infer<Shape[Key]>
} & {
    [Key in keyof Shape as undefined extends Infer<Shape[Key]> ? Key : never]?: Infer<Shape[Key]>
};

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

function object<Shape extends Fields>(fields: Shape): Validator<Properties<Shape>> {
    const entries = Object.entries(fields);

    return (value, origins): value is Properties<Shape> => isRecord(value)
        && Object.keys(value).every(key => Object.hasOwn(fields, key))
        && entries.every(([key, validate]) => validate(value[key], origins));
}

function optional<T>(validate: Validator<T>): Validator<T | undefined> {
    return (value, origins): value is T | undefined => value === undefined || validate(value, origins);
}

function either<A, B>(first: Validator<A>, second: Validator<B>): Validator<A | B> {
    return (value, origins): value is A | B => first(value, origins) || second(value, origins);
}

function choices<const T extends string | number>(...allowed: T[]): Validator<T> {
    const values = new Set<unknown>(allowed);

    return (value): value is T => values.has(value);
}

function list<T>(item: Validator<T>, key?: keyof T): Validator<T[]> {
    return (value, origins): value is T[] => {
        // Structured cloning preserves extra keys that can shadow array methods in Vue.
        if (!Array.isArray(value) || value.length > 20 || Object.keys(value).length !== value.length) return false;

        const seen = new Set<unknown>();
        for (const entry of value) {
            if (!item(entry, origins)) return false;
            if (key === undefined) continue;
            if (seen.has(entry[key])) return false;
            seen.add(entry[key]);
        }

        return true;
    };
}

function string(maximum: number, minimum = 0): Validator<string> {
    return (value): value is string => typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

function integer(minimum: number, maximum: number): Validator<number> {
    return (value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

const boolean = (value: unknown): value is boolean => typeof value === 'boolean';
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
const empty = (value: unknown): value is null => value === null;
const currency = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const destination: Validator<string> = (value, origins): value is string => {
    if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value)) return false;

    const url = new URL(value);

    return url.protocol === 'https:' && origins.includes(url.origin)
        && (value === url.origin || value === url.origin + url.pathname + url.search + url.hash);
};

const text = string(4096);
const label = string(256, 1);
export const fieldValueLimit = 500;
const fieldValue = string(fieldValueLimit);
const tone = choices('neutral', 'brand', 'info', 'success', 'warning', 'critical');
const solidTone = choices('neutral', 'info', 'success', 'warning', 'critical');
const size = choices('sm', 'md', 'lg');
const space = choices('none', '2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl');
const icon = choices(
    'check', 'check-circle', 'calendar', 'clock', 'cog', 'cube', 'plus-circle', 'document-text',
    'arrow-left', 'arrow-right', 'arrow-path', 'ellipsis-horizontal', 'ellipsis-vertical', 'shopping-cart',
    'clipboard-document', 'document-duplicate', 'list-bullet', 'archive-box', 'currency-dollar', 'bell',
);
const disabled = optional(boolean);
const layout = {
    gap: optional(space),
    align: optional(choices('start', 'center', 'end', 'stretch', 'baseline')),
    distribute: optional(choices('start', 'center', 'end', 'between')),
};
const stat = { label, value: either(text, number), unit: optional(label), tone: optional(choices('neutral', 'success', 'warning', 'critical')) };
const notice = { title: text, description: text, tone };
const loading = { label, description: optional(text), size: optional(size) };
const button = { text: label, disabled, size: optional(size), icon: optional(icon) };
const tonedButton = { ...button, tone: optional(tone) };
const iconButton = { label, icon, disabled, size: optional(size) };
const link = { href: destination, text: label };
const action = object({ kind: choices('action'), id: identifier, label, disabled });
const menu = { label, items: list(action, 'id'), disabled };
const split = { primary: action, items: menu.items, menuLabel: label, disabled };
const overlay = { trigger: label, title: label };
const tabs = { label, tabs: list(object({ id: identifier, label, disabled }), 'id'), modelValue: identifier };
const field = { label, hint: optional(text), disabled };
const stringField = { ...field, modelValue: fieldValue };
const options = list(object({ label: string(256), value: string(128, 1) }), 'value');
const select = { ...field, options, modelValue: string(128) };
const selection = { label, checked: boolean, disabled };
const columnCount = integer(1, 20);
const count = integer(0, 1_000_000_000);
const page = integer(1, 1_000_000_000);
const pageSize = integer(1, 1000);
const filterClause = object({
    field: identifier,
    operator: choices('equals', 'notEquals', 'contains', 'notContains', 'lessThan', 'greaterThan', 'lessThanOrEqual', 'greaterThanOrEqual'),
    value: fieldValue,
});
const clauses = list(filterClause, 'field');
const definitions = list(object({ field: identifier, label, type: choices('string', 'number', 'date') }), 'field');

const inputs = { string: text, boolean, number, nullableNumber: either(number, empty), strings: list(string(128)), clauses };
type InputKind = keyof typeof inputs;

function component<Shape extends Fields, const Slots extends string = never, const Input extends InputKind | undefined = undefined, const Click extends boolean = false>(
    fields: Shape, options: { slots?: Slots[], input?: Input, click?: Click } = {},
): { validate: Validator<Properties<Shape>>, slots?: Slots[], input?: Input, click?: Click } {
    return { validate: object(fields), ...options };
}

// Existing input-only workers omit both modelValue and disabled.
const absent = (value: unknown): value is undefined => value === undefined;
const input = either(
    object({ label: text, hint: text, modelValue: absent, disabled: absent }),
    object({ label: text, hint: text, modelValue: fieldValue, disabled: boolean }),
);

export const schemaV1 = {
    Stack: component(layout, { slots: ['default'] }),
    Inline: component({ ...layout, wrap: optional(boolean) }, { slots: ['default'] }),
    Box: component({ padding: optional(space), bordered: optional(boolean), surface: optional(choices('none', 'default', 'subtle')) }, { slots: ['default'] }),
    Card: component({ title: optional(text), padding: optional(space) }, { slots: ['default', 'header', 'actions', 'footer'] }),
    CardDisclosure: component({ title: label, disabled, padding: optional(space) }, { slots: ['default'] }),
    Disclosure: component({ title: label, disabled }, { slots: ['default'] }),
    Divider: component({ label: optional(label), orientation: optional(choices('horizontal', 'vertical')) }),
    Alert: component(notice, { slots: ['actions'] }),
    AlertBanner: component({ description: text, tone }, { slots: ['actions'] }),
    OutlinedAlert: component(notice, { slots: ['actions'] }),
    Badge: component({ text: label, tone: optional(tone), dot: optional(boolean) }, { slots: ['actions'] }),
    BadgeAction: component({ label, icon }, { click: true }),
    Icon: component({ name: icon, label: optional(label), tone: optional(tone), size: optional(size) }),
    EmptyState: component({ title: label, description: optional(text) }, { slots: ['action'] }),
    InlineEmptyState: component({ title: label, description: optional(text) }, { slots: ['action'] }),
    DescriptionList: component({ columns: optional(choices(2, 3, 4)), gap: optional(space) }, { slots: ['items'] }),
    DescriptionListItem: component({ label, value: optional(either(text, number)) }, { slots: ['value'] }),
    CaptionStat: component(stat),
    CompactStat: component(stat),
    ProminentStat: component(stat),
    Stat: component(stat),
    Money: component({ amount: number, currency, precision: optional(choices('standard', 'six-decimal')) }),
    ProgressBar: component({ value: number, label, max: optional(number), tone: optional(tone), showValue: optional(boolean) }),
    ProgressRing: component({ value: number, label, max: optional(number), tone: optional(tone) }),
    Spinner: component({ label, size: optional(size), tone: optional(tone) }),
    LoadingText: component({ label }),
    LoadingCallout: component(loading),
    LoadingPanel: component(loading),
    LoadingState: component(loading),
    StackedLoadingState: component(loading),

    Input: { ...component({}, { input: 'string' }), validate: input },
    NativeSelect: component({ label: text, modelValue: string(128), options, disabled: boolean }, { input: 'string' }),
    Textarea: component({ ...stringField, rows: optional(integer(1, 12)) }, { input: 'string' }),
    SearchInput: component(stringField, { input: 'string' }),
    DateField: component(stringField, { input: 'string' }),
    DateTimeField: component(stringField, { input: 'string' }),
    TimeField: component(stringField, { input: 'string' }),
    NumberInput: component({ ...field, modelValue: either(number, empty) }, { input: 'nullableNumber' }),
    Checkbox: component({ ...field, modelValue: boolean }, { input: 'boolean' }),
    Switch: component({ ...field, modelValue: boolean }, { input: 'boolean' }),
    Combobox: component(select, { input: 'string' }),
    Select: component(select, { input: 'string' }),
    MultiSelect: component({ ...field, options, modelValue: list(string(128)) }, { input: 'strings' }),
    RadioCardGroup: component(select, { input: 'string' }),
    RadioGroup: component(select, { input: 'string' }),
    SegmentedRadioGroup: component(select, { input: 'string' }),
    Tabs: component(tabs, { slots: ['panel-*'], input: 'string' }),
    VerticalTabs: component(tabs, { slots: ['panel-*'], input: 'string' }),

    ActionArea: component({ text: label, disabled }, { click: true }),
    PrimaryButton: component({ text, disabled: boolean }, { click: true }),
    SecondaryButton: component(tonedButton, { click: true }),
    PlainButton: component(tonedButton, { click: true }),
    SolidButton: component({ ...button, tone: optional(solidTone) }, { click: true }),
    TonalButton: component(tonedButton, { click: true }),
    IconButton: component({ ...iconButton, tone: optional(tone) }, { click: true }),
    PrimaryIconButton: component(iconButton, { click: true }),
    SecondaryIconButton: component({ ...iconButton, tone: optional(tone) }, { click: true }),
    SolidIconButton: component({ ...iconButton, tone: optional(solidTone) }, { click: true }),
    CopyIconButton: component({ value: fieldValue, disabled }),
    CopyTextButton: component({ value: fieldValue, disabled }),
    Link: component(link),
    PlainLink: component(link),
    PrimaryButtonLink: component(link),
    SecondaryButtonLink: component(link),
    SolidButtonLink: component(link),
    IconMenu: component({ ...menu, icon }, { input: 'string' }),
    Menu: component(menu, { input: 'string' }),
    PrimaryMenu: component(menu, { input: 'string' }),
    SplitButton: component(split, { input: 'string', click: true }),
    SecondarySplitButton: component(split, { input: 'string', click: true }),
    Modal: component(overlay, { slots: ['default', 'footer'] }),
    CompactSlideover: component(overlay, { slots: ['default', 'footer'] }),
    Slideover: component(overlay, { slots: ['default', 'footer'] }),
    ConfirmDialog: component({ ...overlay, description: text, confirmLabel: label }, { click: true }),

    Table: component({ caption: label, density: optional(choices('comfortable', 'compact')) }, { slots: ['header', 'default', 'footer'] }),
    TableRow: component({}, { slots: ['default'] }),
    TableHeaderCell: component({ text }, { slots: ['default'] }),
    TableCell: component({ text: optional(text) }, { slots: ['default'] }),
    TableEmptyRow: component({ columnCount, title: label, description: optional(text) }, { slots: ['action'] }),
    TableLoadingRows: component({ columnCount, rowCount: integer(1, 10) }),
    TableSortableHeaderCell: component({ label, disabled, sort: optional(object({ direction: choices('asc', 'desc'), priority: columnCount })) }, { input: 'string' }),
    TableSelectionCell: component(selection, { input: 'boolean' }),
    TableSingleSelectionCell: component(selection, { input: 'boolean' }),
    TableSelectionHeaderCell: component({ ...selection, indeterminate: optional(boolean) }, { input: 'boolean' }),
    TableFilterBar: component({ definitions, clauses, disabled }, { slots: ['actions'], input: 'clauses' }),
    TablePageSizeSelect: component({ pageSize, availablePageSizes: optional(list(pageSize)), disabled }, { input: 'number' }),
    TablePageSummary: component({ from: count, to: count, total: optional(count), resultLabel: optional(label) }),
    TablePagination: component({ page, pageSize, total: count, disabled }, { input: 'number' }),
    TableSimplePagination: component({ page, hasMore: boolean, disabled }, { input: 'number' }),
};

export type ElementName = keyof typeof schemaV1;
type Definition<Name extends ElementName> = typeof schemaV1[Name];
export type Props<Name extends ElementName> = Infer<Definition<Name>['validate']>;
export type InputValue = Infer<typeof inputs[InputKind]>;
export type InputFor<Name extends ElementName> = Infer<typeof inputs[NonNullable<Definition<Name>['input']>]>;
export type Clickable<Name extends ElementName> = true extends Definition<Name>['click'] ? true : false;
type SlotName<Name extends ElementName> = NonNullable<Definition<Name>['slots']>[number];
export type Slots<Name extends ElementName> = [SlotName<Name>] extends [never] ? never : SlotName<Name> extends 'panel-*' ? `panel-${string}` : SlotName<Name>;

export function isElementName(value: unknown): value is ElementName {
    return typeof value === 'string' && Object.hasOwn(schemaV1, value);
}

export function isInputFor<Name extends ElementName>(element: Name, value: unknown): value is InputFor<Name> {
    const kind = schemaV1[element].input;

    return kind !== undefined && inputs[kind](value, []);
}

const rows = new Set(['TableRow', 'TableLoadingRows', 'TableEmptyRow']);
const cells = new Set([
    'TableHeaderCell', 'TableCell', 'TableSelectionCell', 'TableSelectionHeaderCell',
    'TableSingleSelectionCell', 'TableSortableHeaderCell',
]);

export function acceptsChild(parent: ElementName | undefined, child: ElementName, slot: string): boolean {
    if (parent) {
        const names: readonly string[] = schemaV1[parent].slots ?? [];
        if (!names.includes(slot) && !(names.includes('panel-*') && /^panel-[a-zA-Z0-9_-]{1,64}$/.test(slot))) return false;
    }

    if (parent === 'Table' && slot === 'header') return child === 'TableRow';
    if (parent === 'Table' && slot === 'default') return rows.has(child);
    if (parent === 'TableRow') return cells.has(child);
    if (parent === 'DescriptionList') return child === 'DescriptionListItem';
    if (parent === 'Badge') return child === 'BadgeAction';

    return !rows.has(child) && !cells.has(child) && child !== 'DescriptionListItem' && child !== 'BadgeAction';
}
