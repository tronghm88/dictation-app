// UI text of the listening quiz (specs/007-listening-comprehension/contracts/ui-text.md).

export const QUIZ_TEXT = {
  preparing: 'Quiz đang được tạo. Hãy quay lại sau.',
  unavailable: 'Bài học này chưa có quiz.',
  rule: (listens: number) => `Bạn được nghe toàn bài ${listens} lượt, không tua được.`,
  listen: (n: number) => `Nghe lượt ${n}`,
  listenNumber: (n: number, total: number) => `Lượt ${n}/${total}`,
  pause: 'Tạm dừng',
  resume: 'Nghe tiếp',
  speed: 'Tốc độ',
  submit: 'Nộp bài',
  shortParts: 'Nghe lại đoạn ngắn',
  shortLeft: (n: number) => `Còn ${n} lần nghe đoạn ngắn`,
  confirmBlanks: (n: number) => `Còn ${n} câu chưa trả lời. Nộp bài?`,
  cancel: 'Huỷ',
  changed: 'Quiz đã được cập nhật. Hãy làm lại từ đầu.',
  firstScore: 'Điểm lần nghe đầu',
  finalScore: 'Điểm cuối',
  listensUsed: (n: number) => `Đã nghe ${n} lượt`,
  shortUsed: (n: number) => `${n} lần nghe đoạn ngắn`,
  firstAnswer: 'Trả lời lần nghe đầu',
  finalAnswer: 'Trả lời cuối',
  right: 'Đúng',
  wrong: 'Sai',
  blank: 'Chưa trả lời',
  correctAnswer: 'Đáp án đúng',
  evidence: 'Câu trong bài',
  playEvidence: 'Nghe đoạn này',
  removed: 'Câu này đã bị xoá, không tính điểm.',
  transcript: 'Transcript',
  play: 'Nghe',
  position: 'Vị trí',
  saving: 'Đang lưu…',
  retry: 'Thử lại',
  saveFailed: 'Chưa lưu được câu trả lời.',
  saveAgain: 'Lưu lại',
  endFailed: 'Chưa lưu được lượt nghe.',
  submitFailed: 'Không nộp được bài. Câu trả lời vẫn còn, hãy nộp lại.',
  playFailed: 'Không bắt đầu nghe được. Hãy thử lại.',
  listenLimit: 'Bạn đã dùng hết lượt nghe.',
  shortLimit: 'Bạn đã dùng hết lượt nghe đoạn ngắn.',
  outOfSync: 'Bài làm đã thay đổi. Đã tải lại.',
  notReady: 'Video này chưa sẵn sàng để luyện.',
  loadingResult: 'Đang tải kết quả…',
  resultFailed: 'Không tải được kết quả.',
  questions: 'Câu hỏi',
  firstTry: 'Lần đầu',
  retake: 'Làm lại',
  summary: (first: string, final: string) => `điểm nghe đầu ${first}, điểm cuối ${final}`,
  tries: 'Các lần làm',
  retakeFailed: 'Không bắt đầu lại được. Hãy thử lại.',
  report: 'Báo câu hỏi lỗi',
  reportReason: 'Lý do',
  reportNote: 'Ghi chú (không bắt buộc)',
  reportSend: 'Gửi báo lỗi',
  reported: 'Đã báo lỗi câu này.',
  reportFailed: 'Không gửi được báo lỗi. Hãy thử lại.',
  notReportable: 'Câu này không báo lỗi được.',
  recreate: 'Tạo quiz mới',
  recreateLimit: 'Bạn đã dùng hết lượt tạo quiz mới.',
  recreateFailed: 'Không tạo được quiz mới. Hãy thử lại.',
} as const;

/** ui-text "Report reasons", in their order. */
export const REPORT_REASONS = [
  { value: 'wrong_answer', label: 'Đáp án đúng bị sai' },
  { value: 'unclear', label: 'Câu hỏi khó hiểu' },
  { value: 'not_in_audio', label: 'Không có trong bài nghe' },
  { value: 'other', label: 'Khác' },
] as const;

/** `75.2` → `1:15`. */
export function clock(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Padding around a short part or an evidence sentence, like a sentence play. */
export const PART_PAD_S = 0.2;
