import { Injectable, Logger } from '@nestjs/common';
import { createReadStream, promises as fs } from 'fs';
import { parse } from 'csv-parse';
import {
  Discrepancy,
  DiscrepancyType,
  ReconciliationSummary,
  Transaction,
} from './types/transaction.types';

interface ParseStats {
  map: Map<string, Transaction>;
  count: number;
  skipped: number;
}

@Injectable()
export class ReconcileService {
  private readonly logger = new Logger(ReconcileService.name);

  async reconcile(
    fileAPath: string,
    fileBPath: string,
  ): Promise<{ summary: ReconciliationSummary; discrepancies: Discrepancy[] }> {
    const start = Date.now();

    const [statsA, statsB] = await Promise.all([
      this.buildTransactionMap(fileAPath),
      this.buildTransactionMap(fileBPath),
    ]);

    const discrepancies = this.compare(statsA.map, statsB.map);

    const missingInB = discrepancies.filter((d) => d.type === 'MISSING_IN_B').length;
    const missingInA = discrepancies.filter((d) => d.type === 'MISSING_IN_A').length;
    const amountMismatches = discrepancies.filter((d) => d.type === 'AMOUNT_MISMATCH').length;
    const statusMismatches = discrepancies.filter((d) => d.type === 'STATUS_MISMATCH').length;

    const matched = statsA.count - missingInB - amountMismatches - statusMismatches;

    const summary: ReconciliationSummary = {
      totalInA: statsA.count,
      totalInB: statsB.count,
      matched: Math.max(0, matched),
      missingInB,
      missingInA,
      amountMismatches,
      statusMismatches,
      totalDiscrepancies: discrepancies.length,
      processedAt: new Date().toISOString(),
      processingTimeMs: Date.now() - start,
    };

    this.logger.log(
      `Reconciliation complete in ${summary.processingTimeMs}ms — ` +
        `${summary.totalDiscrepancies} discrepancies across ${statsA.count + statsB.count} records`,
    );

    return { summary, discrepancies };
  }

  private async buildTransactionMap(filePath: string): Promise<ParseStats> {
    const map = new Map<string, Transaction>();
    let skipped = 0;

    const parser = createReadStream(filePath).pipe(
      parse({
        columns: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
      }),
    );

    for await (const row of parser) {
      const transactionId = row['transaction_id'] ?? row['transactionId'] ?? row['id'];
      const rawAmount = row['amount'];

      if (!transactionId) {
        skipped++;
        continue;
      }

      const amount = parseFloat(rawAmount);
      if (isNaN(amount)) {
        skipped++;
        continue;
      }

      map.set(transactionId, {
        transactionId,
        timestamp: row['timestamp'] ?? row['date'] ?? row['created_at'] ?? '',
        amount,
        currency: (row['currency'] ?? '').toUpperCase(),
        status: (row['status'] ?? '').toUpperCase(),
      });
    }

    if (skipped > 0) {
      this.logger.warn(`Skipped ${skipped} malformed rows in ${filePath}`);
    }

    return { map, count: map.size, skipped };
  }

  private compare(
    mapA: Map<string, Transaction>,
    mapB: Map<string, Transaction>,
  ): Discrepancy[] {
    const discrepancies: Discrepancy[] = [];

    for (const [id, txA] of mapA) {
      const txB = mapB.get(id);

      if (!txB) {
        discrepancies.push(this.buildDiscrepancy(id, 'MISSING_IN_B', txA, undefined));
        continue;
      }

      if (this.amountDiffers(txA.amount, txB.amount)) {
        discrepancies.push(
          this.buildDiscrepancy(id, 'AMOUNT_MISMATCH', txA, txB),
        );
      }

      if (txA.status !== txB.status) {
        discrepancies.push(
          this.buildDiscrepancy(id, 'STATUS_MISMATCH', txA, txB),
        );
      }
    }

    for (const [id, txB] of mapB) {
      if (!mapA.has(id)) {
        discrepancies.push(this.buildDiscrepancy(id, 'MISSING_IN_A', undefined, txB));
      }
    }

    return discrepancies;
  }

  private amountDiffers(a: number, b: number): boolean {
    return Math.abs(a - b) > 0.001;
  }

  private buildDiscrepancy(
    transactionId: string,
    type: DiscrepancyType,
    sourceA?: Transaction,
    sourceB?: Transaction,
  ): Discrepancy {
    const details: Record<DiscrepancyType, string> = {
      MISSING_IN_B: `Transaction ${transactionId} exists in System A but not in System B`,
      MISSING_IN_A: `Transaction ${transactionId} exists in System B but not in System A`,
      AMOUNT_MISMATCH: `Amount mismatch for ${transactionId}: A=${sourceA?.amount} B=${sourceB?.amount}`,
      STATUS_MISMATCH: `Status mismatch for ${transactionId}: A=${sourceA?.status} B=${sourceB?.status}`,
    };

    return { transactionId, type, sourceA, sourceB, detail: details[type] };
  }

  async cleanupFiles(paths: string[]): Promise<void> {
    await Promise.allSettled(paths.map((p) => fs.unlink(p)));
  }
}
