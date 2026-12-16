/**
 * Report text in the learner's language (FR-066c): templates of `i18n/` filled with the stored
 * input and insight params. Rendered on every read, so a language change needs no AI call.
 */
import en from './i18n/en.json';
import vi from './i18n/vi.json';
import { INSIGHT_CATALOG, type InsightCode, type InsightSection, type InsightSource, isInsightCode } from './insights/catalog';
import type { AiInsight, ReportErrorPair, ReportInput, ReportScopeName, RuleInsight } from './report-types';

/** A text, or its plural forms chosen by `{count}`. */
type Template = string | { one: string; other: string };

interface Templates {
  /** The period a report is compared with. */
  previous: Record<ReportScopeName, string>;
  pair: Template;
  videoTypes: Record<Extract<AiInsight, { value: unknown }>['value'], string>;
  insights: Record<InsightCode, Template>;
}

/** Typed, so a catalogue code without a template is a build error. */
const TEMPLATES = { vi, en } satisfies Record<string, Templates>;

export type Locale = keyof typeof TEMPLATES;

/** `locale` of the raw `users.settings` JSON; default Vietnamese. */
export function reportLocale(settings: unknown): Locale {
  const locale = settings !== null && typeof settings === 'object' && 'locale' in settings ? settings.locale : undefined;
  return locale === 'en' ? 'en' : 'vi';
}

export interface StoredReport {
  input: ReportInput;
  ruleInsights: RuleInsight[];
  aiInsights: AiInsight[] | null;
}

export interface RenderedInsight {
  code: string;
  source: InsightSource;
  section: InsightSection;
  text: string;
}

type Values = Record<string, string | number>;

const SECTIONS: readonly InsightSection[] = ['strengths', 'mistakes', 'comparison', 'recommendations'];

/** Fills a template; null when a value is missing, so a half-filled sentence is never shown. */
function fill(template: Template, values: Values, locale: Locale): string | null {
  const form =
    typeof template === 'string' ? template : template[new Intl.PluralRules(locale).select(Number(values.count)) === 'one' ? 'one' : 'other'];
  let complete = true;
  // one pass: a `{…}` inside a typed word is not filled again
  const text = form.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    if (value === undefined) complete = false;
    return typeof value === 'number' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value) : (value ?? '');
  });
  return complete ? text : null;
}

/**
 * Insights in section order, rule insights before AI insights. An insight that cannot be shown
 * (a code no longer in the catalogue, a missing value, an unknown pair) is left out.
 */
export function renderInsights({ input, ruleInsights, aiInsights }: StoredReport, locale: Locale): RenderedInsight[] {
  const t: Templates = TEMPLATES[locale];
  const pairList = (pairs: ReportErrorPair[]): Values =>
    pairs.length === 0
      ? {}
      : { pairs: pairs.map(({ expected, typed, count }) => fill(t.pair, { expected, typed, count }, locale)).join(', ') };

  const aiValues = (insight: AiInsight): Values => {
    if (insight.code !== 'SUGGEST_VIDEO_TYPE') {
      return pairList(input.errorPairs.filter((p) => insight.pairRefs.includes(p.ref)));
    }
    return Object.hasOwn(t.videoTypes, insight.value) ? { value: t.videoTypes[insight.value] } : {};
  };

  const render = (code: string, source: InsightSource, values: () => Values): RenderedInsight[] => {
    if (!isInsightCode(code) || INSIGHT_CATALOG[code].source !== source) return [];
    const text = fill(t.insights[code], values(), locale);
    return text === null ? [] : [{ code, source, section: INSIGHT_CATALOG[code].section, text }];
  };

  const all = [
    ...ruleInsights.flatMap(({ code, params }) =>
      render(code, 'rule', () => ({
        ...params,
        previous: t.previous[input.scope],
        ...(code === 'REPEATED_MISTAKES' ? pairList(input.errorPairs.slice(0, Number(params.shown))) : {}),
      })),
    ),
    ...(aiInsights ?? []).flatMap((insight) => render(insight.code, 'ai', () => aiValues(insight))),
  ];
  return SECTIONS.flatMap((section) => all.filter((i) => i.section === section));
}
