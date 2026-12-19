// TODO(spec 005 T062): placeholder so the `/videos/:videoId/edit` route (T061) builds on its own.
// The real editor page (header, Info and Timeline tabs) replaces this file at merge.
import { useParams } from 'react-router';

export function EditorPage() {
  const { videoId = '' } = useParams();
  return (
    <section data-video-id={videoId}>
      <h1>Sửa bài học</h1>
    </section>
  );
}
