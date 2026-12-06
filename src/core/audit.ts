import fs from 'node:fs';

export interface AuditEvent {
  event: string;
  [key: string]: unknown;
}

export class AuditLogger {
  private eventCount = 0;

  constructor(private readonly filePath: string) {
    fs.writeFileSync(this.filePath, '', 'utf8');
  }

  log(event: string, data: Record<string, unknown> = {}): void {
    this.eventCount += 1;
    const entry = {
      ts: new Date().toISOString(),
      event,
      ...data,
    };

    try {
      fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // The audit log is best-effort; a failed write should not stop the scan.
    }
  }

  get events(): number {
    return this.eventCount;
  }
}
