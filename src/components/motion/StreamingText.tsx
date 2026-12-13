/**
 * StreamingText.tsx: text that grows while it streams in; each new word blurs into focus.
 * Words keep their index as key, so already-shown words never replay. Reduced motion: words fade only.
 * The region is aria-busy while streaming so screen readers read the settled text, not every token.
 */
export interface StreamingTextProps {
  text: string;
  streaming: boolean;
  className?: string;
}

export function StreamingText({ text, streaming, className }: StreamingTextProps) {
  const words = text.split(/(\s+)/).filter(Boolean);
  return (
    <p className={`kit-stream ${className ?? ''}`.trim()} aria-busy={streaming}>
      {words.map((word, index) =>
        /^\s+$/.test(word) ? (
          word
        ) : (
          <span key={index} className="kit-stream__word">
            {word}
          </span>
        ),
      )}
    </p>
  );
}
