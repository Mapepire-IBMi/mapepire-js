import { beforeAll, expect, test, vi } from "vitest";
import { Pool } from "../src/pool";
import { ENV_CREDS } from "./env";
import { SQLJob, getRootCertificate } from "../src";
import { BlobRef, DaemonServer, QueryResult } from "../src/types";
import { JobStatus } from "../src/states";

let creds: DaemonServer = { ...ENV_CREDS };

beforeAll(async () => {
  creds.ca = await getRootCertificate(creds);
});

test(`Simple pool (using pool#execute)`, async () => {
  const pool = new Pool({ creds, maxSize: 5, startingSize: 3 });
  let jobNames: string[];

  await pool.init();

  const resultsA = await Promise.all([
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
  ]);

  jobNames = resultsA.map((res) => res.data[0]["00001"]);

  console.log(jobNames);

  expect(jobNames.length).toBe(3);
  expect(pool.getActiveJobCount()).toBe(3);

  const resultsB = await Promise.all([
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
    pool.execute<Record<string, string>>(`values (job_name)`),
  ]);

  jobNames = resultsB.map((res) => res.data[0]["00001"]);

  console.log(jobNames);

  expect(jobNames.length).toBe(15);
  expect(pool.getActiveJobCount()).toBeGreaterThanOrEqual(3);
  expect(pool.getActiveJobCount()).toBeLessThanOrEqual(5);

  await pool.end();
});

test(`Pool tagged function`, async () => {
  const pool = new Pool({ creds, maxSize: 1, startingSize: 1 });
  
  await pool.init();

  const baseSalary = 1000;

  const result = await pool.sql`
    select * from sample.employee where salary > ${baseSalary}
  `;

  expect(result.has_results).toBe(true);
  expect(result.data.length).toBeGreaterThan(0);

  await pool.end();
});

test("Starting size greater than max size", async () => {
  const pool = new Pool({ creds, maxSize: 1, startingSize: 10 });
  await expect(() => pool.init()).rejects.toThrowError(
    "Max size must be greater than or equal to starting size"
  );
});

test("Max size of 0", async () => {
  const pool = new Pool({ creds, maxSize: 0, startingSize: 10 });
  await expect(() => pool.init()).rejects.toThrowError(
    "Max size must be greater than 0"
  );
});

test("Starting size of 0", async () => {
  const pool = new Pool({ creds, maxSize: 5, startingSize: 0 });
  await expect(() => pool.init()).rejects.toThrowError(
    "Starting size must be greater than 0"
  );
});

test("Performance test", async () => {
  let pool = new Pool({ creds, maxSize: 5, startingSize: 5 });

  // Pool 1
  await pool.init();
  const startPool1 = Date.now();
  let queries = [];
  for (let i = 0; i < 20; i++) {
    queries.push(pool.execute("select * FROM SAMPLE.SYSCOLUMNS"));
  }
  let results: QueryResult<any>[] = await Promise.all(queries);
  const endPool1 = Date.now();
  pool.end();

  results.forEach((res) => expect(res.has_results).toBe(true));

  // Pool 2
  pool = new Pool({ creds, maxSize: 1, startingSize: 1 });
  await pool.init();
  const startPool2 = Date.now();
  queries = [];
  for (let i = 0; i < 20; i++) {
    queries.push(pool.execute("select * FROM SAMPLE.SYSCOLUMNS"));
  }
  results = await Promise.all(queries);

  const endPool2 = Date.now();

  pool.end();
  results.forEach((res) => expect(res.has_results).toBe(true));

  // Compare
  const multiJobPoolTime = endPool1 - startPool1;
  const singleJobPoolTime = endPool2 - startPool2;

  // Expect singlejob to be slower than multi job
  expect(singleJobPoolTime).toBeGreaterThan(multiJobPoolTime);
}, 30000);

