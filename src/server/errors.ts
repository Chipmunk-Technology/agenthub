/** An expected failure with a message that is safe to show to the user. */
export class HubError extends Error {}

/** Route params arrive as arbitrary strings; check before they reach a uuid column. */
export const isUuid = (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
