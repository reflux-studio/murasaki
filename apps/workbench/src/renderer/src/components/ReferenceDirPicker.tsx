import { CheckIcon, ChevronDownIcon, FolderIcon, FolderPlusIcon } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

const RECENT_DIRS_STORAGE_KEY = "murasaki.recentReferenceDirs";
const MAX_RECENT_DIRS = 12;

function readRecentDirs(): string[] {
  try {
    const raw = window.localStorage?.getItem(RECENT_DIRS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
  } catch {
    return [];
  }
}

function writeRecentDirs(dirs: string[]): void {
  try {
    window.localStorage?.setItem(
      RECENT_DIRS_STORAGE_KEY,
      JSON.stringify(dirs.slice(0, MAX_RECENT_DIRS)),
    );
  } catch {
    // Ignore storage errors
  }
}

function getFolderName(absPath: string): string {
  return absPath.split(/[\\/]/).filter(Boolean).pop() || absPath;
}

function formatTildePath(absPath: string, homeDir?: string): string {
  if (homeDir) {
    const cleanHome = homeDir.replace(/[\\/]+$/, "");
    if (absPath === cleanHome) return "~";
    if (absPath.startsWith(`${cleanHome}/`) || absPath.startsWith(`${cleanHome}\\`)) {
      return `~/${absPath.slice(cleanHome.length + 1).replace(/\\/g, "/")}`;
    }
  }
  return absPath;
}

export interface ReferenceDirPickerProps {
  referenceDirs: string[];
  homeDir?: string;
  disabled?: boolean;
  onAddDir: (dir: string) => void;
  onRemoveDir: (dir: string) => void;
}

export function ReferenceDirPicker({
  referenceDirs,
  homeDir,
  disabled,
  onAddDir,
  onRemoveDir,
}: ReferenceDirPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [recentDirs, setRecentDirs] = useState<string[]>(() => readRecentDirs());

  const allDirs = useMemo(() => {
    const seen = new Set<string>();
    const combined: string[] = [];
    for (const dir of [...referenceDirs, ...recentDirs]) {
      const clean = dir.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      combined.push(clean);
    }
    return combined;
  }, [referenceDirs, recentDirs]);

  const rememberAndAttach = (dir: string) => {
    const clean = dir.trim();
    if (!clean) return;
    const next = [clean, ...recentDirs.filter((d) => d !== clean)].slice(0, MAX_RECENT_DIRS);
    setRecentDirs(next);
    writeRecentDirs(next);
    onAddDir(clean);
  };

  const toggleDir = (dir: string) => {
    if (referenceDirs.includes(dir)) {
      onRemoveDir(dir);
    } else {
      rememberAndAttach(dir);
    }
  };

  const handleBrowse = () => {
    setOpen(false);
    void window.murasaki.dialog.pickDirectory().then((dir) => {
      if (dir) {
        rememberAndAttach(dir);
      }
    });
  };

  const firstDir = referenceDirs[0];
  const triggerLabel =
    referenceDirs.length === 0
      ? t("acp.refDirTriggerEmpty")
      : referenceDirs.length === 1 && firstDir
        ? getFolderName(firstDir)
        : firstDir
          ? `${getFolderName(firstDir)} +${referenceDirs.length - 1}`
          : t("acp.refDirTriggerEmpty");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-ref-dir-picker
          disabled={disabled}
          title={
            referenceDirs.length > 0
              ? `${t("acp.refDirTooltip")}: ${referenceDirs.join(", ")}`
              : t("acp.refDirTooltip")
          }
          className={cn(
            "inline-flex h-5.5 max-w-[148px] shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] transition-colors disabled:pointer-events-none disabled:opacity-55",
            referenceDirs.length > 0
              ? "bg-primary/10 font-medium text-primary hover:bg-primary/15"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <FolderIcon className="size-3 shrink-0" />
          <span className="truncate">{triggerLabel}</span>
          <ChevronDownIcon className="size-3 shrink-0 opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-72 p-0">
        <Command>
          <CommandInput placeholder={t("acp.refDirSearchPlaceholder")} />
          <CommandList>
            <CommandEmpty>{t("acp.refDirEmpty")}</CommandEmpty>
            {allDirs.length > 0 && (
              <CommandGroup heading={t("acp.refDirTooltip")}>
                {allDirs.map((dir) => {
                  const selected = referenceDirs.includes(dir);
                  const folderName = getFolderName(dir);
                  const displayPath = formatTildePath(dir, homeDir);
                  return (
                    <CommandItem
                      key={dir}
                      value={`${folderName} ${displayPath}`}
                      onSelect={() => toggleDir(dir)}
                      className="gap-2 py-1.5 text-xs"
                    >
                      <FolderIcon
                        className={cn(
                          "size-3.5 shrink-0",
                          selected ? "text-primary" : "text-muted-foreground",
                        )}
                      />
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium text-foreground">{folderName}</span>
                        <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                          {displayPath}
                        </span>
                      </div>
                      {selected && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
            <CommandSeparator />
            <CommandGroup>
              <CommandItem
                value="__browse_ref_dir__"
                onSelect={handleBrowse}
                className="text-xs font-medium text-primary"
              >
                <FolderPlusIcon className="size-3.5" />
                <span>{t("acp.refDirPickAction")}</span>
              </CommandItem>
              {referenceDirs.length > 0 && (
                <CommandItem
                  value="__clear_ref_dirs__"
                  onSelect={() => {
                    for (const dir of referenceDirs) {
                      onRemoveDir(dir);
                    }
                    setOpen(false);
                  }}
                  className="text-xs text-muted-foreground"
                >
                  <span>{t("acp.refDirClearAll")}</span>
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
