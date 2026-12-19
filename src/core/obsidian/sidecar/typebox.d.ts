declare module 'typebox' {
  export const Type: {
    Object(props?: Record<string, unknown>): unknown;
    String(opts?: Record<string, unknown>): unknown;
    Record(key: unknown, val: unknown): unknown;
    Array(item: unknown): unknown;
    Integer(opts?: Record<string, unknown>): unknown;
    Optional(schema: unknown): unknown;
    Unknown(): unknown;
  };
}

declare module '@sinclair/typebox' {
  export { Type } from 'typebox';
}
