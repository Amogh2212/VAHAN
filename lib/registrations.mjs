import fs from "node:fs/promises";
import { publicRegistrationCountOrNull } from "./public-registration-count.mjs";
import { hasDatabaseUrl, query, transaction } from "./db.mjs";
import { canonicalRtoLabel, rtoStorageLabels } from "./rto-resolver.mjs";
import { aggregateStateLabels, isAggregateStateQuery, reconcileAggregateStateAliases } from "./state-aggregate-aliases.mjs";

const ALL_RTO = "All Vahan4 Running Office";
const ALL_FILTER = "ALL";
const FILTER_CONTEXT_FIELDS = [
  ["fuel_filter", "fuelFilters"],
  ["vehicle_category_filter", "vehicleCategories"],
  ["norms_filter", "norms"],
  ["vehicle_class_filter", "vehicleClasses"],
];

export const REGISTRATION_HEADERS = [
  "year",
  "month",
  "state",
  "rto",
  "fuel_segment",
  "fuel_type",
  "fuel_filter",
  "vehicle_category_filter",
  "norms_filter",
  "vehicle_class_filter",
  "vehicle_count",
  "scraped_at",
  "source_url",
];

export function parseCsvLine(line) {
  const values = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];
    if (char === '"' && quoted && next === '"') {
      current += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      values.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current);
  return values;
}

export function canonicalRegistrationRows(rows) {
  const result = new Map();
  for (const input of rows) {
    if (rtoStorageLabels(input.state, input.rto).length === 1) {
      result.set(Symbol(), input);
      continue;
    }
    const row = { ...input, rto: canonicalRtoLabel(input.state, input.rto) };
    const key = REGISTRATION_HEADERS.filter((field) =>
      !["vehicle_count", "scraped_at", "source_url"].includes(field))
      .map((field) => row[field]).join("||");
    const previous = result.get(key);
    if (!previous || row.scraped_at > previous.scraped_at) result.set(key, row);
  }
  return [...result.values()];
}

