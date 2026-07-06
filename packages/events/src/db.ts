/**
 * The tiny database contract the core depends on. Anything that can run a
 * parameterised SQL query satisfies EventDb; this keeps the core free of any
 * particular Postgres client or ORM.
 *
 * See adapters/pg.ts for a node-postgres adapter. Emitting only needs EventDb
 * (so it can run inside the app's own transaction). The worker needs
 * TransactionalEventDb so it can own short claim transactions.
 */
export type QueryResult<T = unknown> = { rows: T[] }

export type EventDb = {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<QueryResult<T>>
}

export type TransactionalEventDb = EventDb & {
  transaction<T>(fn: (tx: EventDb) => Promise<T>): Promise<T>
}
