export interface BenchmarkSeedResult {
  homeDir: string;
  designSystemVersion: string;
  projectId: string;
  projectSandboxPath: string;
  pageCount: number;
  auditPassed: boolean;
}

export function resetBenchmark(homeDir: string): Promise<BenchmarkSeedResult>;