// A damaged cached context must not become a partial but apparently complete
// answer. Reads can still show other valid contexts. Writes must not replace
// the CSV when it contains malformed rows; keep the original for inspection.
export async function readRegistrationsCsv(filePath, { strict = false } = {}) {
  const content = await fs.readFile(filePath, "utf8").catch(error => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const [headerLine, ...lines] = content.trim().split(/\r?\n/).filter(Boolean);
  if (!headerLine) return [];
  const headers = parseCsvLine(headerLine);
  if (new Set(headers).size!==headers.length || ["year","month","state","rto","fuel_type","vehicle_count"].some(field=>!headers.includes(field))) {
    if(strict)throw new RegistrationFreshnessConflict("Registration cache write held: malformed CSV headers.");
    return [];
  }
  const normalized=lines.map(line=>{
    const values=parseCsvLine(line);
    const row=normalizeRegistrationRow(Object.fromEntries(headers.map((header,index)=>[header,values[index]??""])));
    return {row,valid:values.length===headers.length && validRegistrationValue(row)};
  });
  if(strict&&normalized.some(item=>!item.valid)){
    throw new RegistrationFreshnessConflict("Registration cache write held: malformed cached registration values.");
  }
  const invalid=new Set(normalized.filter(item=>!item.valid).map(item=>contextKey(item.row)));
  return canonicalRegistrationRows(normalized.filter(item=>item.valid&&!invalid.has(contextKey(item.row))).map(item=>item.row));
}

function validRegistrationValue(row) {
  return Number.isInteger(row.year)&&row.year>=1900&&row.year<=9999&&Number.isInteger(row.month)&&row.month>=1&&row.month<=12
    && Boolean(row.state&&row.rto&&row.fuel_type)&&Number.isSafeInteger(row.vehicle_count)&&row.vehicle_count>=0;
}

function validRegistrationContexts(rows) {
  const invalid=new Set(rows.filter(row=>!validRegistrationValue(row)).map(contextKey));
  return rows.filter(row=>validRegistrationValue(row)&&!invalid.has(contextKey(row)));
}

export function normalizeRegistrationRow(row) {
  return {
    year: Number(row.year),
    month: Number(row.month),
    state: String(row.state ?? "").trim(),
    rto: String(row.rto ?? "").trim(),
    fuel_segment: String(row.fuel_segment ?? "").trim(),
    fuel_type: String(row.fuel_type ?? "").trim(),
    fuel_filter: String(row.fuel_filter ?? "ALL").trim() || "ALL",
    vehicle_category_filter: String(row.vehicle_category_filter ?? "ALL").trim() || "ALL",
    norms_filter: String(row.norms_filter ?? "ALL").trim() || "ALL",
    vehicle_class_filter: String(row.vehicle_class_filter ?? "ALL").trim() || "ALL",
    vehicle_count: publicRegistrationCountOrNull(row.vehicle_count),
    scraped_at: row.scraped_at && Number.isFinite(Date.parse(row.scraped_at)) ? new Date(row.scraped_at).toISOString() : null,
    source_url: String(row.source_url ?? "").trim(),
  };
}

export async function loadRegistrationRowsFromDb() {
  if (!hasDatabaseUrl()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const result = await query(
    `
      select
        year,
        month,
        state,
        rto,
        fuel_segment,
        fuel_type,
        coalesce(fuel_filter, 'ALL') as fuel_filter,
        coalesce(vehicle_category_filter, 'ALL') as vehicle_category_filter,
        coalesce(norms_filter, 'ALL') as norms_filter,
        coalesce(vehicle_class_filter, 'ALL') as vehicle_class_filter,
        vehicle_count,
        scraped_at,
        source_url
      from registrations
      order by year, month, state, rto, fuel_filter, vehicle_category_filter, norms_filter, vehicle_class_filter, fuel_type
    `,
  );
  return canonicalRegistrationRows(validRegistrationContexts(result.rows.map(normalizeRegistrationRow)));
}

export async function queryRegistrationRows(filters = {}, options = {}) {
  const { whereSql, values } = buildRegistrationWhere(filters, {
    includeDate: true,
    includeFuel: options.includeFuel ?? true,
    stateRtoMode: options.stateRtoMode ?? "aggregate",
  });
  const result = await query(
    `
      select
        year,
        month,
        state,
        rto,
        fuel_segment,
        fuel_type,
        coalesce(fuel_filter, 'ALL') as fuel_filter,
        coalesce(vehicle_category_filter, 'ALL') as vehicle_category_filter,
        coalesce(norms_filter, 'ALL') as norms_filter,
        coalesce(vehicle_class_filter, 'ALL') as vehicle_class_filter,
        vehicle_count,
        scraped_at,
        source_url
      from registrations
      ${whereSql}
      order by year, month, state, rto, fuel_filter, vehicle_category_filter, norms_filter, vehicle_class_filter, fuel_type
    `,
    values,
  );
  return reconcileAggregateStateAliases(canonicalRegistrationRows(validRegistrationContexts(result.rows.map(normalizeRegistrationRow))));
}

export async function queryAvailableMonths(filters = {}) {
  if (isAggregateStateQuery(filters) && aggregateStateLabels(filters.state).length > 1) {
    const rows = await queryRegistrationRows(filters, {includeFuel:false});
    return [...new Map(rows.map(r=>[`${r.year}-${r.month}`,{year:r.year,month:r.month}])).values()];
  }
  const { whereSql, values } = buildRegistrationWhere(filters, { includeDate: true, includeFuel: false });
  const result = await query(
    `
      select distinct year, month
      from registrations
      ${whereSql}
      order by year, month
    `,
    values,
  );
  return result.rows.map((row) => ({ year: Number(row.year), month: Number(row.month) }));
}

export async function queryAvailableMonthFuelTypes(filters = {}) {
  if (isAggregateStateQuery(filters) && aggregateStateLabels(filters.state).length > 1) {
    const rows = await queryRegistrationRows(filters);
    return [...new Map(rows.map(r=>[JSON.stringify([r.year,r.month,r.fuel_type]),{year:r.year,month:r.month,fuelType:r.fuel_type}])).values()];
  }
  const { whereSql, values } = buildRegistrationWhere(filters, { includeDate: true, includeFuel: true });
  const result = await query(
    `
      select distinct year, month, fuel_type
      from registrations
      ${whereSql}
      order by year, month, fuel_type
    `,
    values,
  );
  return result.rows.map((row) => ({
    year: Number(row.year),
    month: Number(row.month),
    fuelType: row.fuel_type,
  }));
}

export async function queryRtos(state = null) {
  const values = [];
  const clauses = [];
  if (state) {
    values.push(state);
    clauses.push(`state = $${values.length}`);
  }
  const result = await query(
    `
      select distinct state, rto
      from registrations
      ${clauses.length ? `where ${clauses.join(" and ")}` : ""}
      order by state, rto
    `,
    values,
  );
  const unique = new Map(result.rows.map((row) => {
    const rto = canonicalRtoLabel(row.state, row.rto);
    return [`${row.state}||${rto}`, { state: row.state, rto }];
  }));
  return [...unique.values()];
}

export async function queryRegistrationFreshness() {
  const result = await query(
    `
      select
        count(*)::int as row_count,
        max((year::text || '-' || lpad(month::text, 2, '0'))) as latest_month
      from registrations
    `,
  );
  return {
    rowCount: Number(result.rows[0]?.row_count ?? 0),
    latestMonth: result.rows[0]?.latest_month ?? null,
  };
}

// Every registration writer uses the same transaction lock. Readers and the
// separate Daily/OEM tables are unaffected. This also serializes insertion of
// an initially absent context, which a SELECT FOR UPDATE alone cannot protect.
export class RegistrationFreshnessConflict extends Error {
  constructor(message) {
    super(message);
    this.name = "RegistrationFreshnessConflict";
    this.code = "REGISTRATION_FRESHNESS_CONFLICT";
  }
}

const CONTEXT_COLUMNS = ["year", "month", "state", "rto", "fuel_filter",
  "vehicle_category_filter", "norms_filter", "vehicle_class_filter"];
const contextValues = row => CONTEXT_COLUMNS.map(column => row[column]);
const contextKey = row => JSON.stringify(contextValues(row));
const rowCapture = row => Date.parse(row.scraped_at);
const sameCapturedRow = (a,b) => a.fuel_type === b.fuel_type &&
  a.fuel_segment === b.fuel_segment && a.vehicle_count === b.vehicle_count &&
  rowCapture(a) === rowCapture(b) && a.source_url === b.source_url;

function groupedRegistrationContexts(rows) {
  const contexts = new Map();
  for (const row of rows) {
    const key = contextKey(row);
    if (!contexts.has(key)) contexts.set(key, { values: contextValues(row), rows: [] });
    contexts.get(key).rows.push(row);
  }
  return contexts;
}

function contextPredicate(contexts) {
  const values = [];
  const clauses = contexts.map(context => {
    const offset = values.length;
    values.push(...context.values);
    return "(" + CONTEXT_COLUMNS.map((column,i)=>column+" = $"+(offset+i+1)).join(" and ") + ")";
  });
  return { where: clauses.join(" or "), values };
}

// Read exact matching contexts only, for reconciling the local fallback cache.
export async function readSavedRegistrationContexts(rows) {
  const contexts=[...groupedRegistrationContexts(rows.map(normalizeRegistrationRow)).values()];
  const saved=[];
  for(let i=0;i<contexts.length;i+=250){
    const {where,values}=contextPredicate(contexts.slice(i,i+250));
    const result=await query("select "+REGISTRATION_HEADERS.join(",")+" from registrations where "+where,values);
    saved.push(...result.rows.map(normalizeRegistrationRow));
  }
  return saved;
}

export function validateRegistrationSaveRows(rows) {
  if (!Array.isArray(rows) || rows.some(row=>!row||typeof row!=="object")) {
    throw new RegistrationFreshnessConflict("Registration save held: invalid source rows.");
  }
  // Do not repair a malformed observation or invent its count/timestamp.
  if (rows.some(row => !row.scraped_at || !Number.isFinite(rowCapture(row)) || row.explicit_zero===true
        || row.derived_from_exclusion===true || (row.archive_scope&&row.archive_scope!=="ACTIVE_ONLY"))) {
    throw new RegistrationFreshnessConflict("Registration save held: missing or invalid capture evidence.");
  }
  const normalized = rows.map(normalizeRegistrationRow);
  if (normalized.some(row=>!validRegistrationValue(row))) throw new RegistrationFreshnessConflict("Registration save held: invalid registration count or identity.");
  const contexts = groupedRegistrationContexts(normalized);
  for (const context of contexts.values()) {
    if (new Set(context.rows.map(row=>row.fuel_type)).size !== context.rows.length) {
      throw new RegistrationFreshnessConflict("Registration save held: duplicate fuel rows in a context.");
    }
  }
  return normalized;
}

// Local fallback has the same observation-order protection as PostgreSQL.
// Valid incoming evidence can replace an unknown-time historical cache row.
export function validateLocalRegistrationFreshness(existingRows, incomingRows, { replace = false } = {}) {
  const normalized=validateRegistrationSaveRows(incomingRows);
  const stored=groupedRegistrationContexts(existingRows.map(normalizeRegistrationRow));
  for(const context of groupedRegistrationContexts(normalized).values()){
    const existing=stored.get(contextKey(context.rows[0]))?.rows??[];
    if(!existing.length)continue;
    const byFuel=new Map(existing.map(row=>[row.fuel_type,row]));
    const identical=context.rows.every(row=>byFuel.has(row.fuel_type)&&sameCapturedRow(row,byFuel.get(row.fuel_type)));
    if(identical&&(!replace||context.rows.length===existing.length))continue;
    const earliest=Math.min(...context.rows.map(rowCapture));
    const latest=Math.max(-Infinity,...existing.map(rowCapture).filter(Number.isFinite));
    if(earliest<=latest)throw new RegistrationFreshnessConflict("Registration cache write held: an equal or newer observation already exists.");
  }
  return normalized;
}

async function guardedRegistrationSave(rows, { batchSize = 500, replace = false, beforeWrite = null } = {}) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 5000) throw new Error("Invalid registration batch size");
  const normalized=validateRegistrationSaveRows(rows);
  if (!hasDatabaseUrl()) return { skipped: true, count: 0 };
  if (!normalized.length) return { skipped: false, count: 0 };
  const contexts = groupedRegistrationContexts(normalized);
  return transaction(async write => {
    // PostgreSQL transaction-level lock: shared by upsert and replacement,
    // released on commit/rollback. Unlike a lock on existing rows it covers
    // missing EV contexts, and avoids a check/delete/insert race.
    await write("select pg_advisory_xact_lock(618374, 1)");
    if (beforeWrite) await beforeWrite(write);
    const pending = [];
    const allContexts = [...contexts.values()];
    for (let index = 0; index < allContexts.length; index += 250) {
      const batch = allContexts.slice(index,index+250);
      const {where,values}=contextPredicate(batch);
      const {rows: storedRows}=await write("select "+REGISTRATION_HEADERS.join(",")+" from registrations where "+where,values);
      const stored=groupedRegistrationContexts(storedRows.map(normalizeRegistrationRow));
      for (const context of batch) {
        const existing=stored.get(contextKey(context.rows[0]))?.rows??[];
        if (!existing.length) { pending.push(context); continue; }
        const byFuel=new Map(existing.map(row=>[row.fuel_type,row]));
        const identical=context.rows.every(row=>byFuel.has(row.fuel_type)&&sameCapturedRow(row,byFuel.get(row.fuel_type)));
        if (identical && (!replace || context.rows.length===existing.length)) continue;
        const earliest=Math.min(...context.rows.map(rowCapture));
        const latest=Math.max(...existing.map(rowCapture));
        if (earliest<=latest) {
          throw new RegistrationFreshnessConflict("Registration save held: an equal or newer observation already exists for a matching context.");
        }
        pending.push(context);
      }
    }
    // Validate every context before modifying any. A conflict holds the whole
    // batch, including previously missing contexts; no partial data is saved.
    if (replace) {
      for (let index=0;index<pending.length;index+=250) {
        const {where,values}=contextPredicate(pending.slice(index,index+250));
        await write("delete from registrations where "+where,values);
      }
    }
    const pendingRows=pending.flatMap(context=>context.rows);
    for(let index=0;index<pendingRows.length;index+=batchSize) {
      await upsertBatch(pendingRows.slice(index,index+batchSize),write);
    }
    return {skipped:false,count:normalized.length};
  });
}

