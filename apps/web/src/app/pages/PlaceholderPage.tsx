interface PlaceholderPageProps {
  title: string;
}

/** Temporary page for features that are built in later phases. */
export function PlaceholderPage({ title }: PlaceholderPageProps) {
  return (
    <section>
      <h1>{title}</h1>
      <p className="hint">Tính năng này đang được phát triển.</p>
    </section>
  );
}

export function NotFoundPage() {
  return (
    <section>
      <h1>Không tìm thấy trang</h1>
      <p className="hint">Trang bạn mở không tồn tại.</p>
    </section>
  );
}
