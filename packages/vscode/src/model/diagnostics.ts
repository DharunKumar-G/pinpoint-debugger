import type { Finding } from '@pinpoint/core';

export type FindingDiagnostic = {
  /** 1-based. */
  line: number;
  message: string;
  severity: 'error' | 'warning' | 'information';
};

const SEVERITY: Record<Finding['severity'], FindingDiagnostic['severity']> = {
  high: 'error',
  medium: 'warning',
  low: 'information',
};

/** Guard findings grouped by file, in finding order: high -> error, medium -> warning, low -> information. */
export function findingDiagnostics(findings: readonly Finding[]): Map<string, FindingDiagnostic[]> {
  const byFile = new Map<string, FindingDiagnostic[]>();
  for (const finding of findings) {
    const list = byFile.get(finding.file) ?? [];
    list.push({
      line: finding.line,
      message: finding.message,
      severity: SEVERITY[finding.severity],
    });
    byFile.set(finding.file, list);
  }
  return byFile;
}
