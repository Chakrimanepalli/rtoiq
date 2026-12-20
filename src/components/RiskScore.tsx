/**
 * Risk score with one status dot: the dashboard's signature detail.
 * The figure stays in the primary text color; only the dot carries the level.
 */
type RiskLevel = 'High' | 'Medium' | 'Low' | string | undefined;

const DOT: Record<string, string> = {
  High: 'bg-bad',
  Medium: 'bg-warn',
  Low: 'bg-good',
};

export default function RiskScore({ score, level }: { score: number; level: RiskLevel }) {
  const dot = (level && DOT[level]) || 'bg-neutral-400';
  return (
    <span className="inline-flex items-center gap-2 font-mono tabular-nums text-black dark:text-white">
      <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} />
      <span>{score}</span>
      <span className="text-neutral-500 dark:text-neutral-400">{level}</span>
    </span>
  );
}