export async function upsertRegistrationRows(rows, options = {}) {
  return guardedRegistrationSave(rows, {...options,replace:false});
}
export async function replaceRegistrationRows(rows, options = {}) {
  return guardedRegistrationSave(rows, {...options,replace:true});
}

async function upsertBatch(rows, write = query) {
  if (!rows.length) return;

  const columns = REGISTRATION_HEADERS;
  const values = [];
  const placeholders = rows.map((row, rowIndex) => {
    const offset = rowIndex * columns.length;
    values.push(...columns.map((column) => row[column]));
    return `(${columns.map((_, columnIndex) => `$${offset + columnIndex + 1}`).join(", ")})`;
  });

  await write(
    `
      insert into registrations (
        year,
        month,
        state,
        rto,
        fuel_segment,
        fuel_type,
        fuel_filter,
        vehicle_category_filter,
        norms_filter,
        vehicle_class_filter,
        vehicle_count,
        scraped_at,
        source_url
      )
      values ${placeholders.join(", ")}
      on conflict (
        year,
        month,
        state,
        rto,
        fuel_type,
        fuel_filter,
        vehicle_category_filter,
        norms_filter,
        vehicle_class_filter
      )
      do update set
        fuel_segment = excluded.fuel_segment,
        vehicle_count = excluded.vehicle_count,
        scraped_at = excluded.scraped_at,
        source_url = excluded.source_url,
        updated_at = now()
    `,
    values,
  );
}

