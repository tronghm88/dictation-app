/** Stops the Postgres container started in global-setup.ts. */
export default async function globalTeardown(): Promise<void> {
  await globalThis.__PG_CONTAINER__?.stop();
  globalThis.__PG_CONTAINER__ = undefined;
}
