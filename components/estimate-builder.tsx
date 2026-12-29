"use client";
import { useEffect, useMemo, useState } from "react";
import { Calculator, CheckCircle2, Plus, Save, Search, Trash2 } from "lucide-react";
import { isPartSourceLine, partSourceLinks } from "@/src/lib/part-source-links";
import { VinIntake } from "@/components/vin-intake";
import { useWorkStore } from "@/store/work-store";

type Kind = "body" | "mechanical" | "paint" | "part" | "material" | "fee";
type Draft = { line_id:string; description:string; kind:Kind; quantity:number; part_number:string; shop_unit_price?:number; shop_price_reference:string; taxable:boolean };
type Candidate = { candidate_id:string; description:string; part_number:string|null; unit_price:number|null; labor_hours:number|null; source:string; source_reference:string; checked_at:string; confidence:"high"|"medium"|"low"; match_quality:"exact"|"likely"|"weak"; is_compatible:boolean; available:boolean|null };
type Priced = { line_id:string; description:string; kind:Kind; part_number?:string|null; units:number; unit_price:number; taxable:boolean; price_source:string; source_reference?:string|null; source_checked_at?:string|null; confidence:"high"|"medium"|"low"; selected_candidate_id?:string|null; candidates?:Candidate[]; selection_method?:"hf_model"|"deterministic"|"shop_rate_card"|"manual" };
type CategoryTotal = { subtotal:number; tax:number; total:number };
type Total = { subtotal:number; taxable_subtotal:number; storage:number; documentation:number; tax:number; total:number; needs_review:boolean; lines:Priced[];
  breakdown?: { parts:CategoryTotal; paint_materials:CategoryTotal; labor:CategoryTotal; fees:CategoryTotal } };
const CATEGORY_LABELS: Array<["parts"|"paint_materials"|"labor"|"fees", string]> = [["parts","Parts"],["paint_materials","Paint & materials"],["labor","Labor"],["fees","Fees & storage"]];

// An estimate opened from its own page (for example one created from damage photos).
export type OpenEstimate = {
  id: string;
  jobId: string | null;
  vehicle?: Partial<Record<"year"|"make"|"model"|"trim"|"vin"|"summary", string>>;
  storageDays?: number;
  // Lines straight from photo review are unpriced; lines saved from this desk carry their pricing.
  lines: Array<Partial<Priced> & { line_id?: string; description: string; kind: Kind; quantity?: number; units?: number; part_number?: string; amount?: number }>;
};

const LABOR: Kind[] = ["body","mechanical","paint"];

/** Saved fields, or year/make/model read from a photo estimate's "2017 Infiniti Q60" summary. */
export function vehicleFromEstimate(saved?: Partial<Record<string, string>>) {
  const base = {year:"",make:"",model:"",trim:"",vin:"",...(saved||{})};
  const match = (saved?.summary||"").trim().match(/^(\d{4})\s+(\S+)\s+(.+)$/);
  if (match && !base.year && !base.make && !base.model) {
    base.year = match[1]; base.make = match[2]; base.model = match[3];
  }
  const { summary: _summary, ...vehicle } = base as typeof base & { summary?: string };
  return vehicle;
}
const money = (value:number) => "$"+value.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
// A web link for a source reference, or null when it is free text (a quote number, "page 3", a broken URL).
export function sourceLink(reference?: string|null) {
  if (!reference) return null;
  try {
    const url = new URL(reference);
    return url.protocol==="http:"||url.protocol==="https:" ? { href:url.href, label:url.hostname } : null;
  } catch { return null; }
}
export const needsPrice = (line:Pick<Priced,"kind"|"unit_price"|"price_source">) => !LABOR.includes(line.kind) && (!line.unit_price || line.price_source==="Price required");
// The part number of the chosen candidate, so it travels with the line onto the estimate.
export const withPartNumber = <T extends Pick<Priced,"candidates"|"selected_candidate_id"|"part_number">>(line:T):T => {
  const chosen = line.candidates?.find((c)=>c.candidate_id===line.selected_candidate_id);
  return chosen?.part_number ? { ...line, part_number: chosen.part_number } : line;
};
function PartSources({ vehicle, description, partNumber }: { vehicle: { year?: string; make?: string; model?: string; trim?: string }; description: string; partNumber?: string }) {
  const links = partSourceLinks(vehicle, description, partNumber);
  return <div className="comparison-detail" style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "8px 0" }}>
    <a href={links.ebay} target="_blank" rel="noopener noreferrer">Search eBay</a>
    <a href={links.recycler} target="_blank" rel="noopener noreferrer">Car-Part.com · junkyards</a>
  </div>;
}
const isPriced = (line: OpenEstimate["lines"][number]) => Boolean(line.price_source) && typeof line.unit_price === "number" && typeof line.units === "number";

