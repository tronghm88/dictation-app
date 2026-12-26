import styles from './home.module.css';

interface QueryErrorProps {
  text: string;
  onRetry(): void;
}

/** A block that could not be read: the other blocks of the page still work. */
export function QueryError({ text, onRetry }: QueryErrorProps) {
  return (
    <p role="alert" className="alert-error">
      {text}{' '}
      <button type="button" className={`btn btn-secondary ${styles.action}`} onClick={onRetry}>
        Thử lại
      </button>
    </p>
  );
}
