export interface BenchmarkSeedResult {
  homeDir: string;
  designSystemVersion: string;
  workspaceId: string;
  workspaceSandboxPath: string;
  pageCount: number;
  auditPassed: boolean;
}

export function resetBenchmark(homeDir: string): Promise<BenchmarkSeedResult>;