export function EstimateBuilder({ estimate }: { estimate?: OpenEstimate } = {}) {
  const jobs = useWorkStore((state) => state.jobs);
  const [vehicle,setVehicle] = useState(()=>vehicleFromEstimate(estimate?.vehicle));
  const [jobId,setJobId] = useState(estimate?.jobId||"");
  const [storageDays,setStorageDays] = useState(estimate?.storageDays||0);
  const [drafts,setDrafts] = useState<Draft[]>(estimate?.lines.length
    ? estimate.lines.map((line,index)=>({line_id:line.line_id||`line-${index+1}`,description:line.description,kind:line.kind,
        quantity:line.quantity??line.units??1,part_number:line.part_number||"",
        // Keep a saved shop amount and its reference so a re-lookup doesn't zero them out.
        shop_unit_price:isPriced(line)&&!LABOR.includes(line.kind)?line.unit_price:undefined,
        shop_price_reference:isPriced(line)?(line.source_reference||""):"",taxable:line.taxable??true}))
    : [{line_id:"line-1",description:"",kind:"part",quantity:1,part_number:"",shop_price_reference:"",taxable:true}]);
  // A previously saved estimate opens with its pricing, so Calculate and Save work without a new lookup.
  const [priced,setPriced] = useState<Priced[]>(()=>{
    const saved = estimate?.lines.filter(isPriced) || [];
    if (!saved.length || saved.length !== estimate?.lines.length) return [];
    return saved.map((line,index)=>{ const { amount: _amount, quantity: _quantity, part_number: _part, ...rest } = line;
      return { ...rest, line_id: line.line_id||`line-${index+1}` } as Priced; });
  });
  const [model,setModel] = useState("");
  const [total,setTotal] = useState<Total|null>(null);
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  // Lines sent from the damage photo review replace the draft lines and link the work order.
  const estimateImport = useWorkStore((state) => state.estimateImport);
  useEffect(() => {
    if (!estimateImport) return;
    setDrafts(estimateImport.lines.map((line, index) => ({
      line_id: `photo-${estimateImport.id}-${index + 1}`, description: line.description, kind: line.kind,
      quantity: line.quantity, part_number: "", shop_price_reference: "", taxable: true
    })));
    if (estimateImport.jobId) setJobId(estimateImport.jobId);
    setPriced([]); setTotal(null);
    setMessage(`${estimateImport.lines.length} lines added from damage photos. Compare prices to source them.`);
  }, [estimateImport]);
  const hasLines = useMemo(()=>drafts.some((line)=>line.description.trim()),[drafts]);

  function edit(id:string, patch:Partial<Draft>) {
    setDrafts((current)=>current.map((line)=>line.line_id===id?{...line,...patch}:line));
    setTotal(null);
  }
  async function requestJson(url:string, body:unknown, method="POST") {
    const response = await fetch(url,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Request failed");
    return payload;
  }
  async function lookup() {
    const entries=drafts.filter((line)=>line.description.trim());
    if (!entries.length) { setMessage("Add at least one estimate line."); return; }
    setBusy(true); setMessage(""); setTotal(null);
    try {
      const payload=await requestJson("/api/estimates/lookup",{
        vehicle:{year:vehicle.year?Number(vehicle.year):undefined,make:vehicle.make||undefined,model:vehicle.model||undefined,trim:vehicle.trim||undefined,vin:vehicle.vin||undefined},
        lines:entries.map((line)=>({...line,part_number:line.part_number||undefined,shop_unit_price:["body","mechanical","paint"].includes(line.kind)?undefined:line.shop_unit_price,shop_price_reference:line.shop_price_reference||undefined}))
      });
      setPriced(((payload.lines||[]) as Priced[]).map(withPartNumber)); setModel(payload.selection_model||"");
      const provider=String(payload.provider||"");
      const missingVehicle=!vehicle.year||!vehicle.make||!vehicle.model;
      setMessage(missingVehicle?"Enter the vehicle's year, make and model so parts can be matched and priced."
        :provider.includes("eBay unavailable")?"eBay didn't respond (check that the eBay keyset is enabled). Showing reference prices."
        :provider.startsWith("eBay")?"eBay listings and reference prices loaded; verify fitment, condition and shipping."
        :provider.startsWith("Reference price list")?(payload.note||"Reference prices loaded; confirm the variant and current price with the supplier.")
        :"Manual shop estimate ready. Enter amounts from your estimate or supplier quote.");
    } catch(error) { setMessage(error instanceof Error?error.message:"Price lookup failed."); }
    finally { setBusy(false); }
  }
  async function calculate() {
    if (!priced.length) { setMessage("Look up / prepare estimate before calculating."); return; }
    setBusy(true);
    try {
      const payload=await requestJson("/api/estimates/preview",{lines:priced,storage_days:storageDays});
      setTotal(payload.estimate);
      setMessage("Preliminary only. Staff review is required before sharing.");
    } catch(error) { setMessage(error instanceof Error?error.message:"Estimate calculation failed."); }
    finally { setBusy(false); }
  }
  function choose(lineId:string,candidateId:string) {
    const line=priced.find((item)=>item.line_id===lineId);
    const candidate=line?.candidates?.find((item)=>item.candidate_id===candidateId);
    const draft=drafts.find((item)=>item.line_id===lineId);
    if (!line||!candidate||!draft||!candidate.is_compatible) return;
    const labor=["body","mechanical","paint"].includes(line.kind);
    setPriced((current)=>current.map((item)=>item.line_id!==lineId?item:{
      ...item,units:labor?(candidate.labor_hours||0):draft.quantity,
      unit_price:labor?item.unit_price:(candidate.unit_price||0),
      price_source:candidate.source,source_reference:candidate.source_reference,
      source_checked_at:candidate.checked_at,confidence:candidate.confidence,
      selected_candidate_id:candidate.candidate_id,selection_method:"manual",
      part_number:candidate.part_number||item.part_number||null
    }));
    setTotal(null);
  }
  // Put the compared prices onto the estimate: fill each line's part #, amount and source,
  // recalculate, and save it when this desk is attached to an estimate.
  async function addToEstimate() {
    if (!priced.length) { setMessage("Compare prices first."); return; }
    const byId = new Map(priced.map((line)=>[line.line_id,line]));
    setDrafts((current)=>current.map((draft)=>{
      const line=byId.get(draft.line_id);
      if (!line||LABOR.includes(draft.kind)||needsPrice(line)) return draft;
      return {...draft,part_number:line.part_number||draft.part_number,shop_unit_price:line.unit_price,
        shop_price_reference:(line.source_reference||line.price_source).slice(0,250)};
    }));
    setBusy(true);
    try {
      const preview=await requestJson("/api/estimates/preview",{lines:priced,storage_days:storageDays});
      setTotal(preview.estimate);
      const missing=priced.filter(needsPrice).length;
      const note=missing?` ${missing} line${missing===1?" still needs":"s still need"} a price.`:"";
      if (estimate) {
        await requestJson(`/api/estimates/${estimate.id}`,{job_id:jobId||null,vehicle,lines:priced,storage_days:storageDays,selection_model:model||undefined},"PUT");
        setMessage(`Prices added and estimate saved. Total ${money(preview.estimate.total)}.${note} Staff review is still required before sharing.`);
      } else {
        setMessage(`Prices added. Total ${money(preview.estimate.total)}.${note} Tap Save draft to keep it.`);
      }
    } catch(error) { setMessage(error instanceof Error?error.message:"Could not add the prices."); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!total) { setMessage("Calculate the draft before saving."); return; }
    setBusy(true);
    try {
      if (estimate) {
        await requestJson(`/api/estimates/${estimate.id}`,{job_id:jobId||null,vehicle,lines:priced,storage_days:storageDays,selection_model:model||undefined},"PUT");
        setMessage("Estimate saved.");
      } else {
        await requestJson("/api/estimates",{job_id:jobId||null,vehicle,lines:priced,storage_days:storageDays,selection_model:model});
        setMessage("Draft saved with its price-source comparison.");
      }
    } catch(error) { setMessage(error instanceof Error?error.message:"Could not save."); }
    finally { setBusy(false); }
  }

  return <section className="panel estimate-panel">
    <div className="panel-header"><div><h2 className="panel-title">Estimate pricing desk</h2><p className="panel-subtitle">Use the supplied shop estimate now; optionally compare parts with current eBay listings.</p></div><span className="pill">Draft · review required</span></div>
    <div className="estimate-form-grid">
      <label>Year<input value={vehicle.year} onChange={(e)=>setVehicle({...vehicle,year:e.target.value})} placeholder="2021"/></label>
      <label>Make<input value={vehicle.make} onChange={(e)=>setVehicle({...vehicle,make:e.target.value})} placeholder="Hyundai"/></label>
      <label>Model<input value={vehicle.model} onChange={(e)=>setVehicle({...vehicle,model:e.target.value})} placeholder="Tucson"/></label>
      <label>Trim<input value={vehicle.trim} onChange={(e)=>setVehicle({...vehicle,trim:e.target.value})} placeholder="SEL"/></label>
      <VinIntake vin={vehicle.vin} onVinChange={(vin)=>{setVehicle(current=>({...current,vin}));setPriced([]);setTotal(null);}}
        onDecoded={({vin,year,make,model,trim})=>{setVehicle(current=>({...current,vin,year,make,model,trim}));setPriced([]);setTotal(null);}} />
      <label className="wide-field">Work order<select value={jobId} onChange={(e)=>setJobId(e.target.value)}><option value="">Standalone estimate</option>{jobs.map((job)=><option key={job.id} value={job.id}>{job.customer_name} · {job.vehicle_summary}</option>)}</select></label>
    </div>
    <div className="estimate-lines">{drafts.map((line)=><div key={line.line_id}><div className="estimate-line-editor">
      <select aria-label="Line type" value={line.kind} onChange={(e)=>edit(line.line_id,{kind:e.target.value as Kind})}>{(["body","mechanical","paint","part","material","fee"] as Kind[]).map((kind)=><option key={kind}>{kind}</option>)}</select>
      <input aria-label="Description" value={line.description} onChange={(e)=>edit(line.line_id,{description:e.target.value})} placeholder="Operation, part, material or fee"/>
      <input aria-label="Part number" value={line.part_number} onChange={(e)=>edit(line.line_id,{part_number:e.target.value})} placeholder="Part #"/>
      <input aria-label="Hours or quantity" type="number" min="0" step="0.1" value={line.quantity} onChange={(e)=>edit(line.line_id,{quantity:Number(e.target.value)})}/>
      {!["body","mechanical","paint"].includes(line.kind)&&<><input aria-label="Shop estimate amount" type="number" min="0" step="0.01" value={line.shop_unit_price||""} onChange={(e)=>edit(line.line_id,{shop_unit_price:Number(e.target.value)})} placeholder="Shop/quote $"/><input aria-label="Estimate or quote reference" value={line.shop_price_reference} onChange={(e)=>edit(line.line_id,{shop_price_reference:e.target.value})} placeholder="Quote/page/source"/></>}
      <button className="icon-button" aria-label="Remove line" onClick={()=>{setDrafts((items)=>items.filter((item)=>item.line_id!==line.line_id));setPriced((items)=>items.filter((item)=>item.line_id!==line.line_id));setTotal(null);}}><Trash2 size={15}/></button>
    </div>
      {line.description.trim() && isPartSourceLine(line.kind, line.description) && <PartSources vehicle={vehicle} description={line.description} partNumber={line.part_number} />}
    </div>)}<button className="button-secondary" onClick={()=>setDrafts((items)=>[...items,{line_id:"line-"+Date.now(),description:"",kind:"part",quantity:1,part_number:"",shop_price_reference:"",taxable:true}])}><Plus size={14}/>Add line</button></div>
    {priced.length>0&&<div className="comparison-list"><div className="comparison-heading"><strong>Price comparisons</strong><span>Pricing source: {model||"manual shop estimate"}</span></div>
      {priced.map((line)=><article className="comparison-card" key={line.line_id}><div className="comparison-line-title"><strong>{line.description}</strong><span className="pill">{line.confidence} confidence</span></div>
        <div className="comparison-price">{needsPrice(line)?"Price required":`${line.units} × ${money(line.unit_price)} = ${money(line.units*line.unit_price)}`}{line.part_number?` · Part # ${line.part_number}`:""}</div>
        <div className="comparison-detail">{line.price_source} · {(()=>{ const link=sourceLink(line.source_reference); return link?<a href={link.href} target="_blank" rel="noreferrer">{link.label}</a>:(line.source_reference||"No source"); })()} · {line.source_checked_at?new Date(line.source_checked_at).toLocaleDateString():"No date"}</div>
        {line.kind === "part" && <PartSources vehicle={vehicle} description={line.description} partNumber={line.part_number || undefined} />}
        {line.candidates?.filter(candidate => sourceLink(candidate.source_reference)).map(candidate => {
          const link = sourceLink(candidate.source_reference)!;
          return <div className="comparison-detail" key={candidate.candidate_id}>
            <a href={link.href} target="_blank" rel="noopener noreferrer">{candidate.source} · {candidate.description}</a>
            {candidate.unit_price !== null ? ` · ${money(candidate.unit_price)}` : ""}
            {!candidate.is_compatible ? " · Fitment unverified" : ""}
          </div>;
        })}
        {!!line.candidates?.length&&<label className="candidate-picker">Select candidate<select value={line.selected_candidate_id||""} onChange={(e)=>choose(line.line_id,e.target.value)}><option value="">Choose match</option>{line.candidates.filter((c)=>c.is_compatible).map((c)=><option key={c.candidate_id} value={c.candidate_id}>{c.description} · {c.unit_price!==null?"$"+c.unit_price.toFixed(2):(c.labor_hours||0)+" hrs"} · {c.source} · {c.match_quality}</option>)}</select></label>}
      </article>)}
      <button className="button-primary" disabled={busy} onClick={()=>void addToEstimate()}><CheckCircle2 size={14}/>{estimate?"Add prices to estimate":"Use these prices"}</button>
    </div>}
    <div className="estimate-actions"><label>Storage days<input type="number" min="0" max="90" value={storageDays} onChange={(e)=>{setStorageDays(Number(e.target.value));setTotal(null);}}/></label>
      <button className="button-primary" disabled={busy||!hasLines} onClick={()=>void lookup()}><Search size={14}/>{busy?"Looking up…":"Compare prices"}</button>
      <button className="button-secondary" disabled={busy||!priced.length} onClick={()=>void calculate()}><Calculator size={14}/>Calculate</button>
      <button className="button-secondary" disabled={busy||!total} onClick={()=>void save()}><Save size={14}/>Save draft</button></div>
    {total&&<div className="estimate-total-card">
      {total.breakdown&&<table className="estimate-breakdown"><thead><tr><th></th><th>Amount</th><th>Tax</th><th>Total</th></tr></thead><tbody>
        {CATEGORY_LABELS.map(([key,label])=>{ const row=total.breakdown![key]; return <tr key={key}><th scope="row">{label}</th><td>{money(row.subtotal)}</td><td>{money(row.tax)}</td><td>{money(row.total)}</td></tr>; })}
      </tbody></table>}
      <div><span>Subtotal (before tax)</span><strong>{money(total.subtotal)}</strong></div>
      <div><span>Tax</span><strong>{money(total.tax)}</strong></div>
      <div className="estimate-grand-total"><span>Total with tax</span><strong>{money(total.total)}</strong></div>
      {total.needs_review&&<p>At least one line needs a sourced match or estimator review.</p>}</div>}
    {message&&<p className="estimate-message" role="status">{message}</p>}
    <p className="footer-note">Labor uses the supplied rate card. Enter part, material, and fee amounts from an estimate or supplier quote. Marketplace search links open searches for the entered vehicle and part. Car-Part.com opens its recycler search, where you can enter the vehicle and part. Verify fitment, condition, shipping and price before selecting a listing.</p>
  </section>;
}
