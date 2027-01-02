// Explicitly disposable PostgreSQL rehearsal. No existing database URL is
// accepted and the child checks can only target the new loopback instance.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import {randomBytes} from "node:crypto";
import {spawn} from "node:child_process";
import EmbeddedPostgres from "embedded-postgres";
import pgClient from "pg";
const dir=await fs.mkdtemp(path.join(os.tmpdir(),"vahan-rto-report-rehearsal-"));
const probe=net.createServer();
await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));
const port=probe.address().port;
await new Promise(resolve=>probe.close(resolve));
const password=randomBytes(24).toString("hex");
const pg=new EmbeddedPostgres({databaseDir:dir,user:"testuser",password,port,persistent:false,postgresFlags:["-h","127.0.0.1","-k",""],initdbFlags:["--locale=C"],onLog:()=>{}});
try {
 await pg.initialise();await pg.start();await pg.createDatabase("rto_report_rehearsal");
 const db=new URL(`postgresql://127.0.0.1:${port}/rto_report_rehearsal?sslmode=disable`);
 db.username="testuser";db.password=password;
 const client=new pgClient.Client({connectionString:db.href,ssl:false});
 try{await client.connect();await client.query(await fs.readFile(new URL("../db/schema.sql",import.meta.url),"utf8"));}
 finally{await client.end();}
 const env={...process.env,DATABASE_URL:db.href,PGSSL:"false",NODE_ENV:"test",GEMINI_API_KEY:"",GROQ_API_KEY:"",TELEGRAM_BOT_TOKEN:"",VAHAN_DISABLE_LIVE_REFRESH:"1",AI_QUERY_PROVIDER:"none",FACTOR_AGENT_PROVIDER:"none"};
 for(const file of ["scripts/rto-reports-integration-check.mjs","scripts/rto-source-db-check.mjs"]){
  const code=await new Promise(resolve=>{
   const child=spawn(process.execPath,[file],{env,stdio:"inherit"});
   child.on("error",()=>resolve(1));child.on("exit",code=>resolve(code??1));
  });
  if(code!==0)throw Error("Disposable RTO rehearsal failed: "+file);
 }
 console.log("Disposable RTO rehearsal: 100-office report readiness, Daily publication arithmetic, revision/cache behavior, and append-only collection evidence passed.");
}finally{await pg.stop().catch(()=>{});await fs.rm(dir,{recursive:true,force:true});}
