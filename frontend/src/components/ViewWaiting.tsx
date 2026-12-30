/** What a view shows while nothing is known about the dataset. */
export function ViewWaiting({ failed }: { failed: boolean }) {
  return (
    <div className="view-placeholder">
      {failed ? 'The dataset could not be loaded.' : 'Loading…'}
    </div>
  );
}
