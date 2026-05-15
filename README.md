# Transaction Ledger Reconciliation Service

A NestJS backend service that compares two financial transaction CSV exports (from different systems) and identifies every discrepancy — missing transactions, amount mismatches, and status mismatches — via a single REST endpoint.

---

## Features

- Streaming CSV parsing — handles files with 1 million+ rows without loading them fully into memory
- Concurrent file processing — both files are parsed at the same time
- O(n + m) reconciliation using hash maps for instant lookups
- Four discrepancy types detected: `MISSING_IN_A`, `MISSING_IN_B`, `AMOUNT_MISMATCH`, `STATUS_MISMATCH`
- Paginated and filterable results
- Automatic cleanup of uploaded temp files after every request

---

## Requirements

- Node.js 18+
- npm

---

## Setup

```bash
# Install dependencies
npm install

# Development (watch mode)
npm run start:dev

# Production
npm run build
npm run start:prod
```

The server starts on **port 3000** by default. Set the `PORT` environment variable to override.

---

## CSV Format

Both uploaded files must be valid CSV with a header row. The following columns are recognised:

| Column | Required | Accepted names |
|---|---|---|
| Transaction ID | Yes | `transaction_id`, `transactionId`, `id` |
| Amount | Yes | `amount` (must be numeric) |
| Timestamp | No | `timestamp`, `date`, `created_at` |
| Currency | No | `currency` |
| Status | No | `status` |

Rows with a missing transaction ID or a non-numeric amount are skipped and a warning is logged.

**Example**

```csv
transaction_id,timestamp,amount,currency,status
TXN001,2024-01-15T10:00:00Z,100.00,USD,SUCCESS
TXN002,2024-01-15T10:01:00Z,250.50,EUR,FAILED
TXN003,2024-01-15T10:02:00Z,75.00,GBP,SUCCESS
```

---

## API

### `POST /reconcile`

Upload two CSV files and receive a full reconciliation report.

**Request**

`Content-Type: multipart/form-data`

| Field | Type | Description |
|---|---|---|
| `fileA` | file (.csv) | Export from System A |
| `fileB` | file (.csv) | Export from System B |

**Query Parameters**

| Parameter | Default | Description |
|---|---|---|
| `page` | `1` | Page number |
| `limit` | `50` | Results per page (max 1000) |
| `type` | — | Filter by discrepancy type (see below) |

**Discrepancy types**

| Value | Meaning |
|---|---|
| `MISSING_IN_B` | Transaction exists in A but not in B |
| `MISSING_IN_A` | Transaction exists in B but not in A |
| `AMOUNT_MISMATCH` | Same transaction ID, different amount |
| `STATUS_MISMATCH` | Same transaction ID, different status |

**Example request**

```bash
curl -X POST "http://localhost:3000/reconcile?page=1&limit=50" \
  -F "fileA=@./systemA.csv" \
  -F "fileB=@./systemB.csv"
```

**Example response**

```json
{
  "summary": {
    "totalInA": 6,
    "totalInB": 5,
    "matched": 2,
    "missingInB": 2,
    "missingInA": 1,
    "amountMismatches": 1,
    "statusMismatches": 1,
    "totalDiscrepancies": 5,
    "processedAt": "2024-01-15T10:00:00.000Z",
    "processingTimeMs": 84
  },
  "discrepancies": [
    {
      "transactionId": "TXN002",
      "type": "AMOUNT_MISMATCH",
      "sourceA": {
        "transactionId": "TXN002",
        "timestamp": "2024-01-15T10:01:00Z",
        "amount": 250.5,
        "currency": "EUR",
        "status": "SUCCESS"
      },
      "sourceB": {
        "transactionId": "TXN002",
        "timestamp": "2024-01-15T10:01:00Z",
        "amount": 251,
        "currency": "EUR",
        "status": "SUCCESS"
      },
      "detail": "Amount mismatch for TXN002: A=250.5 B=251"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 50,
    "total": 5,
    "totalPages": 1
  }
}
```

---

## Project Structure

```
src/
├── main.ts                          # Bootstrap, CORS, ValidationPipe
├── app.module.ts                    # Root module
└── reconcile/
    ├── reconcile.module.ts
    ├── reconcile.controller.ts      # POST /reconcile — upload handling, pagination
    ├── reconcile.service.ts         # Streaming CSV parse + hash-map comparison
    └── types/
        └── transaction.types.ts    # Shared TypeScript interfaces

uploads/                            # Temp storage — files deleted after every request
```

---

## Testing

### 1. Create sample CSV files

```bash
cat > /tmp/systemA.csv << 'EOF'
transaction_id,timestamp,amount,currency,status
TXN001,2024-01-15T10:00:00Z,100.00,USD,SUCCESS
TXN002,2024-01-15T10:01:00Z,250.50,EUR,SUCCESS
TXN003,2024-01-15T10:02:00Z,75.00,GBP,FAILED
TXN004,2024-01-15T10:03:00Z,500.00,USD,SUCCESS
TXN005,2024-01-15T10:04:00Z,30.00,USD,SUCCESS
TXN006,2024-01-15T10:05:00Z,1200.00,EUR,SUCCESS
EOF

cat > /tmp/systemB.csv << 'EOF'
transaction_id,timestamp,amount,currency,status
TXN001,2024-01-15T10:00:00Z,100.00,USD,SUCCESS
TXN002,2024-01-15T10:01:00Z,251.00,EUR,SUCCESS
TXN003,2024-01-15T10:02:00Z,75.00,GBP,SUCCESS
TXN004,2024-01-15T10:03:00Z,500.00,USD,SUCCESS
TXN007,2024-01-15T10:06:00Z,99.99,USD,SUCCESS
EOF
```

### 2. Start the server

```bash
npm run start:dev
```

### 3. Run test requests

**Full reconciliation**
```bash
curl -s -X POST http://localhost:3000/reconcile \
  -F "fileA=@/tmp/systemA.csv" \
  -F "fileB=@/tmp/systemB.csv" | python3 -m json.tool
```

**Filter by type**
```bash
curl -s -X POST "http://localhost:3000/reconcile?type=MISSING_IN_B" \
  -F "fileA=@/tmp/systemA.csv" \
  -F "fileB=@/tmp/systemB.csv" | python3 -m json.tool
```

**Paginate results**
```bash
curl -s -X POST "http://localhost:3000/reconcile?page=1&limit=2" \
  -F "fileA=@/tmp/systemA.csv" \
  -F "fileB=@/tmp/systemB.csv" | python3 -m json.tool
```

**Identical files — expect zero discrepancies**
```bash
curl -s -X POST http://localhost:3000/reconcile \
  -F "fileA=@/tmp/systemA.csv" \
  -F "fileB=@/tmp/systemA.csv" | python3 -m json.tool
```

**Invalid file type — expect 400**
```bash
echo "not a csv" > /tmp/bad.txt
curl -s -X POST http://localhost:3000/reconcile \
  -F "fileA=@/tmp/bad.txt" \
  -F "fileB=@/tmp/systemB.csv"
```

**Missing file — expect 400**
```bash
curl -s -X POST http://localhost:3000/reconcile \
  -F "fileA=@/tmp/systemA.csv"
```

---

## Error Responses

| Scenario | Status | Message |
|---|---|---|
| Non-CSV file uploaded | 400 | `Only .csv files are accepted` |
| One or both files missing | 400 | `Both fileA and fileB are required` |
| Invalid `type` query param | 400 | Lists the allowed values |
| File exceeds 500 MB | 413 | Payload too large |
