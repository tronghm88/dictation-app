# Spec Delta: admin-job-queue

## ADDED Requirements

### Requirement: Job queue page
The admin area SHALL have a page "Hàng đợi xử lý", in the navigation right after "Tổng quan",
that shows (a) every job being processed now, with its type, its stage when known, the worker
device name, when it started and its attempt number, and (b) the queued jobs in the order the
worker will receive them (single jobs before playlist videos, then oldest first), at most 100,
with the total number queued. The page SHALL refresh every 30 seconds while it is open. It is
read-only. Only a signed-in admin MAY open it or its data.

#### Scenario: Processing and queued jobs
- **WHEN** one `create_quiz` job is processing on the device "Mac mini" and a `create_quiz` job
  and a `list_youtube_source` job are queued, the quiz job created first
- **THEN** the page shows the processing job with "Mac mini" and its stage, and the queued list
  shows the quiz job at position 1 and the listing job at position 2, with "2 job đang chờ"

#### Scenario: Playlist videos come last
- **WHEN** a playlist video job was created before a single `transcribe` job
- **THEN** the single job is listed before the playlist video

#### Scenario: Long queue
- **WHEN** 120 jobs are queued
- **THEN** the first 100 are listed and the page says 120 jobs are waiting

#### Scenario: Empty queue
- **WHEN** no job is queued or processing
- **THEN** the page says "Không có job nào đang chạy hoặc đang chờ."

#### Scenario: Not signed in
- **WHEN** the endpoint is called without an admin session
- **THEN** it answers 401

### Requirement: Today's job count
The page SHALL show how many jobs the workers have claimed today and the daily job cap
(`WORKER_DAILY_JOB_CAP`), counted the same way as the claim (`worker_day_counts`, the quota day).

#### Scenario: Cap shown
- **WHEN** 18 jobs were claimed today and the cap is 50
- **THEN** the page shows "Hôm nay: 18 / 50 job"

### Requirement: Learner jobs stay private
A job owned by a learner (not the library account) SHALL show only its type, state, stage, times,
attempt number and device name, with the label "Bài của người dùng"; its lesson title, its error
text and the learner's account SHALL NOT be sent. A library job SHALL show the lesson title (or
the YouTube id while the lesson has no title yet) or, for a listing job, the import title or the
playlist/channel id.

#### Scenario: Learner job
- **WHEN** a learner's `transcribe_audio` job is queued
- **THEN** its row says "Bài của người dùng" and the response has no title, user id or email for it

#### Scenario: Library job
- **WHEN** a library `transcribe` job for the lesson "Coffee and climate" is queued
- **THEN** its row shows "Coffee and climate"