function buildRegistrationWhere(filters, { includeDate, includeFuel, stateRtoMode = "aggregate" }) {
  const values = [];
  const clauses = [];
  const add = (sql, value) => {
    values.push(value);
    clauses.push(sql.replace("?", `$${values.length}`));
  };
  const addIn = (column, list) => {
    const labels = uniqueLabels(list);
    if (!labels.length) return;
    const placeholders = labels.map((label) => {
      values.push(label.toLowerCase());
      return `$${values.length}`;
    });
    clauses.push(`lower(${column}) in (${placeholders.join(", ")})`);
  };
  const addNotIn = (column, list) => {
    const labels = uniqueLabels(list);
    if (!labels.length) return;
    const placeholders = labels.map((label) => {
      values.push(label.toLowerCase());
      return `$${values.length}`;
    });
    clauses.push(`lower(${column}) not in (${placeholders.join(", ")})`);
  };

  if (includeDate && filters.from) add(`(year * 100 + month) >= ?`, monthKeyNumber(filters.from));
  if (includeDate && filters.to) add(`(year * 100 + month) <= ?`, monthKeyNumber(filters.to));
  if (filters.state) {
    const stateLabels = isAggregateStateQuery(filters) && stateRtoMode === "aggregate" ? aggregateStateLabels(filters.state) : [filters.state];
    if (stateLabels.length > 1) {
      const placeholders = stateLabels.map(label => { values.push(label); return `$${values.length}`; });
      clauses.push(`state in (${placeholders.join(", ")})`);
    } else add(`state = ?`, filters.state);
  }
  if (filters.rto) {
    const labels = rtoStorageLabels(filters.state, filters.rto);
    if (labels.length > 1) addIn("rto", labels);
    else add(`rto = ?`, filters.rto);
  } else if (filters.rtoSearch) {
    add(`lower(rto) like ?`, `%${String(filters.rtoSearch).toLowerCase()}%`);
  } else if (filters.state && stateRtoMode === "aggregate") {
    add(`rto = ?`, ALL_RTO);
  }
  if (includeFuel) addIn("fuel_type", filters.selectedFuelTypes);
  if (includeFuel) addNotIn("fuel_type", filters.excludedFuelTypes);
  if (includeFuel && filters.fuelSegment) add(`fuel_segment = ?`, filters.fuelSegment);
  if (includeFuel && filters.fuelType) add(`lower(fuel_type) like ?`, `%${String(filters.fuelType).toLowerCase()}%`);

  const contextFilters = {
    ...filters,
    // The semantic query parser stores an exact fuel selection in
    // selectedFuelTypes, while persisted registration rows use the
    // fuel_filter context column. Keep both query shapes equivalent.
    fuelFilters: filters.fuelFilters?.length
      ? filters.fuelFilters
      : filters.selectedFuelTypes ?? [],
  };
  for (const [column, key] of FILTER_CONTEXT_FIELDS) {
    if (column === "fuel_filter" && savedFuelContextCandidates(filters).length > 1) {
      addIn(`coalesce(${column}, 'ALL')`, savedFuelContextCandidates(filters));
    } else {
      add(`coalesce(${column}, 'ALL') = ?`, contextValue(contextFilters[key]));
    }
  }

  return {
    whereSql: clauses.length ? `where ${clauses.join(" and ")}` : "",
    values,
  };
}

function uniqueLabels(values) {
  return [...new Set((values ?? []).map((value) => String(value ?? "").trim()).filter(Boolean))];
}

function contextValue(values) {
  const items = Array.isArray(values) ? values : [];
  return items.length
    ? items.map((value) => String(value ?? "").trim()).filter(Boolean).sort().join("|")
    : ALL_FILTER;
}

export function savedFuelContextCandidates(filters = {}) {
  const selected = filters.fuelFilters?.length ? filters.fuelFilters : filters.selectedFuelTypes ?? [];
  const preferred = contextValue(selected);
  // The Public Dashboard can save an exact B.O.V. fuel row under a two-fuel
  // checkbox selection. The row's fuel_type still identifies B.O.V. exactly.
  if (!filters.fuelFilters?.length && contextValue(filters.selectedFuelTypes) === "ELECTRIC(BOV)") {
    return [preferred, contextValue(["ELECTRIC(BOV)", "PURE EV"])];
  }
  return [preferred];
}

function monthKeyNumber(value) {
  const [year, month] = String(value).split("-").map(Number);
  return year * 100 + month;
}
