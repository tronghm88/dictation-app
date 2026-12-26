import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Streak } from '../../api/types';
import { useApi } from '../../app/auth/AuthContext';
import { mySettingsQueryKey } from '../settings/settingsQuery';
import { invalidateStudyData } from './homeQuery';
import styles from './home.module.css';

/** Today's minutes toward the learner's goal (spec 010 US5). Missing it changes nothing else. */
export function DailyGoal({ study }: { study: Streak }) {
  const api = useApi();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (dailyGoalMinutes: number) => api.patch('/me/settings', { body: { dailyGoalMinutes } }),
    onSuccess: (saved) => {
      client.setQueryData(mySettingsQueryKey, saved);
      invalidateStudyData(client);
    },
  });

  return (
    <div className={styles.goal}>
      <p className={styles.goalLabel}>Mục tiêu mỗi ngày</p>
      <progress max={study.goalMinutes} value={study.todayActiveMinutes} aria-label="Mục tiêu mỗi ngày" />
      <p className={styles.muted}>
        {study.todayActiveMinutes}/{study.goalMinutes} phút
      </p>
      <select
        className={`input ${styles.goalChoice}`}
        aria-label="Đổi mục tiêu"
        value={study.goalMinutes}
        disabled={save.isPending}
        onChange={(e) => save.mutate(Number(e.target.value))}
      >
        {study.goalChoices.map((minutes) => (
          <option key={minutes} value={minutes}>
            {minutes} phút
          </option>
        ))}
      </select>
      {save.isError && (
        <p role="alert" className="alert-error">
          Không lưu được mục tiêu.
        </p>
      )}
    </div>
  );
}
