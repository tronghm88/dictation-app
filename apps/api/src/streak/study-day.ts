/**
 * Which day is a study day (spec 010 FR-016, research R2). Applied when reading, so earlier days
 * follow the current values without a data change; `qualified`, set when the day was written, keeps
 * a day that counted once.
 */
export interface StudyDayRule {
  minActiveMinutes: number;
  minLessons: number;
}

export interface StudyDayRow {
  qualified: boolean;
  activeSeconds: number;
  lessonsCompleted: number;
}

export const isStudyDay = (row: StudyDayRow, { minActiveMinutes, minLessons }: StudyDayRule): boolean =>
  row.qualified || row.activeSeconds >= minActiveMinutes * 60 || row.lessonsCompleted >= minLessons;

/** The same rule as a condition on `daily_activity`. */
export const studyDayWhere = ({ minActiveMinutes, minLessons }: StudyDayRule) => ({
  OR: [{ qualified: true }, { activeSeconds: { gte: minActiveMinutes * 60 } }, { lessonsCompleted: { gte: minLessons } }],
});
