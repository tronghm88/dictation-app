import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MySettings } from '../../api/types';
import { problemCode } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import { NAME_RULE, validName } from '../name';
import { mySettingsQueryKey } from './settingsQuery';

/** The learner's name (fast 20261219-113633): shown in the header, changed here. */
export function ProfilePage() {
  const api = useApi();
  const settings = useQuery({ queryKey: mySettingsQueryKey, queryFn: () => api.get('/me/settings') });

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
  return <NameForm initial={settings.data.name ?? ''} />;
}

function NameForm({ initial }: { initial: string }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial);
  const [ruleError, setRuleError] = useState(false);

  const save = useMutation({
    mutationFn: (value: string) => api.patch('/me/settings', { body: { name: value } }),
    // same scope as the language page: changes are sent one after the other
    scope: { id: 'my-settings' },
    onSuccess: (saved: MySettings) => {
      queryClient.setQueryData(mySettingsQueryKey, saved);
      setName(saved.name ?? '');
    },
    onError: (err) => setRuleError(problemCode(err) === 'validation_error'),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    save.reset();
    const checked = validName(name);
    setRuleError(checked === null);
    if (checked !== null) save.mutate(checked);
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <div className="field">
        <label className="field-label" htmlFor="profile-name">
          Tên
        </label>
        <input
          id="profile-name"
          className="input"
          type="text"
          autoComplete="nickname"
          maxLength={40}
          aria-invalid={ruleError}
          aria-describedby={ruleError ? 'profile-name-error' : undefined}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {ruleError && (
          <p id="profile-name-error" role="alert" className="alert-error">
            {NAME_RULE}
          </p>
        )}
      </div>
      <button type="submit" className="btn" disabled={save.isPending}>
        Lưu
      </button>
      {save.isSuccess && (
        <p role="status" className="alert-success">
          Đã lưu.
        </p>
      )}
      {save.isError && !ruleError && (
        <p role="alert" className="alert-error">
          Không lưu được tên. Hãy thử lại.
        </p>
      )}
    </form>
  );
}
