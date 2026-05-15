import {
  BadRequestException,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { ReconcileService } from './reconcile.service';
import { DiscrepancyType, ReconciliationResult } from './types/transaction.types';

const ALLOWED_TYPES: DiscrepancyType[] = [
  'MISSING_IN_A',
  'MISSING_IN_B',
  'AMOUNT_MISMATCH',
  'STATUS_MISMATCH',
];

@Controller('reconcile')
export class ReconcileController {
  constructor(private readonly reconcileService: ReconcileService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'fileA', maxCount: 1 },
        { name: 'fileB', maxCount: 1 },
      ],
      {
        storage: diskStorage({
          destination: './uploads',
          filename: (_req, file, cb) => {
            const suffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
            cb(null, `${suffix}${extname(file.originalname)}`);
          },
        }),
        fileFilter: (_req, file, cb) => {
          if (extname(file.originalname).toLowerCase() !== '.csv') {
            return cb(new BadRequestException('Only .csv files are accepted'), false);
          }
          cb(null, true);
        },
        limits: { fileSize: 500 * 1024 * 1024 }, // 500 MB per file
      },
    ),
  )
  async reconcile(
    @UploadedFiles()
    files: { fileA?: Express.Multer.File[]; fileB?: Express.Multer.File[] },
    @Query('page') rawPage = '1',
    @Query('limit') rawLimit = '50',
    @Query('type') type?: string,
  ): Promise<ReconciliationResult> {
    if (!files?.fileA?.[0] || !files?.fileB?.[0]) {
      throw new BadRequestException('Both fileA and fileB are required');
    }

    const fileAPath = files.fileA[0].path;
    const fileBPath = files.fileB[0].path;

    if (type && !ALLOWED_TYPES.includes(type as DiscrepancyType)) {
      throw new BadRequestException(
        `Invalid type filter. Allowed values: ${ALLOWED_TYPES.join(', ')}`,
      );
    }

    const page = Math.max(1, parseInt(rawPage, 10) || 1);
    const limit = Math.min(1000, Math.max(1, parseInt(rawLimit, 10) || 50));

    try {
      const { summary, discrepancies } = await this.reconcileService.reconcile(
        fileAPath,
        fileBPath,
      );

      const filtered = type
        ? discrepancies.filter((d) => d.type === type)
        : discrepancies;

      const total = filtered.length;
      const totalPages = Math.ceil(total / limit);
      const offset = (page - 1) * limit;
      const paginated = filtered.slice(offset, offset + limit);

      return {
        summary,
        discrepancies: paginated,
        pagination: { page, limit, total, totalPages },
      };
    } finally {
      await this.reconcileService.cleanupFiles([fileAPath, fileBPath]);
    }
  }
}
