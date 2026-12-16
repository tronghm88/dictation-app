import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MySettings } from '../../api/types';
import { useApi } from '../../app/auth/AuthContext';
import { reportsQueryKey } from '../reports/reportsQuery';
import { mySettingsQueryKey } from './settingsQuery';
import styles from './settings.module.css';

type Locale = MySettings['locale'];

/** Each language in its own name, so it can be found whatever the current one is. */
const LANGUAGES: ReadonlyArray<{ locale: Locale; name: string }> = [
  { locale: 'vi', name: 'Tiếng Việt' },
  { locale: 'en', name: 'English' },
];

/** Language of the reports (FR-066c). The pages themselves stay in Vietnamese. */
export function LanguagePage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: mySettingsQueryKey, queryFn: () => api.get('/me/settings') });

  const save = useMutation({
    mutationFn: (locale: Locale) => api.patch('/me/settings', { body: { locale } }),
    // two quick changes are sent one after the other, so the last one wins
    scope: { id: 'my-settings' },
    onSuccess: (saved) => {
      queryClient.setQueryData(mySettingsQueryKey, saved);
      // the api writes the report text: drop the text of the old language, do not show it meanwhile
      void queryClient.resetQueries({ queryKey: reportsQueryKey });
    },
  });

  if (settings.isPending) {
    return (
      <p role="status" className="page-status">
        Đang tải cài đặt…
      </p>
    );
  }
  if (!settings.data) {
    return (
      <p role="alert" className="alert-error">
        Không tải được cài đặt.{' '}
        <button type="button" className="btn btn-secondary" onClick={() => void settings.refetch()}>
          Thử lại
        </button>
      </p>
    );
  }

  const current = save.isPending ? save.variables : settings.data.locale;
  return (
    <div>
      <fieldset className={styles.languages}>
        <legend className="field-label">Ngôn ngữ báo cáo</legend>
        {LANGUAGES.map(({ locale, name }) => (
          <label key={locale} className={styles.language}>
            <input
              type="radio"
              name="report-language"
              value={locale}
              checked={locale === current}
              onChange={() => save.mutate(locale)}
            />
            <span lang={locale}>{name}</span>
          </label>
        ))}
      </fieldset>
      <p className="hint">Áp dụng cho cả các báo cáo đã có. Các trang khác vẫn bằng tiếng Việt.</p>
      {save.isSuccess && (
        <p role="status" className="alert-success">
          Đã lưu.
        </p>
      )}
      {save.isError && (
        <p role="alert" className="alert-error">
          Không lưu được ngôn ngữ. Hãy thử lại.
        </p>
      )}
    </div>
  );
}
