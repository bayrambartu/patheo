export function CvError({ message }: { message: string | null }) {
  // Always rendered so the live region exists before the message arrives.
  return (
    <div role="alert">
      {message && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {message}
        </p>
      )}
    </div>
  );
}
