import { ProblemException } from '../common/http/problem';

/**
 * Runs one audio store call for an http route. Store errors become `502 audio_store_unavailable`
 * (no key, URL or SDK message reaches the client); a ProblemException (for example `503
 * audio_store_not_configured`) passes unchanged.
 */
export async function storeCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (err instanceof ProblemException) throw err;
    throw new ProblemException(502, {
      code: 'audio_store_unavailable',
      detail: 'The audio store cannot be reached. Try again later.',
    });
  }
}
