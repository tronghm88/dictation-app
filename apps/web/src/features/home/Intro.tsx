import { useStudyDays } from './homeQuery';
import styles from './home.module.css';

interface IntroProps {
  newLearner: boolean;
  preparing: boolean;
}

/** What stands above the main task for a returning learner or a lesson in preparation. */
export function Intro({ newLearner, preparing }: IntroProps) {
  const study = useStudyDays();
  // FR-030: welcome, and nothing about what was lost; gone once today counts
  const back =
    !newLearner &&
    study.data !== undefined &&
    !study.data.todayQualified &&
    study.data.missedDays >= study.data.welcomeAfterMissedDays;

  return (
    <>
      {back && <p className={styles.welcome}>Chào mừng bạn quay lại.</p>}
      {preparing && <p className={styles.welcome}>Bài học của bạn đang được chuẩn bị.</p>}
    </>
  );
}

/** The three exercises, one line each, for a new learner (FR-029). */
export function ExerciseGuide() {
  return (
    <section className={styles.intro} aria-label="Ba kiểu luyện tập">
      <ul>
        <li>Nghe hiểu: nghe cả bài rồi trả lời câu hỏi.</li>
        <li>Nghe chép: nghe từng câu và gõ lại.</li>
        <li>Shadowing: nói theo bài và ghi âm.</li>
      </ul>
    </section>
  );
}
