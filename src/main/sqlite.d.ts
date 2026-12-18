declare module 'node:sqlite' {
  interface Statement {
    run(...values: string[]): unknown;
    all(...values: string[]): Record<string, unknown>[];
    get(...values: string[]): Record<string, unknown> | undefined;
  }

  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): Statement;
    close(): void;
  }
}
