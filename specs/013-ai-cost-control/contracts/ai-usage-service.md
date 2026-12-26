# Contract: `AiUsageService` (inside the api)

`apps/api/src/ai-usage/`. Every feature with online AI uses it; nothing else calls
`AiStructuredProvider.generateJson`.

```ts
type AiFeature = 'writing_review' | 'report_comments';
type AiLimitKey = AiFeature | 'all_calls';

interface AiUsageService {
  /** The account's own limit, else the default; 0 for an account without AI access.
   *  `null` = no limit configured: the feature is off. */
  limitFor(userId: string, key: AiLimitKey): Promise<number | null>;

  /** Calls the account may still make today: the lower of its own and the app's limit. */
  callsLeft(userId: string): Promise<{ left: number; resetsAt: string }>;

  /** For a feature with its own use ledger (writing): the day's last use was taken or refused. */
  noteLimitReached(userId: string, key: AiFeature): Promise<void>;

  /** Limit check, record, one provider request, result. */
  call<T>(
    context: { userId: string | null; feature: AiFeature; useId: string },
    provider: AiStructuredProvider,
    request: AiJsonRequest,
    accept: (data: unknown) => T, // throws when the answer cannot be used
  ): Promise<{ value: T; model: string }>;
}
```

`call` in order:

1. Feature, call limit or app limit not configured → `AiOffError`. Nothing is sent.
2. `userId` not null: without AI access → `AiLimitError { key: "access" }`, nothing noted. Else,
   under the app lock and then the account lock, count the app's calls of the day (`app_calls`), the
   account's calls (`all_calls`) and, for `report_comments`, its distinct uses other than `useId`.
   Over a limit → throw `AiLimitError { key, resetsAt }` (account limits are noted as limit days).
   `userId = null` (operator) has no limit and is not counted in the app's calls.
3. Save the `pending` record. If saving fails, nothing is sent.
4. `provider.generateJson(request)`, outside any transaction.
5. `accept(data)`.
6. Finish the record: `ok`, or `failed` when step 4 or 5 threw; tokens from the answer or from
   `AiProviderError.usage`; price and cost. A failure to finish is logged and does not change the
   result given to the caller.
7. Return the value, or rethrow the error.

Errors and logs hold no prompt, answer or key.
