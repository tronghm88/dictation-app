/** The cost of one AI call (spec 013 research R5). Unknown is `null`, never 0. */

export interface ModelPrice {
  /** US dollars per million input tokens. */
  in: number;
  /** US dollars per million output tokens. */
  out: number;
}

/** The price of the configured model name, else of the name the provider reports. */
export function priceOf(
  prices: Record<string, ModelPrice>,
  requestedModel: string,
  reportedModel: string | null,
): ModelPrice | null {
  return prices[requestedModel] ?? (reportedModel === null ? null : (prices[reportedModel] ?? null));
}

/** US dollars with 6 decimals: tokens × price per million is a number of micro-dollars. */
export function costUsd(
  price: ModelPrice | null,
  tokensIn: number | null | undefined,
  tokensOut: number | null | undefined,
): number | null {
  if (!price || tokensIn == null || tokensOut == null) return null;
  return Math.round(tokensIn * price.in + tokensOut * price.out) / 1_000_000;
}