test("Pool is faster than single job", async () => {
  let pool = new Pool({ creds, maxSize: 5, startingSize: 5 });

  // Pool 1
  await pool.init();
  const startPool = performance.now();

  let queries = [];
  for (let i = 0; i < 20; i++) {
    queries.push(pool.execute("select * FROM SAMPLE.SYSCOLUMNS"));
  }
  let results: QueryResult<any>[] = await Promise.all(queries);

  const endPool = performance.now();

  pool.end();

  results.forEach((res) => expect(res.has_results).toBe(true));

  // SQL job
  const sqlJob = new SQLJob();
  await sqlJob.connect(creds);
  const startJob = performance.now();
  queries = [];
  for (let i = 0; i < 20; i++) {
    queries.push(sqlJob.execute("select * FROM SAMPLE.SYSCOLUMNS"));
  }
  results = await Promise.all(queries);

  const endJob = performance.now();

  sqlJob.close();

  results.forEach((res) => expect(res.has_results).toBe(true));

  // Compare
  const multiJobPoolTime = endPool - startPool;
  const singleJobTime = endJob - startJob;

  // Expect single job to be slower than multi job pool
  expect(singleJobTime).toBeGreaterThan(multiJobPoolTime);
}, 30000);

test("Pop jobs returns free job", async () => {
  let pool = new Pool({ creds, maxSize: 5, startingSize: 5 });
  await pool.init();
  expect(pool.getActiveJobCount()).toBe(5);
  // Initiate a bunch of jobs
  const executedPromises = [
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
  ];
  const job = await pool.popJob();
  expect(job.getUniqueId()).toMatch(/sqljob/);
  expect(job.getStatus()).toBe(JobStatus.READY);
  expect(job.getRunningCount()).toBe(0);
  expect(pool.getActiveJobCount()).toBe(4);
  await Promise.all(executedPromises);
  await pool.end();
});

test("Pop job with pool ignore", async () => {
  let pool = new Pool({ creds, maxSize: 1, startingSize: 1 });
  await pool.init();
  expect(pool.getActiveJobCount()).toBe(1);
  const executedPromises = [pool.execute("select * FROM SAMPLE.SYSCOLUMNS")];
  // Since all the jobs are busy, expect that a new job should be created.
  // Since no job was removed from the pool, and none was added, pool size shouldn't
  // change
  const job = await pool.popJob();
  expect(job.getStatus()).toBe(JobStatus.READY);
  expect(pool.getActiveJobCount()).toBe(1);
  await Promise.all(executedPromises);
  await pool.end();
});

test("Pool with no space, no ready job doesn't increase pool size", async () => {
  let pool = new Pool({ creds, maxSize: 1, startingSize: 1 });
  await pool.init();
  const addJobSpy = vi.spyOn(pool as any, "addJob");
  expect(pool.getActiveJobCount()).toBe(1);
  // Initiate a bunch of jobs
  const executedPromises = [
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
  ];
  const job = pool.getJob();
  expect(job.getStatus()).toBe(JobStatus.BUSY);
  expect(job.getRunningCount()).toBe(3);
  await Promise.all(executedPromises);
  expect(addJobSpy).not.toHaveBeenCalled();
  expect(pool.getActiveJobCount()).toBe(1);
  await pool.end();
});

test("Pool with no space but ready job returns ready job", async () => {
  let pool = new Pool({ creds, maxSize: 2, startingSize: 2 });
  await pool.init();
  expect(pool.getActiveJobCount()).toBe(2);
  const addJobSpy = vi.spyOn(pool as any, "addJob");
  const executedPromise = [pool.execute("select * FROM SAMPLE.SYSCOLUMNS")];
  const job = pool.getJob();
  expect(job.getStatus()).toBe(JobStatus.READY);
  expect(job.getRunningCount()).toBe(0);
  await Promise.all(executedPromise);
  expect(addJobSpy).not.toHaveBeenCalled();
  await pool.end();
});

