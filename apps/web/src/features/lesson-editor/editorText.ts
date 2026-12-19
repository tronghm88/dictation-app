/**
 * Texts of the lesson editor, from specs/005-moderator-lesson-editor/contracts/ui-text.md.
 * Texts marked "not in ui-text" are needed by the UI but not named by the contract.
 */
import type { FlagCode, ProblemCode } from '@dictation/timeline';

export const TEXT = {
  desktopOnly: 'Trình sửa bài học cần màn hình lớn hơn. Hãy dùng máy tính.',
  tabInfo: 'Thông tin bài học',
  tabTimeline: 'Timeline',
  save: 'Lưu',
  discard: 'Bỏ thay đổi',
  undo: 'Hoàn tác',
  redo: 'Làm lại',
  unsaved: 'Bạn có thay đổi chưa lưu.',
  stay: 'Ở lại',
  onlyFlagged: 'Chỉ hiện câu cần xem',
  play: 'Nghe',
  playBefore: 'Nghe 2 giây trước',
  playAfter: 'Nghe 2 giây sau',
  splitHere: 'Tách câu tại đây',
  mergeNext: 'Gộp với câu sau',
  moveFirst: 'Chuyển từ đầu lên câu trước',
  moveLast: 'Chuyển từ cuối xuống câu sau',
  editWord: 'Sửa từ',
  deleteSentence: 'Xoá câu',
  startHere: 'Đặt đầu câu = vị trí đang phát',
  endHere: 'Đặt cuối câu = vị trí đang phát',
  splitHint: 'Bấm vào khoảng giữa hai từ để tách câu',
  addWord: '+ từ',
  saved: 'Đã lưu. Học viên sẽ thấy câu mới khi mở lại bài.',
  translationPending: 'Đang tạo bản dịch…',
  roleRemoved: 'Bạn không còn quyền sửa bài học.',
  lessonRemoved: 'Bài học này không còn tồn tại.',
  /** Existing app texts (lesson page, settings). */
  loading: 'Đang tải bài học…',
  loadFailed: 'Không tải được bài học.',
  retry: 'Thử lại',
  saveFailed: 'Không lưu được. Hãy thử lại.',
} as const;

export const editWordLabel = (w: string) => `Sửa từ ${w}`;
export const deleteWordLabel = (w: string) => `Xoá từ ${w}`;
export const cutWordWarning = (w: string) => `Mốc thời gian này cắt ngang từ “${w}”.`;
export const wordOutsideWarning = (w: string) =>
  `Từ “${w}” nằm ngoài thời gian của câu. Hãy sửa câu nếu cần.`;
export const reportCount = (n: number) => `${n} báo cáo`;
export const saveRefused = (n: number) => `Chưa lưu được: ${n} câu cần sửa.`;
export const conflictText = (savedBy: string, time: string) =>
  `Bài này vừa được ${savedBy} sửa lúc ${time}. Thay đổi của bạn vẫn còn ở đây; hãy tải lại và làm lại.`;

/** Flag chips of a row (FR-015). `cut_word` and `word_outside` are warnings of the side panel. */
export const FLAG_TEXT: Partial<Record<FlagCode, string>> = {
  empty: 'Trống',
  silence: 'Có đoạn im lặng',
  too_long: 'Quá dài',
  overlap: 'Chồng lên câu sau',
  gap: 'Khoảng trống dài',
};

export const PROBLEM_TEXT: Record<ProblemCode, string> = {
  end_before_start: 'Kết thúc trước khi bắt đầu',
  overlap: 'Chồng lên câu khác',
  outside_media: 'Ngoài độ dài bài',
  no_words: 'Câu không có từ',
  no_sentences: 'Bài phải có ít nhất 1 câu',
  word_too_long: 'Từ dài quá 50 ký tự',
  // Not in ui-text: the editor's own operations cannot make it; the api may still answer it.
  words_out_of_order: 'Các từ không theo thứ tự thời gian',
};

/** Not in ui-text: why a typed word is not accepted (spec Edge Cases). */
export const WORD_PROBLEM_TEXT = {
  too_long: 'Từ dài quá 50 ký tự',
  punctuation_only: 'Từ phải có chữ hoặc số.',
} as const;

/** Player texts: the same as the learner's lesson page (spec Edge Cases, FR-016). */
export const PLAYER_TEXT = {
  youtube: {
    loading: 'Đang tải video…',
    error: 'Không phát được video này. Video có thể đã bị xoá, để riêng tư hoặc không cho phép nhúng.',
  },
  audio: {
    loading: 'Đang tải audio…',
    error: 'Không phát được audio của bài học này. Hãy tải lại trang hoặc thử lại sau.',
  },
} as const;

/**
 * Reports view (contracts/ui-text.md "Reports view"). Texts marked "not in ui-text" were added at
 * implementation (T076).
 */
export const REPORTS_TEXT = {
  /** The nav item and the page title (ui-text "Entry"). */
  title: 'Báo lỗi bài học',
  filterOpen: 'Đang mở',
  filterResolved: 'Đã xử lý',
  filterDismissed: 'Bỏ qua',
  filterLesson: 'Bài học',
  sentence: (n: number) => `Câu ${n}`,
  count: (n: number) => `${n} báo cáo`,
  reporter: (label: string) => `Người báo: ${label}`,
  openInEditor: 'Mở trong trình sửa',
  resolve: 'Đánh dấu đã xử lý',
  dismiss: 'Bỏ qua',
  reopen: 'Mở lại',
  note: 'Ghi chú',
  retired: 'Câu này đã được sửa; mở câu hiện tại ở cùng thời điểm.',
  /** Report kinds: the learner's report form (spec 001). */
  kind: { wrong_answer: 'Đáp án sai', wrong_proper_noun: 'Gợi ý tên riêng sai' },
  // Not in ui-text:
  changedMark: 'Đã thay đổi',
  statusGroup: 'Trạng thái',
  allLessons: 'Tất cả bài học',
  untitled: 'Bài học',
  notePrefix: 'Ghi chú: ',
  empty: 'Không có báo cáo nào.',
  loading: 'Đang tải báo cáo…',
  loadFailed: 'Không tải được danh sách báo cáo.',
  pagination: 'Trang',
  prevPage: 'Trang trước',
  nextPage: 'Trang sau',
  pageOf: (page: number, pages: number) => `Trang ${page} / ${pages}`,
} as const;
