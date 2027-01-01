"""Derive a minimal private review fixture from an already verified snapshot.
No government request, database query or raw receipt export. The caller must
supply the verified source SHA256. Only 36 aggregate state totals + EV counts
and observation window are retained; the source is never copied to the bundle.
"""
from pathlib import Path
import argparse
from datetime import datetime
import hashlib
import json
import re
EXPECTED_STATES = {
    "Andaman and Nicobar Islands","Andhra Pradesh","Arunachal Pradesh","Assam","Bihar","Chandigarh",
    "Chhattisgarh","Dadra and Nagar Haveli","Delhi","Goa","Gujarat","Haryana","Himachal Pradesh",
    "Jammu & Kashmir","Jharkhand","Karnataka","Kerala","Ladakh","Lakshadweep","Madhya Pradesh",
    "Maharashtra","Manipur","Meghalaya","Mizoram","Nagaland","Odisha","Puducherry","Punjab",
    "Rajasthan","Sikkim","Tamil Nadu","Telangana","Tripura","Uttar Pradesh","Uttarakhand","West Bengal",
}
FUEL_TYPES={"ALL","ELECTRIC(BOV)","PURE EV"}
def stamp(value):
    if not isinstance(value,str) or not value.endswith("Z"):
        raise ValueError("Invalid UTC time")
    return datetime.fromisoformat(value.replace("Z","+00:00"))
def derive(source:Path,expected_sha:str,output:Path):
    raw=source.read_bytes()
    digest=hashlib.sha256(raw).hexdigest()
    if not re.fullmatch(r"[0-9a-f]{64}",expected_sha) or digest!=expected_sha:
        raise ValueError("Source digest does not match the verified archive")
    data=json.loads(raw)
    if data["version"]!=1:raise ValueError("Unexpected snapshot version")
    editions=[]
    seen=set()
    for edition in data["editions"]:
        month=edition["month"]
        if not re.fullmatch(r"20\d{2}-(0[1-9]|1[0-2])",month) or month in seen:raise ValueError("Duplicate or invalid month")
        seen.add(month)
        start,end=stamp(edition["verifiedFrom"]),stamp(edition["verifiedAt"])
        if start>end:raise ValueError("Invalid observation window")
        records={}
        for row in edition["rows"]:
            state,fuel=row["state"],row["fuel_type"]
            expected_filter="ALL" if fuel=="ALL" else "ELECTRIC(BOV)|PURE EV"
            if state not in EXPECTED_STATES|{"INDIA TOTAL"} or fuel not in FUEL_TYPES or (
              row["year"]!=int(month[:4]) or row["month"]!=int(month[5:]) or row["rto"]!="All Vahan4 Running Office" or
              any(row[k]!="ALL" for k in ["vehicle_category_filter","vehicle_class_filter","norms_filter"]) or
              row["fuel_filter"]!=expected_filter or (state,fuel) in records or
              row["source_url"]!="https://analytics.parivahan.gov.in/analytics/publicdashboard/vahan?lang=en" or
              not start<=stamp(row["scraped_at"])<=end or type(row["vehicle_count"]) is not int or row["vehicle_count"]<0):
                raise ValueError("Invalid or duplicate state evidence")
            records[state,fuel]=row["vehicle_count"]
        if set(records)!={(state,fuel) for state in EXPECTED_STATES|{"INDIA TOTAL"} for fuel in FUEL_TYPES}:
            raise ValueError("Incomplete 36-state/national fuel coverage")
        for fuel in FUEL_TYPES:
            if sum(records[state,fuel] for state in EXPECTED_STATES)!=records["INDIA TOTAL",fuel]:
                raise ValueError("National total does not reconcile")
        rows=[]
        for state in sorted(EXPECTED_STATES):
            total=records[state,"ALL"];ev=records[state,"ELECTRIC(BOV)"]+records[state,"PURE EV"]
            if ev>total:raise ValueError("EV count exceeds total")
            rows.append({"state":state,"total":total,"evTotal":ev})
        editions.append({"month":month,"observedFrom":edition["verifiedFrom"],"observedAt":edition["verifiedAt"],"nationalTotal":records["INDIA TOTAL","ALL"],"nationalEV":records["INDIA TOTAL","ELECTRIC(BOV)"]+records["INDIA TOTAL","PURE EV"],"states":rows})
    if not editions:raise ValueError("No verified editions")
    output.write_text(json.dumps({"version":1,"sourceSnapshotSha256":digest,"source":"VAHAN Public Dashboard (verified captured state aggregates)","editions":editions},indent=2)+"\n",encoding="utf-8")
    print(f"Derived {len(editions)} months of 36 verified state aggregates; no raw evidence included.")
if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("source",type=Path);cli.add_argument("expected_sha");cli.add_argument("output",type=Path)
    a=cli.parse_args();derive(a.source,a.expected_sha,a.output)
