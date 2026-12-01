/**
 * M4 getTicketHistory — the student's support tickets / service requests from
 * the SIS JSON API.
 *
 * Real-data finding (fixtures/sis/api-service-fee-requests.json and the route
 * registry in fixtures/sis/scripts/_next_static_chunks_06g6xm6xkdikn.js.txt):
 * the working LIST endpoint for student requests is student/service-fee-requests
 * (services.LIST_SERVICE_REQUEST). The sibling routes (transcript-requests,
 * letter-requests, id-card-requests, switch-enrollment-requests) are create
 * routes and return 404/500 on GET (captured evidence:
 * api-transcript-requests.txt, api-letter-requests.json, api-id-card-requests.txt,
 * api-switch-requests.txt). Those are M5 write surface — NOT built here.
 *
 * The captured list is EMPTY for this account (total 0), so the item schema is
 * not fixture-verified: item fields are read best-effort via optionalKey and
 * print "unknown" when absent — never a guessed value (src/selectors.ts
 * sis.ticket* entries stay UNVERIFIED until a non-empty capture exists).
 *
 * Read-only GET through the existing read path (single queue, cache).
 *
 * CLI: npm run tickets
 */
import { pathToFileURL } from "node:url";
import { apiUrl, endpoints, sisGetJson } from "../lib/sis-api.js";
import { acquireSchoolAccountLock } from "../lib/lock.js";
import { optionalKey, requireKey } from "../selectors.js";

export interface TicketRow {
  id: string;
  subject: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface TicketHistoryReport {
  total: number;
  tickets: TicketRow[];
  sourceUrl: string;
}

function str(v: unknown): string {
  if (v === null || v === undefined || v === "") return "unknown";
  return String(v);
}

export async function getTicketHistory(): Promise<TicketHistoryReport> {
  const body = (await sisGetJson(apiUrl(endpoints.serviceRequests))) as {
    data?: Record<string, unknown>;
  };
  const envelope = (body.data ?? {}) as Record<string, unknown>;
  const total = Number(envelope[requireKey("sis.ticketTotal")] ?? 0);
  const items = Array.isArray(envelope[requireKey("sis.ticketItems")])
    ? (envelope[requireKey("sis.ticketItems")] as unknown[])
    : [];

  // Item keys are UNVERIFIED (empty fixture): best-effort reads, "unknown" when absent.
  const kId = optionalKey("sis.ticketItemId");
  const kSubject = optionalKey("sis.ticketSubject");
  const kStatus = optionalKey("sis.ticketStatus");
  const kCreated = optionalKey("sis.ticketCreatedAt");
  const kUpdated = optionalKey("sis.ticketUpdatedAt");

  const tickets = items.map((raw) => {
    const t = (raw ?? {}) as Record<string, unknown>;
    return {
      id: str(t[kId]),
      subject: str(t[kSubject]),
      status: str(t[kStatus]),
      createdAt: str(t[kCreated]),
      updatedAt: str(t[kUpdated]),
    };
  });

  return {
    total,
    tickets,
    sourceUrl: `${endpoints.serviceRequests.base}/${endpoints.serviceRequests.path}`,
  };
}

function printReport(r: TicketHistoryReport): void {
  console.log("Support tickets and service requests (SIS)");
  console.log(`Source: ${r.sourceUrl}`);
  console.log(`Total records reported by the API: ${r.total}`);
  if (r.tickets.length === 0) {
    console.log("No tickets found in the real data (the account's request list is currently empty).");
    return;
  }
  for (const t of r.tickets) {
    console.log("");
    console.log(`Ticket ${t.id} | ${t.subject}`);
    console.log(`  Status: ${t.status} | Created: ${t.createdAt} | Last update: ${t.updatedAt}`);
    console.log(`  Source: ${r.sourceUrl}`);
  }
}

function main(): void {
  void (async () => {
    // Cross-process school-account lock (PM M5 ruling): released in finally.
    const release = await acquireSchoolAccountLock("tickets");
    try {
      printReport(await getTicketHistory());
    } finally {
      release();
    }
  })().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
