import './loading-mark.css';

/** The status caption beside the robot announces what is loading. */
export function LoadingMark({ size = 56 }: { size?: number }) {
  return (
    <img
      className="loading-mark"
      src="/favicon.svg"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
    />
  );
}
