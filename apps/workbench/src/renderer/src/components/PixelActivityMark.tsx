import { cn } from "@/lib/utils";

const MARK_CELLS: ReadonlyArray<{ id: string; on: boolean; delay: number }> = [
  { id: "r0c0", on: true, delay: 0 },
  { id: "r0c1", on: false, delay: 120 },
  { id: "r0c2", on: true, delay: 240 },
  { id: "r1c0", on: false, delay: 120 },
  { id: "r1c1", on: true, delay: 240 },
  { id: "r1c2", on: false, delay: 360 },
  { id: "r2c0", on: true, delay: 240 },
  { id: "r2c1", on: true, delay: 360 },
  { id: "r2c2", on: true, delay: 480 },
];

export function PixelActivityMark({
  active = false,
  className,
}: {
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-grid size-3.5 shrink-0 grid-cols-3 gap-[1.5px] p-[1px]", className)}
    >
      {MARK_CELLS.map((cell) => (
        <i
          key={cell.id}
          style={active ? { animationDelay: `${cell.delay}ms` } : undefined}
          className={cn(
            "block size-full rounded-[1px] bg-current",
            cell.on ? "opacity-90" : "opacity-20",
            active && cell.on && "murasaki-twinkle-cell",
          )}
        />
      ))}
    </span>
  );
}