test("Pool with space but no ready job, adds job to pool", async () => {
  const pool = new Pool({ creds, maxSize: 2, startingSize: 1 });
  await pool.init();
  const addJobSpy = vi.spyOn(pool as any, "addJob");
  expect(pool.getActiveJobCount()).toBe(1);

  // Initiate a bunch of jobs
  const executedPromises = [
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
  ];
  const job = pool.getJob();
  expect(job.getStatus()).toBe(JobStatus.BUSY);
  expect(job.getRunningCount()).toBe(5);
  await Promise.all(executedPromises);

  expect(addJobSpy).toHaveBeenCalled();
  await pool.end();
});

test("Freeist job is returned", async () => {
  const pool = new Pool({ creds, maxSize: 3, startingSize: 3 });
  await pool.init();

  // Initiate a bunch of jobs
  const executedPromises = [
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
    pool.execute("select * FROM SAMPLE.SYSCOLUMNS"),
  ];
  const job = pool.getJob();
  expect(job.getStatus()).toBe(JobStatus.BUSY);
  expect(job.getRunningCount()).toBe(2);
  await Promise.all(executedPromises);
  await pool.end();
});

test("pool.fetchBlob() retrieves BLOB bytes without needing the underlying SQLJob", async () => {
  const pool = new Pool({ creds, maxSize: 2, startingSize: 1 });
  await pool.init();

  const SCHEMA = (creds.user as string).toUpperCase();
  const TABLE  = `${SCHEMA}.POOL_BLOB_TEST`;

  // Setup: create a small BLOB table and insert one row
  await pool.execute(`CREATE SCHEMA ${SCHEMA}`).catch(() => {});
  await pool.execute(`DROP TABLE ${TABLE}`).catch(() => {});
  await pool.execute(`CREATE TABLE ${TABLE} ( DATA BLOB(1024) )`);

  const originalText  = "pool fetchBlob test";
  const base64Input   = Buffer.from(originalText, "utf8").toString("base64");
  await pool.execute(`INSERT INTO ${TABLE} (DATA) VALUES (?)`, { parameters: [base64Input] });

  // Execute the SELECT through the pool — get a BlobRef back
  interface BlobRow { DATA: BlobRef }
  const result = await pool.execute<BlobRow>(`SELECT DATA FROM ${TABLE}`);
  expect(result.success).toBe(true);

  const blobRef = result.data[0].DATA;
  expect(typeof blobRef).toBe("object");
  expect(blobRef.blob_url).toMatch(/^\/blob\//);

  // fetchBlob via the pool — no need to reach for the underlying SQLJob
  const buf = await pool.fetchBlob(blobRef);
  expect(buf).toBeInstanceOf(Buffer);
  expect(buf.toString("utf8")).toBe(originalText);

  // Cleanup
  await pool.execute(`DROP TABLE ${TABLE}`).catch(() => {});
  await pool.end();
});

test("getJob returns undefined without throwing when all jobs have ended", async () => {
  const pool = new Pool({ creds, maxSize: 2, startingSize: 1 });
  const [job] = await pool.init();
  await (job as any).dispose();

  expect(() => pool.getJob()).not.toThrow();
  expect(pool.getJob()).toBeUndefined();
});

test("pool.execute and pool.sql create a replacement job when every job has ended", async () => {
  const pool = new Pool({ creds, maxSize: 2, startingSize: 1 });
  const [job] = await pool.init();
  await (job as any).dispose();

  const pending = pool.execute<any>("select 1 as ONE from sysibm.sysdummy1");
  expect(pending).toBeInstanceOf(Promise);
  const res = await pending;
  expect(res.success).toBe(true);

  const tagged = await pool.sql<any>`select cast(${5} as integer) as V from sysibm.sysdummy1`;
  expect(tagged.data[0].V).toBe(5);

  pool.end();
});

test("pool.query throws a clear error (not a TypeError) when every job has ended", async () => {
  const pool = new Pool({ creds, maxSize: 2, startingSize: 1 });
  const [job] = await pool.init();
  await (job as any).dispose();

  expect(() => pool.query("select 1 from sysibm.sysdummy1")).toThrow(/No usable job/);
  pool.end();
});
