import type { components, paths } from '@dictation/contracts';

/** HTTP methods used by the public API. */
export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Paths of `paths` that define the given method. */
export type PathsWith<M extends HttpMethod> = {
  [P in keyof paths]: paths[P] extends Record<M, object> ? P : never;
}[keyof paths];

/** The OpenAPI operation object for a path + method. */
export type Operation<P extends keyof paths, M extends HttpMethod> =
  paths[P] extends Record<M, infer O> ? O : never;

type JsonContent<T> = T extends { content: { 'application/json': infer B } } ? B : undefined;

/** JSON request body of an operation (`never` when the operation takes no body). */
export type RequestBody<O> = O extends { requestBody: infer R }
  ? JsonContent<R>
  : O extends { requestBody?: infer R }
    ? [R] extends [undefined]
      ? never
      : JsonContent<NonNullable<R>> | undefined
    : never;

/** Path parameters of an operation (`never` when there are none). */
export type PathParams<O> = O extends { parameters: { path: infer PP } } ? PP : never;

/** Query parameters of an operation (`never` when there are none). */
export type QueryParams<O> = O extends { parameters: { query?: infer Q } }
  ? [Q] extends [undefined]
    ? never
    : NonNullable<Q>
  : never;

type SuccessStatus = 200 | 201 | 202 | 204;
type Responses<O> = O extends { responses: infer R } ? R : never;

/** Parsed body of a successful (2xx) response; `undefined` for 204. */
export type SuccessBody<O> = {
  [K in keyof Responses<O>]: K extends SuccessStatus ? JsonContent<Responses<O>[K]> : never;
}[keyof Responses<O>];

/** Options of a request; keys only appear when the operation uses them. */
export type RequestOptions<O> = ([RequestBody<O>] extends [never]
  ? { body?: never }
  : undefined extends RequestBody<O>
    ? { body?: RequestBody<O> }
    : { body: RequestBody<O> }) &
  ([PathParams<O>] extends [never] ? { params?: never } : { params: PathParams<O> }) &
  ([QueryParams<O>] extends [never] ? { query?: never } : { query?: QueryParams<O> }) & {
    signal?: AbortSignal;
    /** Lets the request outlive the page (for saves on page hide). */
    keepalive?: boolean;
  };

export type Problem = components['schemas']['Problem'];
export type Device = components['schemas']['Device'];
export type Video = components['schemas']['Video'];
export type AccessToken = components['schemas']['AccessToken'];
export type Lesson = components['schemas']['Lesson'];
export type LessonSegment = components['schemas']['LessonSegment'];
export type AttemptProgress = components['schemas']['AttemptProgress'];
export type AttemptProgressUpdate = components['schemas']['AttemptProgressUpdate'];
export type AttemptResult = components['schemas']['AttemptResult'];
export type TimeRange = components['schemas']['TimeRange'];
export type VocabItem = components['schemas']['VocabItem'];
export type NotebookEntry = components['schemas']['NotebookEntry'];
export type Card = components['schemas']['Card'];
export type Meta = components['schemas']['Meta'];
export type SignupRequest = components['schemas']['SignupRequest'];
export type VideoAdded = components['schemas']['VideoAdded'];
export type AudioUrl = components['schemas']['AudioUrl'];
export type MyLimits = components['schemas']['MyLimits'];
export type JobStage = components['schemas']['JobStage'];
export type LessonSource = components['schemas']['LessonSource'];
export type LibraryFilters = components['schemas']['LibraryFilters'];
export type LibraryCategories = components['schemas']['LibraryCategories'];
export type Cefr = components['schemas']['Cefr'];
export type Category = components['schemas']['Category'];
export type MyCategory = components['schemas']['MyCategory'];
export type SuggestionStatus = components['schemas']['SuggestionStatus'];
export type LevelEstimateSummary = components['schemas']['LevelEstimateSummary'];
export type MySettings = components['schemas']['MySettings'];
export type Stats = components['schemas']['Stats'];
export type Streak = components['schemas']['Streak'];
export type HomeNext = components['schemas']['HomeNext'];
export type HomeSuggestion = components['schemas']['HomeSuggestion'];
export type HomeLesson = components['schemas']['HomeLesson'];
export type HomeWeek = components['schemas']['HomeWeek'];
export type Report = components['schemas']['Report'];
// Listening quiz (spec 007, contracts/learner-api.md).
export type Quiz = components['schemas']['Quiz'];
export type QuizLesson = components['schemas']['QuizLesson'];
export type QuizLimits = components['schemas']['QuizLimits'];
export type QuizQuestion = components['schemas']['QuizQuestion'];
export type QuizShortPart = components['schemas']['QuizShortPart'];
export type QuizTryState = components['schemas']['QuizTryState'];
export type QuizTrySave = components['schemas']['QuizTrySaveRequest'];
export type QuizTryResult = components['schemas']['QuizTryResult'];
export type QuizResultQuestion = components['schemas']['QuizResultQuestion'];
export type QuizResultSummary = components['schemas']['QuizResultSummary'];
export type QuizReport = components['schemas']['QuizReportRequest'];
export type LessonPractice = components['schemas']['LessonPractice'];
export type QuizSentenceTime = components['schemas']['QuizSentenceTime'];
export type QuizAnswers = components['schemas']['QuizAnswers'];
export type LessonTab = components['schemas']['LessonTab'];
